# TikTok Recipe Studio — Mobile QA v1.0.9

Built from `main` commit `b07c548` (`mobile-qa-v1.0.9`).

- **`app-debug-or-qa.apk`** (embedded LiteRT-LM): Sideload directly on Android for one-tap offline **Gemma 4 E2B** (~2.3 GB model download from Hugging Face) without Google Play.
- **`app-ondemand.aab`** (Google Play On-Demand `:local_gemma`): Base module is **5.68 MB** compressed (0 native `.so` libs). Upload to Google Play Internal Testing / Internal App Sharing or install wirelessly via `adb` + `bundletool --local-testing`.
