(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  const decisionsByTweetId = new Map(); // tweetId -> decision
  const revealedTweetIds = new Set();
  let currentConfig =
    NS.bridge && typeof NS.bridge.getConfig === "function"
      ? NS.sanitizeConfig(NS.bridge.getConfig())
      : NS.createDefaultConfig();
  let observer = null;
  let toastEl = null;
  let toastTimer = null;
  let themeCache = "lights-out";

  function detectXTheme() {
    try {
      let bg = getComputedStyle(document.body).backgroundColor;
      let m = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
      if (!m || (m[4] !== undefined && Number(m[4]) === 0)) {
        bg = getComputedStyle(document.documentElement).backgroundColor;
        m = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
      }
      if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return "lights-out";
      const r = Number(m[1]);
      const g = Number(m[2]);
      const b = Number(m[3]);
      if (r > 200 && g > 200 && b > 200) return "light";
      if (r >= 15 && b >= 30 && b > r) return "dim";
      return "lights-out";
    } catch (_) {
      return "lights-out";
    }
  }

  function applyThemeAttr(el) {
    if (!el) return;
    el.setAttribute("data-xbf-theme", themeCache);
  }

  function showToast(message) {
    try {
      if (!toastEl) {
        toastEl = document.createElement("div");
        toastEl.className = "xbf-toast";
        (document.body || document.documentElement).appendChild(toastEl);
      }
      toastEl.textContent = message;
      toastEl.setAttribute("data-visible", "true");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        if (toastEl) toastEl.setAttribute("data-visible", "false");
      }, 2400);
    } catch (_) {
      // ignore
    }
  }

  function extractTweetIdFromArticle(article) {
    if (!article) return null;
    // Prioriza o timestamp do tweet principal (evita pegar ID do tweet citado dentro de card de QT)
    const timeLinks = article.querySelectorAll('a[href*="/status/"] time');
    for (const timeEl of timeLinks) {
      const a = timeEl.closest('a[href*="/status/"]');
      if (!a) continue;
      const href = a.getAttribute("href") || "";
      const m = href.match(/\/status\/(\d+)/);
      if (m) return m[1];
    }
    const links = article.querySelectorAll('a[href*="/status/"]');
    for (const a of links) {
      const href = a.getAttribute("href") || "";
      const m = href.match(/\/status\/(\d+)/);
      if (m) return m[1];
    }
    return null;
  }

  function getCellContainer(article) {
    if (!article) return null;
    return article.closest('[data-testid="cellInnerDiv"]') || article.parentElement;
  }

  function removeDebugBar(container) {
    if (!container) return;
    const existing = container.querySelector(":scope > .xbf-debug-bar");
    if (existing) existing.remove();
  }

  function createShieldIconSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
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

  function createDebugBar(decision, tweetId, article, container) {
    const bar = document.createElement("div");
    bar.className = "xbf-debug-bar";
    bar.setAttribute("data-xbf-tweet-id", tweetId);
    bar.setAttribute("data-xbf-author", decision.targetAuthor?.screenName || "");
    applyThemeAttr(bar);

    const isRevealed = revealedTweetIds.has(tweetId);
    if (isRevealed) {
      bar.setAttribute("data-xbf-revealed", "true");
    }

    const info = document.createElement("div");
    info.className = "xbf-debug-info";

    const iconWrap = document.createElement("span");
    iconWrap.className = "xbf-debug-icon";
    iconWrap.appendChild(createShieldIconSvg());

    const textWrap = document.createElement("div");
    textWrap.className = "xbf-debug-text";

    const brand = document.createElement("span");
    brand.className = "xbf-debug-brand";
    brand.textContent = "XitterWall";
    textWrap.appendChild(brand);

    const sep = document.createElement("span");
    sep.className = "xbf-debug-sep";
    sep.textContent = "·";
    textWrap.appendChild(sep);

    const reasonSpan = document.createElement("span");
    reasonSpan.textContent = "Ocultado";
    if (decision.matchedRule?.raw) {
      reasonSpan.textContent = "Regra: ";
      const ruleEl = document.createElement("span");
      ruleEl.className = "xbf-debug-rule";
      ruleEl.textContent = `"${decision.matchedRule.raw}"`;
      textWrap.appendChild(reasonSpan);
      textWrap.appendChild(ruleEl);
    } else {
      textWrap.appendChild(reasonSpan);
    }

    if (decision.matchLocation === "quote") {
      const qtTag = document.createElement("span");
      qtTag.className = "xbf-debug-tag";
      qtTag.textContent = "QT";
      textWrap.appendChild(qtTag);
    } else if (decision.isRetweet) {
      const rtTag = document.createElement("span");
      rtTag.className = "xbf-debug-tag";
      rtTag.textContent = "RT";
      textWrap.appendChild(rtTag);
    }

    if (decision.reason) {
      const extra = document.createElement("span");
      extra.className = "xbf-debug-sep";
      extra.textContent = "—";
      textWrap.appendChild(extra);
      const rText = document.createElement("span");
      rText.textContent = decision.reason;
      textWrap.appendChild(rText);
    }

    info.appendChild(iconWrap);
    info.appendChild(textWrap);

    const actions = document.createElement("div");
    actions.className = "xbf-debug-actions";

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "xbf-btn xbf-btn-reveal";
    toggleBtn.textContent = isRevealed ? "Ocultar" : "Ver";
    toggleBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (revealedTweetIds.has(tweetId)) {
        revealedTweetIds.delete(tweetId);
        article.setAttribute("data-xbf-hidden", "true");
        bar.setAttribute("data-xbf-revealed", "false");
        toggleBtn.textContent = "Ver";
      } else {
        revealedTweetIds.add(tweetId);
        article.removeAttribute("data-xbf-hidden");
        bar.setAttribute("data-xbf-revealed", "true");
        toggleBtn.textContent = "Ocultar";
      }
    });
    actions.appendChild(toggleBtn);

    const handle = (decision.targetAuthor?.screenName || "").replace(/^@/, "").toLowerCase();
    if (handle) {
      const trustBtn = document.createElement("button");
      trustBtn.type = "button";
      trustBtn.className = "xbf-btn xbf-btn-trust";
      trustBtn.textContent = `Confiar @${handle}`;
      trustBtn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        trustBtn.disabled = true;
        if (NS.bridge && typeof NS.bridge.trustAuthor === "function") {
          await NS.bridge.trustAuthor(handle);
        }
        revealAllByAuthor(handle);
        showToast(`XitterWall: @${handle} adicionado aos confiáveis`);
      });
      actions.appendChild(trustBtn);
    }

    bar.appendChild(info);
    bar.appendChild(actions);
    bar.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    removeDebugBar(container);
    if (article.parentNode === container) {
      container.insertBefore(bar, article);
    } else {
      container.insertBefore(bar, container.firstChild);
    }
  }

  function applyDecisionToArticle(article, tweetId, decision) {
    if (!article || !tweetId || !decision) return;
    const container = getCellContainer(article);

    if (decision.action === "allow") {
      article.removeAttribute("data-xbf-pending");
      article.removeAttribute("data-xbf-hidden");
      if (container) {
        container.removeAttribute("data-xbf-pending");
        removeDebugBar(container);
      }
      return;
    }

    if (decision.action === "pending") {
      article.setAttribute("data-xbf-pending", "true");
      if (container) {
        container.setAttribute("data-xbf-pending", "true");
        removeDebugBar(container);
      }
      return;
    }

    if (decision.action === "hide") {
      article.removeAttribute("data-xbf-pending");
      if (container) container.removeAttribute("data-xbf-pending");

      const handle = (decision.targetAuthor?.screenName || "").toLowerCase();
      if (handle && currentConfig.trustedAuthors?.includes(handle)) {
        article.removeAttribute("data-xbf-hidden");
        if (container) removeDebugBar(container);
        return;
      }

      const isDebug = Boolean(currentConfig.debugMode || decision.debugMode);
      if (isDebug && container) {
        if (revealedTweetIds.has(tweetId)) {
          article.removeAttribute("data-xbf-hidden");
        } else {
          article.setAttribute("data-xbf-hidden", "true");
        }
        createDebugBar(decision, tweetId, article, container);
      } else {
        article.setAttribute("data-xbf-hidden", "true");
        if (container) removeDebugBar(container);
      }
    }
  }

  function revealAllByAuthor(handle) {
    const clean = String(handle || "").replace(/^@/, "").toLowerCase();
    if (!clean) return;
    for (const [tid, dec] of decisionsByTweetId.entries()) {
      if ((dec.targetAuthor?.screenName || "").toLowerCase() === clean) {
        decisionsByTweetId.set(tid, { ...dec, action: "allow" });
      }
    }
    const bars = document.querySelectorAll(`.xbf-debug-bar[data-xbf-author="${CSS.escape(clean)}"]`);
    for (const bar of bars) {
      const container = bar.closest('[data-testid="cellInnerDiv"]') || bar.parentElement;
      const article = container?.querySelector('article[data-testid="tweet"]');
      if (article) {
        article.removeAttribute("data-xbf-hidden");
        article.removeAttribute("data-xbf-pending");
      }
      if (container) container.removeAttribute("data-xbf-pending");
      bar.remove();
    }
  }

  function scanArticle(article) {
    if (!article) return;
    const tweetId = extractTweetIdFromArticle(article);
    if (!tweetId) return;
    const decision = decisionsByTweetId.get(tweetId);
    if (decision) {
      applyDecisionToArticle(article, tweetId, decision);
    }
  }

  function scanDocument() {
    themeCache = detectXTheme();
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    for (const article of articles) {
      scanArticle(article);
    }
  }

  function handleDecision(decision) {
    if (!decision || !decision.tweetId) return;
    const tid = String(decision.tweetId);
    decisionsByTweetId.set(tid, decision);

    // Mantém memória limitada para evitar crescimento indefinido em sessões longas
    if (decisionsByTweetId.size > 2000) {
      const oldestKey = decisionsByTweetId.keys().next().value;
      decisionsByTweetId.delete(oldestKey);
    }

    themeCache = detectXTheme();
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    for (const article of articles) {
      const id = extractTweetIdFromArticle(article);
      if (id === tid) {
        applyDecisionToArticle(article, tid, decision);
      }
    }
  }

  function onConfigUpdate(nextConfig) {
    currentConfig = NS.sanitizeConfig(nextConfig);
    if (!currentConfig.enabled) {
      // Restaura tudo imediatamente quando desativado
      const bars = document.querySelectorAll(".xbf-debug-bar");
      for (const bar of bars) bar.remove();
      const hidden = document.querySelectorAll('article[data-xbf-hidden="true"], article[data-xbf-pending="true"]');
      for (const a of hidden) {
        a.removeAttribute("data-xbf-hidden");
        a.removeAttribute("data-xbf-pending");
      }
      const pendingCells = document.querySelectorAll('[data-xbf-pending="true"]');
      for (const c of pendingCells) c.removeAttribute("data-xbf-pending");
      return;
    }

    // Reaplica decisões conhecidas para autores confiáveis ou toggle de debugMode
    for (const [tid, dec] of decisionsByTweetId.entries()) {
      const handle = (dec.targetAuthor?.screenName || "").toLowerCase();
      if (dec.action === "hide" && handle && currentConfig.trustedAuthors?.includes(handle)) {
        decisionsByTweetId.set(tid, { ...dec, action: "allow" });
      }
    }
    scanDocument();
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((mutations) => {
      if (decisionsByTweetId.size === 0) return;
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches && node.matches('article[data-testid="tweet"]')) {
            scanArticle(node);
          } else if (node.querySelectorAll) {
            const inner = node.querySelectorAll('article[data-testid="tweet"]');
            for (const a of inner) scanArticle(a);
          }
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      themeCache = detectXTheme();
      startObserver();
      scanDocument();
    });
  } else {
    themeCache = detectXTheme();
    startObserver();
    scanDocument();
  }

  NS.domController = {
    handleDecision,
    onConfigUpdate,
    revealAllByAuthor,
    scanDocument,
    detectXTheme,
  };
})();
