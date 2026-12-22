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
  const CORE_ORIGINS = ["https://x.com/*", "https://twitter.com/*"];
  const MOBILE_CHECK_ORIGINS = ["https://x.com/*", "https://mobile.x.com/*"];
  const ALL_ORIGINS = [
    "https://x.com/*",
    "https://mobile.x.com/*",
    "https://twitter.com/*",
    "https://mobile.twitter.com/*",
  ];
  const expandedPacks = new Set();
  let isFullPage = false;
  let isMobile = false;

  let state = {
    config: createDefaultConfig(),
    stats: { totalFiltered: 0 },
    recent: [],
    sessionFiltered: 0,
    graphStats: { total: 0, degree1: 0, degree2: 0 },
    lookupStatus: { state: "standby" },
  };
  let pendingImportMode = "merge";

  const SURFACE_META = {
    HomeTimeline: { title: "Feed Principal (Para você)", desc: "Timeline algorítmica" },
    HomeLatestTimeline: { title: "Feed Seguindo (Cronológico)", desc: "Posts recentes de quem você segue" },
    SearchTimeline: { title: "Busca", desc: "Resultados de pesquisa no X" },
    TweetDetail: { title: "Respostas de Tweets", desc: "Preserva sempre o tweet principal" },
    ListLatestTweetsTimeline: { title: "Listas", desc: "Timelines de listas personalizadas" },
    UserTweets: { title: "Perfis de Usuários", desc: "Posts dentro de páginas de perfil" },
  };

  const el = (id) => document.getElementById(id);

  function createSvgIcon(paths, size = 15) {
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
    svg.setAttribute("aria-hidden", "true");
    for (const def of paths) {
      const node = document.createElementNS(svgNS, def.tag || "path");
      for (const [k, v] of Object.entries(def)) {
        if (k !== "tag") node.setAttribute(k, v);
      }
      svg.appendChild(node);
    }
    return svg;
  }

  const PACK_ICONS = {
    clickbait: () => createSvgIcon([{ d: "M13 2 3 14h9l-1 8 10-12h-9l1-8z" }], 15),
    genderWar: () =>
      createSvgIcon(
        [
          { d: "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" },
        ],
        15
      ),
    gamblingScam: () =>
      createSvgIcon(
        [
          { tag: "circle", cx: "12", cy: "12", r: "9" },
          { d: "M14.8 9A2 2 0 0 0 13 8h-2a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4h-2a2 2 0 0 1-1.8-1" },
          { d: "M12 6v2m0 8v2" },
        ],
        15
      ),
    gossipBbb: () =>
      createSvgIcon(
        [
          { d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" },
        ],
        15
      ),
    politicalRage: () =>
      createSvgIcon(
        [
          { d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" },
          { d: "M12 9v4" },
          { d: "M12 17h.01" },
        ],
        15
      ),
  };

  function classifyRule(raw) {
    const check = validateRule(raw);
    if (!check.valid) {
      return { valid: false, label: "Inválida", className: "rule-type-error", error: check.error };
    }
    if (check.type === "regex") {
      return { valid: true, label: "Regex", className: "rule-type-regex", error: null };
    }
    if (check.type === "cooccurrence") {
      return { valid: true, label: "Co-ocorrência", className: "rule-type-cooccurrence", error: null };
    }
    if (String(raw).includes("*")) {
      return { valid: true, label: "Wildcard", className: "rule-type-wildcard", error: null };
    }
    return { valid: true, label: "Termo", className: "rule-type-term", error: null };
  }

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
      const checkOrigins = isMobile ? MOBILE_CHECK_ORIGINS : CORE_ORIGINS;
      const granted = await new Promise((resolve) => {
        try {
          const res = ext.permissions.contains({ origins: checkOrigins }, (ok) => resolve(ok));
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
    const debugMode = Boolean(state.config.debugMode);
    el("toggle-enabled").checked = enabled;
    const debugToggle = el("toggle-debug");
    debugToggle.checked = debugMode;
    const debugPill = debugToggle.closest(".debug-pill");
    if (debugPill) debugPill.classList.toggle("is-active", debugMode);

    const sub = el("status-subtitle");
    const subText = el("status-text");
    if (!enabled) {
      subText.textContent = "Filtro pausado";
      sub.className = "brand-subtitle paused";
    } else if (state.config.debugMode) {
      subText.textContent = "Modo Debug · Barra discreta";
      sub.className = "brand-subtitle debug";
    } else {
      subText.textContent = "Filtro ativo · Silencioso";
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

    const recentBadge = el("recent-badge");
    const recentCount = Array.isArray(state.recent) ? state.recent.length : 0;
    if (recentCount > 0) {
      recentBadge.textContent = recentCount > 99 ? "99+" : String(recentCount);
      recentBadge.hidden = false;
    } else {
      recentBadge.hidden = true;
    }

    el("diag-deg1").textContent = String(state.graphStats?.degree1 || 0);
    el("diag-deg2").textContent = String(state.graphStats?.degree2 || 0);
    el("diag-lookup").textContent = st;
  }

  function createChip(label, onRemove, variantClass = "") {
    const chip = document.createElement("span");
    chip.className = variantClass ? `chip ${variantClass}` : "chip";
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

  function createMiniSwitch(checked, onChange, tiny = false, ariaLabel = "") {
    const label = document.createElement("label");
    label.className = tiny ? "mini-switch is-tiny" : "mini-switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(checked);
    if (ariaLabel) input.setAttribute("aria-label", ariaLabel);
    input.addEventListener("change", (e) => {
      e.stopPropagation();
      onChange(input.checked);
    });
    const slider = document.createElement("span");
    slider.className = "mini-slider";
    label.appendChild(input);
    label.appendChild(slider);
    return label;
  }

  function togglePackRule(packId, ruleRaw, enableRule) {
    const currentMap = { ...(state.config.disabledPackRules || {}) };
    const existing = Array.isArray(currentMap[packId]) ? [...currentMap[packId]] : [];
    const normKey = ruleRaw.trim().toLowerCase();
    const filtered = existing.filter((r) => String(r).trim().toLowerCase() !== normKey);
    if (!enableRule) {
      filtered.push(ruleRaw);
    }
    currentMap[packId] = filtered;
    saveConfig({ ...state.config, disabledPackRules: currentMap });
  }

  function renderPacks() {
    const list = el("packs-list");
    list.textContent = "";

    for (const [id, pack] of Object.entries(PACKS)) {
      const isEnabled = Boolean(state.config.activePacks?.[id]);
      const isExpanded = expandedPacks.has(id);
      const disabledArr = Array.isArray(state.config.disabledPackRules?.[id])
        ? state.config.disabledPackRules[id]
        : [];
      const disabledSet = new Set(disabledArr.map((r) => String(r).trim().toLowerCase()));
      const activeCount = pack.rules.filter(
        (r) => !disabledSet.has(r.trim().toLowerCase())
      ).length;
      const totalCount = pack.rules.length;
      const hasPausedRules = activeCount < totalCount;

      const card = document.createElement("div");
      card.className = "pack-card";
      if (isEnabled) card.classList.add("is-enabled");
      if (isExpanded) card.classList.add("is-expanded");
      card.setAttribute("data-pack-id", id);

      // Head
      const head = document.createElement("div");
      head.className = "pack-head";

      const left = document.createElement("div");
      left.className = "pack-left";

      const iconBox = document.createElement("div");
      iconBox.className = "pack-icon";
      const iconFactory = PACK_ICONS[id] || PACK_ICONS.clickbait;
      iconBox.appendChild(iconFactory());

      const info = document.createElement("div");
      info.className = "pack-info";

      const name = document.createElement("div");
      name.className = "pack-name";
      name.textContent = pack.name;

      const desc = document.createElement("div");
      desc.className = "pack-desc";
      desc.textContent = pack.description;

      info.appendChild(name);
      info.appendChild(desc);
      left.appendChild(iconBox);
      left.appendChild(info);

      const packSwitch = createMiniSwitch(
        isEnabled,
        (nextChecked) => {
          saveConfig({
            ...state.config,
            activePacks: {
              ...state.config.activePacks,
              [id]: nextChecked,
            },
          });
        },
        false,
        `Ativar pack ${pack.name}`
      );

      head.appendChild(left);
      head.appendChild(packSwitch);

      // Footer (contagem + botão Ver regras)
      const footer = document.createElement("div");
      footer.className = "pack-footer";

      const count = document.createElement("span");
      count.className = hasPausedRules ? "pack-count has-paused" : "pack-count";
      count.textContent = `${activeCount}/${totalCount} regras ativas`;

      const expandBtn = document.createElement("button");
      expandBtn.type = "button";
      expandBtn.className = "pack-expand-btn";
      expandBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
      expandBtn.setAttribute("data-expand-pack", id);

      const expandLabel = document.createElement("span");
      expandLabel.textContent = isExpanded ? "Ocultar regras" : "Ver regras";
      const chevron = createSvgIcon([{ d: "m6 9 6 6 6-6" }], 13);
      chevron.classList.add("pack-chevron");

      expandBtn.appendChild(expandLabel);
      expandBtn.appendChild(chevron);
      expandBtn.addEventListener("click", () => {
        if (expandedPacks.has(id)) {
          expandedPacks.delete(id);
        } else {
          expandedPacks.add(id);
        }
        renderPacks();
      });

      footer.appendChild(count);
      footer.appendChild(expandBtn);

      card.appendChild(head);
      card.appendChild(footer);

      // Gaveta expansível com todas as regras do pack
      if (isExpanded) {
        const drawer = document.createElement("div");
        drawer.className = "pack-rules-drawer";

        if (!isEnabled) {
          const notice = document.createElement("div");
          notice.className = "drawer-notice";
          notice.textContent = "Pack desativado — ative a chave acima para aplicar estas regras.";
          drawer.appendChild(notice);
        }

        const rulesList = document.createElement("div");
        rulesList.className = "pack-rules-list";

        for (const rule of pack.rules) {
          const isRuleActive = !disabledSet.has(rule.trim().toLowerCase());
          const infoType = classifyRule(rule);

          const item = document.createElement("div");
          item.className = isRuleActive ? "pack-rule-item" : "pack-rule-item is-paused";

          const main = document.createElement("div");
          main.className = "pack-rule-main";

          const meta = document.createElement("div");
          meta.className = "pack-rule-meta";

          const badge = document.createElement("span");
          badge.className = `rule-type-badge ${infoType.className}`;
          badge.textContent = infoType.label;
          meta.appendChild(badge);

          if (!isRuleActive) {
            const pTag = document.createElement("span");
            pTag.className = "paused-tag";
            pTag.textContent = "Pausada";
            meta.appendChild(pTag);
          }

          const code = document.createElement("code");
          code.className = "pack-rule-code";
          code.textContent = rule;

          main.appendChild(meta);
          main.appendChild(code);

          const ruleSwitch = createMiniSwitch(
            isRuleActive,
            (nextChecked) => togglePackRule(id, rule, nextChecked),
            true,
            `Alternar regra ${rule}`
          );

          item.appendChild(main);
          item.appendChild(ruleSwitch);
          rulesList.appendChild(item);
        }

        drawer.appendChild(rulesList);

        if (hasPausedRules) {
          const dFooter = document.createElement("div");
          dFooter.className = "drawer-footer";
          const restoreBtn = document.createElement("button");
          restoreBtn.type = "button";
          restoreBtn.className = "btn-link";
          restoreBtn.textContent = "Reativar todas as regras";
          restoreBtn.addEventListener("click", () => {
            const nextMap = { ...(state.config.disabledPackRules || {}) };
            delete nextMap[id];
            saveConfig({ ...state.config, disabledPackRules: nextMap });
          });
          dFooter.appendChild(restoreBtn);
          drawer.appendChild(dFooter);
        }

        card.appendChild(drawer);
      }

      list.appendChild(card);
    }
  }

  function updateRuleLiveBadge() {
    const val = el("input-flagged").value.trim();
    const badge = el("rule-live-badge");
    const errBox = el("flagged-error");
    if (!val) {
      badge.hidden = true;
      errBox.hidden = true;
      return;
    }
    const info = classifyRule(val);
    badge.className = `rule-type-badge ${info.className}`;
    badge.textContent = info.label;
    badge.hidden = false;
    if (!info.valid) {
      errBox.textContent = info.error;
      errBox.hidden = false;
    } else {
      errBox.hidden = true;
    }
  }

  function renderFlaggedList() {
    const list = el("flagged-list");
    list.textContent = "";
    if (!state.config.flaggedTerms.length) {
      const empty = document.createElement("div");
      empty.className = "helper-text";
      empty.textContent = "Nenhuma regra personalizada adicionada ainda.";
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
        createChip(
          term,
          () => {
            const next = state.config.interestWhitelist.filter((_, i) => i !== idx);
            saveConfig({ ...state.config, interestWhitelist: next });
          },
          "is-whitelist"
        )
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
    el("toggle-check-rt").checked = Boolean(state.config.checkRetweetOriginalAuthor);
    el("toggle-active-lookup").checked = Boolean(state.config.enableActiveLookup);

    const tList = el("trusted-list");
    tList.textContent = "";
    state.config.trustedAuthors.forEach((handle, idx) => {
      tList.appendChild(
        createChip(
          `@${handle}`,
          () => {
            const next = state.config.trustedAuthors.filter((_, i) => i !== idx);
            saveConfig({ ...state.config, trustedAuthors: next });
          },
          "is-trusted"
        )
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

      const meta = document.createElement("div");
      meta.className = "recent-meta";

      const author = document.createElement("span");
      author.className = "recent-author";
      author.textContent = item.authorHandle ? `@${item.authorHandle}` : "desconhecido";
      meta.appendChild(author);

      if (item.targetRole === "quote") {
        const tag = document.createElement("span");
        tag.className = "recent-tag";
        tag.textContent = "QT";
        meta.appendChild(tag);
      } else if (item.targetRole === "rt") {
        const tag = document.createElement("span");
        tag.className = "recent-tag";
        tag.textContent = "RT";
        meta.appendChild(tag);
      }

      if (item.ruleRaw) {
        const rule = document.createElement("span");
        rule.className = "recent-rule";
        rule.textContent = item.ruleRaw;
        rule.title = item.ruleRaw;
        meta.appendChild(rule);
      }

      head.appendChild(meta);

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
    for (const [key, meta] of Object.entries(SURFACE_META)) {
      const row = document.createElement("label");
      row.className = "switch-row";

      const labelWrap = document.createElement("span");
      labelWrap.className = "switch-label";

      const title = document.createElement("span");
      title.className = "setting-title";
      title.textContent = meta.title;

      const desc = document.createElement("span");
      desc.className = "setting-desc";
      desc.textContent = meta.desc;

      labelWrap.appendChild(title);
      labelWrap.appendChild(desc);

      const sw = createMiniSwitch(
        state.config.surfaces?.[key] !== false,
        (nextChecked) => {
          saveConfig({
            ...state.config,
            surfaces: {
              ...state.config.surfaces,
              [key]: nextChecked,
            },
          });
        },
        false,
        meta.title
      );

      row.appendChild(labelWrap);
      row.appendChild(sw);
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
        document.querySelectorAll(".tab").forEach((b) => {
          b.classList.remove("active");
          b.setAttribute("aria-selected", "false");
        });
        document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        btn.setAttribute("aria-selected", "true");
        const panel = el(`tab-${target}`);
        if (panel) panel.classList.add("active");
      });
    });

    // Abrir em tela cheia (Android / popup estreito)
    const openFullBtn = el("btn-open-fullpage");
    if (openFullBtn) {
      openFullBtn.addEventListener("click", () => {
        const targetUrl = ext?.runtime?.getURL
          ? ext.runtime.getURL("popup/popup.html?mode=full")
          : "popup.html?mode=full";
        if (ext?.tabs?.create) {
          try {
            const p = ext.tabs.create({ url: targetUrl });
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch (_) {
            window.open(targetUrl, "_blank");
          }
        } else {
          window.open(targetUrl, "_blank");
        }
      });
    }

    // Permissão Firefox / LibreWolf MV3 (sem await antes para manter user gesture + window.close evita Bug #1798454)
    el("btn-grant-perm").addEventListener("click", () => {
      if (!ext?.permissions?.request) {
        el("perm-banner").hidden = true;
        return;
      }
      try {
        const res = ext.permissions.request({ origins: ALL_ORIGINS }, (ok) => {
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
      if (typeof globalThis.browser !== "undefined" && !isFullPage) {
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
      el("rule-live-badge").hidden = true;
      input.value = "";
      if (!state.config.flaggedTerms.includes(val)) {
        saveConfig({ ...state.config, flaggedTerms: [...state.config.flaggedTerms, val] });
      }
    };
    el("btn-add-flagged").addEventListener("click", addFlagged);
    el("input-flagged").addEventListener("input", updateRuleLiveBadge);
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
    el("toggle-check-rt").addEventListener("change", (e) => {
      saveConfig({ ...state.config, checkRetweetOriginalAuthor: e.target.checked });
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

    async function buildExportPayload() {
      const resp = await sendBg({ type: PROTOCOL.BG.EXPORT_DATA });
      return resp?.ok
        ? resp.payload
        : {
            app: "XitterWall",
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            config: state.config,
          };
    }

    async function applyImportPayload(parsed, mode) {
      if (!parsed || typeof parsed !== "object" || !parsed.config || typeof parsed.config !== "object") {
        showFeedback("Formato inválido: campo 'config' ausente.", true);
        return false;
      }
      const resp = await sendBg({
        type: PROTOCOL.BG.IMPORT_DATA,
        payload: parsed,
        mode,
      });
      if (resp?.ok && resp.config) {
        state.config = sanitizeConfig(resp.config);
      } else if (resp && resp.ok === false) {
        showFeedback(resp.error || "Arquivo JSON inválido.", true);
        return false;
      } else {
        // Fallback local (ex.: popup isolado / testes sem background)
        const incoming = sanitizeConfig(parsed.config);
        if (mode === "merge") {
          const uniq = (a, b) => Array.from(new Set([...(a || []), ...(b || [])]));
          state.config = sanitizeConfig({
            ...state.config,
            flaggedTerms: uniq(state.config.flaggedTerms, incoming.flaggedTerms),
            interestWhitelist: uniq(state.config.interestWhitelist, incoming.interestWhitelist),
            trustedAuthors: uniq(state.config.trustedAuthors, incoming.trustedAuthors),
            blockedAuthors: uniq(state.config.blockedAuthors, incoming.blockedAuthors),
          });
        } else {
          state.config = incoming;
        }
      }
      renderAll();
      showFeedback(
        mode === "merge"
          ? "Backup mesclado com sucesso."
          : "Configuração substituída com sucesso."
      );
      return true;
    }

    // Export JSON
    el("btn-export").addEventListener("click", async () => {
      const payload = await buildExportPayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `xitterwall-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      showFeedback("Backup exportado com sucesso.");
    });

    // Copiar / Colar JSON (ideal para Android onde o seletor de arquivo fecha o popup)
    el("btn-copy-json").addEventListener("click", async () => {
      const payload = await buildExportPayload();
      const text = JSON.stringify(payload, null, 2);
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
        showFeedback("Backup JSON copiado para a área de transferência.");
      } catch (_) {
        showFeedback("Não foi possível copiar automaticamente.", true);
      }
    });

    el("btn-toggle-paste-json").addEventListener("click", () => {
      const box = el("paste-import-box");
      box.hidden = !box.hidden;
      if (!box.hidden) {
        el("input-import-json").focus();
      }
    });

    const handlePasteImport = async (mode) => {
      const input = el("input-import-json");
      const raw = input.value.trim();
      if (!raw) {
        showFeedback("Cole o JSON antes de importar.", true);
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        const ok = await applyImportPayload(parsed, mode);
        if (ok) {
          input.value = "";
          el("paste-import-box").hidden = true;
        }
      } catch (_) {
        showFeedback("JSON inválido. Verifique o conteúdo colado.", true);
      }
    };

    el("btn-paste-merge").addEventListener("click", () => handlePasteImport("merge"));
    el("btn-paste-replace").addEventListener("click", () => handlePasteImport("replace"));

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
        await applyImportPayload(parsed, pendingImportMode);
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

  function detectMobileDevice() {
    if (navigator.userAgentData && typeof navigator.userAgentData.mobile === "boolean") {
      if (navigator.userAgentData.mobile) return true;
    }
    const ua = navigator.userAgent || "";
    if (/Android|Mobile|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
      return true;
    }
    if (typeof window.matchMedia === "function") {
      const coarseOnly =
        window.matchMedia("(pointer: coarse)").matches &&
        window.matchMedia("(hover: none)").matches;
      const smallScreen =
        Math.min(window.screen?.width || 9999, window.screen?.height || 9999) <= 640;
      if (coarseOnly && smallScreen) return true;
    }
    return false;
  }

  function applyViewportMode({ allowTopLevelWidthCheck = false } = {}) {
    const urlParams = new URLSearchParams(window.location.search);
    isFullPage = urlParams.get("mode") === "full";
    const isMobileDevice = detectMobileDevice();
    let isEmbeddedFrame = false;
    try {
      isEmbeddedFrame = window.self !== window.top;
    } catch (_) {
      isEmbeddedFrame = true;
    }
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const isNarrowEmbedded = isEmbeddedFrame && vw >= 200 && vw < 400;
    // Em popups desktop Chromium/Edge, AutoResize começa em 25x25 antes de expandir para 412px.
    // Só trata viewport top-level como estreita após estabilização e com folga contra DPI fracionário.
    const isConstrainedTopLevel =
      allowTopLevelWidthCheck && !isFullPage && vw >= 200 && vw < 396;

    isMobile = isMobileDevice || isNarrowEmbedded || isConstrainedTopLevel;
    document.documentElement.classList.toggle("is-fullpage", isFullPage);
    document.documentElement.classList.toggle("is-mobile", isMobile);
  }

  let viewportSettleTimer = null;
  function scheduleViewportCheck() {
    if (viewportSettleTimer) clearTimeout(viewportSettleTimer);
    viewportSettleTimer = setTimeout(() => {
      viewportSettleTimer = null;
      applyViewportMode({ allowTopLevelWidthCheck: true });
    }, 250);
  }

  // Aplica modo inicial sincronamente antes do primeiro paint
  applyViewportMode({ allowTopLevelWidthCheck: false });

  async function init() {
    applyViewportMode({ allowTopLevelWidthCheck: false });
    window.addEventListener("resize", scheduleViewportCheck);
    if (document.readyState === "complete") {
      scheduleViewportCheck();
    } else {
      window.addEventListener("load", scheduleViewportCheck, { once: true });
    }

    bindEvents();
    renderAll(); // renderização imediata para zero flash de área vazia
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
