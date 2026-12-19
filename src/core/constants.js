(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  const PROTOCOL = {
    CHANNEL: "xbf:v1",
    TO_MAIN: {
      INIT: "XBF_INIT",
      CONFIG_UPDATE: "XBF_CONFIG_UPDATE",
      TRUST_SNAPSHOT: "XBF_TRUST_SNAPSHOT",
      TRUST_PATCH: "XBF_TRUST_PATCH",
      CACHE_CLEARED: "XBF_CACHE_CLEARED",
    },
    TO_BRIDGE: {
      READY: "XBF_MAIN_READY",
      TWEET_DECISION: "XBF_TWEET_DECISION",
      GRAPH_EDGES: "XBF_GRAPH_EDGES",
      STATS_DELTA: "XBF_STATS_DELTA",
      LOOKUP_STATUS: "XBF_LOOKUP_STATUS",
    },
    BG: {
      GET_BOOTSTRAP: "XBF_BG_GET_BOOTSTRAP",
      SAVE_CONFIG: "XBF_BG_SAVE_CONFIG",
      GRAPH_UPSERT: "XBF_BG_GRAPH_UPSERT",
      RECORD_FILTERED: "XBF_BG_RECORD_FILTERED",
      TRUST_AUTHOR: "XBF_BG_TRUST_AUTHOR",
      UNTRUST_AUTHOR: "XBF_BG_UNTRUST_AUTHOR",
      CLEAR_CACHE: "XBF_BG_CLEAR_CACHE",
      RESET_STATS: "XBF_BG_RESET_STATS",
      GET_STATUS: "XBF_BG_GET_STATUS",
      SET_LOOKUP_STATUS: "XBF_BG_SET_LOOKUP_STATUS",
      EXPORT_DATA: "XBF_BG_EXPORT_DATA",
      IMPORT_DATA: "XBF_BG_IMPORT_DATA",
    },
  };

  const CACHE_CONSTANTS = {
    DB_NAME: "x_bubblefilter_graph_v1",
    DB_VERSION: 1,
    STORE_NAME: "accounts",
    TTL_MS: 7 * 24 * 60 * 60 * 1000, // 7 dias
    MAX_ENTRIES: 25000,
    PRUNE_BATCH: 2000,
    NEGATIVE_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  };

  const LOOKUP_CONSTANTS = {
    MIN_INTERVAL_MS: 3500,
    JITTER_MS: 1200,
    MAX_REQUESTS_PER_WINDOW: 20,
    WINDOW_MS: 15 * 60 * 1000, // 15 min
    MAX_QUEUE_SIZE: 30,
    COOLDOWN_FIRST_MS: 5 * 60 * 1000,
    COOLDOWN_SECOND_MS: 30 * 60 * 1000,
  };

  const STORAGE_KEYS = {
    CONFIG: "xbf_config_v1",
    STATS: "xbf_stats_v1",
    RECENT: "xbf_recent_v1",
  };

  const MAX_RECENT_ITEMS = 50;

  const DEFAULT_SURFACES = {
    HomeTimeline: true,
    HomeLatestTimeline: true,
    SearchTimeline: true,
    TweetDetail: true,
    ListLatestTweetsTimeline: true,
    UserTweets: false,
  };

  const DEFAULT_PACKS = {
    clickbait: true,
    genderWar: true,
    gamblingScam: true,
    gossipBbb: false,
    politicalRage: false,
  };

  function createDefaultConfig() {
    return {
      schemaVersion: 1,
      enabled: true,
      debugMode: false,
      activePacks: { ...DEFAULT_PACKS },
      disabledPackRules: {},
      flaggedTerms: [],
      interestWhitelist: [],
      trustedAuthors: [],
      blockedAuthors: [],
      minMutuals: 1,
      trustFollowing: true,
      trustFollowers: false,
      useNativeSocialContext: true,
      enableActiveLookup: true,
      checkQuoteAuthor: true,
      checkRetweetOriginalAuthor: true,
      surfaces: { ...DEFAULT_SURFACES },
    };
  }

  function createDefaultStats() {
    return {
      totalFiltered: 0,
      totalAllowedByWhitelist: 0,
      totalAllowedByTrust: 0,
      totalPendingResolvedAllow: 0,
      totalPendingResolvedHide: 0,
      byPack: {},
      lastFilteredAt: 0,
    };
  }

  function sanitizeConfig(raw) {
    const base = createDefaultConfig();
    if (!raw || typeof raw !== "object") return base;

    base.schemaVersion = 1;
    if (typeof raw.enabled === "boolean") base.enabled = raw.enabled;
    if (typeof raw.debugMode === "boolean") base.debugMode = raw.debugMode;

    if (raw.activePacks && typeof raw.activePacks === "object") {
      for (const k of Object.keys(DEFAULT_PACKS)) {
        if (typeof raw.activePacks[k] === "boolean") {
          base.activePacks[k] = raw.activePacks[k];
        }
      }
    }

    if (raw.disabledPackRules && typeof raw.disabledPackRules === "object") {
      const cleaned = {};
      for (const [k, v] of Object.entries(raw.disabledPackRules)) {
        if (Array.isArray(v)) {
          cleaned[k] = v.filter((x) => typeof x === "string" && x.trim().length > 0).slice(0, 500);
        }
      }
      base.disabledPackRules = cleaned;
    }

    const cleanStringList = (arr, lowercaseHandles = false) => {
      if (!Array.isArray(arr)) return [];
      const seen = new Set();
      const out = [];
      for (const item of arr) {
        if (typeof item !== "string") continue;
        let val = item.trim();
        if (!val) continue;
        if (lowercaseHandles) {
          val = val.replace(/^@+/, "").toLowerCase();
          if (!val) continue;
        }
        const key = val.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(val);
        if (out.length >= 1000) break;
      }
      return out;
    };

    base.flaggedTerms = cleanStringList(raw.flaggedTerms);
    base.interestWhitelist = cleanStringList(raw.interestWhitelist);
    base.trustedAuthors = cleanStringList(raw.trustedAuthors, true);
    base.blockedAuthors = cleanStringList(raw.blockedAuthors, true);

    if (Number.isFinite(Number(raw.minMutuals))) {
      base.minMutuals = Math.max(0, Math.min(50, Math.floor(Number(raw.minMutuals))));
    }

    for (const boolKey of [
      "trustFollowing",
      "trustFollowers",
      "useNativeSocialContext",
      "enableActiveLookup",
      "checkQuoteAuthor",
      "checkRetweetOriginalAuthor",
    ]) {
      if (typeof raw[boolKey] === "boolean") base[boolKey] = raw[boolKey];
    }

    if (raw.surfaces && typeof raw.surfaces === "object") {
      for (const s of Object.keys(DEFAULT_SURFACES)) {
        if (typeof raw.surfaces[s] === "boolean") {
          base.surfaces[s] = raw.surfaces[s];
        }
      }
    }

    return base;
  }

  function getExtApi() {
    if (typeof globalThis.browser !== "undefined" && globalThis.browser?.runtime) {
      return globalThis.browser;
    }
    if (typeof globalThis.chrome !== "undefined" && globalThis.chrome?.runtime) {
      return globalThis.chrome;
    }
    return null;
  }

  function isValidScreenName(handle) {
    return typeof handle === "string" && /^[a-z0-9_]{1,30}$/i.test(handle.replace(/^@/, ""));
  }

  NS.PROTOCOL = PROTOCOL;
  NS.CACHE_CONSTANTS = CACHE_CONSTANTS;
  NS.LOOKUP_CONSTANTS = LOOKUP_CONSTANTS;
  NS.STORAGE_KEYS = STORAGE_KEYS;
  NS.MAX_RECENT_ITEMS = MAX_RECENT_ITEMS;
  NS.DEFAULT_SURFACES = DEFAULT_SURFACES;
  NS.DEFAULT_PACKS = DEFAULT_PACKS;
  NS.createDefaultConfig = createDefaultConfig;
  NS.createDefaultStats = createDefaultStats;
  NS.sanitizeConfig = sanitizeConfig;
  NS.getExtApi = getExtApi;
  NS.isValidScreenName = isValidScreenName;
})();
