package com.damacbigv.tiktokrecipestudio

import android.os.StatFs
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Native Capacitor plugin for one-tap downloadable, fully offline on-device Gemma 4 E2B
 * powered by Google AI Edge LiteRT-LM (com.google.ai.edge.litertlm:litertlm-android).
 *
 * Works on ARM64 Android devices including Pixel 8 Pro with no AICore restriction,
 * no Hugging Face login, no API key, and no cloud calls after the one-time download.
 */
@CapacitorPlugin(name = "LocalGemma")
class LocalGemmaPlugin : Plugin() {
    companion object {
        private const val TAG = "LocalGemmaPlugin"
        private const val EVENT_PROGRESS = "downloadProgress"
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
    }

    // LiteRT-LM mandate: single-thread executor exclusively owns Engine creation, inference, and close().
    private val engineExecutor = Executors.newSingleThreadExecutor()
    private val downloadExecutor = Executors.newSingleThreadExecutor()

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
            "ready" -> "Ready to use offline on your phone."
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

        // Try GPU first for faster responses, then transparently fall back to CPU.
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
                    cacheDir = context.cacheDir.absolutePath
                )
                val candidate = Engine(config)
                candidate.initialize()
                // Only store after initialize() succeeds so close() is never called on a failed init.
                engine = candidate
                activeBackendName = name
                Log.i(TAG, "LiteRT-LM Engine initialized using backend=$name")
                return candidate
            } catch (t: Throwable) {
                Log.w(TAG, "LiteRT-LM init failed on backend=$name: ${t.message}")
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

        // Resolve immediately so the UI gets smooth progress events, or stay awaited:
        // Keeping the call pending until finish/cancel/error matches GeminiNanoPlugin nicely.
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

                // If server ignored or rejected Range (e.g. 416), restart cleanly from byte 0.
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
                emitProgress("ready", target.length(), target.length(), "Ready to use offline!")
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
    }
}
