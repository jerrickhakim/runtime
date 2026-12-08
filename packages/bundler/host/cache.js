// Persistent cache for npm fetches. Without this every rebuild re-hits the
// network, which is what will make this feel slow on cellular — not the bundler.
//
// ON iOS: replace the two functions below with a WKScriptMessage round-trip to
// Swift and store on disk. That is the only change needed; nothing else in the
// bundler knows where responses come from.
const DB = 'repogo-bundler';
const STORE = 'http';

let dbPromise;
function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export const cache = {
  // A cache miss must never break a build, so failures degrade to "not cached".
  async get(key) {
    try {
      return await tx('readonly', (s) => s.get(key));
    } catch {
      return undefined;
    }
  },
  async set(key, value) {
    try {
      await tx('readwrite', (s) => s.put(value, key));
    } catch {
      /* quota or private mode — fine, we just refetch next time */
    }
  },
};
