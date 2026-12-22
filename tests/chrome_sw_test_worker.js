"use strict";

// Harness de Web Worker real para testar dist/chrome/background/serviceWorker.js
// com importScripts("/core/...") e IndexedDB reais (idêntico ao Chrome/Edge MV3).
const memStorage = {};
let messageListener = null;
const broadcastLog = [];

globalThis.chrome = {
  runtime: {
    onMessage: {
      addListener(fn) {
        messageListener = fn;
      },
    },
  },
  storage: {
    local: {
      get(keys, cb) {
        const list = Array.isArray(keys) ? keys : [keys];
        const out = {};
        for (const k of list) {
          if (Object.prototype.hasOwnProperty.call(memStorage, k)) {
            out[k] = memStorage[k];
          }
        }
        if (typeof cb === "function") cb(out);
      },
      set(obj, cb) {
        Object.assign(memStorage, obj || {});
        if (typeof cb === "function") cb();
      },
    },
  },
  tabs: {
    onRemoved: {
      addListener() {},
    },
    async query() {
      return [{ id: 42, url: "https://x.com/home" }];
    },
    async sendMessage(tabId, msg) {
      broadcastLog.push({ tabId, msg });
    },
  },
  action: {
    setBadgeText() {
      return Promise.resolve();
    },
    setBadgeBackgroundColor() {
      return Promise.resolve();
    },
  },
};

function callSw(msg, tabId = 42) {
  return new Promise((resolve, reject) => {
    if (typeof messageListener !== "function") {
      return reject(new Error("serviceWorker não registrou chrome.runtime.onMessage"));
    }
    let settled = false;
    const ret = messageListener(msg, { tab: { id: tabId } }, (resp) => {
      if (!settled) {
        settled = true;
        resolve(resp);
      }
    });
    if (ret !== true && !settled) {
      reject(new Error("onMessage listener deve retornar true para resposta assíncrona"));
    }
  });
}

(async () => {
  try {
    // Carrega exatamente o serviceWorker.js empacotado em dist/chrome/
    importScripts("/background/serviceWorker.js");

    const NS = globalThis.__XBF_NS__;
    if (!NS || !NS.PROTOCOL || typeof NS.createGraphCache !== "function") {
      throw new Error("importScripts('/core/...') falhou no serviceWorker.js");
    }

    const { BG } = NS.PROTOCOL;

    // 1. Salva a configuração exata relatada pelo usuário do Edge
    const saveResp = await callSw({
      type: BG.SAVE_CONFIG,
      config: {
        enabled: true,
        debugMode: false,
        activePacks: {
          clickbait: true,
          genderWar: true,
          gamblingScam: true,
          gossipBbb: true,
          politicalRage: true,
        },
        flaggedTerms: ["macro", "white album", "lula", "white album 2", "WA2", "white+album", "white+album2"],
        trustFollowing: false,
        trustFollowers: false,
        minMutuals: 1,
      },
    });
    if (!saveResp?.ok || saveResp.config.flaggedTerms.length !== 7) {
      throw new Error(`SAVE_CONFIG falhou: ${JSON.stringify(saveResp)}`);
    }

    // 2. Verifica GET_BOOTSTRAP retorna config salva
    const bootResp = await callSw({ type: BG.GET_BOOTSTRAP });
    if (!bootResp?.ok || !bootResp.config.flaggedTerms.includes("WA2")) {
      throw new Error(`GET_BOOTSTRAP falhou: ${JSON.stringify(bootResp)}`);
    }

    // 3. Upsert real no IndexedDB + registro de tweet filtrado
    await callSw({ type: BG.CLEAR_CACHE });
    await callSw({
      type: BG.GRAPH_UPSERT,
      updates: [
        { userId: "sw_100", screenName: "amigo_sw", degree: 1, following: true, checkedAt: Date.now() },
        { userId: "sw_200", screenName: "kevinngw808", degree: 0, following: false, checkedAt: Date.now() },
      ],
    });
    await callSw({
      type: BG.RECORD_FILTERED,
      entry: {
        tweetId: "999001",
        targetAuthor: { userId: "sw_200", screenName: "kevinngw808", name: "KEVINNGW808" },
        matchedRule: { raw: "white album 2", source: "custom", sourceLabel: "Regra personalizada" },
        reason: "Fora da bolha",
        snippet: "White Album 2 is peak VN",
        timestamp: Date.now(),
      },
    });

    const statusResp = await callSw({ type: BG.GET_STATUS });
    if (!statusResp?.ok) throw new Error("GET_STATUS falhou");
    if (statusResp.stats.totalFiltered !== 1) {
      throw new Error(`totalFiltered esperado 1, obtido ${statusResp.stats.totalFiltered}`);
    }
    if (statusResp.sessionFiltered !== 1) {
      throw new Error(`sessionFiltered esperado 1, obtido ${statusResp.sessionFiltered}`);
    }
    if (statusResp.graphStats.total !== 2 || statusResp.graphStats.degree1 !== 1) {
      throw new Error(`graphStats inesperado: ${JSON.stringify(statusResp.graphStats)}`);
    }
    if (statusResp.recent.length !== 1 || statusResp.recent[0].authorHandle !== "kevinngw808") {
      throw new Error(`recent inesperado: ${JSON.stringify(statusResp.recent)}`);
    }
    if (broadcastLog.length === 0) {
      throw new Error("broadcastToXTabs não disparou após SAVE_CONFIG");
    }

    // Limpeza
    await callSw({ type: BG.CLEAR_CACHE });
    await callSw({ type: BG.RESET_STATS });

    self.postMessage({ ok: true });
  } catch (err) {
    self.postMessage({ ok: false, error: err?.message || String(err) });
  }
})();
