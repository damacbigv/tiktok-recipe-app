import { Capacitor, registerPlugin } from "@capacitor/core";
import { DEFAULT_GEMINI_MODEL } from "../config";
import { parseTranscriptSegments } from "../tiktokUrl";
import type {
  ExtractedRecipe,
  ExtractionResult,
  ProviderTestResult,
  TranscriptionResult,
} from "../types";
import type { ExtractOptions, LLMProvider, TranscribeOptions } from "./LLMProvider";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
const FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
];

interface NativeTikTokExtractorPlugin {
  transcribeTikTokWithGemini(options: {
    url: string;
    apiKey: string;
    model: string;
    prompt: string;
    storagePolicy: string;
  }): Promise<{
    transcript: string;
    modelUsed: string;
    inputTokens: number;
    outputTokens: number;
    videoId?: string;
    canonicalUrl?: string;
    title?: string;
    uploader?: string;
    durationSeconds?: number;
    thumbnailDataUrl?: string;
  }>;
}

const NativeExtractor = registerPlugin<NativeTikTokExtractorPlugin>("TikTokExtractor");

function isTransientError(status: number, message: string): boolean {
  const lower = message.toLowerCase();
  return (
    status === 503 ||
    status === 500 ||
    status === 429 ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    lower.includes("resource_exhausted") ||
    (status === 404 && lower.includes("no longer available"))
  );
}

function getModelCandidates(primary: string): string[] {
  const list = primary.trim() ? [primary.trim()] : [];
  for (const m of FALLBACK_MODELS) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}

const RECIPE_JSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    description: { type: "STRING" },
    servings: { type: "STRING" },
    prep_time: { type: "STRING" },
    cook_time: { type: "STRING" },
    total_time: { type: "STRING" },
    ingredients: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          item: { type: "STRING" },
          quantity: { type: "STRING" },
          unit: { type: "STRING" },
          notes: { type: "STRING" },
          group: { type: "STRING" },
        },
        required: ["item"],
      },
    },
    equipment: { type: "ARRAY", items: { type: "STRING" } },
    steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          step_number: { type: "INTEGER" },
          title: { type: "STRING" },
          instruction: { type: "STRING" },
          duration: { type: "STRING" },
          timestamp: { type: "STRING" },
        },
        required: ["step_number", "instruction"],
      },
    },
    tips: { type: "ARRAY", items: { type: "STRING" } },
    tags: { type: "ARRAY", items: { type: "STRING" } },
    missing_or_assumed_details: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["title", "ingredients", "steps"],
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Bring-Your-Own-Key Gemini REST provider.
 * Key is ALWAYS retrieved from Android Keystore / iOS Keychain (never hardcoded or in localStorage).
 */
export class GeminiBYOKProvider implements LLMProvider {
  readonly id = "gemini_byok" as const;
  readonly label = "Gemini API (BYOK)";
  readonly requiresApiKey = true;

  constructor(
    private readonly apiKey: string,
    private readonly model: string = DEFAULT_GEMINI_MODEL
  ) {}

  private assertKey(): void {
    if (!this.apiKey.trim()) {
      throw new Error(
        "No Gemini API key found in secure storage. Open Advanced / BYOK Settings to add your key or switch to Open / Default mode."
      );
    }
  }

  private async postGenerate(
    body: Record<string, unknown>,
    onProgress?: (percent: number, message: string) => void
  ): Promise<{ data: Record<string, any>; modelUsed: string }> {
    this.assertKey();
    const candidates = getModelCandidates(this.model || DEFAULT_GEMINI_MODEL);
    let lastError: Error | null = null;

    for (let mIdx = 0; mIdx < candidates.length; mIdx++) {
      const modelName = candidates[mIdx];
      for (let attempt = 0; attempt < 2; attempt++) {
        if (mIdx > 0 || attempt > 0) {
          onProgress?.(78, `Retrying with ${modelName} (temporary high demand)…`);
        }
        const url = `${GEMINI_BASE}/models/${encodeURIComponent(modelName)}:generateContent`;
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey.trim(),
          },
          body: JSON.stringify(body),
        });

        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          return { data, modelUsed: modelName };
        }
        const msg = String(data?.error?.message || `Gemini API returned HTTP ${res.status}.`);
        lastError = new Error(msg);
        if (!isTransientError(res.status, msg)) {
          throw lastError;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }
    throw lastError || new Error("All Gemini models are temporarily unavailable. Please try again.");
  }

  async testConnection(): Promise<ProviderTestResult> {
    try {
      const { data, modelUsed } = await this.postGenerate({
        contents: [{ parts: [{ text: "Reply with OK." }] }],
        generationConfig: { temperature: 0.0 },
      });
      const reply = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "OK").trim();
      return {
        ok: true,
        provider: this.label,
        model: modelUsed,
        message: `Connected to ${modelUsed} ("${reply.slice(0, 40)}").`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.label,
        model: this.model,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async transcribe(sourceUrl: string, options: TranscribeOptions): Promise<TranscriptionResult> {
    this.assertKey();

    // Native standalone Android streaming path (no Companion Backend needed!)
    if (!options.mediaBlob && Capacitor.isNativePlatform()) {
      options.onProgress?.(40, "Streaming TikTok video natively & transcribing with Gemini…");
      const storagePolicy =
        (options as TranscribeOptions & { storagePolicy?: string }).storagePolicy || "auto_delete";
      const nativeRes = await NativeExtractor.transcribeTikTokWithGemini({
        url: sourceUrl,
        apiKey: this.apiKey.trim(),
        model: this.model || DEFAULT_GEMINI_MODEL,
        prompt: options.prompt,
        storagePolicy,
      });
      if (!nativeRes?.transcript) {
        throw new Error("Gemini returned an empty transcript.");
      }
      return {
        transcript: nativeRes.transcript,
        segments: parseTranscriptSegments(nativeRes.transcript),
        modelUsed: nativeRes.modelUsed || this.model,
        inputTokens: Number(nativeRes.inputTokens || 0),
        outputTokens: Number(nativeRes.outputTokens || 0),
        isLocalFree: false,
        metadata: {
          videoId: nativeRes.videoId,
          canonicalUrl: nativeRes.canonicalUrl,
          title: nativeRes.title,
          uploader: nativeRes.uploader,
          durationSeconds: nativeRes.durationSeconds,
          thumbnailDataUrl: nativeRes.thumbnailDataUrl,
        },
      } as TranscriptionResult & { metadata?: Record<string, unknown> };
    }

    if (!options.mediaBlob) {
      throw new Error(
        "Direct streaming transcription needs the Android/iOS app (native extractor) or a Companion Backend URL, or paste a transcript below."
      );
    }

    options.onProgress?.(45, "Processing media stream in memory with Gemini…");
    const buffer = new Uint8Array(await options.mediaBlob.arrayBuffer());
    const { data, modelUsed } = await this.postGenerate(
      {
        contents: [
          {
            parts: [
              {
                inline_data: {
                  mime_type: options.mediaBlob.type || "video/mp4",
                  data: bytesToBase64(buffer),
                },
              },
              { text: options.prompt },
            ],
          },
        ],
        generationConfig: { temperature: 0.1 },
      },
      options.onProgress
    );

    const transcript = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
    if (!transcript) {
      throw new Error("Gemini returned an empty transcript.");
    }
    const usage = data?.usageMetadata || {};
    return {
      transcript,
      segments: parseTranscriptSegments(transcript),
      modelUsed,
      inputTokens: Number(usage.promptTokenCount || 0),
      outputTokens: Number(usage.candidatesTokenCount || 0),
      isLocalFree: false,
    };
  }

  async extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult> {
    this.assertKey();
    const cleaned = transcript.trim();
    if (!cleaned) throw new Error("Transcript is empty.");

    options?.onProgress?.(78, `Extracting recipe with ${this.model}…`);
    const { data, modelUsed } = await this.postGenerate(
      {
        systemInstruction: {
          parts: [
            {
              text:
                "You are an expert culinary editor. Read the verbatim transcript and return accurate ingredients and chronological step-by-step instructions. Do not invent unstated quantities; record omissions in missing_or_assumed_details. Preserve MM:SS timestamps on matching steps.",
            },
          ],
        },
        contents: [
          {
            parts: [
              {
                text: [
                  "### Verbatim Transcript",
                  cleaned,
                  options?.captionContext ? `\n### Video Caption Context\n${options.captionContext}` : "",
                ].join("\n"),
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: RECIPE_JSON_SCHEMA,
        },
      },
      options?.onProgress
    );

    const rawText = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
    if (!rawText) throw new Error("Gemini returned an empty recipe response.");
    const parsed = JSON.parse(rawText) as Partial<ExtractedRecipe>;
    const usage = data?.usageMetadata || {};
    return {
      recipe: {
        title: parsed.title || "Untitled Recipe",
        description: parsed.description || "",
        servings: parsed.servings || "",
        prep_time: parsed.prep_time || "",
        cook_time: parsed.cook_time || "",
        total_time: parsed.total_time || "",
        ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients : [],
        equipment: Array.isArray(parsed.equipment) ? parsed.equipment : [],
        steps: Array.isArray(parsed.steps) ? parsed.steps : [],
        tips: Array.isArray(parsed.tips) ? parsed.tips : [],
        tags: Array.isArray(parsed.tags) ? parsed.tags : [],
        missing_or_assumed_details: Array.isArray(parsed.missing_or_assumed_details)
          ? parsed.missing_or_assumed_details
          : [],
      },
      modelUsed,
      inputTokens: Number(usage.promptTokenCount || 0),
      outputTokens: Number(usage.candidatesTokenCount || 0),
      isLocalFree: false,
    };
  }
}
