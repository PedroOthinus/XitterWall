(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  function createGraphCache(customOptions = {}) {
    const cfg = {
      dbName: customOptions.dbName || NS.CACHE_CONSTANTS?.DB_NAME || "xitterwall_graph_v1",
      dbVersion: customOptions.dbVersion || NS.CACHE_CONSTANTS?.DB_VERSION || 1,
      storeName: customOptions.storeName || NS.CACHE_CONSTANTS?.STORE_NAME || "accounts",
      ttlMs: customOptions.ttlMs || NS.CACHE_CONSTANTS?.TTL_MS || 7 * 24 * 60 * 60 * 1000,
      maxEntries: customOptions.maxEntries || NS.CACHE_CONSTANTS?.MAX_ENTRIES || 25000,
      pruneBatch: customOptions.pruneBatch || NS.CACHE_CONSTANTS?.PRUNE_BATCH || 2000,
    };

    let db = null;
    let initPromise = null;

    function init() {
      if (db) return Promise.resolve(db);
      if (initPromise) return initPromise;

      if (typeof indexedDB === "undefined") {
        return Promise.resolve(null);
      }

      initPromise = new Promise((resolve, reject) => {
        try {
          const req = indexedDB.open(cfg.dbName, cfg.dbVersion);

          req.onupgradeneeded = (event) => {
            const database = event.target.result;
            if (!database.objectStoreNames.contains(cfg.storeName)) {
              const store = database.createObjectStore(cfg.storeName, { keyPath: "userId" });
              store.createIndex("checkedAt", "checkedAt", { unique: false });
              store.createIndex("degree", "degree", { unique: false });
            }
          };

          req.onsuccess = () => {
            db = req.result;
            db.onclose = () => {
              db = null;
              initPromise = null;
            };
            resolve(db);
          };

          req.onerror = () => {
            initPromise = null;
            reject(req.error || new Error("IndexedDB open failed"));
          };
        } catch (err) {
          initPromise = null;
          reject(err);
        }
      });

      return initPromise;
    }

    async function get(userId) {
      const database = await init();
      if (!database || !userId) return null;

      return new Promise((resolve) => {
        try {
          const tx = database.transaction(cfg.storeName, "readonly");
          const req = tx.objectStore(cfg.storeName).get(String(userId));
          req.onsuccess = () => {
            const rec = req.result || null;
            if (!rec) return resolve(null);
            // TTL de 7 dias para entradas de 2º grau / negativas
            if (rec.degree !== 1 && rec.checkedAt > 0 && Date.now() - rec.checkedAt > cfg.ttlMs) {
              return resolve(null);
            }
            resolve(rec);
          };
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    }

    function mergeRecord(prev, patch) {
      const now = Date.now();
      const base = prev || {
        userId: String(patch.userId),
        degree: 0,
        mutualCount: null,
        following: undefined,
        followedBy: undefined,
        screenName: "",
        checkedAt: 0,
      };

      const next = { ...base };
      if (patch.screenName) next.screenName = String(patch.screenName).toLowerCase();

      if (typeof patch.following === "boolean") {
        next.following = patch.following;
        if (patch.following) {
          next.degree = 1;
        } else if (base.degree === 1) {
          next.degree = typeof next.mutualCount === "number" && next.mutualCount > 0 ? 2 : 0;
        }
      }

      if (typeof patch.followedBy === "boolean") {
        next.followedBy = patch.followedBy;
      }

      if (typeof patch.mutualCount === "number") {
        next.mutualCount = Math.max(0, Math.floor(patch.mutualCount));
        if (next.degree !== 1) {
          next.degree = next.mutualCount > 0 ? 2 : 0;
        }
      }

      if (patch.degree === 1) {
        next.degree = 1;
      }

      next.checkedAt = typeof patch.checkedAt === "number" ? patch.checkedAt : now;
      return next;
    }

    async function enforceCap(database) {
      return new Promise((resolve) => {
        try {
          const tx = database.transaction(cfg.storeName, "readwrite");
          const store = tx.objectStore(cfg.storeName);
          const countReq = store.count();

          countReq.onsuccess = () => {
            const total = countReq.result || 0;
            if (total <= cfg.maxEntries) {
              return;
            }
            const toRemove = Math.min(cfg.pruneBatch, total - cfg.maxEntries);
            let removed = 0;
            const index = store.index("checkedAt");
            const cursorReq = index.openCursor();
            cursorReq.onsuccess = (ev) => {
              const cursor = ev.target.result;
              if (!cursor || removed >= toRemove) return;
              // Prioriza remover entradas que não são 1º grau primeiro
              if (cursor.value.degree !== 1) {
                cursor.delete();
                removed += 1;
              }
              cursor.continue();
            };
          };

          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }

    async function putBatch(updates) {
      if (!Array.isArray(updates) || updates.length === 0) return 0;
      const database = await init();
      if (!database) return 0;

      const written = await new Promise((resolve) => {
        try {
          const tx = database.transaction(cfg.storeName, "readwrite");
          const store = tx.objectStore(cfg.storeName);
          let count = 0;

          for (const patch of updates) {
            if (!patch || !patch.userId) continue;
            const uid = String(patch.userId);
            const getReq = store.get(uid);
            getReq.onsuccess = () => {
              const merged = mergeRecord(getReq.result || null, { ...patch, userId: uid });
              store.put(merged);
              count += 1;
            };
          }

          tx.oncomplete = () => resolve(count);
          tx.onerror = () => resolve(count);
        } catch (_) {
          resolve(0);
        }
      });

      if (written > 0) {
        await enforceCap(database);
      }
      return written;
    }

    async function exportCompactSnapshot(limit = 10000) {
      const database = await init();
      if (!database) return [];

      const now = Date.now();
      return new Promise((resolve) => {
        try {
          const tx = database.transaction(cfg.storeName, "readonly");
          const store = tx.objectStore(cfg.storeName);
          const out = [];
          const req = store.openCursor();

          req.onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (!cursor || out.length >= limit) {
              return resolve(out);
            }
            const rec = cursor.value;
            const isExpired = rec.degree !== 1 && rec.checkedAt > 0 && now - rec.checkedAt > cfg.ttlMs;
            if (!isExpired) {
              out.push({
                userId: rec.userId,
                degree: rec.degree,
                mutualCount: rec.mutualCount,
                following: rec.following,
                followedBy: rec.followedBy,
                checkedAt: rec.checkedAt,
                screenName: rec.screenName || "",
              });
            }
            cursor.continue();
          };
          req.onerror = () => resolve(out);
        } catch (_) {
          resolve([]);
        }
      });
    }

    async function getStats() {
      const database = await init();
      if (!database) return { total: 0, degree1: 0, degree2: 0 };

      const now = Date.now();
      return new Promise((resolve) => {
        try {
          const tx = database.transaction(cfg.storeName, "readonly");
          const store = tx.objectStore(cfg.storeName);
          let total = 0;
          let degree1 = 0;
          let degree2 = 0;
          const req = store.openCursor();

          req.onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (!cursor) return resolve({ total, degree1, degree2 });
            const rec = cursor.value;
            const isExpired = rec.degree !== 1 && rec.checkedAt > 0 && now - rec.checkedAt > cfg.ttlMs;
            if (!isExpired) {
              total += 1;
              if (rec.degree === 1) degree1 += 1;
              else if (rec.degree === 2 || (typeof rec.mutualCount === "number" && rec.mutualCount > 0)) {
                degree2 += 1;
              }
            }
            cursor.continue();
          };
          req.onerror = () => resolve({ total: 0, degree1: 0, degree2: 0 });
        } catch (_) {
          resolve({ total: 0, degree1: 0, degree2: 0 });
        }
      });
    }

    async function clear() {
      const database = await init();
      if (!database) return;
      return new Promise((resolve) => {
        try {
          const tx = database.transaction(cfg.storeName, "readwrite");
          tx.objectStore(cfg.storeName).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }

    return {
      init,
      get,
      putBatch,
      exportCompactSnapshot,
      getStats,
      clear,
    };
  }

  NS.createGraphCache = createGraphCache;
})();
