"""Safe yt-dlp wrapper for validating and downloading TikTok recipe videos."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

from app.config import AppConfig, get_effective_cookies_file
from app.models import VideoMetadata

ALLOWED_TIKTOK_HOSTS = {
    "tiktok.com",
    "www.tiktok.com",
    "m.tiktok.com",
    "vm.tiktok.com",
    "vt.tiktok.com",
}

SAFE_ID_RE = re.compile(r"^[0-9A-Za-z_-]{1,64}$")
VIDEO_ID_FROM_URL_RE = re.compile(r"/(?:video|photo)/(\d{5,30})")
VTT_TAG_RE = re.compile(r"<[^>]+>")


def is_yt_dlp_available() -> bool:
    return bool(_resolve_yt_dlp_cmd())


def is_ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def _resolve_yt_dlp_cmd() -> list[str] | None:
    venv_bin = Path(sys.executable).parent / "yt-dlp"
    if venv_bin.is_file():
        return [str(venv_bin)]
    which_bin = shutil.which("yt-dlp")
    if which_bin:
        return [which_bin]
    return None


def validate_tiktok_url(url: str) -> str:
    cleaned = url.strip()
    if not cleaned:
        raise ValueError("Please enter a TikTok video URL.")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("https", "http"):
        raise ValueError("URL must start with https:// or http://.")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_TIKTOK_HOSTS and not host.endswith(".tiktok.com"):
        raise ValueError(
            "Only TikTok URLs (tiktok.com, vm.tiktok.com, vt.tiktok.com) are supported."
        )
    if parsed.scheme == "http":
        cleaned = "https://" + cleaned[len("http://") :]
    return cleaned


def validate_recipe_id(recipe_id: str) -> str:
    cleaned = recipe_id.strip()
    if not SAFE_ID_RE.match(cleaned):
        raise ValueError("Invalid recipe ID.")
    return cleaned


def guess_video_id(url: str) -> str | None:
    match = VIDEO_ID_FROM_URL_RE.search(url)
    return match.group(1) if match else None


def _build_cookie_args(cfg: AppConfig) -> list[str]:
    if cfg.tiktok_cookie_mode == "browser" and cfg.tiktok_browser and cfg.tiktok_browser != "none":
        return ["--cookies-from-browser", cfg.tiktok_browser]
    cookies_file = get_effective_cookies_file(cfg)
    if cookies_file is not None:
        return ["--cookies", str(cookies_file)]
    return []


def _parse_subtitle_file(path: Path) -> str:
    """Extract clean deduplicated text from a VTT or SRT subtitle file."""
    raw = path.read_text(encoding="utf-8", errors="replace")
    lines: list[str] = []
    seen_recent: list[str] = []
    for raw_line in raw.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line in ("WEBVTT", "Kind: captions", "Language: en") or line.startswith(("NOTE", "STYLE")):
            continue
        if "-->" in line or line.isdigit():
            continue
        line = VTT_TAG_RE.sub("", line).strip()
        if not line:
            continue
        if line in seen_recent[-3:]:
            continue
        lines.append(line)
        seen_recent.append(line)
    return "\n".join(lines)


def _format_duration(seconds: float | int | None) -> str:
    if seconds is None:
        return ""
    total = max(0, int(round(float(seconds))))
    mins, secs = divmod(total, 60)
    hours, mins = divmod(mins, 60)
    if hours:
        return f"{hours}:{mins:02d}:{secs:02d}"
    return f"{mins}:{secs:02d}"


def _run_yt_dlp(args: list[str], timeout_sec: int = 180) -> subprocess.CompletedProcess[str]:
    base_cmd = _resolve_yt_dlp_cmd()
    if not base_cmd:
        raise RuntimeError(
            "yt-dlp is not installed. Run `pip install yt-dlp` or install via Homebrew (`brew install yt-dlp`)."
        )
    cmd = [*base_cmd, "--no-playlist", "--no-color", *args]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("TikTok download timed out. Please try again.") from exc
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "Unknown yt-dlp error").strip()
        if "cookie" in err.lower() or "login" in err.lower() or "private" in err.lower():
            raise RuntimeError(
                f"TikTok requires authentication or blocked the request. Try configuring TikTok cookies in Settings.\nDetails: {err[:500]}"
            )
        raise RuntimeError(f"yt-dlp failed: {err[:500]}")
    return proc


def fetch_video_info(url: str, cfg: AppConfig) -> dict:
    validated_url = validate_tiktok_url(url)
    args = [*_build_cookie_args(cfg), "--dump-single-json", "--skip-download", validated_url]
    proc = _run_yt_dlp(args, timeout_sec=60)
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError("Could not parse metadata returned by yt-dlp.") from exc


def download_tiktok_video(
    url: str,
    target_dir: Path,
    cfg: AppConfig,
    existing_info: dict | None = None,
) -> VideoMetadata:
    validated_url = validate_tiktok_url(url)
    target_dir.mkdir(parents=True, exist_ok=True)
    cookie_args = _build_cookie_args(cfg)

    output_template = str(target_dir / "video.%(ext)s")
    dl_args = [
        *cookie_args,
        "--format",
        "bv*[vcodec^=avc][ext=mp4]+ba[ext=m4a]/b[vcodec^=avc][ext=mp4]/b[vcodec*=h264][ext=mp4]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
        "--merge-output-format",
        "mp4",
        "--write-info-json",
        "--write-thumbnail",
        "--convert-thumbnails",
        "jpg",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        "en.*,en",
        "--sub-format",
        "vtt/srt/best",
        "--output",
        output_template,
        validated_url,
    ]
    _run_yt_dlp(dl_args, timeout_sec=180)

    info = existing_info
    info_json_path = target_dir / "video.info.json"
    if info_json_path.is_file():
        try:
            info = json.loads(info_json_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    info = info or {}

    # Find downloaded video file
    video_file: Path | None = None
    for candidate in sorted(target_dir.glob("video.*")):
        if candidate.suffix.lower() in {".mp4", ".mov", ".mkv", ".webm"}:
            video_file = candidate
            break
    if video_file is None:
        raise RuntimeError("Video download completed, but no playable video file was saved.")

    # Optional standalone audio copy (useful for archival or audio-only workflows)
    audio_filename = ""
    if cfg.save_audio_copy and is_ffmpeg_available():
        audio_path = target_dir / "audio.m4a"
        audio_proc = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(video_file),
                "-vn",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                str(audio_path),
            ],
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        if audio_proc.returncode == 0 and audio_path.is_file():
            audio_filename = audio_path.name

    # Find thumbnail
    thumb_filename = ""
    for candidate in sorted(target_dir.glob("video.*")):
        if candidate.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
            thumb_filename = candidate.name
            break

    # Find subtitle file
    sub_filename = ""
    sub_text = ""
    for candidate in sorted(target_dir.glob("video*.vtt")) + sorted(target_dir.glob("video*.srt")):
        sub_filename = candidate.name
        try:
            sub_text = _parse_subtitle_file(candidate)
        except Exception:
            sub_text = ""
        break

    vid_id = str(info.get("id") or guess_video_id(validated_url) or target_dir.name)
    duration = info.get("duration")

    return VideoMetadata(
        video_id=validate_recipe_id(vid_id),
        url=validated_url,
        title=str(info.get("title") or info.get("fulltitle") or "").strip(),
        description=str(info.get("description") or "").strip(),
        uploader=str(info.get("uploader") or info.get("creator") or "").strip(),
        uploader_id=str(info.get("uploader_id") or "").strip(),
        duration_seconds=float(duration) if duration is not None else None,
        duration_string=str(info.get("duration_string") or _format_duration(duration)).strip(),
        upload_date=str(info.get("upload_date") or "").strip(),
        view_count=info.get("view_count"),
        like_count=info.get("like_count"),
        thumbnail_url=str(info.get("thumbnail") or "").strip(),
        webpage_url=str(info.get("webpage_url") or validated_url).strip(),
        local_video_filename=video_file.name,
        local_audio_filename=audio_filename,
        local_thumbnail_filename=thumb_filename,
        local_subtitle_filename=sub_filename,
        video_size_bytes=video_file.stat().st_size,
        subtitle_text=sub_text,
    )
