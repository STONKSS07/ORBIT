// Minimal key-value persistence on IndexedDB with a localStorage fallback.
// The whole AppData document is stored under a single key, which keeps writes
// atomic and makes export/import/reset trivially consistent.

const DB_NAME = 'orbit';
const STORE = 'kv';
const LS_PREFIX = 'orbit:';

export const KEYS = { data: 'data', backup: 'backup' } as const;

let dbPromise: Promise<IDBDatabase> | null = null;
let backend: 'indexeddb' | 'localstorage' = 'indexeddb';
let idbFailureReason: string | null = null;

/**
 * Keep one reusable IndexedDB connection. Do not close it after individual
 * transactions: dbPromise caches this connection for the lifetime of the app.
 * A version change or a browser-initiated close invalidates that cache so the
 * next operation can open a fresh connection.
 */
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  let connectionPromise: Promise<IDBDatabase>;
  connectionPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      idbFailureReason = 'IndexedDB undefined';
      backend = 'localstorage';
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    let settled = false;
    const request = indexedDB.open(DB_NAME, 1);

    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      idbFailureReason = reason;
      backend = 'localstorage';
      if (dbPromise === connectionPromise) dbPromise = null;
      reject(new Error(reason));
    };

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };

    request.onsuccess = () => {
      const db = request.result;

      // An open request can still succeed after onblocked/onerror has already
      // selected the fallback. Never leak a connection in that late-success case.
      if (settled) {
        db.close();
        return;
      }

      settled = true;
      idbFailureReason = null;

      const invalidateConnection = () => {
        db.close();
        if (dbPromise === connectionPromise) dbPromise = null;
      };

      db.onversionchange = invalidateConnection;
      db.addEventListener('close', () => {
        if (dbPromise === connectionPromise) dbPromise = null;
      }, { once: true });

      resolve(db);
    };

    request.onerror = () => {
      fail(request.error?.message ?? 'IndexedDB open failed');
    };

    request.onblocked = () => {
      fail('IndexedDB blocked');
    };
  });

  dbPromise = connectionPromise;
  return connectionPromise;
}

/** Returns null only when opening IndexedDB failed and fallback is required. */
async function getDbOrFallback(): Promise<IDBDatabase | null> {
  if (backend !== 'indexeddb') return null;

  try {
    return await openDb();
  } catch {
    // openDb changes backend to localStorage only for connection/open failures.
    return null;
  }
}

function getFallbackStorage(): Storage {
  if (typeof localStorage === 'undefined') {
    throw new Error(
      `IndexedDB is unavailable (${idbFailureReason ?? 'unknown reason'}) and localStorage is unavailable.`,
    );
  }
  return localStorage;
}

export function idbStatus(): { backend: string; failureReason: string | null; origin: string } {
  return {
    backend,
    failureReason: idbFailureReason,
    origin: typeof location !== 'undefined' ? location.origin : 'unknown',
  };
}

export async function testIdbWrite(): Promise<{ ok: boolean; reason?: string }> {
  const key = '__idb_test__';
  try {
    await kvSet(key, { t: Date.now() });
    const back = await kvGet<{ t: number }>(key);
    return { ok: back?.t !== undefined };
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  } finally {
    try {
      await kvDelete(key);
    } catch {
      // Keep the diagnostic result; cleanup is best effort.
    }
  }
}

/**
 * Execute a single request and resolve only when its transaction commits.
 * Transaction failures are surfaced to callers. They must not silently switch
 * to localStorage, because doing so could make existing IndexedDB data appear
 * to have vanished or split future writes across two backends.
 */
function tx<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction | null = null;
    let request: IDBRequest<T> | null = null;

    try {
      transaction = db.transaction(STORE, mode);
      transaction.oncomplete = () => {
        resolve(request ? request.result : (undefined as T));
      };
      transaction.onerror = () => {
        reject(transaction?.error ?? request?.error ?? new Error('IndexedDB transaction failed'));
      };
      transaction.onabort = () => {
        reject(transaction?.error ?? request?.error ?? new Error('IndexedDB transaction aborted'));
      };

      request = fn(transaction.objectStore(STORE));
    } catch (error) {
      try {
        transaction?.abort();
      } catch {
        // The transaction may already have completed or aborted.
      }
      reject(error);
    }
  });
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await getDbOrFallback();
  if (db) {
    return tx<T>(db, 'readonly', (store) => store.get(key) as IDBRequest<T>);
  }

  const raw = getFallbackStorage().getItem(LS_PREFIX + key);
  return raw == null ? undefined : (JSON.parse(raw) as T);
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await getDbOrFallback();
  if (db) {
    await tx(db, 'readwrite', (store) => store.put(value, key));
    return;
  }

  getFallbackStorage().setItem(LS_PREFIX + key, JSON.stringify(value));
}

export async function kvDelete(key: string): Promise<void> {
  const db = await getDbOrFallback();
  if (db) {
    await tx(db, 'readwrite', (store) => store.delete(key));
    return;
  }

  getFallbackStorage().removeItem(LS_PREFIX + key);
}

/**
 * Write multiple key-value pairs in one IndexedDB transaction.
 *
 * The shared connection deliberately remains open after commit. Closing it
 * here while keeping the resolved connection promise cached caused all later
 * operations to use a closed IDBDatabase instance.
 *
 * The localStorage fallback is synchronous and attempts rollback if a write
 * fails. localStorage has no native transaction guarantee, so rollback is
 * best-effort and cannot provide cross-tab atomicity.
 */
export async function kvSetMany(
  entries: Array<{ key: string; value: unknown }>,
): Promise<void> {
  if (entries.length === 0) return;

  const db = await getDbOrFallback();
  if (db) {
    await new Promise<void>((resolve, reject) => {
      let transaction: IDBTransaction;

      try {
        transaction = db.transaction(STORE, 'readwrite');
      } catch (error) {
        reject(error);
        return;
      }

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => {
        reject(transaction.error ?? new Error('IndexedDB batch transaction failed'));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('IndexedDB batch transaction aborted'));
      };

      const store = transaction.objectStore(STORE);
      try {
        for (const { key, value } of entries) {
          store.put(value, key);
        }
      } catch (error) {
        // A synchronous DataCloneError (or similar) must abort the transaction;
        // otherwise earlier queued puts could commit as a partial batch.
        try {
          transaction.abort();
        } catch {
          // The transaction may already have been aborted.
        }
        reject(error);
      }
    });
    return;
  }

  const storage = getFallbackStorage();
  const previous = new Map<string, string | null>();

  // Snapshot each unique key once, including duplicate keys in the input batch.
  for (const { key } of entries) {
    const storageKey = LS_PREFIX + key;
    if (!previous.has(storageKey)) previous.set(storageKey, storage.getItem(storageKey));
  }

  try {
    for (const { key, value } of entries) {
      storage.setItem(LS_PREFIX + key, JSON.stringify(value));
    }
  } catch (error) {
    let rollbackFailed = false;
    for (const [storageKey, raw] of previous) {
      try {
        if (raw === null) storage.removeItem(storageKey);
        else storage.setItem(storageKey, raw);
      } catch {
        rollbackFailed = true;
      }
    }

    if (rollbackFailed) {
      throw new Error(
        `localStorage batch write failed and rollback was incomplete: ${(error as Error).message}`,
      );
    }
    throw error;
  }
}

export const storageBackend = () => backend;

/** Ask the browser not to evict our data under storage pressure (best effort). */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    /* ignore */
  }
  return false;
}
