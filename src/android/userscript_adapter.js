(() => {
  "use strict";
  // Adaptador standalone para navegadores Android com suporte a Userscripts
  // (Via Browser, Cromite, Soul, AdGuard, Tampermonkey, Violentmonkey, etc.)
  // NÃO é carregado pela WebExtension (manifest.json).
  const NS = globalThis.__XBF_NS__;
  if (!NS || !NS.PROTOCOL || !NS.createDefaultConfig) return;

  const {
    PROTOCOL,
    PACKS,
    WHITELIST_STARTERS,
    STORAGE_KEYS,
    MAX_RECENT_ITEMS,
    createDefaultConfig,
    createDefaultStats,
    sanitizeConfig,
    validateRule,
  } = NS;

  const APP_VERSION = NS.__APP_VERSION__ || "1.2.2";

  function lsGet(key) {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function lsSet(key, value) {
    try {
      globalThis.localStorage?.setItem(key, JSON.stringify(value));
    } catch (_) {
      // fail-open
    }
  }

  let currentConfig = sanitizeConfig(lsGet(STORAGE_KEYS.CONFIG));
  let stats = { ...createDefaultStats(), ...(lsGet(STORAGE_KEYS.STATS) || {}) };
  let recent = Array.isArray(lsGet(STORAGE_KEYS.RECENT))
    ? lsGet(STORAGE_KEYS.RECENT).slice(0, MAX_RECENT_ITEMS)
    : [];
  let sessionFiltered = 0;
  let mainReady = false;
  let lookupStatus = { state: "standby" };
  let graphStats = { total: 0, degree1: 0, degree2: 0 };

  const graphCache =
    typeof NS.createGraphCache === "function" ? NS.createGraphCache() : null;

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
      // fail-open
    }
  }

  async function pushBootstrap() {
    let snapshot = [];
    if (graphCache) {
      try {
        await graphCache.init();
        snapshot = await graphCache.exportCompactSnapshot();
        graphStats = await graphCache.getStats();
      } catch (_) {
        snapshot = [];
      }
    }
    postToMain(PROTOCOL.TO_MAIN.INIT, {
      config: currentConfig,
      snapshot,
      viewerId: null,
    });
    if (NS.domController && typeof NS.domController.onConfigUpdate === "function") {
      NS.domController.onConfigUpdate(currentConfig);
    }
  }

  function saveConfig(next) {
    currentConfig = sanitizeConfig(next);
    lsSet(STORAGE_KEYS.CONFIG, currentConfig);
    postToMain(PROTOCOL.TO_MAIN.CONFIG_UPDATE, { config: currentConfig });
    if (NS.domController && typeof NS.domController.onConfigUpdate === "function") {
      NS.domController.onConfigUpdate(currentConfig);
    }
    updateFabState();
    if (drawerOpen) renderDrawer();
    return currentConfig;
  }

  function recordFiltered(entry) {
    stats.totalFiltered = (stats.totalFiltered || 0) + 1;
    stats.lastFilteredAt = Date.now();
    sessionFiltered += 1;

    const packKey = entry?.matchedRule?.source || "custom";
    stats.byPack = stats.byPack || {};
    stats.byPack[packKey] = (stats.byPack[packKey] || 0) + 1;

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
    if (compact.tweetId) {
      recent = recent.filter((r) => r.tweetId !== compact.tweetId);
    }
    recent.unshift(compact);
    if (recent.length > MAX_RECENT_ITEMS) recent.length = MAX_RECENT_ITEMS;

    lsSet(STORAGE_KEYS.STATS, stats);
    lsSet(STORAGE_KEYS.RECENT, recent);
    updateFabState();
  }

  function trustAuthor(handle) {
    const clean = String(handle || "")
      .replace(/^@+/, "")
      .trim()
      .toLowerCase();
    if (!clean) return Promise.resolve({ ok: false, error: "Handle inválido" });
    const nextTrusted = currentConfig.trustedAuthors.includes(clean)
      ? currentConfig.trustedAuthors
      : [...currentConfig.trustedAuthors, clean];
    const nextBlocked = currentConfig.blockedAuthors.filter((h) => h !== clean);
    const saved = saveConfig({
      ...currentConfig,
      trustedAuthors: nextTrusted,
      blockedAuthors: nextBlocked,
    });
    return Promise.resolve({ ok: true, config: saved });
  }

  // Escuta mensagens vindas do interceptor.js (MAIN world)
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== PROTOCOL.CHANNEL || data.source !== "main") return;

    switch (data.type) {
      case PROTOCOL.TO_BRIDGE.READY:
        mainReady = true;
        pushBootstrap();
        break;
      case PROTOCOL.TO_BRIDGE.TWEET_DECISION:
        if (data.payload) {
          if (NS.domController && typeof NS.domController.handleDecision === "function") {
            NS.domController.handleDecision(data.payload);
          }
          if (data.payload.action === "hide") {
            recordFiltered(data.payload);
          }
        }
        break;
      case PROTOCOL.TO_BRIDGE.GRAPH_EDGES:
        if (graphCache && Array.isArray(data.payload) && data.payload.length > 0) {
          graphCache.putBatch(data.payload).catch(() => {});
        }
        break;
      case PROTOCOL.TO_BRIDGE.LOOKUP_STATUS:
        if (data.payload && typeof data.payload === "object") {
          lookupStatus = { ...lookupStatus, ...data.payload };
        }
        break;
      default:
        break;
    }
  });

  // Interface esperada por domController.js
  NS.bridge = {
    getConfig: () => currentConfig,
    isMainReady: () => mainReady,
    trustAuthor,
    postToMain,
  };

  // =========================================================================
  // CSS injetado + UI mobile (FAB + Bottom Sheet) — zero innerHTML
  // =========================================================================
  const USERSCRIPT_UI_CSS = `
.xbf-us-fab {
  position: fixed;
  right: 14px;
  bottom: calc(74px + env(safe-area-inset-bottom, 0px));
  z-index: 2147483000;
  width: 46px;
  height: 46px;
  border-radius: 999px;
  border: 1px solid rgba(29, 155, 240, 0.45);
  background: rgba(15, 20, 25, 0.92);
  color: #1d9bf0;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  backdrop-filter: blur(8px);
}
.xbf-us-fab.is-paused {
  border-color: rgba(148, 163, 184, 0.35);
  color: #94a3b8;
}
.xbf-us-fab-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: #1d9bf0;
  color: #ffffff;
  font: 700 10px/18px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  text-align: center;
  box-sizing: border-box;
}
.xbf-us-fab-badge[hidden] { display: none !important; }
.xbf-us-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483001;
  background: rgba(0, 0, 0, 0.62);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.xbf-us-drawer {
  color-scheme: dark;
  box-sizing: border-box;
  width: 100%;
  max-width: 520px;
  max-height: 84vh;
  max-height: 84dvh;
  background: #0b0e14;
  color: #f1f5f9;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 18px 18px 0 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  padding-bottom: env(safe-area-inset-bottom, 0px);
  box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.55);
}
.xbf-us-drawer * {
  box-sizing: border-box;
}
.xbf-us-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  background: #11151e;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.xbf-us-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.xbf-us-title {
  font-size: 15px;
  font-weight: 700;
  color: #f1f5f9;
}
.xbf-us-sub {
  font-size: 11px;
  font-weight: 600;
  color: #10b981;
}
.xbf-us-sub.is-debug { color: #fbbf24; }
.xbf-us-sub.is-paused { color: #7c8798; }
.xbf-us-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.xbf-us-pill {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #171d29;
  color: #cbd5e1;
  border-radius: 999px;
  padding: 6px 11px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  min-height: 34px;
  flex-shrink: 0;
  touch-action: manipulation;
}
.xbf-us-pill.is-active {
  background: rgba(29, 155, 240, 0.16);
  border-color: rgba(29, 155, 240, 0.5);
  color: #38bdf8;
}
.xbf-us-pill.is-debug {
  background: rgba(245, 158, 11, 0.14);
  border-color: rgba(245, 158, 11, 0.45);
  color: #fbbf24;
}
.xbf-us-close {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: transparent;
  color: #cbd5e1;
  border-radius: 999px;
  width: 34px;
  height: 34px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-family: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  touch-action: manipulation;
}
.xbf-us-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 8px 12px;
  background: #0b0e14;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.xbf-us-tab {
  appearance: none;
  border: 1px solid transparent;
  background: #11151e;
  color: #7c8798;
  border-radius: 8px;
  padding: 8px 4px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  min-height: 36px;
  min-width: 0;
  touch-action: manipulation;
}
.xbf-us-tab.is-active {
  background: #171d29;
  border-color: rgba(255, 255, 255, 0.12);
  color: #f1f5f9;
}
.xbf-us-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
  padding: 12px 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.xbf-us-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  background: #11151e;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
}
.xbf-us-row-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}
.xbf-us-row-title { font-size: 13px; font-weight: 600; color: #f1f5f9; }
.xbf-us-row-desc { font-size: 11px; color: #7c8798; }
.xbf-us-section {
  font-size: 11px;
  font-weight: 700;
  color: #7c8798;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  margin-top: 4px;
}
.xbf-us-input-row {
  display: flex;
  gap: 7px;
}
.xbf-us-input, .xbf-us-textarea {
  flex: 1;
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  background: #11151e;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 9px;
  color: #f1f5f9;
  font-family: inherit;
  font-size: 16px;
  padding: 8px 10px;
  outline: none;
}
.xbf-us-textarea {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  resize: vertical;
}
.xbf-us-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #171d29;
  color: #f1f5f9;
  border-radius: 999px;
  padding: 7px 13px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  min-height: 36px;
  white-space: nowrap;
  flex-shrink: 0;
  touch-action: manipulation;
}
.xbf-us-btn-primary {
  background: #1d9bf0;
  border-color: #1d9bf0;
  color: #ffffff;
}
.xbf-us-btn-danger {
  background: rgba(244, 63, 94, 0.14);
  border-color: rgba(244, 63, 94, 0.35);
  color: #fb7185;
}
.xbf-us-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.xbf-us-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 4px 10px;
  border-radius: 999px;
  background: #171d29;
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #cbd5e1;
  font-size: 12px;
}
.xbf-us-chip span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xbf-us-chip.is-whitelist {
  background: rgba(16, 185, 129, 0.12);
  border-color: rgba(16, 185, 129, 0.3);
  color: #6ee7b7;
}
.xbf-us-chip.is-trusted {
  background: rgba(29, 155, 240, 0.14);
  border-color: rgba(29, 155, 240, 0.3);
  color: #7dd3fc;
}
.xbf-us-chip-del {
  appearance: none;
  border: none;
  background: transparent;
  color: #94a3b8;
  font-size: 15px;
  line-height: 1;
  padding: 0 3px;
  cursor: pointer;
}
.xbf-us-msg {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(29, 155, 240, 0.14);
  border: 1px solid rgba(29, 155, 240, 0.3);
  color: #38bdf8;
  font-size: 12px;
}
.xbf-us-msg.is-error {
  background: rgba(244, 63, 94, 0.14);
  border-color: rgba(244, 63, 94, 0.3);
  color: #fb7185;
}
.xbf-us-grid2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.xbf-us-stepper {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: #171d29;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  padding: 2px 6px;
}
.xbf-us-step-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: #f1f5f9;
  width: 28px;
  height: 28px;
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
}
`;

  let fabEl = null;
  let fabBadgeEl = null;
  let backdropEl = null;
  let drawerOpen = false;
  let activeTab = "filters";
  let feedbackText = "";
  let feedbackError = false;

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function makeShieldSvg(size = 20) {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z");
    svg.appendChild(path);
    return svg;
  }

  function injectStyles() {
    if (document.getElementById("xbf-us-styles")) return;
    const style = document.createElement("style");
    style.id = "xbf-us-styles";
    style.textContent = `${NS.__CONTENT_CSS__ || ""}\n${USERSCRIPT_UI_CSS}`;
    (document.head || document.documentElement).appendChild(style);
  }

  function updateFabState() {
    if (!fabEl || !fabBadgeEl) return;
    fabEl.classList.toggle("is-paused", !currentConfig.enabled);
    if (sessionFiltered > 0) {
      fabBadgeEl.textContent = sessionFiltered > 99 ? "99+" : String(sessionFiltered);
      fabBadgeEl.hidden = false;
    } else {
      fabBadgeEl.hidden = true;
    }
  }

  function setFeedback(text, isError = false) {
    feedbackText = text;
    feedbackError = isError;
    if (drawerOpen) renderDrawer();
  }

  function renderChip(label, onRemove, cls = "") {
    const chip = makeEl("span", cls ? `xbf-us-chip ${cls}` : "xbf-us-chip");
    chip.appendChild(makeEl("span", "", label));
    const del = makeEl("button", "xbf-us-chip-del", "×");
    del.type = "button";
    del.setAttribute("aria-label", `Remover ${label}`);
    del.addEventListener("click", onRemove);
    chip.appendChild(del);
    return chip;
  }

  function renderDrawerBody(body) {
    body.textContent = "";

    if (activeTab === "filters") {
      body.appendChild(makeEl("div", "xbf-us-section", "Packs Curados"));
      for (const [id, pack] of Object.entries(PACKS || {})) {
        const enabled = Boolean(currentConfig.activePacks?.[id]);
        const row = makeEl("div", "xbf-us-row");
        const txt = makeEl("div", "xbf-us-row-text");
        txt.appendChild(makeEl("div", "xbf-us-row-title", pack.name));
        txt.appendChild(makeEl("div", "xbf-us-row-desc", pack.description));
        const btn = makeEl(
          "button",
          enabled ? "xbf-us-pill is-active" : "xbf-us-pill",
          enabled ? "Ativo" : "Off"
        );
        btn.type = "button";
        btn.addEventListener("click", () => {
          saveConfig({
            ...currentConfig,
            activePacks: { ...currentConfig.activePacks, [id]: !enabled },
          });
        });
        row.appendChild(txt);
        row.appendChild(btn);
        body.appendChild(row);
      }

      body.appendChild(makeEl("div", "xbf-us-section", "Regras Personalizadas"));
      const inputRow = makeEl("div", "xbf-us-input-row");
      const input = makeEl("input", "xbf-us-input");
      input.type = "text";
      input.placeholder = "Ex: aposta* ou (a|b) + c";
      const addBtn = makeEl("button", "xbf-us-btn xbf-us-btn-primary", "Add");
      addBtn.type = "button";
      const addRule = () => {
        const val = input.value.trim();
        if (!val) return;
        const check = validateRule(val);
        if (!check.valid) {
          setFeedback(check.error, true);
          return;
        }
        feedbackText = "";
        if (!currentConfig.flaggedTerms.includes(val)) {
          saveConfig({
            ...currentConfig,
            flaggedTerms: [...currentConfig.flaggedTerms, val],
          });
        }
      };
      addBtn.addEventListener("click", addRule);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") addRule();
      });
      inputRow.appendChild(input);
      inputRow.appendChild(addBtn);
      body.appendChild(inputRow);

      if (feedbackText) {
        body.appendChild(
          makeEl("div", feedbackError ? "xbf-us-msg is-error" : "xbf-us-msg", feedbackText)
        );
      }

      const chips = makeEl("div", "xbf-us-chips");
      currentConfig.flaggedTerms.forEach((rule, idx) => {
        chips.appendChild(
          renderChip(rule, () => {
            saveConfig({
              ...currentConfig,
              flaggedTerms: currentConfig.flaggedTerms.filter((_, i) => i !== idx),
            });
          })
        );
      });
      body.appendChild(chips);
      return;
    }

    if (activeTab === "bubble") {
      body.appendChild(makeEl("div", "xbf-us-section", "Whitelist de Interesses"));
      const wRow = makeEl("div", "xbf-us-input-row");
      const wInput = makeEl("input", "xbf-us-input");
      wInput.type = "text";
      wInput.placeholder = "Ex: linux, games, cinema";
      const wAdd = makeEl("button", "xbf-us-btn xbf-us-btn-primary", "Add");
      wAdd.type = "button";
      wAdd.addEventListener("click", () => {
        const parts = wInput.value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (!parts.length) return;
        saveConfig({
          ...currentConfig,
          interestWhitelist: Array.from(new Set([...currentConfig.interestWhitelist, ...parts])),
        });
      });
      wRow.appendChild(wInput);
      wRow.appendChild(wAdd);
      body.appendChild(wRow);

      const wChips = makeEl("div", "xbf-us-chips");
      currentConfig.interestWhitelist.forEach((term, idx) => {
        wChips.appendChild(
          renderChip(
            term,
            () => {
              saveConfig({
                ...currentConfig,
                interestWhitelist: currentConfig.interestWhitelist.filter((_, i) => i !== idx),
              });
            },
            "is-whitelist"
          )
        );
      });
      body.appendChild(wChips);

      const starterWrap = makeEl("div", "xbf-us-chips");
      for (const s of (WHITELIST_STARTERS || []).slice(0, 6)) {
        if (currentConfig.interestWhitelist.some((x) => x.toLowerCase() === s.toLowerCase())) {
          continue;
        }
        const sb = makeEl("button", "xbf-us-pill", `+ ${s}`);
        sb.type = "button";
        sb.addEventListener("click", () => {
          saveConfig({
            ...currentConfig,
            interestWhitelist: [...currentConfig.interestWhitelist, s],
          });
        });
        starterWrap.appendChild(sb);
      }
      if (starterWrap.childNodes.length) body.appendChild(starterWrap);

      body.appendChild(makeEl("div", "xbf-us-section", "Bolha de Confiança"));
      const minRow = makeEl("div", "xbf-us-row");
      const minTxt = makeEl("div", "xbf-us-row-text");
      minTxt.appendChild(makeEl("div", "xbf-us-row-title", "Mín. conexões em comum"));
      minTxt.appendChild(makeEl("div", "xbf-us-row-desc", "0 desativa 2º grau"));
      const stepper = makeEl("div", "xbf-us-stepper");
      const dec = makeEl("button", "xbf-us-step-btn", "−");
      dec.type = "button";
      dec.addEventListener("click", () => {
        saveConfig({ ...currentConfig, minMutuals: Math.max(0, (currentConfig.minMutuals ?? 1) - 1) });
      });
      const val = makeEl("span", "", String(currentConfig.minMutuals ?? 1));
      const inc = makeEl("button", "xbf-us-step-btn", "+");
      inc.type = "button";
      inc.addEventListener("click", () => {
        saveConfig({ ...currentConfig, minMutuals: Math.min(20, (currentConfig.minMutuals ?? 1) + 1) });
      });
      stepper.appendChild(dec);
      stepper.appendChild(val);
      stepper.appendChild(inc);
      minRow.appendChild(minTxt);
      minRow.appendChild(stepper);
      body.appendChild(minRow);

      for (const [key, title, desc] of [
        ["trustFollowing", "Confiar em quem sigo", "1º grau nunca é ocultado"],
        ["checkQuoteAuthor", "Checar autor do Quote", "Evita dunk em ragebait"],
        ["checkRetweetOriginalAuthor", "Checar autor do Retweet", "Avalia o tweet original"],
      ]) {
        const r = makeEl("div", "xbf-us-row");
        const t = makeEl("div", "xbf-us-row-text");
        t.appendChild(makeEl("div", "xbf-us-row-title", title));
        t.appendChild(makeEl("div", "xbf-us-row-desc", desc));
        const active = Boolean(currentConfig[key]);
        const b = makeEl("button", active ? "xbf-us-pill is-active" : "xbf-us-pill", active ? "On" : "Off");
        b.type = "button";
        b.addEventListener("click", () => saveConfig({ ...currentConfig, [key]: !active }));
        r.appendChild(t);
        r.appendChild(b);
        body.appendChild(r);
      }

      body.appendChild(makeEl("div", "xbf-us-section", "Autores Confiáveis (@)"));
      const tRow = makeEl("div", "xbf-us-input-row");
      const tInput = makeEl("input", "xbf-us-input");
      tInput.type = "text";
      tInput.placeholder = "Ex: @fulano_dev";
      const tAdd = makeEl("button", "xbf-us-btn xbf-us-btn-primary", "Confiar");
      tAdd.type = "button";
      tAdd.addEventListener("click", () => {
        const h = tInput.value.replace(/^@+/, "").trim().toLowerCase();
        if (!h) return;
        trustAuthor(h);
      });
      tRow.appendChild(tInput);
      tRow.appendChild(tAdd);
      body.appendChild(tRow);

      const tChips = makeEl("div", "xbf-us-chips");
      currentConfig.trustedAuthors.forEach((h, idx) => {
        tChips.appendChild(
          renderChip(
            `@${h}`,
            () => {
              saveConfig({
                ...currentConfig,
                trustedAuthors: currentConfig.trustedAuthors.filter((_, i) => i !== idx),
              });
            },
            "is-trusted"
          )
        );
      });
      body.appendChild(tChips);
      return;
    }

    if (activeTab === "recent") {
      const top = makeEl("div", "xbf-us-row");
      const txt = makeEl("div", "xbf-us-row-text");
      txt.appendChild(makeEl("div", "xbf-us-row-title", `Ocultados: ${recent.length}`));
      txt.appendChild(makeEl("div", "xbf-us-row-desc", `Sessão: ${sessionFiltered} · Total: ${stats.totalFiltered || 0}`));
      const clr = makeEl("button", "xbf-us-btn", "Limpar");
      clr.type = "button";
      clr.addEventListener("click", () => {
        stats = createDefaultStats();
        recent = [];
        sessionFiltered = 0;
        lsSet(STORAGE_KEYS.STATS, stats);
        lsSet(STORAGE_KEYS.RECENT, recent);
        updateFabState();
        renderDrawer();
      });
      top.appendChild(txt);
      top.appendChild(clr);
      body.appendChild(top);

      if (!recent.length) {
        body.appendChild(makeEl("div", "xbf-us-row-desc", "Nenhum tweet ocultado ainda."));
        return;
      }

      for (const item of recent.slice(0, 20)) {
        const card = makeEl("div", "xbf-us-row");
        const info = makeEl("div", "xbf-us-row-text");
        info.appendChild(
          makeEl("div", "xbf-us-row-title", item.authorHandle ? `@${item.authorHandle}` : "desconhecido")
        );
        info.appendChild(makeEl("div", "xbf-us-row-desc", item.snippet || item.ruleRaw || item.reason || ""));
        card.appendChild(info);
        if (item.authorHandle) {
          const already = currentConfig.trustedAuthors.includes(item.authorHandle.toLowerCase());
          const tb = makeEl("button", "xbf-us-btn", already ? "Confiável" : "Confiar");
          tb.type = "button";
          tb.disabled = already;
          tb.addEventListener("click", () => trustAuthor(item.authorHandle));
          card.appendChild(tb);
        }
        body.appendChild(card);
      }
      return;
    }

    // Tab: backup
    body.appendChild(makeEl("div", "xbf-us-section", "Backup & Dados"));
    const grid = makeEl("div", "xbf-us-grid2");
    const copyBtn = makeEl("button", "xbf-us-btn xbf-us-btn-primary", "Copiar JSON");
    copyBtn.type = "button";
    copyBtn.addEventListener("click", async () => {
      const text = JSON.stringify(
        {
          app: "XitterWall",
          schemaVersion: 1,
          exportedAt: new Date().toISOString(),
          config: currentConfig,
        },
        null,
        2
      );
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        setFeedback("Backup JSON copiado.");
      } catch (_) {
        setFeedback("Falha ao copiar JSON.", true);
      }
    });

    const clearCacheBtn = makeEl("button", "xbf-us-btn xbf-us-btn-danger", "Limpar Cache");
    clearCacheBtn.type = "button";
    clearCacheBtn.addEventListener("click", async () => {
      if (graphCache) {
        try {
          await graphCache.clear();
        } catch (_) {
          // ignore
        }
      }
      graphStats = { total: 0, degree1: 0, degree2: 0 };
      postToMain(PROTOCOL.TO_MAIN.CACHE_CLEARED, {});
      setFeedback("Cache do grafo limpo.");
    });

    grid.appendChild(copyBtn);
    grid.appendChild(clearCacheBtn);
    body.appendChild(grid);

    const ta = makeEl("textarea", "xbf-us-textarea");
    ta.rows = 4;
    ta.placeholder = "Cole aqui o backup JSON do XitterWall...";
    body.appendChild(ta);

    const impGrid = makeEl("div", "xbf-us-grid2");
    const doImport = (mode) => {
      const raw = ta.value.trim();
      if (!raw) return setFeedback("Cole o JSON antes de importar.", true);
      try {
        const parsed = JSON.parse(raw);
        if (!parsed?.config || typeof parsed.config !== "object") {
          return setFeedback("Formato inválido: campo 'config' ausente.", true);
        }
        const incoming = sanitizeConfig(parsed.config);
        let nextCfg = incoming;
        if (mode === "merge") {
          const uniq = (a, b) => Array.from(new Set([...(a || []), ...(b || [])]));
          nextCfg = sanitizeConfig({
            ...currentConfig,
            flaggedTerms: uniq(currentConfig.flaggedTerms, incoming.flaggedTerms),
            interestWhitelist: uniq(currentConfig.interestWhitelist, incoming.interestWhitelist),
            trustedAuthors: uniq(currentConfig.trustedAuthors, incoming.trustedAuthors),
            blockedAuthors: uniq(currentConfig.blockedAuthors, incoming.blockedAuthors),
          });
        }
        feedbackText = mode === "merge" ? "Backup mesclado." : "Backup restaurado.";
        feedbackError = false;
        saveConfig(nextCfg);
      } catch (_) {
        setFeedback("JSON inválido.", true);
      }
    };
    const mBtn = makeEl("button", "xbf-us-btn", "Mesclar");
    mBtn.type = "button";
    mBtn.addEventListener("click", () => doImport("merge"));
    const rBtn = makeEl("button", "xbf-us-btn", "Substituir");
    rBtn.type = "button";
    rBtn.addEventListener("click", () => doImport("replace"));
    impGrid.appendChild(mBtn);
    impGrid.appendChild(rBtn);
    body.appendChild(impGrid);

    if (feedbackText) {
      body.appendChild(
        makeEl("div", feedbackError ? "xbf-us-msg is-error" : "xbf-us-msg", feedbackText)
      );
    }

    const diag = makeEl("div", "xbf-us-row");
    const dTxt = makeEl("div", "xbf-us-row-text");
    dTxt.appendChild(makeEl("div", "xbf-us-row-title", `XitterWall Android v${APP_VERSION}`));
    dTxt.appendChild(
      makeEl(
        "div",
        "xbf-us-row-desc",
        `Bolha: ${graphStats.total || 0} (1º: ${graphStats.degree1 || 0}, 2º: ${graphStats.degree2 || 0}) · Lookup: ${lookupStatus.state || "standby"}`
      )
    );
    diag.appendChild(dTxt);
    body.appendChild(diag);
  }

  function renderDrawer() {
    if (!backdropEl) {
      backdropEl = makeEl("div", "xbf-us-backdrop");
      backdropEl.addEventListener("click", (e) => {
        if (e.target === backdropEl) closeDrawer();
      });
      document.body.appendChild(backdropEl);
    }
    backdropEl.textContent = "";

    const drawer = makeEl("div", "xbf-us-drawer");
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-label", "XitterWall");

    const header = makeEl("div", "xbf-us-header");
    const titleWrap = makeEl("div", "xbf-us-title-wrap");
    titleWrap.appendChild(makeEl("div", "xbf-us-title", "XitterWall"));
    const subCls = !currentConfig.enabled
      ? "xbf-us-sub is-paused"
      : currentConfig.debugMode
        ? "xbf-us-sub is-debug"
        : "xbf-us-sub";
    const subTxt = !currentConfig.enabled
      ? "Filtro pausado"
      : currentConfig.debugMode
        ? "Modo Debug"
        : "Filtro ativo";
    titleWrap.appendChild(makeEl("div", subCls, subTxt));

    const controls = makeEl("div", "xbf-us-controls");
    const dbgBtn = makeEl(
      "button",
      currentConfig.debugMode ? "xbf-us-pill is-debug" : "xbf-us-pill",
      "Debug"
    );
    dbgBtn.type = "button";
    dbgBtn.addEventListener("click", () => {
      saveConfig({ ...currentConfig, debugMode: !currentConfig.debugMode });
    });

    const onBtn = makeEl(
      "button",
      currentConfig.enabled ? "xbf-us-pill is-active" : "xbf-us-pill",
      currentConfig.enabled ? "Ativo" : "Off"
    );
    onBtn.type = "button";
    onBtn.addEventListener("click", () => {
      saveConfig({ ...currentConfig, enabled: !currentConfig.enabled });
    });

    const closeBtn = makeEl("button", "xbf-us-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Fechar");
    closeBtn.addEventListener("click", closeDrawer);

    controls.appendChild(dbgBtn);
    controls.appendChild(onBtn);
    controls.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(controls);

    const tabs = makeEl("div", "xbf-us-tabs");
    for (const [id, label] of [
      ["filters", "Filtros"],
      ["bubble", "Bolha"],
      ["recent", "Recentes"],
      ["backup", "Backup"],
    ]) {
      const tb = makeEl("button", activeTab === id ? "xbf-us-tab is-active" : "xbf-us-tab", label);
      tb.type = "button";
      tb.addEventListener("click", () => {
        activeTab = id;
        feedbackText = "";
        renderDrawer();
      });
      tabs.appendChild(tb);
    }

    const body = makeEl("div", "xbf-us-body");
    renderDrawerBody(body);

    drawer.appendChild(header);
    drawer.appendChild(tabs);
    drawer.appendChild(body);
    backdropEl.appendChild(drawer);
  }

  function openDrawer() {
    drawerOpen = true;
    feedbackText = "";
    renderDrawer();
  }

  function closeDrawer() {
    drawerOpen = false;
    if (backdropEl) {
      backdropEl.remove();
      backdropEl = null;
    }
  }

  function mountFab() {
    if (fabEl || !document.body) return;
    fabEl = makeEl("button", "xbf-us-fab");
    fabEl.type = "button";
    fabEl.setAttribute("aria-label", "Abrir XitterWall");
    fabEl.appendChild(makeShieldSvg(20));

    fabBadgeEl = makeEl("span", "xbf-us-fab-badge", "0");
    fabBadgeEl.hidden = true;
    fabEl.appendChild(fabBadgeEl);

    fabEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (drawerOpen) closeDrawer();
      else openDrawer();
    });

    document.body.appendChild(fabEl);
    updateFabState();
  }

  function initUi() {
    injectStyles();
    mountFab();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUi);
  } else {
    initUi();
  }
})();
