import type { TranscriptSegment } from "./types";

const ALLOWED_TIKTOK_HOSTS = new Set([
  "tiktok.com",
  "www.tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
]);

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;
const VIDEO_ID_RE = /\/(?:video|photo)\/(\d{5,30})/;
const TIMESTAMP_LINE_RE =
  /^\s*(?:\*{0,2}\[?\(?(?<ts>(?:\d{1,2}:)?\d{1,2}:\d{2})(?:\.\d+)?\)?\]?\*{0,2})\s*(?:[-–—:]\s*)?(?<body>.+?)\s*$/;
const SPEAKER_RE = /^\*{0,2}([A-Za-z][A-Za-z0-9 _]{0,24}):\*{0,2}\s+(.+)$/;

export function isTikTokHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ALLOWED_TIKTOK_HOSTS.has(host) || host.endsWith(".tiktok.com");
}

/**
 * Extracts the first valid TikTok URL from arbitrary share-sheet text or clipboard contents.
 */
export function extractTikTokUrlFromText(rawText: string): string | null {
  const text = (rawText || "").trim();
  if (!text) return null;
  const matches = text.match(URL_IN_TEXT_RE) || [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?)]+$/, "");
    try {
      const parsed = new URL(cleaned);
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && isTikTokHost(parsed.hostname)) {
        return cleaned;
      }
    } catch {
      // continue scanning
    }
  }
  return null;
}

/**
 * Validates and normalizes TikTok URLs (strips tracking params, forces https, preserves short links).
 */
export function normalizeTikTokUrl(rawInput: string): { url: string; videoId: string | null; isShortLink: boolean } {
  const extracted = extractTikTokUrlFromText(rawInput) ?? rawInput.trim();
  if (!extracted) {
    throw new Error("Please enter or share a TikTok video URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(extracted);
  } catch {
    throw new Error("That does not look like a valid URL.");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("URL must use https:// or http://.");
  }
  if (!isTikTokHost(parsed.hostname)) {
    throw new Error("Only TikTok links (tiktok.com, vm.tiktok.com, vt.tiktok.com) are supported.");
  }

  parsed.protocol = "https:";
  const host = parsed.hostname.toLowerCase();
  const isShortLink =
    host === "vm.tiktok.com" ||
    host === "vt.tiktok.com" ||
    parsed.pathname.startsWith("/t/");

  // Strip noisy tracking query params for canonical storage & dedupe
  const keepParams = new URLSearchParams();
  if (!isShortLink) {
    // Standard /@creator/video/<id> URLs need no tracking query params
    parsed.search = "";
  } else {
    for (const [k, v] of parsed.searchParams.entries()) {
      if (k === "sender_device") continue;
      keepParams.set(k, v);
    }
    parsed.search = keepParams.toString();
  }
  parsed.hash = "";

  const match = parsed.pathname.match(VIDEO_ID_RE);
  return {
    url: parsed.toString(),
    videoId: match ? match[1] : null,
    isShortLink,
  };
}

export function timestampToSeconds(ts: string): number {
  const cleaned = String(ts || "").trim().replace(/[[\]()]/g, "");
  const parts = cleaned.split(":").map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function parseTranscriptSegments(rawTranscript: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  for (const rawLine of rawTranscript.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(TIMESTAMP_LINE_RE);
    if (!match || !match.groups) {
      if (segments.length > 0) {
        segments[segments.length - 1].text = `${segments[segments.length - 1].text} ${line}`.trim();
      }
      continue;
    }
    const ts = match.groups.ts;
    let body = match.groups.body.trim();
    let speaker = "";
    const sp = body.match(SPEAKER_RE);
    if (sp) {
      speaker = sp[1].trim();
      body = sp[2].trim();
    }
    segments.push({
      timestamp: ts,
      seconds: timestampToSeconds(ts),
      speaker: speaker || undefined,
      text: body,
    });
  }
  return segments;
}
