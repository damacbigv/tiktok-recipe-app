import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { parseTranscriptSegments } from "../tiktokUrl";
import type {
  ExtractedRecipe,
  ExtractionResult,
  ProviderTestResult,
  TranscriptionResult,
} from "../types";
import type { ExtractOptions, LLMProvider, TranscribeOptions } from "./LLMProvider";

export type GeminiNanoAvailability = "available" | "downloadable" | "downloading" | "unavailable";

export interface GeminiNanoStatus {
  status: GeminiNanoAvailability;
  statusCode: number;
  baseModelName: string;
  tokenLimit: number;
  availableFeatures: number[];
  deviceModel: string;
  androidApi: number;
  message: string;
  errorCode?: number;
  retryDelayMs?: number;
}

export interface GeminiNanoDownloadEvent {
  state: "started" | "progress" | "completed" | "failed";
  bytesToDownload?: number;
  totalBytesDownloaded?: number;
  errorCode?: number;
  message?: string;
}

interface NativeGeminiNanoPlugin {
  checkStatus(): Promise<GeminiNanoStatus>;
  downloadModel(): Promise<GeminiNanoStatus>;
  warmup(): Promise<{ ok: boolean }>;
  generateContent(options: {
    prompt: string;
    systemInstruction?: string;
    temperature?: number;
    topK?: number;
    maxOutputTokens?: number;
  }): Promise<{
    text: string;
    baseModelName: string;
    inputTokens: number;
    tokenLimit: number;
  }>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (event: GeminiNanoDownloadEvent) => void
  ): Promise<PluginListenerHandle>;
}

const NativeGeminiNano = registerPlugin<NativeGeminiNanoPlugin>("GeminiNano");

export function isGeminiNanoPlatformSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function checkGeminiNanoStatus(): Promise<GeminiNanoStatus> {
  if (!isGeminiNanoPlatformSupported()) {
    return {
      status: "unavailable",
      statusCode: 0,
      baseModelName: "",
      tokenLimit: 0,
      availableFeatures: [],
      deviceModel: Capacitor.getPlatform(),
      androidApi: 0,
      message: "On-device Gemini Nano (AICore) is only available on supported Android devices.",
    };
  }
  try {
    return await NativeGeminiNano.checkStatus();
  } catch (err) {
    return {
      status: "unavailable",
      statusCode: 0,
      baseModelName: "",
      tokenLimit: 0,
      availableFeatures: [],
      deviceModel: "android",
      androidApi: 0,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function downloadGeminiNanoModel(
  onProgress?: (event: GeminiNanoDownloadEvent) => void
): Promise<GeminiNanoStatus> {
  if (!isGeminiNanoPlatformSupported()) {
    throw new Error("On-device Gemini Nano (AICore) is only available on Android.");
  }
  let handle: PluginListenerHandle | null = null;
  try {
    if (onProgress) {
      handle = await NativeGeminiNano.addListener("downloadProgress", onProgress);
    }
    return await NativeGeminiNano.downloadModel();
  } finally {
    if (handle) {
      await handle.remove().catch(() => undefined);
    }
  }
}

export async function warmupGeminiNano(): Promise<void> {
  if (!isGeminiNanoPlatformSupported()) return;
  await NativeGeminiNano.warmup();
}

export function extractJsonObjectFromText(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (fenced ? fenced[1] : raw).trim();
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

const COMPACT_SYSTEM_INSTRUCTION =
  "You extract structured cooking recipes from video transcripts. " +
  "Return ONLY a single valid JSON object (no prose, no markdown fences). " +
  "Do not invent missing quantities; list omissions in missing_or_assumed_details. " +
  "Preserve MM:SS timestamps on matching steps.";

const JSON_SCHEMA_HINT =
  '{"title":"","description":"","servings":"","prep_time":"","cook_time":"","total_time":"",' +
  '"ingredients":[{"item":"","quantity":"","unit":"","notes":"","group":""}],' +
  '"equipment":[],' +
  '"steps":[{"step_number":1,"title":"","instruction":"","duration":"","timestamp":""}],' +
  '"tips":[],"tags":[],"missing_or_assumed_details":[]}';

// Conservative char budget so prompt + transcript + JSON output fit within ~4096-token Nano window.
const MAX_TRANSCRIPT_CHARS = 7500;

function normalizeStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((v) => String(v ?? "").trim()).filter(Boolean);
}

/**
 * On-device Gemini Nano provider powered by Android AICore via ML Kit GenAI Prompt API.
 * Zero cloud calls, zero API keys, zero token billing.
 *
 * Note: Gemini Nano Prompt API handles text/image inputs only (not video/audio streams).
 * For automatic TikTok video transcription, use a free Gemini API key or Companion Backend.
 */
export class GeminiNanoProvider implements LLMProvider {
  readonly id = "gemini_nano" as const;
  readonly label = "Gemini Nano (On-Device AICore)";
  readonly requiresApiKey = false;

  async testConnection(): Promise<ProviderTestResult> {
    if (!isGeminiNanoPlatformSupported()) {
      return {
        ok: false,
        provider: this.label,
        model: "gemini-nano",
        message: "On-device Gemini Nano (AICore) is only available in the Android app.",
      };
    }

    const status = await checkGeminiNanoStatus();
    if (status.status !== "available") {
      return {
        ok: false,
        provider: this.label,
        model: status.baseModelName || "gemini-nano",
        message: status.message,
      };
    }

    try {
      const res = await NativeGeminiNano.generateContent({
        prompt: "Reply with OK.",
        temperature: 0.0,
        maxOutputTokens: 16,
      });
      const modelName = res.baseModelName || status.baseModelName || "gemini-nano";
      const limitInfo = res.tokenLimit > 0 ? ` · ${res.tokenLimit} token limit` : "";
      return {
        ok: true,
        provider: this.label,
        model: modelName,
        message: `On-device Gemini Nano (${modelName}) responded: "${res.text.slice(0, 40)}"${limitInfo}.`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.label,
        model: status.baseModelName || "gemini-nano",
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async transcribe(_sourceUrl: string, options: TranscribeOptions): Promise<TranscriptionResult> {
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
    throw new Error(
      "On-device Gemini Nano handles text recipe extraction (not raw TikTok video/audio transcription). Paste a transcript below, or switch to a free Google Gemini API key for automatic video transcription."
    );
  }

  async extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult> {
    const cleaned = transcript.trim();
    if (!cleaned) {
      throw new Error("Please paste a transcript first.");
    }
    if (!isGeminiNanoPlatformSupported()) {
      throw new Error("On-device Gemini Nano (AICore) is only available on supported Android devices.");
    }

    options?.onProgress?.(60, "Checking on-device Gemini Nano (AICore) status…");
    const status = await checkGeminiNanoStatus();
    if (status.status !== "available") {
      throw new Error(status.message);
    }

    let truncated = false;
    let bodyTranscript = cleaned;
    if (bodyTranscript.length > MAX_TRANSCRIPT_CHARS) {
      bodyTranscript = bodyTranscript.slice(0, MAX_TRANSCRIPT_CHARS);
      truncated = true;
    }

    const promptParts = [
      `Convert this cooking transcript into JSON matching this exact shape:\n${JSON_SCHEMA_HINT}`,
      options?.titleHint ? `Title hint: ${options.titleHint}` : "",
      options?.captionContext && options.captionContext !== options.titleHint
        ? `Caption context: ${options.captionContext.slice(0, 400)}`
        : "",
      `Transcript:\n${bodyTranscript}`,
    ].filter(Boolean);

    options?.onProgress?.(75, "Extracting recipe locally on-device with Gemini Nano…");
    const res = await NativeGeminiNano.generateContent({
      systemInstruction: COMPACT_SYSTEM_INSTRUCTION,
      prompt: promptParts.join("\n\n"),
      temperature: 0.1,
      topK: 10,
      maxOutputTokens: 1600,
    });

    const jsonText = extractJsonObjectFromText(res.text);
    let parsed: Partial<ExtractedRecipe>;
    try {
      parsed = JSON.parse(jsonText) as Partial<ExtractedRecipe>;
    } catch {
      throw new Error(
        `Gemini Nano returned text that could not be parsed as JSON. Raw preview: ${res.text.slice(0, 180)}`
      );
    }

    const missing = normalizeStringArray(parsed.missing_or_assumed_details);
    if (truncated) {
      missing.push(
        `Transcript was truncated to ${MAX_TRANSCRIPT_CHARS} characters to fit the on-device Gemini Nano context window.`
      );
    }

    const modelName = res.baseModelName || status.baseModelName || "nano";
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
        equipment: normalizeStringArray(parsed.equipment),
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
        tips: normalizeStringArray(parsed.tips),
        tags: normalizeStringArray(parsed.tags),
        missing_or_assumed_details: missing,
      },
      modelUsed: `gemini-nano:${modelName}`,
      inputTokens: 0,
      outputTokens: 0,
      isLocalFree: true,
    };
  }
}
