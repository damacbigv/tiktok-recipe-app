import { getGeminiApiKey } from "../secureStorage";
import type { MobileSettings } from "../types";
import { GeminiBYOKProvider } from "./GeminiBYOKProvider";
import type { LLMProvider } from "./LLMProvider";
import { OpenDefaultProvider } from "./OpenDefaultProvider";

export async function resolveLLMProvider(settings: MobileSettings): Promise<{
  provider: LLMProvider;
  keySource: "vault" | "devKey" | "none";
}> {
  if (settings.provider_mode === "gemini_byok") {
    const { key, source } = await getGeminiApiKey();
    if (key) {
      return {
        provider: new GeminiBYOKProvider(key, settings.gemini_model),
        keySource: source,
      };
    }
  }

  return {
    provider: new OpenDefaultProvider(settings.open_endpoint_url, settings.open_endpoint_model),
    keySource: "none",
  };
}
