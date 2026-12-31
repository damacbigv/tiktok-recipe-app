import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { parseTranscriptSegments } from "../tiktokUrl";
import type {
  ExtractedRecipe,
  ExtractionResult,
  ProviderTestResult,
  TranscriptionResult,
} from "../types";
import { extractJsonObjectFromText } from "./GeminiNanoProvider";
import type { ExtractOptions, LLMProvider, TranscribeOptions } from "./LLMProvider";

export type LocalGemmaState = "not_downloaded" | "downloading" | "ready" | "error";

export interface LocalGemmaStatus {
  state: LocalGemmaState;
  modelName: string;
  moduleInstalled?: boolean;
  fileSizeBytes: number;
  expectedBytes: number;
  partBytes: number;
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  freeBytes: number;
  backend: string;
  supportsAudio?: boolean;
  message: string;
}

export interface LocalGemmaProgressEvent {
  state: "downloading" | "paused" | "ready" | "error";
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface LocalGemmaTranscribeProgressEvent {
  percent: number;
  message: string;
}

interface NativeLocalGemmaPlugin {
  getStatus(): Promise<LocalGemmaStatus>;
  downloadModel(): Promise<LocalGemmaStatus>;
  cancelDownload(): Promise<LocalGemmaStatus>;
  deleteModel(): Promise<LocalGemmaStatus>;
  transcribeTikTok(options: {
    url: string;
    storagePolicy: string;
  }): Promise<{
    transcript: string;
    modelName: string;
    backend: string;
    videoId?: string;
    canonicalUrl?: string;
    title?: string;
    uploader?: string;
    durationSeconds?: number;
    thumbnailDataUrl?: string;
  }>;
  generateContent(options: {
    prompt: string;
    systemInstruction?: string;
    temperature?: number;
    topK?: number;
    maxOutputTokens?: number;
  }): Promise<{
    text: string;
    modelName: string;
    backend: string;
  }>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (event: LocalGemmaProgressEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "transcribeProgress",
    listenerFunc: (event: LocalGemmaTranscribeProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const NativeLocalGemma = registerPlugin<NativeLocalGemmaPlugin>("LocalGemma");

export function isLocalGemmaPlatformSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export function formatBytesFriendly(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = Math.max(1, Math.round(bytes / (1024 * 1024)));
  return `${mb} MB`;
}

export async function getLocalGemmaStatus(): Promise<LocalGemmaStatus> {
  if (!isLocalGemmaPlatformSupported()) {
    return {
      state: "not_downloaded",
      modelName: "Gemma 4 E2B",
      fileSizeBytes: 0,
      expectedBytes: 2_481_831_936,
      partBytes: 0,
      bytesDownloaded: 0,
      totalBytes: 2_481_831_936,
      percent: 0,
      freeBytes: 0,
      backend: "",
      supportsAudio: true,
      message: "On-device Gemma AI is available in the Android app.",
    };
  }
  try {
    return await NativeLocalGemma.getStatus();
  } catch (err) {
    return {
      state: "error",
      modelName: "Gemma 4 E2B",
      fileSizeBytes: 0,
      expectedBytes: 2_481_831_936,
      partBytes: 0,
      bytesDownloaded: 0,
      totalBytes: 2_481_831_936,
      percent: 0,
      freeBytes: 0,
      backend: "",
      supportsAudio: true,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function downloadLocalGemma(
  onProgress?: (event: LocalGemmaProgressEvent) => void
): Promise<LocalGemmaStatus> {
  if (!isLocalGemmaPlatformSupported()) {
    throw new Error("On-device Gemma AI is only available in the Android app.");
  }
  let handle: PluginListenerHandle | null = null;
  try {
    if (onProgress) {
      handle = await NativeLocalGemma.addListener("downloadProgress", onProgress);
    }
    return await NativeLocalGemma.downloadModel();
  } finally {
    if (handle) {
      await handle.remove().catch(() => undefined);
    }
  }
}

export async function cancelLocalGemmaDownload(): Promise<LocalGemmaStatus> {
  if (!isLocalGemmaPlatformSupported()) return getLocalGemmaStatus();
  return NativeLocalGemma.cancelDownload();
}

export async function deleteLocalGemma(): Promise<LocalGemmaStatus> {
  if (!isLocalGemmaPlatformSupported()) return getLocalGemmaStatus();
  return NativeLocalGemma.deleteModel();
}

const SYSTEM_INSTRUCTION =
  "You extract structured cooking recipes from transcripts. " +
  "Reply with ONLY one valid JSON object — no explanation, no markdown code fences. " +
  "Do not invent missing quantities; list omissions in missing_or_assumed_details. " +
  "Keep MM:SS timestamps on matching steps when present.";

const RECIPE_TEMPLATE =
  '{"title":"","description":"","servings":"","prep_time":"","cook_time":"","total_time":"",' +
  '"ingredients":[{"item":"","quantity":"","unit":"","notes":"","group":""}],' +
  '"equipment":[],' +
  '"steps":[{"step_number":1,"title":"","instruction":"","duration":"","timestamp":""}],' +
  '"tips":[],"tags":[],"missing_or_assumed_details":[]}';

const MAX_TRANSCRIPT_CHARS = 12000;

function toStringList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((v) => String(v ?? "").trim()).filter(Boolean);
}

/**
 * Fully on-device, zero-API-key Gemma 4 E2B provider backed by LiteRT-LM.
 * Handles BOTH automatic TikTok audio transcription (via MediaCodec + Gemma 4 audio encoder)
 * AND structured recipe extraction on ARM64 Android devices including Pixel 8 Pro.
 */
export class LocalGemmaProvider implements LLMProvider {
  readonly id = "local_gemma" as const;
  readonly label = "On-Device Gemma AI";
  readonly requiresApiKey = false;

  async testConnection(): Promise<ProviderTestResult> {
    if (!isLocalGemmaPlatformSupported()) {
      return {
        ok: false,
        provider: this.label,
        model: "Gemma 4 E2B",
        message: "On-device Gemma AI is only available in the Android app.",
      };
    }

    const status = await getLocalGemmaStatus();
    if (status.state !== "ready") {
      return {
        ok: false,
        provider: this.label,
        model: status.modelName,
        message:
          status.state === "downloading"
            ? "Still downloading — please wait a moment and try again."
            : "Tap 'Download Gemma AI' first to finish the one-time setup.",
      };
    }

    try {
      const res = await NativeLocalGemma.generateContent({
        prompt: "Reply with Ready.",
        temperature: 0.0,
        maxOutputTokens: 24,
      });
      return {
        ok: true,
        provider: this.label,
        model: res.modelName || status.modelName,
        message: `All set! ${res.modelName || "Gemma AI"} is ready to transcribe videos & extract recipes on your phone.`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.label,
        model: status.modelName,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async transcribe(sourceUrl: string, options: TranscribeOptions): Promise<TranscriptionResult> {
    if (!isLocalGemmaPlatformSupported()) {
      const caption = (options.captionHint || "").trim();
      if (caption) {
        return {
          transcript: caption,
          segments: parseTranscriptSegments(caption),
          modelUsed: "captions-fallback",
          inputTokens: 0,
          outputTokens: 0,
          isLocalFree: true,
        };
      }
      throw new Error("On-device Gemma transcription is only available in the Android app.");
    }

    const status = await getLocalGemmaStatus();
    if (status.state !== "ready") {
      throw new Error("Tap 'Download Gemma AI' first to finish the one-time setup.");
    }

    let handle: PluginListenerHandle | null = null;
    try {
      if (options.onProgress) {
        handle = await NativeLocalGemma.addListener("transcribeProgress", (evt) => {
          options.onProgress?.(evt.percent, evt.message);
        });
      }
      options.onProgress?.(16, "Fetching TikTok video…");
      const nativeRes = await NativeLocalGemma.transcribeTikTok({
        url: sourceUrl,
        storagePolicy: options.storagePolicy || "auto_delete",
      });
      if (!nativeRes?.transcript) {
        throw new Error("No spoken words were detected in this video.");
      }
      return {
        transcript: nativeRes.transcript,
        segments: parseTranscriptSegments(nativeRes.transcript),
        modelUsed: `gemma-4-e2b-audio (${nativeRes.backend || "on-device"})`,
        inputTokens: 0,
        outputTokens: 0,
        isLocalFree: true,
        metadata: {
          videoId: nativeRes.videoId,
          canonicalUrl: nativeRes.canonicalUrl,
          title: nativeRes.title,
          uploader: nativeRes.uploader,
          durationSeconds: nativeRes.durationSeconds,
          thumbnailDataUrl: nativeRes.thumbnailDataUrl,
        },
      } as TranscriptionResult & { metadata?: Record<string, unknown> };
    } finally {
      if (handle) {
        await handle.remove().catch(() => undefined);
      }
    }
  }

  async extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult> {
    const cleaned = transcript.trim();
    if (!cleaned) {
      throw new Error("Please paste a transcript first.");
    }
    if (!isLocalGemmaPlatformSupported()) {
      throw new Error("On-device Gemma AI is only available in the Android app.");
    }

    const status = await getLocalGemmaStatus();
    if (status.state !== "ready") {
      throw new Error("Tap 'Download Gemma AI' in Settings to finish the one-time setup first.");
    }

    let truncated = false;
    let body = cleaned;
    if (body.length > MAX_TRANSCRIPT_CHARS) {
      body = body.slice(0, MAX_TRANSCRIPT_CHARS);
      truncated = true;
    }

    const promptParts = [
      `Extract this cooking transcript into JSON matching this shape:\n${RECIPE_TEMPLATE}`,
      options?.titleHint ? `Title hint: ${options.titleHint}` : "",
      options?.captionContext && options.captionContext !== options.titleHint
        ? `Caption: ${options.captionContext.slice(0, 500)}`
        : "",
      `Transcript:\n${body}`,
    ].filter(Boolean);

    options?.onProgress?.(78, "Creating your recipe offline on this phone…");
    const res = await NativeLocalGemma.generateContent({
      systemInstruction: SYSTEM_INSTRUCTION,
      prompt: promptParts.join("\n\n"),
      temperature: 0.1,
      topK: 20,
      maxOutputTokens: 1600,
    });

    const jsonText = extractJsonObjectFromText(res.text);
    let parsed: Partial<ExtractedRecipe>;
    try {
      parsed = JSON.parse(jsonText) as Partial<ExtractedRecipe>;
    } catch {
      throw new Error(
        "Gemma AI finished reading, but the recipe couldn't be formatted cleanly. Please try tapping Extract again."
      );
    }

    const missing = toStringList(parsed.missing_or_assumed_details);
    if (truncated) {
      missing.push("This transcript was very long, so only the first part was used.");
    }

    return {
      recipe: {
        title: String(parsed.title || options?.titleHint || "Untitled Recipe").trim(),
        description: String(parsed.description || "").trim(),
        servings: String(parsed.servings || "").trim(),
        prep_time: String(parsed.prep_time || "").trim(),
        cook_time: String(parsed.cook_time || "").trim(),
        total_time: String(parsed.total_time || "").trim(),
        ingredients: Array.isArray(parsed.ingredients)
          ? parsed.ingredients
              .filter((ing) => ing && String(ing.item || "").trim())
              .map((ing) => ({
                item: String(ing.item || "").trim(),
                quantity: String(ing.quantity || "").trim(),
                unit: String(ing.unit || "").trim(),
                notes: String(ing.notes || "").trim(),
                group: String(ing.group || "").trim(),
              }))
          : [],
        equipment: toStringList(parsed.equipment),
        steps: Array.isArray(parsed.steps)
          ? parsed.steps
              .filter((s) => s && String(s.instruction || "").trim())
              .map((s, idx) => ({
                step_number: Number(s.step_number) > 0 ? Number(s.step_number) : idx + 1,
                title: String(s.title || "").trim(),
                instruction: String(s.instruction || "").trim(),
                duration: String(s.duration || "").trim(),
                timestamp: String(s.timestamp || "").trim(),
              }))
          : [],
        tips: toStringList(parsed.tips),
        tags: toStringList(parsed.tags),
        missing_or_assumed_details: missing,
      },
      modelUsed: `gemma-4-e2b (${res.backend || "on-device"})`,
      inputTokens: 0,
      outputTokens: 0,
      isLocalFree: true,
    };
  }
}
