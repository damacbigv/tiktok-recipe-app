export type BuildVariant = "devKey" | "releaseClean" | "storeArtifacts";

export type ThemeMode = "system" | "light" | "dark" | "kitchen";
export type AccentPreset = "terracotta" | "sage" | "cobalt" | "plum";

export type ProviderMode = "open_default" | "local_gemma" | "gemini_nano" | "gemini_byok" | "openai_byok";
export type StoragePolicy = "auto_delete" | "keep_local";

export interface Ingredient {
  item: string;
  quantity: string;
  unit: string;
  notes: string;
  group: string;
}

export interface RecipeStep {
  step_number: number;
  title: string;
  instruction: string;
  duration: string;
  timestamp: string;
}

export interface ExtractedRecipe {
  title: string;
  description: string;
  servings: string;
  prep_time: string;
  cook_time: string;
  total_time: string;
  ingredients: Ingredient[];
  equipment: string[];
  steps: RecipeStep[];
  tips: string[];
  tags: string[];
  missing_or_assumed_details: string[];
}

export interface TranscriptSegment {
  timestamp: string;
  seconds: number;
  speaker?: string;
  text: string;
}

export interface TokenUsage {
  transcription_input_tokens: number;
  transcription_output_tokens: number;
  recipe_input_tokens: number;
  recipe_output_tokens: number;
  total_tokens: number;
  is_local_free: boolean;
}

export interface RecipeRecord {
  id: string;
  created_at: string;
  updated_at: string;
  status: "downloaded" | "transcribed" | "complete" | "error";
  source_url: string;
  title: string;
  uploader: string;
  duration_string: string;
  thumbnail_url?: string;
  transcript_prompt: string;
  transcript_raw: string;
  transcript_segments: TranscriptSegment[];
  recipe: ExtractedRecipe | null;
  model_used: string;
  provider_mode: ProviderMode | "companion_backend";
  token_usage?: TokenUsage | null;
  notes: string;
  error_message?: string;
}

export interface MobileSettings {
  theme_mode: ThemeMode;
  accent_preset: AccentPreset;
  provider_mode: ProviderMode;
  gemini_model: string;
  openai_model: string;
  companion_backend_url: string;
  transcript_prompt: string;
  storage_policy: StoragePolicy;
  auto_queue_shared_urls: boolean;
}

export interface ProviderTestResult {
  ok: boolean;
  provider: string;
  model: string;
  message: string;
}

export interface TranscriptionResult {
  transcript: string;
  segments: TranscriptSegment[];
  modelUsed: string;
  inputTokens: number;
  outputTokens: number;
  isLocalFree: boolean;
}

export interface ExtractionResult {
  recipe: ExtractedRecipe;
  modelUsed: string;
  inputTokens: number;
  outputTokens: number;
  isLocalFree: boolean;
}

export interface CachedMediaEntry {
  id: string;
  url: string;
  sizeBytes: number;
  createdAt: string;
  temporary: boolean;
}
