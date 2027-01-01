import type { BuildVariant } from "./types";

export const APP_VERSION = "1.0.12";
export const APP_ID = "com.damacbigv.tiktokrecipestudio";
export const URL_SCHEME = "tiktokrecipe";
export const DEFAULT_TRANSCRIPT_PROMPT =
  "Provide a verbatim transcript of this video with timestamps. Do not summarize or paraphrase.";

export const GEMINI_MODELS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (Fast, free tier)" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash (Balanced)" },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash (High accuracy)" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (Latest)" },
] as const;

export const OPENAI_MODELS = [
  { id: "gpt-4o-mini", label: "GPT-4o mini (Fast, low cost)" },
  { id: "gpt-4.1-mini", label: "GPT-4.1 mini (Balanced)" },
  { id: "gpt-4o", label: "GPT-4o (Highest accuracy)" },
] as const;

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

const rawMode = String(import.meta.env.MODE || "releaseClean");
export const BUILD_VARIANT: BuildVariant =
  rawMode === "devKey" ? "devKey" : rawMode === "storeArtifacts" ? "storeArtifacts" : "releaseClean";

/**
 * Only populated in `devKey` local testing builds via gitignored `.env.devkey.local`.
 * In `releaseClean` and `storeArtifacts`, Vite's `envPrefix` strips `VITE_DEV_*` completely.
 */
export function getDevKeyFallback(): string {
  if (BUILD_VARIANT !== "devKey") return "";
  const candidate = (import.meta.env as Record<string, string | undefined>).VITE_DEV_GEMINI_KEY;
  return (candidate || "").trim();
}
