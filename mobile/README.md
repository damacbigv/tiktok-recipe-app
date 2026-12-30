# TikTok Recipe Studio Mobile (Android + iOS/iPadOS)

Cross-platform **Capacitor** mobile workspace wrapping **TikTok Recipe Studio** as a **$0.99 paid app** (no ads, no paywalled core features).

## Quick Commands

```bash
npm install
npm run typecheck
npm test
npm run build:releaseClean   # Production bundle + automated secret scan
npm run build:devKey         # Local testing only (blocked in CI / release builds)
npm run android:artifacts    # Builds signed API 36 AAB + QA APKs in artifacts/
```

## Key Docs
- [`docs/PORT_NOTES.md`](docs/PORT_NOTES.md) — API audit of `http://127.0.0.1:8765`, CORS/CORP notes, and mobile standalone assumptions
- [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md) — Google Play $0.99 pricing, privacy policy disclosures, and App Store steps
- [`ios/README_IOS_SCAFFOLD.md`](ios/README_IOS_SCAFFOLD.md) — Xcode Share Extension & App Group signing steps
- [`TODO.md`](TODO.md) — Future roadmap (on-device Pixel Gemini Nano / LiteRT & iOS Foundation Models / MLX LLMs)
