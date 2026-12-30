"""Google Gemini integration for verbatim transcription and recipe extraction."""

from __future__ import annotations

import mimetypes
import time
from pathlib import Path

from google import genai
from google.genai import types

from app.config import (
    AppConfig,
    DEFAULT_TRANSCRIPT_PROMPT,
    get_effective_gemini_key,
    get_effective_openai_key,
)
from app.models import ExtractedRecipe
import json
import urllib.error
import urllib.request

FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
]

TRANSIENT_MARKERS = (
    "503",
    "500",
    "429",
    "unavailable",
    "high demand",
    "overloaded",
    "resource_exhausted",
    "temporarily",
    "deadline exceeded",
    "try again later",
)


def _is_transient_or_unavailable_model(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(marker in msg for marker in TRANSIENT_MARKERS) or (
        "404" in msg and "no longer available" in msg
    )


def _model_candidates(primary_model: str) -> list[str]:
    first = (primary_model or "").strip()
    ordered = [first] if first else []
    for m in FALLBACK_MODELS:
        if m not in ordered:
            ordered.append(m)
    return ordered


def _generate_with_retry_and_fallback(
    client: genai.Client,
    primary_model: str,
    contents,
    config: types.GenerateContentConfig,
    *,
    on_status=None,
    stage: str = "transcribing",
    pct: int = 65,
):
    """Call generate_content with exponential backoff retry and automatic fallback models on 503/429."""
    candidates = _model_candidates(primary_model)
    last_exc: Exception | None = None

    for m_idx, model in enumerate(candidates):
        max_attempts = 2 if m_idx == 0 else 2
        for attempt in range(max_attempts):
            try:
                if on_status and (m_idx > 0 or attempt > 0):
                    on_status(
                        stage,
                        pct,
                        f"Retrying with {model} (temporary high demand on previous attempt)...",
                    )
                response = client.models.generate_content(
                    model=model,
                    contents=contents,
                    config=config,
                )
                return response, model
            except Exception as exc:
                last_exc = exc
                if not _is_transient_or_unavailable_model(exc):
                    raise
                if attempt + 1 < max_attempts:
                    time.sleep(1.5 * (2 ** attempt))
                # Otherwise fall through to next fallback model
    raise last_exc or RuntimeError("All Gemini models are temporarily unavailable. Please try again.")


def _get_client(cfg: AppConfig) -> genai.Client:
    api_key, _source = get_effective_gemini_key(cfg)
    if not api_key:
        raise RuntimeError(
            "No Gemini API key configured. Open Settings to add your key (or set GEMINI_API_KEY in .env)."
        )
    return genai.Client(api_key=api_key)


def test_gemini_connection(cfg: AppConfig) -> dict:
    """Verify the configured Gemini API key and model respond cleanly."""
    client = _get_client(cfg)
    response, model_used = _generate_with_retry_and_fallback(
        client,
        cfg.gemini_model,
        "Reply with OK.",
        types.GenerateContentConfig(temperature=0.0),
    )
    text = (response.text or "").strip()
    return {
        "ok": True,
        "model": model_used,
        "reply": text[:80],
    }


def _extract_usage_counts(response) -> tuple[int, int]:
    usage = getattr(response, "usage_metadata", None)
    if not usage:
        return 0, 0
    in_tok = int(getattr(usage, "prompt_token_count", 0) or 0)
    out_tok = int(getattr(usage, "candidates_token_count", 0) or 0)
    return in_tok, out_tok


def transcribe_video_with_gemini_usage(
    video_path: Path,
    cfg: AppConfig,
    on_status=None,
) -> tuple[str, int, int]:
    """Upload a local video to Gemini Files API and return (transcript, input_tokens, output_tokens)."""
    if not video_path.is_file():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    client = _get_client(cfg)
    mime_type, _ = mimetypes.guess_type(str(video_path))
    if not mime_type or not mime_type.startswith("video/"):
        mime_type = "video/mp4"

    if on_status:
        on_status("uploading_to_ai", 45, "Uploading saved video to Gemini for transcription...")

    uploaded = client.files.upload(
        file=str(video_path),
        config=types.UploadFileConfig(mime_type=mime_type),
    )

    try:
        # Poll until the uploaded video finishes server-side processing
        deadline = time.monotonic() + 300
        while True:
            state_obj = getattr(uploaded, "state", None)
            state_name = getattr(state_obj, "name", str(state_obj or "")).upper()
            if state_name == "ACTIVE":
                break
            if state_name == "FAILED":
                raise RuntimeError("Gemini could not process the uploaded video file.")
            if time.monotonic() > deadline:
                raise RuntimeError("Timed out waiting for Gemini to process the uploaded video.")
            time.sleep(2.0)
            uploaded = client.files.get(name=uploaded.name)

        if on_status:
            on_status("transcribing", 65, "Generating verbatim transcript with timestamps...")

        prompt = (cfg.transcript_prompt or DEFAULT_TRANSCRIPT_PROMPT).strip()
        response, _used_model = _generate_with_retry_and_fallback(
            client,
            cfg.gemini_model,
            [uploaded, prompt],
            types.GenerateContentConfig(temperature=0.1),
            on_status=on_status,
            stage="transcribing",
            pct=65,
        )
        transcript = (response.text or "").strip()
        if not transcript:
            raise RuntimeError("Gemini returned an empty transcript.")
        in_tok, out_tok = _extract_usage_counts(response)
        return transcript, in_tok, out_tok
    finally:
        try:
            if getattr(uploaded, "name", None):
                client.files.delete(name=uploaded.name)
        except Exception:
            pass


def transcribe_video_with_gemini(
    video_path: Path,
    cfg: AppConfig,
    on_status=None,
) -> str:
    """Upload a local video to Gemini Files API and produce a verbatim timestamped transcript."""
    transcript, _in_tok, _out_tok = transcribe_video_with_gemini_usage(video_path, cfg, on_status=on_status)
    return transcript


def extract_recipe_from_transcript_usage(
    transcript: str,
    cfg: AppConfig,
    *,
    caption_context: str = "",
) -> tuple[ExtractedRecipe, int, int]:
    """Read the verbatim transcript and return (recipe, input_tokens, output_tokens)."""
    cleaned = transcript.strip()
    if not cleaned:
        raise ValueError("Transcript is empty. Cannot extract recipe.")

    client = _get_client(cfg)

    system_instruction = (
        "You are an expert culinary editor. Read the provided verbatim video transcript "
        "carefully and convert it into a clear, accurate, structured recipe with ingredients "
        "and step-by-step instructions.\n"
        "- Ground every ingredient, quantity, temperature, and step in the transcript.\n"
        "- Do NOT invent hidden ingredients or pretend an unstated measurement was spoken.\n"
        "- If an amount, oven temperature, or timing is omitted or vague in the transcript "
        "(e.g., 'a little bit', 'bake until bubbly'), capture it faithfully and note any "
        "missing details in `missing_or_assumed_details`.\n"
        "- Preserve timestamps from the transcript on matching steps (`MM:SS`).\n"
        "- Keep steps chronological, concise, and easy to follow while cooking."
    )

    user_parts = [
        "Please read the following video transcript and provide the ingredients and step-by-step instructions to make the dish.",
        "",
        "### Verbatim Transcript",
        cleaned,
    ]
    if cfg.include_caption_context and caption_context.strip():
        user_parts.extend(
            [
                "",
                "### Optional Video Caption Context",
                caption_context.strip(),
            ]
        )

    response, _used_model = _generate_with_retry_and_fallback(
        client,
        cfg.gemini_model,
        "\n".join(user_parts),
        types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=0.2,
            response_mime_type="application/json",
            response_schema=ExtractedRecipe,
        ),
    )

    in_tok, out_tok = _extract_usage_counts(response)
    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, ExtractedRecipe):
        return parsed, in_tok, out_tok
    raw_text = (response.text or "").strip()
    if not raw_text:
        raise RuntimeError("Gemini returned an empty recipe response.")
    return ExtractedRecipe.model_validate_json(raw_text), in_tok, out_tok


def extract_recipe_from_transcript(
    transcript: str,
    cfg: AppConfig,
    *,
    caption_context: str = "",
) -> ExtractedRecipe:
    """Read the verbatim transcript and extract structured ingredients and step-by-step instructions."""
    recipe, _in_tok, _out_tok = extract_recipe_from_transcript_usage(
        transcript, cfg, caption_context=caption_context
    )
    return recipe


def test_openai_connection(cfg: AppConfig) -> dict:
    """Verify the configured OpenAI (ChatGPT API) key and model respond cleanly."""
    api_key, _source = get_effective_openai_key(cfg)
    if not api_key:
        raise RuntimeError("No OpenAI API key configured. Open Settings to add your key (or set OPENAI_API_KEY in .env).")

    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=json.dumps(
            {
                "model": cfg.openai_model,
                "messages": [{"role": "user", "content": "Reply with OK."}],
                "temperature": 0.0,
            }
        ).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:400]
        raise RuntimeError(f"OpenAI returned HTTP {exc.code}: {body}") from exc
    reply = str(data.get("choices", [{}])[0].get("message", {}).get("content", "")).strip()
    return {"ok": True, "model": cfg.openai_model, "reply": reply[:80]}


def extract_recipe_with_openai_usage(
    transcript: str,
    cfg: AppConfig,
    *,
    caption_context: str = "",
) -> tuple[ExtractedRecipe, int, int]:
    """Extract structured recipe JSON from transcript using OpenAI (ChatGPT API key)."""
    api_key, _source = get_effective_openai_key(cfg)
    if not api_key:
        raise RuntimeError("No OpenAI API key configured. Open Settings to add your key.")
    cleaned = transcript.strip()
    if not cleaned:
        raise ValueError("Transcript is empty. Cannot extract recipe.")

    system_prompt = (
        "You are an expert culinary editor. Read the verbatim transcript and return ONLY valid JSON "
        "with keys: title, description, servings, prep_time, cook_time, total_time, "
        "ingredients ([{item, quantity, unit, notes, group}]), equipment ([]), "
        "steps ([{step_number, title, instruction, duration, timestamp}]), tips ([]), tags ([]), "
        "missing_or_assumed_details ([]). Ground everything strictly in the transcript."
    )
    user_content = f"### Verbatim Transcript\n{cleaned}"
    if cfg.include_caption_context and caption_context.strip():
        user_content += f"\n\n### Optional Video Caption Context\n{caption_context.strip()}"

    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=json.dumps(
            {
                "model": cfg.openai_model,
                "temperature": 0.2,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_content},
                ],
            }
        ).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:400]
        raise RuntimeError(f"OpenAI returned HTTP {exc.code}: {body}") from exc

    raw = str(data.get("choices", [{}])[0].get("message", {}).get("content", "")).strip()
    if not raw:
        raise RuntimeError("OpenAI returned an empty recipe response.")
    usage = data.get("usage") or {}
    return (
        ExtractedRecipe.model_validate_json(raw),
        int(usage.get("prompt_tokens", 0) or 0),
        int(usage.get("completion_tokens", 0) or 0),
    )
