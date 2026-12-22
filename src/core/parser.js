(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  const TRACKED_TIMELINE_ENDPOINTS = new Set([
    "HomeTimeline",
    "HomeLatestTimeline",
    "TweetDetail",
    "SearchTimeline",
    "ListLatestTweetsTimeline",
    "UserTweets",
    "UserTweetsAndReplies",
    "UserMedia",
    "UserHighlightsTweets",
  ]);

  const SURFACE_KEY_BY_ENDPOINT = {
    UserTweetsAndReplies: "UserTweets",
    UserMedia: "UserTweets",
    UserHighlightsTweets: "UserTweets",
  };

  function getSurfaceKey(operationName) {
    return SURFACE_KEY_BY_ENDPOINT[operationName] || operationName;
  }

  const TRACKED_GRAPH_ENDPOINTS = new Set([
    "Following",
    "Followers",
    "FollowersYouKnow",
    "UserByScreenName",
    "UserByRestId",
  ]);

  const GRAPHQL_ENDPOINT_RE = /(?:\/i\/api)?\/graphql\/([^/?]+)\/([^/?#]+)/i;

  function detectEndpoint(url) {
    if (typeof url !== "string" || !url) return null;
    const match = url.match(GRAPHQL_ENDPOINT_RE);
    if (!match) return null;
    return {
      queryId: match[1],
      operationName: match[2],
    };
  }

  function isTrackedTimelineEndpoint(operationName) {
    return TRACKED_TIMELINE_ENDPOINTS.has(operationName);
  }

  function isTrackedGraphEndpoint(operationName) {
    return TRACKED_GRAPH_ENDPOINTS.has(operationName);
  }

  function extractFocalTweetId(url) {
    if (typeof url !== "string" || !url) return null;
    try {
      const u = new URL(url, "https://x.com");
      const vars = u.searchParams.get("variables");
      if (vars) {
        const parsed = JSON.parse(vars);
        if (parsed && parsed.focalTweetId) {
          return String(parsed.focalTweetId);
        }
      }
    } catch (_) {
      // ignore parse errors
    }
    return null;
  }

  function unwrapTweetResult(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (raw.__typename === "TweetTombstone" || raw.__typename === "TweetUnavailable") {
      return null;
    }
    if (raw.__typename === "TweetWithVisibilityResults" && raw.tweet) {
      return unwrapTweetResult(raw.tweet);
    }
    if (raw.result) {
      return unwrapTweetResult(raw.result);
    }
    return raw;
  }

  function extractUser(userResult) {
    if (!userResult || typeof userResult !== "object") return null;
    const u = userResult.result || userResult;
    if (!u || typeof u !== "object") return null;
    if (u.__typename === "UserUnavailable") return null;

    const core = u.core || {};
    const legacy = u.legacy || {};
    const rel = u.relationship_perspectives || {};

    const userId = u.rest_id || core.rest_id || legacy.id_str || null;
    const screenNameRaw = core.screen_name || legacy.screen_name || "";
    const screenName = screenNameRaw ? String(screenNameRaw).toLowerCase() : "";
    const name = core.name || legacy.name || screenName || "";

    const following =
      typeof rel.following === "boolean"
        ? rel.following
        : typeof legacy.following === "boolean"
          ? legacy.following
          : undefined;

    const followedBy =
      typeof rel.followed_by === "boolean"
        ? rel.followed_by
        : typeof legacy.followed_by === "boolean"
          ? legacy.followed_by
          : undefined;

    if (!userId && !screenName) return null;

    return {
      userId: userId ? String(userId) : null,
      screenName,
      name,
      following,
      followedBy,
    };
  }

  function extractCardText(tweetObj) {
    const bindingValues = tweetObj?.card?.legacy?.binding_values;
    if (!Array.isArray(bindingValues)) return "";
    const chunks = [];
    for (const item of bindingValues) {
      if (!item || !item.key || !item.value) continue;
      if (item.key === "title" || item.key === "description" || item.key === "domain") {
        const strVal = item.value.string_value;
        if (typeof strVal === "string" && strVal.trim()) {
          chunks.push(strVal.trim());
        }
      }
    }
    return chunks.join(" ");
  }

  function extractAltText(tweetObj) {
    const media = tweetObj?.legacy?.extended_entities?.media;
    if (!Array.isArray(media)) return "";
    const alts = [];
    for (const m of media) {
      if (m && typeof m.ext_alt_text === "string" && m.ext_alt_text.trim()) {
        alts.push(m.ext_alt_text.trim());
      }
    }
    return alts.join(" ");
  }

  function extractTweetText(tweetObj) {
    if (!tweetObj || typeof tweetObj !== "object") return "";
    const noteText = tweetObj?.note_tweet?.note_tweet_results?.result?.text;
    const legacyText = tweetObj?.legacy?.full_text || tweetObj?.legacy?.text || "";
    const baseText = typeof noteText === "string" && noteText.length > legacyText.length
      ? noteText
      : legacyText;

    const cardText = extractCardText(tweetObj);
    const altText = extractAltText(tweetObj);
    const combined = [baseText, cardText, altText].filter(Boolean).join(" ");
    return typeof NS.stripTcoUrls === "function" ? NS.stripTcoUrls(combined) : combined;
  }

  function parseSocialContext(sc) {
    if (!sc || typeof sc !== "object") {
      return { isFollowContext: false, mutualCount: 0, text: "" };
    }
    const text = typeof sc.text === "string" ? sc.text.trim() : "";
    const ctxType = String(sc.contextType || "");
    const isFollowContext =
      ctxType === "Follow" ||
      ctxType === "Facepile" ||
      /^(seguido por|followed by)\b/i.test(text);

    if (!isFollowContext) {
      return { isFollowContext: false, mutualCount: 0, text };
    }

    let mutualCount = 0;
    const facepile = sc.landingUrl?.url || "";
    void facepile;

    // Formato PT-BR: "Seguido por Alice e outros 4 que você segue" / "Seguido por Alice e Bob"
    const ptOthers = text.match(/outros?\s+(\d+)/i);
    // Formato EN: "Followed by Alice, Bob, and 5 others"
    const enOthers = text.match(/and\s+(\d+)\s+others?/i);
    const otherNum = ptOthers ? Number(ptOthers[1]) : enOthers ? Number(enOthers[1]) : 0;

    // Conta nomes listados explicitamente antes de "e outros"/"and N others"
    const stripped = text
      .replace(/^(seguido por|followed by)\s+/i, "")
      .replace(/\s*(?:,| e | and )\s*(?:outros?|more)\s+\d+.*$/i, "")
      .replace(/\s*(?:,| e | and )\s*\d+\s+others?.*$/i, "")
      .replace(/\s*que\s+voc[eê]\s+segue.*$/i, "")
      .trim();

    if (stripped) {
      const names = stripped
        .split(/\s*(?:,| e | and )\s*/i)
        .map((s) => s.trim())
        .filter(Boolean);
      mutualCount += names.length;
    }

    if (otherNum > 0) {
      mutualCount += otherNum;
    }

    // Garante pelo menos 1 quando há contexto de Follow válido
    if (mutualCount === 0 && isFollowContext) {
      mutualCount = 1;
    }

    return { isFollowContext: true, mutualCount, text };
  }

  function extractQuotedTweet(tweetObj) {
    const qRaw = tweetObj?.quoted_status_result?.result;
    const qTweet = unwrapTweetResult(qRaw);
    if (!qTweet) return null;

    const id = qTweet.rest_id || qTweet?.legacy?.id_str || null;
    const author = extractUser(qTweet?.core?.user_results);
    const text = extractTweetText(qTweet);

    return {
      tweetId: id ? String(id) : null,
      author,
      text,
    };
  }

  function extractNormalizedTweet(itemContent) {
    if (!itemContent || typeof itemContent !== "object") return null;
    const rawTweet = unwrapTweetResult(itemContent?.tweet_results?.result);
    if (!rawTweet) return null;

    const outerId = rawTweet.rest_id || rawTweet?.legacy?.id_str || null;
    const outerAuthor = extractUser(rawTweet?.core?.user_results);
    const socialContext = parseSocialContext(itemContent.socialContext);

    // Retweet check
    const rtRaw = rawTweet?.legacy?.retweeted_status_result?.result;
    const rtTweet = unwrapTweetResult(rtRaw);

    if (rtTweet) {
      const origAuthor = extractUser(rtTweet?.core?.user_results);
      const origText = extractTweetText(rtTweet);
      const origId = rtTweet.rest_id || rtTweet?.legacy?.id_str || outerId;
      const quote = extractQuotedTweet(rtTweet);
      return {
        tweetId: outerId ? String(outerId) : origId ? String(origId) : null,
        originalTweetId: origId ? String(origId) : null,
        isRetweet: true,
        retweeter: outerAuthor,
        author: origAuthor || outerAuthor,
        text: origText,
        quote,
        socialContext,
      };
    }

    const quote = extractQuotedTweet(rawTweet);
    return {
      tweetId: outerId ? String(outerId) : null,
      originalTweetId: null,
      isRetweet: false,
      retweeter: null,
      author: outerAuthor,
      text: extractTweetText(rawTweet),
      quote,
      socialContext,
    };
  }

  function getTimelineInstructions(json) {
    const candidates = [
      json?.data?.home?.home_timeline_urt?.instructions,
      json?.data?.threaded_conversation_with_injections_v2?.instructions,
      json?.data?.search_by_raw_query?.search_timeline?.timeline?.instructions,
      json?.data?.list?.tweets_timeline?.timeline?.instructions,
      json?.data?.user?.result?.timeline_v2?.timeline?.instructions,
      json?.data?.user?.result?.timeline?.timeline?.instructions,
    ];
    for (const inst of candidates) {
      if (Array.isArray(inst)) return inst;
    }
    return null;
  }

  function isCursorEntry(entry) {
    if (!entry || typeof entry !== "object") return false;
    const id = String(entry.entryId || "");
    if (id.startsWith("cursor-") || id.includes("cursor-top") || id.includes("cursor-bottom")) {
      return true;
    }
    const typeName = entry?.content?.__typename || entry?.content?.entryType || "";
    return typeName === "TimelineTimelineCursor";
  }

  function isFocalTweetEntry(entry, focalTweetId) {
    if (!focalTweetId || !entry) return false;
    const id = String(entry.entryId || "");
    if (id === `tweet-${focalTweetId}`) return true;
    const restId = entry?.content?.itemContent?.tweet_results?.result?.rest_id;
    return restId && String(restId) === String(focalTweetId);
  }

  function parseMutualCountFromFollowersYouKnow(json) {
    const instructions =
      json?.data?.user?.result?.timeline?.timeline?.instructions ||
      json?.data?.user?.result?.timeline_v2?.timeline?.instructions ||
      [];
    if (!Array.isArray(instructions)) return 0;

    let count = 0;
    for (const inst of instructions) {
      const entries = inst?.entries;
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (isCursorEntry(entry)) continue;
        const userResult = entry?.content?.itemContent?.user_results?.result;
        if (userResult && userResult.__typename !== "UserUnavailable") {
          count += 1;
        }
      }
    }
    return count;
  }

  function extractTargetUserIdFromUrl(url) {
    if (typeof url !== "string") return null;
    try {
      const u = new URL(url, "https://x.com");
      const vars = u.searchParams.get("variables");
      if (vars) {
        const parsed = JSON.parse(vars);
        if (parsed?.userId) return String(parsed.userId);
      }
    } catch (_) {
      // ignore
    }
    return null;
  }

  function harvestGraphUpdates(json, operationName, requestUrl) {
    const updates = [];
    const seen = new Set();
    const now = Date.now();

    const pushUpdate = (userId, patch) => {
      if (!userId) return;
      const key = `${userId}:${patch.degree ?? ""}:${patch.mutualCount ?? ""}:${patch.following ?? ""}`;
      if (seen.has(key)) return;
      seen.add(key);
      updates.push({
        userId: String(userId),
        checkedAt: now,
        ...patch,
      });
    };

    const harvestUser = (user) => {
      if (!user || !user.userId) return;
      if (user.following === true) {
        pushUpdate(user.userId, {
          screenName: user.screenName,
          degree: 1,
          following: true,
          followedBy: user.followedBy,
        });
      } else if (user.following === false) {
        pushUpdate(user.userId, {
          screenName: user.screenName,
          degree: 0,
          following: false,
          followedBy: user.followedBy,
        });
      } else if (typeof user.followedBy === "boolean") {
        pushUpdate(user.userId, {
          screenName: user.screenName,
          followedBy: user.followedBy,
        });
      }
    };

    // Caso especial: resposta de FollowersYouKnow informa mutualCount direto pro userId alvo
    if (operationName === "FollowersYouKnow") {
      const targetUserId = extractTargetUserIdFromUrl(requestUrl);
      if (targetUserId) {
        const mutualCount = parseMutualCountFromFollowersYouKnow(json);
        pushUpdate(targetUserId, {
          degree: mutualCount > 0 ? 2 : 0,
          mutualCount,
          checkedAt: now,
        });
      }
    }

    // Colheita de UserByScreenName / UserByRestId
    const singleUser = extractUser(json?.data?.user?.result);
    if (singleUser) harvestUser(singleUser);

    // Colheita em timelines (tweets, fixados, módulos, RTs, QTs e socialContext)
    const harvestItemContent = (ic) => {
      if (!ic || typeof ic !== "object") return;
      if (ic.user_results) {
        harvestUser(extractUser(ic.user_results));
        return;
      }
      const parsedTweet = extractNormalizedTweet(ic);
      if (!parsedTweet) return;
      if (parsedTweet.author) harvestUser(parsedTweet.author);
      if (parsedTweet.retweeter) harvestUser(parsedTweet.retweeter);
      if (parsedTweet.quote?.author) harvestUser(parsedTweet.quote.author);

      if (
        parsedTweet.author?.userId &&
        parsedTweet.socialContext?.isFollowContext &&
        parsedTweet.socialContext.mutualCount > 0
      ) {
        pushUpdate(parsedTweet.author.userId, {
          screenName: parsedTweet.author.screenName,
          degree: 2,
          mutualCount: parsedTweet.socialContext.mutualCount,
          checkedAt: now,
        });
      }
    };

    const harvestEntry = (entry) => {
      if (!entry || isCursorEntry(entry)) return;
      if (entry?.content?.itemContent) {
        harvestItemContent(entry.content.itemContent);
      } else if (Array.isArray(entry?.content?.items)) {
        for (const sub of entry.content.items) {
          if (sub?.item?.itemContent) harvestItemContent(sub.item.itemContent);
        }
      }
    };

    const instructions = getTimelineInstructions(json);
    if (instructions) {
      for (const inst of instructions) {
        if (inst?.entry && typeof inst.entry === "object") {
          harvestEntry(inst.entry);
        }
        if (Array.isArray(inst?.moduleItems)) {
          for (const sub of inst.moduleItems) {
            if (sub?.item?.itemContent) harvestItemContent(sub.item.itemContent);
          }
        }
        const entries = inst?.entries;
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          harvestEntry(entry);
        }
      }
    }

    return updates;
  }

  NS.detectEndpoint = detectEndpoint;
  NS.getSurfaceKey = getSurfaceKey;
  NS.isTrackedTimelineEndpoint = isTrackedTimelineEndpoint;
  NS.isTrackedGraphEndpoint = isTrackedGraphEndpoint;
  NS.extractFocalTweetId = extractFocalTweetId;
  NS.unwrapTweetResult = unwrapTweetResult;
  NS.extractUser = extractUser;
  NS.extractTweetText = extractTweetText;
  NS.parseSocialContext = parseSocialContext;
  NS.extractNormalizedTweet = extractNormalizedTweet;
  NS.getTimelineInstructions = getTimelineInstructions;
  NS.isCursorEntry = isCursorEntry;
  NS.isFocalTweetEntry = isFocalTweetEntry;
  NS.parseMutualCountFromFollowersYouKnow = parseMutualCountFromFollowersYouKnow;
  NS.harvestGraphUpdates = harvestGraphUpdates;
})();
