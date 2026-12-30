import { Capacitor, registerPlugin } from "@capacitor/core";
import { getDevKeyFallback } from "./config";

interface SecureVaultPlugin {
  getSecret(options: { key: string }): Promise<{ value: string | null }>;
  setSecret(options: { key: string; value: string }): Promise<void>;
  deleteSecret(options: { key: string }): Promise<void>;
  getPendingSharedUrl?(): Promise<{ url: string | null }>;
}

const NativeVault = registerPlugin<SecureVaultPlugin>("SecureVault");

export const GEMINI_KEY_SLOT = "gemini_byok_api_key";
export const OPENAI_KEY_SLOT = "openai_byok_api_key";

// Web-only in-memory session storage (never writes API keys to localStorage / plaintext prefs!)
const webSessionMemory = new Map<string, string>();

export function getSecureStorageBackendLabel(): string {
  const platform = Capacitor.getPlatform();
  if (platform === "android") return "Android Keystore (AES-256-GCM)";
  if (platform === "ios") return "iOS Keychain (ThisDeviceOnly)";
  return "Session memory only (never stored in localStorage)";
}

export function isNativeSecureStorage(): boolean {
  return Capacitor.isNativePlatform();
}

export async function getGeminiApiKey(): Promise<{ key: string; source: "vault" | "devKey" | "none" }> {
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await NativeVault.getSecret({ key: GEMINI_KEY_SLOT });
      if (res?.value && res.value.trim()) {
        return { key: res.value.trim(), source: "vault" };
      }
    } else {
      const mem = webSessionMemory.get(GEMINI_KEY_SLOT);
      if (mem && mem.trim()) {
        return { key: mem.trim(), source: "vault" };
      }
    }
  } catch {
    // Fall through cleanly to devKey check (if local devKey build) or none
  }

  const devFallback = getDevKeyFallback();
  if (devFallback) {
    return { key: devFallback, source: "devKey" };
  }
  return { key: "", source: "none" };
}

export async function setGeminiApiKey(value: string): Promise<void> {
  const trimmed = value.trim();
  if (!trimmed) {
    await clearGeminiApiKey();
    return;
  }
  if (Capacitor.isNativePlatform()) {
    await NativeVault.setSecret({ key: GEMINI_KEY_SLOT, value: trimmed });
  } else {
    webSessionMemory.set(GEMINI_KEY_SLOT, trimmed);
  }
}

export async function clearGeminiApiKey(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await NativeVault.deleteSecret({ key: GEMINI_KEY_SLOT });
  } else {
    webSessionMemory.delete(GEMINI_KEY_SLOT);
  }
}

export async function getOpenAIApiKey(): Promise<{ key: string; source: "vault" | "devKey" | "none" }> {
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await NativeVault.getSecret({ key: OPENAI_KEY_SLOT });
      if (res?.value && res.value.trim()) return { key: res.value.trim(), source: "vault" };
    } else {
      const mem = webSessionMemory.get(OPENAI_KEY_SLOT);
      if (mem && mem.trim()) return { key: mem.trim(), source: "vault" };
    }
  } catch {
    // ignore
  }
  return { key: "", source: "none" };
}

export async function setOpenAIApiKey(value: string): Promise<void> {
  const trimmed = value.trim();
  if (!trimmed) {
    await clearOpenAIApiKey();
    return;
  }
  if (Capacitor.isNativePlatform()) {
    await NativeVault.setSecret({ key: OPENAI_KEY_SLOT, value: trimmed });
  } else {
    webSessionMemory.set(OPENAI_KEY_SLOT, trimmed);
  }
}

export async function clearOpenAIApiKey(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await NativeVault.deleteSecret({ key: OPENAI_KEY_SLOT });
  } else {
    webSessionMemory.delete(OPENAI_KEY_SLOT);
  }
}

export async function consumePendingNativeSharedUrl(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    if (typeof NativeVault.getPendingSharedUrl === "function") {
      const res = await NativeVault.getPendingSharedUrl();
      return res?.url || null;
    }
  } catch {
    return null;
  }
  return null;
}

export function maskApiKey(key: string): string {
  if (!key) return "";
  if (key.length <= 6) return "•".repeat(key.length);
  return `${"•".repeat(8)}${key.slice(-4)}`;
}
