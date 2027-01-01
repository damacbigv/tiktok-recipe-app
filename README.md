# TikTok Recipe Studio — Mobile QA v1.0.12

Built from `main` commit `e5265d9` (`mobile-qa-v1.0.12`).

- **`app-debug-or-qa.apk`** (embedded LiteRT-LM): Sideload directly on Android for one-tap offline **Gemma 4 E2B** without Google Play.
- **`app-ondemand.aab`** (Google Play On-Demand `:local_gemma`): Base module stays ~5.7 MB compressed (0 native `.so` libs).

Highlights in `v1.0.12`:
- Crisp high-res TikTok thumbnails (up to **600px wide**, max 1080px tall, JPEG quality **84**, no upscaling — upgraded from `101×180` q76).
- Hides placeholder stat/time badges like `"Not specified"`, `"N/A"`, and `"None"` across recipe cards, sidebar, Recipe view, and PDF exports.
