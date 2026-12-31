package com.damacbigv.tiktokrecipestudio

/**
 * Runtime contract between the lightweight base `:app` module and the on-demand
 * `:local_gemma` Google Play Dynamic Feature Module (which bundles LiteRT-LM).
 *
 * Loaded reflectively after SplitInstallManager installs `:local_gemma` so the
 * base APK/AAB stays under ~6 MB with zero LiteRT-LM native libraries.
 */
interface LocalGemmaRuntime {
    fun ensureLoaded(modelPath: String, cacheDirPath: String): String

    fun transcribeWavChunk(
        modelPath: String,
        cacheDirPath: String,
        wavPath: String,
        systemInstruction: String,
        prompt: String,
        maxOutputTokens: Int
    ): String

    fun generate(
        modelPath: String,
        cacheDirPath: String,
        prompt: String,
        systemInstruction: String,
        temperature: Double,
        topK: Int,
        maxOutputTokens: Int
    ): String

    fun getActiveBackend(): String

    fun close()
}
