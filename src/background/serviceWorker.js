(() => {
  "use strict";
  // No Chrome MV3 service worker, importa os módulos core.
  // No Firefox MV3 background.scripts, eles já vêm listados antes no manifest.
  if (typeof importScripts === "function" && !globalThis.__XBF_NS__?.PROTOCOL) {
    importScripts("../core/constants.js", "../core/presets.js");
    if (typeof globalThis.__XBF_NS__?.createGraphCache !== "function") {
      try {
        importScripts("../core/graphCache.js");
      } catch (_) {
        // GraphCache será conectado no Checkpoint 3
      }
    }
  }

  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});
  const {
    PROTOCOL,
    STORAGE_KEYS,
    MAX_RECENT_ITEMS,
    createDefaultConfig,
    createDefaultStats,
    sanitizeConfig,
    getExtApi,
  } = NS;

  const ext = getExtApi();
  let cacheConfig = createDefaultConfig();
  let cacheStats = createDefaultStats();
  let cacheRecent = [];
  let sessionCountsByTab = new Map();
  let lookupStatus = {
    state: "standby",
    queued: 0,
    requestsInWindow: 0,
    maxPerWindow: 20,
    hasQueryId: false,
  };

  const graphCache =
    typeof NS.createGraphCache === "function" ? NS.createGraphCache() : null;

  let initialized = false;
  let initPromise = null;

  async function storageGet(keys) {
    if (!ext?.storage?.local) return {};
    return new Promise((resolve) => {
      try {
        const res = ext.storage.local.get(keys, (data) => resolve(data || {}));
        if (res && typeof res.then === "function") {
          res.then((d) => resolve(d || {})).catch(() => resolve({}));
        }
      } catch (_) {
        resolve({});
      }
    });
  }

  async function storageSet(obj) {
    if (!ext?.storage?.local) return;
    return new Promise((resolve) => {
      try {
        const res = ext.storage.local.set(obj, () => resolve());
        if (res && typeof res.then === "function") {
          res.then(() => resolve()).catch(() => resolve());
        }
      } catch (_) {
        resolve();
      }
    });
  }

  async function ensureInit() {
    if (initialized) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      const data = await storageGet([
        STORAGE_KEYS.CONFIG,
        STORAGE_KEYS.STATS,
        STORAGE_KEYS.RECENT,
      ]);
      cacheConfig = sanitizeConfig(data[STORAGE_KEYS.CONFIG]);
      cacheStats = {
        ...createDefaultStats(),
        ...(data[STORAGE_KEYS.STATS] || {}),
      };
      cacheRecent = Array.isArray(data[STORAGE_KEYS.RECENT])
        ? data[STORAGE_KEYS.RECENT].slice(0, MAX_RECENT_ITEMS)
        : [];
      if (graphCache) {
        try {
          await graphCache.init();
        } catch (_) {
          // fail-open
        }
      }
      initialized = true;
    })();

    return initPromise;
  }

  function updateBadge(tabId) {
    if (!tabId || !ext?.action?.setBadgeText) return;
    const count = sessionCountsByTab.get(tabId) || 0;
    try {
      const p1 = ext.action.setBadgeText({
        tabId,
        text: count > 0 ? (count > 99 ? "99+" : String(count)) : "",
      });
      if (p1 && typeof p1.catch === "function") p1.catch(() => {});
      if (ext.action.setBadgeBackgroundColor) {
        const p2 = ext.action.setBadgeBackgroundColor({
          tabId,
          color: cacheConfig.enabled ? "#1d9bf0" : "#536471",
        });
        if (p2 && typeof p2.catch === "function") p2.catch(() => {});
      }
    } catch (_) {
      // ignore
    }
  }

  async function broadcastToXTabs(message) {
    if (!ext?.tabs?.query) return;
    try {
      const tabs = await ext.tabs.query({
        url: [
          "https://x.com/*",
          "https://mobile.x.com/*",
          "https://twitter.com/*",
          "https://mobile.twitter.com/*",
        ],
      });
      for (const tab of tabs || []) {
        if (!tab.id) continue;
        try {
          const p = ext.tabs.sendMessage(tab.id, message);
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch (_) {
          // ignore tabs sem content script
        }
      }
    } catch (_) {
      // ignore
    }
  }

  async function saveConfig(nextConfig) {
    cacheConfig = sanitizeConfig(nextConfig);
    await storageSet({ [STORAGE_KEYS.CONFIG]: cacheConfig });
    await broadcastToXTabs({
      type: PROTOCOL.TO_MAIN.CONFIG_UPDATE,
      config: cacheConfig,
    });
    return cacheConfig;
  }

  async function recordFiltered(entry, tabId) {
    cacheStats.totalFiltered = (cacheStats.totalFiltered || 0) + 1;
    cacheStats.lastFilteredAt = Date.now();
    const packKey = entry?.matchedRule?.source || "custom";
    cacheStats.byPack = cacheStats.byPack || {};
    cacheStats.byPack[packKey] = (cacheStats.byPack[packKey] || 0) + 1;

    if (entry?.resolvedFromPending) {
      cacheStats.totalPendingResolvedHide = (cacheStats.totalPendingResolvedHide || 0) + 1;
    }

    const compact = {
      tweetId: entry?.tweetId || null,
      authorHandle: entry?.targetAuthor?.screenName || "",
      authorName: entry?.targetAuthor?.name || "",
      targetRole: entry?.targetRole || "main",
      ruleRaw: entry?.matchedRule?.raw || "",
      ruleSource: packKey,
      ruleSourceLabel: entry?.matchedRule?.sourceLabel || packKey,
      reason: entry?.reason || "",
      snippet: String(entry?.snippet || "").slice(0, 140),
      timestamp: entry?.timestamp || Date.now(),
    };

    // Deduplica por tweetId no topo
    if (compact.tweetId) {
      cacheRecent = cacheRecent.filter((r) => r.tweetId !== compact.tweetId);
    }
    cacheRecent.unshift(compact);
    if (cacheRecent.length > MAX_RECENT_ITEMS) {
      cacheRecent.length = MAX_RECENT_ITEMS;
    }

    if (tabId) {
      sessionCountsByTab.set(tabId, (sessionCountsByTab.get(tabId) || 0) + 1);
      updateBadge(tabId);
    }

    await storageSet({
      [STORAGE_KEYS.STATS]: cacheStats,
      [STORAGE_KEYS.RECENT]: cacheRecent,
    });
  }

  async function handleMessage(message, sender) {
    await ensureInit();
    const tabId = sender?.tab?.id;

    switch (message?.type) {
      case PROTOCOL.BG.GET_BOOTSTRAP: {
        let snapshot = [];
        if (graphCache) {
          try {
            snapshot = await graphCache.exportCompactSnapshot();
          } catch (_) {
            snapshot = [];
          }
        }
        return {
          ok: true,
          config: cacheConfig,
          snapshot,
          viewerId: null,
        };
      }

      case PROTOCOL.BG.SAVE_CONFIG: {
        const saved = await saveConfig(message.config);
        return { ok: true, config: saved };
      }

      case PROTOCOL.BG.TRUST_AUTHOR: {
        const handle = String(message.handle || "")
          .replace(/^@+/, "")
          .trim()
          .toLowerCase();
        if (!handle) return { ok: false, error: "Handle inválido" };
        if (!cacheConfig.trustedAuthors.includes(handle)) {
          cacheConfig.trustedAuthors = [...cacheConfig.trustedAuthors, handle];
        }
        cacheConfig.blockedAuthors = cacheConfig.blockedAuthors.filter((h) => h !== handle);
        const saved = await saveConfig(cacheConfig);
        return { ok: true, config: saved };
      }

      case PROTOCOL.BG.UNTRUST_AUTHOR: {
        const handle = String(message.handle || "")
          .replace(/^@+/, "")
          .trim()
          .toLowerCase();
        cacheConfig.trustedAuthors = cacheConfig.trustedAuthors.filter((h) => h !== handle);
        const saved = await saveConfig(cacheConfig);
        return { ok: true, config: saved };
      }

      case PROTOCOL.BG.GRAPH_UPSERT: {
        if (graphCache && Array.isArray(message.updates) && message.updates.length > 0) {
          try {
            await graphCache.putBatch(message.updates);
          } catch (_) {
            // fail-open
          }
        }
        return { ok: true };
      }

      case PROTOCOL.BG.RECORD_FILTERED: {
        await recordFiltered(message.entry, tabId);
        return { ok: true };
      }

      case PROTOCOL.BG.SET_LOOKUP_STATUS: {
        if (message.status && typeof message.status === "object") {
          lookupStatus = { ...lookupStatus, ...message.status };
        }
        return { ok: true };
      }

      case PROTOCOL.BG.CLEAR_CACHE: {
        if (graphCache) {
          try {
            await graphCache.clear();
          } catch (_) {
            // ignore
          }
        }
        await broadcastToXTabs({ type: PROTOCOL.TO_MAIN.CACHE_CLEARED });
        return { ok: true };
      }

      case PROTOCOL.BG.RESET_STATS: {
        cacheStats = createDefaultStats();
        cacheRecent = [];
        sessionCountsByTab.clear();
        await storageSet({
          [STORAGE_KEYS.STATS]: cacheStats,
          [STORAGE_KEYS.RECENT]: cacheRecent,
        });
        return { ok: true, stats: cacheStats, recent: cacheRecent };
      }

      case PROTOCOL.BG.GET_STATUS: {
        let graphStats = { total: 0, degree1: 0, degree2: 0 };
        if (graphCache) {
          try {
            graphStats = await graphCache.getStats();
          } catch (_) {
            // ignore
          }
        }
        let sessionTotal = 0;
        for (const c of sessionCountsByTab.values()) sessionTotal += c;
        return {
          ok: true,
          config: cacheConfig,
          stats: cacheStats,
          recent: cacheRecent,
          sessionFiltered: sessionTotal,
          graphStats,
          lookupStatus,
        };
      }

      case PROTOCOL.BG.EXPORT_DATA: {
        return {
          ok: true,
          payload: {
            app: "XitterWall",
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            config: cacheConfig,
          },
        };
      }

      case PROTOCOL.BG.IMPORT_DATA: {
        const raw = message.payload;
        const mode = message.mode === "merge" ? "merge" : "replace";
        if (!raw || typeof raw !== "object" || !raw.config || typeof raw.config !== "object") {
          return { ok: false, error: "Formato inválido: campo 'config' ausente." };
        }
        const incoming = sanitizeConfig(raw.config);
        let merged = incoming;
        if (mode === "merge") {
          const uniq = (a, b) => Array.from(new Set([...(a || []), ...(b || [])]));
          merged = sanitizeConfig({
            ...cacheConfig,
            flaggedTerms: uniq(cacheConfig.flaggedTerms, incoming.flaggedTerms),
            interestWhitelist: uniq(cacheConfig.interestWhitelist, incoming.interestWhitelist),
            trustedAuthors: uniq(cacheConfig.trustedAuthors, incoming.trustedAuthors),
            blockedAuthors: uniq(cacheConfig.blockedAuthors, incoming.blockedAuthors),
          });
        }
        const saved = await saveConfig(merged);
        return { ok: true, config: saved };
      }

      default:
        return { ok: false, error: "Unknown message type" };
    }
  }

  if (ext?.runtime?.onMessage) {
    ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
      handleMessage(message, sender)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;
    });
  }

  if (ext?.tabs?.onRemoved) {
    ext.tabs.onRemoved.addListener((tabId) => {
      sessionCountsByTab.delete(tabId);
    });
  }

  ensureInit();
})();
