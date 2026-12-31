import { DEFAULT_GEMINI_MODEL, DEFAULT_OPENAI_MODEL, DEFAULT_TRANSCRIPT_PROMPT } from "./config";
import {
  idbDeleteRecipe,
  idbLoadAll,
  idbPutChecks,
  idbPutMeta,
  idbPutRecipe,
  idbReplaceRecipes,
} from "./db";
import { buildSampleRecipe } from "./sampleRecipe";
import type { AccentPreset, MobileSettings, RecipeRecord, ThemeMode } from "./types";

const SETTINGS_KEY = "trs_settings_v1";
const RECIPES_KEY = "trs_recipes_v1";
const CHECKS_PREFIX = "trs_checks_";
const SEEDED_KEY = "trs_seeded_v1";
const BACKUP_FORMAT_VERSION = 1;

export interface CookbookBackupPayload {
  app: "tiktok-recipe-studio";
  version: number;
  exported_at: string;
  recipes: RecipeRecord[];
  checks: Record<string, Record<string, boolean>>;
}

export const DEFAULT_SETTINGS: MobileSettings = {
  theme_mode: "system",
  accent_preset: "terracotta",
  provider_mode: "open_default",
  gemini_model: DEFAULT_GEMINI_MODEL,
  openai_model: DEFAULT_OPENAI_MODEL,
  companion_backend_url: "",
  transcript_prompt: DEFAULT_TRANSCRIPT_PROMPT,
  storage_policy: "auto_delete",
  auto_queue_shared_urls: true,
};

let useIdb = false;
let recipesCache: RecipeRecord[] = [];
let checksCache: Record<string, Record<string, boolean>> = {};
let storageErrorHandler: ((message: string) => void) | null = null;

export function setStorageErrorHandler(handler: ((message: string) => void) | null): void {
  storageErrorHandler = handler;
}

function reportStorageError(message: string): void {
  if (storageErrorHandler) {
    storageErrorHandler(message);
  }
}

function sortRecipes(list: RecipeRecord[]): RecipeRecord[] {
  return [...list].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
}

function readLegacyRecipes(): RecipeRecord[] {
  try {
    const raw = localStorage.getItem(RECIPES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? sortRecipes(parsed) : [];
  } catch {
    return [];
  }
}

function readLegacyChecks(): Record<string, Record<string, boolean>> {
  const out: Record<string, Record<string, boolean>> = {};
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CHECKS_PREFIX)) {
        const id = key.slice(CHECKS_PREFIX.length);
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            out[id] = parsed as Record<string, boolean>;
          }
        }
      }
    }
  } catch {
    // ignore legacy read issues
  }
  return out;
}

function writeLegacyRecipes(sorted: RecipeRecord[]): void {
  try {
    localStorage.setItem(RECIPES_KEY, JSON.stringify(sorted));
  } catch (err) {
    reportStorageError(
      err instanceof Error && err.name === "QuotaExceededError"
        ? "Device storage is full — export a backup in Settings and remove old recipes."
        : "Could not save recipes to local storage."
    );
  }
}

/**
 * Hydrates recipes & checklists from IndexedDB (migrating legacy localStorage data once)
 * and seeds a friendly sample recipe on first launch.
 */
export async function initRecipeStorage(): Promise<RecipeRecord[]> {
  const legacyRecipes = readLegacyRecipes();
  const legacyChecks = readLegacyChecks();
  const legacySeeded = (() => {
    try {
      return localStorage.getItem(SEEDED_KEY) === "1";
    } catch {
      return false;
    }
  })();

  const idbData = await idbLoadAll();
  if (idbData) {
    useIdb = true;
    recipesCache = idbData.recipes;
    checksCache = idbData.checks;

    // One-time migration from localStorage -> IndexedDB
    if (recipesCache.length === 0 && legacyRecipes.length > 0 && !idbData.meta["migrated_v1"]) {
      recipesCache = legacyRecipes;
      checksCache = { ...legacyChecks, ...checksCache };
      try {
        await idbReplaceRecipes(recipesCache);
        for (const [id, map] of Object.entries(legacyChecks)) {
          await idbPutChecks(id, map);
        }
        await idbPutMeta("migrated_v1", true);
        // Only remove legacy copies after IndexedDB commit succeeds
        try {
          localStorage.removeItem(RECIPES_KEY);
          for (const id of Object.keys(legacyChecks)) {
            localStorage.removeItem(`${CHECKS_PREFIX}${id}`);
          }
        } catch {
          // ignore cleanup failures
        }
      } catch {
        reportStorageError("Could not finish migrating recipes to IndexedDB; keeping local copy safe.");
      }
    }

    const alreadySeeded = Boolean(idbData.meta["seeded_sample_v1"]) || legacySeeded;
    if (recipesCache.length === 0 && !alreadySeeded) {
      const sample = buildSampleRecipe();
      recipesCache = [sample];
      try {
        await idbPutRecipe(sample);
        await idbPutMeta("seeded_sample_v1", true);
        localStorage.setItem(SEEDED_KEY, "1");
      } catch {
        // Non-fatal: keep sample in memory for this session
      }
    } else if (!alreadySeeded) {
      void idbPutMeta("seeded_sample_v1", true).catch(() => {});
      try {
        localStorage.setItem(SEEDED_KEY, "1");
      } catch {
        // ignore
      }
    }

    return [...recipesCache];
  }

  // Graceful fallback when IndexedDB is unavailable
  useIdb = false;
  recipesCache = legacyRecipes;
  checksCache = legacyChecks;
  if (recipesCache.length === 0 && !legacySeeded) {
    const sample = buildSampleRecipe();
    recipesCache = [sample];
    writeLegacyRecipes(recipesCache);
    try {
      localStorage.setItem(SEEDED_KEY, "1");
    } catch {
      // ignore
    }
  }
  return [...recipesCache];
}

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
    reportStorageError("Could not save settings on this device.");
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
  if (recipesCache.length > 0) return [...recipesCache];
  if (!useIdb) {
    recipesCache = readLegacyRecipes();
  }
  return [...recipesCache];
}

export function saveRecipes(records: RecipeRecord[]): void {
  const sorted = sortRecipes(records);
  recipesCache = sorted;
  if (useIdb) {
    void idbReplaceRecipes(sorted).catch(() => {
      reportStorageError("Could not save recipes to device database. Try exporting a backup in Settings.");
    });
  } else {
    writeLegacyRecipes(sorted);
  }
}

export function upsertRecipe(record: RecipeRecord): RecipeRecord[] {
  const next = sortRecipes([record, ...recipesCache.filter((r) => r.id !== record.id)]);
  recipesCache = next;
  if (useIdb) {
    void idbPutRecipe(record).catch(() => {
      reportStorageError("Could not save recipe changes to device database.");
    });
  } else {
    writeLegacyRecipes(next);
  }
  return [...next];
}

export function deleteRecipeById(id: string): RecipeRecord[] {
  const next = recipesCache.filter((r) => r.id !== id);
  recipesCache = next;
  delete checksCache[id];
  if (useIdb) {
    void idbDeleteRecipe(id).catch(() => {
      reportStorageError("Could not remove recipe from device database.");
    });
  } else {
    writeLegacyRecipes(next);
    try {
      localStorage.removeItem(`${CHECKS_PREFIX}${id}`);
    } catch {
      // ignore
    }
  }
  return [...next];
}

export function loadIngredientChecks(recipeId: string): Record<string, boolean> {
  if (checksCache[recipeId]) return { ...checksCache[recipeId] };
  if (!useIdb) {
    try {
      const raw = localStorage.getItem(`${CHECKS_PREFIX}${recipeId}`);
      const parsed = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
      checksCache[recipeId] = parsed;
      return { ...parsed };
    } catch {
      return {};
    }
  }
  return {};
}

export function saveIngredientChecks(recipeId: string, checks: Record<string, boolean>): void {
  checksCache[recipeId] = { ...checks };
  if (useIdb) {
    void idbPutChecks(recipeId, checksCache[recipeId]).catch(() => {
      reportStorageError("Could not save ingredient checkmarks.");
    });
  } else {
    try {
      localStorage.setItem(`${CHECKS_PREFIX}${recipeId}`, JSON.stringify(checksCache[recipeId]));
    } catch {
      reportStorageError("Could not save ingredient checkmarks.");
    }
  }
}

export function exportLibraryBackup(): string {
  const payload: CookbookBackupPayload = {
    app: "tiktok-recipe-studio",
    version: BACKUP_FORMAT_VERSION,
    exported_at: new Date().toISOString(),
    recipes: loadRecipes(),
    checks: { ...checksCache },
  };
  return JSON.stringify(payload, null, 2);
}

export function importLibraryBackup(rawJson: string): {
  added: number;
  updated: number;
  total: number;
  recipes: RecipeRecord[];
} {
  const parsed = JSON.parse(rawJson) as Partial<CookbookBackupPayload> | RecipeRecord[];
  const incomingRecipes = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.recipes)
      ? parsed.recipes
      : null;

  if (!incomingRecipes) {
    throw new Error("Invalid backup file — expected a TikTok Recipe Studio JSON backup.");
  }

  const incomingChecks =
    !Array.isArray(parsed) && parsed?.checks && typeof parsed.checks === "object"
      ? parsed.checks
      : {};

  const existingById = new Map(recipesCache.map((r) => [r.id, r]));
  let added = 0;
  let updated = 0;

  for (const item of incomingRecipes) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim()) {
      continue;
    }
    const prev = existingById.get(item.id);
    if (!prev) {
      existingById.set(item.id, item);
      added += 1;
    } else if ((item.updated_at || "") > (prev.updated_at || "")) {
      existingById.set(item.id, item);
      updated += 1;
    }
  }

  const merged = sortRecipes(Array.from(existingById.values()));
  saveRecipes(merged);

  for (const [id, map] of Object.entries(incomingChecks)) {
    if (existingById.has(id) && map && typeof map === "object") {
      saveIngredientChecks(id, { ...(checksCache[id] || {}), ...(map as Record<string, boolean>) });
    }
  }

  return { added, updated, total: merged.length, recipes: [...merged] };
}

export function renderRecipeMarkdown(record: RecipeRecord): string {
  const title = record.recipe?.title || record.title || `TikTok Recipe ${record.id}`;
  const lines = [`# ${title}`, ""];
  if (record.uploader) lines.push(`- **Creator:** @${record.uploader}`);
  lines.push(`- **Source:** ${record.source_url}`);
  if (record.duration_string) lines.push(`- **Duration:** ${record.duration_string}`);

  if (record.recipe) {
    const r = record.recipe;
    if (r.description) lines.push("", r.description);
    const meta = [
      r.servings ? `Servings: ${r.servings}` : "",
      r.prep_time ? `Prep: ${r.prep_time}` : "",
      r.cook_time ? `Cook: ${r.cook_time}` : "",
      r.total_time ? `Total: ${r.total_time}` : "",
    ].filter(Boolean);
    if (meta.length) lines.push("", meta.join(" | "));
    if (r.tags.length) lines.push("", `**Tags:** ${r.tags.join(", ")}`);

    if (r.ingredients.length) {
      lines.push("", "## Ingredients", "");
      let lastGroup = "";
      for (const ing of r.ingredients) {
        const g = (ing.group || "").trim();
        if (g && g !== lastGroup) {
          lines.push(`### ${g}`);
          lastGroup = g;
        }
        const qty = [ing.quantity, ing.unit].filter(Boolean).join(" ");
        lines.push(`- [ ] ${qty ? `${qty} ` : ""}${ing.item}${ing.notes ? ` (${ing.notes})` : ""}`);
      }
    }
    if (r.equipment.length) {
      lines.push("", "## Equipment", "", ...r.equipment.map((e) => `- ${e}`));
    }
    if (r.steps.length) {
      lines.push("", "## Instructions", "");
      for (const s of r.steps) {
        const head = [s.title, s.duration, s.timestamp ? `[${s.timestamp}]` : ""].filter(Boolean).join(" · ");
        lines.push(`${s.step_number}. ${head ? `**${head}:** ` : ""}${s.instruction}`);
      }
    }
    if (r.tips.length) {
      lines.push("", "## Tips", "", ...r.tips.map((t) => `- ${t}`));
    }
  }

  if (record.transcript_raw) {
    lines.push("", "## Verbatim Transcript", "", record.transcript_raw);
  }
  if (record.notes) {
    lines.push("", "## Personal Notes", "", record.notes);
  }
  return lines.join("\n");
}
