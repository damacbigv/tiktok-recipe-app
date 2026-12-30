# TikTok Recipe Studio

A local Python + web app that saves recipe TikTok videos to disk using `yt-dlp`, transcribes them verbatim with timestamps via Google Gemini, and turns the transcript into a structured ingredient checklist and step-by-step recipe card.

## Why a Local Python Backend + Web UI?

A pure browser-only app runs into CORS and authentication barriers with TikTok and cannot invoke `yt-dlp` or save MP4 files locally. Running a small local **FastAPI** server on `127.0.0.1:8765` gives you:

- Reliable local video downloads via `yt-dlp` (with optional TikTok session cookie support)
- Direct local storage for videos, thumbnails, transcripts, notes, and exported Markdown (`data/recipes/<id>/`)
- A clean browser UI with a local video player, clickable `[MM:SS]` timestamp jumps, checkable ingredients, and a Settings modal

## Features

- **Automated TikTok Video Archiving**: Paste any `tiktok.com`, `vm.tiktok.com`, or `vt.tiktok.com` URL to download the video (`video.mp4`), thumbnail, subtitles (when available), and metadata JSON locally.
- **Verbatim Timestamped Transcription**: Uploads the saved video to the Gemini Files API and runs your exact prompt:
  > `Provide a verbatim transcript of this video with timestamps. Do not summarize or paraphrase.`
  (Editable in **Settings**, with a one-click reset to default. Uploaded remote files are deleted after transcription.)
- **AI Recipe Extraction**: Feeds the transcript to Gemini with structured JSON output to produce:
  - Title, description, servings, prep/cook/total time, tags
  - Grouped, checkable ingredients (checkmarks saved in your browser per recipe)
  - Equipment list
  - Chronological step-by-step instructions with clickable video timestamp pills
  - Tips & honest notes on details not explicitly spoken in the video
- **Optional TikTok Credentials (via Cookies)**: Public TikTok videos usually download with no credentials needed. For private or login-gated videos, **Settings** supports `yt-dlp` session cookies from your browser (`Chrome`, `Safari`, `Firefox`, `Edge`, `Brave`, `Opera`) or a Netscape `cookies.txt` file/paste — never requiring your raw TikTok password.
- **Manual Transcript Fallback**: Edit or paste any transcript directly and click **Save & Extract Recipe**.
- **Free Local Mode (No API Key, 0 Cloud Tokens)**: Mix and match providers in **Settings**:
  - **Transcription**: Gemini API (fast, best accuracy) or **Local Whisper** (`faster-whisper` / `openai-whisper`, free and offline after model download)
  - **Recipe Extraction**: Gemini API (~1k text tokens), **Local Ollama LLM** (`http://127.0.0.1:11434`, structured JSON output, 0 cloud tokens), or **Basic Local Parser** (instant zero-install draft parser)
- **PDF Export**: Click **Save PDF** to export either:
  - **Multipage (US Letter)**: smart pagination keeping individual steps together, running headers, and `Page X of Y` footers for easy printing
  - **Continuous (single scrolling page)**: one seamless tall page with zero page breaks for phones, tablets, and digital cookbooks
  - Optional toggles to include/exclude the verbatim transcript, thumbnail, and personal notes
- **Export & Print**: Copy or download clean `.md` recipe cards, keep personal cooking notes, and print-friendly layout.

## Quick Start

### Prerequisites

- Python 3.11+ (tested with Python 3.14)
- `yt-dlp` (automatically installed inside `.venv` via `requirements.txt`, or via `brew install yt-dlp`)
- `ffmpeg` (recommended for merging streams and optional `.m4a` audio copies: `brew install ffmpeg`)
- A [Google AI Studio Gemini API key](https://aistudio.google.com/apikey)

### Run

```bash
./run.sh
```

The script creates `.venv`, installs dependencies if needed, launches the server on `http://127.0.0.1:8765`, and opens it in your default browser.

Or run manually:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8765
```

## Configuration & Privacy

- Click **Settings** in the app to enter your **Gemini API key**, choose a model (`gemini-3.5-flash-lite` by default), customize the transcription prompt, or optionally configure TikTok session cookies.
- You can alternatively copy `.env.example` to `.env` and set `GEMINI_API_KEY`.
- Local secrets and downloaded media live in `data/` (with `0600` file permissions on `data/config.json` and `data/tiktok_cookies.txt`) and are excluded from Git via `.gitignore`.
- The server binds strictly to `127.0.0.1` and applies strict Content Security Policy headers (no inline scripts, no `innerHTML` sinks).

## Project Structure

```text
app/
  ai.py          # Gemini Files API upload, verbatim transcription & structured extraction
  config.py      # Private local settings persistence (data/config.json)
  downloader.py  # Safe yt-dlp wrapper with TikTok URL validation & cookie support
  jobs.py        # Background job progress tracker
  main.py        # FastAPI server, REST API & security headers
  models.py      # Pydantic schemas
  storage.py     # Local recipe library & Markdown export
static/
  index.html     # Semantic UI shell, Settings <dialog>, popover toasts
  styles.css     # Editorial light/dark responsive theme
  app.js         # Vanilla ES module (safe DOM rendering)
tests/
  test_core.py   # Unit tests for validation, timestamp parsing & Markdown export
```

## Testing

```bash
.venv/bin/python -m unittest discover -s tests -v
```

## Mobile App (Android + iOS/iPadOS)

The cross-platform **Capacitor** mobile wrapper lives in [`mobile/`](mobile/) inside this same repository:

- [`mobile/README.md`](mobile/README.md) — Quick commands (`typecheck`, `test`, `build:releaseClean`, `build:devKey`, `android:artifacts`)
- [`mobile/docs/PORT_NOTES.md`](mobile/docs/PORT_NOTES.md) — API audit of this FastAPI service, CORS/CORP notes, and standalone mobile architecture
- [`mobile/RELEASE_CHECKLIST.md`](mobile/RELEASE_CHECKLIST.md) — Google Play $0.99 paid app setup, privacy disclosures, and App Store checklist
- [`mobile/ios/README_IOS_SCAFFOLD.md`](mobile/ios/README_IOS_SCAFFOLD.md) — Xcode Share Extension & App Group signing steps

*(Tag `v1.0.0` marks the desktop/web-only baseline prior to adding `mobile/`.)*
