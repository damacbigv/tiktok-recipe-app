import { App as CapApp } from "@capacitor/app";
import { Clipboard } from "@capacitor/clipboard";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Share } from "@capacitor/share";

interface NativePdfPrintPlugin {
  printHtml(options: { html: string; jobName: string; layout: "multipage" | "continuous" }): Promise<void>;
}
const NativePdfPrint = registerPlugin<NativePdfPrintPlugin>("PdfPrint");

interface PdfExportOptions {
  layout: "multipage" | "continuous";
  includeTranscript: boolean;
  includeThumbnail: boolean;
  includeNotes: boolean;
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isShareCancelError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || "")).toLowerCase();
  return msg.includes("cancel") || msg.includes("abort") || msg.includes("dismiss");
}

function cleanDisplayValue(value?: string | null): string {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (
    lower === "not specified" ||
    lower === "unspecified" ||
    lower === "not mentioned" ||
    lower === "not provided" ||
    lower === "not stated" ||
    lower === "n/a" ||
    lower === "na" ||
    lower === "none" ||
    lower === "unknown" ||
    lower === "tbd" ||
    lower === "null" ||
    lower === "-" ||
    lower === "—"
  ) {
    return "";
  }
  return trimmed;
}

function buildPrintableRecipeHtml(rec: RecipeRecord, opts: PdfExportOptions): string {
  const title = rec.recipe?.title || rec.title || "TikTok Recipe";
  const meta = [
    rec.uploader ? `@${rec.uploader}` : "",
    rec.duration_string ? `Duration: ${rec.duration_string}` : "",
    rec.model_used ? `Model: ${rec.model_used}` : "",
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join(" · ");

  const stats = [
    cleanDisplayValue(rec.recipe?.servings) ? ["Servings", cleanDisplayValue(rec.recipe?.servings)] : null,
    cleanDisplayValue(rec.recipe?.prep_time) ? ["Prep Time", cleanDisplayValue(rec.recipe?.prep_time)] : null,
    cleanDisplayValue(rec.recipe?.cook_time) ? ["Cook Time", cleanDisplayValue(rec.recipe?.cook_time)] : null,
    cleanDisplayValue(rec.recipe?.total_time) ? ["Total Time", cleanDisplayValue(rec.recipe?.total_time)] : null,
  ].filter(Boolean) as Array<[string, string]>;

  const statsHtml = stats.length
    ? `<div class="stats">${stats
        .map(([k, v]) => `<div class="stat"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`)
        .join("")}</div>`
    : "";

  const thumbHtml =
    opts.includeThumbnail && rec.thumbnail_url && rec.thumbnail_url.startsWith("data:image/")
      ? `<img class="thumb" src="${rec.thumbnail_url}" alt="">`
      : "";

  const ingredientsHtml = rec.recipe?.ingredients?.length
    ? `<h2>Ingredients</h2><ul class="ing">${rec.recipe.ingredients
        .map((ing) => {
          const qty = [ing.quantity, ing.unit].filter(Boolean).join(" ");
          const notes = ing.notes ? ` <span class="muted">(${escapeHtml(ing.notes)})</span>` : "";
          return `<li><span class="box"></span><span>${qty ? `<strong>${escapeHtml(qty)}</strong> ` : ""}${escapeHtml(ing.item)}${notes}</span></li>`;
        })
        .join("")}</ul>`
    : "";

  const equipHtml = rec.recipe?.equipment?.length
    ? `<h2>Equipment</h2><p>${rec.recipe.equipment.map(escapeHtml).join(" · ")}</p>`
    : "";

  const stepsHtml = rec.recipe?.steps?.length
    ? `<h2>Step-by-Step Instructions</h2><ol class="steps">${rec.recipe.steps
        .map((s) => {
          const head = [
            s.title ? escapeHtml(s.title) : "",
            s.duration ? `<span class="muted">(${escapeHtml(s.duration)})</span>` : "",
            s.timestamp ? `<span class="ts">[${escapeHtml(s.timestamp)}]</span>` : "",
          ]
            .filter(Boolean)
            .join(" ");
          return `<li class="step"><span class="num">${s.step_number}</span><div>${head ? `<div class="shead">${head}</div>` : ""}<p>${escapeHtml(s.instruction)}</p></div></li>`;
        })
        .join("")}</ol>`
    : "";

  const tipsHtml = rec.recipe?.tips?.length
    ? `<h2>Tips</h2><ul>${rec.recipe.tips.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>`
    : "";

  const notesHtml =
    opts.includeNotes && rec.notes && rec.notes.trim()
      ? `<h2>Personal Notes</h2><div class="notes">${escapeHtml(rec.notes).replace(/\n/g, "<br>")}</div>`
      : "";

  const transcriptBreak = opts.layout === "multipage" ? `<div class="page-break"></div>` : "";
  const transcriptHtml =
    opts.includeTranscript && rec.transcript_raw
      ? `${transcriptBreak}<h2>Verbatim Transcript</h2>${
          rec.transcript_segments.length
            ? `<div class="tr">${rec.transcript_segments
                .map(
                  (seg) =>
                    `<div class="tr-row"><span class="ts">${escapeHtml(seg.timestamp)}</span><span>${seg.speaker ? `<strong>${escapeHtml(seg.speaker)}:</strong> ` : ""}${escapeHtml(seg.text)}</span></div>`
                )
                .join("")}</div>`
            : `<p style="white-space:pre-wrap">${escapeHtml(rec.transcript_raw)}</p>`
        }`
      : "";

  const pageCss =
    opts.layout === "continuous"
      ? `@page { margin: 0; } body { padding: 36px 40px 44px; }`
      : `@page { size: letter; margin: 0.55in 0.55in 0.65in; @bottom-left { content: "TikTok Recipe Studio"; font-size: 8pt; color: #5c534a; } @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 8pt; color: #5c534a; } } body { margin: 0; }`;

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${pageCss}
    body { font-family: -apple-system, Roboto, sans-serif; color: #1f1a16; line-height: 1.45; font-size: 11pt; background: #ffffff; }
    .hero { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-top: 5px solid #c2410c; padding-top: 12px; }
    .thumb { width: 92px; height: 122px; object-fit: cover; border-radius: 8px; border: 1px solid #ddd4c6; flex-shrink: 0; }
    h1 { font-family: Georgia, serif; font-size: 22pt; margin: 0 0 4px; line-height: 1.15; }
    h2 { font-family: Georgia, serif; font-size: 14pt; margin: 16px 0 6px; padding-bottom: 3px; border-bottom: 1px solid #ddd4c6; break-after: avoid; }
    .meta { color: #5c534a; font-size: 9pt; margin: 0 0 6px; }
    .src { color: #c2410c; font-size: 8.5pt; word-break: break-all; margin: 0; }
    .stats { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
    .stat { background: #f6f2eb; border: 1px solid #ddd4c6; border-radius: 6px; padding: 6px 10px; font-size: 9pt; display: flex; flex-direction: column; }
    .stat span { font-size: 7pt; text-transform: uppercase; color: #5c534a; font-weight: 700; }
    .ing { list-style: none; padding: 0; margin: 0; }
    .ing li { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; border-bottom: 1px solid #eee8de; break-inside: avoid; }
    .box { width: 11px; height: 11px; border: 1.5px solid #c2410c; display: inline-block; margin-top: 3px; flex-shrink: 0; }
    .steps { list-style: none; padding: 0; margin: 0; }
    .step { display: flex; gap: 10px; background: #f6f2eb; border: 1px solid #ddd4c6; border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; break-inside: avoid; }
    .num { background: #c2410c; color: #fff; font-weight: 700; width: 22px; height: 22px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 9.5pt; }
    .shead { font-weight: 700; margin-bottom: 2px; }
    .step p { margin: 0; }
    .notes { background: #f0fdf4; border: 1px solid #86efac; border-radius: 6px; padding: 8px 10px; font-size: 10pt; break-inside: avoid; }
    .ts { font-family: monospace; color: #c2410c; font-weight: 700; font-size: 9pt; }
    .muted { color: #5c534a; }
    .page-break { page-break-before: always; break-before: page; }
    .tr-row { display: flex; gap: 10px; padding: 4px 6px; border-bottom: 1px solid #eee8de; font-size: 9.5pt; break-inside: avoid; }
    .tr-row .ts { min-width: 48px; }
    .tr-row:nth-child(even) { background: #f6f2eb; }
  </style></head><body>
    <div class="hero"><div><h1>${escapeHtml(title)}</h1>${meta ? `<p class="meta">${meta}</p>` : ""}${rec.recipe?.description ? `<p>${escapeHtml(rec.recipe.description)}</p>` : ""}<p class="src">${escapeHtml(rec.source_url)}</p></div>${thumbHtml}</div>
    ${statsHtml}${ingredientsHtml}${equipHtml}${stepsHtml}${tipsHtml}${notesHtml}${transcriptHtml}
  </body></html>`;
}
import {
  APP_VERSION,
  BUILD_VARIANT,
  DEFAULT_TRANSCRIPT_PROMPT,
  GEMINI_MODELS,
  OPENAI_MODELS,
  URL_SCHEME,
} from "./config";
import {
  checkGeminiNanoStatus,
  downloadGeminiNanoModel,
  isGeminiNanoPlatformSupported,
  type GeminiNanoStatus,
} from "./llm/GeminiNanoProvider";
import {
  cancelLocalGemmaDownload,
  deleteLocalGemma,
  downloadLocalGemma,
  formatBytesFriendly,
  getLocalGemmaStatus,
  isLocalGemmaPlatformSupported,
  type LocalGemmaStatus,
} from "./llm/LocalGemmaProvider";
import { resolveLLMProvider } from "./llm/providerFactory";
import {
  clearAllCachedMedia,
  getCachedMediaStats,
  registerTempMedia,
  withStoragePolicyCleanup,
} from "./mediaCache";
import {
  clearGeminiApiKey,
  clearOpenAIApiKey,
  consumePendingNativeSharedUrl,
  getGeminiApiKey,
  getOpenAIApiKey,
  getSecureStorageBackendLabel,
  maskApiKey,
  setGeminiApiKey,
  setOpenAIApiKey,
} from "./secureStorage";
import {
  applyTheme,
  deleteRecipeById,
  exportLibraryBackup,
  importLibraryBackup,
  initRecipeStorage,
  loadIngredientChecks,
  loadRecipes,
  loadSettings,
  renderRecipeMarkdown,
  saveIngredientChecks,
  saveSettings,
  setStorageErrorHandler,
  upsertRecipe,
} from "./storage";
import {
  extractTikTokUrlFromText,
  normalizeTikTokUrl,
  parseTranscriptSegments,
} from "./tiktokUrl";
import type {
  AccentPreset,
  Ingredient,
  MobileSettings,
  RecipeRecord,
  RecipeStep,
  StoragePolicy,
  ThemeMode,
} from "./types";
import { el } from "./ui";

interface AppState {
  settings: MobileSettings;
  recipes: RecipeRecord[];
  activeId: string | null;
  pendingShareUrl: string | null;
  importQueue: string[];
  clipboardHintUrl: string | null;
  mobileView: "recipes" | "import" | "recipe";
  recipeSubTab: "recipe" | "transcript";
  settingsTab: "general" | "advanced";
  settingsTestResult: string;
  settingsBackupMsg: string;
  activeTagFilter: string;
  hasKey: boolean;
  keySource: "vault" | "devKey" | "none";
  keyPreview: string;
  hasOpenAIKey: boolean;
  openaiKeyPreview: string;
  keyValidated: boolean;
  localGemmaStatus: LocalGemmaStatus | null;
  localGemmaConfirmDelete: boolean;
  localGemmaNote: string;
  geminiNanoStatus: GeminiNanoStatus | null;
  geminiNanoBusy: boolean;
  geminiNanoDownloadText: string;
  statusMessage: string;
  statusProgress: number;
  statusBusy: boolean;
  statusStartedAt: number | null;
  statusElapsedSec: number;
  lastError: string;
  searchQuery: string;
}

const state: AppState = {
  settings: loadSettings(),
  recipes: loadRecipes(),
  activeId: null,
  pendingShareUrl: null,
  importQueue: [],
  clipboardHintUrl: null,
  mobileView: "recipes",
  recipeSubTab: "recipe",
  settingsTab: "general",
  settingsTestResult: "",
  settingsBackupMsg: "",
  activeTagFilter: "",
  hasKey: false,
  keySource: "none",
  keyPreview: "",
  hasOpenAIKey: false,
  openaiKeyPreview: "",
  keyValidated: false,
  localGemmaStatus: null,
  localGemmaConfirmDelete: false,
  localGemmaNote: "",
  geminiNanoStatus: null,
  geminiNanoBusy: false,
  geminiNanoDownloadText: "",
  statusMessage: "",
  statusProgress: 0,
  statusBusy: false,
  statusStartedAt: null,
  statusElapsedSec: 0,
  lastError: "",
  searchQuery: "",
};

let elapsedTimer: number | null = null;
function startElapsedTimer(): void {
  stopElapsedTimer();
  state.statusStartedAt = Date.now();
  state.statusElapsedSec = 0;
  elapsedTimer = window.setInterval(() => {
    if (!state.statusBusy || !state.statusStartedAt) {
      stopElapsedTimer();
      return;
    }
    state.statusElapsedSec = Math.floor((Date.now() - state.statusStartedAt) / 1000);
    const badge = document.getElementById("trs-elapsed");
    if (badge) badge.textContent = formatElapsed(state.statusElapsedSec);
  }, 1000);
}
function stopElapsedTimer(): void {
  if (elapsedTimer !== null) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}
function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

state.activeId = state.recipes[0]?.id ?? null;

const root = document.getElementById("app")!;
let settingsDialog: HTMLDialogElement | null = null;
let pdfDialog: HTMLDialogElement | null = null;
let editDialog: HTMLDialogElement | null = null;
let urlInputRef: HTMLInputElement | null = null;
let manualTranscriptRef: HTMLTextAreaElement | null = null;

// Persistent accessible toast container (`popover="manual"` per notification) + live region fallback
let toastRegion: HTMLElement | null = null;
let liveRegion: HTMLElement | null = null;
let activeToastTimer: number | null = null;
let lastDeletedSnapshot: { record: RecipeRecord; checks: Record<string, boolean> } | null = null;

function ensureToastRegion(): HTMLElement {
  if (!toastRegion) {
    toastRegion = document.createElement("div");
    toastRegion.className = "toast-region";
    toastRegion.setAttribute("role", "region");
    toastRegion.setAttribute("aria-label", "Notifications");
    document.body.append(toastRegion);
  }
  if (!liveRegion) {
    liveRegion = document.createElement("div");
    liveRegion.className = "sr-only";
    liveRegion.setAttribute("aria-live", "polite");
    document.body.append(liveRegion);
  }
  return toastRegion;
}

function showToast(
  message: string,
  options?: {
    isError?: boolean;
    actionLabel?: string;
    onAction?: () => void;
    durationMs?: number;
  }
): void {
  // Never surface background toasts while a modal dialog is open
  if (settingsDialog?.open || pdfDialog?.open || editDialog?.open) {
    state.statusMessage = message;
    if (options?.isError) state.lastError = message;
    return;
  }

  const region = ensureToastRegion();
  if (activeToastTimer !== null) {
    window.clearTimeout(activeToastTimer);
    activeToastTimer = null;
  }
  region.replaceChildren();

  const priorFocus = document.activeElement as HTMLElement | null;
  const toast = el("div", {
    class: `toast${options?.isError ? " is-error" : ""}`,
  });
  // Use setAttribute so Popover polyfills remain compatible
  toast.setAttribute("popover", "manual");

  const closeToast = () => {
    if (activeToastTimer !== null) {
      window.clearTimeout(activeToastTimer);
      activeToastTimer = null;
    }
    const hadFocus = toast.contains(document.activeElement);
    try {
      if (typeof (toast as HTMLElement & { hidePopover?: () => void }).hidePopover === "function") {
        (toast as HTMLElement & { hidePopover: () => void }).hidePopover();
      }
    } catch {
      // ignore if already hidden
    }
    toast.classList.remove("is-open");
    toast.remove();
    if (hadFocus && priorFocus && document.contains(priorFocus)) {
      priorFocus.focus();
    }
  };

  const textSpan = el("span", { class: "toast-text", text: message });
  const actionsWrap = el("div", { class: "toast-actions" });

  if (options?.actionLabel && options?.onAction) {
    const actionBtn = el("button", {
      type: "button",
      class: "btn btn-sm toast-action-btn",
      text: options.actionLabel,
    });
    actionBtn.addEventListener("click", () => {
      options.onAction?.();
      closeToast();
    });
    actionsWrap.append(actionBtn);
  }

  const closeBtn = el("button", {
    type: "button",
    class: "toast-close-btn",
    "aria-label": "Dismiss notification",
    text: "×",
  });
  closeBtn.addEventListener("click", closeToast);
  actionsWrap.append(closeBtn);

  toast.append(textSpan, actionsWrap);
  region.append(toast);

  // Show via top-layer Popover API when supported, with class fallback
  try {
    if (typeof (toast as HTMLElement & { showPopover?: () => void }).showPopover === "function") {
      (toast as HTMLElement & { showPopover: () => void }).showPopover();
    }
  } catch {
    // ignore
  }
  toast.classList.add("is-open");

  const announcement = options?.actionLabel ? `${message} Actions available.` : message;
  const docAny = document as Document & { ariaNotify?: (msg: string) => void };
  if (typeof docAny.ariaNotify === "function") {
    try {
      docAny.ariaNotify(announcement);
    } catch {
      if (liveRegion) liveRegion.textContent = announcement;
    }
  } else if (liveRegion) {
    liveRegion.textContent = "";
    window.setTimeout(() => {
      if (liveRegion) liveRegion.textContent = announcement;
    }, 30);
  }

  const ms = options?.durationMs ?? (options?.actionLabel ? 8000 : 4500);
  const startTimer = () => {
    if (activeToastTimer !== null) window.clearTimeout(activeToastTimer);
    activeToastTimer = window.setTimeout(() => {
      // Pause dismissal if focus is currently inside the toast
      if (toast.contains(document.activeElement)) {
        startTimer();
        return;
      }
      closeToast();
    }, ms);
  };
  toast.addEventListener("focusin", () => {
    if (activeToastTimer !== null) {
      window.clearTimeout(activeToastTimer);
      activeToastTimer = null;
    }
  });
  toast.addEventListener("focusout", () => startTimer());
  startTimer();
}

function hasAutoTranscribeReady(): boolean {
  const isLocalGemma = state.settings.provider_mode === "local_gemma";
  const localGemmaReady = state.localGemmaStatus?.state === "ready";
  return (
    (state.settings.provider_mode === "gemini_byok" && state.hasKey) ||
    (isLocalGemma && localGemmaReady) ||
    Boolean(state.settings.companion_backend_url.trim())
  );
}

function collectAllTags(recipes: RecipeRecord[]): string[] {
  const seen = new Map<string, string>();
  for (const r of recipes) {
    for (const raw of r.recipe?.tags || []) {
      const t = raw.trim();
      if (!t) continue;
      const key = t.toLowerCase();
      if (!seen.has(key)) seen.set(key, t);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

function filterRecipes(recipes: RecipeRecord[], query: string, tagFilter: string): RecipeRecord[] {
  const q = query.trim().toLowerCase();
  const tagKey = tagFilter.trim().toLowerCase();
  return recipes.filter((r) => {
    if (tagKey) {
      const hasTag = (r.recipe?.tags || []).some((t) => t.trim().toLowerCase() === tagKey);
      if (!hasTag) return false;
    }
    if (!q) return true;
    const ingredientsText = (r.recipe?.ingredients || [])
      .map((i) => `${i.item} ${i.group} ${i.notes}`)
      .join(" ");
    const tagsText = (r.recipe?.tags || []).join(" ");
    return [r.title, r.recipe?.title, r.recipe?.description, r.uploader, r.source_url, tagsText, ingredientsText]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
}

function deleteRecipeWithUndo(rec: RecipeRecord): void {
  const checksSnapshot = loadIngredientChecks(rec.id);
  lastDeletedSnapshot = { record: rec, checks: checksSnapshot };
  state.recipes = deleteRecipeById(rec.id);
  if (state.activeId === rec.id) {
    state.activeId = state.recipes[0]?.id ?? null;
  }
  state.mobileView = "recipes";
  render();

  const label = rec.recipe?.title || rec.title || "Recipe";
  showToast(`Deleted "${label}"`, {
    actionLabel: "Undo",
    durationMs: 8500,
    onAction: () => {
      if (!lastDeletedSnapshot) return;
      const snap = lastDeletedSnapshot;
      lastDeletedSnapshot = null;
      state.recipes = upsertRecipe(snap.record);
      saveIngredientChecks(snap.record.id, snap.checks);
      state.activeId = snap.record.id;
      state.mobileView = "recipe";
      state.recipeSubTab = "recipe";
      render();
      showToast(`Restored "${label}"`);
    },
  });
}

async function refreshKeyState(): Promise<void> {
  const { key, source } = await getGeminiApiKey();
  state.hasKey = Boolean(key);
  state.keySource = source;
  state.keyPreview = maskApiKey(key);
  const oai = await getOpenAIApiKey();
  state.hasOpenAIKey = Boolean(oai.key);
  state.openaiKeyPreview = maskApiKey(oai.key);
  if (!key) state.keyValidated = false;
}

async function refreshGeminiNanoStatus(): Promise<GeminiNanoStatus> {
  const status = await checkGeminiNanoStatus();
  state.geminiNanoStatus = status;
  return status;
}

async function refreshLocalGemmaStatus(): Promise<LocalGemmaStatus> {
  const status = await getLocalGemmaStatus();
  state.localGemmaStatus = status;
  return status;
}

function updateGemmaProgressInPlace(bytes: number, total: number, pct: number, message: string): void {
  const pctText = `${pct}%`;
  const subText =
    total > 0
      ? `${formatBytesFriendly(bytes)} of ${formatBytesFriendly(total)} · Keep this screen open`
      : message;
  document.querySelectorAll<HTMLElement>("[data-gemma-pct]").forEach((node) => {
    node.textContent = pctText;
  });
  document.querySelectorAll<HTMLElement>("[data-gemma-bar]").forEach((node) => {
    node.style.inlineSize = `${Math.max(2, pct)}%`;
  });
  document.querySelectorAll<HTMLElement>("[data-gemma-sub]").forEach((node) => {
    node.textContent = subText;
  });
  document.querySelectorAll<HTMLElement>("[data-gemma-pill]").forEach((node) => {
    node.textContent = `Setting up AI… ${pctText}`;
  });
}

async function startOneTapGemmaDownload(): Promise<void> {
  state.localGemmaConfirmDelete = false;
  state.localGemmaNote = "";
  state.settings.provider_mode = "local_gemma";
  saveSettings(state.settings);

  const prev = state.localGemmaStatus;
  state.localGemmaStatus = {
    state: "downloading",
    modelName: prev?.modelName || "Gemma 4 E2B",
    fileSizeBytes: 0,
    expectedBytes: prev?.expectedBytes || 2_481_831_936,
    partBytes: prev?.partBytes || 0,
    bytesDownloaded: prev?.partBytes || 0,
    totalBytes: prev?.totalBytes || 2_481_831_936,
    percent: prev?.percent || 0,
    freeBytes: prev?.freeBytes || 0,
    backend: "",
    message: "Connecting…",
  };
  render();
  if (settingsDialog?.open) renderSettingsDialog();

  try {
    const finalStatus = await downloadLocalGemma((evt) => {
      if (state.localGemmaStatus) {
        state.localGemmaStatus.bytesDownloaded = evt.bytesDownloaded;
        state.localGemmaStatus.totalBytes = evt.totalBytes;
        state.localGemmaStatus.percent = evt.percent;
        state.localGemmaStatus.message = evt.message;
      }
      if (evt.state === "downloading") {
        updateGemmaProgressInPlace(evt.bytesDownloaded, evt.totalBytes, evt.percent, evt.message);
      }
    });
    state.localGemmaStatus = finalStatus;
    if (finalStatus.state === "ready") {
      state.localGemmaNote = "All set! Gemma AI can now transcribe TikTok videos and extract recipes right on your phone.";
      state.statusMessage = "On-device Gemma AI is ready — share or paste any TikTok link!";
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await refreshLocalGemmaStatus();
    if (state.localGemmaStatus) {
      state.localGemmaStatus.state = "error";
      state.localGemmaStatus.message = msg;
    }
    state.localGemmaNote = msg;
  } finally {
    render();
    if (settingsDialog?.open) renderSettingsDialog();
  }
}

async function handlePauseGemmaDownload(): Promise<void> {
  const st = await cancelLocalGemmaDownload();
  state.localGemmaStatus = st;
  state.localGemmaNote = "Paused. You can resume whenever you're ready.";
  render();
  if (settingsDialog?.open) renderSettingsDialog();
}

async function handleRemoveGemmaModel(): Promise<void> {
  if (!state.localGemmaConfirmDelete) {
    state.localGemmaConfirmDelete = true;
    renderSettingsDialog();
    return;
  }
  state.localGemmaConfirmDelete = false;
  const st = await deleteLocalGemma();
  state.localGemmaStatus = st;
  if (state.settings.provider_mode === "local_gemma") {
    state.settings.provider_mode = state.hasKey
      ? "gemini_byok"
      : state.hasOpenAIKey
        ? "openai_byok"
        : "open_default";
    saveSettings(state.settings);
  }
  state.localGemmaNote = "Removed from your phone to free up space.";
  render();
  if (settingsDialog?.open) renderSettingsDialog();
}

function buildLocalGemmaCard(context: "home" | "settings"): HTMLElement {
  const st = state.localGemmaStatus;
  const isDownloading = st?.state === "downloading";
  const isReady = st?.state === "ready";
  const isError = st?.state === "error";
  const isPaused = !isReady && !isDownloading && !isError && (st?.partBytes || 0) > 0;
  const pct = st?.percent || 0;
  const totalBytes = st?.totalBytes || st?.expectedBytes || 2_481_831_936;
  const sizeLabel = formatBytesFriendly(isReady ? st?.fileSizeBytes || totalBytes : totalBytes);

  const cardClass = `gemma-card no-print${isReady ? " is-ready" : isDownloading ? " is-downloading" : ""}`;

  if (isDownloading) {
    const pauseBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "Pause",
    });
    pauseBtn.addEventListener("click", () => {
      void handlePauseGemmaDownload();
    });

    const fill = el("div", { class: "gemma-fill", "data-gemma-bar": "" });
    fill.style.inlineSize = `${Math.max(2, pct)}%`;

    return el("section", { class: cardClass, role: "status", "aria-live": "polite" }, [
      el("div", { class: "gemma-head" }, [
        el("h3", { class: "gemma-title", text: "Setting up Gemma AI…" }),
        el("span", { class: "gemma-pct", "data-gemma-pct": "", text: `${pct}%` }),
      ]),
      el("div", { class: "gemma-track", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) }, [
        fill,
      ]),
      el("p", {
        class: "gemma-copy",
        "data-gemma-sub": "",
        text: `${formatBytesFriendly(st?.bytesDownloaded || 0)} of ${sizeLabel} · Keep this screen open`,
      }),
      el("div", { class: "gemma-actions" }, [pauseBtn]),
    ]);
  }

  if (isReady) {
    const active = state.settings.provider_mode === "local_gemma";
    const useBtn = !active
      ? el("button", {
          type: "button",
          class: "btn btn-primary btn-sm",
          text: "Use On-Device AI",
        })
      : null;
    if (useBtn) {
      useBtn.addEventListener("click", () => {
        state.settings.provider_mode = "local_gemma";
        saveSettings(state.settings);
        state.localGemmaConfirmDelete = false;
        render();
        if (settingsDialog?.open) renderSettingsDialog();
      });
    }

    const testBtnLocal = context === "settings"
      ? el("button", {
          type: "button",
          class: "btn btn-secondary btn-sm",
          text: "Test",
        })
      : null;
    if (testBtnLocal) {
      testBtnLocal.addEventListener("click", async () => {
        state.localGemmaNote = "Checking Gemma AI on your phone…";
        renderSettingsDialog();
        const { provider } = await resolveLLMProvider({ ...state.settings, provider_mode: "local_gemma" });
        const res = await provider.testConnection();
        state.localGemmaNote = res.message;
        renderSettingsDialog();
      });
    }

    const removeBtn = context === "settings"
      ? el("button", {
          type: "button",
          class: state.localGemmaConfirmDelete ? "btn btn-danger btn-sm" : "btn btn-secondary btn-sm",
          text: state.localGemmaConfirmDelete ? "Tap again to remove" : "Remove",
        })
      : null;
    if (removeBtn) {
      removeBtn.addEventListener("click", () => {
        void handleRemoveGemmaModel();
      });
    }

    return el("section", { class: cardClass }, [
      el("div", { class: "gemma-head" }, [
        el("h3", { class: "gemma-title", text: "On-Device Gemma AI" }),
        el("span", { class: "pill pill-ok", text: active ? "Ready · Offline" : "Downloaded" }),
      ]),
      el("p", {
        class: "gemma-copy",
        text: `${sizeLabel} stored on your phone. Share or paste any TikTok link to transcribe the audio & extract the recipe privately on-device.`,
      }),
      state.localGemmaNote ? el("p", { class: "gemma-meta", role: "status", text: state.localGemmaNote }) : null,
      (useBtn || testBtnLocal || removeBtn)
        ? el("div", { class: "gemma-actions" }, [useBtn, testBtnLocal, removeBtn])
        : null,
    ]);
  }

  const ctaLabel = isPaused
    ? `Resume Download (${pct}%)`
    : isError
      ? "Try Again"
      : `Download Gemma AI (${sizeLabel})`;

  const dlBtn = el("button", {
    type: "button",
    class: "btn btn-primary gemma-cta",
    text: ctaLabel,
  });
  dlBtn.addEventListener("click", () => {
    void startOneTapGemmaDownload();
  });

  const altLink = context === "home"
    ? el("button", {
        type: "button",
        class: "btn btn-secondary btn-sm",
        text: "Other options",
      })
    : null;
  if (altLink) {
    altLink.addEventListener("click", openSettingsModal);
  }

  const freeText = st?.freeBytes && st.freeBytes > 0
    ? ` · ${formatBytesFriendly(st.freeBytes)} free`
    : "";

  return el("section", { class: cardClass }, [
    el("div", { class: "gemma-head" }, [
      el("h3", { class: "gemma-title", text: "Set up On-Device AI in one tap" }),
      el("span", { class: "pill", text: "Private & Offline" }),
    ]),
    el("p", {
      class: "gemma-copy",
      text: isError
        ? st?.message || "Something interrupted setup. Tap Try Again when you're on Wi-Fi."
        : isPaused
          ? `Paused at ${pct}% (${formatBytesFriendly(st?.partBytes || 0)} saved). Tap below to pick up right where you left off.`
          : "Transcribe TikTok videos and turn them into clean recipes right on your phone — no account, no API key, no cloud AI.",
    }),
    el("div", { class: "gemma-actions" }, [dlBtn, altLink]),
    el("p", {
      class: "gemma-meta",
      text: `One-time ${sizeLabel} download · Wi-Fi recommended${freeText}`,
    }),
  ]);
}

function showBanner(msg: string, isError = false): void {
  state.statusMessage = msg;
  state.lastError = isError ? msg : "";
  showToast(msg, { isError });
  render();
}

async function processTikTokUrl(rawUrl: string, manualTranscript = ""): Promise<void> {
  state.lastError = "";
  state.statusBusy = true;
  state.statusProgress = 10;
  state.statusMessage = "Normalizing TikTok link…";
  // Clear previous recipe card when starting a fresh URL extraction (not manual transcript re-extract)
  if (!manualTranscript.trim()) {
    state.activeId = null;
    state.mobileView = "import";
    window.scrollTo({ top: 0 });
  }
  state.recipeSubTab = "recipe";
  startElapsedTimer();
  render();

  let normalized: { url: string; videoId: string | null; isShortLink: boolean };
  try {
    normalized = normalizeTikTokUrl(rawUrl);
  } catch (err) {
    stopElapsedTimer();
    state.statusBusy = false;
    state.lastError = err instanceof Error ? err.message : String(err);
    render();
    return;
  }

  const recipeId = normalized.videoId || `tt-${Date.now()}`;
  const tempId = `${recipeId}-${Date.now()}.tmp`;

  try {
    await withStoragePolicyCleanup(tempId, state.settings.storage_policy, async () => {
      // Optional Companion Backend path (full yt-dlp + streaming transcription)
      const backendUrl = state.settings.companion_backend_url.trim().replace(/\/+$/, "");
      if (backendUrl && !manualTranscript.trim()) {
        state.statusProgress = 25;
        state.statusMessage = "Sending link to Companion Backend…";
        render();

        const startRes = await fetch(`${backendUrl}/api/process`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Storage-Policy": state.settings.storage_policy,
          },
          body: JSON.stringify({ url: normalized.url, run_ai: true }),
        });
        if (!startRes.ok) {
          throw new Error(`Companion Backend returned HTTP ${startRes.status}.`);
        }
        const job = await startRes.json();
        const finished = await pollCompanionJob(backendUrl, job.job_id);
        if (finished.recipe_id) {
          const recRes = await fetch(`${backendUrl}/api/recipes/${encodeURIComponent(finished.recipe_id)}`);
          if (recRes.ok) {
            const remote = await recRes.json();
            const record: RecipeRecord = {
              id: remote.id,
              created_at: remote.created_at,
              updated_at: remote.updated_at,
              status: remote.status,
              source_url: remote.source_url,
              title: remote.recipe?.title || remote.metadata?.title || `TikTok ${remote.id}`,
              uploader: remote.metadata?.uploader || "",
              duration_string: remote.metadata?.duration_string || "",
              thumbnail_url:
                remote.metadata?.local_thumbnail_filename
                  ? `${backendUrl}/api/media/${encodeURIComponent(remote.id)}/${encodeURIComponent(remote.metadata.local_thumbnail_filename)}`
                  : "",
              transcript_prompt: remote.transcript_prompt || state.settings.transcript_prompt,
              transcript_raw: remote.transcript_raw || "",
              transcript_segments: remote.transcript_segments || [],
              recipe: remote.recipe || null,
              model_used: remote.model_used || "companion-backend",
              provider_mode: "companion_backend",
              token_usage: remote.token_usage || null,
              notes: remote.notes || "",
            };
            state.recipes = upsertRecipe(record);
            state.activeId = record.id;
            state.mobileView = "recipe";
            state.pendingShareUrl = null;
            state.statusProgress = 100;
            state.statusMessage = "Recipe imported from Companion Backend!";
            return;
          }
        }
      }

      // Register simulated temp media metadata only when user chooses to keep local copy
      if (state.settings.storage_policy === "keep_local") {
        registerTempMedia({
          id: tempId,
          url: normalized.url,
          sizeBytes: 0,
          createdAt: new Date().toISOString(),
          temporary: true,
        });
      }

      const { provider } = await resolveLLMProvider(state.settings);
      let transcript = manualTranscript.trim();
      let segments = parseTranscriptSegments(transcript);
      let trModel: string = provider.id;
      let trIn = 0;
      let trOut = 0;
      let isLocalFree = !provider.requiresApiKey;
      let resolvedId = recipeId;
      let resolvedUrl = normalized.url;
      let resolvedUploader = "";
      let resolvedDuration = "";
      let resolvedThumb = "";
      let resolvedTitleHint = `TikTok Recipe ${recipeId}`;

      if (!transcript) {
        state.statusProgress = 35;
        state.statusMessage = `Attempting transcription via ${provider.label}…`;
        render();
        const tr = (await provider.transcribe(normalized.url, {
          prompt: state.settings.transcript_prompt || DEFAULT_TRANSCRIPT_PROMPT,
          storagePolicy: state.settings.storage_policy,
          onProgress: (pct, msg) => {
            state.statusProgress = pct;
            state.statusMessage = msg;
            render();
          },
        })) as Awaited<ReturnType<typeof provider.transcribe>> & {
          metadata?: {
            videoId?: string;
            canonicalUrl?: string;
            title?: string;
            uploader?: string;
            durationSeconds?: number;
            thumbnailDataUrl?: string;
          };
        };
        transcript = tr.transcript;
        segments = tr.segments;
        trModel = tr.modelUsed;
        trIn = tr.inputTokens;
        trOut = tr.outputTokens;
        isLocalFree = tr.isLocalFree;
        if (tr.metadata?.videoId) resolvedId = tr.metadata.videoId;
        if (tr.metadata?.canonicalUrl) resolvedUrl = tr.metadata.canonicalUrl;
        if (tr.metadata?.uploader) resolvedUploader = tr.metadata.uploader;
        if (tr.metadata?.title) resolvedTitleHint = tr.metadata.title;
        if (tr.metadata?.thumbnailDataUrl) resolvedThumb = tr.metadata.thumbnailDataUrl;
        if (tr.metadata?.durationSeconds) {
          const secs = Math.max(0, Math.round(tr.metadata.durationSeconds));
          resolvedDuration = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
        }
      }

      state.statusProgress = 72;
      state.statusMessage = `Extracting ingredients & steps via ${provider.label}…`;
      render();

      const extracted = await provider.extractRecipe(transcript, {
        titleHint: resolvedTitleHint,
        captionContext: resolvedTitleHint,
        onProgress: (pct, msg) => {
          state.statusProgress = pct;
          state.statusMessage = msg;
          render();
        },
      });

      const now = new Date().toISOString();
      const totalTokens = trIn + trOut + extracted.inputTokens + extracted.outputTokens;
      const record: RecipeRecord = {
        id: resolvedId,
        created_at: now,
        updated_at: now,
        status: "complete",
        source_url: resolvedUrl,
        title: extracted.recipe.title || resolvedTitleHint,
        uploader: resolvedUploader,
        duration_string: resolvedDuration,
        thumbnail_url: resolvedThumb || state.recipes.find((r) => r.id === resolvedId)?.thumbnail_url || "",
        transcript_prompt: state.settings.transcript_prompt || DEFAULT_TRANSCRIPT_PROMPT,
        transcript_raw: transcript,
        transcript_segments: segments,
        recipe: extracted.recipe,
        model_used:
          trModel === extracted.modelUsed ? trModel : `${trModel} + ${extracted.modelUsed}`,
        provider_mode: state.settings.provider_mode,
        token_usage: {
          transcription_input_tokens: trIn,
          transcription_output_tokens: trOut,
          recipe_input_tokens: extracted.inputTokens,
          recipe_output_tokens: extracted.outputTokens,
          total_tokens: totalTokens,
          is_local_free: isLocalFree && extracted.isLocalFree,
        },
        notes: "",
      };

      state.recipes = upsertRecipe(record);
      state.activeId = record.id;
      state.mobileView = "recipe";
      state.pendingShareUrl = null;
      state.statusProgress = 100;
      state.statusMessage = "Recipe saved!";
    });
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    state.statusMessage = "";
    // Save URL stub so user can paste transcript cleanly without losing the shared link
    const now = new Date().toISOString();
    const existing = state.recipes.find((r) => r.id === recipeId);
    if (!existing) {
      const stub: RecipeRecord = {
        id: recipeId,
        created_at: now,
        updated_at: now,
        status: "downloaded",
        source_url: normalized.url,
        title: normalized.isShortLink ? "Shared TikTok (short link)" : `TikTok ${recipeId}`,
        uploader: "",
        duration_string: "",
        transcript_prompt: state.settings.transcript_prompt,
        transcript_raw: manualTranscript.trim(),
        transcript_segments: parseTranscriptSegments(manualTranscript),
        recipe: null,
        model_used: "",
        provider_mode: state.settings.provider_mode,
        notes: "",
        error_message: state.lastError,
      };
      state.recipes = upsertRecipe(stub);
      state.activeId = stub.id;
      state.mobileView = "recipe";
    }
  } finally {
    stopElapsedTimer();
    state.statusBusy = false;
    const nextQueued = state.importQueue.shift();
    if (nextQueued) {
      if (hasAutoTranscribeReady()) {
        showToast(`Starting next queued video (${state.importQueue.length} remaining)…`);
        render();
        window.setTimeout(() => {
          void processTikTokUrl(nextQueued);
        }, 120);
        return;
      }
      state.pendingShareUrl = nextQueued;
    }
    render();
  }
}

async function pollCompanionJob(backendUrl: string, jobId: string): Promise<{ recipe_id?: string }> {
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const res = await fetch(`${backendUrl}/api/jobs/${encodeURIComponent(jobId)}`);
    if (!res.ok) throw new Error("Lost connection to Companion Backend job.");
    const job = await res.json();
    state.statusProgress = Number(job.progress_percent || 50);
    state.statusMessage = String(job.message || "Processing…");
    render();
    if (job.stage === "completed") return job;
    if (job.stage === "failed") throw new Error(String(job.error || "Companion job failed."));
  }
  throw new Error("Timed out waiting for Companion Backend.");
}

async function checkClipboardForTikTokUrl(): Promise<void> {
  try {
    const text = Capacitor.isNativePlatform()
      ? (await Clipboard.read()).value
      : await navigator.clipboard.readText();
    const found = extractTikTokUrlFromText(text || "");
    if (found && found !== state.pendingShareUrl && !state.importQueue.includes(found)) {
      state.clipboardHintUrl = found;
      render();
    }
  } catch {
    // Clipboard permission denied or unsupported — stay silent
  }
}

function handleIncomingSharedUrl(raw: string): void {
  const found = extractTikTokUrlFromText(raw) || raw.trim();
  if (!found) return;
  try {
    const norm = normalizeTikTokUrl(found);
    state.clipboardHintUrl = null;
    if (state.statusBusy) {
      if (!state.importQueue.includes(norm.url)) {
        state.importQueue.push(norm.url);
      }
      showToast(`Added to queue (${state.importQueue.length} waiting)`);
      render();
      return;
    }
    state.pendingShareUrl = norm.url;
    // Clear previous recipe & errors so the Import screen is ready for the new video
    state.activeId = null;
    state.lastError = "";
    state.statusMessage = "";
    state.statusProgress = 0;
    state.mobileView = "import";
    render();
    if (urlInputRef) urlInputRef.value = norm.url;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    showToast(state.lastError, { isError: true });
    render();
  }
}

let settingsCloseBound = false;
function openSettingsModal(): void {
  if (!settingsDialog) return;
  if (!settingsCloseBound) {
    settingsDialog.addEventListener("close", () => {
      render();
    });
    settingsCloseBound = true;
  }
  state.settingsTab = "general";
  renderSettingsDialog();
  settingsDialog.showModal();
}

function buildTopBar(): HTMLElement {
  const isLocalGemma = state.settings.provider_mode === "local_gemma";
  const gemmaState = state.localGemmaStatus?.state;
  const hasFullAutoTranscribe =
    (state.settings.provider_mode === "gemini_byok" && state.hasKey) ||
    (isLocalGemma && gemmaState === "ready") ||
    Boolean(state.settings.companion_backend_url.trim());
  const isGeminiNano = state.settings.provider_mode === "gemini_nano";
  const nanoReady = state.geminiNanoStatus?.status === "available";
  const hasOpenAI = state.settings.provider_mode === "openai_byok" && state.hasOpenAIKey;

  const providerPill = hasFullAutoTranscribe
    ? el("button", {
        type: "button",
        class: "pill pill-ok",
        text: state.settings.companion_backend_url.trim()
          ? "Companion Backend"
          : isLocalGemma
            ? "On-Device AI · Ready"
            : `Gemini · ${state.settings.gemini_model}`,
      })
    : isLocalGemma
      ? el("button", {
          type: "button",
          class: "pill pill-warn",
          "data-gemma-pill": gemmaState === "downloading" ? "" : undefined,
          text:
            gemmaState === "downloading"
              ? `Setting up AI… ${state.localGemmaStatus?.percent || 0}%`
              : "Set Up On-Device AI",
        })
    : isGeminiNano
      ? el("button", {
          type: "button",
          class: nanoReady ? "pill pill-ok" : "pill pill-warn",
          text: nanoReady
            ? `Gemini Nano${state.geminiNanoStatus?.baseModelName ? ` · ${state.geminiNanoStatus.baseModelName}` : " (On-Device)"}`
            : `Gemini Nano · ${state.geminiNanoStatus?.status || "check status"}`,
        })
    : hasOpenAI
      ? el("button", {
          type: "button",
          class: "pill pill-ok",
          text: `OpenAI · ${state.settings.openai_model}`,
        })
      : el("button", {
          type: "button",
          class: "pill pill-warn",
          text: "Set Up AI",
        });
  providerPill.addEventListener("click", openSettingsModal);

  const settingsBtn = el("button", {
    type: "button",
    class: "btn btn-secondary btn-sm",
    text: "Settings",
  });
  settingsBtn.addEventListener("click", openSettingsModal);

  const actions: HTMLElement[] = [providerPill, settingsBtn];
  if (BUILD_VARIANT === "devKey") {
    actions.unshift(el("span", { class: "pill pill-warn", text: "devKey build" }));
  }

  return el("header", { class: "topbar" }, [
    el("div", { class: "brand" }, [
      el("span", { class: "brand-mark", "aria-hidden": "true", text: "T" }),
      el("div", {}, [
        el("h1", { class: "brand-title", text: "TikTok Recipe Studio" }),
        el("p", {
          class: "brand-sub",
          text: `v${APP_VERSION} · ${state.settings.storage_policy === "auto_delete" ? "Auto-delete temp media" : "Keep local copy"}`,
        }),
      ]),
    ]),
    el("div", { class: "topbar-actions" }, actions),
  ]);
}

function buildTagFilterRow(onChange: () => void): HTMLElement | null {
  const tags = collectAllTags(state.recipes);
  if (tags.length === 0) return null;

  const row = el("div", { class: "tag-filter-row", role: "group", "aria-label": "Filter recipes by tag" });
  const mkChip = (label: string, value: string) => {
    const active = state.activeTagFilter.toLowerCase() === value.toLowerCase();
    const chip = el("button", {
      type: "button",
      class: `tag-chip${active ? " active" : ""}`,
      "aria-pressed": active ? "true" : "false",
      text: label,
    });
    chip.addEventListener("click", () => {
      state.activeTagFilter = active && value ? "" : value;
      onChange();
    });
    return chip;
  };
  row.append(mkChip("All", ""));
  for (const t of tags) {
    row.append(mkChip(t, t));
  }
  return row;
}

function buildSidebar(): HTMLElement {
  const listContainer = el("div", { class: "library-list", role: "list" });

  const search = el("input", {
    type: "search",
    placeholder: "Search title, tag, or ingredient…",
    value: state.searchQuery,
    "aria-label": "Search saved recipes by title, tag, or ingredient",
  });
  search.addEventListener("input", () => {
    state.searchQuery = search.value;
    renderLibraryItems(listContainer);
  });

  const allGridBtn = el("button", {
    type: "button",
    class: "btn btn-secondary btn-sm",
    text: "Grid",
  });
  allGridBtn.addEventListener("click", () => {
    state.mobileView = "recipes";
    render();
  });

  const newImportBtn = el("button", {
    type: "button",
    class: "btn btn-primary btn-sm",
    text: "+ Import",
  });
  newImportBtn.addEventListener("click", () => {
    state.mobileView = "import";
    render();
  });

  const tagRow = buildTagFilterRow(() => render());
  renderLibraryItems(listContainer);

  return el("aside", { class: "sidebar", "aria-label": "Saved recipe library" }, [
    el("div", { class: "sidebar-head" }, [
      el("strong", { text: `Recipes (${state.recipes.length})` }),
      el("div", { class: "row-wrap" }, [allGridBtn, newImportBtn]),
    ]),
    search,
    tagRow,
    listContainer,
  ]);
}

function renderLibraryItems(container: HTMLElement): void {
  container.replaceChildren();
  const items = filterRecipes(state.recipes, state.searchQuery, state.activeTagFilter);

  if (items.length === 0) {
    container.append(
      el("p", {
        class: "muted",
        text:
          state.searchQuery.trim() || state.activeTagFilter
            ? "No recipes match your filter."
            : "No saved recipes yet. Share a TikTok link or tap + Import.",
      })
    );
    return;
  }

  for (const rec of items) {
    const thumb = rec.thumbnail_url
      ? el("img", {
          class: "library-thumb",
          src: rec.thumbnail_url,
          alt: "",
          loading: "lazy",
        })
      : el("span", {
          class: "library-thumb-placeholder",
          "aria-hidden": "true",
          text: (rec.recipe?.title || rec.title || "R").trim().charAt(0).toUpperCase(),
        });

    const metaParts = [
      cleanDisplayValue(rec.recipe?.total_time) || cleanDisplayValue(rec.duration_string),
      rec.uploader ? `@${rec.uploader}` : "",
    ].filter(Boolean);

    const btn = el(
      "button",
      {
        type: "button",
        role: "listitem",
        class: `library-item${rec.id === state.activeId && state.mobileView === "recipe" ? " active" : ""}`,
      },
      [
        thumb,
        el("div", { class: "library-item-info" }, [
          el("strong", { text: rec.recipe?.title || rec.title || `Recipe ${rec.id}` }),
          metaParts.length ? el("span", { text: metaParts.join(" · ") }) : null,
        ]),
      ]
    );
    btn.addEventListener("click", () => {
      state.activeId = rec.id;
      state.mobileView = "recipe";
      state.recipeSubTab = "recipe";
      window.scrollTo({ top: 0 });
      render();
    });
    container.append(btn);
  }
}

function renderRecipeGridCards(container: HTMLElement): void {
  container.replaceChildren();
  const items = filterRecipes(state.recipes, state.searchQuery, state.activeTagFilter);

  if (items.length === 0) {
    const hasFilter = Boolean(state.searchQuery.trim() || state.activeTagFilter);
    const cta = el("button", {
      type: "button",
      class: hasFilter ? "btn btn-secondary" : "btn btn-primary",
      text: hasFilter ? "Clear filters" : "+ Import TikTok Recipe",
    });
    cta.addEventListener("click", () => {
      if (hasFilter) {
        state.searchQuery = "";
        state.activeTagFilter = "";
      } else {
        state.mobileView = "import";
      }
      render();
    });
    container.append(
      el("div", { class: "empty-cookbook card" }, [
        el("h3", {
          class: "gemma-title",
          text: hasFilter ? "No matching recipes" : "Your cookbook is empty",
        }),
        el("p", {
          class: "muted",
          text: hasFilter
            ? "Try a different keyword, ingredient, or tag."
            : "Share any TikTok recipe video straight to this app, or paste a link to get started.",
        }),
        cta,
      ])
    );
    return;
  }

  for (const rec of items) {
    const titleText = rec.recipe?.title || rec.title || `Recipe ${rec.id}`;
    const timeBadgeText =
      cleanDisplayValue(rec.recipe?.total_time) ||
      cleanDisplayValue(rec.recipe?.cook_time) ||
      cleanDisplayValue(rec.duration_string);
    const ingCount = rec.recipe?.ingredients?.length || 0;
    const isSample = rec.id.startsWith("sample-");

    const media = rec.thumbnail_url
      ? el("div", { class: "rc-media" }, [
          el("img", { class: "rc-img", src: rec.thumbnail_url, alt: "", loading: "lazy" }),
          timeBadgeText ? el("span", { class: "rc-badge", text: timeBadgeText }) : null,
        ])
      : el("div", { class: "rc-media rc-placeholder" }, [
          el("span", {
            class: "rc-initial",
            "aria-hidden": "true",
            text: titleText.trim().charAt(0).toUpperCase(),
          }),
          timeBadgeText ? el("span", { class: "rc-badge", text: timeBadgeText }) : null,
        ]);

    const tags = (rec.recipe?.tags || []).slice(0, 2);
    const subtitle = [
      rec.uploader ? `@${rec.uploader}` : "",
      ingCount > 0 ? `${ingCount} ingredients` : rec.status === "downloaded" ? "Needs transcript" : "",
    ]
      .filter(Boolean)
      .join(" · ");

    const card = el("button", { type: "button", class: "rc-card" }, [
      media,
      el("div", { class: "rc-body" }, [
        el("strong", { class: "rc-title", text: titleText }),
        subtitle ? el("span", { class: "rc-meta", text: subtitle }) : null,
        tags.length > 0 || isSample
          ? el("div", { class: "rc-tags" }, [
              ...tags.map((t) => el("span", { class: "rc-tag", text: t })),
            ])
          : null,
      ]),
    ]);
    card.addEventListener("click", () => {
      state.activeId = rec.id;
      state.mobileView = "recipe";
      state.recipeSubTab = "recipe";
      window.scrollTo({ top: 0 });
      render();
    });
    container.append(card);
  }
}

function buildRecipesView(): HTMLElement {
  const wrap = el("section", { class: "recipes-view", "aria-label": "Saved recipes" });

  const headerBtn = el("button", {
    type: "button",
    class: "btn btn-primary btn-sm",
    text: "+ Import",
  });
  headerBtn.addEventListener("click", () => {
    state.mobileView = "import";
    render();
  });

  const gridEl = el("div", { class: "recipe-grid" });

  const search = el("input", {
    type: "search",
    placeholder: "Search recipes, tags, or ingredients…",
    value: state.searchQuery,
    "aria-label": "Search recipes by title, tag, or ingredient",
  });
  search.addEventListener("input", () => {
    state.searchQuery = search.value;
    renderRecipeGridCards(gridEl);
  });

  const tagRow = buildTagFilterRow(() => render());
  renderRecipeGridCards(gridEl);

  // Subtle queue / active import indicator on the Recipes home screen
  if (state.statusBusy || state.importQueue.length > 0) {
    const viewBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "View Progress",
    });
    viewBtn.addEventListener("click", () => {
      state.mobileView = "import";
      render();
    });
    wrap.append(
      el("div", { class: "banner banner-info no-print", role: "status" }, [
        el("span", {
          text: state.statusBusy
            ? `Importing recipe…${state.importQueue.length ? ` (${state.importQueue.length} queued)` : ""}`
            : `${state.importQueue.length} shared link(s) queued`,
        }),
        viewBtn,
      ])
    );
  }

  wrap.append(
    el("div", { class: "recipes-header" }, [
      el("div", {}, [
        el("h2", { class: "recipes-heading", text: "My Cookbook" }),
        el("p", {
          class: "muted",
          text:
            state.recipes.length === 1
              ? "1 saved recipe"
              : `${state.recipes.length} saved recipes`,
        }),
      ]),
      headerBtn,
    ]),
    search,
    gridEl
  );
  if (tagRow) {
    wrap.insertBefore(tagRow, gridEl);
  }
  return wrap;
}

function buildImportCard(): HTMLElement {
  const isLocalGemma = state.settings.provider_mode === "local_gemma";
  const localGemmaReady = state.localGemmaStatus?.state === "ready";
  const hasFullAutoTranscribe = hasAutoTranscribeReady();
  const isGeminiNano = state.settings.provider_mode === "gemini_nano";
  const hasOpenAI = state.settings.provider_mode === "openai_byok" && state.hasOpenAIKey;

  const urlInput = el("input", {
    type: "url",
    placeholder: "Paste TikTok link (tiktok.com, vm.tiktok.com, vt.tiktok.com)…",
    value: state.pendingShareUrl || "",
    "aria-label": "TikTok video URL",
    required: true,
  });
  urlInputRef = urlInput;

  const pasteBtn = el("button", { type: "button", class: "btn btn-secondary", text: "Paste" });
  pasteBtn.addEventListener("click", async () => {
    await checkClipboardForTikTokUrl();
    if (state.clipboardHintUrl) {
      urlInput.value = state.clipboardHintUrl;
    }
  });

  const submitBtn = el("button", {
    type: "submit",
    class: "btn btn-primary",
    disabled: state.statusBusy,
    text: state.statusBusy
      ? "Processing…"
      : hasFullAutoTranscribe
        ? "Import Recipe"
        : "Save Link",
  });

  const form = el("form", { class: "url-form" }, [urlInput, pasteBtn, submitBtn]);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (hasFullAutoTranscribe) {
      processTikTokUrl(urlInput.value);
    } else {
      handleIncomingSharedUrl(urlInput.value);
    }
  });

  const urlCard = el("section", { class: "card no-print" }, [
    el("div", { class: "row-wrap" }, [
      el("h2", { class: "gemma-title", text: "Import from TikTok" }),
      state.importQueue.length > 0
        ? el("span", {
            class: "pill pill-warn",
            text: `${state.importQueue.length} queued`,
          })
        : null,
    ]),
    el("p", {
      class: "muted",
      text: hasFullAutoTranscribe
        ? isLocalGemma
          ? "Share directly from TikTok or paste a link — Gemma AI transcribes & extracts privately on your phone."
          : "Share directly from TikTok or paste a link to save the ingredients and steps automatically."
        : isLocalGemma
          ? "Finish the one-tap Gemma AI download above to turn on automatic private extraction."
          : isGeminiNano
            ? "On-device Gemini Nano (AICore): paste a transcript below to extract locally with zero cloud tokens."
            : hasOpenAI
              ? "OpenAI mode: paste a transcript below to extract, or connect Gemini for auto-transcription."
              : "Download Gemma AI for offline use, or add a free Google Gemini key in Settings.",
    }),
    form,
  ]);

  if (!hasFullAutoTranscribe) {
    const quickTrArea = el("textarea", {
      rows: 4,
      placeholder: "Paste a recipe transcript or caption here…",
      "aria-label": "Paste recipe transcript",
    });
    const freeExtractBtn = el("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      disabled: state.statusBusy || (isLocalGemma && !localGemmaReady),
      text: isLocalGemma
        ? "Extract Recipe"
        : isGeminiNano
          ? "Extract with Gemini Nano"
          : hasOpenAI
            ? "Extract with OpenAI"
            : "Organize Transcript",
    });
    freeExtractBtn.addEventListener("click", () => {
      const targetUrl = urlInput.value.trim() || state.pendingShareUrl || "https://www.tiktok.com/";
      processTikTokUrl(targetUrl, quickTrArea.value);
    });
    const unlockBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "AI Settings",
    });
    unlockBtn.addEventListener("click", openSettingsModal);

    urlCard.append(
      el("div", { class: "field", style: "margin-block-start: 0.8rem;" }, [
        el("label", { text: "Or paste a transcript / caption" }),
        quickTrArea,
        el("div", { class: "row-wrap" }, [freeExtractBtn, unlockBtn]),
      ])
    );
  }

  if (state.statusBusy || state.statusMessage) {
    const pct = Math.max(8, Math.min(100, state.statusProgress || 12));
    const fill = el("div", {
      class: `progress-fill${state.statusBusy ? " is-busy" : ""}`,
    });
    fill.style.inlineSize = `${pct}%`;

    urlCard.append(
      el("div", { class: "progress-wrap", role: "status", "aria-live": "polite" }, [
        el("div", { class: "progress-status-line" }, [
          state.statusBusy ? el("span", { class: "spinner", "aria-hidden": "true" }) : null,
          el("p", { text: state.statusMessage || "Working…" }),
          state.statusBusy
            ? el("span", {
                id: "trs-elapsed",
                class: "elapsed-badge",
                text: formatElapsed(state.statusElapsedSec),
              })
            : null,
        ]),
        el(
          "div",
          {
            class: "progress-track",
            role: "progressbar",
            "aria-valuenow": String(pct),
            "aria-valuemin": "0",
            "aria-valuemax": "100",
          },
          [fill]
        ),
      ])
    );
  }
  if (state.lastError) {
    urlCard.append(el("div", { class: "banner banner-error", role: "alert", text: state.lastError }));
  }
  if (state.importQueue.length > 0) {
    const clearQueueBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "Clear queue",
    });
    clearQueueBtn.addEventListener("click", () => {
      state.importQueue = [];
      render();
    });
    urlCard.append(
      el("div", { class: "queue-box" }, [
        el("div", { class: "row-wrap", style: "justify-content: space-between;" }, [
          el("strong", { text: `Up next (${state.importQueue.length})` }),
          clearQueueBtn,
        ]),
        el(
          "ul",
          { class: "queue-list" },
          state.importQueue.map((u) => el("li", { text: u }))
        ),
      ])
    );
  }

  return urlCard;
}

function buildMainPane(): HTMLElement {
  const main = el("main", { class: "main-pane" });

  const isLocalGemma = state.settings.provider_mode === "local_gemma";
  const localGemmaReady = state.localGemmaStatus?.state === "ready";
  const hasFullAutoTranscribe = hasAutoTranscribeReady();
  const isGeminiNano = state.settings.provider_mode === "gemini_nano";
  const hasOpenAI = state.settings.provider_mode === "openai_byok" && state.hasOpenAIKey;

  // Pending Share Sheet banner (visible across views)
  if (state.pendingShareUrl) {
    const cancelBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Cancel" });
    cancelBtn.addEventListener("click", () => {
      state.pendingShareUrl = null;
      render();
    });

    if (hasFullAutoTranscribe) {
      const runBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Import Now" });
      runBtn.addEventListener("click", () => processTikTokUrl(state.pendingShareUrl!));
      main.append(
        el("div", { class: "banner banner-share no-print", role: "status" }, [
          el("div", {}, [
            el("strong", { text: "Shared from TikTok: " }),
            el("span", { text: state.pendingShareUrl }),
          ]),
          el("div", { class: "row-wrap" }, [runBtn, cancelBtn]),
        ])
      );
    } else {
      const setupBtn = el("button", {
        type: "button",
        class: "btn btn-primary btn-sm",
        text: "Set Up AI",
      });
      setupBtn.addEventListener("click", openSettingsModal);
      main.append(
        el("div", { class: "banner banner-share no-print", role: "status" }, [
          el("div", {}, [
            el("strong", { text: "Shared from TikTok: " }),
            el("span", { text: state.pendingShareUrl }),
            el("p", {
              class: "muted",
              text: "Finish AI setup in Settings (offline Gemma or free Gemini key) to extract this link automatically.",
            }),
          ]),
          el("div", { class: "row-wrap" }, [setupBtn, cancelBtn]),
        ])
      );
    }
  }

  // Soft clipboard hint
  if (state.clipboardHintUrl && !state.pendingShareUrl && state.mobileView !== "recipe") {
    const useBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Import" });
    useBtn.addEventListener("click", () => handleIncomingSharedUrl(state.clipboardHintUrl!));
    const dismissBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Dismiss" });
    dismissBtn.addEventListener("click", () => {
      state.clipboardHintUrl = null;
      render();
    });
    main.append(
      el("div", { class: "banner banner-info no-print" }, [
        el("span", { text: `TikTok link in clipboard: ${state.clipboardHintUrl}` }),
        el("div", { class: "row-wrap" }, [useBtn, dismissBtn]),
      ])
    );
  }

  const active = state.recipes.find((r) => r.id === state.activeId) ?? null;

  if (state.mobileView === "import") {
    if (
      isLocalGemmaPlatformSupported() &&
      (state.localGemmaStatus?.state === "downloading" ||
        (isLocalGemma && !localGemmaReady) ||
        (!hasFullAutoTranscribe && !hasOpenAI && !isGeminiNano && !isLocalGemma && !localGemmaReady))
    ) {
      main.append(buildLocalGemmaCard("home"));
    }
    main.append(buildImportCard());
    return main;
  }

  if (state.mobileView === "recipe" && active) {
    main.append(buildWorkbench(active));
    return main;
  }

  // Default: appetizing visual Cookbook grid
  if (
    isLocalGemmaPlatformSupported() &&
    state.localGemmaStatus?.state === "downloading"
  ) {
    main.append(buildLocalGemmaCard("home"));
  }
  main.append(buildRecipesView());
  return main;
}

function buildGroupedIngredients(rec: RecipeRecord): HTMLElement {
  const wrap = el("div", { class: "ingredients-wrap" });
  const ingredients = rec.recipe?.ingredients || [];
  if (ingredients.length === 0) return wrap;

  const checks = loadIngredientChecks(rec.id);
  const groups: Array<{ name: string; items: Array<{ ing: Ingredient; idx: number }> }> = [];

  ingredients.forEach((ing, idx) => {
    const groupName = (ing.group || "").trim();
    const last = groups[groups.length - 1];
    if (last && last.name.toLowerCase() === groupName.toLowerCase()) {
      last.items.push({ ing, idx });
    } else {
      groups.push({ name: groupName, items: [{ ing, idx }] });
    }
  });

  const hasNamedGroups = groups.some((g) => Boolean(g.name));

  for (const grp of groups) {
    if (hasNamedGroups && grp.name) {
      wrap.append(el("h4", { class: "ingredient-group-title", text: grp.name }));
    }
    const ul = el("ul", { class: "ingredient-list" });
    for (const { ing, idx } of grp.items) {
      const key = `${idx}-${ing.item}`;
      const cb = el("input", { type: "checkbox", id: `ing-${rec.id}-${idx}` });
      cb.checked = Boolean(checks[key]);
      cb.addEventListener("change", () => {
        const next = loadIngredientChecks(rec.id);
        next[key] = cb.checked;
        saveIngredientChecks(rec.id, next);
      });
      const qtyText = [ing.quantity, ing.unit].filter(Boolean).join(" ");
      ul.append(
        el("li", {}, [
          el("label", { for: cb.id }, [
            cb,
            el("span", {}, [
              qtyText ? el("strong", { text: `${qtyText} ` }) : null,
              el("span", { text: ing.item }),
              ing.notes ? el("span", { class: "ing-note", text: ` (${ing.notes})` }) : null,
            ]),
          ]),
        ])
      );
    }
    wrap.append(ul);
  }
  return wrap;
}

function buildWorkbench(rec: RecipeRecord): HTMLElement {
  const wrap = el("div", { class: "workbench-wrap" });

  // Clean top back bar
  const backBtn = el("button", {
    type: "button",
    class: "btn btn-secondary btn-sm no-print",
    text: "← Recipes",
  });
  backBtn.addEventListener("click", () => {
    state.mobileView = "recipes";
    window.scrollTo({ top: 0 });
    render();
  });

  // Tab switcher: pure Recipe card vs. Transcript & Source (tucks dev chrome out of the way)
  const mkTab = (id: "recipe" | "transcript", label: string) => {
    const selected = state.recipeSubTab === id;
    const btn = el("button", {
      type: "button",
      role: "tab",
      class: `subtab-btn${selected ? " active" : ""}`,
      "aria-selected": selected ? "true" : "false",
      text: label,
    });
    btn.addEventListener("click", () => {
      state.recipeSubTab = id;
      render();
    });
    return btn;
  };

  wrap.append(
    el("div", { class: "workbench-topbar no-print" }, [
      backBtn,
      el("div", { class: "subtab-bar", role: "tablist", "aria-label": "Recipe view" }, [
        mkTab("recipe", "Recipe"),
        mkTab("transcript", "Transcript & Source"),
      ]),
    ])
  );

  // Actions
  const editBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Edit" });
  editBtn.addEventListener("click", () => openEditDialog(rec));

  const shareMdBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Share" });
  shareMdBtn.addEventListener("click", async () => {
    const md = renderRecipeMarkdown(rec);
    try {
      if (Capacitor.isNativePlatform()) {
        await Share.share({ title: rec.recipe?.title || rec.title, text: md });
      } else {
        await navigator.clipboard.writeText(md);
        showToast("Recipe copied to clipboard.");
      }
    } catch (err) {
      if (isShareCancelError(err)) return;
      try {
        if (Capacitor.isNativePlatform()) {
          await Clipboard.write({ string: md });
        } else {
          await navigator.clipboard.writeText(md);
        }
        showToast("Recipe copied to clipboard.");
      } catch {
        showToast("Could not share or copy recipe.", { isError: true });
      }
    }
  });

  const printBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "PDF" });
  printBtn.addEventListener("click", () => openPdfDialog(rec));

  const delBtn = el("button", { type: "button", class: "btn btn-danger btn-sm", text: "Delete" });
  delBtn.addEventListener("click", () => deleteRecipeWithUndo(rec));

  if (state.recipeSubTab === "transcript") {
    // Secondary tab: Transcript editor, source link, and quiet diagnostics
    const card = el("section", { class: "card" }, [
      el("h2", { class: "recipe-title", text: rec.recipe?.title || rec.title }),
      el("div", { class: "recipe-status-row" }, [
        el("span", { class: `pill${rec.status === "complete" ? " pill-ok" : ""}`, text: rec.status }),
        rec.token_usage
          ? el("span", {
              class: "pill",
              text: rec.token_usage.is_local_free
                ? "0 cloud tokens"
                : `${(rec.token_usage.total_tokens / 1000).toFixed(1)}k tokens`,
            })
          : null,
        rec.model_used ? el("span", { class: "muted", text: rec.model_used }) : null,
      ]),
      el("p", { class: "muted source-line", text: `Source: ${rec.source_url}` }),
    ]);

    if (rec.transcript_segments.length > 0) {
      const box = el("div", { class: "transcript-box" });
      for (const seg of rec.transcript_segments) {
        box.append(
          el("div", { class: "tr-row" }, [
            el("span", { class: "tr-ts", text: seg.timestamp }),
            el("span", { text: seg.speaker ? `${seg.speaker}: ${seg.text}` : seg.text }),
          ])
        );
      }
      card.append(el("h3", { class: "section-heading", text: "Verbatim Transcript" }), box);
    }

    const trArea = el("textarea", {
      rows: 6,
      placeholder: "Paste verbatim transcript here (optional timestamps like [00:12] …)",
      "aria-label": "Paste or edit verbatim transcript",
    });
    trArea.value = rec.transcript_raw;
    manualTranscriptRef = trArea;

    const extractBtn = el("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      text: "Re-extract Recipe from Transcript",
    });
    extractBtn.addEventListener("click", () => {
      processTikTokUrl(rec.source_url, manualTranscriptRef?.value || "");
    });

    card.append(
      el("div", { class: "field", style: "margin-block-start: 1rem;" }, [
        el("label", { text: "Edit or Paste Transcript" }),
        trArea,
        el("div", { class: "row-wrap" }, [extractBtn]),
      ])
    );

    wrap.append(card);
    return wrap;
  }

  // Primary tab: Pure, appetizing cookbook recipe card
  const card = el("section", { class: "card recipe-card-clean" });

  const titleBlock = el("div", {}, [
    el("h2", { class: "recipe-title", text: rec.recipe?.title || rec.title }),
    rec.uploader ? el("p", { class: "recipe-byline", text: `by @${rec.uploader}` }) : null,
    rec.recipe?.description ? el("p", { class: "muted", text: rec.recipe.description }) : null,
  ]);

  const heroRow = rec.thumbnail_url
    ? el("div", { class: "recipe-hero-row" }, [
        titleBlock,
        el("img", { class: "recipe-hero-thumb", src: rec.thumbnail_url, alt: "" }),
      ])
    : titleBlock;

  const actionBar = el("div", { class: "recipe-action-grid is-four no-print" }, [
    editBtn,
    shareMdBtn,
    printBtn,
    delBtn,
  ]);

  card.append(heroRow, actionBar);

  if (rec.recipe?.tags?.length) {
    card.append(
      el(
        "div",
        { class: "rc-tags", style: "margin-block-end: 0.65rem;" },
        rec.recipe.tags.map((t) => el("span", { class: "rc-tag", text: t }))
      )
    );
  }

  const stats = [
    cleanDisplayValue(rec.recipe?.servings) ? ["Servings", cleanDisplayValue(rec.recipe?.servings)] : null,
    cleanDisplayValue(rec.recipe?.prep_time) ? ["Prep", cleanDisplayValue(rec.recipe?.prep_time)] : null,
    cleanDisplayValue(rec.recipe?.cook_time) ? ["Cook", cleanDisplayValue(rec.recipe?.cook_time)] : null,
    cleanDisplayValue(rec.recipe?.total_time) ? ["Total", cleanDisplayValue(rec.recipe?.total_time)] : null,
  ].filter(Boolean) as Array<[string, string]>;
  if (stats.length > 0) {
    card.append(
      el(
        "div",
        { class: "stats-row" },
        stats.map(([label, val]) =>
          el("div", { class: "stat-chip" }, [
            el("span", { class: "stat-label", text: label }),
            el("strong", { text: val }),
          ])
        )
      )
    );
  }

  if (rec.recipe && rec.recipe.ingredients.length > 0) {
    card.append(
      el("h3", { class: "section-heading", text: "Ingredients" }),
      buildGroupedIngredients(rec)
    );
  }

  if (rec.recipe && rec.recipe.equipment?.length > 0) {
    card.append(
      el("h3", { class: "section-heading", text: "Equipment" }),
      el(
        "div",
        { class: "rc-tags" },
        rec.recipe.equipment.map((eq) => el("span", { class: "stat-chip", text: eq }))
      )
    );
  }

  if (rec.recipe && rec.recipe.steps.length > 0) {
    const ol = el("ol", { class: "steps-list" });
    for (const step of rec.recipe.steps) {
      ol.append(
        el("li", { class: "step-card" }, [
          el("span", { class: "step-num", text: String(step.step_number) }),
          el("div", {}, [
            step.title || step.duration
              ? el("strong", {
                  text: [step.title, step.duration].filter(Boolean).join(" · "),
                })
              : null,
            el("p", { text: step.instruction }),
          ]),
        ])
      );
    }
    card.append(el("h3", { class: "section-heading", text: "Instructions" }), ol);
  } else {
    const openTrBtn = el("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      text: "Open Transcript Tab",
    });
    openTrBtn.addEventListener("click", () => {
      state.recipeSubTab = "transcript";
      render();
    });
    card.append(
      el("div", { class: "banner banner-info", style: "margin-block-start: 0.75rem;" }, [
        el("span", {
          text: "No steps extracted yet. Paste a transcript in the Transcript & Source tab to build this recipe card.",
        }),
        openTrBtn,
      ])
    );
  }

  if (rec.recipe && rec.recipe.tips?.length > 0) {
    card.append(
      el("h3", { class: "section-heading", text: "Tips" }),
      el(
        "ul",
        { class: "tips-list" },
        rec.recipe.tips.map((tip) => el("li", { text: tip }))
      )
    );
  }

  // Personal cooking notes stay right on the card (helpful while cooking!)
  const notesArea = el("textarea", {
    rows: 2,
    placeholder: "Substitutions, oven tweaks, serving ideas…",
    "aria-label": "Personal cooking notes",
  });
  notesArea.value = rec.notes || "";
  const saveNotesBtn = el("button", {
    type: "button",
    class: "btn btn-secondary btn-sm",
    text: "Save Notes",
  });
  saveNotesBtn.addEventListener("click", () => {
    const updated: RecipeRecord = {
      ...rec,
      notes: notesArea.value,
      updated_at: new Date().toISOString(),
    };
    state.recipes = upsertRecipe(updated);
    showToast("Personal notes saved.");
  });

  card.append(
    el("h3", { class: "section-heading no-print", text: "Personal Notes" }),
    el("div", { class: "field no-print" }, [
      notesArea,
      el("div", { class: "row-wrap" }, [saveNotesBtn]),
    ])
  );

  wrap.append(card);
  return wrap;
}

function openEditDialog(rec: RecipeRecord): void {
  if (!editDialog) return;
  const existing = rec.recipe;
  const titleInput = el("input", { type: "text", value: existing?.title || rec.title, required: true });
  const descInput = el("textarea", { rows: 2 });
  descInput.value = existing?.description || "";
  const servingsInput = el("input", { type: "text", value: existing?.servings || "", placeholder: "4" });
  const prepInput = el("input", { type: "text", value: existing?.prep_time || "", placeholder: "10 min" });
  const cookInput = el("input", { type: "text", value: existing?.cook_time || "", placeholder: "20 min" });
  const totalInput = el("input", { type: "text", value: existing?.total_time || "", placeholder: "30 min" });
  const tagsInput = el("input", {
    type: "text",
    value: (existing?.tags || []).join(", "),
    placeholder: "Weeknight, Pasta, Vegetarian",
  });

  const ingState: Ingredient[] = (existing?.ingredients || []).map((i) => ({ ...i }));
  const stepState: RecipeStep[] = (existing?.steps || []).map((s) => ({ ...s }));

  const ingListEl = el("div", { class: "editor-list" });
  const renderIngRows = () => {
    ingListEl.replaceChildren();
    ingState.forEach((ing, idx) => {
      const qty = el("input", { type: "text", value: ing.quantity, placeholder: "Qty", "aria-label": "Quantity" });
      const unit = el("input", { type: "text", value: ing.unit, placeholder: "Unit", "aria-label": "Unit" });
      const item = el("input", { type: "text", value: ing.item, placeholder: "Ingredient", "aria-label": "Ingredient" });
      const group = el("input", { type: "text", value: ing.group, placeholder: "Group (e.g. Sauce)", "aria-label": "Group" });
      qty.addEventListener("input", () => (ing.quantity = qty.value));
      unit.addEventListener("input", () => (ing.unit = unit.value));
      item.addEventListener("input", () => (ing.item = item.value));
      group.addEventListener("input", () => (ing.group = group.value));
      const rmBtn = el("button", {
        type: "button",
        class: "btn btn-danger btn-sm",
        "aria-label": "Remove ingredient",
        text: "×",
      });
      rmBtn.addEventListener("click", () => {
        ingState.splice(idx, 1);
        renderIngRows();
      });
      ingListEl.append(
        el("div", { class: "editor-ing-row" }, [
          qty,
          unit,
          item,
          group,
          rmBtn,
        ])
      );
    });
  };
  renderIngRows();

  const addIngBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "+ Add Ingredient" });
  addIngBtn.addEventListener("click", () => {
    ingState.push({ item: "", quantity: "", unit: "", notes: "", group: "" });
    renderIngRows();
  });

  const stepListEl = el("div", { class: "editor-list" });
  const renderStepRows = () => {
    stepListEl.replaceChildren();
    stepState.forEach((step, idx) => {
      const sTitle = el("input", { type: "text", value: step.title, placeholder: "Step title", "aria-label": "Step title" });
      const sDur = el("input", { type: "text", value: step.duration, placeholder: "Time (e.g. 5 min)", "aria-label": "Step duration" });
      const sInst = el("textarea", { rows: 2, "aria-label": "Step instruction" });
      sInst.value = step.instruction;
      sTitle.addEventListener("input", () => (step.title = sTitle.value));
      sDur.addEventListener("input", () => (step.duration = sDur.value));
      sInst.addEventListener("input", () => (step.instruction = sInst.value));
      const rmBtn = el("button", {
        type: "button",
        class: "btn btn-danger btn-sm",
        "aria-label": "Remove step",
        text: "×",
      });
      rmBtn.addEventListener("click", () => {
        stepState.splice(idx, 1);
        renderStepRows();
      });
      stepListEl.append(
        el("div", { class: "editor-step-row" }, [
          el("div", { class: "editor-step-head" }, [
            el("span", { class: "pill", text: `Step ${idx + 1}` }),
            sTitle,
            sDur,
            rmBtn,
          ]),
          sInst,
        ])
      );
    });
  };
  renderStepRows();

  const addStepBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "+ Add Step" });
  addStepBtn.addEventListener("click", () => {
    stepState.push({
      step_number: stepState.length + 1,
      title: "",
      instruction: "",
      duration: "",
      timestamp: "",
    });
    renderStepRows();
  });

  const closeBtn = el("button", {
    type: "button",
    class: "btn btn-secondary btn-sm",
    text: "×",
    "aria-label": "Close editor",
  });
  closeBtn.addEventListener("click", () => editDialog?.close());

  const cancelBtn = el("button", { type: "button", class: "btn btn-secondary", text: "Cancel" });
  cancelBtn.addEventListener("click", () => editDialog?.close());

  const saveBtn = el("button", { type: "button", class: "btn btn-primary", text: "Save Changes" });
  saveBtn.addEventListener("click", () => {
    const cleanTitle = titleInput.value.trim() || rec.title;
    const cleanTags = tagsInput.value
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const cleanIngs = ingState.filter((i) => i.item.trim().length > 0);
    const cleanSteps = stepState
      .filter((s) => s.instruction.trim().length > 0)
      .map((s, idx) => ({ ...s, step_number: idx + 1 }));

    const updated: RecipeRecord = {
      ...rec,
      title: cleanTitle,
      status: cleanIngs.length > 0 || cleanSteps.length > 0 ? "complete" : rec.status,
      updated_at: new Date().toISOString(),
      recipe: {
        title: cleanTitle,
        description: descInput.value.trim(),
        servings: servingsInput.value.trim(),
        prep_time: prepInput.value.trim(),
        cook_time: cookInput.value.trim(),
        total_time: totalInput.value.trim(),
        ingredients: cleanIngs,
        equipment: existing?.equipment || [],
        steps: cleanSteps,
        tips: existing?.tips || [],
        tags: cleanTags,
        missing_or_assumed_details: existing?.missing_or_assumed_details || [],
      },
    };
    state.recipes = upsertRecipe(updated);
    editDialog?.close();
    render();
    showToast("Recipe updated.");
  });

  editDialog.replaceChildren(
    el("div", { class: "dialog-head" }, [el("h2", { text: "Edit Recipe" }), closeBtn]),
    el("div", { class: "dialog-body" }, [
      el("div", { class: "field" }, [el("label", { text: "Title" }), titleInput]),
      el("div", { class: "field" }, [el("label", { text: "Description" }), descInput]),
      el("div", { class: "editor-stats-grid" }, [
        el("div", { class: "field" }, [el("label", { text: "Servings" }), servingsInput]),
        el("div", { class: "field" }, [el("label", { text: "Prep" }), prepInput]),
        el("div", { class: "field" }, [el("label", { text: "Cook" }), cookInput]),
        el("div", { class: "field" }, [el("label", { text: "Total" }), totalInput]),
      ]),
      el("div", { class: "field" }, [el("label", { text: "Tags (comma-separated)" }), tagsInput]),
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Ingredients" }),
        ingListEl,
        el("div", { class: "row-wrap" }, [addIngBtn]),
      ]),
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Instructions" }),
        stepListEl,
        el("div", { class: "row-wrap" }, [addStepBtn]),
      ]),
      el("div", { class: "row-wrap", style: "justify-content: flex-end;" }, [cancelBtn, saveBtn]),
    ])
  );
  editDialog.showModal();
}

function mkNavIcon(kind: "recipes" | "import" | "recipe"): SVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const paths =
    kind === "recipes"
      ? ["M3 3h7v7H3z", "M14 3h7v7h-7z", "M3 14h7v7H3z", "M14 14h7v7h-7z"]
      : kind === "import"
        ? ["M12 5v14", "M5 12h14"]
        : ["M4 19.5A2.5 2.5 0 0 1 6.5 17H20", "M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"];
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

function buildMobileNav(): HTMLElement {
  const mkBtn = (label: string, view: AppState["mobileView"], badge?: number) => {
    const b = el("button", {
      type: "button",
      class: `nav-btn${view === "import" ? " nav-btn-accent" : ""}`,
      "aria-current": state.mobileView === view ? "page" : undefined,
    });
    b.append(mkNavIcon(view), el("span", { text: label }));
    if (badge && badge > 0) {
      b.append(el("span", { class: "nav-badge", text: String(badge) }));
    }
    b.addEventListener("click", () => {
      state.mobileView = view;
      window.scrollTo({ top: 0 });
      render();
    });
    return b;
  };
  return el("nav", { class: "mobile-nav no-print", "aria-label": "Primary navigation" }, [
    mkBtn(`Recipes (${state.recipes.length})`, "recipes"),
    mkBtn("Import", "import", state.importQueue.length),
    mkBtn("Recipe", "recipe"),
  ]);
}

let settingsSavedFlashTimer: number | null = null;
let backendSaveDebounceTimer: number | null = null;

function renderSettingsDialog(): void {
  if (!settingsDialog) return;
  const prevBody = settingsDialog.querySelector(".dialog-body") as HTMLElement | null;
  const prevScrollTop = prevBody ? prevBody.scrollTop : 0;

  const cacheStats = getCachedMediaStats();
  const s = state.settings;
  const showLocalGemmaOption = isLocalGemmaPlatformSupported();
  const showGeminiNanoOption = isGeminiNanoPlatformSupported();

  // Always-visible footer auto-save indicator
  const saveStatusEl = el("span", {
    id: "s-autosave-status",
    class: "autosave-status",
    role: "status",
    "aria-live": "polite",
    text: "Changes save automatically",
  });

  const flashSaved = (label = "Saved ✓") => {
    saveStatusEl.textContent = label;
    saveStatusEl.classList.add("is-saved");
    if (settingsSavedFlashTimer !== null) {
      window.clearTimeout(settingsSavedFlashTimer);
    }
    settingsSavedFlashTimer = window.setTimeout(() => {
      saveStatusEl.textContent = "Changes save automatically";
      saveStatusEl.classList.remove("is-saved");
      settingsSavedFlashTimer = null;
    }, 2000);
  };

  const persistSettingsNow = (label = "Saved ✓") => {
    saveSettings(state.settings);
    flashSaved(label);
  };

  let flushBackendInput = () => {};

  const closeSettingsCleanly = () => {
    flushBackendInput();
    settingsDialog?.close();
  };

  const closeBtn = el("button", {
    type: "button",
    class: "btn btn-secondary btn-sm",
    text: "×",
    "aria-label": "Close settings",
  });
  closeBtn.addEventListener("click", closeSettingsCleanly);

  const doneBtn = el("button", {
    type: "button",
    class: "btn btn-primary btn-sm",
    text: "Done",
  });
  doneBtn.addEventListener("click", closeSettingsCleanly);

  // Pinned General | Advanced tab strip
  const mkSettingsTab = (id: "general" | "advanced", label: string) => {
    const active = state.settingsTab === id;
    const btn = el("button", {
      type: "button",
      role: "tab",
      class: `settings-tab${active ? " active" : ""}`,
      "aria-selected": active ? "true" : "false",
      text: label,
    });
    btn.addEventListener("click", () => {
      flushBackendInput();
      state.settingsTab = id;
      renderSettingsDialog();
    });
    return btn;
  };

  const tabBar = el("div", { class: "settings-tabs", role: "tablist", "aria-label": "Settings sections" }, [
    mkSettingsTab("general", "General"),
    mkSettingsTab("advanced", "Advanced"),
  ]);

  // Shared controls
  const testResultEl = el("p", {
    id: "s-test-result",
    class: "muted",
    role: "status",
    text: state.settingsTestResult,
  });

  const buildGeminiKeyBox = () => {
    const geminiKeyInput = el("input", {
      type: "password",
      id: "s-gemini-key",
      placeholder: state.hasKey
        ? `Saved (${state.keyPreview}) — paste new key to replace`
        : "Paste free Gemini API key",
      autocomplete: "new-password",
    });
    const getGeminiBtn = el("a", {
      class: "btn btn-secondary btn-sm",
      href: "https://aistudio.google.com/apikey",
      target: "_blank",
      rel: "noopener noreferrer",
      text: "Get Free Key ↗",
    });
    const saveGeminiBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Save Key" });
    saveGeminiBtn.addEventListener("click", async () => {
      const val = geminiKeyInput.value.trim();
      if (!val) return;
      await setGeminiApiKey(val);
      state.settings.provider_mode = "gemini_byok";
      persistSettingsNow("Key saved ✓");
      await refreshKeyState();
      state.settingsTestResult = `Gemini key saved in ${getSecureStorageBackendLabel()}.`;
      geminiKeyInput.value = "";
      renderSettingsDialog();
    });
    const clearGeminiBtn = el("button", {
      type: "button",
      class: "btn btn-danger btn-sm",
      text: "Remove",
      hidden: !state.hasKey,
    });
    clearGeminiBtn.addEventListener("click", async () => {
      await clearGeminiApiKey();
      await refreshKeyState();
      if (state.settings.provider_mode === "gemini_byok") {
        state.settings.provider_mode = state.hasOpenAIKey ? "openai_byok" : "open_default";
        persistSettingsNow("Key removed");
      }
      renderSettingsDialog();
    });

    return el("div", { class: "provider-inline-box" }, [
      el("label", { for: "s-gemini-key", text: "Google Gemini API Key" }),
      geminiKeyInput,
      el("div", { class: "row-wrap" }, [getGeminiBtn, saveGeminiBtn, clearGeminiBtn]),
      el("p", {
        class: "muted settings-micro",
        text: `Stored encrypted in ${getSecureStorageBackendLabel()}.`,
      }),
    ]);
  };

  const buildOpenAIKeyBox = () => {
    const openaiKeyInput = el("input", {
      type: "password",
      id: "s-openai-key",
      placeholder: state.hasOpenAIKey
        ? `Saved (${state.openaiKeyPreview}) — paste new key to replace`
        : "Paste OpenAI API key (sk-…)",
      autocomplete: "new-password",
    });
    const getOpenAIBtn = el("a", {
      class: "btn btn-secondary btn-sm",
      href: "https://platform.openai.com/api-keys",
      target: "_blank",
      rel: "noopener noreferrer",
      text: "Get Key ↗",
    });
    const saveOpenAIBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Save Key" });
    saveOpenAIBtn.addEventListener("click", async () => {
      const val = openaiKeyInput.value.trim();
      if (!val) return;
      await setOpenAIApiKey(val);
      state.settings.provider_mode = "openai_byok";
      persistSettingsNow("Key saved ✓");
      await refreshKeyState();
      state.settingsTestResult = `OpenAI key saved in ${getSecureStorageBackendLabel()}.`;
      openaiKeyInput.value = "";
      renderSettingsDialog();
    });
    const clearOpenAIBtn = el("button", {
      type: "button",
      class: "btn btn-danger btn-sm",
      text: "Remove",
      hidden: !state.hasOpenAIKey,
    });
    clearOpenAIBtn.addEventListener("click", async () => {
      await clearOpenAIApiKey();
      await refreshKeyState();
      if (state.settings.provider_mode === "openai_byok") {
        state.settings.provider_mode = state.hasKey ? "gemini_byok" : "open_default";
        persistSettingsNow("Key removed");
      }
      renderSettingsDialog();
    });

    return el("div", { class: "provider-inline-box" }, [
      el("label", { for: "s-openai-key", text: "OpenAI API Key" }),
      openaiKeyInput,
      el("div", { class: "row-wrap" }, [getOpenAIBtn, saveOpenAIBtn, clearOpenAIBtn]),
      el("p", {
        class: "muted settings-micro",
        text: `Stored encrypted in ${getSecureStorageBackendLabel()}.`,
      }),
    ]);
  };

  let body: HTMLElement;

  if (state.settingsTab === "general") {
    // 1. Appearance (instant auto-save + live preview)
    const themeSelect = el("select", { id: "s-theme" }, [
      el("option", { value: "system", text: "System Default" }),
      el("option", { value: "light", text: "Light" }),
      el("option", { value: "dark", text: "Dark" }),
      el("option", { value: "kitchen", text: "High-Contrast / Kitchen Mode" }),
    ]);
    themeSelect.value = s.theme_mode;
    themeSelect.addEventListener("change", () => {
      state.settings.theme_mode = themeSelect.value as ThemeMode;
      applyTheme(state.settings.theme_mode, state.settings.accent_preset);
      persistSettingsNow();
    });

    const accentRow = el("div", { class: "swatch-row" });
    const accents: Array<{ id: AccentPreset; label: string }> = [
      { id: "terracotta", label: "Terracotta" },
      { id: "sage", label: "Sage" },
      { id: "cobalt", label: "Cobalt" },
      { id: "plum", label: "Plum" },
    ];
    for (const a of accents) {
      const sw = el("button", {
        type: "button",
        class: "swatch",
        text: a.label,
        "aria-pressed": String(s.accent_preset === a.id),
      });
      sw.addEventListener("click", () => {
        state.settings.accent_preset = a.id;
        applyTheme(state.settings.theme_mode, state.settings.accent_preset);
        persistSettingsNow();
        renderSettingsDialog();
        flashSaved();
      });
      accentRow.append(sw);
    }

    // 2. AI Assistant (instant auto-save on selection)
    const mkProviderCard = (
      value: MobileSettings["provider_mode"],
      title: string,
      desc: string,
      badge?: string
    ) => {
      const radio = el("input", {
        type: "radio",
        name: "provider_mode",
        value,
        checked: s.provider_mode === value,
      });
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        state.settings.provider_mode = value;
        persistSettingsNow("Saved ✓");
        renderSettingsDialog();
        flashSaved();
      });
      return el("label", { class: "radio-card" }, [
        radio,
        el("span", { style: "min-inline-size: 0; flex: 1;" }, [
          el("div", { class: "row-wrap", style: "gap: 0.4rem;" }, [
            el("strong", { text: title }),
            badge ? el("span", { class: "pill pill-ok", text: badge }) : null,
          ]),
          el("p", { class: "muted", text: desc }),
        ]),
      ]);
    };

    const aiFieldsetChildren: Array<HTMLElement | null> = [
      el("legend", { text: "AI Assistant" }),
      showLocalGemmaOption
        ? mkProviderCard(
            "local_gemma",
            "On-Device Gemma AI",
            "Offline & private. One-tap download transcribes TikTok audio and builds recipes on your phone.",
            state.localGemmaStatus?.state === "ready" ? "Ready" : undefined
          )
        : null,
      showLocalGemmaOption && s.provider_mode === "local_gemma"
        ? buildLocalGemmaCard("settings")
        : null,
      mkProviderCard(
        "gemini_byok",
        "Google Gemini",
        "Free API key from Google AI Studio for fast, automatic TikTok video transcription.",
        state.hasKey ? "Key saved" : undefined
      ),
      s.provider_mode === "gemini_byok" ? buildGeminiKeyBox() : null,
      mkProviderCard(
        "openai_byok",
        "OpenAI / ChatGPT",
        "Use your OpenAI API key to extract recipes from pasted transcripts.",
        state.hasOpenAIKey ? "Key saved" : undefined
      ),
      s.provider_mode === "openai_byok" ? buildOpenAIKeyBox() : null,
      mkProviderCard(
        "open_default",
        "No AI Yet",
        "Save links and organize pasted transcripts with basic offline rules."
      ),
    ];

    if (s.provider_mode === "gemini_nano") {
      const goAdvBtn = el("button", {
        type: "button",
        class: "btn btn-secondary btn-sm",
        text: "Manage in Advanced",
      });
      goAdvBtn.addEventListener("click", () => {
        state.settingsTab = "advanced";
        renderSettingsDialog();
      });
      aiFieldsetChildren.push(
        el("div", { class: "provider-inline-box" }, [
          el("p", { class: "muted", text: "Using built-in Pixel Gemini Nano (AICore)." }),
          el("div", { class: "row-wrap" }, [goAdvBtn]),
        ])
      );
    }

    // 3. Cookbook Backup (IndexedDB)
    const backupMsg = el("p", { class: "muted", role: "status", text: state.settingsBackupMsg });
    const exportBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "Export Backup",
    });
    exportBtn.addEventListener("click", async () => {
      const json = exportLibraryBackup();
      const filename = `tiktok-recipe-backup-${new Date().toISOString().slice(0, 10)}.json`;
      try {
        if (Capacitor.isNativePlatform()) {
          await Share.share({ title: filename, text: json });
          state.settingsBackupMsg = "Backup ready to save or share.";
        } else {
          const blob = new Blob([json], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          state.settingsBackupMsg = `Downloaded ${filename}.`;
        }
      } catch (err) {
        if (isShareCancelError(err)) return;
        try {
          if (Capacitor.isNativePlatform()) {
            await Clipboard.write({ string: json });
          } else {
            await navigator.clipboard.writeText(json);
          }
          state.settingsBackupMsg = "Backup JSON copied to clipboard.";
        } catch {
          state.settingsBackupMsg = "Could not export backup right now.";
        }
      }
      backupMsg.textContent = state.settingsBackupMsg;
    });

    const fileInput = el("input", {
      type: "file",
      accept: "application/json,.json",
      class: "sr-only",
      id: "s-import-backup",
    });
    const importBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "Import Backup",
    });
    importBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = importLibraryBackup(text);
        state.recipes = res.recipes;
        if (!state.activeId && res.recipes[0]) {
          state.activeId = res.recipes[0].id;
        }
        state.settingsBackupMsg = `Imported ${res.added} new, updated ${res.updated} (${res.total} total).`;
        flashSaved("Backup imported ✓");
        renderSettingsDialog();
        render();
      } catch (err) {
        state.settingsBackupMsg =
          err instanceof Error ? err.message : "Could not read backup JSON file.";
        backupMsg.textContent = state.settingsBackupMsg;
      } finally {
        fileInput.value = "";
      }
    });

    body = el("div", { class: "dialog-body", role: "tabpanel", "aria-label": "General settings" }, [
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Appearance" }),
        el("div", { class: "field" }, [
          el("label", { for: "s-theme", text: "Theme" }),
          themeSelect,
        ]),
        el("div", { class: "field" }, [
          el("label", { text: "Accent color" }),
          accentRow,
        ]),
      ]),
      el("fieldset", { class: "fieldset" }, aiFieldsetChildren),
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Cookbook Backup" }),
        el("p", {
          class: "muted",
          text: `${state.recipes.length} saved recipe(s) stored offline in IndexedDB. Export a JSON backup anytime.`,
        }),
        el("div", { class: "row-wrap" }, [exportBtn, importBtn, fileInput]),
        state.settingsBackupMsg ? backupMsg : null,
      ]),
    ]);
  } else {
    // ADVANCED TAB: model tiers, connection test, companion backend, AICore, storage policy, diagnostics
    const geminiModelSelect = el(
      "select",
      { id: "s-gemini-model", disabled: !state.hasKey },
      GEMINI_MODELS.map((m) => el("option", { value: m.id, text: m.label }))
    );
    geminiModelSelect.value = s.gemini_model;
    geminiModelSelect.addEventListener("change", () => {
      state.settings.gemini_model = geminiModelSelect.value;
      persistSettingsNow();
    });

    const openaiModelSelect = el(
      "select",
      { id: "s-openai-model", disabled: !state.hasOpenAIKey },
      OPENAI_MODELS.map((m) => el("option", { value: m.id, text: m.label }))
    );
    openaiModelSelect.value = s.openai_model;
    openaiModelSelect.addEventListener("change", () => {
      state.settings.openai_model = openaiModelSelect.value;
      persistSettingsNow();
    });

    const testBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "Test Active Provider",
    });
    testBtn.addEventListener("click", async () => {
      state.settingsTestResult = "Testing connection…";
      testResultEl.textContent = state.settingsTestResult;
      const { provider } = await resolveLLMProvider(state.settings);
      const res = await provider.testConnection();
      state.keyValidated = res.ok;
      if (state.settings.provider_mode === "gemini_nano") {
        await refreshGeminiNanoStatus();
      }
      state.settingsTestResult = `${res.ok ? "OK" : "Error"}: ${res.message}`;
      testResultEl.textContent = state.settingsTestResult;
    });

    const backendInput = el("input", {
      type: "url",
      id: "s-backend-url",
      placeholder: "http://192.168.1.x:8765",
      value: s.companion_backend_url,
    });
    const commitBackendUrl = () => {
      const next = backendInput.value.trim();
      if (next !== state.settings.companion_backend_url) {
        state.settings.companion_backend_url = next;
        persistSettingsNow();
      }
    };
    flushBackendInput = () => {
      if (backendSaveDebounceTimer !== null) {
        window.clearTimeout(backendSaveDebounceTimer);
        backendSaveDebounceTimer = null;
      }
      commitBackendUrl();
    };
    backendInput.addEventListener("input", () => {
      if (backendSaveDebounceTimer !== null) {
        window.clearTimeout(backendSaveDebounceTimer);
      }
      backendSaveDebounceTimer = window.setTimeout(() => {
        backendSaveDebounceTimer = null;
        commitBackendUrl();
      }, 600);
    });
    backendInput.addEventListener("change", flushBackendInput);
    backendInput.addEventListener("blur", flushBackendInput);

    // Built-in Pixel Gemini Nano (AICore)
    let nanoFieldset: HTMLElement | null = null;
    if (showGeminiNanoOption) {
      const toggleNanoBtn = el("button", {
        type: "button",
        class: s.provider_mode === "gemini_nano" ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm",
        text: s.provider_mode === "gemini_nano" ? "Switch Off Gemini Nano" : "Use Gemini Nano",
      });
      toggleNanoBtn.addEventListener("click", () => {
        state.settings.provider_mode =
          s.provider_mode === "gemini_nano" ? "open_default" : "gemini_nano";
        persistSettingsNow();
        renderSettingsDialog();
        flashSaved();
      });

      const nanoCheckBtn = el("button", {
        type: "button",
        class: "btn btn-secondary btn-sm",
        disabled: state.geminiNanoBusy,
        text: state.geminiNanoBusy ? "Checking…" : "Check AICore Status",
      });
      nanoCheckBtn.addEventListener("click", async () => {
        state.geminiNanoBusy = true;
        state.geminiNanoDownloadText = "";
        renderSettingsDialog();
        const st = await refreshGeminiNanoStatus();
        state.geminiNanoBusy = false;
        renderSettingsDialog();
        const liveStatus = settingsDialog?.querySelector("#s-nano-status-msg");
        if (liveStatus) liveStatus.textContent = st.message;
      });

      const nanoDownloadBtn = el("button", {
        type: "button",
        class: "btn btn-primary btn-sm",
        disabled: state.geminiNanoBusy,
        hidden: state.geminiNanoStatus?.status !== "downloadable",
        text: "Download Gemini Nano",
      });
      nanoDownloadBtn.addEventListener("click", async () => {
        state.geminiNanoBusy = true;
        state.geminiNanoDownloadText = "Starting AICore model download…";
        renderSettingsDialog();
        try {
          const st = await downloadGeminiNanoModel((evt) => {
            if (evt.state === "started") {
              const mb = evt.bytesToDownload ? ` (${(evt.bytesToDownload / (1024 * 1024)).toFixed(0)} MB)` : "";
              state.geminiNanoDownloadText = `Downloading Gemini Nano${mb}…`;
            } else if (evt.state === "progress") {
              const dlMb = ((evt.totalBytesDownloaded || 0) / (1024 * 1024)).toFixed(1);
              const totMb = evt.bytesToDownload ? ` / ${(evt.bytesToDownload / (1024 * 1024)).toFixed(0)} MB` : "";
              state.geminiNanoDownloadText = `Downloaded ${dlMb} MB${totMb}…`;
            } else if (evt.state === "completed") {
              state.geminiNanoDownloadText = "Download complete! Gemini Nano is ready.";
            } else if (evt.state === "failed") {
              state.geminiNanoDownloadText = evt.message || "Download failed.";
            }
            const liveDl = settingsDialog?.querySelector("#s-nano-dl-msg");
            if (liveDl) liveDl.textContent = state.geminiNanoDownloadText;
          });
          state.geminiNanoStatus = st;
          state.geminiNanoDownloadText = st.message;
        } catch (err) {
          state.geminiNanoDownloadText = err instanceof Error ? err.message : String(err);
        } finally {
          state.geminiNanoBusy = false;
          renderSettingsDialog();
        }
      });

      const nanoStatus = state.geminiNanoStatus;
      const nanoBadgeText = nanoStatus
        ? `Status: ${nanoStatus.status.toUpperCase()}${nanoStatus.baseModelName ? ` · ${nanoStatus.baseModelName}` : ""}${nanoStatus.tokenLimit ? ` · ${nanoStatus.tokenLimit} tok` : ""}`
        : "Status: Not checked yet";

      nanoFieldset = el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Built-in Gemini Nano (Pixel 9+)" }),
        el("p", {
          class: "muted",
          text: "Uses Google's built-in AICore system AI on supported phones (Pixel 9, 10, 11+). Not available on Pixel 8 Pro.",
        }),
        el("span", {
          class: `pill${nanoStatus?.status === "available" ? " pill-ok" : " pill-warn"}`,
          text: nanoBadgeText,
        }),
        el("p", {
          id: "s-nano-status-msg",
          class: "muted",
          text: nanoStatus?.message || "Tap Check AICore Status to verify device support.",
        }),
        state.geminiNanoDownloadText
          ? el("p", {
              id: "s-nano-dl-msg",
              class: "muted",
              role: "status",
              text: state.geminiNanoDownloadText,
            })
          : null,
        el("div", { class: "row-wrap" }, [toggleNanoBtn, nanoCheckBtn, nanoDownloadBtn]),
      ]);
    }

    // Storage Policy (instant auto-save)
    const spAuto = el("input", {
      type: "radio",
      name: "storage_policy",
      value: "auto_delete",
      checked: s.storage_policy === "auto_delete",
    });
    const spKeep = el("input", {
      type: "radio",
      name: "storage_policy",
      value: "keep_local",
      checked: s.storage_policy === "keep_local",
    });
    const onPolicyChange = () => {
      state.settings.storage_policy = (spKeep.checked ? "keep_local" : "auto_delete") as StoragePolicy;
      persistSettingsNow();
    };
    spAuto.addEventListener("change", onPolicyChange);
    spKeep.addEventListener("change", onPolicyChange);

    const clearCacheBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: `Clear Cached Media (${cacheStats.formatted})`,
    });
    clearCacheBtn.addEventListener("click", async () => {
      const res = await clearAllCachedMedia();
      state.settingsTestResult = `Cleared ${res.removed} cached item(s).`;
      flashSaved("Cache cleared ✓");
      renderSettingsDialog();
    });

    body = el("div", { class: "dialog-body", role: "tabpanel", "aria-label": "Advanced settings" }, [
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Model Tiers & Diagnostics" }),
        el("div", { class: "field" }, [
          el("label", { for: "s-gemini-model", text: "Gemini model tier" }),
          geminiModelSelect,
        ]),
        el("div", { class: "field" }, [
          el("label", { for: "s-openai-model", text: "OpenAI model tier" }),
          openaiModelSelect,
        ]),
        el("div", { class: "row-wrap" }, [testBtn]),
        testResultEl,
      ]),
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Companion Backend (Optional)" }),
        el("p", {
          class: "muted",
          text: "Optional self-hosted desktop yt-dlp server URL. Auto-saves as you type.",
        }),
        el("div", { class: "field" }, [
          el("label", { for: "s-backend-url", text: "Backend URL" }),
          backendInput,
        ]),
      ]),
      nanoFieldset,
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Temporary Media Storage" }),
        el("label", { class: "radio-card" }, [
          spAuto,
          el("span", {}, [
            el("strong", { text: "Auto-Delete After Processing (Default)" }),
            el("p", { class: "muted", text: "Temporary video files are wiped after recipe extraction." }),
          ]),
        ]),
        el("label", { class: "radio-card" }, [
          spKeep,
          el("span", {}, [
            el("strong", { text: "Keep Local Copy" }),
            el("p", { class: "muted", text: "Retains cached media metadata until cleared." }),
          ]),
        ]),
        el("div", { class: "row-wrap" }, [clearCacheBtn]),
      ]),
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "App Info" }),
        el("p", {
          class: "muted settings-micro",
          text: `Version ${APP_VERSION} · Variant: ${BUILD_VARIANT} · Scheme: ${URL_SCHEME}://share?url=... · Keys: ${getSecureStorageBackendLabel()}`,
        }),
      ]),
    ]);
  }

  const footer = el("div", { class: "dialog-foot" }, [saveStatusEl, doneBtn]);

  settingsDialog.replaceChildren(
    el("div", { class: "dialog-head" }, [el("h2", { text: "Settings" }), closeBtn]),
    tabBar,
    body,
    footer
  );

  if (prevScrollTop > 0) {
    body.scrollTop = prevScrollTop;
  }
}

function openPdfDialog(rec: RecipeRecord): void {
  if (!pdfDialog) return;
  const closeBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "×", "aria-label": "Close PDF dialog" });
  closeBtn.addEventListener("click", () => pdfDialog?.close());

  const radioMulti = el("input", {
    type: "radio",
    name: "pdf_layout",
    value: "multipage",
    checked: true,
  });
  const radioCont = el("input", {
    type: "radio",
    name: "pdf_layout",
    value: "continuous",
  });

  const cbTranscript = el("input", { type: "checkbox", id: "m-pdf-transcript", checked: true });
  const cbThumb = el("input", { type: "checkbox", id: "m-pdf-thumb", checked: true });
  const cbNotes = el("input", { type: "checkbox", id: "m-pdf-notes", checked: true });

  const cancelBtn = el("button", { type: "button", class: "btn btn-secondary", text: "Cancel" });
  cancelBtn.addEventListener("click", () => pdfDialog?.close());

  const submitBtn = el("button", { type: "button", class: "btn btn-primary", text: "Download PDF" });
  submitBtn.addEventListener("click", async () => {
    const opts: PdfExportOptions = {
      layout: radioCont.checked ? "continuous" : "multipage",
      includeTranscript: cbTranscript.checked,
      includeThumbnail: cbThumb.checked,
      includeNotes: cbNotes.checked,
    };
    const jobName = rec.recipe?.title || rec.title || "TikTok Recipe";
    const backend = state.settings.companion_backend_url.trim().replace(/\/+$/, "");
    pdfDialog?.close();

    if (backend && rec.provider_mode === "companion_backend") {
      const qs = new URLSearchParams({
        layout: opts.layout,
        include_transcript: String(opts.includeTranscript),
        include_thumbnail: String(opts.includeThumbnail),
        include_notes: String(opts.includeNotes),
      });
      window.open(`${backend}/api/recipes/${encodeURIComponent(rec.id)}/pdf?${qs.toString()}`, "_blank");
      return;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        await NativePdfPrint.printHtml({
          html: buildPrintableRecipeHtml(rec, opts),
          jobName,
          layout: opts.layout,
        });
      } catch (err) {
        if (!isShareCancelError(err)) {
          showBanner(err instanceof Error ? err.message : "Could not export PDF.", true);
        }
      }
    } else {
      window.print();
    }
  });

  pdfDialog.replaceChildren(
    el("div", { class: "dialog-head" }, [el("h2", { text: "Save Recipe as PDF" }), closeBtn]),
    el("div", { class: "dialog-body" }, [
      el("fieldset", { class: "fieldset" }, [
        el("legend", { text: "Page layout" }),
        el("label", { class: "radio-card" }, [
          radioMulti,
          el("span", {}, [
            el("strong", { text: "Multipage (US Letter)" }),
            el("p", {
              class: "muted",
              text: "Smart pagination that keeps steps together for easy printing, with headers & page numbers.",
            }),
          ]),
        ]),
        el("label", { class: "radio-card" }, [
          radioCont,
          el("span", {}, [
            el("strong", { text: "Continuous (single scrolling page)" }),
            el("p", {
              class: "muted",
              text: "One tall seamless page with zero page breaks — ideal for phones, tablets, and digital cookbooks.",
            }),
          ]),
        ]),
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "check-line", for: "m-pdf-transcript" }, [
          cbTranscript,
          el("span", { text: "Include verbatim timestamped transcript" }),
        ]),
        el("label", { class: "check-line", for: "m-pdf-thumb" }, [
          cbThumb,
          el("span", { text: "Include video thumbnail" }),
        ]),
        el("label", { class: "check-line", for: "m-pdf-notes" }, [
          cbNotes,
          el("span", { text: "Include personal cooking notes" }),
        ]),
      ]),
      el("div", { class: "row-wrap", style: "justify-content: flex-end;" }, [cancelBtn, submitBtn]),
    ])
  );
  pdfDialog.showModal();
}

function render(): void {
  if (!settingsDialog) {
    settingsDialog = document.createElement("dialog");
    settingsDialog.setAttribute("aria-label", "Settings and BYOK");
  }
  if (!pdfDialog) {
    pdfDialog = document.createElement("dialog");
    pdfDialog.setAttribute("aria-label", "Save Recipe as PDF");
  }
  if (!editDialog) {
    editDialog = document.createElement("dialog");
    editDialog.setAttribute("aria-label", "Edit Recipe");
  }
  const shell = el("div", { class: "shell" }, [
    buildTopBar(),
    el("div", { class: "body-layout" }, [buildSidebar(), buildMainPane()]),
    buildMobileNav(),
    settingsDialog,
    pdfDialog,
    editDialog,
  ]);
  root.replaceChildren(shell);
}

async function boot(): Promise<void> {
  applyTheme(state.settings.theme_mode, state.settings.accent_preset);
  ensureToastRegion();
  setStorageErrorHandler((msg) => {
    state.lastError = msg;
    showToast(msg, { isError: true, durationMs: 6500 });
  });

  state.recipes = await initRecipeStorage();
  if (!state.activeId && state.recipes[0]) {
    state.activeId = state.recipes[0].id;
  }

  await refreshKeyState();

  // Handle shared URL via custom URL scheme (`tiktokrecipe://share?url=...`)
  const queryUrl = new URLSearchParams(window.location.search).get("url");
  if (queryUrl) handleIncomingSharedUrl(queryUrl);

  // Native Share Intent / iOS App Group handoff listener
  const nativeShared = await consumePendingNativeSharedUrl();
  if (nativeShared) handleIncomingSharedUrl(nativeShared);

  if (Capacitor.isNativePlatform()) {
    CapApp.addListener("appUrlOpen", (event) => {
      try {
        const parsed = new URL(event.url);
        const shared = parsed.searchParams.get("url") || event.url;
        handleIncomingSharedUrl(shared);
      } catch {
        handleIncomingSharedUrl(event.url);
      }
    });
  }

  render();
  // Non-blocking on-device model status checks on Android
  if (isLocalGemmaPlatformSupported()) {
    void refreshLocalGemmaStatus().then(() => {
      render();
      if (settingsDialog?.open) renderSettingsDialog();
    });
  }
  if (isGeminiNanoPlatformSupported()) {
    void refreshGeminiNanoStatus().then(() => {
      render();
      if (settingsDialog?.open) renderSettingsDialog();
    });
  }
  // Soft clipboard auto-detect prompt on launch
  checkClipboardForTikTokUrl();
}

boot();
