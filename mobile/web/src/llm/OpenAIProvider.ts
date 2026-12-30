import { DEFAULT_OPENAI_MODEL } from "../config";
import type {
  ExtractedRecipe,
  ExtractionResult,
  ProviderTestResult,
  TranscriptionResult,
} from "../types";
import type { ExtractOptions, LLMProvider, TranscribeOptions } from "./LLMProvider";

const OPENAI_BASE = "https://api.openai.com/v1";

function stripJsonFence(raw: string): string {
  const m = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  return (m ? m[1] : raw).trim();
}

/**
 * Bring-Your-Own-Key OpenAI (ChatGPT API) provider.
 * Key is stored exclusively in Android Keystore / iOS Keychain (never localStorage).
 */
export class OpenAIProvider implements LLMProvider {
  readonly id = "openai_byok" as const;
  readonly label = "OpenAI / ChatGPT (API Key)";
  readonly requiresApiKey = true;

  constructor(
    private readonly apiKey: string,
    private readonly model: string = DEFAULT_OPENAI_MODEL
  ) {}

  private assertKey(): void {
    if (!this.apiKey.trim()) {
      throw new Error("No OpenAI API key configured. Add your key in Settings.");
    }
  }

  private async chat(messages: Array<{ role: string; content: string }>, jsonMode = false): Promise<any> {
    this.assertKey();
    const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: (this.model || DEFAULT_OPENAI_MODEL).trim(),
        temperature: 0.2,
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        messages,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = String(data?.error?.message || `OpenAI API returned HTTP ${res.status}.`);
      throw new Error(msg);
    }
    return data;
  }

  async testConnection(): Promise<ProviderTestResult> {
    try {
      const data = await this.chat([{ role: "user", content: "Reply with OK." }], false);
      const reply = String(data?.choices?.[0]?.message?.content || "OK").trim();
      return {
        ok: true,
        provider: this.label,
        model: this.model,
        message: `Connected to ${this.model} ("${reply.slice(0, 40)}").`,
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

  async transcribe(_sourceUrl: string, _options: TranscribeOptions): Promise<TranscriptionResult> {
    throw new Error(
      "OpenAI mode extracts recipes from pasted transcripts. For automatic TikTok video transcription on-device, connect a free Google Gemini API key in Settings."
    );
  }

  async extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult> {
    this.assertKey();
    const cleaned = transcript.trim();
    if (!cleaned) throw new Error("Transcript is empty.");

    options?.onProgress?.(72, `Extracting recipe with OpenAI (${this.model})…`);
    const systemPrompt =
      "You are an expert culinary editor. Read the verbatim transcript and return ONLY valid JSON with keys: " +
      "title (string), description (string), servings (string), prep_time (string), cook_time (string), total_time (string), " +
      "ingredients (array of {item, quantity, unit, notes, group}), equipment (string[]), " +
      "steps (array of {step_number, title, instruction, duration, timestamp}), tips (string[]), tags (string[]), missing_or_assumed_details (string[]). " +
      "Ground everything strictly in the transcript; record unstated measurements in missing_or_assumed_details.";

    const data = await this.chat(
      [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: [
            "### Verbatim Transcript",
            cleaned,
            options?.captionContext ? `\n### Video Caption Context\n${options.captionContext}` : "",
          ].join("\n"),
        },
      ],
      true
    );

    const raw = stripJsonFence(String(data?.choices?.[0]?.message?.content || "").trim());
    if (!raw) throw new Error("OpenAI returned an empty recipe response.");
    const parsed = JSON.parse(raw) as Partial<ExtractedRecipe>;
    const usage = data?.usage || {};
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
        tags: Array.isArray(parsed.tags) ? parsed.tags : [],
        missing_or_assumed_details: Array.isArray(parsed.missing_or_assumed_details)
          ? parsed.missing_or_assumed_details
          : [],
      },
      modelUsed: `openai:${this.model}`,
      inputTokens: Number(usage.prompt_tokens || 0),
      outputTokens: Number(usage.completion_tokens || 0),
      isLocalFree: false,
    };
  }
}
