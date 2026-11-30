// IndexedDB layer for Fiesta sa Ani Tabulator.
// Everything is stored locally, so scores survive refreshes, closing the tab,
// and going offline. The database name is kept from v1 so existing data is kept.
//
// If IndexedDB is blocked (very old browsers / strict private modes), the same
// API falls back to localStorage so the tabulator still works and still
// survives a refresh.

const DB_NAME = "tabulator-db";
const DB_VERSION = 3;
const FALLBACK_KEY = "tabulator-local-backup-v1";

const STORE_CONFIG = {
  judges: { keyPath: "id", autoIncrement: true },
  contestants: { keyPath: "id", autoIncrement: true },
  scores: { keyPath: "key" },
  settings: { keyPath: "key" },
  // Restore points are kept outside clearCompetition()/replaceAll() so a
  // destructive action can always be rolled back.
  snapshots: { keyPath: "id", autoIncrement: true },
};

let dbPromise = null;
let fallback = null;

function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB is not supported in this browser."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      Object.entries(STORE_CONFIG).forEach(([name, options]) => {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, options);
        }
      });
    };

    request.onsuccess = () => {
      const db = request.result;
      // If another tab upgrades the database, close this connection so the
      // next operation reopens the newer version instead of failing.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => reject(request.error || new Error("Could not open the database."));
  }).catch((error) => {
    console.warn("IndexedDB unavailable — switching to localStorage fallback.", error);
    fallback = fallback || createFallback();
    return null;
  });

  return dbPromise;
}

function clone(value) {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

/* ---------------- localStorage fallback ---------------- */

function emptyFallbackData() {
  return {
    judges: [],
    contestants: [],
    scores: [],
    settings: [],
    snapshots: [],
    counters: { judges: 1, contestants: 1, snapshots: 1 },
  };
}

function createFallback() {
  let memory = null;

  const read = () => {
    if (memory) return memory;
    try {
      const parsed = JSON.parse(localStorage.getItem(FALLBACK_KEY) || "null");
      memory = parsed && typeof parsed === "object" ? parsed : emptyFallbackData();
    } catch {
      memory = emptyFallbackData();
    }
    ["judges", "contestants", "scores", "settings", "snapshots"].forEach((store) => {
      if (!Array.isArray(memory[store])) memory[store] = [];
    });
    if (!memory.counters) memory.counters = { judges: 1, contestants: 1, snapshots: 1 };
    if (!memory.counters.snapshots) memory.counters.snapshots = 1;
    return memory;
  };

  const write = () => {
    try {
      localStorage.setItem(FALLBACK_KEY, JSON.stringify(memory));
    } catch (error) {
      console.warn("Could not write to localStorage; keeping data in memory only.", error);
    }
  };

  const nextId = (store) => {
    const data = read();
    const used = new Set(data[store].map((item) => Number(item.id)));
    let id = Math.max(1, Number(data.counters[store]) || 1);
    while (used.has(id)) id += 1;
    data.counters[store] = id + 1;
    return id;
  };

  return {
    getAll(store) {
      return clone(read()[store]);
    },

    get(store, key) {
      const data = read()[store];
      const found = data.find((item) => String(item[store === "scores" || store === "settings" ? "key" : "id"]) === String(key));
      return found ? clone(found) : undefined;
    },

    put(store, value) {
      const data = read();
      const record = clone(value);

      if (store === "judges" || store === "contestants" || store === "snapshots") {
        if (record.id === undefined || record.id === null) record.id = nextId(store);
        const numeric = Number(record.id);
        data.counters[store] = Math.max(Number(data.counters[store]) || 1, numeric + 1);
        const index = data[store].findIndex((item) => item.id === record.id);
        if (index >= 0) data[store][index] = record;
        else data[store].push(record);
        write();
        return record.id;
      }

      const index = data[store].findIndex((item) => item.key === record.key);
      if (index >= 0) data[store][index] = record;
      else data[store].push(record);
      write();
      return record.key;
    },

    remove(store, key) {
      const data = read();
      const field = store === "scores" || store === "settings" ? "key" : "id";
      data[store] = data[store].filter((item) => String(item[field]) !== String(key));
      write();
    },

    clear(store) {
      const data = read();
      data[store] = [];
      write();
    },

    replaceAll({ judges = [], contestants = [], scores = [] }) {
      const data = read();
      data.judges = clone(judges);
      data.contestants = clone(contestants);
      data.scores = clone(scores);
      data.counters = {
        judges: Math.max(1, ...data.judges.map((item) => Number(item.id) + 1), 1),
        contestants: Math.max(1, ...data.contestants.map((item) => Number(item.id) + 1), 1),
        snapshots: Math.max(1, Number(data.counters?.snapshots) || 1),
      };
      write();
    },
  };
}

/* ---------------- IndexedDB operations ---------------- */

function run(storeName, mode, action) {
  return openDB().then((db) => {
    if (!db) return action(null);

    return new Promise((resolve, reject) => {
      let result;
      let request;
      let tx;

      try {
        tx = db.transaction(storeName, mode);
        request = action(tx.objectStore(storeName));
        if (request) request.onsuccess = () => (result = request.result);
      } catch (error) {
        reject(error);
        return;
      }

      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error(`Could not write to "${storeName}".`));
      tx.onabort = () => reject(tx.error || new Error(`The "${storeName}" transaction was aborted.`));
    });
  });
}

const DB = {
  getAll: (store) =>
    run(store, "readonly", (objectStore) => (objectStore ? objectStore.getAll() : fallback.getAll(store))),

  get: (store, key) =>
    run(store, "readonly", (objectStore) => (objectStore ? objectStore.get(key) : fallback.get(store, key))),

  put: (store, value) =>
    run(store, "readwrite", (objectStore) => (objectStore ? objectStore.put(value) : fallback.put(store, value))),

  remove: (store, key) =>
    run(store, "readwrite", (objectStore) => (objectStore ? objectStore.delete(key) : fallback.remove(store, key))),

  clear: (store) =>
    run(store, "readwrite", (objectStore) => (objectStore ? objectStore.clear() : fallback.clear(store))),

  // Replace all competition data in one atomic transaction (used by import).
  async replaceAll({ judges = [], contestants = [], scores = [] }) {
    const db = await openDB();
    if (!db) {
      fallback.replaceAll({ judges, contestants, scores });
      return;
    }

    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(["judges", "contestants", "scores"], "readwrite");
        const judgeStore = tx.objectStore("judges");
        const contestantStore = tx.objectStore("contestants");
        const scoreStore = tx.objectStore("scores");

        judgeStore.clear();
        contestantStore.clear();
        scoreStore.clear();

        judges.forEach((judge) => judgeStore.put(judge));
        contestants.forEach((contestant) => contestantStore.put(contestant));
        scores.forEach((score) => scoreStore.put(score));
      } catch (error) {
        reject(error);
        return;
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Could not import the backup."));
      tx.onabort = () => reject(tx.error || new Error("The import was aborted."));
    });
  },

  // Wipe the whole competition but keep app preferences (criteria, last tab).
  async clearCompetition() {
    await Promise.all([DB.clear("judges"), DB.clear("contestants"), DB.clear("scores")]);
  },

  isFallback: () => Boolean(fallback),
  backendName: () => (fallback ? "localStorage" : "IndexedDB"),
};
