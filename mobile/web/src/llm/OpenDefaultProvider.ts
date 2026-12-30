import { parseTranscriptSegments } from "../tiktokUrl";
import type {
  ExtractedRecipe,
  ExtractionResult,
  ProviderTestResult,
  TranscriptionResult,
} from "../types";
import type { ExtractOptions, LLMProvider, TranscribeOptions } from "./LLMProvider";

export const DEFAULT_FREE_LLM7_URL = "https://api.llm7.io/v1";
export const FREE_LLM7_MODELS = [
  "gemma4:31b",
  "gpt-oss:20b",
  "mistral-Nemo-Instruct-2407",
] as const;

const DURATION_RE = /\b(\d+(?:\s*(?:to|-|–)\s*\d+)?\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?))\b/i;
const QTY_PHRASE_RE =
  /\b(?<qty>\d+(?:\s*\/\d+|\.\d+)?|one|two|three|four|half(?:\s+a)?|a\s+(?:pinch\s+of|can\s+of|box\s+of|cup\s+of))\s*(?<unit>cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|grams?|cans?|box(?:es)?|slices?|cloves?|pinch(?:es)?|packages?|packs?)?\s*(?:of\s+)?(?<item>[A-Za-z][A-Za-z\s-]{2,35})/gi;
const INGREDIENT_HINT_RE =
  /\b(salt|pepper|oil|butter|cheese|garlic|onion|sauce|flour|sugar|egg|milk|cream|chicken|beef|pork|tomato|lettuce|cilantro|spray|water|rice|beans|pasta|bread|taquitos)\b/i;

function stripJsonFence(raw: string): string {
  const m = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  return (m ? m[1] : raw).trim();
}

function formatRetryWait(secondsRaw: string | null): string {
  const sec = Number.parseInt(String(secondsRaw || ""), 10);
  if (Number.isNaN(sec) || sec <= 0) return "a little while";
  if (sec >= 120) return `${Math.ceil(sec / 60)} minutes`;
  return `${sec} seconds`;
}

export function extractRecipeHeuristic(transcript: string, titleHint = ""): ExtractedRecipe {
  const segments = parseTranscriptSegments(transcript);
  const steps: ExtractedRecipe["steps"] = [];
  const ingredients: ExtractedRecipe["ingredients"] = [];
  const seen = new Set<string>();

  const scan = (text: string) => {
    QTY_PHRASE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = QTY_PHRASE_RE.exec(text)) !== null) {
      const unit = (m.groups?.unit || "").trim();
      let item = (m.groups?.item || "").replace(/\s+/g, " ").trim().replace(/[ ,.;:!?]+$/, "");
      item = item.split(/\b(?:and|or|then|to|in|on|with|for|at)\b/i)[0].trim();
      if (item.length < 3) continue;
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      if (!unit && !INGREDIENT_HINT_RE.test(item)) continue;
      seen.add(key);
      ingredients.push({
        quantity: (m.groups?.qty || "").trim(),
        unit,
        item,
        notes: "",
        group: "",
      });
    }
  };

  if (segments.length > 0) {
    segments.forEach((seg, idx) => {
      scan(seg.text);
      const dur = seg.text.match(DURATION_RE);
      steps.push({
        step_number: idx + 1,
        title: "",
        instruction: seg.text,
        duration: dur ? dur[1] : "",
        timestamp: seg.timestamp,
      });
    });
  } else {
    transcript
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((sent, idx) => {
        scan(sent);
        const dur = sent.match(DURATION_RE);
        steps.push({
          step_number: idx + 1,
          title: "",
          instruction: sent,
          duration: dur ? dur[1] : "",
          timestamp: "",
        });
      });
  }

  return {
    title: titleHint && titleHint.length <= 70 ? titleHint : "Draft Recipe (Local Parser)",
    description:
      "Draft extracted on-device. Add a Gemini API key in Settings for automatic video transcription and higher quality formatting.",
    servings: "",
    prep_time: "",
    cook_time: "",
    total_time: "",
    ingredients,
    equipment: [],
    steps,
    tips: [],
    tags: ["open-default", "draft"],
    missing_or_assumed_details: [
      "Generated with the on-device draft parser. Review quantities and timings against the video.",
    ],
  };
}

/**
 * Default zero-API-key provider:
 * 1) Uses free anonymous LLM7.io (gemma4:31b / gpt-oss:20b / mistral-Nemo-Instruct-2407)
 *    for transcript -> recipe extraction, and explicitly errors out when free tokens are exhausted.
 * 2) Supports a user-configured Ollama / OpenAI-compatible URL if specified in Settings.
 *
 * NOTE: Free LLM7.io models do not support audio/video transcription without a paid key,
 * so the UI clearly surfaces transcript-paste mode until a Gemini API key is configured.
 */
export class OpenDefaultProvider implements LLMProvider {
  readonly id = "open_default" as const;
  readonly label = "Free Open Mode (LLM7.io — No Key)";
  readonly requiresApiKey = false;

  constructor(
    private readonly endpointUrl: string = "",
    private readonly model: string = ""
  ) {}

  private getEffectiveBaseUrl(): string {
    const clean = this.endpointUrl.trim().replace(/\/+$/, "");
    return clean || DEFAULT_FREE_LLM7_URL;
  }

  private isOllamaEndpoint(url: string): boolean {
    return url.includes(":11434") || (!url.includes("/v1") && !url.includes("llm7.io"));
  }

  async testConnection(): Promise<ProviderTestResult> {
    const baseUrl = this.getEffectiveBaseUrl();
    try {
      const target = this.isOllamaEndpoint(baseUrl)
        ? `${baseUrl}/api/tags`
        : `${baseUrl}/models`;
      const res = await fetch(target, { method: "GET" });
      if (res.ok) {
        return {
          ok: true,
          provider: this.label,
          model: this.model || FREE_LLM7_MODELS[0],
          message: `Connected to ${baseUrl} (no API key required).`,
        };
      }
      if (res.status === 429) {
        const wait = formatRetryWait(res.headers.get("retry-after"));
        return {
          ok: false,
          provider: this.label,
          model: this.model || FREE_LLM7_MODELS[0],
          message: `Free token allowance reached. Please retry in ${wait}, or add a Gemini API key in Settings.`,
        };
      }
      return {
        ok: false,
        provider: this.label,
        model: this.model || FREE_LLM7_MODELS[0],
        message: `Endpoint returned HTTP ${res.status}.`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.label,
        model: this.model || FREE_LLM7_MODELS[0],
        message: `Could not reach ${baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async transcribe(_sourceUrl: string, options: TranscribeOptions): Promise<TranscriptionResult> {
    const caption = (options.captionHint || "").trim();
    if (caption) {
      return {
        transcript: caption,
        segments: parseTranscriptSegments(caption),
        modelUsed: "open-captions-fallback",
        inputTokens: 0,
        outputTokens: 0,
        isLocalFree: true,
      };
    }
    throw new Error(
      "Automatic video transcription requires a Gemini API key in Settings. In Free Open Mode, paste a transcript below to extract the recipe with LLM7.io."
    );
  }

  async extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult> {
    const cleaned = transcript.trim();
    if (!cleaned) {
      throw new Error("Please paste a transcript first.");
    }

    const baseUrl = this.getEffectiveBaseUrl();
    const systemPrompt =
      "You are a culinary editor. Read the verbatim transcript and return ONLY valid JSON with keys: " +
      "title (string), description (string), servings (string), prep_time (string), cook_time (string), total_time (string), " +
      "ingredients (array of {item, quantity, unit, notes, group}), equipment (string[]), " +
      "steps (array of {step_number, title, instruction, duration, timestamp}), tips (string[]), tags (string[]), missing_or_assumed_details (string[]). " +
      "Ground everything strictly in the transcript; do not invent unstated measurements.";

    // Path A: User-configured Ollama endpoint
    if (this.isOllamaEndpoint(baseUrl) && this.endpointUrl.trim()) {
      const targetModel = this.model.trim() || "llama3.2";
      options?.onProgress?.(65, `Extracting recipe via local Ollama (${targetModel})…`);
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: targetModel,
          stream: false,
          format: "json",
          options: { temperature: 0.2 },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: cleaned },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Ollama endpoint returned HTTP ${res.status}.`);
      }
      const data = await res.json();
      const parsed = JSON.parse(stripJsonFence(String(data?.message?.content || ""))) as Partial<ExtractedRecipe>;
      return {
        recipe: {
          title: parsed.title || options?.titleHint || "Untitled Recipe",
          description: parsed.description || "",
          servings: parsed.servings || "",
          prep_time: parsed.prep_time || "",
          cook_time: parsed.cook_time || "",
          total_time: parsed.total_time || "",
          ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients : [],
          equipment: Array.isArray(parsed.equipment) ? parsed.equipment : [],
          steps: Array.isArray(parsed.steps) ? parsed.steps : [],
          tips: Array.isArray(parsed.tips) ? parsed.tips : [],
          tags: Array.isArray(parsed.tags) ? parsed.tags : ["ollama"],
          missing_or_assumed_details: Array.isArray(parsed.missing_or_assumed_details)
            ? parsed.missing_or_assumed_details
            : [],
        },
        modelUsed: `ollama:${targetModel}`,
        inputTokens: 0,
        outputTokens: 0,
        isLocalFree: true,
      };
    }

    // Path B: Free anonymous LLM7.io (no API key — tries gemma4:31b, gpt-oss:20b, mistral-Nemo-Instruct-2407)
    const isCustomEndpoint = Boolean(this.endpointUrl.trim());
    const candidates = isCustomEndpoint && this.model.trim()
      ? [this.model.trim(), ...FREE_LLM7_MODELS.filter((m) => m !== this.model.trim())]
      : [...FREE_LLM7_MODELS];

    let sawQuotaLimit = false;
    let shortestWait = "a little while";
    let lastError = "";

    for (const model of candidates) {
      options?.onProgress?.(65, `Extracting recipe with free ${model} (LLM7.io)…`);
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer unused",
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: cleaned },
          ],
        }),
      });

      if (res.status === 429) {
        sawQuotaLimit = true;
        shortestWait = formatRetryWait(res.headers.get("retry-after"));
        continue;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastError = String(data?.error?.message || `HTTP ${res.status}`);
        continue;
      }

      const content = String(data?.choices?.[0]?.message?.content || "").trim();
      if (!content) continue;
      try {
        const parsed = JSON.parse(stripJsonFence(content)) as Partial<ExtractedRecipe>;
        if (parsed && (Array.isArray(parsed.ingredients) || Array.isArray(parsed.steps))) {
          return {
            recipe: {
              title: parsed.title || options?.titleHint || "Untitled Recipe",
              description: parsed.description || "",
              servings: parsed.servings || "",
              prep_time: parsed.prep_time || "",
              cook_time: parsed.cook_time || "",
              total_time: parsed.total_time || "",
              ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients : [],
              equipment: Array.isArray(parsed.equipment) ? parsed.equipment : [],
              steps: Array.isArray(parsed.steps) ? parsed.steps : [],
              tips: Array.isArray(parsed.tips) ? parsed.tips : [],
              tags: Array.isArray(parsed.tags) ? parsed.tags : ["llm7-free"],
              missing_or_assumed_details: Array.isArray(parsed.missing_or_assumed_details)
                ? parsed.missing_or_assumed_details
                : [],
            },
            modelUsed: `llm7:${model}`,
            inputTokens: Number(data?.usage?.prompt_tokens || 0),
            outputTokens: Number(data?.usage?.completion_tokens || 0),
            isLocalFree: true,
          };
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : "Invalid JSON returned";
      }
    }

    // Explicitly error out when free token allowance is exhausted (as requested!)
    if (sawQuotaLimit) {
      throw new Error(
        `Free LLM7.io token limit reached. Please retry in ${shortestWait}, or add your own Gemini API key in Settings for reliable extraction.`
      );
    }

    throw new Error(
      `Free LLM7.io extraction failed (${lastError || "service unavailable"}). Try again shortly or add a Gemini API key in Settings.`
    );
  }
}
