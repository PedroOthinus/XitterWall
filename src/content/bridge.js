(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});
  const { PROTOCOL, getExtApi } = NS;
  const ext = getExtApi();

  let currentConfig = NS.createDefaultConfig();
  let mainReady = false;
  let bootstrapData = null;

  function postToMain(type, payload) {
    try {
      window.postMessage(
        {
          channel: PROTOCOL.CHANNEL,
          source: "bridge",
          type,
          payload,
        },
        window.location.origin
      );
    } catch (_) {
      // ignore
    }
  }

  async function sendToBg(message) {
    if (!ext || !ext.runtime?.sendMessage) return null;
    try {
      return await ext.runtime.sendMessage(message);
    } catch (_) {
      return null;
    }
  }

  function pushBootstrapToMain() {
    if (!bootstrapData) return;
    postToMain(PROTOCOL.TO_MAIN.INIT, {
      config: bootstrapData.config,
      snapshot: bootstrapData.snapshot || [],
      viewerId: bootstrapData.viewerId || null,
    });
    if (NS.domController && typeof NS.domController.onConfigUpdate === "function") {
      NS.domController.onConfigUpdate(bootstrapData.config);
    }
  }

  async function loadBootstrap() {
    const resp = await sendToBg({ type: PROTOCOL.BG.GET_BOOTSTRAP });
    if (resp && resp.ok) {
      currentConfig = NS.sanitizeConfig(resp.config);
      bootstrapData = {
        config: currentConfig,
        snapshot: Array.isArray(resp.snapshot) ? resp.snapshot : [],
        viewerId: resp.viewerId || null,
      };
      pushBootstrapToMain();
    }
  }

  // Escuta mensagens do MAIN world (interceptor.js)
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== PROTOCOL.CHANNEL || data.source !== "main") return;

    switch (data.type) {
      case PROTOCOL.TO_BRIDGE.READY:
        mainReady = true;
        if (bootstrapData) {
          pushBootstrapToMain();
        } else {
          loadBootstrap();
        }
        break;
      case PROTOCOL.TO_BRIDGE.TWEET_DECISION:
        if (data.payload) {
          if (NS.domController && typeof NS.domController.handleDecision === "function") {
            NS.domController.handleDecision(data.payload);
          }
          if (data.payload.action === "hide") {
            sendToBg({
              type: PROTOCOL.BG.RECORD_FILTERED,
              entry: data.payload,
            });
          }
        }
        break;
      case PROTOCOL.TO_BRIDGE.GRAPH_EDGES:
        if (Array.isArray(data.payload) && data.payload.length > 0) {
          sendToBg({
            type: PROTOCOL.BG.GRAPH_UPSERT,
            updates: data.payload,
          });
        }
        break;
      case PROTOCOL.TO_BRIDGE.LOOKUP_STATUS:
        if (data.payload) {
          sendToBg({
            type: PROTOCOL.BG.SET_LOOKUP_STATUS,
            status: data.payload,
          });
        }
        break;
      default:
        break;
    }
  });

  // Escuta broadcasts do background (mudança de config no popup, trust autor, cache limpo)
  if (ext && ext.runtime?.onMessage) {
    ext.runtime.onMessage.addListener((message) => {
      if (!message || !message.type) return;
      if (message.type === PROTOCOL.TO_MAIN.CONFIG_UPDATE && message.config) {
        currentConfig = NS.sanitizeConfig(message.config);
        postToMain(PROTOCOL.TO_MAIN.CONFIG_UPDATE, { config: currentConfig });
        if (NS.domController && typeof NS.domController.onConfigUpdate === "function") {
          NS.domController.onConfigUpdate(currentConfig);
        }
      } else if (message.type === PROTOCOL.TO_MAIN.TRUST_PATCH && Array.isArray(message.updates)) {
        postToMain(PROTOCOL.TO_MAIN.TRUST_PATCH, { updates: message.updates });
      } else if (message.type === PROTOCOL.TO_MAIN.CACHE_CLEARED) {
        postToMain(PROTOCOL.TO_MAIN.CACHE_CLEARED, {});
      }
    });
  }

  NS.bridge = {
    getConfig: () => currentConfig,
    isMainReady: () => mainReady,
    trustAuthor: async (handle) => {
      const resp = await sendToBg({
        type: PROTOCOL.BG.TRUST_AUTHOR,
        handle,
      });
      if (resp && resp.ok && resp.config) {
        currentConfig = NS.sanitizeConfig(resp.config);
        postToMain(PROTOCOL.TO_MAIN.CONFIG_UPDATE, { config: currentConfig });
      }
      return resp;
    },
    postToMain,
  };

  loadBootstrap();
})();
