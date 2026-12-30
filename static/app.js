// TikTok Recipe Studio — Frontend ES Module
// Uses strict DOM creation APIs (textContent / createElement) — zero innerHTML.

const DEFAULT_PROMPT =
  "Provide a verbatim transcript of this video with timestamps. Do not summarize or paraphrase.";
const SAMPLE_URL = "https://www.tiktok.com/@saltycocina/video/6980069570233027846";

const STAGE_LABELS = {
  queued: "Queued",
  validating: "Validating link",
  downloading: "Saving TikTok video locally",
  uploading_to_ai: "Uploading video to Gemini",
  transcribing: "Transcribing verbatim with timestamps",
  extracting_recipe: "Extracting ingredients & steps",
  saving: "Saving recipe card",
  completed: "Complete",
  failed: "Failed",
};

const state = {
  settings: null,
  recipes: [],
  activeRecipeId: null,
  activeRecipe: null,
  searchQuery: "",
  activePollTimer: null,
  clearGeminiKey: false,
  clearOpenAIKey: false,
  clearUploadedCookies: false,
};

// Element references
const el = {
  aiStatusPill: document.getElementById("ai-status-pill"),
  aiStatusText: document.getElementById("ai-status-text"),
  libraryCount: document.getElementById("library-count"),
  librarySearch: document.getElementById("library-search"),
  librarySearchForm: document.getElementById("library-search-form"),
  recipeList: document.getElementById("recipe-list"),
  ingestForm: document.getElementById("ingest-form"),
  urlInput: document.getElementById("tiktok-url-input"),
  urlError: document.getElementById("url-error"),
  processBtn: document.getElementById("process-btn"),
  downloadOnlyBtn: document.getElementById("download-only-btn"),
  loadSampleBtn: document.getElementById("load-sample-btn"),
  jobPanel: document.getElementById("job-panel"),
  jobStageLabel: document.getElementById("job-stage-label"),
  jobPercent: document.getElementById("job-percent"),
  jobProgress: document.getElementById("job-progress"),
  jobMessage: document.getElementById("job-message"),
  jobError: document.getElementById("job-error"),
  welcomeState: document.getElementById("welcome-state"),
  recipeView: document.getElementById("recipe-view"),
  recipeVideo: document.getElementById("recipe-video"),
  metaCreator: document.getElementById("meta-creator"),
  metaDuration: document.getElementById("meta-duration"),
  metaFilesize: document.getElementById("meta-filesize"),
  metaTokens: document.getElementById("meta-tokens"),
  metaCaption: document.getElementById("meta-caption"),
  metaSourceLink: document.getElementById("meta-source-link"),
  metaStatusBadge: document.getElementById("meta-status-badge"),
  rerunAiBtn: document.getElementById("rerun-ai-btn"),
  extractOnlyBtn: document.getElementById("extract-only-btn"),
  savePdfBtn: document.getElementById("save-pdf-btn"),
  copyMdBtn: document.getElementById("copy-md-btn"),
  downloadMdLink: document.getElementById("download-md-link"),
  printBtn: document.getElementById("print-btn"),
  deleteRecipeBtn: document.getElementById("delete-recipe-btn"),
  aiMissingBanner: document.getElementById("ai-missing-banner"),
  recipeErrorBanner: document.getElementById("recipe-error-banner"),
  recipeContent: document.getElementById("recipe-content"),
  usedPromptText: document.getElementById("used-prompt-text"),
  copyTranscriptBtn: document.getElementById("copy-transcript-btn"),
  toggleEditTranscriptBtn: document.getElementById("toggle-edit-transcript-btn"),
  transcriptSegments: document.getElementById("transcript-segments"),
  manualTranscriptForm: document.getElementById("manual-transcript-form"),
  manualTranscriptInput: document.getElementById("manual-transcript-input"),
  cancelEditTranscriptBtn: document.getElementById("cancel-edit-transcript-btn"),
  notesForm: document.getElementById("notes-form"),
  recipeNotesInput: document.getElementById("recipe-notes-input"),
  markdownPreview: document.getElementById("markdown-preview"),
  settingsDialog: document.getElementById("settings-dialog"),
  settingsForm: document.getElementById("settings-form"),
  transcriptionProvider: document.getElementById("transcription-provider"),
  recipeProvider: document.getElementById("recipe-provider"),
  whisperLocalFields: document.getElementById("whisper-local-fields"),
  localWhisperModel: document.getElementById("local-whisper-model"),
  whisperStatusText: document.getElementById("whisper-status-text"),
  ollamaLocalFields: document.getElementById("ollama-local-fields"),
  ollamaBaseUrl: document.getElementById("ollama-base-url"),
  ollamaModel: document.getElementById("ollama-model"),
  ollamaModelOptions: document.getElementById("ollama-model-options"),
  ollamaStatusText: document.getElementById("ollama-status-text"),
  refreshLocalAiBtn: document.getElementById("refresh-local-ai-btn"),
  geminiProviderFields: document.getElementById("gemini-provider-fields"),
  openaiProviderFields: document.getElementById("openai-provider-fields"),
  openaiApiKey: document.getElementById("openai-api-key"),
  clearOpenAIKeyBtn: document.getElementById("clear-openai-key-btn"),
  openaiKeyHelp: document.getElementById("openai-key-help"),
  openaiModel: document.getElementById("openai-model"),
  testOpenAIBtn: document.getElementById("test-openai-btn"),
  openaiTestResult: document.getElementById("openai-test-result"),
  geminiApiKey: document.getElementById("gemini-api-key"),
  toggleKeyBtn: document.getElementById("toggle-key-btn"),
  clearKeyBtn: document.getElementById("clear-key-btn"),
  geminiKeyHelp: document.getElementById("gemini-key-help"),
  geminiModel: document.getElementById("gemini-model"),
  testGeminiBtn: document.getElementById("test-gemini-btn"),
  geminiTestResult: document.getElementById("gemini-test-result"),
  transcriptPrompt: document.getElementById("transcript-prompt"),
  resetPromptBtn: document.getElementById("reset-prompt-btn"),
  includeCaptionContext: document.getElementById("include-caption-context"),
  browserCookieFields: document.getElementById("browser-cookie-fields"),
  fileCookieFields: document.getElementById("file-cookie-fields"),
  tiktokBrowser: document.getElementById("tiktok-browser"),
  tiktokCookiesFilePath: document.getElementById("tiktok-cookies-file-path"),
  tiktokCookiesContent: document.getElementById("tiktok-cookies-content"),
  uploadedCookiesStatus: document.getElementById("uploaded-cookies-status"),
  clearCookiesBtn: document.getElementById("clear-cookies-btn"),
  tiktokUsername: document.getElementById("tiktok-username"),
  autoTranscribe: document.getElementById("auto-transcribe"),
  saveAudioCopy: document.getElementById("save-audio-copy"),
  envStatus: document.getElementById("env-status"),
  pdfDialog: document.getElementById("pdf-dialog"),
  pdfForm: document.getElementById("pdf-form"),
  pdfIncludeTranscript: document.getElementById("pdf-include-transcript"),
  pdfIncludeThumbnail: document.getElementById("pdf-include-thumbnail"),
  pdfIncludeNotes: document.getElementById("pdf-include-notes"),
  deleteDialog: document.getElementById("delete-dialog"),
  toastRegion: document.getElementById("toast-region"),
  ariaAnnouncer: document.getElementById("aria-announcer"),
};

// Polyfill fallback for browsers without <dialog closedby="any"> (e.g., Safari)
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dialog)) dialog.close();
    });
  }
}

// Fallback for browsers without Invoker Commands (`commandfor` / `command`)
if (!("commandForElement" in HTMLButtonElement.prototype)) {
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button[command][commandfor]");
    if (!btn) return;
    const target = document.getElementById(btn.getAttribute("commandfor"));
    if (!target) return;
    const cmd = btn.getAttribute("command");
    if (cmd === "show-modal" && typeof target.showModal === "function") target.showModal();
    if (cmd === "close" && typeof target.close === "function") target.close();
  });
}

function makeEl(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = String(value);
    else if (key === "dataset") {
      for (const [dk, dv] of Object.entries(value)) node.dataset[dk] = String(dv);
    } else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child == null) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function announce(message) {
  if (typeof document.ariaNotify === "function") {
    document.ariaNotify(message);
  } else {
    el.ariaAnnouncer.textContent = "";
    requestAnimationFrame(() => {
      el.ariaAnnouncer.textContent = message;
    });
  }
}

function showToast(message, variant = "info", timeoutMs = 4500) {
  if (el.settingsDialog.open || el.deleteDialog.open) {
    announce(message);
    return;
  }
  const toast = makeEl("div", {
    class: `toast toast-${variant}`,
    popover: "manual",
  });
  const textSpan = makeEl("span", { text: message });
  const closeBtn = makeEl("button", {
    type: "button",
    class: "link-btn",
    text: "Dismiss",
  });
  let timer = null;
  const removeToast = () => {
    clearTimeout(timer);
    try {
      if (toast.matches(":popover-open")) toast.hidePopover();
    } catch {
      // ignore
    }
    toast.remove();
  };
  closeBtn.addEventListener("click", removeToast);
  toast.append(textSpan, closeBtn);
  el.toastRegion.append(toast);
  try {
    if (typeof toast.showPopover === "function") toast.showPopover();
  } catch {
    // fallback if popover unsupported
  }
  announce(message);
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      if (!toast.contains(document.activeElement)) removeToast();
    }, timeoutMs);
  }
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body && body.detail) detail = body.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return res.json();
  return res.text();
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function timestampToSeconds(ts) {
  const cleaned = String(ts || "").trim().replace(/[[\]()]/g, "");
  const parts = cleaned.split(":").map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function seekVideo(seconds) {
  if (!el.recipeVideo || !el.recipeVideo.src) return;
  try {
    el.recipeVideo.currentTime = Math.max(0, seconds);
    el.recipeVideo.play().catch(() => {});
  } catch {
    // ignore
  }
}

function loadCheckedMap(recipeId) {
  try {
    const raw = localStorage.getItem(`recipe-checks-${recipeId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveCheckedMap(recipeId, map) {
  try {
    localStorage.setItem(`recipe-checks-${recipeId}`, JSON.stringify(map));
  } catch {
    // ignore
  }
}

// Settings
function updateCookieModeVisibility() {
  const checked = el.settingsForm.querySelector('input[name="tiktok_cookie_mode"]:checked');
  const mode = checked ? checked.value : "none";
  el.browserCookieFields.hidden = mode !== "browser";
  el.fileCookieFields.hidden = mode !== "cookies_file";
}

function updateProviderVisibility() {
  const tr = el.transcriptionProvider.value;
  const rp = el.recipeProvider.value;
  const needsGemini = tr === "gemini" || rp === "gemini";
  el.geminiProviderFields.hidden = !needsGemini;
  el.openaiProviderFields.hidden = rp !== "openai";
  el.whisperLocalFields.hidden = tr !== "whisper_local";
  el.ollamaLocalFields.hidden = rp !== "ollama";
}

async function refreshLocalAiStatus() {
  try {
    const info = await apiFetch("/api/local-ai/status");
    if (info.whisper.available) {
      el.whisperStatusText.textContent = `Ready (${info.whisper.backend} installed). Zero API key or cloud tokens.`;
    } else {
      el.whisperStatusText.textContent = `Not installed yet. Run in terminal: .venv/bin/${info.whisper.install_hint}`;
    }

    el.ollamaModelOptions.replaceChildren();
    if (info.ollama.available) {
      for (const name of info.ollama.models || []) {
        el.ollamaModelOptions.append(makeEl("option", { value: name }));
      }
      el.ollamaStatusText.textContent =
        info.ollama.models && info.ollama.models.length > 0
          ? `Ollama running (${info.ollama.models.length} local model(s) detected).`
          : `Ollama running, no models pulled yet. Run: ${info.ollama.install_hint}`;
    } else {
      el.ollamaStatusText.textContent = `Ollama not detected at ${info.ollama.base_url}. Install: ${info.ollama.install_hint}`;
    }
  } catch (err) {
    el.whisperStatusText.textContent = `Could not check local tools: ${err.message}`;
  }
}

function populateSettingsUI(settings) {
  state.settings = settings;
  state.clearGeminiKey = false;
  state.clearOpenAIKey = false;
  state.clearUploadedCookies = false;

  if (settings.has_openai_api_key) {
    const oaiSrc = settings.openai_api_key_source === "env" ? "environment (.env)" : "local Settings";
    el.openaiKeyHelp.textContent = `OpenAI key configured via ${oaiSrc} (${settings.openai_api_key_preview}). Enter a new key to replace it.`;
    el.clearOpenAIKeyBtn.hidden = settings.openai_api_key_source !== "settings";
  } else {
    el.openaiKeyHelp.textContent = "No OpenAI API key saved yet (stored locally in gitignored data/config.json).";
    el.clearOpenAIKeyBtn.hidden = true;
  }
  el.openaiApiKey.value = "";
  el.openaiModel.value = settings.openai_model || "gpt-4o-mini";

  const usesGemini =
    (settings.transcription_provider || "gemini") === "gemini" ||
    (settings.recipe_provider || "gemini") === "gemini";

  if (!usesGemini) {
    el.aiStatusPill.className = "status-pill ready";
    const label =
      settings.recipe_provider === "ollama"
        ? `Free Local · ${settings.ollama_model}`
        : "Free Local Mode";
    el.aiStatusText.textContent = label;
  } else if (settings.has_gemini_api_key) {
    const srcLabel = settings.gemini_api_key_source === "env" ? "environment (.env)" : "local Settings";
    el.aiStatusPill.className = "status-pill ready";
    el.aiStatusText.textContent = `AI Ready · ${settings.gemini_model}`;
    el.geminiKeyHelp.textContent = `Key configured via ${srcLabel} (${settings.gemini_api_key_preview}). Enter a new key to replace it.`;
    el.clearKeyBtn.hidden = settings.gemini_api_key_source !== "settings";
  } else {
    el.aiStatusPill.className = "status-pill warn";
    el.aiStatusText.textContent = "Add Gemini Key";
    el.geminiKeyHelp.textContent =
      "No API key saved yet. Paste your Gemini API key or switch to Free Local providers above.";
    el.clearKeyBtn.hidden = true;
  }

  el.transcriptionProvider.value = settings.transcription_provider || "gemini";
  el.recipeProvider.value = settings.recipe_provider || "gemini";
  el.localWhisperModel.value = settings.local_whisper_model || "base";
  el.ollamaBaseUrl.value = settings.ollama_base_url || "http://127.0.0.1:11434";
  el.ollamaModel.value = settings.ollama_model || "llama3.2";

  el.geminiApiKey.value = "";
  el.geminiModel.value = settings.gemini_model || "gemini-3.5-flash-lite";
  el.transcriptPrompt.value = settings.transcript_prompt || DEFAULT_PROMPT;
  el.includeCaptionContext.checked = Boolean(settings.include_caption_context);
  el.autoTranscribe.checked = Boolean(settings.auto_transcribe);
  el.saveAudioCopy.checked = Boolean(settings.save_audio_copy);

  const modeRadio = el.settingsForm.querySelector(
    `input[name="tiktok_cookie_mode"][value="${settings.tiktok_cookie_mode || "none"}"]`
  );
  if (modeRadio) modeRadio.checked = true;
  el.tiktokBrowser.value = settings.tiktok_browser || "chrome";
  el.tiktokCookiesFilePath.value = settings.tiktok_cookies_file_path || "";
  el.tiktokCookiesContent.value = "";
  el.tiktokUsername.value = settings.tiktok_username || "";

  el.uploadedCookiesStatus.textContent = settings.has_uploaded_cookies
    ? "Saved cookies file present (data/tiktok_cookies.txt)."
    : "No pasted cookies file saved.";
  el.clearCookiesBtn.hidden = !settings.has_uploaded_cookies;

  el.envStatus.replaceChildren(
    makeEl("dt", { text: "yt-dlp" }),
    makeEl("dd", { text: settings.yt_dlp_available ? "Available" : "Missing" }),
    makeEl("dt", { text: "ffmpeg" }),
    makeEl("dd", { text: settings.ffmpeg_available ? "Available" : "Missing (optional for audio copy)" }),
    makeEl("dt", { text: "Local data" }),
    makeEl("dd", { text: settings.data_dir })
  );

  updateProviderVisibility();
  updateCookieModeVisibility();
  refreshLocalAiStatus();
}

async function loadSettings() {
  try {
    const settings = await apiFetch("/api/settings");
    populateSettingsUI(settings);
  } catch (err) {
    showToast(`Could not load settings: ${err.message}`, "error");
  }
}

// Library rendering
function renderLibrary() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.recipes.filter((rec) => {
    if (!q) return true;
    const haystack = [
      rec.recipe?.title,
      rec.metadata?.title,
      rec.metadata?.uploader,
      rec.metadata?.description,
      ...(rec.recipe?.tags || []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });

  el.libraryCount.textContent = String(state.recipes.length);
  el.recipeList.replaceChildren();

  if (filtered.length === 0) {
    el.recipeList.append(
      makeEl("p", {
        class: "empty-library",
        text: state.recipes.length === 0
          ? "No saved recipes yet. Paste a TikTok URL to get started."
          : "No recipes match your search.",
      })
    );
    return;
  }

  for (const rec of filtered) {
    const title = rec.recipe?.title || rec.metadata?.title || `Recipe ${rec.id}`;
    const metaParts = [];
    if (rec.metadata?.uploader) metaParts.push(`@${rec.metadata.uploader}`);
    if (rec.metadata?.duration_string) metaParts.push(rec.metadata.duration_string);
    metaParts.push(rec.status);

    let thumb;
    if (rec.metadata?.local_thumbnail_filename) {
      thumb = makeEl("img", {
        class: "library-thumb",
        src: `/api/media/${encodeURIComponent(rec.id)}/${encodeURIComponent(rec.metadata.local_thumbnail_filename)}`,
        alt: "",
        loading: "lazy",
      });
    } else {
      thumb = makeEl("div", { class: "library-thumb library-thumb-placeholder", text: "Video" });
    }

    const btn = makeEl(
      "button",
      {
        type: "button",
        role: "listitem",
        class: `library-item${rec.id === state.activeRecipeId ? " active" : ""}`,
        dataset: { id: rec.id },
      },
      [
        thumb,
        makeEl("div", { class: "library-item-info" }, [
          makeEl("span", { class: "library-item-title", text: title }),
          makeEl("span", { class: "library-item-meta", text: metaParts.join(" · ") }),
        ]),
      ]
    );
    btn.addEventListener("click", () => selectRecipe(rec.id));
    el.recipeList.append(btn);
  }
}

async function loadRecipes(selectId = null) {
  try {
    const list = await apiFetch("/api/recipes");
    state.recipes = list;
    renderLibrary();
    if (selectId) {
      await selectRecipe(selectId);
    } else if (state.activeRecipeId && list.some((r) => r.id === state.activeRecipeId)) {
      await selectRecipe(state.activeRecipeId);
    } else if (!state.activeRecipeId && list.length > 0) {
      await selectRecipe(list[0].id);
    } else if (list.length === 0) {
      state.activeRecipeId = null;
      state.activeRecipe = null;
      el.recipeView.hidden = true;
      el.welcomeState.hidden = false;
    }
  } catch (err) {
    showToast(`Could not load recipes: ${err.message}`, "error");
  }
}

async function selectRecipe(recipeId) {
  try {
    const rec = await apiFetch(`/api/recipes/${encodeURIComponent(recipeId)}`);
    state.activeRecipeId = rec.id;
    state.activeRecipe = rec;
    renderLibrary();
    renderRecipeView(rec);
  } catch (err) {
    showToast(`Failed to open recipe: ${err.message}`, "error");
  }
}

function renderRecipeView(rec) {
  el.welcomeState.hidden = true;
  el.recipeView.hidden = false;

  // Video & metadata
  if (rec.metadata?.local_video_filename) {
    const videoSrc = `/api/media/${encodeURIComponent(rec.id)}/${encodeURIComponent(rec.metadata.local_video_filename)}`;
    if (el.recipeVideo.getAttribute("src") !== videoSrc) {
      el.recipeVideo.setAttribute("src", videoSrc);
    }
    if (rec.metadata.local_thumbnail_filename) {
      el.recipeVideo.setAttribute(
        "poster",
        `/api/media/${encodeURIComponent(rec.id)}/${encodeURIComponent(rec.metadata.local_thumbnail_filename)}`
      );
    } else {
      el.recipeVideo.removeAttribute("poster");
    }
  }

  el.metaCreator.textContent = rec.metadata?.uploader ? `@${rec.metadata.uploader}` : "TikTok video";
  el.metaDuration.textContent = rec.metadata?.duration_string || "—";
  el.metaFilesize.textContent = formatBytes(rec.metadata?.video_size_bytes) || "MP4";
  if (rec.token_usage) {
    el.metaTokens.hidden = false;
    el.metaTokens.textContent = rec.token_usage.is_local_free
      ? "0 cloud tokens (Local)"
      : `${(rec.token_usage.total_tokens / 1000).toFixed(1)}k tokens`;
  } else {
    el.metaTokens.hidden = true;
  }
  el.metaCaption.textContent = rec.metadata?.title || rec.metadata?.description || "";
  el.metaSourceLink.href = rec.source_url;
  el.downloadMdLink.href = `/api/recipes/${encodeURIComponent(rec.id)}/markdown`;

  el.metaStatusBadge.className = `badge badge-${rec.status}`;
  el.metaStatusBadge.textContent = rec.status;

  el.extractOnlyBtn.disabled = !rec.transcript_raw;

  const needsKey =
    ((state.settings?.transcription_provider || "gemini") === "gemini" ||
      (state.settings?.recipe_provider || "gemini") === "gemini") &&
    !state.settings?.has_gemini_api_key &&
    rec.status === "downloaded";
  el.aiMissingBanner.hidden = !needsKey;

  if (rec.error_message) {
    el.recipeErrorBanner.hidden = false;
    el.recipeErrorBanner.textContent = rec.error_message;
  } else {
    el.recipeErrorBanner.hidden = true;
  }

  // Recipe tab content
  renderRecipeContent(rec);

  // Transcript tab content
  el.usedPromptText.textContent = rec.transcript_prompt || state.settings?.transcript_prompt || DEFAULT_PROMPT;
  el.manualTranscriptForm.hidden = true;
  el.transcriptSegments.hidden = false;
  el.manualTranscriptInput.value = rec.transcript_raw || "";
  renderTranscript(rec);

  // Notes & Markdown export
  el.recipeNotesInput.value = rec.notes || "";
  loadMarkdownPreview(rec.id);
}

function renderRecipeContent(rec) {
  el.recipeContent.replaceChildren();
  if (!rec.recipe) {
    el.recipeContent.append(
      makeEl("div", { class: "callout callout-warn" }, [
        makeEl("span", {
          text: rec.transcript_raw
            ? "Transcript is saved. Click 'Re-extract from Transcript' to generate ingredients and steps."
            : "This video is saved locally, but hasn't been transcribed yet.",
        }),
      ])
    );
    return;
  }

  const r = rec.recipe;
  el.recipeContent.append(makeEl("h2", { class: "recipe-title", text: r.title || rec.metadata?.title || "Untitled Recipe" }));
  if (r.description) {
    el.recipeContent.append(makeEl("p", { class: "recipe-description", text: r.description }));
  }

  const stats = [
    ["Servings", r.servings],
    ["Prep", r.prep_time],
    ["Cook", r.cook_time],
    ["Total", r.total_time],
  ].filter(([, val]) => Boolean(val));
  if (stats.length > 0) {
    const statBar = makeEl("div", { class: "recipe-stats" });
    for (const [label, val] of stats) {
      statBar.append(
        makeEl("div", { class: "stat-pill" }, [
          makeEl("span", { class: "stat-label", text: label }),
          makeEl("span", { class: "stat-value", text: val }),
        ])
      );
    }
    el.recipeContent.append(statBar);
  }

  if (r.tags && r.tags.length > 0) {
    const tagList = makeEl("div", { class: "tag-list" });
    for (const tag of r.tags) {
      tagList.append(makeEl("span", { class: "tag", text: `#${tag.replace(/^#/, "")}` }));
    }
    el.recipeContent.append(tagList);
  }

  // Ingredients
  if (r.ingredients && r.ingredients.length > 0) {
    const section = makeEl("section", { class: "recipe-section" }, [
      makeEl("h3", { text: "Ingredients" }),
    ]);
    const checkedMap = loadCheckedMap(rec.id);
    let currentGroup = null;
    let listEl = null;

    r.ingredients.forEach((ing, idx) => {
      const groupName = ing.group || "";
      if (groupName !== currentGroup || !listEl) {
        currentGroup = groupName;
        if (groupName) {
          section.append(makeEl("h4", { class: "ingredient-group-title", text: groupName }));
        }
        listEl = makeEl("ul", { class: "ingredient-list" });
        section.append(listEl);
      }

      const key = `${idx}-${ing.item}`;
      const checkbox = makeEl("input", {
        type: "checkbox",
        id: `ing-${rec.id}-${idx}`,
      });
      checkbox.checked = Boolean(checkedMap[key]);
      checkbox.addEventListener("change", () => {
        const updated = loadCheckedMap(rec.id);
        updated[key] = checkbox.checked;
        saveCheckedMap(rec.id, updated);
      });

      const parts = [ing.quantity, ing.unit, ing.item].filter(Boolean).join(" ");
      const display = ing.notes ? `${parts} (${ing.notes})` : parts;

      listEl.append(
        makeEl("li", { class: "ingredient-item" }, [
          makeEl("label", { for: checkbox.id }, [
            checkbox,
            makeEl("span", { class: "ingredient-text", text: display }),
          ]),
        ])
      );
    });
    el.recipeContent.append(section);
  }

  // Equipment
  if (r.equipment && r.equipment.length > 0) {
    const eqList = makeEl("ul", { class: "equipment-list" });
    for (const item of r.equipment) {
      eqList.append(makeEl("li", { text: item }));
    }
    el.recipeContent.append(
      makeEl("section", { class: "recipe-section" }, [
        makeEl("h3", { text: "Equipment" }),
        eqList,
      ])
    );
  }

  // Instructions
  if (r.steps && r.steps.length > 0) {
    const stepsList = makeEl("ol", { class: "steps-list" });
    for (const step of r.steps) {
      const topRow = makeEl("div", { class: "step-top" });
      if (step.title) topRow.append(makeEl("span", { class: "step-title", text: step.title }));
      if (step.duration) topRow.append(makeEl("span", { class: "meta-chip", text: step.duration }));
      if (step.timestamp) {
        const tsBtn = makeEl("button", {
          type: "button",
          class: "timestamp-btn",
          text: `▶ ${step.timestamp}`,
          title: `Jump video to ${step.timestamp}`,
        });
        tsBtn.addEventListener("click", () => seekVideo(timestampToSeconds(step.timestamp)));
        topRow.append(tsBtn);
      }

      stepsList.append(
        makeEl("li", { class: "step-card" }, [
          makeEl("span", { class: "step-index", text: String(step.step_number) }),
          makeEl("div", { class: "step-body" }, [
            topRow.childNodes.length ? topRow : null,
            makeEl("p", { class: "step-instruction", text: step.instruction }),
          ]),
        ])
      );
    }
    el.recipeContent.append(
      makeEl("section", { class: "recipe-section" }, [
        makeEl("h3", { text: "Step-by-Step Instructions" }),
        stepsList,
      ])
    );
  }

  // Tips
  if (r.tips && r.tips.length > 0) {
    const tipList = makeEl("ul", { class: "simple-list" });
    for (const tip of r.tips) tipList.append(makeEl("li", { text: tip }));
    el.recipeContent.append(
      makeEl("section", { class: "recipe-section" }, [
        makeEl("h3", { text: "Tips" }),
        tipList,
      ])
    );
  }

  // Missing/Assumed Details
  if (r.missing_or_assumed_details && r.missing_or_assumed_details.length > 0) {
    const noteList = makeEl("ul", { class: "simple-list" });
    for (const note of r.missing_or_assumed_details) noteList.append(makeEl("li", { text: note }));
    el.recipeContent.append(
      makeEl("section", { class: "recipe-section" }, [
        makeEl("h3", { text: "Not Explicitly Stated in Video" }),
        noteList,
      ])
    );
  }
}

function renderTranscript(rec) {
  el.transcriptSegments.replaceChildren();
  if (!rec.transcript_raw) {
    el.transcriptSegments.append(
      makeEl("p", {
        class: "hint",
        text: "No transcript yet. Click 'Transcribe & Extract' or use 'Edit / Paste Manually' above.",
      })
    );
    return;
  }

  if (rec.transcript_segments && rec.transcript_segments.length > 0) {
    for (const seg of rec.transcript_segments) {
      const tsBtn = makeEl("button", {
        type: "button",
        class: "timestamp-btn",
        text: seg.timestamp,
        title: `Jump video to ${seg.timestamp}`,
      });
      tsBtn.addEventListener("click", () => seekVideo(seg.seconds));
      const body = makeEl("div");
      if (seg.speaker) {
        body.append(makeEl("strong", { text: `${seg.speaker}: ` }));
      }
      body.append(document.createTextNode(seg.text));
      el.transcriptSegments.append(makeEl("div", { class: "transcript-line" }, [tsBtn, body]));
    }
  } else {
    el.transcriptSegments.append(makeEl("pre", { class: "transcript-raw-block", text: rec.transcript_raw }));
  }
}

async function loadMarkdownPreview(recipeId) {
  try {
    const md = await apiFetch(`/api/recipes/${encodeURIComponent(recipeId)}/markdown`);
    el.markdownPreview.textContent = md;
  } catch {
    el.markdownPreview.textContent = "";
  }
}

// Tabs (accessible roving tabindex + arrow keys)
const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'));
function activateTab(targetBtn) {
  for (const btn of tabButtons) {
    const selected = btn === targetBtn;
    btn.setAttribute("aria-selected", String(selected));
    btn.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(btn.getAttribute("aria-controls"));
    if (panel) panel.hidden = !selected;
  }
}
for (const btn of tabButtons) {
  btn.addEventListener("click", () => activateTab(btn));
  btn.addEventListener("keydown", (e) => {
    const idx = tabButtons.indexOf(btn);
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % tabButtons.length;
    if (e.key === "ArrowLeft") next = (idx - 1 + tabButtons.length) % tabButtons.length;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = tabButtons.length - 1;
    if (next >= 0) {
      e.preventDefault();
      tabButtons[next].focus();
      activateTab(tabButtons[next]);
    }
  });
}

// Job polling
function showJobProgress(job) {
  el.jobPanel.hidden = false;
  el.jobStageLabel.textContent = STAGE_LABELS[job.stage] || job.stage;
  el.jobPercent.textContent = `${job.progress_percent}%`;
  el.jobProgress.value = job.progress_percent;
  el.jobProgress.textContent = `${job.progress_percent}%`;
  el.jobMessage.textContent = job.message || "";
  if (job.error) {
    el.jobError.hidden = false;
    el.jobError.textContent = job.error;
  } else {
    el.jobError.hidden = true;
    el.jobError.textContent = "";
  }
}

function setIngestBusy(busy) {
  el.processBtn.disabled = busy;
  el.downloadOnlyBtn.disabled = busy;
}

function pollJob(jobId) {
  clearInterval(state.activePollTimer);
  setIngestBusy(true);
  state.activePollTimer = setInterval(async () => {
    try {
      const job = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      showJobProgress(job);
      if (job.stage === "completed") {
        clearInterval(state.activePollTimer);
        state.activePollTimer = null;
        setIngestBusy(false);
        showToast(job.message || "Done!", "success");
        await loadRecipes(job.recipe_id || undefined);
      } else if (job.stage === "failed") {
        clearInterval(state.activePollTimer);
        state.activePollTimer = null;
        setIngestBusy(false);
        showToast(job.error || "Processing failed.", "error", 6500);
        if (job.recipe_id) await loadRecipes(job.recipe_id);
      }
    } catch (err) {
      clearInterval(state.activePollTimer);
      state.activePollTimer = null;
      setIngestBusy(false);
      showToast(`Lost job status: ${err.message}`, "error");
    }
  }, 1000);
}

async function startIngest(runAi) {
  const url = el.urlInput.value.trim();
  el.urlError.hidden = true;
  el.urlInput.removeAttribute("aria-invalid");
  if (!url) {
    el.urlError.textContent = "Please paste a TikTok video URL.";
    el.urlError.hidden = false;
    el.urlInput.setAttribute("aria-invalid", "true");
    el.urlInput.focus();
    return;
  }
  try {
    setIngestBusy(true);
    const job = await apiFetch("/api/process", {
      method: "POST",
      body: JSON.stringify({ url, run_ai: runAi }),
    });
    showJobProgress(job);
    pollJob(job.job_id);
  } catch (err) {
    setIngestBusy(false);
    el.urlError.textContent = err.message;
    el.urlError.hidden = false;
    el.urlInput.setAttribute("aria-invalid", "true");
    el.urlInput.focus();
  }
}

// Event Listeners
el.ingestForm.addEventListener("submit", (e) => {
  e.preventDefault();
  startIngest(true);
});
el.downloadOnlyBtn.addEventListener("click", () => startIngest(false));
el.loadSampleBtn.addEventListener("click", () => {
  el.urlInput.value = SAMPLE_URL;
  el.urlError.hidden = true;
  el.urlInput.removeAttribute("aria-invalid");
  el.urlInput.focus();
});
el.urlInput.addEventListener("input", () => {
  el.urlError.hidden = true;
  el.urlInput.removeAttribute("aria-invalid");
});

el.librarySearchForm.addEventListener("submit", (e) => e.preventDefault());
el.librarySearch.addEventListener("input", () => {
  state.searchQuery = el.librarySearch.value;
  renderLibrary();
});

// Recipe action buttons
el.rerunAiBtn.addEventListener("click", async () => {
  if (!state.activeRecipeId) return;
  try {
    const job = await apiFetch(`/api/recipes/${encodeURIComponent(state.activeRecipeId)}/reprocess`, {
      method: "POST",
      body: JSON.stringify({ run_transcribe: true, run_recipe: true }),
    });
    showJobProgress(job);
    pollJob(job.job_id);
  } catch (err) {
    showToast(err.message, "error");
  }
});

el.extractOnlyBtn.addEventListener("click", async () => {
  if (!state.activeRecipeId) return;
  try {
    const job = await apiFetch(`/api/recipes/${encodeURIComponent(state.activeRecipeId)}/reprocess`, {
      method: "POST",
      body: JSON.stringify({ run_transcribe: false, run_recipe: true }),
    });
    showJobProgress(job);
    pollJob(job.job_id);
  } catch (err) {
    showToast(err.message, "error");
  }
});

el.copyMdBtn.addEventListener("click", async () => {
  if (!el.markdownPreview.textContent) return;
  await navigator.clipboard.writeText(el.markdownPreview.textContent);
  showToast("Recipe Markdown copied to clipboard.", "success");
});

el.copyTranscriptBtn.addEventListener("click", async () => {
  if (!state.activeRecipe?.transcript_raw) return;
  await navigator.clipboard.writeText(state.activeRecipe.transcript_raw);
  showToast("Verbatim transcript copied to clipboard.", "success");
});

el.printBtn.addEventListener("click", () => window.print());

el.pdfForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!state.activeRecipeId) return;
  const checked = el.pdfForm.querySelector('input[name="pdf_layout"]:checked');
  const layout = checked ? checked.value : "multipage";
  const params = new URLSearchParams({
    layout,
    include_transcript: String(el.pdfIncludeTranscript.checked),
    include_thumbnail: String(el.pdfIncludeThumbnail.checked),
    include_notes: String(el.pdfIncludeNotes.checked),
  });
  const url = `/api/recipes/${encodeURIComponent(state.activeRecipeId)}/pdf?${params.toString()}`;
  const link = document.createElement("a");
  link.href = url;
  link.download = `recipe-${state.activeRecipeId}-${layout}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  el.pdfDialog.close();
  showToast(
    layout === "continuous" ? "Downloading continuous single-page PDF…" : "Downloading multipage printable PDF…",
    "success"
  );
});

el.deleteRecipeBtn.addEventListener("click", () => {
  if (!state.activeRecipeId) return;
  el.deleteDialog.showModal();
});

el.deleteDialog.addEventListener("close", async () => {
  const action = el.deleteDialog.returnValue;
  el.deleteDialog.returnValue = "";
  if (action !== "delete" || !state.activeRecipeId) return;
  try {
    await apiFetch(`/api/recipes/${encodeURIComponent(state.activeRecipeId)}`, { method: "DELETE" });
    showToast("Recipe deleted from local disk.", "success");
    state.activeRecipeId = null;
    state.activeRecipe = null;
    await loadRecipes();
  } catch (err) {
    showToast(err.message, "error");
  }
});

// Manual transcript edit
el.toggleEditTranscriptBtn.addEventListener("click", () => {
  const editing = !el.manualTranscriptForm.hidden;
  el.manualTranscriptForm.hidden = editing;
  el.transcriptSegments.hidden = !editing;
  if (!editing) el.manualTranscriptInput.focus();
});

el.cancelEditTranscriptBtn.addEventListener("click", () => {
  el.manualTranscriptForm.hidden = true;
  el.transcriptSegments.hidden = false;
});

el.manualTranscriptForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.activeRecipeId) return;
  const text = el.manualTranscriptInput.value.trim();
  if (!text) return;
  const canExtract =
    (state.settings?.recipe_provider || "gemini") !== "gemini" ||
    Boolean(state.settings?.has_gemini_api_key);
  try {
    const res = await apiFetch(`/api/recipes/${encodeURIComponent(state.activeRecipeId)}/transcript`, {
      method: "POST",
      body: JSON.stringify({ transcript_raw: text, extract_recipe: canExtract }),
    });
    state.activeRecipe = res.recipe;
    renderRecipeView(res.recipe);
    if (res.job) {
      showJobProgress(res.job);
      pollJob(res.job.job_id);
    } else {
      showToast("Transcript saved locally.", "success");
    }
  } catch (err) {
    showToast(err.message, "error");
  }
});

// Notes save
el.notesForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.activeRecipeId) return;
  try {
    const updated = await apiFetch(`/api/recipes/${encodeURIComponent(state.activeRecipeId)}/notes`, {
      method: "PATCH",
      body: JSON.stringify({ notes: el.recipeNotesInput.value }),
    });
    state.activeRecipe = updated;
    showToast("Notes saved locally.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
});

// Settings interactions
el.settingsForm.addEventListener("change", (e) => {
  if (e.target.name === "tiktok_cookie_mode") updateCookieModeVisibility();
  if (e.target.name === "transcription_provider" || e.target.name === "recipe_provider") {
    updateProviderVisibility();
    refreshLocalAiStatus();
  }
});

el.refreshLocalAiBtn.addEventListener("click", () => {
  refreshLocalAiStatus();
});

el.toggleKeyBtn.addEventListener("click", () => {
  const showing = el.geminiApiKey.type === "text";
  el.geminiApiKey.type = showing ? "password" : "text";
  el.toggleKeyBtn.setAttribute("aria-pressed", String(!showing));
  el.toggleKeyBtn.textContent = showing ? "Show" : "Hide";
});

el.clearKeyBtn.addEventListener("click", () => {
  state.clearGeminiKey = true;
  el.geminiApiKey.value = "";
  el.geminiKeyHelp.textContent = "API key will be cleared when you click Save Settings.";
  el.clearKeyBtn.hidden = true;
});

el.clearOpenAIKeyBtn.addEventListener("click", () => {
  state.clearOpenAIKey = true;
  el.openaiApiKey.value = "";
  el.openaiKeyHelp.textContent = "OpenAI API key will be cleared when you click Save Settings.";
  el.clearOpenAIKeyBtn.hidden = true;
});

el.testOpenAIBtn.addEventListener("click", async () => {
  el.openaiTestResult.textContent = "Testing OpenAI connection…";
  try {
    const res = await apiFetch("/api/settings/test-openai", { method: "POST" });
    el.openaiTestResult.textContent = `Connected to ${res.model} (reply: "${res.reply}").`;
  } catch (err) {
    el.openaiTestResult.textContent = `Error: ${err.message}`;
  }
});

el.clearCookiesBtn.addEventListener("click", () => {
  state.clearUploadedCookies = true;
  el.uploadedCookiesStatus.textContent = "Saved cookies file will be removed when you click Save Settings.";
  el.clearCookiesBtn.hidden = true;
});

el.resetPromptBtn.addEventListener("click", () => {
  el.transcriptPrompt.value = DEFAULT_PROMPT;
});

el.testGeminiBtn.addEventListener("click", async () => {
  el.geminiTestResult.textContent = "Testing connection…";
  try {
    const res = await apiFetch("/api/settings/test-gemini", { method: "POST" });
    el.geminiTestResult.textContent = `Connected to ${res.model} (reply: "${res.reply}").`;
  } catch (err) {
    el.geminiTestResult.textContent = `Error: ${err.message}`;
  }
});

el.settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const modeChecked = el.settingsForm.querySelector('input[name="tiktok_cookie_mode"]:checked');
  const payload = {
    transcription_provider: el.transcriptionProvider.value,
    recipe_provider: el.recipeProvider.value,
    local_whisper_model: el.localWhisperModel.value,
    ollama_base_url: el.ollamaBaseUrl.value.trim(),
    ollama_model: el.ollamaModel.value.trim(),
    gemini_model: el.geminiModel.value.trim(),
    openai_model: el.openaiModel.value.trim(),
    transcript_prompt: el.transcriptPrompt.value.trim(),
    include_caption_context: el.includeCaptionContext.checked,
    tiktok_cookie_mode: modeChecked ? modeChecked.value : "none",
    tiktok_browser: el.tiktokBrowser.value,
    tiktok_cookies_file_path: el.tiktokCookiesFilePath.value.trim(),
    tiktok_username: el.tiktokUsername.value.trim(),
    auto_transcribe: el.autoTranscribe.checked,
    save_audio_copy: el.saveAudioCopy.checked,
    clear_gemini_api_key: state.clearGeminiKey,
    clear_openai_api_key: state.clearOpenAIKey,
    clear_uploaded_cookies: state.clearUploadedCookies,
  };
  if (el.geminiApiKey.value.trim()) payload.gemini_api_key = el.geminiApiKey.value.trim();
  if (el.openaiApiKey.value.trim()) payload.openai_api_key = el.openaiApiKey.value.trim();
  if (el.tiktokCookiesContent.value.trim()) {
    payload.tiktok_cookies_content = el.tiktokCookiesContent.value.trim();
  }

  try {
    const updated = await apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    populateSettingsUI(updated);
    el.settingsDialog.close();
    showToast("Settings saved locally.", "success");
    if (state.activeRecipe) renderRecipeView(state.activeRecipe);
  } catch (err) {
    el.geminiTestResult.textContent = `Save failed: ${err.message}`;
  }
});

// Boot
await loadSettings();
await loadRecipes();
