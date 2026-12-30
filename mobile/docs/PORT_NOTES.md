# Backend & Port Notes — TikTok Recipe Studio Mobile

Audit performed against the live v1.0.0 FastAPI service at `http://127.0.0.1:8765/` (`tiktok-recipe-app`, tag `v1.0.0`, commit `ad8d24e`).

## 1. Existing API Surface (`http://127.0.0.1:8765`)

| Method | Route | Purpose | Mobile Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Liveness check (`{"status":"ok"}`) | Used by mobile Companion Backend ping |
| `GET` | `/api/settings` | Returns masked public settings (`has_gemini_api_key`, providers, model, prompt) | Does **not** return raw API keys |
| `PUT` | `/api/settings` | Saves settings to local `data/config.json` (`0600`) | Server-side only; mobile BYOK keys live in Android Keystore / iOS Keychain |
| `GET` | `/api/local-ai/status` | Checks local Whisper & Ollama availability/models | Useful when tethered to a desktop companion server |
| `POST` | `/api/settings/test-gemini` | Verifies desktop server's Gemini key | Mobile BYOK tests keys directly from device via `GeminiBYOKProvider` |
| `GET` | `/api/recipes` | Lists saved `RecipeRecord[]` sorted by `updated_at` desc | Includes full metadata, transcript, structured recipe, and `token_usage` |
| `GET` | `/api/recipes/{id}` | Fetches single `RecipeRecord` | `id` strictly validated against `^[0-9A-Za-z_-]{1,64}$` |
| `DELETE` | `/api/recipes/{id}` | Deletes `data/recipes/{id}/` from server disk | Safe when user opts to delete |
| `PATCH` | `/api/recipes/{id}/notes` | Updates personal notes (`{notes}`) | Syncs notes to companion server when connected |
| `POST` | `/api/recipes/{id}/transcript` | Saves manual transcript & optionally extracts recipe | Supports key-free/manual fallback |
| `POST` | `/api/recipes/{id}/reprocess` | Re-runs transcription and/or recipe extraction | Returns background `JobStatus` |
| `GET` | `/api/recipes/{id}/markdown` | Downloads Markdown recipe card | Also supported offline client-side in mobile app |
| `GET` | `/api/recipes/{id}/pdf` | ReportLab PDF export (`layout=multipage\|continuous`) | Mobile app offers companion PDF + client-side printable/continuous export |
| `GET` | `/api/media/{id}/{filename}` | Serves local `.mp4`, `.jpg`, `.m4a`, `.vtt`, `.txt` | **Blocked cross-origin** unless CORP header is relaxed (see §2) |
| `POST` | `/api/process` | Starts async pipeline (`{url, force_redownload, run_ai}`) | Returns `{job_id, stage, progress_percent, message}` |
| `GET` | `/api/jobs/{job_id}` | Polls job progress (`queued` -> `completed`/`failed`) | Polled every 1s by client |
| `GET` | `/api/jobs` | Lists recent jobs | Optional diagnostics |

## 2. Verified CORS, CORP & CSP Gaps (Must Address for Companion Hosting)

Live preflight check performed:
```text
OPTIONS http://127.0.0.1:8765/api/process
Origin: capacitor://localhost
Access-Control-Request-Method: POST
-> HTTP/1.1 405 Method Not Allowed (NO Access-Control-Allow-Origin header)
```

Additionally, the v1.0.0 middleware emits:
- `Cross-Origin-Resource-Policy: same-origin` — blocks Capacitor WebView (`capacitor://localhost` on iOS, `https://localhost` on Android) from loading `<img src=".../api/media/...">` and `<video src=".../api/media/...">` directly.
- `X-Frame-Options: DENY` and strict `Content-Security-Policy` (`default-src 'self'`).

**Required backend update if deploying a companion server for mobile:**
1. Add FastAPI `CORSMiddleware` with explicit allowlist:
   ```python
   allow_origins=[
       "capacitor://localhost",
       "ionic://localhost",
       "https://localhost",
       "http://localhost:5174",
   ]
   ```
2. Change `Cross-Origin-Resource-Policy` on `/api/media/*` from `same-origin` to `cross-origin` (or `same-site` when behind a reverse proxy).
3. Support an optional `X-Storage-Policy: auto_delete` header on `POST /api/process` so the backend deletes `video.mp4` inside a `finally` block after transcription completes (keeping only `record.json`, `transcript.txt`, and `recipe.json`).

## 3. Sample Payload Shape (`GET /api/recipes`)

Observed from live recipe `7697597409840450830`:
- Top-level fields: `id`, `created_at`, `updated_at`, `status` (`downloaded|transcribed|complete|error`), `source_url`, `metadata`, `transcript_prompt`, `transcript_raw`, `transcript_segments[]`, `recipe`, `model_used`, `token_usage`, `notes`, `error_message`.
- `metadata` includes: `video_id`, `url`, `title`, `description`, `uploader`, `duration_seconds`, `duration_string`, `local_video_filename`, `local_thumbnail_filename`, `video_size_bytes`.
- `recipe` includes: `title`, `description`, `servings`, `prep_time`, `cook_time`, `total_time`, `ingredients[]`, `equipment[]`, `steps[]`, `tips[]`, `tags[]`, `missing_or_assumed_details[]`.

## 4. Mobile App Architecture Assumptions

1. **No Mandatory Desktop Server:** Because a $0.99 App Store / Google Play user will not have `http://127.0.0.1:8765` running on their phone, the mobile app runs **standalone first**:
   - Normalizes TikTok URLs (including `vm.tiktok.com` / `vt.tiktok.com` short links & share-sheet text).
   - Uses **Open/Default LLM** mode by default (no Gemini API key required on first launch): accepts user-configured open endpoints (e.g., Ollama / OpenAI-compatible free tier), Companion Backend URL, or instant local heuristic draft extraction.
   - Offers **Advanced / BYOK** mode where users paste their own Gemini API key into **Android Keystore** / **iOS Keychain** (never `localStorage`) and call Gemini directly via `GeminiBYOKProvider`.
2. **Streaming-First & Storage Respect:**
   - The mobile app **never** permanently downloads full TikTok `.mp4` files by default.
   - Default `storagePolicy` is `auto_delete` ("Auto-Delete After Processing"); any temporary cached media or blob metadata is removed inside a `finally` block.
   - Users can switch to `keep_local` and inspect/wipe cached items anytime with **Clear Cached Media**.
3. **No Embedded Secrets in Paid Binaries:**
   - `releaseClean` and `storeArtifacts` builds run `scripts/secret-scan.mjs` to guarantee zero `AIza`, `AQ.Ab8`, OpenAI, GitHub, or private key patterns ship inside the bundle.
   - `devKey` variant loads `VITE_DEV_GEMINI_KEY` exclusively from gitignored `.env.devkey.local` and is explicitly blocked from release/Play packaging.
4. **Loopback / LAN Testing Note:**
   - On Android Emulator, desktop localhost is reachable at `http://10.0.2.2:8765`.
   - On physical phones, use the Mac's LAN IP (e.g., `http://192.168.1.x:8765`) with `--host 0.0.0.0` and CORS enabled.
