package com.damacbigv.tiktokrecipestudio.localgemma

import android.util.Log
import com.damacbigv.tiktokrecipestudio.LocalGemmaRuntime
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import java.io.File

/**
 * LiteRT-LM implementation shipped exclusively inside the on-demand `:local_gemma`
 * Google Play Dynamic Feature Module. Instantiated reflectively by `LocalGemmaPlugin`.
 */
class LiteRtLocalGemmaEngine : LocalGemmaRuntime {
    companion object {
        private const val TAG = "LiteRtLocalGemmaEngine"
    }

    @Volatile
    private var engine: Engine? = null

    @Volatile
    private var loadedModelPath: String = ""

    @Volatile
    private var activeBackendName: String = ""

    private fun ensureEngineLocked(modelPath: String, cacheDirPath: String): Engine {
        val existing = engine
        if (existing != null && loadedModelPath == modelPath) {
            return existing
        }
        if (existing != null) {
            close()
        }

        val file = File(modelPath)
        if (!file.exists()) {
            throw Exception("Gemma AI model file is missing. Tap 'Download Gemma AI' to set it up.")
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
                    cacheDir = cacheDirPath
                )
                val candidate = Engine(config)
                candidate.initialize()
                engine = candidate
                loadedModelPath = modelPath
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

    override fun ensureLoaded(modelPath: String, cacheDirPath: String): String {
        ensureEngineLocked(modelPath, cacheDirPath)
        return activeBackendName
    }

    override fun transcribeWavChunk(
        modelPath: String,
        cacheDirPath: String,
        wavPath: String,
        systemInstruction: String,
        prompt: String,
        maxOutputTokens: Int
    ): String {
        val activeEngine = ensureEngineLocked(modelPath, cacheDirPath)
        val asrConfig = ConversationConfig(
            systemInstruction = Contents.of(systemInstruction),
            samplerConfig = SamplerConfig(topK = 10, topP = 0.9, temperature = 0.0),
            thinkingConfig = ThinkingConfig(enableThinking = false, thinkingTokenBudget = 0),
            maxOutputToken = maxOutputTokens.coerceAtLeast(64)
        )
        return activeEngine.createConversation(asrConfig).use { conversation ->
            val contents = Contents.of(
                Content.AudioFile(wavPath),
                Content.Text(prompt)
            )
            conversation.sendMessage(contents).toString().trim()
        }
    }

    override fun generate(
        modelPath: String,
        cacheDirPath: String,
        prompt: String,
        systemInstruction: String,
        temperature: Double,
        topK: Int,
        maxOutputTokens: Int
    ): String {
        val activeEngine = ensureEngineLocked(modelPath, cacheDirPath)
        val config = ConversationConfig(
            systemInstruction = if (systemInstruction.isNotEmpty()) Contents.of(systemInstruction) else null,
            samplerConfig = SamplerConfig(
                topK = topK.coerceAtLeast(1),
                topP = 0.9,
                temperature = temperature.coerceIn(0.0, 1.5)
            ),
            thinkingConfig = ThinkingConfig(enableThinking = false, thinkingTokenBudget = 0),
            maxOutputToken = maxOutputTokens.coerceAtLeast(64)
        )
        return activeEngine.createConversation(config).use { conversation ->
            conversation.sendMessage(prompt).toString().trim()
        }
    }

    override fun getActiveBackend(): String = activeBackendName

    override fun close() {
        val current = engine ?: return
        engine = null
        loadedModelPath = ""
        activeBackendName = ""
        try {
            current.close()
        } catch (t: Throwable) {
            Log.w(TAG, "Error closing LiteRT-LM Engine", t)
        }
    }
}
