import { parseTranscriptSegments } from "../tiktokUrl";
import type {
  ExtractedRecipe,
  ExtractionResult,
  ProviderTestResult,
  TranscriptionResult,
} from "../types";
import type { ExtractOptions, LLMProvider, TranscribeOptions } from "./LLMProvider";

const DURATION_RE = /\b(\d+(?:\s*(?:to|-|–)\s*\d+)?\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?))\b/i;
const QTY_PHRASE_RE =
  /\b(?<qty>\d+(?:\s*\/\d+|\.\d+)?|one|two|three|four|half(?:\s+a)?|a\s+(?:pinch\s+of|can\s+of|box\s+of|cup\s+of))\s*(?<unit>cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|grams?|cans?|box(?:es)?|slices?|cloves?|pinch(?:es)?|packages?|packs?)?\s*(?:of\s+)?(?<item>[A-Za-z][A-Za-z\s-]{2,35})/gi;
const INGREDIENT_HINT_RE =
  /\b(salt|pepper|oil|butter|cheese|garlic|onion|sauce|flour|sugar|egg|milk|cream|chicken|beef|pork|tomato|lettuce|cilantro|spray|water|rice|beans|pasta|bread|taquitos)\b/i;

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
    title: titleHint && titleHint.length <= 70 ? titleHint : "Draft Recipe (On-Device)",
    description:
      "Draft organized locally on your device. Connect a free Google Gemini API key (or OpenAI API key) in Settings for full AI recipe extraction.",
    servings: "",
    prep_time: "",
    cook_time: "",
    total_time: "",
    ingredients,
    equipment: [],
    steps,
    tips: [],
    tags: ["local-draft"],
    missing_or_assumed_details: [
      "Parsed on-device without an AI key. Connect Google Gemini (free tier) or OpenAI in Settings for higher-quality results.",
    ],
  };
}

/**
 * Clean no-key provider used only before the user connects a Google Gemini
 * or OpenAI (ChatGPT) API key in Settings. Performs no external network calls.
 */
export class OpenDefaultProvider implements LLMProvider {
  readonly id = "open_default" as const;
  readonly label = "No AI Key Connected (Local Draft)";
  readonly requiresApiKey = false;

  async testConnection(): Promise<ProviderTestResult> {
    return {
      ok: true,
      provider: this.label,
      model: "local-draft-parser",
      message: "Connect a free Google Gemini API key or OpenAI API key in Settings to enable full AI features.",
    };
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
      "Automatic video transcription requires a free Google Gemini API key in Settings."
    );
  }

  async extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult> {
    const cleaned = transcript.trim();
    if (!cleaned) {
      throw new Error("Please paste a transcript first.");
    }
    options?.onProgress?.(80, "Organizing transcript locally on device…");
    return {
      recipe: extractRecipeHeuristic(cleaned, options?.titleHint),
      modelUsed: "local-draft-parser",
      inputTokens: 0,
      outputTokens: 0,
      isLocalFree: true,
    };
  }
}
