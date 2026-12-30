import { getGeminiApiKey, getOpenAIApiKey } from "../secureStorage";
import type { MobileSettings } from "../types";
import { GeminiBYOKProvider } from "./GeminiBYOKProvider";
import { GeminiNanoProvider } from "./GeminiNanoProvider";
import type { LLMProvider } from "./LLMProvider";
import { LocalGemmaProvider } from "./LocalGemmaProvider";
import { OpenAIProvider } from "./OpenAIProvider";
import { OpenDefaultProvider } from "./OpenDefaultProvider";

export async function resolveLLMProvider(settings: MobileSettings): Promise<{
  provider: LLMProvider;
  keySource: "vault" | "devKey" | "none";
}> {
  if (settings.provider_mode === "local_gemma") {
    return {
      provider: new LocalGemmaProvider(),
      keySource: "none",
    };
  }

  if (settings.provider_mode === "gemini_nano") {
    return {
      provider: new GeminiNanoProvider(),
      keySource: "none",
    };
  }

  if (settings.provider_mode === "gemini_byok") {
    const { key, source } = await getGeminiApiKey();
    if (key) {
      return {
        provider: new GeminiBYOKProvider(key, settings.gemini_model),
        keySource: source,
      };
    }
  }

  if (settings.provider_mode === "openai_byok") {
    const { key, source } = await getOpenAIApiKey();
    if (key) {
      return {
        provider: new OpenAIProvider(key, settings.openai_model),
        keySource: source,
      };
    }
  }

  return {
    provider: new OpenDefaultProvider(),
    keySource: "none",
  };
}
