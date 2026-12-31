import type { RecipeRecord } from "./types";

const DB_NAME = "trs_cookbook_v1";
const DB_VERSION = 1;
const STORE_RECIPES = "recipes";
const STORE_CHECKS = "checks";
const STORE_META = "meta";

export interface IndexedDbData {
  recipes: RecipeRecord[];
  checks: Record<string, Record<string, boolean>>;
  meta: Record<string, unknown>;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function isIndexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

export function openCookbookDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_RECIPES)) {
          db.createObjectStore(STORE_RECIPES, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_CHECKS)) {
          db.createObjectStore(STORE_CHECKS);
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export async function idbLoadAll(): Promise<IndexedDbData | null> {
  const db = await openCookbookDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_RECIPES, STORE_CHECKS, STORE_META], "readonly");
      const recipesReq = tx.objectStore(STORE_RECIPES).getAll();
      const checksStore = tx.objectStore(STORE_CHECKS);
      const metaStore = tx.objectStore(STORE_META);

      const checks: Record<string, Record<string, boolean>> = {};
      const meta: Record<string, unknown> = {};

      const checksCursor = checksStore.openCursor();
      checksCursor.onsuccess = () => {
        const cur = checksCursor.result;
        if (cur) {
          checks[String(cur.key)] = cur.value as Record<string, boolean>;
          cur.continue();
        }
      };

      const metaCursor = metaStore.openCursor();
      metaCursor.onsuccess = () => {
        const cur = metaCursor.result;
        if (cur) {
          meta[String(cur.key)] = cur.value;
          cur.continue();
        }
      };

      tx.oncomplete = () => {
        const recipes = Array.isArray(recipesReq.result)
          ? (recipesReq.result as RecipeRecord[]).sort((a, b) =>
              (b.updated_at || "").localeCompare(a.updated_at || "")
            )
          : [];
        resolve({ recipes, checks, meta });
      };
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbPutRecipe(record: RecipeRecord): Promise<void> {
  const db = await openCookbookDb();
  if (!db) throw new Error("IndexedDB unavailable");
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECIPES, "readwrite");
    tx.objectStore(STORE_RECIPES).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Could not save recipe."));
  });
}

export async function idbReplaceRecipes(records: RecipeRecord[]): Promise<void> {
  const db = await openCookbookDb();
  if (!db) throw new Error("IndexedDB unavailable");
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECIPES, "readwrite");
    const store = tx.objectStore(STORE_RECIPES);
    store.clear();
    for (const r of records) {
      store.put(r);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Could not replace recipes."));
  });
}

export async function idbDeleteRecipe(id: string): Promise<void> {
  const db = await openCookbookDb();
  if (!db) throw new Error("IndexedDB unavailable");
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_RECIPES, STORE_CHECKS], "readwrite");
    tx.objectStore(STORE_RECIPES).delete(id);
    tx.objectStore(STORE_CHECKS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Could not delete recipe."));
  });
}

export async function idbPutChecks(recipeId: string, checks: Record<string, boolean>): Promise<void> {
  const db = await openCookbookDb();
  if (!db) throw new Error("IndexedDB unavailable");
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CHECKS, "readwrite");
    tx.objectStore(STORE_CHECKS).put(checks, recipeId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Could not save checklist."));
  });
}

export async function idbPutMeta(key: string, value: unknown): Promise<void> {
  const db = await openCookbookDb();
  if (!db) throw new Error("IndexedDB unavailable");
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, "readwrite");
    tx.objectStore(STORE_META).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Could not save metadata."));
  });
}
