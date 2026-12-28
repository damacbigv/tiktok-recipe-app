"""Free local (no API key, zero cloud token) transcription & recipe extraction providers."""

from __future__ import annotations

import importlib.util
import json
import re
import shutil
import urllib.error
import urllib.request
from pathlib import Path

from app.config import AppConfig
from app.models import ExtractedRecipe, Ingredient, RecipeStep

JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(\{.*\})\s*```", re.DOTALL)
SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")
TEMP_RE = re.compile(r"\b(\d{3}\s*(?:degrees|°f?|f\b|c\b))", re.IGNORECASE)
DURATION_RE = re.compile(
    r"\b(\d+(?:\s*(?:to|-|–)\s*\d+)?\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?))\b",
    re.IGNORECASE,
)
INGREDIENT_HINT_RE = re.compile(
    r"\b(\d+(?:/\d+)?\s*(?:cups?|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|lbs?|pounds?|grams?|g\b|kg|ml|cloves?|cans?|box(?:es)?|packs?|packages?|pinch(?:es)?|dash(?:es)?|slices?)|salt|pepper|oil|butter|cheese|garlic|onion|sauce|flour|sugar|egg|milk|cream|chicken|beef|pork|tomato|lettuce|cilantro|spray|water|rice|beans|pasta|bread)\b",
    re.IGNORECASE,
)
QTY_PHRASE_RE = re.compile(
    r"\b(?P<qty>\d+(?:\s*/\d+|\.\d+)?|one|two|three|four|half(?:\s+a)?|a\s+(?:little\s+bit\s+of|pinch\s+of|can\s+of|box\s+of|cup\s+of))\s*"
    r"(?P<unit>cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|grams?|cans?|box(?:es)?|slices?|cloves?|pinch(?:es)?|packages?|packs?)?\s*"
    r"(?:of\s+)?(?P<item>[A-Za-z][A-Za-z\s-]{2,35})",
    re.IGNORECASE,
)


def _format_ts(seconds: float) -> str:
    total = max(0, int(seconds))
    mins, secs = divmod(total, 60)
    hours, mins = divmod(mins, 60)
    if hours:
        return f"{hours:02d}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"


def check_whisper_status() -> dict:
    has_faster = importlib.util.find_spec("faster_whisper") is not None
    has_openai = importlib.util.find_spec("whisper") is not None
    has_mlx_bin = shutil.which("mlx_whisper") is not None
    has_bin = shutil.which("whisper") is not None
    available = has_faster or has_openai or has_mlx_bin or has_bin
    backend = (
        "faster-whisper"
        if has_faster
        else "openai-whisper"
        if has_openai
        else "mlx-whisper"
        if has_mlx_bin
        else "whisper-cli"
        if has_bin
        else "none"
    )
    return {
        "available": available,
        "backend": backend,
        "install_hint": "pip install faster-whisper" if not available else "",
    }


def check_ollama_status(base_url: str = "http://127.0.0.1:11434") -> dict:
    url = base_url.rstrip("/") + "/api/tags"
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
        return {
            "available": True,
            "base_url": base_url.rstrip("/"),
            "models": models,
            "install_hint": "ollama pull llama3.2" if not models else "",
        }
    except Exception:
        return {
            "available": False,
            "base_url": base_url.rstrip("/"),
            "models": [],
            "install_hint": "brew install ollama && ollama serve && ollama pull llama3.2",
        }


def transcribe_video_with_local_whisper(
    video_path: Path,
    cfg: AppConfig,
    on_status=None,
) -> str:
    """Transcribe locally with faster-whisper or openai-whisper (free, no API key)."""
    if not video_path.is_file():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    model_size = (cfg.local_whisper_model or "base").strip()
    if on_status:
        on_status(
            "transcribing",
            55,
            f"Transcribing locally with Whisper ({model_size}) — first run downloads model weights...",
        )

    if importlib.util.find_spec("faster_whisper") is not None:
        from faster_whisper import WhisperModel

        model = WhisperModel(model_size, device="cpu", compute_type="int8")
        segments, _info = model.transcribe(str(video_path), vad_filter=True)
        lines = []
        for seg in segments:
            text = (seg.text or "").strip()
            if text:
                lines.append(f"{_format_ts(seg.start)} - {text}")
        if not lines:
            raise RuntimeError("Local Whisper did not detect any speech in the video.")
        return "\n".join(lines)

    if importlib.util.find_spec("whisper") is not None:
        import whisper

        model = whisper.load_model(model_size)
        result = model.transcribe(str(video_path))
        lines = []
        for seg in result.get("segments", []):
            text = (seg.get("text") or "").strip()
            if text:
                lines.append(f"{_format_ts(float(seg.get('start', 0)))} - {text}")
        if not lines:
            raise RuntimeError("Local Whisper did not detect any speech in the video.")
        return "\n".join(lines)

    raise RuntimeError(
        "Local Whisper is not installed yet. Install it inside the app environment with: "
        "`.venv/bin/pip install faster-whisper` (free, runs locally on your Mac with no API key)."
    )


def extract_recipe_with_ollama(
    transcript: str,
    cfg: AppConfig,
    *,
    caption_context: str = "",
) -> ExtractedRecipe:
    """Extract a structured recipe using a free local Ollama model (no API key, 0 cloud tokens)."""
    cleaned = transcript.strip()
    if not cleaned:
        raise ValueError("Transcript is empty. Cannot extract recipe.")

    base_url = (cfg.ollama_base_url or "http://127.0.0.1:11434").rstrip("/")
    model = (cfg.ollama_model or "llama3.2").strip()

    status = check_ollama_status(base_url)
    if not status["available"]:
        raise RuntimeError(
            f"Ollama is not running at {base_url}. Install & start Ollama (`brew install ollama && ollama serve && ollama pull {model}`), "
            "or switch Recipe Extraction to 'Basic Local Parser' or 'Gemini'."
        )

    system_prompt = (
        "You are a culinary editor. Read the provided verbatim video transcript and output valid JSON "
        "matching the exact schema with ingredients and chronological step-by-step instructions. "
        "Ground everything strictly in the transcript. Preserve MM:SS timestamps on steps. "
        "Note any unstated quantities/temperatures in missing_or_assumed_details."
    )
    user_content = f"### Verbatim Transcript\n{cleaned}"
    if cfg.include_caption_context and caption_context.strip():
        user_content += f"\n\n### Optional Video Caption Context\n{caption_context.strip()}"

    payload = {
        "model": model,
        "stream": False,
        "format": ExtractedRecipe.model_json_schema(),
        "options": {"temperature": 0.2},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ],
    }

    req = urllib.request.Request(
        f"{base_url}/api/chat",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:400]
        raise RuntimeError(f"Ollama returned HTTP {exc.code}: {body}") from exc
    except Exception as exc:
        raise RuntimeError(f"Ollama request failed: {exc}") from exc

    raw = (data.get("message", {}).get("content") or "").strip()
    if not raw:
        raise RuntimeError("Ollama returned an empty response.")
    fence_match = JSON_FENCE_RE.search(raw)
    if fence_match:
        raw = fence_match.group(1)
    return ExtractedRecipe.model_validate_json(raw)


def extract_recipe_basic_local(
    transcript: str,
    *,
    title_hint: str = "",
) -> ExtractedRecipe:
    """Zero-dependency heuristic parser that builds a draft recipe directly from the transcript."""
    from app.storage import parse_transcript_segments

    segments = parse_transcript_segments(transcript)
    steps: list[RecipeStep] = []
    seen_items: set[str] = set()
    ingredients: list[Ingredient] = []

    def _scan_ingredients(text: str) -> None:
        for match in QTY_PHRASE_RE.finditer(text):
            unit = (match.group("unit") or "").strip()
            item = re.sub(r"\s+", " ", match.group("item")).strip(" ,.;:!?")
            item = re.split(r"\b(?:and|or|then|to|in|on|with|for|at)\b", item, maxsplit=1)[0].strip()
            if len(item) < 3:
                continue
            key = item.lower()
            if key in seen_items:
                continue
            if not unit and not INGREDIENT_HINT_RE.search(item):
                continue
            seen_items.add(key)
            ingredients.append(
                Ingredient(
                    quantity=(match.group("qty") or "").strip(),
                    unit=unit,
                    item=item,
                )
            )

    if segments:
        step_num = 1
        for seg in segments:
            _scan_ingredients(seg.text)
            dur_match = DURATION_RE.search(seg.text)
            steps.append(
                RecipeStep(
                    step_number=step_num,
                    title="",
                    instruction=seg.text,
                    duration=dur_match.group(1) if dur_match else "",
                    timestamp=seg.timestamp,
                )
            )
            step_num += 1
    else:
        for idx, sent in enumerate(SENTENCE_SPLIT_RE.split(transcript.strip()), start=1):
            sent = sent.strip()
            if not sent:
                continue
            _scan_ingredients(sent)
            dur_match = DURATION_RE.search(sent)
            steps.append(
                RecipeStep(
                    step_number=idx,
                    instruction=sent,
                    duration=dur_match.group(1) if dur_match else "",
                )
            )

    clean_title = (title_hint or "Draft Recipe").strip()
    if clean_title.startswith("#") or len(clean_title) > 70:
        clean_title = "Draft Recipe (Basic Local Parser)"

    return ExtractedRecipe(
        title=clean_title,
        description="Draft recipe extracted locally with the zero-API-key heuristic parser. Review quantities and steps against the video.",
        ingredients=ingredients,
        steps=steps,
        tags=["local-draft"],
        missing_or_assumed_details=[
            "Generated with the zero-dependency rule-based parser (no LLM). For cleaner ingredients and grouped steps, use local Ollama or Gemini."
        ],
    )
