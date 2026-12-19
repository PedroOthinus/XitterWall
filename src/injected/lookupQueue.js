(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  function createLookupQueue(options = {}) {
    const lc = NS.LOOKUP_CONSTANTS || {};
    const cfg = {
      minIntervalMs: options.minIntervalMs ?? lc.MIN_INTERVAL_MS ?? 3500,
      jitterMs: options.jitterMs ?? lc.JITTER_MS ?? 1200,
      maxPerWindow: options.maxPerWindow ?? lc.MAX_REQUESTS_PER_WINDOW ?? 20,
      windowMs: options.windowMs ?? lc.WINDOW_MS ?? 15 * 60 * 1000,
      maxQueueSize: options.maxQueueSize ?? lc.MAX_QUEUE_SIZE ?? 30,
      cooldownFirstMs: options.cooldownFirstMs ?? lc.COOLDOWN_FIRST_MS ?? 5 * 60 * 1000,
      cooldownSecondMs: options.cooldownSecondMs ?? lc.COOLDOWN_SECOND_MS ?? 30 * 60 * 1000,
      fetchImpl: options.fetchImpl || ((url, init) => globalThis.fetch(url, init)),
      onResolved: options.onResolved || (() => {}),
      onStatusChange: options.onStatusChange || (() => {}),
    };

    const queue = [];
    const inFlight = new Set();
    const requestTimestamps = [];
    let isRunning = false;
    let lastRequestAt = 0;

    // Circuit Breaker
    let failureStreak = 0;
    let cooldownUntil = 0;
    let pausedForSession = false;

    // Metadados capturados passivamente de requests reais do X (zero queryId hardcoded!)
    const capturedHeaders = {};
    let followersYouKnowQueryId = null;
    let followersYouKnowBase = null;
    let followersYouKnowFeatures = null;

    function emitStatus() {
      const now = Date.now();
      pruneWindow(now);
      let state = "ready";
      if (pausedForSession) state = "paused";
      else if (cooldownUntil > now) state = "cooldown";
      else if (!followersYouKnowQueryId) state = "standby";

      cfg.onStatusChange({
        state,
        queued: queue.length,
        requestsInWindow: requestTimestamps.length,
        maxPerWindow: cfg.maxPerWindow,
        hasQueryId: Boolean(followersYouKnowQueryId),
        cooldownUntil,
      });
    }

    function pruneWindow(now) {
      while (requestTimestamps.length > 0 && now - requestTimestamps[0] > cfg.windowMs) {
        requestTimestamps.shift();
      }
    }

    function normalizeHeadersObj(rawHeaders) {
      const out = {};
      if (!rawHeaders) return out;
      if (typeof Headers !== "undefined" && rawHeaders instanceof Headers) {
        rawHeaders.forEach((v, k) => {
          out[k.toLowerCase()] = v;
        });
      } else if (Array.isArray(rawHeaders)) {
        for (const pair of rawHeaders) {
          if (pair && pair.length >= 2) {
            out[String(pair[0]).toLowerCase()] = String(pair[1]);
          }
        }
      } else if (typeof rawHeaders === "object") {
        for (const [k, v] of Object.entries(rawHeaders)) {
          if (v !== undefined && v !== null) {
            out[k.toLowerCase()] = String(v);
          }
        }
      }
      return out;
    }

    function captureRequestMeta(url, rawHeaders) {
      if (typeof url !== "string" || !url) return;
      const endpoint = NS.detectEndpoint ? NS.detectEndpoint(url) : null;
      const hdrs = normalizeHeadersObj(rawHeaders);

      for (const safeHeader of ["authorization", "x-csrf-token", "x-twitter-auth-type", "x-twitter-active-user"]) {
        if (hdrs[safeHeader]) {
          capturedHeaders[safeHeader] = hdrs[safeHeader];
        }
      }

      if (endpoint && endpoint.operationName === "FollowersYouKnow") {
        followersYouKnowQueryId = endpoint.queryId;
        const baseMatch = url.match(/^((?:https?:\/\/[^/]+)?(?:\/i\/api)?\/graphql)\//i);
        followersYouKnowBase = baseMatch ? baseMatch[1] : "/i/api/graphql";
        try {
          const parsedUrl = new URL(url, "https://x.com");
          const feats = parsedUrl.searchParams.get("features");
          if (feats) followersYouKnowFeatures = feats;
        } catch (_) {
          // ignore
        }
        emitStatus();
      }
    }

    function readCookie(name) {
      if (typeof document === "undefined" || !document.cookie) return null;
      const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      return m ? decodeURIComponent(m[1]) : null;
    }

    function buildLookupUrl(userId) {
      if (!followersYouKnowQueryId) return null;
      const vars = JSON.stringify({
        userId: String(userId),
        count: 20,
        includePromotedContent: false,
      });
      const params = new URLSearchParams({ variables: vars });
      if (followersYouKnowFeatures) {
        params.set("features", followersYouKnowFeatures);
      }
      return `${followersYouKnowBase || "/i/api/graphql"}/${followersYouKnowQueryId}/FollowersYouKnow?${params.toString()}`;
    }

    function buildHeaders() {
      const headers = { ...capturedHeaders };
      if (!headers["x-csrf-token"]) {
        const ct0 = readCookie("ct0");
        if (ct0) headers["x-csrf-token"] = ct0;
      }
      headers["x-twitter-active-user"] = headers["x-twitter-active-user"] || "yes";
      headers["x-twitter-auth-type"] = headers["x-twitter-auth-type"] || "OAuth2Session";
      return headers;
    }

    function tripCircuitBreaker(status) {
      failureStreak += 1;
      const now = Date.now();
      if (status === 429 || failureStreak >= 3) {
        if (failureStreak >= 3) {
          pausedForSession = true;
        } else {
          cooldownUntil = now + cfg.cooldownSecondMs;
        }
      } else if (failureStreak === 1) {
        cooldownUntil = now + cfg.cooldownFirstMs;
      } else {
        cooldownUntil = now + cfg.cooldownSecondMs;
      }
      emitStatus();
    }

    async function processOne(item) {
      const url = buildLookupUrl(item.userId);
      if (!url) {
        inFlight.delete(item.userId);
        cfg.onResolved(item.userId, { mutualCount: 0, error: "no_query_id" });
        return;
      }

      lastRequestAt = Date.now();
      requestTimestamps.push(lastRequestAt);
      emitStatus();

      try {
        const resp = await cfg.fetchImpl(url, {
          method: "GET",
          credentials: "include",
          headers: buildHeaders(),
        });

        if (resp.status === 401 || resp.status === 403 || resp.status === 404 || resp.status === 429) {
          tripCircuitBreaker(resp.status);
          cfg.onResolved(item.userId, { mutualCount: 0, error: `http_${resp.status}` });
          return;
        }

        if (!resp.ok) {
          cfg.onResolved(item.userId, { mutualCount: 0, error: `http_${resp.status}` });
          return;
        }

        const json = await resp.json();
        const mutualCount = NS.parseMutualCountFromFollowersYouKnow
          ? NS.parseMutualCountFromFollowersYouKnow(json)
          : 0;

        failureStreak = 0;
        cfg.onResolved(item.userId, { mutualCount, error: null });
      } catch (err) {
        cfg.onResolved(item.userId, { mutualCount: 0, error: err?.message || "network_error" });
      } finally {
        inFlight.delete(item.userId);
      }
    }

    async function drain() {
      if (isRunning) return;
      isRunning = true;

      try {
        while (queue.length > 0) {
          const now = Date.now();
          if (pausedForSession || cooldownUntil > now) {
            // Drena fila rapidamente sem fazer requests enquanto em cooldown
            while (queue.length > 0) {
              const item = queue.shift();
              inFlight.delete(item.userId);
              cfg.onResolved(item.userId, {
                mutualCount: 0,
                error: pausedForSession ? "paused" : "cooldown",
              });
            }
            break;
          }

          pruneWindow(now);
          if (requestTimestamps.length >= cfg.maxPerWindow) {
            while (queue.length > 0) {
              const item = queue.shift();
              inFlight.delete(item.userId);
              cfg.onResolved(item.userId, { mutualCount: 0, error: "rate_limit_window" });
            }
            break;
          }

          const elapsed = now - lastRequestAt;
          const waitNeeded = lastRequestAt === 0 ? 0 : cfg.minIntervalMs - elapsed;
          if (waitNeeded > 0) {
            const jitter = cfg.jitterMs > 0 ? Math.floor(Math.random() * cfg.jitterMs) : 0;
            await new Promise((r) => setTimeout(r, waitNeeded + jitter));
          }

          const next = queue.shift();
          if (!next) continue;
          await processOne(next);
        }
      } finally {
        isRunning = false;
        emitStatus();
      }
    }

    function enqueue(userId, screenName = "") {
      if (!userId) return false;
      const uid = String(userId);
      if (inFlight.has(uid)) return true; // dedupe automático

      const now = Date.now();
      pruneWindow(now);

      if (pausedForSession || cooldownUntil > now || !followersYouKnowQueryId) {
        cfg.onResolved(uid, {
          mutualCount: 0,
          error: pausedForSession
            ? "paused"
            : cooldownUntil > now
              ? "cooldown"
              : "no_query_id",
        });
        return false;
      }

      if (queue.length >= cfg.maxQueueSize) {
        cfg.onResolved(uid, { mutualCount: 0, error: "queue_full" });
        return false;
      }

      inFlight.add(uid);
      queue.push({ userId: uid, screenName: String(screenName || "") });
      drain();
      return true;
    }

    function getStatus() {
      const now = Date.now();
      pruneWindow(now);
      return {
        state: pausedForSession
          ? "paused"
          : cooldownUntil > now
            ? "cooldown"
            : followersYouKnowQueryId
              ? "ready"
              : "standby",
        queued: queue.length,
        requestsInWindow: requestTimestamps.length,
        maxPerWindow: cfg.maxPerWindow,
        hasQueryId: Boolean(followersYouKnowQueryId),
        cooldownUntil,
      };
    }

    function canLookup() {
      const now = Date.now();
      pruneWindow(now);
      return Boolean(
        followersYouKnowQueryId &&
          !pausedForSession &&
          cooldownUntil <= now &&
          requestTimestamps.length < cfg.maxPerWindow &&
          queue.length < cfg.maxQueueSize
      );
    }

    function resetCooldown() {
      failureStreak = 0;
      cooldownUntil = 0;
      pausedForSession = false;
      emitStatus();
    }

    return {
      captureRequestMeta,
      enqueue,
      canLookup,
      getStatus,
      resetCooldown,
    };
  }

  NS.createLookupQueue = createLookupQueue;
})();
