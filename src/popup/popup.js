(() => {
  "use strict";
  const NS = globalThis.__XBF_NS__;
  const {
    PROTOCOL,
    PACKS,
    WHITELIST_STARTERS,
    createDefaultConfig,
    sanitizeConfig,
    getExtApi,
    validateRule,
    createPipeline,
  } = NS;

  const ext = getExtApi();
  const REQUIRED_ORIGINS = ["https://x.com/*", "https://twitter.com/*"];
  let state = {
    config: createDefaultConfig(),
    stats: { totalFiltered: 0 },
    recent: [],
    sessionFiltered: 0,
    graphStats: { total: 0, degree1: 0, degree2: 0 },
    lookupStatus: { state: "standby" },
  };
  let pendingImportMode = "merge";

  const SURFACE_LABELS = {
    HomeTimeline: "Feed Principal (Para você)",
    HomeLatestTimeline: "Feed Seguindo (Cronológico)",
    SearchTimeline: "Busca",
    TweetDetail: "Respostas de Tweets (preserva principal)",
    ListLatestTweetsTimeline: "Listas",
    UserTweets: "Perfis de Usuários",
  };

  const el = (id) => document.getElementById(id);

  async function sendBg(msg) {
    if (!ext?.runtime?.sendMessage) return null;
    try {
      return await ext.runtime.sendMessage(msg);
    } catch (_) {
      return null;
    }
  }

  async function saveConfig(next) {
    state.config = sanitizeConfig(next);
    renderAll();
    const resp = await sendBg({
      type: PROTOCOL.BG.SAVE_CONFIG,
      config: state.config,
    });
    if (resp?.ok && resp.config) {
      state.config = sanitizeConfig(resp.config);
      renderAll();
    }
  }

  function showFeedback(text, isError = false) {
    const box = el("config-feedback");
    if (!box) return;
    box.textContent = text;
    box.className = isError ? "config-feedback error" : "config-feedback";
    box.hidden = false;
    setTimeout(() => {
      box.hidden = true;
    }, 3500);
  }

  async function checkHostPermissions() {
    const banner = el("perm-banner");
    if (!banner) return;
    if (!ext?.permissions?.contains) {
      banner.hidden = true;
      return;
    }
    try {
      const granted = await new Promise((resolve) => {
        try {
          const res = ext.permissions.contains({ origins: REQUIRED_ORIGINS }, (ok) => resolve(ok));
          if (res && typeof res.then === "function") {
            res.then(resolve).catch(() => resolve(true));
          }
        } catch (_) {
          resolve(true);
        }
      });
      banner.hidden = Boolean(granted);
    } catch (_) {
      banner.hidden = true;
    }
  }

  function renderHeaderAndStats() {
    const enabled = Boolean(state.config.enabled);
    el("toggle-enabled").checked = enabled;
    el("toggle-debug").checked = Boolean(state.config.debugMode);

    const sub = el("status-subtitle");
    if (!enabled) {
      sub.textContent = "Filtro pausado";
      sub.className = "brand-subtitle paused";
    } else if (state.config.debugMode) {
      sub.textContent = "Modo Debug (barra discreta)";
      sub.className = "brand-subtitle";
    } else {
      sub.textContent = "Filtro ativo (silencioso)";
      sub.className = "brand-subtitle";
    }

    el("stat-session").textContent = String(state.sessionFiltered || 0);
    el("stat-total").textContent = String(state.stats?.totalFiltered || 0);
    el("stat-bubble").textContent = String(state.graphStats?.total || 0);

    const lookupEl = el("stat-lookup");
    const st = state.lookupStatus?.state || "standby";
    if (st === "cooldown" || st === "paused") {
      lookupEl.textContent = st === "paused" ? "Pausado" : "Cooldown";
      lookupEl.className = "metric-value metric-warn";
    } else {
      lookupEl.textContent = state.config.enableActiveLookup ? "OK" : "Off";
      lookupEl.className = state.config.enableActiveLookup
        ? "metric-value metric-ok"
        : "metric-value";
    }

    el("diag-deg1").textContent = String(state.graphStats?.degree1 || 0);
    el("diag-deg2").textContent = String(state.graphStats?.degree2 || 0);
    el("diag-lookup").textContent = st;
  }

  function createChip(label, onRemove) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const text = document.createElement("span");
    text.textContent = label;
    chip.appendChild(text);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip-remove";
    btn.textContent = "×";
    btn.title = "Remover";
    btn.addEventListener("click", onRemove);
    chip.appendChild(btn);
    return chip;
  }

  function renderPacks() {
    const list = el("packs-list");
    list.textContent = "";
    for (const [id, pack] of Object.entries(PACKS)) {
      const card = document.createElement("label");
      card.className = "pack-card";

      const info = document.createElement("div");
      info.className = "pack-info";

      const name = document.createElement("div");
      name.className = "pack-name";
      name.textContent = pack.name;

      const desc = document.createElement("div");
      desc.className = "pack-desc";
      desc.textContent = pack.description;

      const count = document.createElement("div");
      count.className = "pack-count";
      count.textContent = `${pack.rules.length} regras`;

      info.appendChild(name);
      info.appendChild(desc);
      info.appendChild(count);

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(state.config.activePacks?.[id]);
      cb.addEventListener("change", () => {
        saveConfig({
          ...state.config,
          activePacks: {
            ...state.config.activePacks,
            [id]: cb.checked,
          },
        });
      });

      card.appendChild(info);
      card.appendChild(cb);
      list.appendChild(card);
    }
  }

  function renderFlaggedList() {
    const list = el("flagged-list");
    list.textContent = "";
    if (!state.config.flaggedTerms.length) {
      const empty = document.createElement("div");
      empty.className = "helper-text";
      empty.textContent = "Nenhuma regra personalizada ainda.";
      list.appendChild(empty);
      return;
    }
    state.config.flaggedTerms.forEach((rule, idx) => {
      list.appendChild(
        createChip(rule, () => {
          const next = state.config.flaggedTerms.filter((_, i) => i !== idx);
          saveConfig({ ...state.config, flaggedTerms: next });
        })
      );
    });
  }

  function renderWhitelistAndBubble() {
    const wList = el("whitelist-list");
    wList.textContent = "";
    state.config.interestWhitelist.forEach((term, idx) => {
      wList.appendChild(
        createChip(term, () => {
          const next = state.config.interestWhitelist.filter((_, i) => i !== idx);
          saveConfig({ ...state.config, interestWhitelist: next });
        })
      );
    });

    const starters = el("whitelist-starters");
    starters.textContent = "";
    for (const s of WHITELIST_STARTERS) {
      if (state.config.interestWhitelist.some((x) => x.toLowerCase() === s.toLowerCase())) {
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "starter-chip";
      btn.textContent = `+ ${s}`;
      btn.addEventListener("click", () => {
        saveConfig({
          ...state.config,
          interestWhitelist: [...state.config.interestWhitelist, s],
        });
      });
      starters.appendChild(btn);
    }

    el("val-min-mutuals").textContent = String(state.config.minMutuals ?? 1);
    el("toggle-trust-following").checked = Boolean(state.config.trustFollowing);
    el("toggle-trust-followers").checked = Boolean(state.config.trustFollowers);
    el("toggle-check-quote").checked = Boolean(state.config.checkQuoteAuthor);
    el("toggle-active-lookup").checked = Boolean(state.config.enableActiveLookup);

    const tList = el("trusted-list");
    tList.textContent = "";
    state.config.trustedAuthors.forEach((handle, idx) => {
      tList.appendChild(
        createChip(`@${handle}`, () => {
          const next = state.config.trustedAuthors.filter((_, i) => i !== idx);
          saveConfig({ ...state.config, trustedAuthors: next });
        })
      );
    });
  }

  function renderRecent() {
    const list = el("recent-list");
    list.textContent = "";
    if (!Array.isArray(state.recent) || state.recent.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "Nenhum tweet ocultado registrado ainda.";
      list.appendChild(empty);
      return;
    }

    for (const item of state.recent) {
      const card = document.createElement("div");
      card.className = "recent-item";

      const head = document.createElement("div");
      head.className = "recent-head";

      const left = document.createElement("div");
      const author = document.createElement("span");
      author.className = "recent-author";
      author.textContent = item.authorHandle ? `@${item.authorHandle}` : "desconhecido";
      left.appendChild(author);

      if (item.ruleRaw) {
        const sep = document.createElement("span");
        sep.textContent = " · ";
        sep.style.color = "#71767b";
        const rule = document.createElement("span");
        rule.className = "recent-rule";
        rule.textContent = item.ruleRaw;
        left.appendChild(sep);
        left.appendChild(rule);
      }

      head.appendChild(left);

      if (item.authorHandle) {
        const trustBtn = document.createElement("button");
        trustBtn.type = "button";
        trustBtn.className = "btn-secondary btn-xs";
        const alreadyTrusted = state.config.trustedAuthors.includes(
          item.authorHandle.toLowerCase()
        );
        trustBtn.textContent = alreadyTrusted ? "Confiável" : "Confiar";
        trustBtn.disabled = alreadyTrusted;
        trustBtn.addEventListener("click", async () => {
          const resp = await sendBg({
            type: PROTOCOL.BG.TRUST_AUTHOR,
            handle: item.authorHandle,
          });
          if (resp?.ok && resp.config) {
            state.config = sanitizeConfig(resp.config);
            renderAll();
          }
        });
        head.appendChild(trustBtn);
      }

      const snippet = document.createElement("div");
      snippet.className = "recent-snippet";
      snippet.textContent = item.snippet || item.reason || "";

      card.appendChild(head);
      card.appendChild(snippet);
      list.appendChild(card);
    }
  }

  function renderSurfaces() {
    const list = el("surfaces-list");
    list.textContent = "";
    for (const [key, label] of Object.entries(SURFACE_LABELS)) {
      const row = document.createElement("label");
      row.className = "switch-row";
      const span = document.createElement("span");
      span.textContent = label;
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = state.config.surfaces?.[key] !== false;
      cb.addEventListener("change", () => {
        saveConfig({
          ...state.config,
          surfaces: {
            ...state.config.surfaces,
            [key]: cb.checked,
          },
        });
      });
      row.appendChild(span);
      row.appendChild(cb);
      list.appendChild(row);
    }
  }

  function runLiveTester() {
    const text = el("tester-input").value;
    const isFollowing = el("tester-following").checked;
    const box = el("tester-result");
    if (!text.trim()) {
      box.hidden = true;
      return;
    }

    const cfg = { ...state.config, enableActiveLookup: false };
    const pipe = createPipeline(cfg);
    const { decision } = pipe.explainText(text, { isFollowing });

    box.textContent = "";
    const title = document.createElement("strong");
    if (decision.action === "hide") {
      box.className = "tester-result hide";
      title.textContent = `OCULTARIA (${decision.elapsedMs}ms) — `;
    } else {
      box.className = "tester-result allow";
      title.textContent = `LIBERARIA (${decision.elapsedMs}ms) — `;
    }

    const detail = document.createElement("span");
    const rulePart = decision.matchedRule?.raw ? `Regra "${decision.matchedRule.raw}". ` : "";
    detail.textContent = `${rulePart}${decision.reason}`;

    box.appendChild(title);
    box.appendChild(detail);
    box.hidden = false;
  }

  function renderAll() {
    renderHeaderAndStats();
    renderPacks();
    renderFlaggedList();
    renderWhitelistAndBubble();
    renderRecent();
    renderSurfaces();
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-tab");
        document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        const panel = el(`tab-${target}`);
        if (panel) panel.classList.add("active");
      });
    });

    // Permissão Firefox MV3 (sem await antes para manter user gesture + window.close() evita Bug #1798454)
    el("btn-grant-perm").addEventListener("click", () => {
      if (!ext?.permissions?.request) {
        el("perm-banner").hidden = true;
        return;
      }
      try {
        const res = ext.permissions.request({ origins: REQUIRED_ORIGINS }, (ok) => {
          if (ok) el("perm-banner").hidden = true;
        });
        if (res && typeof res.then === "function") {
          res
            .then((ok) => {
              if (ok) el("perm-banner").hidden = true;
            })
            .catch(() => {});
        }
      } catch (_) {
        // ignore
      }
      if (typeof globalThis.browser !== "undefined") {
        window.close();
      }
    });

    if (ext?.permissions?.onAdded?.addListener) {
      ext.permissions.onAdded.addListener(() => {
        checkHostPermissions();
      });
    }

    // Master & Debug
    el("toggle-enabled").addEventListener("change", (e) => {
      saveConfig({ ...state.config, enabled: e.target.checked });
    });
    el("toggle-debug").addEventListener("change", (e) => {
      saveConfig({ ...state.config, debugMode: e.target.checked });
    });

    // Flagged custom rule
    const addFlagged = () => {
      const input = el("input-flagged");
      const errBox = el("flagged-error");
      const val = input.value.trim();
      if (!val) return;
      const check = validateRule(val);
      if (!check.valid) {
        errBox.textContent = check.error;
        errBox.hidden = false;
        return;
      }
      errBox.hidden = true;
      input.value = "";
      if (!state.config.flaggedTerms.includes(val)) {
        saveConfig({ ...state.config, flaggedTerms: [...state.config.flaggedTerms, val] });
      }
    };
    el("btn-add-flagged").addEventListener("click", addFlagged);
    el("input-flagged").addEventListener("keydown", (e) => {
      if (e.key === "Enter") addFlagged();
    });

    // Whitelist
    const addWhitelist = () => {
      const input = el("input-whitelist");
      const parts = input.value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) return;
      input.value = "";
      const next = Array.from(new Set([...state.config.interestWhitelist, ...parts]));
      saveConfig({ ...state.config, interestWhitelist: next });
    };
    el("btn-add-whitelist").addEventListener("click", addWhitelist);
    el("input-whitelist").addEventListener("keydown", (e) => {
      if (e.key === "Enter") addWhitelist();
    });

    // Stepper minMutuals
    el("btn-mutual-dec").addEventListener("click", () => {
      const next = Math.max(0, (state.config.minMutuals ?? 1) - 1);
      saveConfig({ ...state.config, minMutuals: next });
    });
    el("btn-mutual-inc").addEventListener("click", () => {
      const next = Math.min(20, (state.config.minMutuals ?? 1) + 1);
      saveConfig({ ...state.config, minMutuals: next });
    });

    // Bubble toggles
    el("toggle-trust-following").addEventListener("change", (e) => {
      saveConfig({ ...state.config, trustFollowing: e.target.checked });
    });
    el("toggle-trust-followers").addEventListener("change", (e) => {
      saveConfig({ ...state.config, trustFollowers: e.target.checked });
    });
    el("toggle-check-quote").addEventListener("change", (e) => {
      saveConfig({ ...state.config, checkQuoteAuthor: e.target.checked });
    });
    el("toggle-active-lookup").addEventListener("change", (e) => {
      saveConfig({ ...state.config, enableActiveLookup: e.target.checked });
    });

    // Trusted author
    const addTrusted = () => {
      const input = el("input-trusted");
      const handle = input.value.replace(/^@+/, "").trim().toLowerCase();
      if (!handle) return;
      input.value = "";
      if (!state.config.trustedAuthors.includes(handle)) {
        saveConfig({ ...state.config, trustedAuthors: [...state.config.trustedAuthors, handle] });
      }
    };
    el("btn-add-trusted").addEventListener("click", addTrusted);
    el("input-trusted").addEventListener("keydown", (e) => {
      if (e.key === "Enter") addTrusted();
    });

    // Live tester
    el("btn-run-test").addEventListener("click", runLiveTester);
    el("tester-input").addEventListener("input", runLiveTester);
    el("tester-following").addEventListener("change", runLiveTester);

    // Reset recent
    el("btn-reset-recent").addEventListener("click", async () => {
      const resp = await sendBg({ type: PROTOCOL.BG.RESET_STATS });
      if (resp?.ok) {
        state.stats = resp.stats || { totalFiltered: 0 };
        state.recent = resp.recent || [];
        state.sessionFiltered = 0;
        renderAll();
      }
    });

    // Export JSON
    el("btn-export").addEventListener("click", async () => {
      const resp = await sendBg({ type: PROTOCOL.BG.EXPORT_DATA });
      const payload = resp?.ok
        ? resp.payload
        : {
            app: "X-BubbleFilter",
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            config: state.config,
          };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `x-bubblefilter-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showFeedback("Backup exportado com sucesso.");
    });

    // Import JSON
    el("btn-import-merge").addEventListener("click", () => {
      pendingImportMode = "merge";
      el("file-import").click();
    });
    el("btn-import-replace").addEventListener("click", () => {
      pendingImportMode = "replace";
      el("file-import").click();
    });
    el("file-import").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const resp = await sendBg({
          type: PROTOCOL.BG.IMPORT_DATA,
          payload: parsed,
          mode: pendingImportMode,
        });
        if (!resp?.ok) {
          showFeedback(resp?.error || "Arquivo JSON inválido.", true);
          return;
        }
        state.config = sanitizeConfig(resp.config);
        renderAll();
        showFeedback(
          pendingImportMode === "merge"
            ? "Backup mesclado com sucesso."
            : "Configuração substituída com sucesso."
        );
      } catch (_) {
        showFeedback("Erro ao ler arquivo JSON.", true);
      }
    });

    // Clear cache
    el("btn-clear-cache").addEventListener("click", async () => {
      const resp = await sendBg({ type: PROTOCOL.BG.CLEAR_CACHE });
      if (resp?.ok) {
        state.graphStats = { total: 0, degree1: 0, degree2: 0 };
        renderAll();
        showFeedback("Cache do grafo limpo.");
      }
    });
  }

  async function init() {
    bindEvents();
    await checkHostPermissions();
    const resp = await sendBg({ type: PROTOCOL.BG.GET_STATUS });
    if (resp?.ok) {
      state.config = sanitizeConfig(resp.config);
      state.stats = resp.stats || state.stats;
      state.recent = Array.isArray(resp.recent) ? resp.recent : [];
      state.sessionFiltered = resp.sessionFiltered || 0;
      state.graphStats = resp.graphStats || state.graphStats;
      state.lookupStatus = resp.lookupStatus || state.lookupStatus;
    }
    renderAll();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
