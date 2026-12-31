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
import com.google.android.play.core.splitcompat.SplitCompat
import com.google.android.play.core.splitinstall.SplitInstallException
import com.google.android.play.core.splitinstall.SplitInstallManager
import com.google.android.play.core.splitinstall.SplitInstallManagerFactory
import com.google.android.play.core.splitinstall.SplitInstallRequest
import com.google.android.play.core.splitinstall.SplitInstallStateUpdatedListener
import com.google.android.play.core.splitinstall.model.SplitInstallErrorCode
import com.google.android.play.core.splitinstall.model.SplitInstallSessionStatus
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.min

/**
 * Lightweight Capacitor plugin in the base `:app` module that coordinates:
 *  1. On-demand installation of the `:local_gemma` Google Play Dynamic Feature Module
 *     (which holds the LiteRT-LM native `.so` runtime so the base APK stays ~6 MB).
 *  2. One-tap resumable download of the ungated `gemma-4-E2B-it.litertlm` model (~2.3 GB).
 *  3. On-device TikTok audio decoding (MediaExtractor/MediaCodec -> 16 kHz mono WAV chunks)
 *     and reflective delegation into `LiteRtLocalGemmaEngine`.
 */
@CapacitorPlugin(name = "LocalGemma")
class LocalGemmaPlugin : Plugin() {
    companion object {
        private const val TAG = "LocalGemmaPlugin"
        private const val FEATURE_MODULE_NAME = "local_gemma"
        private const val RUNTIME_IMPL_CLASS =
            "com.damacbigv.tiktokrecipestudio.localgemma.LiteRtLocalGemmaEngine"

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
        private const val MODULE_INSTALL_TIMEOUT_MINUTES = 5L

        // Gemma 4 E2B audio encoder expects 16 kHz mono audio, max 30 seconds per clip.
        private const val TARGET_SAMPLE_RATE = 16_000
        private const val CHUNK_SECONDS = 28
        private const val MAX_SAMPLES_PER_CHUNK = TARGET_SAMPLE_RATE * CHUNK_SECONDS
        private const val MIN_CHUNK_SAMPLES = (TARGET_SAMPLE_RATE * 0.4).toInt()
        private const val MAX_AUDIO_CHUNKS = 12 // ~5.6 minutes cap
        private const val CODEC_TIMEOUT_US = 15_000L
    }

    private data class AudioChunk(val file: File, val startSeconds: Int)

    // LiteRT-LM mandate: single-thread executor exclusively owns runtime loading, inference, and close().
    private val engineExecutor = Executors.newSingleThreadExecutor()
    private val downloadExecutor = Executors.newSingleThreadExecutor()
    private val mediaExecutor = Executors.newSingleThreadExecutor()

    private val isDownloading = AtomicBoolean(false)
    private val cancelRequested = AtomicBoolean(false)
    private val downloadedBytes = AtomicLong(0L)
    private val totalBytesRef = AtomicLong(EXPECTED_BYTES)

    @Volatile
    private var runtime: LocalGemmaRuntime? = null

    @Volatile
    private var activeBackendName: String = ""

    @Volatile
    private var lastErrorMessage: String = ""

    private val splitInstallManager: SplitInstallManager by lazy {
        SplitInstallManagerFactory.create(context.applicationContext)
    }

    private fun modelsDir(): File {
        val dir = File(context.filesDir, MODELS_DIR)
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun modelFile(): File = File(modelsDir(), MODEL_FILENAME)

    private fun partFile(): File = File(modelsDir(), PART_FILENAME)

    private fun availableFreeBytes(): Long {
        return try {
            StatFs(context.filesDir.absolutePath).availableBytes
        } catch (_: Exception) {
            0L
        }
    }

    private fun isModelComplete(file: File): Boolean {
        return file.exists() && file.length() >= (EXPECTED_BYTES * 95L / 100L)
    }

    private fun canLoadRuntimeClass(): Boolean {
        return try {
            Class.forName(RUNTIME_IMPL_CLASS, false, javaClass.classLoader)
            true
        } catch (_: ClassNotFoundException) {
            false
        } catch (_: Throwable) {
            false
        }
    }

    private fun isRuntimeModuleInstalled(): Boolean {
        val inPlay = try {
            splitInstallManager.installedModules.contains(FEATURE_MODULE_NAME)
        } catch (_: Throwable) {
            false
        }
        return inPlay || canLoadRuntimeClass()
    }

    private fun describeSplitError(errorCode: Int): String {
        return when (errorCode) {
            SplitInstallErrorCode.API_NOT_AVAILABLE,
            SplitInstallErrorCode.MODULE_UNAVAILABLE,
            SplitInstallErrorCode.APP_NOT_OWNED ->
                "On-demand AI engine requires installing from Google Play (or Internal Testing / bundletool). You can still use a free Gemini API key in Settings."
            SplitInstallErrorCode.NETWORK_ERROR ->
                "Check your internet connection and tap Try Again to install the AI engine."
            SplitInstallErrorCode.INSUFFICIENT_STORAGE ->
                "Not enough storage space to install the on-demand AI engine."
            SplitInstallErrorCode.ACTIVE_SESSIONS_LIMIT_EXCEEDED ->
                "Another Google Play download is in progress. Please wait a moment and retry."
            SplitInstallErrorCode.INCOMPATIBLE_WITH_EXISTING_SESSION ->
                "Please close and reopen the app, then tap Download again."
            else ->
                "Could not install the on-demand AI engine (code $errorCode). Try again when connected to Google Play."
        }
    }

    /**
     * Installs the `:local_gemma` Play Dynamic Feature Module if not already present,
     * then activates it in-process with `SplitCompat.install(...)`.
     */
    private fun ensureRuntimeModuleInstalled() {
        if (canLoadRuntimeClass()) return
        if (isRuntimeModuleInstalled()) {
            try {
                SplitCompat.install(context.applicationContext)
            } catch (_: Throwable) {}
            if (canLoadRuntimeClass()) return
        }

        emitProgress("downloading", 0L, 0L, "Installing on-device AI engine…")

        val latch = CountDownLatch(1)
        val failureRef = AtomicReference<String?>(null)
        val sessionIdRef = AtomicLong(-1L)

        val listener = SplitInstallStateUpdatedListener { state ->
            val targetId = sessionIdRef.get()
            if (targetId != -1L && state.sessionId() != targetId.toInt()) return@SplitInstallStateUpdatedListener
            when (state.status()) {
                SplitInstallSessionStatus.PENDING -> {
                    emitProgress("downloading", 0L, 0L, "Preparing on-device AI engine…")
                }
                SplitInstallSessionStatus.DOWNLOADING -> {
                    val total = state.totalBytesToDownload()
                    val done = state.bytesDownloaded()
                    val pct = if (total > 0L) ((done * 100L) / total).toInt().coerceIn(0, 99) else 0
                    emitProgress(
                        "downloading",
                        done,
                        total,
                        if (total > 0L) "Installing AI engine… $pct%" else "Installing AI engine…"
                    )
                }
                SplitInstallSessionStatus.DOWNLOADED,
                SplitInstallSessionStatus.INSTALLING -> {
                    emitProgress("downloading", 0L, 0L, "Finishing AI engine setup…")
                }
                SplitInstallSessionStatus.INSTALLED -> {
                    try {
                        SplitCompat.install(context.applicationContext)
                        activity?.let { SplitCompat.installActivity(it) }
                    } catch (t: Throwable) {
                        Log.w(TAG, "SplitCompat install warning", t)
                    }
                    latch.countDown()
                }
                SplitInstallSessionStatus.FAILED -> {
                    failureRef.set(describeSplitError(state.errorCode()))
                    latch.countDown()
                }
                SplitInstallSessionStatus.CANCELED -> {
                    failureRef.set("AI engine setup was canceled.")
                    latch.countDown()
                }
                SplitInstallSessionStatus.REQUIRES_USER_CONFIRMATION -> {
                    try {
                        activity?.let { splitInstallManager.startConfirmationDialogForResult(state, it, 9042) }
                    } catch (t: Throwable) {
                        failureRef.set("Please confirm the Google Play download prompt and try again.")
                        latch.countDown()
                    }
                }
                else -> {}
            }
        }

        splitInstallManager.registerListener(listener)
        try {
            val request = SplitInstallRequest.newBuilder()
                .addModule(FEATURE_MODULE_NAME)
                .build()

            val startTask = splitInstallManager.startInstall(request)
            startTask.addOnSuccessListener { id ->
                sessionIdRef.set(id.toLong())
            }.addOnFailureListener { exc ->
                val msg = if (exc is SplitInstallException) {
                    describeSplitError(exc.errorCode)
                } else {
                    exc.message?.takeIf { it.isNotBlank() }
                        ?: "Could not start on-demand AI engine download."
                }
                failureRef.set(msg)
                latch.countDown()
            }

            val completed = latch.await(MODULE_INSTALL_TIMEOUT_MINUTES, TimeUnit.MINUTES)
            if (!completed) {
                throw Exception("Timed out waiting for the AI engine to install. Check your connection and try again.")
            }
            failureRef.get()?.let { throw Exception(it) }
        } finally {
            splitInstallManager.unregisterListener(listener)
        }
    }

    private fun getOrCreateRuntimeLocked(): LocalGemmaRuntime {
        runtime?.let { return it }
        if (!isRuntimeModuleInstalled()) {
            throw Exception("The on-demand AI engine isn't installed yet. Tap 'Download Gemma AI' to set it up.")
        }
        try {
            SplitCompat.install(context.applicationContext)
            activity?.let { SplitCompat.installActivity(it) }
        } catch (_: Throwable) {}

        val clazz = try {
            Class.forName(RUNTIME_IMPL_CLASS, true, javaClass.classLoader)
        } catch (t: Throwable) {
            throw Exception(
                "On-demand AI engine module is missing. Please reinstall it from Google Play (or tap Download Gemma AI)."
            )
        }
        val instance = clazz.getDeclaredConstructor().newInstance() as LocalGemmaRuntime
        runtime = instance
        return instance
    }

    private fun closeRuntimeLocked() {
        val current = runtime ?: return
        runtime = null
        activeBackendName = ""
        try {
            current.close()
        } catch (t: Throwable) {
            Log.w(TAG, "Error closing LocalGemmaRuntime", t)
        }
    }

    private fun buildStatusObject(): JSObject {
        val file = modelFile()
        val part = partFile()
        val moduleReady = isRuntimeModuleInstalled()
        val modelReady = isModelComplete(file)
        val ready = moduleReady && modelReady
        val downloading = isDownloading.get()
        val fileBytes = if (modelReady) file.length() else 0L
        val partialBytes = if (part.exists()) part.length() else 0L
        val total = if (totalBytesRef.get() > 0L) totalBytesRef.get() else EXPECTED_BYTES
        val currentBytes = when {
            modelReady -> fileBytes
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
            else -> if (modelReady && !moduleReady) {
                "Tap to finish installing the lightweight AI engine (model is already saved on your phone)."
            } else if (partialBytes > 0L) {
                "Download paused ($pct%). Tap to resume."
            } else if (moduleReady) {
                "One-time setup downloads the Gemma model (~2.3 GB, Wi-Fi recommended)."
            } else {
                "One-time setup installs the AI engine + Gemma model (~2.3 GB, Wi-Fi recommended)."
            }
        }

        return JSObject().apply {
            put("state", state)
            put("modelName", MODEL_DISPLAY_NAME)
            put("moduleInstalled", moduleReady)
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
        if (isRuntimeModuleInstalled() && isModelComplete(target)) {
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
                // Step 1: Ensure the Play On-Demand `:local_gemma` runtime module is installed.
                ensureRuntimeModuleInstalled()

                if (cancelRequested.get()) {
                    isDownloading.set(false)
                    emitProgress("paused", downloadedBytes.get(), totalBytesRef.get(), "Download paused.")
                    call.resolve(buildStatusObject())
                    return@execute
                }

                // If model weights are already downloaded, we're completely ready!
                if (isModelComplete(target)) {
                    lastErrorMessage = ""
                    downloadedBytes.set(target.length())
                    totalBytesRef.set(target.length())
                    isDownloading.set(false)
                    emitProgress("ready", target.length(), target.length(), "Ready to transcribe videos offline!")
                    call.resolve(buildStatusObject())
                    return@execute
                }

                // Step 2: Resumable download of `gemma-4-E2B-it.litertlm` (~2.3 GB).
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
                closeRuntimeLocked()
                val target = modelFile()
                val part = partFile()
                if (target.exists()) target.delete()
                if (part.exists()) part.delete()
                downloadedBytes.set(0L)
                totalBytesRef.set(EXPECTED_BYTES)
                lastErrorMessage = ""
                // Also ask Play Store to deferred-uninstall the dynamic feature module to reclaim space.
                try {
                    if (splitInstallManager.installedModules.contains(FEATURE_MODULE_NAME)) {
                        splitInstallManager.deferredUninstall(listOf(FEATURE_MODULE_NAME))
                    }
                } catch (_: Throwable) {}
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
        val model = modelFile()
        if (!isRuntimeModuleInstalled() || !isModelComplete(model)) {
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

                val resultFuture = engineExecutor.submit<Pair<String, String>> {
                    val activeRuntime = getOrCreateRuntimeLocked()
                    val backend = activeRuntime.ensureLoaded(
                        modelPath = model.absolutePath,
                        cacheDirPath = context.cacheDir.absolutePath
                    )
                    activeBackendName = backend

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
                        val chunkText = activeRuntime.transcribeWavChunk(
                            modelPath = model.absolutePath,
                            cacheDirPath = context.cacheDir.absolutePath,
                            wavPath = chunk.file.absolutePath,
                            systemInstruction = "You are a verbatim speech-to-text transcriber. Listen carefully and output ONLY the exact spoken words. Do not summarize, translate, or add commentary.",
                            prompt = "Transcribe the spoken words in this audio clip verbatim.",
                            maxOutputTokens = 512
                        )
                        if (chunkText.isNotEmpty()) {
                            lines.add("[${formatTimestamp(chunk.startSeconds)}] $chunkText")
                        }
                    }
                    val transcript = lines.joinToString("\n").trim()
                    if (transcript.isEmpty()) {
                        throw Exception("No spoken words were detected in this video.")
                    }
                    transcript to backend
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
        val model = modelFile()
        if (!isRuntimeModuleInstalled() || !isModelComplete(model)) {
            call.reject("Tap 'Download Gemma AI' first to finish the one-time setup.")
            return
        }

        engineExecutor.execute {
            try {
                val activeRuntime = getOrCreateRuntimeLocked()
                val text = activeRuntime.generate(
                    modelPath = model.absolutePath,
                    cacheDirPath = context.cacheDir.absolutePath,
                    prompt = prompt,
                    systemInstruction = systemInstruction,
                    temperature = temperature,
                    topK = topK,
                    maxOutputTokens = maxOutputTokens
                )
                val backend = activeRuntime.getActiveBackend()
                activeBackendName = backend
                if (text.isEmpty()) {
                    call.reject("On-device Gemma returned an empty response. Try again.")
                    return@execute
                }
                call.resolve(JSObject().apply {
                    put("text", text)
                    put("modelName", MODEL_DISPLAY_NAME)
                    put("backend", backend)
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
            engineExecutor.submit { closeRuntimeLocked() }.get()
        } catch (_: Exception) {
            // Best-effort cleanup during teardown
        }
        engineExecutor.shutdownNow()
        downloadExecutor.shutdownNow()
        mediaExecutor.shutdownNow()
    }
}
