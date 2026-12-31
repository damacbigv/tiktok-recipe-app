# Roadmap / TODO — TikTok Recipe Studio Mobile

## Future Release: On-Device Local Mobile LLMs (Zero Cloud, Zero API Key)

Leverage built-in and downloadable local models directly on phones/tablets for offline, zero-token recipe extraction and (eventually) transcription:

### Android (Pixel & Supported Devices)
- [x] **ML Kit GenAI / AICore (`Gemini Nano`)**: Integrated `com.google.mlkit:genai-prompt:1.0.0` via `GeminiNanoPlugin` + `GeminiNanoProvider` (status diagnostics, on-demand download, text recipe extraction; `minSdkVersion` bumped to 26). Note: Google's official Prompt API device support list covers Pixel 9/10/11+ — verify `checkStatus()` on Pixel 8 Pro.
- [x] **Google AI Edge / LiteRT-LM (Play On-Demand Dynamic Feature Module)**: Moved `com.google.ai.edge.litertlm:litertlm-android:0.21.0` into the on-demand `:local_gemma` dynamic feature module (`SplitInstallManager` + `SplitCompat` + `LocalGemmaRuntime`) so the base APK/AAB stays lightweight (~6 MB) while preserving one-tap `gemma-4-E2B-it.litertlm` download & on-device audio transcription.
- [ ] **On-Device Audio Transcription**: Evaluate `whisper.cpp` (ARM64 NEON / NPU) for offline verbatim timestamped transcription directly from the temp TikTok MP4 stream. *(Note: Gemma 4 E2B native audio transcription is already integrated for spoken audio tracks.)*

### iOS / iPadOS (Equivalent Capability)
- [ ] **On-Demand AI Engine Delivery (Apple Background Assets / On-Demand Resources)**: Mirror Android's `:local_gemma` Play Dynamic Feature Module so the base iOS IPA stays small and only downloads the local LLM runtime/model weights (e.g., MLX Swift / `llama.cpp` / LiteRT-LM) when the user opts in, with pause/resume progress and one-tap removal under **Settings → Storage**.
- [ ] **Apple Foundation Models Framework**: Yes — iOS has a direct counterpart to Pixel's Gemini Nano! On Apple Intelligence-capable devices (A17 Pro+ iPhones & M-series iPads, iOS 26+), use Apple's on-device Foundation Models API with zero model download size and zero API key.
- [ ] **MLX Swift / `llama.cpp` (Metal)**: Optional fallback for older or higher-capacity devices to run quantized open-weight models (Gemma, Llama, Qwen) locally on GPU.
- [ ] **On-Device Transcription**: Evaluate Apple `Speech` (`SpeechAnalyzer` on iOS 26+) or `whisper.cpp` CoreML for offline verbatim timestamped transcription.

### Companion UX
- [ ] Add a **Device Capability Detector** that only shows on-device LLM options when the user's phone/tablet hardware supports them.
- [ ] Expose model download progress, disk usage, and one-tap **Delete Local Model** under **Settings → Storage**.
