(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  function createPipeline(initialConfig) {
    let config = NS.sanitizeConfig(initialConfig);
    let viewerId = null;
    let compiledFlagged = [];
    let compiledWhitelist = [];
    let trustedSet = new Set();
    let blockedSet = new Set();
    // Map em memória sincronizado com IndexedDB da extensão:
    // userId -> { degree, mutualCount, following, followedBy, checkedAt, screenName }
    const trustCache = new Map();

    function rebuildCompiledRules() {
      const flaggedEntries = NS.collectActiveFlaggedRules(config);
      compiledFlagged = NS.compileRuleSet(flaggedEntries);
      compiledWhitelist = NS.compileRuleSet(
        (config.interestWhitelist || []).map((raw) => ({
          raw,
          source: "whitelist",
          sourceLabel: "Interesse",
        }))
      );
      trustedSet = new Set((config.trustedAuthors || []).map((h) => h.replace(/^@/, "").toLowerCase()));
      blockedSet = new Set((config.blockedAuthors || []).map((h) => h.replace(/^@/, "").toLowerCase()));
    }

    rebuildCompiledRules();

    function updateConfig(nextConfig) {
      config = NS.sanitizeConfig(nextConfig);
      rebuildCompiledRules();
    }

    function setViewerId(id) {
      viewerId = id ? String(id) : null;
    }

    function loadTrustSnapshot(entries) {
      trustCache.clear();
      if (!Array.isArray(entries)) return;
      for (const item of entries) {
        if (!item || !item.userId) continue;
        trustCache.set(String(item.userId), {
          degree: item.degree ?? 0,
          mutualCount: typeof item.mutualCount === "number" ? item.mutualCount : null,
          following: item.following,
          followedBy: item.followedBy,
          checkedAt: item.checkedAt ?? 0,
          screenName: item.screenName || "",
        });
      }
    }

    function applyTrustUpdates(updates) {
      if (!Array.isArray(updates)) return;
      for (const u of updates) {
        if (!u || !u.userId) continue;
        const key = String(u.userId);
        const prev = trustCache.get(key) || {
          degree: 0,
          mutualCount: null,
          checkedAt: 0,
          screenName: "",
        };
        const next = { ...prev };
        if (u.screenName) next.screenName = String(u.screenName).toLowerCase();
        if (typeof u.following === "boolean") {
          next.following = u.following;
          if (u.following) next.degree = 1;
          else if (prev.degree === 1) {
            next.degree = typeof next.mutualCount === "number" && next.mutualCount > 0 ? 2 : 0;
          }
        }
        if (typeof u.followedBy === "boolean") next.followedBy = u.followedBy;
        if (typeof u.mutualCount === "number") {
          next.mutualCount = Math.max(0, u.mutualCount);
          if (next.degree !== 1 && next.mutualCount > 0) next.degree = 2;
        }
        if (typeof u.degree === "number" && u.degree === 1) {
          next.degree = 1;
        }
        if (typeof u.checkedAt === "number") next.checkedAt = u.checkedAt;
        trustCache.set(key, next);
      }
    }

    function clearCache() {
      trustCache.clear();
    }

    function getCacheEntry(userId) {
      if (!userId) return null;
      const entry = trustCache.get(String(userId));
      if (!entry) return null;
      // TTL de 7 dias apenas para dados de 2º grau (1º grau também é revalidado passivamente)
      const ttl = NS.CACHE_CONSTANTS?.TTL_MS || 7 * 24 * 60 * 60 * 1000;
      if (entry.degree !== 1 && entry.checkedAt > 0 && Date.now() - entry.checkedAt > ttl) {
        return null;
      }
      return entry;
    }

    function evaluateAuthorTrust(author, socialContext, isMainAuthor, canActiveLookup = true) {
      if (!author) {
        return { state: "UNTRUSTED", reason: "Autor desconhecido" };
      }
      const userId = author.userId ? String(author.userId) : null;
      const handle = author.screenName ? String(author.screenName).toLowerCase() : "";

      if (handle && blockedSet.has(handle)) {
        return { state: "UNTRUSTED", reason: "Autor na lista de bloqueio manual" };
      }
      if (handle && trustedSet.has(handle)) {
        return { state: "TRUSTED", reason: "Autor confiável manualmente" };
      }
      if (viewerId && userId && userId === viewerId) {
        return { state: "TRUSTED", reason: "Próprio autor" };
      }

      const cached = getCacheEntry(userId);

      // 1º grau: seguido pelo usuário
      if (config.trustFollowing) {
        if (author.following === true || cached?.following === true || cached?.degree === 1) {
          return { state: "TRUSTED", reason: "Você segue (1º grau)" };
        }
      }

      // Opcional: seguidor
      if (config.trustFollowers) {
        if (author.followedBy === true || cached?.followedBy === true) {
          return { state: "TRUSTED", reason: "Segue você" };
        }
      }

      // Se minMutuals <= 0, não exige conexões em comum -> considera fora da bolha para 2º grau
      if (config.minMutuals <= 0) {
        return { state: "UNTRUSTED", reason: "Fora do 1º grau (2º grau desativado)" };
      }

      // Contexto social nativo do feed (zero request extra!)
      if (
        isMainAuthor &&
        config.useNativeSocialContext &&
        socialContext?.isFollowContext &&
        socialContext.mutualCount >= config.minMutuals
      ) {
        return {
          state: "TRUSTED",
          reason: `${socialContext.mutualCount} conexão(ões) em comum (contexto nativo)`,
        };
      }

      // Cache de 2º grau em memória (sincronizado do IndexedDB)
      if (cached && cached.checkedAt > 0 && typeof cached.mutualCount === "number") {
        if (cached.mutualCount >= config.minMutuals) {
          return {
            state: "TRUSTED",
            reason: `${cached.mutualCount} conexão(ões) em comum (cache)`,
          };
        }
        return {
          state: "UNTRUSTED",
          reason: `${cached.mutualCount} conexão(ões) em comum (mín: ${config.minMutuals})`,
        };
      }

      // Cache miss: consulta assíncrona se ativa, disponível e tivermos userId
      if (config.enableActiveLookup && canActiveLookup !== false && userId) {
        return {
          state: "PENDING",
          userId,
          screenName: handle,
          reason: "Verificando conexões em comum (2º grau)...",
        };
      }

      return {
        state: "UNTRUSTED",
        reason: "Fora da bolha (sem conexões confirmadas)",
      };
    }

    function evaluateTweet(tweet, options = {}) {
      const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
      const finish = (result) => {
        const endTime = typeof performance !== "undefined" ? performance.now() : Date.now();
        result.elapsedMs = Number((endTime - startTime).toFixed(4));
        return result;
      };

      if (!config.enabled && !options.ignoreDisabled) {
        return finish({
          action: "allow",
          stage: "disabled",
          reason: "Filtro desativado",
        });
      }

      if (options.isFocal) {
        return finish({
          action: "allow",
          stage: "focal",
          reason: "Tweet principal da thread (focal)",
        });
      }

      // 1. Normalização do texto principal (e QT se houver)
      const mainNorm = NS.normalizeText(tweet?.text || "");
      const quoteNorm = tweet?.quote?.text ? NS.normalizeText(tweet.quote.text) : null;

      // 2. Checagem de flaggedTerms (curto-circuito: se não casar, libera imediatamente)
      const mainFlag = NS.findFirstMatch(compiledFlagged, mainNorm);
      const quoteFlag = quoteNorm ? NS.findFirstMatch(compiledFlagged, quoteNorm) : null;

      if (!mainFlag && !quoteFlag) {
        return finish({
          action: "allow",
          stage: "flagged",
          reason: "Nenhum termo bloqueado detectado",
        });
      }

      const matchedRule = mainFlag || quoteFlag;
      const matchLocation = mainFlag && quoteFlag ? "both" : mainFlag ? "main" : "quote";

      // 3. Checagem de interestWhitelist (curto-circuito: interesse tem prioridade)
      const mainWhite = NS.findFirstMatch(compiledWhitelist, mainNorm);
      const quoteWhite = quoteNorm ? NS.findFirstMatch(compiledWhitelist, quoteNorm) : null;
      const whiteMatch = mainWhite || quoteWhite;

      if (whiteMatch) {
        return finish({
          action: "allow",
          stage: "whitelist",
          reason: `Liberado por interesse: "${whiteMatch.raw}"`,
          matchedRule,
          matchLocation,
          whitelistRule: whiteMatch,
        });
      }

      // 4. Seleção dos autores-alvo para verificação de bolha
      const effectiveMainAuthor =
        tweet?.isRetweet && !config.checkRetweetOriginalAuthor && tweet?.retweeter
          ? tweet.retweeter
          : tweet?.author;

      const targets = [];
      if (matchLocation === "main") {
        targets.push({ author: effectiveMainAuthor, role: tweet?.isRetweet ? "rt" : "main", isMain: true });
      } else if (matchLocation === "quote") {
        if (config.checkQuoteAuthor && tweet?.quote?.author) {
          targets.push({ author: tweet.quote.author, role: "quote", isMain: false });
        } else {
          targets.push({ author: effectiveMainAuthor, role: "main", isMain: true });
        }
      } else {
        // Ambos main e QT contêm termo flagged -> ambos precisam estar na bolha
        targets.push({ author: effectiveMainAuthor, role: tweet?.isRetweet ? "rt" : "main", isMain: true });
        if (config.checkQuoteAuthor && tweet?.quote?.author) {
          targets.push({ author: tweet.quote.author, role: "quote", isMain: false });
        }
      }

      // 5. Avaliação de confiança (1º grau -> socialContext -> cache 2º grau -> pending)
      let pendingTarget = null;
      const evaluations = [];

      for (const target of targets) {
        const trust = evaluateAuthorTrust(
          target.author,
          tweet?.socialContext,
          target.isMain,
          options.canActiveLookup
        );
        evaluations.push({ target, trust });

        // Se qualquer autor-alvo for UNTRUSTED, já oculta sem gastar lookup no outro!
        if (trust.state === "UNTRUSTED") {
          const targetAuthor = target.author || effectiveMainAuthor || {};
          return finish({
            action: "hide",
            stage: "trust",
            reason: trust.reason,
            matchedRule,
            matchLocation,
            targetRole: target.role,
            targetAuthor: {
              userId: targetAuthor.userId || null,
              screenName: targetAuthor.screenName || "",
              name: targetAuthor.name || "",
            },
            tweetId: tweet?.tweetId || null,
            isRetweet: Boolean(tweet?.isRetweet),
          });
        }

        if (trust.state === "PENDING" && !pendingTarget) {
          pendingTarget = { target, trust };
        }
      }

      if (pendingTarget) {
        const targetAuthor = pendingTarget.target.author || {};
        return finish({
          action: "pending",
          stage: "pending_lookup",
          reason: pendingTarget.trust.reason,
          matchedRule,
          matchLocation,
          targetRole: pendingTarget.target.role,
          lookupUserId: pendingTarget.trust.userId,
          targetAuthor: {
            userId: targetAuthor.userId || null,
            screenName: targetAuthor.screenName || "",
            name: targetAuthor.name || "",
          },
          tweetId: tweet?.tweetId || null,
          isRetweet: Boolean(tweet?.isRetweet),
        });
      }

      // Todos os autores-alvo são TRUSTED
      return finish({
        action: "allow",
        stage: "trust",
        reason: evaluations.map((e) => e.trust.reason).join(" + "),
        matchedRule,
        matchLocation,
      });
    }

    function explainText(rawText, options = {}) {
      const fakeTweet = {
        tweetId: "preview",
        text: String(rawText || ""),
        isRetweet: false,
        author: {
          userId: options.userId || "preview_stranger",
          screenName: (options.screenName || "desconhecido").replace(/^@/, "").toLowerCase(),
          following: Boolean(options.isFollowing),
        },
        quote: options.quoteText
          ? {
              tweetId: "preview_qt",
              text: String(options.quoteText),
              author: {
                userId: "preview_qt_author",
                screenName: "autor_qt",
                following: Boolean(options.isQuoteFollowing),
              },
            }
          : null,
        socialContext:
          Number(options.mutualCount) > 0
            ? { isFollowContext: true, mutualCount: Number(options.mutualCount) }
            : { isFollowContext: false, mutualCount: 0 },
      };

      const norm = NS.normalizeText(fakeTweet.text);
      const decision = evaluateTweet(fakeTweet, { ignoreDisabled: true });
      return {
        normalized: norm,
        decision,
      };
    }

    return {
      updateConfig,
      getConfig: () => config,
      setViewerId,
      loadTrustSnapshot,
      applyTrustUpdates,
      clearCache,
      getCacheSize: () => trustCache.size,
      evaluateTweet,
      explainText,
    };
  }

  NS.createPipeline = createPipeline;
})();
