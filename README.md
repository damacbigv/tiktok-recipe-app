# TikTok Recipe Studio — Mobile QA v1.0.10

Built from `main` commit `6156e51` (`mobile-qa-v1.0.10`).

- **`app-debug-or-qa.apk`** (embedded LiteRT-LM): Sideload directly on Android for one-tap offline **Gemma 4 E2B** (~2.3 GB model download from Hugging Face) without Google Play.
- **`app-ondemand.aab`** (Google Play On-Demand `:local_gemma`): Base module stays ~5.7 MB compressed (0 native `.so` libs). Upload to Google Play Internal Testing / Internal App Sharing or install wirelessly via `adb` + `bundletool --local-testing`.

Highlights in `v1.0.10`: visual Cookbook grid, tag & ingredient search, grouped ingredients, clean `Recipe` / `Transcript & Source` tabs, inline recipe editor, first-launch sample recipe, non-blocking Share queue, Undo delete toast, IndexedDB persistence with automatic migration, and JSON backup export/import.
