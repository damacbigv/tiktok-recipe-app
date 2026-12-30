import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type { CachedMediaEntry, StoragePolicy } from "./types";

const TEMP_CACHE_KEY = "trs_media_cache_index_v1";
const TEMP_SUBDIR = "trs_temp_media";

const inMemoryTempEntries = new Map<string, CachedMediaEntry>();

function loadIndex(): CachedMediaEntry[] {
  try {
    const raw = localStorage.getItem(TEMP_CACHE_KEY);
    if (!raw) return [...inMemoryTempEntries.values()];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [...inMemoryTempEntries.values()];
  }
}

function saveIndex(entries: CachedMediaEntry[]): void {
  inMemoryTempEntries.clear();
  for (const e of entries) inMemoryTempEntries.set(e.id, e);
  try {
    localStorage.setItem(TEMP_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
}

export function getCachedMediaStats(): { count: number; totalBytes: number; formatted: string } {
  const entries = loadIndex();
  const totalBytes = entries.reduce((sum, e) => sum + (e.sizeBytes || 0), 0);
  return {
    count: entries.length,
    totalBytes,
    formatted: formatCacheBytes(totalBytes),
  };
}

export function formatCacheBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function registerTempMedia(entry: CachedMediaEntry): void {
  const entries = loadIndex().filter((e) => e.id !== entry.id);
  entries.push(entry);
  saveIndex(entries);
}

export async function removeMediaEntry(id: string): Promise<void> {
  const entries = loadIndex();
  const remaining = entries.filter((e) => e.id !== id);
  saveIndex(remaining);

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.deleteFile({
        path: `${TEMP_SUBDIR}/${id}`,
        directory: Directory.Cache,
      });
    } catch {
      // file may not exist on disk
    }
  }
}

/**
 * Helper ensuring temporary media is ALWAYS cleaned up inside a `finally` block
 * when the user's Storage Policy is `auto_delete` (the default).
 */
export async function withStoragePolicyCleanup<T>(
  tempId: string,
  policy: StoragePolicy,
  work: () => Promise<T>
): Promise<T> {
  try {
    return await work();
  } finally {
    if (policy === "auto_delete") {
      await removeMediaEntry(tempId);
    }
  }
}

export async function clearAllCachedMedia(): Promise<{ removed: number; freedBytes: number }> {
  const entries = loadIndex();
  const freedBytes = entries.reduce((sum, e) => sum + (e.sizeBytes || 0), 0);
  saveIndex([]);

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.rmdir({
        path: TEMP_SUBDIR,
        directory: Directory.Cache,
        recursive: true,
      });
    } catch {
      // already empty
    }
  }

  return { removed: entries.length, freedBytes };
}
