import type {
  ExtractionResult,
  ProviderTestResult,
  TranscriptionResult,
} from "../types";

export interface TranscribeOptions {
  prompt: string;
  captionHint?: string;
  mediaBlob?: Blob;
  storagePolicy?: "auto_delete" | "keep_local";
  onProgress?: (percent: number, message: string) => void;
}

export interface ExtractOptions {
  titleHint?: string;
  captionContext?: string;
  onProgress?: (percent: number, message: string) => void;
}

/**
 * Unified interface implemented by both the default open/no-key provider
 * and the optional Bring-Your-Own-Key Gemini provider.
 */
export interface LLMProvider {
  readonly id: "open_default" | "local_gemma" | "gemini_nano" | "gemini_byok" | "openai_byok";
  readonly label: string;
  readonly requiresApiKey: boolean;

  testConnection(): Promise<ProviderTestResult>;
  transcribe(sourceUrl: string, options: TranscribeOptions): Promise<TranscriptionResult>;
  extractRecipe(transcript: string, options?: ExtractOptions): Promise<ExtractionResult>;
}
