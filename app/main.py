"""FastAPI server for TikTok Recipe Studio."""

from __future__ import annotations

import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.ai import (
    extract_recipe_from_transcript_usage,
    extract_recipe_with_openai_usage,
    test_gemini_connection,
    test_openai_connection,
    transcribe_video_with_gemini_usage,
)
from app.config import (
    DEFAULT_TRANSCRIPT_PROMPT,
    PROJECT_ROOT,
    SettingsUpdate,
    get_effective_gemini_key,
    load_config,
    to_public_settings,
    update_settings,
)
from app.downloader import (
    download_tiktok_video,
    fetch_video_info,
    guess_video_id,
    is_ffmpeg_available,
    is_yt_dlp_available,
    validate_recipe_id,
    validate_tiktok_url,
)
from app.jobs import JobManager
from app.local_ai import (
    check_ollama_status,
    check_whisper_status,
    extract_recipe_basic_local,
    extract_recipe_with_ollama,
    transcribe_video_with_local_whisper,
)
from app.models import (
    ManualTranscriptRequest,
    ProcessRequest,
    RecipeRecord,
    ReprocessRequest,
    TokenUsage,
)
from app.pdf_export import PdfLayout, generate_recipe_pdf
from app.storage import (
    delete_recipe,
    get_recipe_dir,
    list_recipes,
    load_recipe,
    parse_transcript_segments,
    render_recipe_markdown,
    save_recipe,
    utc_now_iso,
)

STATIC_DIR = PROJECT_ROOT / "static"

app = FastAPI(title="TikTok Recipe Studio", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "capacitor://localhost",
        "ionic://localhost",
        "https://localhost",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-Storage-Policy"],
)
jobs = JobManager()


class NotesUpdate(BaseModel):
    notes: str = Field(default="", max_length=20_000)


@app.middleware("http")
async def add_security_headers(request: Request, call_next) -> Response:
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), geolocation=(), microphone=()"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
    response.headers["Cross-Origin-Resource-Policy"] = (
        "cross-origin" if request.url.path.startswith("/api/media/") else "same-origin"
    )
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self'; "
        "img-src 'self' data:; "
        "media-src 'self'; "
        "connect-src 'self'; "
        "object-src 'none'; "
        "base-uri 'none'; "
        "frame-ancestors 'none'; "
        "form-action 'self'"
    )
    return response


def _run_transcription(video_path: Path, cfg, on_status) -> tuple[str, int, int, str]:
    """Run configured transcription engine and return (transcript, in_tokens, out_tokens, model_label)."""
    if cfg.transcription_provider == "whisper_local":
        text = transcribe_video_with_local_whisper(video_path, cfg, on_status=on_status)
        return text, 0, 0, f"local-whisper:{cfg.local_whisper_model}"
    text, in_tok, out_tok = transcribe_video_with_gemini_usage(video_path, cfg, on_status=on_status)
    return text, in_tok, out_tok, cfg.gemini_model


def _run_recipe_extraction(transcript: str, cfg, *, caption_context: str = "", title_hint: str = "") -> tuple:
    """Run configured recipe extraction engine and return (recipe, in_tokens, out_tokens, model_label)."""
    if cfg.recipe_provider == "openai":
        recipe, in_tok, out_tok = extract_recipe_with_openai_usage(
            transcript, cfg, caption_context=caption_context
        )
        return recipe, in_tok, out_tok, f"openai:{cfg.openai_model}"
    if cfg.recipe_provider == "ollama":
        recipe = extract_recipe_with_ollama(transcript, cfg, caption_context=caption_context)
        return recipe, 0, 0, f"ollama:{cfg.ollama_model}"
    if cfg.recipe_provider == "basic_local":
        recipe = extract_recipe_basic_local(transcript, title_hint=title_hint)
        return recipe, 0, 0, "basic-local-parser"
    recipe, in_tok, out_tok = extract_recipe_from_transcript_usage(
        transcript, cfg, caption_context=caption_context
    )
    return recipe, in_tok, out_tok, cfg.gemini_model


def _run_process_pipeline(job_id: str, url: str, force_redownload: bool, run_ai: bool) -> None:
    try:
        cfg = load_config()
        jobs.update(job_id, stage="validating", progress_percent=10, message="Validating TikTok URL...")
        validated_url = validate_tiktok_url(url)

        guessed_id = guess_video_id(validated_url)
        info = None
        recipe_id = guessed_id
        if not recipe_id:
            jobs.update(job_id, stage="validating", progress_percent=15, message="Resolving TikTok video ID...")
            info = fetch_video_info(validated_url, cfg)
            recipe_id = validate_recipe_id(str(info.get("id") or ""))

        recipe_dir = get_recipe_dir(recipe_id)
        existing = load_recipe(recipe_id)

        should_download = force_redownload or existing is None or not (
            existing.metadata.local_video_filename
            and (recipe_dir / existing.metadata.local_video_filename).is_file()
        )

        if should_download:
            jobs.update(
                job_id,
                recipe_id=recipe_id,
                stage="downloading",
                progress_percent=25,
                message="Downloading TikTok video locally via yt-dlp...",
            )
            metadata = download_tiktok_video(validated_url, recipe_dir, cfg, existing_info=info)
            now = utc_now_iso()
            record = RecipeRecord(
                id=recipe_id,
                created_at=existing.created_at if existing else now,
                updated_at=now,
                status="downloaded",
                source_url=validated_url,
                metadata=metadata,
                transcript_prompt=cfg.transcript_prompt or DEFAULT_TRANSCRIPT_PROMPT,
                transcript_raw=existing.transcript_raw if existing and not force_redownload else "",
                transcript_segments=existing.transcript_segments if existing and not force_redownload else [],
                recipe=existing.recipe if existing and not force_redownload else None,
                model_used=existing.model_used if existing and not force_redownload else "",
                token_usage=existing.token_usage if existing and not force_redownload else None,
                notes=existing.notes if existing else "",
            )
            save_recipe(record)
        else:
            record = existing
            assert record is not None
            jobs.update(
                job_id,
                recipe_id=recipe_id,
                stage="downloading",
                progress_percent=35,
                message="Using already-saved local video file...",
            )

        gemini_key, _ = get_effective_gemini_key(cfg)
        needs_gemini = (cfg.transcription_provider == "gemini") or (cfg.recipe_provider == "gemini")
        want_ai = run_ai and cfg.auto_transcribe
        if not want_ai:
            jobs.update(
                job_id,
                recipe_id=record.id,
                stage="completed",
                progress_percent=100,
                message="Video saved locally.",
            )
            return

        if needs_gemini and not gemini_key:
            jobs.update(
                job_id,
                recipe_id=record.id,
                stage="completed",
                progress_percent=100,
                message="Video saved locally. Add a Gemini API key or switch to Free Local Mode in Settings.",
            )
            return

        video_path = recipe_dir / record.metadata.local_video_filename

        def _on_status(stage, pct, msg):
            jobs.update(job_id, recipe_id=record.id, stage=stage, progress_percent=pct, message=msg)

        transcript, tr_in, tr_out, tr_model = _run_transcription(video_path, cfg, _on_status)
        record.transcript_prompt = (
            cfg.transcript_prompt or DEFAULT_TRANSCRIPT_PROMPT
            if cfg.transcription_provider == "gemini"
            else f"Local Whisper ({cfg.local_whisper_model}) verbatim timestamped transcription"
        )
        record.transcript_raw = transcript
        record.transcript_segments = parse_transcript_segments(transcript)
        record.status = "transcribed"
        record.model_used = tr_model
        record.error_message = ""
        save_recipe(record)

        extract_label = (
            f"Ollama ({cfg.ollama_model})"
            if cfg.recipe_provider == "ollama"
            else "Basic Local Parser"
            if cfg.recipe_provider == "basic_local"
            else f"Gemini ({cfg.gemini_model})"
        )
        jobs.update(
            job_id,
            recipe_id=record.id,
            stage="extracting_recipe",
            progress_percent=85,
            message=f"Reading transcript with {extract_label}...",
        )
        extracted, rp_in, rp_out, rp_model = _run_recipe_extraction(
            transcript,
            cfg,
            caption_context=record.metadata.description or record.metadata.title,
            title_hint=record.metadata.title,
        )
        record.recipe = extracted
        record.status = "complete"
        record.model_used = tr_model if tr_model == rp_model else f"{tr_model} + {rp_model}"
        total_tok = tr_in + tr_out + rp_in + rp_out
        record.token_usage = TokenUsage(
            transcription_input_tokens=tr_in,
            transcription_output_tokens=tr_out,
            recipe_input_tokens=rp_in,
            recipe_output_tokens=rp_out,
            total_tokens=total_tok,
            is_local_free=(total_tok == 0),
        )
        record.error_message = ""

        jobs.update(job_id, recipe_id=record.id, stage="saving", progress_percent=95, message="Saving recipe locally...")
        save_recipe(record)
        jobs.update(
            job_id,
            recipe_id=record.id,
            stage="completed",
            progress_percent=100,
            message="Done! Video saved, transcribed, and recipe extracted.",
        )
    except Exception as exc:
        err_msg = str(exc).strip() or "Unexpected error during processing."
        current = jobs.get(job_id)
        if current and current.recipe_id:
            try:
                rec = load_recipe(current.recipe_id)
                if rec:
                    rec.error_message = err_msg
                    save_recipe(rec)
            except Exception:
                pass
        jobs.update(
            job_id,
            stage="failed",
            progress_percent=100,
            message="Processing failed.",
            error=err_msg,
        )


def _run_reprocess_pipeline(job_id: str, recipe_id: str, run_transcribe: bool, run_recipe: bool) -> None:
    try:
        cfg = load_config()
        record = load_recipe(recipe_id)
        if record is None:
            raise RuntimeError("Recipe not found.")
        recipe_dir = get_recipe_dir(recipe_id)

        tr_in = record.token_usage.transcription_input_tokens if record.token_usage else 0
        tr_out = record.token_usage.transcription_output_tokens if record.token_usage else 0
        rp_in = record.token_usage.recipe_input_tokens if record.token_usage else 0
        rp_out = record.token_usage.recipe_output_tokens if record.token_usage else 0
        tr_model = record.model_used

        if run_transcribe:
            video_path = recipe_dir / record.metadata.local_video_filename
            if not video_path.is_file():
                raise RuntimeError("Local video file is missing. Re-download the video first.")

            def _on_status(stage, pct, msg):
                jobs.update(job_id, recipe_id=recipe_id, stage=stage, progress_percent=pct, message=msg)

            transcript, tr_in, tr_out, tr_model = _run_transcription(video_path, cfg, _on_status)
            record.transcript_prompt = (
                cfg.transcript_prompt or DEFAULT_TRANSCRIPT_PROMPT
                if cfg.transcription_provider == "gemini"
                else f"Local Whisper ({cfg.local_whisper_model}) verbatim timestamped transcription"
            )
            record.transcript_raw = transcript
            record.transcript_segments = parse_transcript_segments(transcript)
            record.status = "transcribed"
            record.model_used = tr_model
            record.error_message = ""
            save_recipe(record)

        if run_recipe:
            if not record.transcript_raw.strip():
                raise RuntimeError("No transcript available yet. Transcribe the video or paste a transcript first.")
            extract_label = (
                f"Ollama ({cfg.ollama_model})"
                if cfg.recipe_provider == "ollama"
                else "Basic Local Parser"
                if cfg.recipe_provider == "basic_local"
                else f"Gemini ({cfg.gemini_model})"
            )
            jobs.update(
                job_id,
                recipe_id=recipe_id,
                stage="extracting_recipe",
                progress_percent=82,
                message=f"Reading transcript with {extract_label}...",
            )
            extracted, rp_in, rp_out, rp_model = _run_recipe_extraction(
                record.transcript_raw,
                cfg,
                caption_context=record.metadata.description or record.metadata.title,
                title_hint=record.metadata.title,
            )
            record.recipe = extracted
            record.status = "complete"
            record.model_used = rp_model if not run_transcribe else (tr_model if tr_model == rp_model else f"{tr_model} + {rp_model}")
            total_tok = tr_in + tr_out + rp_in + rp_out
            record.token_usage = TokenUsage(
                transcription_input_tokens=tr_in,
                transcription_output_tokens=tr_out,
                recipe_input_tokens=rp_in,
                recipe_output_tokens=rp_out,
                total_tokens=total_tok,
                is_local_free=(total_tok == 0),
            )
            record.error_message = ""
            save_recipe(record)

        jobs.update(
            job_id,
            recipe_id=recipe_id,
            stage="completed",
            progress_percent=100,
            message="Recipe updated.",
        )
    except Exception as exc:
        err_msg = str(exc).strip() or "Unexpected error during AI processing."
        try:
            rec = load_recipe(recipe_id)
            if rec:
                rec.error_message = err_msg
                save_recipe(rec)
        except Exception:
            pass
        jobs.update(
            job_id,
            stage="failed",
            progress_percent=100,
            message="Processing failed.",
            error=err_msg,
        )


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/settings")
def get_settings():
    cfg = load_config()
    return to_public_settings(cfg, is_yt_dlp_available(), is_ffmpeg_available())


@app.put("/api/settings")
def put_settings(payload: SettingsUpdate):
    try:
        cfg = update_settings(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return to_public_settings(cfg, is_yt_dlp_available(), is_ffmpeg_available())


@app.get("/api/local-ai/status")
def get_local_ai_status():
    cfg = load_config()
    return {
        "whisper": check_whisper_status(),
        "ollama": check_ollama_status(cfg.ollama_base_url),
    }


@app.post("/api/settings/test-gemini")
def post_test_gemini():
    cfg = load_config()
    try:
        return test_gemini_connection(cfg)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/settings/test-openai")
def post_test_openai():
    cfg = load_config()
    try:
        return test_openai_connection(cfg)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/recipes")
def api_list_recipes():
    return [r.model_dump() for r in list_recipes()]


@app.get("/api/recipes/{recipe_id}")
def api_get_recipe(recipe_id: str):
    try:
        record = load_recipe(recipe_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Recipe not found.")
    return record.model_dump()


@app.delete("/api/recipes/{recipe_id}")
def api_delete_recipe(recipe_id: str):
    try:
        removed = delete_recipe(recipe_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="Recipe not found.")
    return {"deleted": True, "id": recipe_id}


@app.patch("/api/recipes/{recipe_id}/notes")
def api_update_notes(recipe_id: str, payload: NotesUpdate):
    try:
        record = load_recipe(recipe_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Recipe not found.")
    record.notes = payload.notes
    save_recipe(record)
    return record.model_dump()


@app.post("/api/recipes/{recipe_id}/transcript")
def api_set_transcript(recipe_id: str, payload: ManualTranscriptRequest):
    try:
        record = load_recipe(recipe_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Recipe not found.")

    record.transcript_raw = payload.transcript_raw.strip()
    record.transcript_segments = parse_transcript_segments(record.transcript_raw)
    if not record.recipe:
        record.status = "transcribed"
    record.error_message = ""
    save_recipe(record)

    job = None
    if payload.extract_recipe:
        job = jobs.create(url=record.source_url, recipe_id=record.id)
        thread = threading.Thread(
            target=_run_reprocess_pipeline,
            args=(job.job_id, record.id, False, True),
            daemon=True,
        )
        thread.start()

    return {
        "recipe": record.model_dump(),
        "job": job.model_dump() if job else None,
    }


@app.post("/api/recipes/{recipe_id}/reprocess")
def api_reprocess_recipe(recipe_id: str, payload: ReprocessRequest):
    try:
        record = load_recipe(recipe_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Recipe not found.")
    if not payload.run_transcribe and not payload.run_recipe:
        raise HTTPException(status_code=400, detail="Choose transcription and/or recipe extraction.")

    job = jobs.create(url=record.source_url, recipe_id=record.id)
    thread = threading.Thread(
        target=_run_reprocess_pipeline,
        args=(job.job_id, record.id, payload.run_transcribe, payload.run_recipe),
        daemon=True,
    )
    thread.start()
    return job.model_dump()


@app.get("/api/recipes/{recipe_id}/markdown")
def api_recipe_markdown(recipe_id: str):
    try:
        record = load_recipe(recipe_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Recipe not found.")
    md = render_recipe_markdown(record)
    return PlainTextResponse(
        md,
        headers={
            "Content-Disposition": f'attachment; filename="recipe-{validate_recipe_id(recipe_id)}.md"'
        },
    )


@app.get("/api/recipes/{recipe_id}/pdf")
def api_recipe_pdf(
    recipe_id: str,
    layout: PdfLayout = Query(default="multipage"),
    include_transcript: bool = Query(default=True),
    include_notes: bool = Query(default=True),
    include_thumbnail: bool = Query(default=True),
):
    try:
        record = load_recipe(recipe_id)
        recipe_dir = get_recipe_dir(recipe_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Recipe not found.")

    pdf_bytes = generate_recipe_pdf(
        record,
        recipe_dir,
        layout=layout,
        include_transcript=include_transcript,
        include_notes=include_notes,
        include_thumbnail=include_thumbnail,
    )
    safe_id = validate_recipe_id(recipe_id)
    filename = f"recipe-{safe_id}-{layout}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/media/{recipe_id}/{filename}")
def api_media(recipe_id: str, filename: str):
    try:
        recipe_dir = get_recipe_dir(recipe_id).resolve()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Strictly prevent path traversal
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    target = (recipe_dir / filename).resolve()
    if target.parent != recipe_dir or not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found.")

    allowed_exts = {".mp4", ".mov", ".mkv", ".webm", ".m4a", ".jpg", ".jpeg", ".png", ".webp", ".vtt", ".srt", ".txt"}
    if target.suffix.lower() not in allowed_exts:
        raise HTTPException(status_code=403, detail="File type not served.")
    return FileResponse(target)


@app.post("/api/process")
def api_process(payload: ProcessRequest):
    try:
        validated_url = validate_tiktok_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    job = jobs.create(url=validated_url, recipe_id=guess_video_id(validated_url))
    thread = threading.Thread(
        target=_run_process_pipeline,
        args=(job.job_id, validated_url, payload.force_redownload, payload.run_ai),
        daemon=True,
    )
    thread.start()
    return job.model_dump()


@app.get("/api/jobs/{job_id}")
def api_get_job(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    return job.model_dump()


@app.get("/api/jobs")
def api_list_jobs():
    return [j.model_dump() for j in jobs.list_recent()]


@app.get("/")
def serve_index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
