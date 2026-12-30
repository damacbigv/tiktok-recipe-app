# Roadmap / TODO — TikTok Recipe Studio Mobile

## Future Release: On-Device Local Mobile LLMs (Zero Cloud, Zero API Key)

Leverage built-in and downloadable local models directly on phones/tablets for offline, zero-token recipe extraction and (eventually) transcription:

### Android (Pixel & Supported Devices)
- [ ] **ML Kit GenAI / AICore (`Gemini Nano`)**: Investigate Google's on-device Prompt API on Pixel 8/9/10+ devices for zero-download, private recipe extraction from transcripts.
- [ ] **Google AI Edge / LiteRT / MediaPipe LLM Inference**: Support downloading open-weight models locally (e.g., Gemma 3/4 quantized `.task` / `.litertlm` bundles) similar to Google AI Edge Gallery, with storage-size warnings and delete controls.
- [ ] **On-Device Audio Transcription**: Evaluate `whisper.cpp` (ARM64 NEON / NPU) for offline verbatim timestamped transcription directly from the temp TikTok MP4 stream.

### iOS / iPadOS (Equivalent Capability)
- [ ] **Apple Foundation Models Framework**: Yes — iOS has a direct counterpart to Pixel's Gemini Nano! On Apple Intelligence-capable devices (A17 Pro+ iPhones & M-series iPads, iOS 26+), use Apple's on-device Foundation Models API with zero model download size and zero API key.
- [ ] **MLX Swift / `llama.cpp` (Metal)**: Optional fallback for older or higher-capacity devices to run quantized open-weight models (Gemma, Llama, Qwen) locally on GPU.
- [ ] **On-Device Transcription**: Evaluate Apple `Speech` (`SpeechAnalyzer` on iOS 26+) or `whisper.cpp` CoreML for offline verbatim timestamped transcription.

### Companion UX
- [ ] Add a **Device Capability Detector** that only shows on-device LLM options when the user's phone/tablet hardware supports them.
- [ ] Expose model download progress, disk usage, and one-tap **Delete Local Model** under **Settings → Storage**.
