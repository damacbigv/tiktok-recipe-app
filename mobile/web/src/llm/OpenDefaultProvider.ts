import { parseTranscriptSegments } from "../tiktokUrl";
import type {
  ExtractedRecipe,
  Ingredient,
  ProviderTestResult,
  RecipeStep,
  TranscriptionResult,
  ExtractionResult,
} from "../types";
import type { ExtractOptions, LLMProvider, TranscribeOptions } from "./LLMProvider";

const DURATION_RE = /\b(\d+(?:\s*(?:to|-|–)\s*\d+)?\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?))\b/i;
const QTY_PHRASE_RE =
  /\b(?<qty>\d+(?:\s*\/\d+|\.\d+)?|one|two|three|four|half(?:\s+a)?|a\s+(?:pinch\s+of|can\s+of|box\s+of|cup\s+of))\s*(?<unit>cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|grams?|cans?|box(?:es)?|slices?|cloves?|pinch(?:es)?|packages?|packs?)?\s*(?:of\s+)?(?<item>[A-Za-z][A-Za-z\s-]{2,35})/gi;
const INGREDIENT_HINT_RE =
  /\b(salt|pepper|oil|butter|cheese|garlic|onion|sauce|flour|sugar|egg|milk|cream|chicken|beef|pork|tomato|lettuce|cilantro|spray|water|rice|beans|pasta|bread|taquitos)\b/i;

function stripJsonFence(raw: string): string {
  const m = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  return (m ? m[1] : raw).trim();
}

export function extractRecipeHeuristic(transcript: string, titleHint = ""): ExtractedRecipe {
  const segments = parseTranscriptSegments(transcript);
  const steps: RecipeStep[] = [];
  const ingredients: Ingredient[] = [];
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
    title: titleHint && titleHint.length <= 70 ? titleHint : "Draft Recipe (Open/Local)",
    description:
      "Draft extracted without an API key using the built-in local parser. Connect a free Ollama/Open endpoint or enable Gemini BYOK in Advanced Settings for higher quality.",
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
      "Generated locally with zero cloud tokens. Review quantities and timings against the TikTok video.",
    ],
  };
}

/**
 * Default no-key provider:
 * 1) Uses a user-configured open/free endpoint (Ollama / OpenAI-compatible) if set.
 * 2) Otherwise runs cleanly on-device with zero API keys required (draft extraction).
 */
export class OpenDefaultProvider implements LLMProvider {
  readonly id = "open_default" as const;
  readonly label = "Open / Default (No Key Required)";
  readonly requiresApiKey = false;

  constructor(
    private readonly endpointUrl: string = "",
    private readonly model: string = "llama3.2"
  ) {}

  async testConnection(): Promise<ProviderTestResult> {
    const cleanUrl = this.endpointUrl.trim().replace(/\/+$/, "");
    if (!cleanUrl) {
      return {
        ok: true,
        provider: this.label,
        model: "local-draft-parser",
        message: "Built-in zero-key parser is ready (no external endpoint configured).",
      };
    }

    try {
      const target = cleanUrl.endsWith("/api/tags") ? cleanUrl : `${cleanUrl}/api/tags`;
      const res = await fetch(target, { method: "GET" });
      if (res.ok) {
        return {
          ok: true,
          provider: "Open Endpoint (Ollama)",
          model: this.model || "llama3.2",
          message: `Connected to ${cleanUrl}.`,
        };
      }
      return {
        ok: false,
        provider: "Open Endpoint",
        model: this.model,
        message: `Endpoint returned HTTP ${res.status}.`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: "Open Endpoint",
        model: this.model,
        message: `Could not reach ${cleanUrl}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async transcribe(_sourceUrl: string, options: TranscribeOptions): Promise<TranscriptionResult> {
    options.onProgress?.(40, "Checking transcript/caption source (no API key required)…");
    const caption = (options.captionHint || "").trim();
    if (!caption) {
      throw new Error(
        "No transcript or video captions available in standalone Open/Default mode. Paste the transcript manually below, connect a Companion Backend URL, or enable Gemini BYOK in Advanced Settings."
      );
    }
    return {
      transcript: caption,
      segments: parseTranscriptSegments(caption),
      modelUsed: "open-captions-fallback",
      inputTokens: 0,
      outputTokens: 0,
      isLocalFree: true,
    };
  }

  async extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult> {
    const cleaned = transcript.trim();
    if (!cleaned) {
      throw new Error("Transcript is empty. Paste a transcript or transcribe first.");
    }

    const cleanUrl = this.endpointUrl.trim().replace(/\/+$/, "");
    if (cleanUrl) {
      options?.onProgress?.(70, `Sending transcript to open endpoint (${this.model || "llama3.2"})…`);
      try {
        const res = await fetch(`${cleanUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: this.model || "llama3.2",
            stream: false,
            format: "json",
            options: { temperature: 0.2 },
            messages: [
              {
                role: "system",
                content:
                  "You are a culinary editor. Read the transcript and return strict JSON with keys: title, description, servings, prep_time, cook_time, total_time, ingredients ([{item,quantity,unit,notes,group}]), equipment ([]), steps ([{step_number,title,instruction,duration,timestamp}]), tips ([]), tags ([]), missing_or_assumed_details ([]).",
              },
              { role: "user", content: cleaned },
            ],
          }),
        });
        if (res.ok) {
          const data = await res.json();
          const raw = stripJsonFence(String(data?.message?.content || ""));
          const parsed = JSON.parse(raw) as Partial<ExtractedRecipe>;
          if (parsed && parsed.title && Array.isArray(parsed.steps)) {
            return {
              recipe: {
                title: parsed.title,
                description: parsed.description || "",
                servings: parsed.servings || "",
                prep_time: parsed.prep_time || "",
                cook_time: parsed.cook_time || "",
                total_time: parsed.total_time || "",
                ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients : [],
                equipment: Array.isArray(parsed.equipment) ? parsed.equipment : [],
                steps: parsed.steps,
                tips: Array.isArray(parsed.tips) ? parsed.tips : [],
                tags: Array.isArray(parsed.tags) ? parsed.tags : ["open-llm"],
                missing_or_assumed_details: Array.isArray(parsed.missing_or_assumed_details)
                  ? parsed.missing_or_assumed_details
                  : [],
              },
              modelUsed: `open:${this.model || "llama3.2"}`,
              inputTokens: 0,
              outputTokens: 0,
              isLocalFree: true,
            };
          }
        }
      } catch {
        // Gracefully fall back to built-in local draft parser below
      }
    }

    options?.onProgress?.(85, "Parsing transcript locally (0 cloud tokens)…");
    return {
      recipe: extractRecipeHeuristic(cleaned, options?.titleHint),
      modelUsed: "open-local-draft-parser",
      inputTokens: 0,
      outputTokens: 0,
      isLocalFree: true,
    };
  }
}
