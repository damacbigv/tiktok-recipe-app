package com.damacbigv.tiktokrecipestudio

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.StatFs
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.min

/**
 * Native Capacitor plugin for one-tap downloadable, fully offline on-device Gemma 4 E2B
 * powered by Google AI Edge LiteRT-LM (com.google.ai.edge.litertlm:litertlm-android).
 *
 * Supports BOTH:
 *  - Automatic on-device TikTok audio transcription (MediaExtractor/MediaCodec -> 16 kHz mono WAV chunks -> Gemma 4 audio encoder)
 *  - Structured recipe JSON extraction from transcripts
 *
 * Works on ARM64 Android devices including Pixel 8 Pro with no AICore restriction,
 * no Hugging Face login, no API key, and no cloud AI calls after the one-time download.
 */
@CapacitorPlugin(name = "LocalGemma")
class LocalGemmaPlugin : Plugin() {
    companion object {
        private const val TAG = "LocalGemmaPlugin"
        private const val EVENT_PROGRESS = "downloadProgress"
        private const val EVENT_TRANSCRIBE_PROGRESS = "transcribeProgress"
        private const val MODELS_DIR = "local_models"
        private const val MODEL_FILENAME = "gemma-4-E2B-it.litertlm"
        private const val PART_FILENAME = "$MODEL_FILENAME.part"
        private const val MODEL_DISPLAY_NAME = "Gemma 4 E2B"
        private const val MODEL_URL =
            "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm"
        private const val EXPECTED_BYTES = 2_481_831_936L
        private const val MIN_FREE_BUFFER_BYTES = 250L * 1024L * 1024L
        private const val PROGRESS_EMIT_INTERVAL_MS = 220L
        private const val MAX_REDIRECTS = 10

        // Gemma 4 E2B audio encoder expects 16 kHz mono audio, max 30 seconds per clip.
        private const val TARGET_SAMPLE_RATE = 16_000
        private const val CHUNK_SECONDS = 28
        private const val MAX_SAMPLES_PER_CHUNK = TARGET_SAMPLE_RATE * CHUNK_SECONDS
        private const val MIN_CHUNK_SAMPLES = (TARGET_SAMPLE_RATE * 0.4).toInt()
        private const val MAX_AUDIO_CHUNKS = 12 // ~5.6 minutes cap
        private const val CODEC_TIMEOUT_US = 15_000L
    }

    private data class AudioChunk(val file: File, val startSeconds: Int)

    // LiteRT-LM mandate: single-thread executor exclusively owns Engine creation, inference, and close().
    private val engineExecutor = Executors.newSingleThreadExecutor()
    private val downloadExecutor = Executors.newSingleThreadExecutor()
    private val mediaExecutor = Executors.newSingleThreadExecutor()

    private val isDownloading = AtomicBoolean(false)
    private val cancelRequested = AtomicBoolean(false)
    private val downloadedBytes = AtomicLong(0L)
    private val totalBytesRef = AtomicLong(EXPECTED_BYTES)

    @Volatile
    private var engine: Engine? = null

    @Volatile
    private var activeBackendName: String = ""

    @Volatile
    private var lastErrorMessage: String = ""

    private fun modelsDir(): File {
        val dir = File(context.filesDir, MODELS_DIR)
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun modelFile(): File = File(modelsDir(), MODEL_FILENAME)

    private fun partFile(): File = File(modelsDir(), PART_FILENAME)

    private fun availableFreeBytes(): Long {
        return try {
            val stat = StatFs(context.filesDir.absolutePath)
            stat.availableBytes
        } catch (_: Exception) {
            0L
        }
    }

    private fun isModelComplete(file: File): Boolean {
        return file.exists() && file.length() >= (EXPECTED_BYTES * 95L / 100L)
    }

    private fun buildStatusObject(): JSObject {
        val file = modelFile()
        val part = partFile()
        val ready = isModelComplete(file)
        val downloading = isDownloading.get()
        val fileBytes = if (ready) file.length() else 0L
        val partialBytes = if (part.exists()) part.length() else 0L
        val total = if (totalBytesRef.get() > 0L) totalBytesRef.get() else EXPECTED_BYTES
        val currentBytes = when {
            ready -> fileBytes
            downloading -> downloadedBytes.get().coerceAtLeast(partialBytes)
            else -> partialBytes
        }
        val pct = if (ready) {
            100
        } else if (total > 0L) {
            ((currentBytes * 100L) / total).toInt().coerceIn(0, 99)
        } else {
            0
        }

        val state = when {
            downloading -> "downloading"
            ready -> "ready"
            lastErrorMessage.isNotEmpty() -> "error"
            else -> "not_downloaded"
        }

        val msg = when (state) {
            "ready" -> "Ready to transcribe videos & extract recipes offline."
            "downloading" -> "Downloading Gemma AI… $pct%"
            "error" -> lastErrorMessage
            else -> if (partialBytes > 0L) {
                "Download paused ($pct%). Tap to resume."
            } else {
                "One-time download (~2.3 GB, Wi-Fi recommended). Works completely offline afterward."
            }
        }

        return JSObject().apply {
            put("state", state)
            put("modelName", MODEL_DISPLAY_NAME)
            put("fileSizeBytes", fileBytes)
            put("expectedBytes", EXPECTED_BYTES)
            put("partBytes", partialBytes)
            put("bytesDownloaded", currentBytes)
            put("totalBytes", total)
            put("percent", pct)
            put("freeBytes", availableFreeBytes())
            put("backend", activeBackendName)
            put("supportsAudio", true)
            put("message", msg)
        }
    }

    private fun emitProgress(
        state: String,
        bytes: Long,
        total: Long,
        message: String
    ) {
        val pct = if (state == "ready") {
            100
        } else if (total > 0L) {
            ((bytes * 100L) / total).toInt().coerceIn(0, 99)
        } else {
            0
        }
        val payload = JSObject().apply {
            put("state", state)
            put("bytesDownloaded", bytes)
            put("totalBytes", total)
            put("percent", pct)
            put("message", message)
        }
        notifyListeners(EVENT_PROGRESS, payload)
    }

    private fun emitTranscribeProgress(percent: Int, message: String) {
        notifyListeners(
            EVENT_TRANSCRIBE_PROGRESS,
            JSObject().apply {
                put("percent", percent.coerceIn(0, 100))
                put("message", message)
            }
        )
    }

    private fun openConnectionFollowingRedirects(startUrl: String, rangeStart: Long): HttpURLConnection {
        var currentUrl = startUrl
        for (hop in 0 until MAX_REDIRECTS) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 20_000
                readTimeout = 45_000
                setRequestProperty("User-Agent", "TikTokRecipeStudio/1.0 (Android)")
                if (rangeStart > 0L) {
                    setRequestProperty("Range", "bytes=$rangeStart-")
                }
            }
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 || code == 308
            ) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) {
                    throw Exception("Download redirect was missing a destination.")
                }
                currentUrl = URL(URL(currentUrl), loc).toString()
                continue
            }
            return conn
        }
        throw Exception("Too many redirects while starting model download.")
    }

    private fun ensureEngineLoadedLocked(): Engine {
        engine?.let { return it }

        val file = modelFile()
        if (!isModelComplete(file)) {
            throw Exception("Gemma AI isn't downloaded yet. Tap 'Download Gemma AI' to set it up.")
        }

        // Audio encoder runs on CPU (recommended by Google for Gemma 4 E2B PTQ);
        // main text/decoder tries GPU first for speed, then falls back cleanly to CPU.
        val attempts = listOf(
            "gpu" to Backend.GPU(),
            "cpu" to Backend.CPU()
        )
        var lastErr: Throwable? = null
        for ((name, backend) in attempts) {
            try {
                val config = EngineConfig(
                    modelPath = file.absolutePath,
                    backend = backend,
                    audioBackend = Backend.CPU(),
                    cacheDir = context.cacheDir.absolutePath
                )
                val candidate = Engine(config)
                candidate.initialize()
                engine = candidate
                activeBackendName = name
                Log.i(TAG, "LiteRT-LM Engine initialized (backend=$name, audioBackend=cpu)")
                return candidate
            } catch (t: Throwable) {
                Log.w(TAG, "LiteRT-LM init with audio failed on backend=$name: ${t.message}")
                lastErr = t
            }
        }
        throw Exception(
            "Could not start on-device Gemma AI: ${lastErr?.message ?: "unknown error"}"
        )
    }

    private fun closeEngineLocked() {
        val current = engine ?: return
        engine = null
        activeBackendName = ""
        try {
            current.close()
        } catch (t: Throwable) {
            Log.w(TAG, "Error closing LiteRT-LM Engine", t)
        }
    }

    private fun writeWavChunk(outFile: File, pcmBytes: ByteArray, sampleRate: Int) {
        val dataSize = pcmBytes.size
        val byteRate = sampleRate * 2 // mono 16-bit
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray(Charsets.US_ASCII))
            putInt(36 + dataSize)
            put("WAVE".toByteArray(Charsets.US_ASCII))
            put("fmt ".toByteArray(Charsets.US_ASCII))
            putInt(16) // PCM chunk size
            putShort(1) // PCM format
            putShort(1) // mono
            putInt(sampleRate)
            putInt(byteRate)
            putShort(2) // block align
            putShort(16) // bits per sample
            put("data".toByteArray(Charsets.US_ASCII))
            putInt(dataSize)
        }
        FileOutputStream(outFile).use { fos ->
            fos.write(header.array())
            fos.write(pcmBytes)
            fos.flush()
        }
    }

    /**
     * Decodes the first audio track of an MP4 into 16 kHz mono 16-bit PCM WAV chunks (<= 28 s each)
     * using built-in Android MediaExtractor + MediaCodec (zero external dependencies).
     */
    private fun extractWavChunks16kMono(videoFile: File, outDir: File): List<AudioChunk> {
        if (!outDir.exists()) outDir.mkdirs()
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        val chunks = mutableListOf<AudioChunk>()
        try {
            extractor.setDataSource(videoFile.absolutePath)
            var audioTrackIdx = -1
            var trackFormat: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val fmt = extractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: continue
                if (mime.startsWith("audio/")) {
                    audioTrackIdx = i
                    trackFormat = fmt
                    break
                }
            }
            if (audioTrackIdx < 0 || trackFormat == null) {
                throw Exception("This TikTok video has no audio track to transcribe. Try pasting the caption or transcript instead.")
            }

            extractor.selectTrack(audioTrackIdx)
            val mime = trackFormat.getString(MediaFormat.KEY_MIME)!!
            var srcSampleRate = if (trackFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                trackFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            } else {
                TARGET_SAMPLE_RATE
            }
            var srcChannels = if (trackFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                trackFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
            } else {
                1
            }

            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(trackFormat, null, null, 0)
            codec.start()

            val bufferInfo = MediaCodec.BufferInfo()
            var inputDone = false
            var outputDone = false
            var chunkIndex = 0
            var totalOutSamples = 0L
            var chunkStartSample = 0L
            var chunkSamples = 0
            var currentOut = ByteArrayOutputStream(MAX_SAMPLES_PER_CHUNK * 2)
            var resampleCursor = 0.0
            var lastMonoSample = 0f
            var hasPrevSample = false

            fun flushChunk(force: Boolean) {
                val enough = if (force) chunkSamples >= MIN_CHUNK_SAMPLES else chunkSamples >= MAX_SAMPLES_PER_CHUNK
                if (enough && chunks.size < MAX_AUDIO_CHUNKS) {
                    val wavFile = File(outDir, "chunk_${chunkIndex}.wav")
                    writeWavChunk(wavFile, currentOut.toByteArray(), TARGET_SAMPLE_RATE)
                    val startSec = (chunkStartSample / TARGET_SAMPLE_RATE).toInt()
                    chunks.add(AudioChunk(wavFile, startSec))
                    chunkIndex++
                }
                chunkStartSample = totalOutSamples
                chunkSamples = 0
                currentOut = ByteArrayOutputStream(MAX_SAMPLES_PER_CHUNK * 2)
            }

            while (!outputDone && chunks.size < MAX_AUDIO_CHUNKS) {
                if (!inputDone) {
                    val inIdx = codec.dequeueInputBuffer(CODEC_TIMEOUT_US)
                    if (inIdx >= 0) {
                        val inBuf = codec.getInputBuffer(inIdx)
                        if (inBuf != null) {
                            val size = extractor.readSampleData(inBuf, 0)
                            if (size < 0) {
                                codec.queueInputBuffer(
                                    inIdx,
                                    0,
                                    0,
                                    0L,
                                    MediaCodec.BUFFER_FLAG_END_OF_STREAM
                                )
                                inputDone = true
                            } else {
                                codec.queueInputBuffer(inIdx, 0, size, extractor.sampleTime, 0)
                                extractor.advance()
                            }
                        }
                    }
                }

                val outIdx = codec.dequeueOutputBuffer(bufferInfo, CODEC_TIMEOUT_US)
                when {
                    outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val nf = codec.outputFormat
                        if (nf.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                            srcSampleRate = nf.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceAtLeast(1)
                        }
                        if (nf.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                            srcChannels = nf.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
                        }
                    }
                    outIdx >= 0 -> {
                        if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            outputDone = true
                        }
                        val outBuf = codec.getOutputBuffer(outIdx)
                        if (outBuf != null && bufferInfo.size > 0) {
                            outBuf.position(bufferInfo.offset)
                            outBuf.limit(bufferInfo.offset + bufferInfo.size)
                            val shortBuf = outBuf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                            val totalShorts = shortBuf.remaining()
                            val frameCount = totalShorts / srcChannels
                            if (frameCount > 0) {
                                val mono = FloatArray(frameCount)
                                for (f in 0 until frameCount) {
                                    var sum = 0f
                                    for (c in 0 until srcChannels) {
                                        sum += shortBuf.get(f * srcChannels + c).toFloat()
                                    }
                                    mono[f] = sum / srcChannels
                                }

                                val step = srcSampleRate.toDouble() / TARGET_SAMPLE_RATE.toDouble()
                                while (resampleCursor < frameCount) {
                                    val sampleFloat = if (resampleCursor < 0.0 && hasPrevSample) {
                                        val frac = (1.0 + resampleCursor).toFloat()
                                        lastMonoSample * (1f - frac) + mono[0] * frac
                                    } else {
                                        val i0 = resampleCursor.toInt().coerceIn(0, frameCount - 1)
                                        val i1 = min(i0 + 1, frameCount - 1)
                                        val frac = (resampleCursor - i0).toFloat().coerceIn(0f, 1f)
                                        mono[i0] * (1f - frac) + mono[i1] * frac
                                    }
                                    val s = sampleFloat.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                                    currentOut.write(s.toInt() and 0xFF)
                                    currentOut.write((s.toInt() ushr 8) and 0xFF)
                                    totalOutSamples++
                                    chunkSamples++
                                    if (chunkSamples >= MAX_SAMPLES_PER_CHUNK) {
                                        flushChunk(force = false)
                                        if (chunks.size >= MAX_AUDIO_CHUNKS) break
                                    }
                                    resampleCursor += step
                                }
                                resampleCursor -= frameCount.toDouble()
                                lastMonoSample = mono[frameCount - 1]
                                hasPrevSample = true
                            }
                        }
                        codec.releaseOutputBuffer(outIdx, false)
                    }
                }
            }

            if (chunkSamples >= MIN_CHUNK_SAMPLES && chunks.size < MAX_AUDIO_CHUNKS) {
                flushChunk(force = true)
            }

            if (chunks.isEmpty()) {
                throw Exception("Could not decode spoken audio from this video. Try pasting the transcript instead.")
            }
            return chunks
        } finally {
            try {
                codec?.stop()
            } catch (_: Exception) {}
            try {
                codec?.release()
            } catch (_: Exception) {}
            try {
                extractor.release()
            } catch (_: Exception) {}
        }
    }

    private fun formatTimestamp(seconds: Int): String {
        val m = seconds / 60
        val s = seconds % 60
        return String.format("%02d:%02d", m, s)
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun downloadModel(call: PluginCall) {
        val target = modelFile()
        if (isModelComplete(target)) {
            lastErrorMessage = ""
            call.resolve(buildStatusObject())
            return
        }
        if (!isDownloading.compareAndSet(false, true)) {
            call.resolve(buildStatusObject())
            return
        }

        cancelRequested.set(false)
        lastErrorMessage = ""

        downloadExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val part = partFile()
                var existingBytes = if (part.exists()) part.length() else 0L
                val free = availableFreeBytes()
                val remainingEstimate = (EXPECTED_BYTES - existingBytes).coerceAtLeast(0L)
                if (free > 0L && free < remainingEstimate + MIN_FREE_BUFFER_BYTES) {
                    val needGb = String.format("%.1f", (remainingEstimate + MIN_FREE_BUFFER_BYTES) / (1024.0 * 1024.0 * 1024.0))
                    throw Exception("Not enough storage space. Please free up about $needGb GB and try again.")
                }

                downloadedBytes.set(existingBytes)
                totalBytesRef.set(EXPECTED_BYTES)
                emitProgress(
                    state = "downloading",
                    bytes = existingBytes,
                    total = EXPECTED_BYTES,
                    message = if (existingBytes > 0L) "Resuming download…" else "Connecting…"
                )

                conn = openConnectionFollowingRedirects(MODEL_URL, existingBytes)
                var code = conn.responseCode

                if (code == 416 && existingBytes > 0L) {
                    conn.disconnect()
                    part.delete()
                    existingBytes = 0L
                    conn = openConnectionFollowingRedirects(MODEL_URL, 0L)
                    code = conn.responseCode
                }

                if (code >= 400) {
                    throw Exception("Download couldn't start right now (server error $code). Check your connection and try again.")
                }

                val isResume = (code == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0L)
                if (!isResume && existingBytes > 0L) {
                    part.delete()
                    existingBytes = 0L
                }

                val contentLen = conn.contentLengthLong
                val totalExpected = when {
                    isResume && contentLen > 0L -> existingBytes + contentLen
                    contentLen > 0L -> contentLen
                    else -> EXPECTED_BYTES
                }
                totalBytesRef.set(totalExpected)

                var written = existingBytes
                var lastEmit = 0L

                BufferedInputStream(conn.inputStream, 64 * 1024).use { input ->
                    FileOutputStream(part, isResume).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            if (cancelRequested.get()) {
                                isDownloading.set(false)
                                emitProgress("paused", written, totalExpected, "Download paused.")
                                call.resolve(buildStatusObject())
                                return@execute
                            }
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            written += read
                            downloadedBytes.set(written)

                            val now = System.currentTimeMillis()
                            if (now - lastEmit >= PROGRESS_EMIT_INTERVAL_MS) {
                                lastEmit = now
                                val pct = if (totalExpected > 0L) {
                                    ((written * 100L) / totalExpected).toInt().coerceIn(0, 99)
                                } else {
                                    0
                                }
                                emitProgress(
                                    state = "downloading",
                                    bytes = written,
                                    total = totalExpected,
                                    message = "Downloading Gemma AI… $pct%"
                                )
                            }
                        }
                        output.flush()
                    }
                }

                if (written < (totalExpected * 98L / 100L)) {
                    throw Exception("Download ended early. Check your connection and tap to resume.")
                }

                if (target.exists()) target.delete()
                if (!part.renameTo(target)) {
                    part.copyTo(target, overwrite = true)
                    part.delete()
                }

                lastErrorMessage = ""
                downloadedBytes.set(target.length())
                totalBytesRef.set(target.length())
                isDownloading.set(false)
                emitProgress("ready", target.length(), target.length(), "Ready to transcribe videos offline!")
                call.resolve(buildStatusObject())
            } catch (t: Throwable) {
                isDownloading.set(false)
                val friendly = t.message?.takeIf { it.isNotBlank() }
                    ?: "Download paused due to a connection issue. Tap to retry."
                lastErrorMessage = friendly
                Log.w(TAG, "downloadModel failed", t)
                emitProgress("error", downloadedBytes.get(), totalBytesRef.get(), friendly)
                call.reject(friendly)
            } finally {
                conn?.disconnect()
            }
        }
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        cancelRequested.set(true)
        lastErrorMessage = ""
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun deleteModel(call: PluginCall) {
        cancelRequested.set(true)
        engineExecutor.execute {
            try {
                closeEngineLocked()
                val target = modelFile()
                val part = partFile()
                if (target.exists()) target.delete()
                if (part.exists()) part.delete()
                downloadedBytes.set(0L)
                totalBytesRef.set(EXPECTED_BYTES)
                lastErrorMessage = ""
                call.resolve(buildStatusObject())
            } catch (t: Throwable) {
                call.reject("Could not remove local model: ${t.message ?: "unknown error"}")
            }
        }
    }

    @PluginMethod
    fun transcribeTikTok(call: PluginCall) {
        val url = call.getString("url", "")?.trim().orEmpty()
        val storagePolicy = call.getString("storagePolicy", "auto_delete") ?: "auto_delete"
        if (url.isEmpty()) {
            call.reject("Missing TikTok URL.")
            return
        }
        if (!isModelComplete(modelFile())) {
            call.reject("Tap 'Download Gemma AI' first to finish the one-time setup.")
            return
        }

        mediaExecutor.execute {
            var downloaded: TikTokExtractorPlugin.DownloadedTikTok? = null
            val chunkDir = File(context.cacheDir, "trs_audio_${System.currentTimeMillis()}")
            try {
                emitTranscribeProgress(18, "Fetching TikTok video…")
                downloaded = TikTokExtractorPlugin.fetchForLocalProcessing(context, url)

                emitTranscribeProgress(32, "Extracting audio on your phone…")
                val chunks = extractWavChunks16kMono(downloaded.videoFile, chunkDir)

                // Run LiteRT-LM inference on its dedicated single-thread executor.
                val resultFuture = engineExecutor.submit<Pair<String, String>> {
                    val activeEngine = ensureEngineLoadedLocked()
                    val asrConfig = ConversationConfig(
                        systemInstruction = Contents.of(
                            "You are a verbatim speech-to-text transcriber. Listen carefully and output ONLY the exact spoken words. Do not summarize, translate, or add commentary."
                        ),
                        samplerConfig = SamplerConfig(topK = 10, topP = 0.9, temperature = 0.0),
                        thinkingConfig = ThinkingConfig(enableThinking = false, thinkingTokenBudget = 0),
                        maxOutputToken = 512
                    )
                    val lines = mutableListOf<String>()
                    val total = chunks.size
                    chunks.forEachIndexed { idx, chunk ->
                        val pct = 38 + ((idx * 32) / total.coerceAtLeast(1))
                        emitTranscribeProgress(
                            pct,
                            if (total == 1) {
                                "Transcribing audio offline with Gemma AI…"
                            } else {
                                "Transcribing part ${idx + 1} of $total offline…"
                            }
                        )
                        val chunkText = activeEngine.createConversation(asrConfig).use { conversation ->
                            val contents = Contents.of(
                                Content.AudioFile(chunk.file.absolutePath),
                                Content.Text("Transcribe the spoken words in this audio clip verbatim.")
                            )
                            conversation.sendMessage(contents).toString().trim()
                        }
                        if (chunkText.isNotEmpty()) {
                            lines.add("[${formatTimestamp(chunk.startSeconds)}] $chunkText")
                        }
                    }
                    val transcript = lines.joinToString("\n").trim()
                    if (transcript.isEmpty()) {
                        throw Exception("No spoken words were detected in this video.")
                    }
                    transcript to activeBackendName
                }

                val (transcript, backendUsed) = resultFuture.get()
                call.resolve(JSObject().apply {
                    put("transcript", transcript)
                    put("modelName", MODEL_DISPLAY_NAME)
                    put("backend", backendUsed)
                    put("videoId", downloaded.videoId)
                    put("canonicalUrl", downloaded.canonicalUrl)
                    put("title", downloaded.title)
                    put("uploader", downloaded.uploader)
                    put("durationSeconds", downloaded.durationSeconds)
                    put("thumbnailDataUrl", downloaded.thumbnailDataUrl)
                })
            } catch (t: Throwable) {
                val cause = (t as? java.util.concurrent.ExecutionException)?.cause ?: t
                Log.w(TAG, "transcribeTikTok failed", cause)
                call.reject(
                    cause.message?.takeIf { it.isNotBlank() }
                        ?: "Could not transcribe this video on-device."
                )
            } finally {
                try {
                    if (chunkDir.exists()) chunkDir.deleteRecursively()
                } catch (_: Exception) {}
                if (storagePolicy != "keep_local") {
                    try {
                        downloaded?.videoFile?.takeIf { it.exists() }?.delete()
                    } catch (_: Exception) {}
                }
            }
        }
    }

    @PluginMethod
    fun generateContent(call: PluginCall) {
        val prompt = call.getString("prompt", "")?.trim().orEmpty()
        if (prompt.isEmpty()) {
            call.reject("Prompt is empty.")
            return
        }
        val systemInstruction = call.getString("systemInstruction", "")?.trim().orEmpty()
        val temperature = call.getDouble("temperature") ?: 0.1
        val topK = call.getInt("topK") ?: 20
        val maxOutputTokens = call.getInt("maxOutputTokens") ?: 1600

        engineExecutor.execute {
            try {
                val activeEngine = ensureEngineLoadedLocked()
                val config = ConversationConfig(
                    systemInstruction = if (systemInstruction.isNotEmpty()) Contents.of(systemInstruction) else null,
                    samplerConfig = SamplerConfig(
                        topK = topK.coerceAtLeast(1),
                        topP = 0.9,
                        temperature = temperature.coerceIn(0.0, 1.5)
                    ),
                    thinkingConfig = ThinkingConfig(
                        enableThinking = false,
                        thinkingTokenBudget = 0
                    ),
                    maxOutputToken = maxOutputTokens.coerceAtLeast(64)
                )
                val text = activeEngine.createConversation(config).use { conversation ->
                    conversation.sendMessage(prompt).toString().trim()
                }
                if (text.isEmpty()) {
                    call.reject("On-device Gemma returned an empty response. Try again.")
                    return@execute
                }
                call.resolve(JSObject().apply {
                    put("text", text)
                    put("modelName", MODEL_DISPLAY_NAME)
                    put("backend", activeBackendName)
                })
            } catch (t: Throwable) {
                Log.w(TAG, "generateContent failed", t)
                call.reject(
                    t.message?.takeIf { it.isNotBlank() }
                        ?: "Could not process this transcript on-device."
                )
            }
        }
    }

    override fun handleOnDestroy() {
        super.handleOnDestroy()
        cancelRequested.set(true)
        try {
            engineExecutor.submit { closeEngineLocked() }.get()
        } catch (_: Exception) {
            // Best-effort cleanup during teardown
        }
        engineExecutor.shutdownNow()
        downloadExecutor.shutdownNow()
        mediaExecutor.shutdownNow()
    }
}
