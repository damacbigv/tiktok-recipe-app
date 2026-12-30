import { DEFAULT_GEMINI_MODEL, DEFAULT_TRANSCRIPT_PROMPT } from "./config";
import type { AccentPreset, MobileSettings, RecipeRecord, ThemeMode } from "./types";

const SETTINGS_KEY = "trs_settings_v1";
const RECIPES_KEY = "trs_recipes_v1";
const CHECKS_PREFIX = "trs_checks_";

export const DEFAULT_SETTINGS: MobileSettings = {
  theme_mode: "system",
  accent_preset: "terracotta",
  provider_mode: "open_default",
  gemini_model: DEFAULT_GEMINI_MODEL,
  open_endpoint_url: "",
  open_endpoint_model: "gemma4:31b",
  companion_backend_url: "",
  transcript_prompt: DEFAULT_TRANSCRIPT_PROMPT,
  storage_policy: "auto_delete",
  auto_queue_shared_urls: true,
};

export function loadSettings(): MobileSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<MobileSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      // Guard: never read legacy plaintext api keys from localStorage
      transcript_prompt: (parsed.transcript_prompt || DEFAULT_TRANSCRIPT_PROMPT).trim(),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: MobileSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    localStorage.setItem("trs-theme-mode", settings.theme_mode);
    localStorage.setItem("trs-accent", settings.accent_preset);
  } catch {
    // ignore storage restrictions
  }
}

export function applyTheme(theme: ThemeMode, accent: AccentPreset): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.accent = accent;

  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content =
      theme === "dark" ? "dark" : theme === "light" || theme === "kitchen" ? "light" : "light dark";
  }
}

export function loadRecipes(): RecipeRecord[] {
  try {
    const raw = localStorage.getItem(RECIPES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRecipes(records: RecipeRecord[]): void {
  try {
    const sorted = [...records].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    localStorage.setItem(RECIPES_KEY, JSON.stringify(sorted));
  } catch {
    // ignore quota errors
  }
}

export function upsertRecipe(record: RecipeRecord): RecipeRecord[] {
  const current = loadRecipes().filter((r) => r.id !== record.id);
  current.unshift(record);
  saveRecipes(current);
  return current;
}

export function deleteRecipeById(id: string): RecipeRecord[] {
  const remaining = loadRecipes().filter((r) => r.id !== id);
  saveRecipes(remaining);
  try {
    localStorage.removeItem(`${CHECKS_PREFIX}${id}`);
  } catch {
    // ignore
  }
  return remaining;
}

export function loadIngredientChecks(recipeId: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(`${CHECKS_PREFIX}${recipeId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveIngredientChecks(recipeId: string, checks: Record<string, boolean>): void {
  try {
    localStorage.setItem(`${CHECKS_PREFIX}${recipeId}`, JSON.stringify(checks));
  } catch {
    // ignore
  }
}

export function renderRecipeMarkdown(record: RecipeRecord): string {
  const title = record.recipe?.title || record.title || `TikTok Recipe ${record.id}`;
  const lines = [`# ${title}`, ""];
  if (record.uploader) lines.push(`- **Creator:** @${record.uploader}`);
  lines.push(`- **Source:** ${record.source_url}`);
  if (record.duration_string) lines.push(`- **Duration:** ${record.duration_string}`);

  if (record.recipe) {
    if (record.recipe.servings) lines.push(`- **Servings:** ${record.recipe.servings}`);
    if (record.recipe.prep_time) lines.push(`- **Prep time:** ${record.recipe.prep_time}`);
    if (record.recipe.cook_time) lines.push(`- **Cook time:** ${record.recipe.cook_time}`);
    if (record.recipe.total_time) lines.push(`- **Total time:** ${record.recipe.total_time}`);
    if (record.recipe.description) lines.push("", record.recipe.description);

    if (record.recipe.ingredients.length > 0) {
      lines.push("", "## Ingredients", "");
      let group = "";
      for (const ing of record.recipe.ingredients) {
        if (ing.group && ing.group !== group) {
          group = ing.group;
          lines.push(`### ${group}`, "");
        }
        const qty = [ing.quantity, ing.unit, ing.item].filter(Boolean).join(" ");
        lines.push(`- [ ] ${ing.notes ? `${qty} (${ing.notes})` : qty}`);
      }
    }

    if (record.recipe.equipment.length > 0) {
      lines.push("", "## Equipment", "");
      for (const eq of record.recipe.equipment) lines.push(`- ${eq}`);
    }

    if (record.recipe.steps.length > 0) {
      lines.push("", "## Instructions", "");
      for (const step of record.recipe.steps) {
        const prefix = step.title ? `**${step.title}:** ` : "";
        const meta = [step.duration && `*${step.duration}*`, step.timestamp && `\`[${step.timestamp}]\``]
          .filter(Boolean)
          .join(" · ");
        lines.push(`${step.step_number}. ${prefix}${step.instruction}${meta ? ` (${meta})` : ""}`);
      }
    }

    if (record.recipe.tips.length > 0) {
      lines.push("", "## Tips", "");
      for (const tip of record.recipe.tips) lines.push(`- ${tip}`);
    }

    if (record.recipe.missing_or_assumed_details.length > 0) {
      lines.push("", "## Details Not Explicitly Stated", "");
      for (const n of record.recipe.missing_or_assumed_details) lines.push(`- ${n}`);
    }
  }

  if (record.transcript_raw) {
    lines.push("", "## Verbatim Transcript", "", record.transcript_raw);
  }
  return lines.join("\n").trim() + "\n";
}
