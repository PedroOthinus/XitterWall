(() => {
  "use strict";
  // Captura namespace em closure local e remove imediatamente da janela global (anti-fingerprinting)
  const NS = globalThis.__XBF_NS__;
  if (!NS || !NS.PROTOCOL || !NS.createPipeline || !NS.detectEndpoint) {
    return;
  }
  try {
    delete globalThis.__XBF_NS__;
  } catch (_) {
    globalThis.__XBF_NS__ = undefined;
  }

  const { PROTOCOL } = NS;
  const pipeline = NS.createPipeline(NS.createDefaultConfig());

  // Extrai viewerId automaticamente do cookie twid (evita ocultar tweets do próprio usuário)
  try {
    if (typeof document !== "undefined" && document.cookie) {
      const m = document.cookie.match(/(?:^|;\s*)twid=([^;]+)/);
      if (m) {
        const decoded = decodeURIComponent(m[1]);
        const idMatch = decoded.match(/u=(\d+)/);
        if (idMatch) pipeline.setViewerId(idMatch[1]);
      }
    }
  } catch (_) {
    // fail-open
  }

  // Estado para decisões pendentes de 2º grau (lookup assíncrono)
  const pendingByUser = new Map(); // userId -> Array<decisionEvent>
  const harvestedThrottleBuffer = [];
  let harvestFlushTimer = null;

  // Evita corrida no 1º fetch quando o Service Worker MV3 ainda está acordando
  let hasReceivedInit = false;
  let resolveInitReady = null;
  const initReadyPromise = new Promise((resolve) => {
    resolveInitReady = resolve;
  });

  function markInitReady() {
    if (!hasReceivedInit) {
      hasReceivedInit = true;
      if (resolveInitReady) {
        resolveInitReady();
        resolveInitReady = null;
      }
    }
  }

  function postToBridge(type, payload) {
    try {
      window.postMessage(
        {
          channel: PROTOCOL.CHANNEL,
          source: "main",
          type,
          payload,
        },
        window.location.origin
      );
    } catch (_) {
      // fail-open
    }
  }

  function flushHarvestBuffer() {
    harvestFlushTimer = null;
    if (harvestedThrottleBuffer.length === 0) return;
    const batch = harvestedThrottleBuffer.splice(0, harvestedThrottleBuffer.length);
    postToBridge(PROTOCOL.TO_BRIDGE.GRAPH_EDGES, batch);
  }

  function queueGraphEdges(updates) {
    if (!Array.isArray(updates) || updates.length === 0) return;
    pipeline.applyTrustUpdates(updates);
    for (const u of updates) {
      harvestedThrottleBuffer.push(u);
    }
    if (!harvestFlushTimer) {
      harvestFlushTimer = setTimeout(flushHarvestBuffer, 250);
    }
  }

  function handleLookupResolved(userId, result) {
    const key = String(userId);
    const waiting = pendingByUser.get(key) || [];
    pendingByUser.delete(key);

    // Nunca envenena o cache de 7 dias quando o lookup falhou por erro de rede/429/403/no_query_id
    if (result && !result.error && typeof result.mutualCount === "number") {
      queueGraphEdges([
        {
          userId: key,
          degree: result.mutualCount > 0 ? 2 : 0,
          mutualCount: result.mutualCount,
          checkedAt: Date.now(),
        },
      ]);
    }

    const cfg = pipeline.getConfig();
    const isTrusted =
      result &&
      typeof result.mutualCount === "number" &&
      result.mutualCount >= (cfg.minMutuals || 1);

    for (const ev of waiting) {
      postToBridge(PROTOCOL.TO_BRIDGE.TWEET_DECISION, {
        ...ev,
        action: isTrusted ? "allow" : "hide",
        resolvedFromPending: true,
        reason: isTrusted
          ? `${result.mutualCount} conexão(ões) em comum (2º grau)`
          : result?.error
            ? `Fora da bolha (lookup indisponível: ${result.error})`
            : `${result?.mutualCount ?? 0} conexão(ões) em comum (mín: ${cfg.minMutuals || 1})`,
      });
    }
  }

  const lookupQueue = NS.createLookupQueue({
    onResolved: handleLookupResolved,
    onStatusChange: (status) => {
      postToBridge(PROTOCOL.TO_BRIDGE.LOOKUP_STATUS, status);
    },
  });

  function buildDecisionPayload(parsedTweet, decision) {
    const snippetSource =
      decision.matchLocation === "quote" && parsedTweet.quote?.text
        ? parsedTweet.quote.text
        : parsedTweet.text || "";
    const snippet = snippetSource.trim().slice(0, 140);

    return {
      tweetId: parsedTweet.tweetId || parsedTweet.originalTweetId || null,
      action: decision.action,
      reason: decision.reason,
      matchedRule: decision.matchedRule || null,
      matchLocation: decision.matchLocation || "main",
      targetRole: decision.targetRole || "main",
      targetAuthor: decision.targetAuthor || {
        userId: parsedTweet.author?.userId || null,
        screenName: parsedTweet.author?.screenName || "",
        name: parsedTweet.author?.name || "",
      },
      snippet,
      elapsedMs: decision.elapsedMs || 0,
      debugMode: Boolean(pipeline.getConfig().debugMode),
      timestamp: Date.now(),
    };
  }

  function processTimelineJson(json, operationName, requestUrl) {
    const cfg = pipeline.getConfig();
    const surfaceKey =
      typeof NS.getSurfaceKey === "function" ? NS.getSurfaceKey(operationName) : operationName;
    const surfaceEnabled = cfg.surfaces?.[surfaceKey] !== false;

    // 1. Colheita passiva de grafo sempre ocorre (mesmo se a superfície não filtrar tweets)
    const graphUpdates = NS.harvestGraphUpdates(json, operationName, requestUrl);
    if (graphUpdates.length > 0) {
      queueGraphEdges(graphUpdates);
    }

    if (!cfg.enabled || !surfaceEnabled) {
      return { modified: false, json, filteredCount: 0, decisions: [] };
    }

    const instructions = NS.getTimelineInstructions(json);
    if (!instructions) {
      return { modified: false, json, filteredCount: 0, decisions: [] };
    }

    const focalTweetId =
      operationName === "TweetDetail" ? NS.extractFocalTweetId(requestUrl) : null;
    const isDebug = Boolean(cfg.debugMode);
    let modified = false;
    let filteredCount = 0;
    const decisions = [];

    const pendingToEnqueue = [];

    const evaluateItemContent = (itemContent, isFocal) => {
      const parsed = NS.extractNormalizedTweet(itemContent);
      if (!parsed) return null;
      const decision = pipeline.evaluateTweet(parsed, {
        isFocal,
        canActiveLookup: typeof lookupQueue.canLookup === "function" ? lookupQueue.canLookup() : false,
      });
      if (decision.action === "hide" || decision.action === "pending") {
        const ev = buildDecisionPayload(parsed, decision);
        decisions.push(ev);

        if (decision.action === "pending" && decision.lookupUserId) {
          const uid = String(decision.lookupUserId);
          if (!pendingByUser.has(uid)) {
            pendingByUser.set(uid, []);
          }
          pendingByUser.get(uid).push(ev);
          pendingToEnqueue.push({ uid, screenName: decision.targetAuthor?.screenName || "" });
        }

        return { parsed, decision, ev };
      }
      return { parsed, decision, ev: null };
    };

    const droppedInstructionIndices = [];

    for (let instIdx = 0; instIdx < instructions.length; instIdx++) {
      const inst = instructions[instIdx];

      // Caso A: tweet único (TimelinePinEntry / TimelineReplaceEntry)
      if (inst?.entry && !Array.isArray(inst?.entries)) {
        const pinEntry = inst.entry;
        if (
          !NS.isCursorEntry(pinEntry) &&
          !NS.isFocalTweetEntry(pinEntry, focalTweetId) &&
          pinEntry?.content?.itemContent?.tweet_results
        ) {
          const res = evaluateItemContent(pinEntry.content.itemContent, false);
          if (res && res.decision.action === "hide") {
            filteredCount += 1;
            if (!isDebug) {
              droppedInstructionIndices.push(instIdx);
              modified = true;
            }
          }
        }
        continue;
      }

      // Caso B: itens adicionados a módulo (TimelineAddToModule)
      if (Array.isArray(inst?.moduleItems) && inst.moduleItems.length > 0) {
        const keptModuleItems = [];
        for (const sub of inst.moduleItems) {
          const ic = sub?.item?.itemContent;
          if (!ic?.tweet_results || NS.isCursorEntry(sub) || NS.isFocalTweetEntry(sub, focalTweetId)) {
            keptModuleItems.push(sub);
            continue;
          }
          const res = evaluateItemContent(ic, false);
          if (res && res.decision.action === "hide") {
            filteredCount += 1;
            if (!isDebug) {
              modified = true;
              continue;
            }
          }
          keptModuleItems.push(sub);
        }
        if (!isDebug && keptModuleItems.length !== inst.moduleItems.length) {
          inst.moduleItems = keptModuleItems;
          modified = true;
        }
      }

      const entries = inst?.entries;
      if (!Array.isArray(entries) || entries.length === 0) continue;

      const keptEntries = [];
      for (const entry of entries) {
        // Sempre preserva cursores e focal tweet
        if (NS.isCursorEntry(entry) || NS.isFocalTweetEntry(entry, focalTweetId)) {
          keptEntries.push(entry);
          continue;
        }

        // Caso 1: item simples (TimelineTimelineItem)
        if (entry?.content?.itemContent?.tweet_results) {
          const res = evaluateItemContent(entry.content.itemContent, false);
          if (res && res.decision.action === "hide") {
            filteredCount += 1;
            if (!isDebug) {
              modified = true;
              continue; // Remove do JSON no modo silencioso
            }
          }
          keptEntries.push(entry);
          continue;
        }

        // Caso 2: módulo/conversa (TimelineTimelineModule)
        if (Array.isArray(entry?.content?.items) && entry.content.items.length > 0) {
          let moduleShouldDrop = false;
          const keptItems = [];

          for (let i = 0; i < entry.content.items.length; i++) {
            const sub = entry.content.items[i];
            const ic = sub?.item?.itemContent;
            if (!ic?.tweet_results) {
              keptItems.push(sub);
              continue;
            }
            const res = evaluateItemContent(ic, false);
            if (res && res.decision.action === "hide") {
              filteredCount += 1;
              // Em HomeTimeline, se o tweet raiz da conversa for bloqueado, remove o módulo inteiro
              if (
                i === 0 &&
                (operationName === "HomeTimeline" || operationName === "HomeLatestTimeline")
              ) {
                moduleShouldDrop = true;
                if (!isDebug) break;
              }
              if (!isDebug) {
                modified = true;
                continue;
              }
            }
            keptItems.push(sub);
          }

          if (moduleShouldDrop && !isDebug) {
            modified = true;
            continue;
          }
          if (!isDebug && keptItems.length !== entry.content.items.length) {
            entry.content.items = keptItems;
            modified = true;
          }
          keptEntries.push(entry);
          continue;
        }

        keptEntries.push(entry);
      }

      if (modified && keptEntries.length !== entries.length) {
        inst.entries = keptEntries;
      }
    }

    if (!isDebug && droppedInstructionIndices.length > 0) {
      for (let k = droppedInstructionIndices.length - 1; k >= 0; k--) {
        instructions.splice(droppedInstructionIndices[k], 1);
      }
    }

    if (decisions.length > 0) {
      for (const ev of decisions) {
        postToBridge(PROTOCOL.TO_BRIDGE.TWEET_DECISION, ev);
      }
    }
    // Enfileira lookups somente depois de emitir as decisões iniciais "pending" (evita race)
    if (pendingToEnqueue.length > 0) {
      for (const item of pendingToEnqueue) {
        lookupQueue.enqueue(item.uid, item.screenName);
      }
    }
    if (filteredCount > 0) {
      postToBridge(PROTOCOL.TO_BRIDGE.STATS_DELTA, {
        filteredCount,
        operationName,
      });
    }

    return { modified, json, filteredCount, decisions };
  }

  function processGraphJson(json, operationName, requestUrl) {
    const updates = NS.harvestGraphUpdates(json, operationName, requestUrl);
    if (updates.length > 0) {
      queueGraphEdges(updates);
    }
  }

  function handleGraphQLResponse(url, textOrJson) {
    const endpoint = NS.detectEndpoint(url);
    if (!endpoint) return null;
    const { operationName } = endpoint;

    const isTimeline = NS.isTrackedTimelineEndpoint(operationName);
    const isGraph = NS.isTrackedGraphEndpoint(operationName);
    if (!isTimeline && !isGraph) return null;

    let json = null;
    if (typeof textOrJson === "string") {
      if (!textOrJson || textOrJson[0] !== "{") return null;
      json = JSON.parse(textOrJson);
    } else if (textOrJson && typeof textOrJson === "object") {
      json = textOrJson;
    } else {
      return null;
    }

    if (isGraph) {
      processGraphJson(json, operationName, url);
    }
    if (isTimeline) {
      return processTimelineJson(json, operationName, url);
    }
    return null;
  }

  // Listener de mensagens vindas do ISOLATED world (bridge.js)
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== PROTOCOL.CHANNEL || data.source !== "bridge") return;

    switch (data.type) {
      case PROTOCOL.TO_MAIN.INIT:
        if (data.payload?.config) pipeline.updateConfig(data.payload.config);
        if (Array.isArray(data.payload?.snapshot)) {
          pipeline.loadTrustSnapshot(data.payload.snapshot);
        }
        if (data.payload?.viewerId) pipeline.setViewerId(data.payload.viewerId);
        markInitReady();
        break;
      case PROTOCOL.TO_MAIN.CONFIG_UPDATE:
        if (data.payload?.config) pipeline.updateConfig(data.payload.config);
        markInitReady();
        break;
      case PROTOCOL.TO_MAIN.TRUST_SNAPSHOT:
        if (Array.isArray(data.payload?.snapshot)) {
          pipeline.loadTrustSnapshot(data.payload.snapshot);
        }
        break;
      case PROTOCOL.TO_MAIN.TRUST_PATCH:
        if (Array.isArray(data.payload?.updates)) {
          pipeline.applyTrustUpdates(data.payload.updates);
        }
        break;
      case PROTOCOL.TO_MAIN.CACHE_CLEARED:
        pipeline.clearCache();
        break;
      default:
        break;
    }
  });

  // =========================================================================
  // 1) Patch fail-open em window.fetch
  // =========================================================================
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    const patchedFetch = async function (...args) {
      let url = "";
      let method = "GET";
      let headers = null;
      try {
        const input = args[0];
        const init = args[1] || {};
        url =
          typeof input === "string"
            ? input
            : typeof input?.url === "string"
              ? input.url
              : typeof input?.href === "string"
                ? input.href
                : "";
        method = String(init.method || (typeof input !== "string" ? input?.method : "") || "GET");
        headers = init.headers || (typeof input !== "string" ? input?.headers : null);
        if (url && url.includes("/graphql/")) {
          lookupQueue.captureRequestMeta(url, headers, method);
        }
      } catch (_) {
        // fail-open
      }

      const response = await origFetch.apply(this || window, args);

      try {
        const endpoint = NS.detectEndpoint(url);
        if (
          !endpoint ||
          (!NS.isTrackedTimelineEndpoint(endpoint.operationName) &&
            !NS.isTrackedGraphEndpoint(endpoint.operationName))
        ) {
          return response;
        }
        const contentType = response.headers?.get("content-type") || "";
        if (contentType && !contentType.includes("json") && !contentType.includes("text/plain")) {
          return response;
        }
        if (!response.ok) return response;

        const cloned = response.clone();
        const rawText = await cloned.text();
        if (!hasReceivedInit && NS.isTrackedTimelineEndpoint(endpoint.operationName)) {
          await Promise.race([
            initReadyPromise,
            new Promise((r) => setTimeout(r, 250)),
          ]);
        }
        const result = handleGraphQLResponse(url, rawText);

        if (result && result.modified) {
          const newBody = JSON.stringify(result.json);
          const newHeaders = new Headers(response.headers);
          newHeaders.delete("content-length");
          newHeaders.delete("content-encoding");
          return new Response(newBody, {
            status: response.status,
            statusText: response.statusText,
            headers: newHeaders,
          });
        }
        return response;
      } catch (_) {
        return response; // fail-open absoluto
      }
    };

    try {
      Object.defineProperty(patchedFetch, "toString", {
        value: () => origFetch.toString(),
        configurable: true,
      });
    } catch (_) {
      // ignore
    }
    window.fetch = patchedFetch;
  }

  // =========================================================================
  // 2) Patch fail-open em XMLHttpRequest (responseText + response)
  // =========================================================================
  const XHRProto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (XHRProto) {
    const xhrMeta = new WeakMap();
    const xhrProcessed = new WeakMap();

    const origOpen = XHRProto.open;
    const origSetHeader = XHRProto.setRequestHeader;
    const origSend = XHRProto.send;
    const origResponseTextDesc = Object.getOwnPropertyDescriptor(XHRProto, "responseText");
    const origResponseDesc = Object.getOwnPropertyDescriptor(XHRProto, "response");

    function getOrProcessXhr(xhr, rawValue, isJsonObject) {
      if (xhrProcessed.has(xhr)) {
        return xhrProcessed.get(xhr);
      }
      const meta = xhrMeta.get(xhr);
      if (!meta || !meta.url) return null;

      try {
        const result = handleGraphQLResponse(meta.url, rawValue);
        const entry = {
          modified: Boolean(result && result.modified),
          json: result && result.modified ? result.json : null,
          text:
            result && result.modified
              ? isJsonObject
                ? null
                : JSON.stringify(result.json)
              : null,
        };
        xhrProcessed.set(xhr, entry);
        return entry;
      } catch (_) {
        xhrProcessed.set(xhr, { modified: false, json: null, text: null });
        return null;
      }
    }

    XHRProto.open = function (method, url, ...rest) {
      try {
        const urlStr = typeof url === "string" ? url : String(url || "");
        xhrMeta.set(this, { method: String(method || "GET"), url: urlStr, headers: {} });
        xhrProcessed.delete(this);
      } catch (_) {
        // fail-open
      }
      return origOpen.call(this, method, url, ...rest);
    };

    XHRProto.setRequestHeader = function (name, value) {
      try {
        const meta = xhrMeta.get(this);
        if (meta && name) {
          meta.headers[String(name).toLowerCase()] = String(value);
        }
      } catch (_) {
        // fail-open
      }
      return origSetHeader.call(this, name, value);
    };

    XHRProto.send = function (...args) {
      try {
        const meta = xhrMeta.get(this);
        if (meta && meta.url && meta.url.includes("/graphql/")) {
          lookupQueue.captureRequestMeta(meta.url, meta.headers, meta.method);
        }
      } catch (_) {
        // fail-open
      }
      return origSend.apply(this, args);
    };

    if (origResponseTextDesc && typeof origResponseTextDesc.get === "function") {
      Object.defineProperty(XHRProto, "responseText", {
        configurable: true,
        enumerable: origResponseTextDesc.enumerable,
        get() {
          const original = origResponseTextDesc.get.call(this);
          if (this.readyState !== 4 || this.status < 200 || this.status >= 300) {
            return original;
          }
          const meta = xhrMeta.get(this);
          if (!meta || !meta.url || !meta.url.includes("/graphql/")) {
            return original;
          }
          try {
            const processed = getOrProcessXhr(this, original, false);
            if (processed && processed.modified) {
              if (processed.text === null && processed.json) {
                processed.text = JSON.stringify(processed.json);
              }
              return processed.text ?? original;
            }
          } catch (_) {
            // fail-open
          }
          return original;
        },
      });
    }

    if (origResponseDesc && typeof origResponseDesc.get === "function") {
      Object.defineProperty(XHRProto, "response", {
        configurable: true,
        enumerable: origResponseDesc.enumerable,
        get() {
          const original = origResponseDesc.get.call(this);
          if (this.readyState !== 4 || this.status < 200 || this.status >= 300) {
            return original;
          }
          const meta = xhrMeta.get(this);
          if (!meta || !meta.url || !meta.url.includes("/graphql/")) {
            return original;
          }
          try {
            const rt = this.responseType;
            if (rt === "json") {
              const processed = getOrProcessXhr(this, original, true);
              if (processed && processed.modified && processed.json) {
                return processed.json;
              }
            } else if (rt === "" || rt === "text") {
              const processed = getOrProcessXhr(this, original, false);
              if (processed && processed.modified) {
                if (processed.text === null && processed.json) {
                  processed.text = JSON.stringify(processed.json);
                }
                return processed.text ?? original;
              }
            }
          } catch (_) {
            // fail-open
          }
          return original;
        },
      });
    }
  }

  // Sinaliza para bridge.js que o interceptor está pronto
  postToBridge(PROTOCOL.TO_BRIDGE.READY, { version: 1 });
})();
