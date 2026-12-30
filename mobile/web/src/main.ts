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
    rec.recipe?.servings ? ["Servings", rec.recipe.servings] : null,
    rec.recipe?.prep_time ? ["Prep Time", rec.recipe.prep_time] : null,
    rec.recipe?.cook_time ? ["Cook Time", rec.recipe.cook_time] : null,
    rec.recipe?.total_time ? ["Total Time", rec.recipe.total_time] : null,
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
  loadIngredientChecks,
  loadRecipes,
  loadSettings,
  renderRecipeMarkdown,
  saveIngredientChecks,
  saveSettings,
  upsertRecipe,
} from "./storage";
import {
  extractTikTokUrlFromText,
  normalizeTikTokUrl,
  parseTranscriptSegments,
} from "./tiktokUrl";
import type {
  AccentPreset,
  MobileSettings,
  RecipeRecord,
  StoragePolicy,
  ThemeMode,
} from "./types";
import { el } from "./ui";

interface AppState {
  settings: MobileSettings;
  recipes: RecipeRecord[];
  activeId: string | null;
  pendingShareUrl: string | null;
  clipboardHintUrl: string | null;
  mobileView: "extract" | "library" | "recipe";
  hasKey: boolean;
  keySource: "vault" | "devKey" | "none";
  keyPreview: string;
  hasOpenAIKey: boolean;
  openaiKeyPreview: string;
  keyValidated: boolean;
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
  clipboardHintUrl: null,
  mobileView: "extract",
  hasKey: false,
  keySource: "none",
  keyPreview: "",
  hasOpenAIKey: false,
  openaiKeyPreview: "",
  keyValidated: false,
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
let urlInputRef: HTMLInputElement | null = null;
let manualTranscriptRef: HTMLTextAreaElement | null = null;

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

function showBanner(msg: string, isError = false): void {
  state.statusMessage = msg;
  state.lastError = isError ? msg : "";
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
    state.mobileView = "extract";
    window.scrollTo({ top: 0 });
  }
  startElapsedTimer();
  render();

  let normalized: { url: string; videoId: string | null; isShortLink: boolean };
  try {
    normalized = normalizeTikTokUrl(rawUrl);
  } catch (err) {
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
    if (found && found !== state.pendingShareUrl) {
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
    state.pendingShareUrl = norm.url;
    state.clipboardHintUrl = null;
    // Clear the previously displayed recipe & errors so the screen is ready for the new video
    state.activeId = null;
    state.lastError = "";
    state.statusMessage = "";
    state.statusProgress = 0;
    state.mobileView = "extract";
    render();
    if (urlInputRef) urlInputRef.value = norm.url;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    render();
  }
}

function openSettingsModal(): void {
  if (!settingsDialog) return;
  renderSettingsDialog();
  settingsDialog.showModal();
}

function buildTopBar(): HTMLElement {
  const hasFullAutoTranscribe =
    (state.settings.provider_mode === "gemini_byok" && state.hasKey) ||
    Boolean(state.settings.companion_backend_url.trim());
  const hasOpenAI = state.settings.provider_mode === "openai_byok" && state.hasOpenAIKey;

  const providerPill = hasFullAutoTranscribe
    ? el("button", {
        type: "button",
        class: "pill pill-ok",
        text: state.settings.companion_backend_url.trim()
          ? "Companion Backend"
          : `Gemini · ${state.settings.gemini_model}`,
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
          text: "Connect AI Key",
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

function buildSidebar(): HTMLElement {
  const search = el("input", {
    type: "search",
    placeholder: "Search recipes…",
    value: state.searchQuery,
    "aria-label": "Search saved recipes",
  });
  search.addEventListener("input", () => {
    state.searchQuery = search.value;
    renderLibraryItems(listContainer);
  });

  const listContainer = el("div", { class: "library-list", role: "list" });
  renderLibraryItems(listContainer);

  const cls = state.mobileView === "library" ? "sidebar mobile-open" : "sidebar";
  return el("aside", { class: cls, "aria-label": "Saved recipe library" }, [
    el("div", { class: "row-wrap" }, [
      el("strong", { text: `Library (${state.recipes.length})` }),
    ]),
    search,
    listContainer,
  ]);
}

function renderLibraryItems(container: HTMLElement): void {
  container.replaceChildren();
  const q = state.searchQuery.trim().toLowerCase();
  const items = state.recipes.filter((r) => {
    if (!q) return true;
    return [r.title, r.recipe?.title, r.uploader, r.source_url]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(q);
  });

  if (items.length === 0) {
    container.append(
      el("p", {
        class: "muted",
        text: "No saved recipes yet. Share a TikTok link or paste one in the URL bar.",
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
      rec.uploader ? `@${rec.uploader}` : "",
      rec.duration_string || "",
      rec.status,
    ].filter(Boolean);

    const btn = el(
      "button",
      {
        type: "button",
        role: "listitem",
        class: `library-item${rec.id === state.activeId ? " active" : ""}`,
      },
      [
        thumb,
        el("div", { class: "library-item-info" }, [
          el("strong", { text: rec.recipe?.title || rec.title || `Recipe ${rec.id}` }),
          el("span", { text: metaParts.join(" · ") }),
        ]),
      ]
    );
    btn.addEventListener("click", () => {
      state.activeId = rec.id;
      state.mobileView = "recipe";
      window.scrollTo({ top: 0 });
      render();
    });
    container.append(btn);
  }
}

function buildMainPane(): HTMLElement {
  const main = el("main", { class: "main-pane" });

  const hasFullAutoTranscribe =
    (state.settings.provider_mode === "gemini_byok" && state.hasKey) ||
    Boolean(state.settings.companion_backend_url.trim());
  const hasOpenAI = state.settings.provider_mode === "openai_byok" && state.hasOpenAIKey;

  // Pending Share Sheet Guard Banner (capability-aware!)
  if (state.pendingShareUrl) {
    const cancelBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Cancel" });
    cancelBtn.addEventListener("click", () => {
      state.pendingShareUrl = null;
      render();
    });

    if (hasFullAutoTranscribe) {
      const runBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Transcribe & Extract" });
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
      const addKeyBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Connect AI Key" });
      addKeyBtn.addEventListener("click", openSettingsModal);

      main.append(
        el("div", { class: "banner banner-share no-print", role: "status" }, [
          el("div", {}, [
            el("strong", { text: "Shared from TikTok: " }),
            el("span", { text: state.pendingShareUrl }),
            el("p", {
              class: "muted",
              text: hasOpenAI
                ? "Paste a transcript below to extract this recipe with OpenAI — or connect a free Google Gemini API key in Settings for automatic video transcription."
                : "Connect a free Google Gemini API key in Settings to automatically transcribe & extract this video, or paste a transcript below.",
            }),
          ]),
          el("div", { class: "row-wrap" }, [addKeyBtn, cancelBtn]),
        ])
      );
    }
  }

  // Clipboard Auto-Detect Prompt
  if (state.clipboardHintUrl && !state.pendingShareUrl) {
    const useBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Use Link" });
    useBtn.addEventListener("click", () => handleIncomingSharedUrl(state.clipboardHintUrl!));
    const dismissBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Dismiss" });
    dismissBtn.addEventListener("click", () => {
      state.clipboardHintUrl = null;
      render();
    });
    main.append(
      el("div", { class: "banner banner-info no-print" }, [
        el("span", { text: `TikTok link detected in clipboard: ${state.clipboardHintUrl}` }),
        el("div", { class: "row-wrap" }, [useBtn, dismissBtn]),
      ])
    );
  }

  // URL Input Card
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
        ? "Transcribe & Extract"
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
      el("strong", { text: "Add TikTok Recipe" }),
      el("span", {
        class: "muted",
        text: hasFullAutoTranscribe
          ? "Share directly from TikTok or paste a link to transcribe & extract automatically."
          : hasOpenAI
            ? "OpenAI mode: paste a transcript below to extract, or connect Gemini for auto-transcription."
            : "Connect a free Google Gemini key or OpenAI key in Settings to unlock AI extraction.",
      }),
    ]),
    form,
  ]);

  if (!hasFullAutoTranscribe) {
    const quickTrArea = el("textarea", {
      rows: 4,
      placeholder: "Paste a recipe transcript here (optional timestamps like [00:12] …)",
      "aria-label": "Paste recipe transcript",
    });
    const freeExtractBtn = el("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      disabled: state.statusBusy,
      text: hasOpenAI ? "Extract Recipe with OpenAI" : "Organize Transcript Locally",
    });
    freeExtractBtn.addEventListener("click", () => {
      const targetUrl = urlInput.value.trim() || state.pendingShareUrl || "https://www.tiktok.com/";
      processTikTokUrl(targetUrl, quickTrArea.value);
    });
    const unlockBtn = el("button", {
      type: "button",
      class: "btn btn-secondary btn-sm",
      text: "Open AI Setup (Settings)",
    });
    unlockBtn.addEventListener("click", openSettingsModal);

    urlCard.append(
      el("div", { class: "banner banner-info" }, [
        el("span", {
          text: hasOpenAI
            ? "OpenAI extracts ingredients & steps from transcripts. Add a free Google Gemini API key in Settings for automatic TikTok video transcription."
            : "Add a free Google Gemini API key (full video transcription + recipe) or an OpenAI API key (transcript → recipe) in Settings.",
        }),
        unlockBtn,
      ]),
      el("div", { class: "field" }, [
        el("label", { text: "Transcript" }),
        quickTrArea,
        freeExtractBtn,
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
        el("div", { class: "progress-track", role: "progressbar", "aria-valuenow": String(pct), "aria-valuemin": "0", "aria-valuemax": "100" }, [
          fill,
        ]),
      ])
    );
  }
  if (state.lastError) {
    urlCard.append(el("div", { class: "banner banner-error", role: "alert", text: state.lastError }));
  }

  main.append(urlCard);

  // Active Recipe Workbench
  const active = state.recipes.find((r) => r.id === state.activeId) ?? null;
  if (active && (state.mobileView !== "library" || window.innerWidth >= 820)) {
    main.append(buildWorkbench(active));
  } else if (state.statusBusy) {
    main.append(
      el("section", { class: "card" }, [
        el("h2", { class: "recipe-title", text: "Working on your new recipe…" }),
        el("p", {
          class: "muted",
          text: "Streaming the TikTok video, generating a verbatim timestamped transcript, and building your recipe card.",
        }),
      ])
    );
  } else if (state.pendingShareUrl) {
    main.append(
      el("section", { class: "card" }, [
        el("h2", { class: "recipe-title", text: "New TikTok link ready" }),
        el("p", {
          class: "muted",
          text: "Tap Process Now above to transcribe and extract this recipe, or edit the URL first.",
        }),
      ])
    );
  } else if (!active) {
    main.append(
      el("section", { class: "card" }, [
        el("h2", { class: "recipe-title", text: "Ready to cook — no account or API key required" }),
        el("p", {
          class: "muted",
          text: "No ads, no subscriptions beyond the $0.99 purchase. Open Settings to connect your own free Google Gemini API key (recommended — automatic TikTok video transcription) or OpenAI / ChatGPT API key (transcript → recipe), stored encrypted in Android Keystore / iOS Keychain.",
        }),
      ])
    );
  }

  return main;
}

function buildWorkbench(rec: RecipeRecord): HTMLElement {
  const wrap = el("div", { class: "workbench-wrap" });
  const grid = el("div", { class: "workbench-grid" });

  // Left: Recipe card
  const left = el("section", { class: "card" });
  const shareMdBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Share / Copy" });
  shareMdBtn.addEventListener("click", async () => {
    const md = renderRecipeMarkdown(rec);
    try {
      if (Capacitor.isNativePlatform()) {
        await Share.share({ title: rec.recipe?.title || rec.title, text: md });
      } else {
        await navigator.clipboard.writeText(md);
        showBanner("Recipe Markdown copied to clipboard.");
      }
    } catch (err) {
      // User dismissed/canceled the native share sheet — do NOT show an error!
      if (isShareCancelError(err)) {
        return;
      }
      // Genuine share error: gracefully copy to clipboard instead
      try {
        if (Capacitor.isNativePlatform()) {
          await Clipboard.write({ string: md });
        } else {
          await navigator.clipboard.writeText(md);
        }
        showBanner("Recipe Markdown copied to clipboard.");
      } catch {
        showBanner("Could not share or copy recipe.", true);
      }
    }
  });

  const printBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Print / PDF" });
  printBtn.addEventListener("click", () => openPdfDialog(rec));

  const delBtn = el("button", { type: "button", class: "btn btn-danger btn-sm", text: "Delete" });
  delBtn.addEventListener("click", () => {
    state.recipes = deleteRecipeById(rec.id);
    state.activeId = state.recipes[0]?.id ?? null;
    state.mobileView = "library";
    render();
  });

  const statusRow = el("div", { class: "recipe-status-row" }, [
    el("span", { class: `pill${rec.status === "complete" ? " pill-ok" : ""}`, text: rec.status }),
    rec.token_usage
      ? el("span", {
          class: "pill",
          text: rec.token_usage.is_local_free
            ? "0 cloud tokens"
            : `${(rec.token_usage.total_tokens / 1000).toFixed(1)}k tokens`,
        })
      : null,
    rec.uploader ? el("span", { class: "muted", text: `@${rec.uploader}` }) : null,
    rec.duration_string ? el("span", { class: "muted", text: rec.duration_string }) : null,
  ]);

  const titleBlock = el("div", {}, [
    el("h2", { class: "recipe-title", text: rec.recipe?.title || rec.title }),
    rec.recipe?.description ? el("p", { class: "muted", text: rec.recipe.description }) : null,
  ]);

  const heroRow = rec.thumbnail_url
    ? el("div", { class: "recipe-hero-row" }, [
        titleBlock,
        el("img", { class: "recipe-hero-thumb", src: rec.thumbnail_url, alt: "" }),
      ])
    : titleBlock;

  const actionBar = el("div", { class: "recipe-action-grid no-print" }, [
    shareMdBtn,
    printBtn,
    delBtn,
  ]);

  left.append(statusRow, heroRow, actionBar);

  const stats = [
    rec.recipe?.servings ? `Servings: ${rec.recipe.servings}` : "",
    rec.recipe?.prep_time ? `Prep: ${rec.recipe.prep_time}` : "",
    rec.recipe?.cook_time ? `Cook: ${rec.recipe.cook_time}` : "",
    rec.recipe?.total_time ? `Total: ${rec.recipe.total_time}` : "",
  ].filter(Boolean);
  if (stats.length > 0) {
    left.append(
      el(
        "div",
        { class: "stats-row" },
        stats.map((s) => el("span", { class: "stat-chip", text: s }))
      )
    );
  }

  if (rec.recipe && rec.recipe.ingredients.length > 0) {
    const checks = loadIngredientChecks(rec.id);
    const list = el("ul", { class: "ingredient-list" });
    rec.recipe.ingredients.forEach((ing, idx) => {
      const key = `${idx}-${ing.item}`;
      const cb = el("input", { type: "checkbox", id: `ing-${rec.id}-${idx}` });
      cb.checked = Boolean(checks[key]);
      cb.addEventListener("change", () => {
        const next = loadIngredientChecks(rec.id);
        next[key] = cb.checked;
        saveIngredientChecks(rec.id, next);
      });
      const text = [ing.quantity, ing.unit, ing.item].filter(Boolean).join(" ");
      list.append(
        el("li", {}, [
          el("label", { for: cb.id }, [
            cb,
            el("span", { text: ing.notes ? `${text} (${ing.notes})` : text }),
          ]),
        ])
      );
    });
    left.append(el("h3", { class: "section-heading", text: "Ingredients" }), list);
  }

  if (rec.recipe && rec.recipe.steps.length > 0) {
    const ol = el("ol", { class: "steps-list" });
    for (const step of rec.recipe.steps) {
      ol.append(
        el("li", { class: "step-card" }, [
          el("span", { class: "step-num", text: String(step.step_number) }),
          el("div", {}, [
            el("strong", {
              text: [step.title, step.duration, step.timestamp ? `[${step.timestamp}]` : ""]
                .filter(Boolean)
                .join(" · "),
            }),
            el("p", { text: step.instruction }),
          ]),
        ])
      );
    }
    left.append(el("h3", { class: "section-heading", text: "Step-by-Step Instructions" }), ol);
  } else {
    left.append(
      el("div", { class: "banner banner-info" }, [
        el("span", {
          text: "Paste a transcript in the right panel (or connect a Companion Backend / BYOK key) to extract structured ingredients and steps.",
        }),
      ])
    );
  }

  // Right: Transcript & Manual Entry
  const right = el("section", { class: "card" }, [
    el("h3", { class: "section-heading", text: "Verbatim Transcript" }),
    el("p", { class: "muted", text: `Source: ${rec.source_url}` }),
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
    right.append(box);
  } else if (rec.transcript_raw) {
    right.append(el("p", { text: rec.transcript_raw }));
  }

  const trArea = el("textarea", {
    rows: 5,
    placeholder: "Paste verbatim transcript here (optional timestamps like [00:12] …)",
    "aria-label": "Paste or edit verbatim transcript",
  });
  trArea.value = rec.transcript_raw;
  manualTranscriptRef = trArea;

  const extractBtn = el("button", {
    type: "button",
    class: "btn btn-primary btn-sm",
    text: "Extract Recipe from Transcript",
  });
  extractBtn.addEventListener("click", () => {
    processTikTokUrl(rec.source_url, manualTranscriptRef?.value || "");
  });

  const notesArea = el("textarea", {
    rows: 3,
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
    showBanner("Personal notes saved.");
  });

  right.append(
    el("div", { class: "field no-print" }, [
      el("label", { text: "Manual / Editable Transcript" }),
      trArea,
      extractBtn,
    ]),
    el("div", { class: "field no-print" }, [
      el("label", { text: "Personal Cooking Notes" }),
      notesArea,
      saveNotesBtn,
    ])
  );

  grid.append(left, right);
  wrap.append(grid);
  return wrap;
}

function buildMobileNav(): HTMLElement {
  const mkBtn = (label: string, view: AppState["mobileView"]) => {
    const b = el("button", {
      type: "button",
      text: label,
      "aria-current": state.mobileView === view ? "page" : undefined,
    });
    b.addEventListener("click", () => {
      state.mobileView = view;
      render();
    });
    return b;
  };
  return el("nav", { class: "mobile-nav no-print", "aria-label": "Primary navigation" }, [
    mkBtn("Extract", "extract"),
    mkBtn("Recipe", "recipe"),
    mkBtn(`Library (${state.recipes.length})`, "library"),
  ]);
}

function renderSettingsDialog(): void {
  if (!settingsDialog) return;
  const cacheStats = getCachedMediaStats();
  const s = state.settings;

  const closeBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Close" });
  closeBtn.addEventListener("click", () => settingsDialog?.close());

  // 1. Appearance (Theme + Accent)
  const themeSelect = el("select", { id: "s-theme" }, [
    el("option", { value: "system", text: "System Default" }),
    el("option", { value: "light", text: "Light" }),
    el("option", { value: "dark", text: "Dark" }),
    el("option", { value: "kitchen", text: "High-Contrast / Kitchen Mode" }),
  ]);
  themeSelect.value = s.theme_mode;
  themeSelect.addEventListener("change", () => {
    state.settings.theme_mode = themeSelect.value as ThemeMode;
    saveSettings(state.settings);
    applyTheme(state.settings.theme_mode, state.settings.accent_preset);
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
      saveSettings(state.settings);
      applyTheme(state.settings.theme_mode, state.settings.accent_preset);
      renderSettingsDialog();
    });
    accentRow.append(sw);
  }

  // 2. AI Provider Setup (Google Gemini Free Tier Key or OpenAI / ChatGPT API Key)
  const modeGemini = el("input", {
    type: "radio",
    name: "provider_mode",
    value: "gemini_byok",
    checked: s.provider_mode === "gemini_byok",
  });
  const modeOpenAI = el("input", {
    type: "radio",
    name: "provider_mode",
    value: "openai_byok",
    checked: s.provider_mode === "openai_byok",
  });
  const modeNone = el("input", {
    type: "radio",
    name: "provider_mode",
    value: "open_default",
    checked: s.provider_mode === "open_default",
  });

  const geminiKeyInput = el("input", {
    type: "password",
    id: "s-gemini-key",
    placeholder: state.hasKey
      ? `Saved (${state.keyPreview}) — enter new key to replace`
      : "Paste free Gemini API key from Google AI Studio",
    autocomplete: "new-password",
  });
  const geminiModelSelect = el(
    "select",
    { id: "s-gemini-model", disabled: !state.hasKey },
    GEMINI_MODELS.map((m) => el("option", { value: m.id, text: m.label }))
  );
  geminiModelSelect.value = s.gemini_model;

  const openaiKeyInput = el("input", {
    type: "password",
    id: "s-openai-key",
    placeholder: state.hasOpenAIKey
      ? `Saved (${state.openaiKeyPreview}) — enter new key to replace`
      : "Paste OpenAI API key (sk-…)",
    autocomplete: "new-password",
  });
  const openaiModelSelect = el(
    "select",
    { id: "s-openai-model", disabled: !state.hasOpenAIKey },
    OPENAI_MODELS.map((m) => el("option", { value: m.id, text: m.label }))
  );
  openaiModelSelect.value = s.openai_model;

  const testResult = el("p", { class: "muted", role: "status" });

  const getGeminiBtn = el("a", {
    class: "btn btn-secondary btn-sm",
    href: "https://aistudio.google.com/apikey",
    target: "_blank",
    rel: "noopener noreferrer",
    text: "Get Free Gemini Key ↗",
  });
  const saveGeminiBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Save Gemini Key" });
  saveGeminiBtn.addEventListener("click", async () => {
    const val = geminiKeyInput.value.trim();
    if (!val) return;
    await setGeminiApiKey(val);
    state.settings.provider_mode = "gemini_byok";
    saveSettings(state.settings);
    await refreshKeyState();
    testResult.textContent = `Gemini key saved in ${getSecureStorageBackendLabel()}.`;
    geminiKeyInput.value = "";
    renderSettingsDialog();
  });
  const clearGeminiBtn = el("button", {
    type: "button",
    class: "btn btn-danger btn-sm",
    text: "Clear Gemini Key",
    hidden: !state.hasKey,
  });
  clearGeminiBtn.addEventListener("click", async () => {
    await clearGeminiApiKey();
    await refreshKeyState();
    if (state.settings.provider_mode === "gemini_byok") {
      state.settings.provider_mode = state.hasOpenAIKey ? "openai_byok" : "open_default";
      saveSettings(state.settings);
    }
    renderSettingsDialog();
    render();
  });

  const getOpenAIBtn = el("a", {
    class: "btn btn-secondary btn-sm",
    href: "https://platform.openai.com/api-keys",
    target: "_blank",
    rel: "noopener noreferrer",
    text: "Get OpenAI Key ↗",
  });
  const saveOpenAIBtn = el("button", { type: "button", class: "btn btn-primary btn-sm", text: "Save OpenAI Key" });
  saveOpenAIBtn.addEventListener("click", async () => {
    const val = openaiKeyInput.value.trim();
    if (!val) return;
    await setOpenAIApiKey(val);
    state.settings.provider_mode = "openai_byok";
    saveSettings(state.settings);
    await refreshKeyState();
    testResult.textContent = `OpenAI key saved in ${getSecureStorageBackendLabel()}.`;
    openaiKeyInput.value = "";
    renderSettingsDialog();
  });
  const clearOpenAIBtn = el("button", {
    type: "button",
    class: "btn btn-danger btn-sm",
    text: "Clear OpenAI Key",
    hidden: !state.hasOpenAIKey,
  });
  clearOpenAIBtn.addEventListener("click", async () => {
    await clearOpenAIApiKey();
    await refreshKeyState();
    if (state.settings.provider_mode === "openai_byok") {
      state.settings.provider_mode = state.hasKey ? "gemini_byok" : "open_default";
      saveSettings(state.settings);
    }
    renderSettingsDialog();
    render();
  });

  const testBtn = el("button", { type: "button", class: "btn btn-secondary btn-sm", text: "Test Active Provider" });
  testBtn.addEventListener("click", async () => {
    testResult.textContent = "Testing connection…";
    if (geminiKeyInput.value.trim()) {
      await setGeminiApiKey(geminiKeyInput.value.trim());
      state.settings.provider_mode = "gemini_byok";
      await refreshKeyState();
    } else if (openaiKeyInput.value.trim()) {
      await setOpenAIApiKey(openaiKeyInput.value.trim());
      state.settings.provider_mode = "openai_byok";
      await refreshKeyState();
    }
    const { provider } = await resolveLLMProvider(state.settings);
    const res = await provider.testConnection();
    state.keyValidated = res.ok;
    testResult.textContent = `${res.ok ? "OK" : "Error"}: ${res.message}`;
  });

  const backendInput = el("input", {
    type: "url",
    placeholder: "http://192.168.1.x:8765 (optional desktop Companion Backend)",
    value: s.companion_backend_url,
  });

  // 3. Storage Policy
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

  const clearCacheBtn = el("button", {
    type: "button",
    class: "btn btn-secondary btn-sm",
    text: `Clear Cached Media (${cacheStats.formatted})`,
  });
  clearCacheBtn.addEventListener("click", async () => {
    const res = await clearAllCachedMedia();
    testResult.textContent = `Cleared ${res.removed} cached item(s).`;
    renderSettingsDialog();
  });

  const saveSettingsBtn = el("button", { type: "button", class: "btn btn-primary", text: "Save Settings" });
  saveSettingsBtn.addEventListener("click", () => {
    state.settings.provider_mode = modeGemini.checked
      ? "gemini_byok"
      : modeOpenAI.checked
        ? "openai_byok"
        : "open_default";
    state.settings.gemini_model = geminiModelSelect.value;
    state.settings.openai_model = openaiModelSelect.value;
    state.settings.companion_backend_url = backendInput.value.trim();
    state.settings.storage_policy = (spKeep.checked ? "keep_local" : "auto_delete") as StoragePolicy;
    saveSettings(state.settings);
    settingsDialog?.close();
    render();
  });

  const body = el("div", { class: "dialog-body" }, [
    el("fieldset", { class: "fieldset" }, [
      el("legend", { text: "Appearance & Kitchen Mode" }),
      el("div", { class: "field" }, [
        el("label", { for: "s-theme", text: "Theme" }),
        themeSelect,
      ]),
      el("div", { class: "field" }, [
        el("label", { text: "Accent preset" }),
        accentRow,
      ]),
    ]),
    el("fieldset", { class: "fieldset" }, [
      el("legend", { text: "AI Account & API Keys" }),
      el("p", {
        class: "muted",
        text: "Consumer Google/ChatGPT logins cannot directly power free-tier API calls in third-party apps. Grab your personal API key in one tap below — keys are stored encrypted in " +
          getSecureStorageBackendLabel() +
          ".",
      }),
      el("label", { class: "radio-card" }, [
        modeGemini,
        el("span", {}, [
          el("strong", { text: "Google Gemini (Recommended · Free Tier Available)" }),
          el("p", {
            class: "muted",
            text: "Full automatic TikTok video transcription + recipe extraction using your free Google AI Studio key.",
          }),
        ]),
      ]),
      el("label", { class: "radio-card" }, [
        modeOpenAI,
        el("span", {}, [
          el("strong", { text: "OpenAI / ChatGPT (API Key)" }),
          el("p", {
            class: "muted",
            text: "Extracts structured recipes from pasted transcripts using your OpenAI API key.",
          }),
        ]),
      ]),
      el("label", { class: "radio-card" }, [
        modeNone,
        el("span", {}, [
          el("strong", { text: "No Key Yet (On-Device Draft Only)" }),
          el("p", {
            class: "muted",
            text: "Save TikTok links and organize pasted transcripts locally with zero external API calls.",
          }),
        ]),
      ]),
      el("div", { class: "field" }, [
        el("label", { for: "s-gemini-key", text: "Google Gemini API Key" }),
        geminiKeyInput,
        el("div", { class: "row-wrap" }, [getGeminiBtn, saveGeminiBtn, clearGeminiBtn]),
      ]),
      el("div", { class: "field" }, [
        el("label", { for: "s-gemini-model", text: "Gemini model tier" }),
        geminiModelSelect,
      ]),
      el("div", { class: "field" }, [
        el("label", { for: "s-openai-key", text: "OpenAI (ChatGPT) API Key" }),
        openaiKeyInput,
        el("div", { class: "row-wrap" }, [getOpenAIBtn, saveOpenAIBtn, clearOpenAIBtn]),
      ]),
      el("div", { class: "field" }, [
        el("label", { for: "s-openai-model", text: "OpenAI model tier" }),
        openaiModelSelect,
      ]),
      el("div", { class: "row-wrap" }, [testBtn]),
      testResult,
      el("div", { class: "field" }, [
        el("label", { text: "Optional Companion Backend URL (for desktop yt-dlp)" }),
        backendInput,
      ]),
    ]),
    el("fieldset", { class: "fieldset" }, [
      el("legend", { text: "Storage Policy (Streaming-First)" }),
      el("label", { class: "radio-card" }, [
        spAuto,
        el("span", {}, [
          el("strong", { text: "Auto-Delete After Processing (Default)" }),
          el("p", { class: "muted", text: "Temporary media is wiped in a finally block after recipe extraction." }),
        ]),
      ]),
      el("label", { class: "radio-card" }, [
        spKeep,
        el("span", {}, [
          el("strong", { text: "Keep Local Copy" }),
          el("p", { class: "muted", text: "Retains cached media metadata on device until cleared." }),
        ]),
      ]),
      clearCacheBtn,
    ]),
    el("p", {
      class: "muted",
      text: `Build variant: ${BUILD_VARIANT} · URL scheme: ${URL_SCHEME}://share?url=... · $0.99 paid app (no ads, no paywalled core features).`,
    }),
    saveSettingsBtn,
  ]);

  settingsDialog.replaceChildren(
    el("div", { class: "dialog-head" }, [el("h2", { text: "Settings & BYOK" }), closeBtn]),
    body
  );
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
  const shell = el("div", { class: "shell" }, [
    buildTopBar(),
    el("div", { class: "body-layout" }, [buildSidebar(), buildMainPane()]),
    buildMobileNav(),
    settingsDialog,
    pdfDialog,
  ]);
  root.replaceChildren(shell);
}

async function boot(): Promise<void> {
  applyTheme(state.settings.theme_mode, state.settings.accent_preset);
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
  // Soft clipboard auto-detect prompt on launch
  checkClipboardForTikTokUrl();
}

boot();
