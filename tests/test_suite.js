(async () => {
  "use strict";

  const results = [];
  const NS = window.__TEST_NS_SNAPSHOT__;

  function test(name, fn) {
    try {
      const r = fn();
      if (r && typeof r.then === "function") {
        return r
          .then(() => results.push({ name, ok: true }))
          .catch((err) => results.push({ name, ok: false, error: err?.message || String(err) }));
      }
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, error: err?.message || String(err) });
    }
    return Promise.resolve();
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || "Assertion failed");
  }

  function assertEqual(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error(`${msg || "assertEqual"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  function wait(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // Envia configuração ao interceptor via postMessage exatamente como o bridge.js faria
  function sendBridgeMsg(type, payload) {
    window.postMessage(
      {
        channel: NS.PROTOCOL.CHANNEL,
        source: "bridge",
        type,
        payload,
      },
      window.location.origin
    );
  }

  // =========================================================================
  // 1. Stealth: globalThis.__XBF_NS__ removido pelo interceptor
  // =========================================================================
  await test("Stealth: globalThis.__XBF_NS__ foi limpo após bootstrap", () => {
    assert(globalThis.__XBF_NS__ === undefined, "globalThis.__XBF_NS__ não deve vazar no MAIN world");
  });

  // =========================================================================
  // 2. Normalizer
  // =========================================================================
  await test("Normalizer: acentos, NFKC, zero-width e homógrafos", () => {
    const out = NS.normalizeText("𝐕𝐨𝐜𝐞\u200B na\u0303o vаi 𝐚𝐜𝐫𝐞𝐝𝐢𝐭𝐚𝐫!");
    assert(out.plain.includes("voce"), `plain unexpected: ${out.plain}`);
    assert(out.plain.includes("nao vai acreditar"), `plain unexpected: ${out.plain}`);
  });

  await test("Normalizer: leetspeak inteligente preserva 2026 e css3/mp3/v3", () => {
    const n1 = NS.normalizeText("Lançamento em 2026 usando css3, mp3, es6 e v3");
    assert(n1.deleet.includes("2026"), `2026 corrompido: ${n1.deleet}`);
    assert(n1.deleet.includes("css3"), `css3 corrompido: ${n1.deleet}`);
    assert(n1.deleet.includes("mp3"), `mp3 corrompido: ${n1.deleet}`);
    assert(n1.deleet.includes("v3"), `v3 corrompido: ${n1.deleet}`);

    const n2 = NS.normalizeText("h0m3m e mulh3r f3m1n1sm0 r4g3b41t @lph4");
    assert(n2.deleet.includes("homem"), `homem falha: ${n2.deleet}`);
    assert(n2.deleet.includes("mulher"), `mulher falha: ${n2.deleet}`);
    assert(n2.deleet.includes("feminismo"), `feminismo falha: ${n2.deleet}`);
    assert(n2.deleet.includes("ragebait"), `ragebait falha: ${n2.deleet}`);
    assert(n2.deleet.includes("alpha"), `alpha falha: ${n2.deleet}`);
  });

  await test("Normalizer: stretch collapse reduz letras repetidas sem destruir rr/ss/ll", () => {
    const n = NS.normalizeText("muuuulheeeer redpill carro pessoa");
    assert(n.compact.includes("mulher"), `compact mulher: ${n.compact}`);
    assert(n.compact.includes("redpill"), `compact redpill: ${n.compact}`);
    assert(n.compact.includes("carro"), `compact carro: ${n.compact}`);
    assert(n.compact.includes("pessoa"), `compact pessoa: ${n.compact}`);
  });

  // =========================================================================
  // 3. Matcher
  // =========================================================================
  await test("Matcher: word boundary evita problema de Scunthorpe (bet != beterraba)", () => {
    const compiled = NS.compileRuleSet(["bet", "casa de aposta*", "(homem|cara) + (pagar a conta|traiu)"]);
    assert(!NS.findFirstMatch(compiled, NS.normalizeText("suco de beterraba")), "beterraba não deve casar bet");
    assert(NS.findFirstMatch(compiled, NS.normalizeText("nova bet confiavel")), "bet deve casar");
    assert(NS.findFirstMatch(compiled, NS.normalizeText("casa de apostas liberada")), "wildcard casa de aposta* deve casar");
    assert(NS.findFirstMatch(compiled, NS.normalizeText("todo cara tem que pagar a conta")), "co-ocorrência deve casar");
    assert(!NS.findFirstMatch(compiled, NS.normalizeText("o cara foi trabalhar")), "co-ocorrência parcial não deve casar");
  });

  await test("Matcher: validação regex e guarda anti-ReDoS", () => {
    assert(NS.validateRule("/(tigrinho|fortune)/i").valid === true, "regex simples deve ser válida");
    assert(NS.validateRule("/(a+)+$/").valid === false, "regex ReDoS aninhada deve ser rejeitada");
    assert(NS.validateRule("/" + "a".repeat(260) + "/").valid === false, "regex >250 chars deve ser rejeitada");
    assert(NS.validateRule("/[abc/").valid === false, "regex sintaxe inválida deve ser rejeitada");
  });

  // =========================================================================
  // 4. Parser GraphQL URT 2025/2026
  // =========================================================================
  await test("Parser: socialContext PT-BR e EN", () => {
    const pt = NS.parseSocialContext({
      contextType: "Follow",
      text: "Seguido por Alice e outros 3 que você segue",
    });
    assertEqual(pt.isFollowContext, true, "PT follow context");
    assertEqual(pt.mutualCount, 4, "PT mutualCount (Alice + 3)");

    const en = NS.parseSocialContext({
      contextType: "Facepile",
      text: "Followed by Bob, Carol, and 5 others",
    });
    assertEqual(en.isFollowContext, true, "EN follow context");
    assertEqual(en.mutualCount, 7, "EN mutualCount (Bob + Carol + 5)");
  });

  await test("Parser: extrai relationship_perspectives, legacy, note_tweet, visibility wrapper e QT", () => {
    const tl = window.__XBF_FIXTURES__.buildSampleTimeline();
    const insts = NS.getTimelineInstructions(tl);
    const entries = insts[0].entries;

    const t2 = NS.extractNormalizedTweet(entries[1].content.itemContent);
    assert(t2.text.includes("nao vai acreditar"), "TweetWithVisibilityResults unwrap falhou");
    assert(!t2.text.includes("t.co/xyz123"), "t.co URL não removida");

    const t4 = NS.extractNormalizedTweet(entries[3].content.itemContent);
    assertEqual(t4.author.following, true, "amigo deveria ter following=true");
    assert(t4.quote && t4.quote.author.following === false, "autor do QT deveria ter following=false");

    const t6 = NS.extractNormalizedTweet(entries[5].content.itemContent);
    assert(t6.text.includes("tigrinho"), "note_tweet longo deve ser extraído");

    const t8 = NS.extractNormalizedTweet(entries[7].content.itemContent);
    assertEqual(t8.author.following, true, "schema legacy following=true deve funcionar");
  });

  // =========================================================================
  // 5. Pipeline em curto-circuito + benchmark (<1ms/tweet)
  // =========================================================================
  await test("Pipeline: decisões corretas para todos os cenários da fixture", () => {
    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = false; // modo síncrono determinístico no Checkpoint 1
    cfg.interestWhitelist = ["linux", "programacao"];
    const pipeline = NS.createPipeline(cfg);

    const tl = window.__XBF_FIXTURES__.buildSampleTimeline();
    const entries = NS.getTimelineInstructions(tl)[0].entries;
    const decisions = entries
      .filter((e) => !NS.isCursorEntry(e))
      .map((e) => ({
        id: e.entryId,
        d: pipeline.evaluateTweet(NS.extractNormalizedTweet(e.content.itemContent)),
      }));

    const byId = Object.fromEntries(decisions.map((x) => [x.id, x.d]));
    assertEqual(byId["tweet-1"].action, "allow", "tweet normal deve passar");
    assertEqual(byId["tweet-2"].action, "hide", "clickbait de estranho deve ocultar");
    assertEqual(byId["tweet-3"].action, "allow", "amigo 1º grau deve passar");
    assertEqual(byId["tweet-4"].action, "hide", "amigo dando dunk em QT ragebait de estranho deve ocultar");
    assertEqual(byId["tweet-5"].action, "allow", "socialContext com mutuals >= 1 deve passar");
    assertEqual(byId["tweet-6"].action, "hide", "golpe tigrinho em note_tweet deve ocultar");
    assertEqual(byId["tweet-7"].action, "allow", "beterraba não deve dar falso positivo");
    assertEqual(byId["tweet-8"].action, "allow", "amigo em schema legacy deve passar");
  });

  await test("Pipeline: benchmark 1.000 tweets com média < 1ms/tweet", () => {
    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = false;
    cfg.interestWhitelist = ["programacao", "linux", "games", "ciencia"];
    const pipeline = NS.createPipeline(cfg);

    const sampleTweets = [
      {
        tweetId: "b1",
        text: "Hoje resolvi um bug chato no CSS3 com flexbox e grid, muito bom!",
        author: { userId: "1", screenName: "dev", following: false },
      },
      {
        tweetId: "b2",
        text: "Voce nao vai acreditar nisso! Homem de alto valor falou sobre redpill e tigrinho!",
        author: { userId: "2", screenName: "spam", following: false },
      },
      {
        tweetId: "b3",
        text: "Acabei de tomar café assistindo gameplay indie, que paz no domingo",
        author: { userId: "3", screenName: "gamer", following: false },
      },
    ];

    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      pipeline.evaluateTweet(sampleTweets[i % sampleTweets.length]);
    }
    const elapsed = performance.now() - t0;
    const avg = elapsed / 1000;
    console.log(`Benchmark 1000 tweets: ${elapsed.toFixed(2)}ms total (${avg.toFixed(4)}ms/tweet)`);
    assert(avg < 1.0, `Média excedeu 1ms/tweet: ${avg.toFixed(4)}ms`);
  });

  // =========================================================================
  // 6. Interceptação real de window.fetch e XMLHttpRequest
  // =========================================================================
  await test("Interceptor: patch de window.fetch remove entries bloqueados e preserva cursor", async () => {
    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = false;
    cfg.debugMode = false;
    sendBridgeMsg(NS.PROTOCOL.TO_MAIN.INIT, { config: cfg, snapshot: [] });
    await wait(30);

    const resp = await fetch("/i/api/graphql/fakeQid123/HomeTimeline");
    const json = await resp.json();
    const entries = json.data.home.home_timeline_urt.instructions[0].entries;
    const ids = entries.map((e) => e.entryId);

    assert(!ids.includes("tweet-2"), "tweet-2 deveria ter sido removido via fetch");
    assert(!ids.includes("tweet-4"), "tweet-4 (QT dunk) deveria ter sido removido via fetch");
    assert(!ids.includes("tweet-6"), "tweet-6 (note_tweet) deveria ter sido removido via fetch");
    assert(ids.includes("tweet-1"), "tweet-1 deveria permanecer");
    assert(ids.includes("tweet-3"), "tweet-3 (amigo) deveria permanecer");
    assert(ids.includes("tweet-5"), "tweet-5 (socialContext) deveria permanecer");
    assert(ids.includes("cursor-bottom-12345"), "cursor-bottom deve SEMPRE ser preservado");
  });

  await test("Interceptor: patch de XMLHttpRequest (responseText e response json)", async () => {
    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = false;
    cfg.debugMode = false;
    sendBridgeMsg(NS.PROTOCOL.TO_MAIN.CONFIG_UPDATE, { config: cfg });
    await wait(20);

    const textIds = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", "/i/api/graphql/fakeQid123/HomeTimeline");
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText);
          resolve(data.data.home.home_timeline_urt.instructions[0].entries.map((e) => e.entryId));
        } catch (err) {
          reject(err);
        }
      };
      xhr.onerror = () => reject(new Error("XHR error"));
      xhr.send();
    });

    assert(!textIds.includes("tweet-2"), "XHR responseText deveria remover tweet-2");
    assert(textIds.includes("cursor-bottom-12345"), "XHR responseText deveria preservar cursor");

    const jsonIds = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", "/i/api/graphql/fakeQid123/HomeTimeline");
      xhr.responseType = "json";
      xhr.onload = () => {
        try {
          resolve(xhr.response.data.home.home_timeline_urt.instructions[0].entries.map((e) => e.entryId));
        } catch (err) {
          reject(err);
        }
      };
      xhr.onerror = () => reject(new Error("XHR json error"));
      xhr.send();
    });

    assert(!jsonIds.includes("tweet-4"), "XHR responseType=json deveria remover tweet-4");
    assert(jsonIds.includes("tweet-3"), "XHR responseType=json deveria manter tweet-3");
    assert(jsonIds.includes("cursor-bottom-12345"), "XHR responseType=json deveria preservar cursor");
  });

  // =========================================================================
  // 7. DOM Controller: Modo Debug (preserva cellInnerDiv, [Ver], [Confiar])
  // =========================================================================
  await test("DOM Controller: preserva cellInnerDiv, renderiza barra discreta e [Ver]/[Confiar] funcionam", async () => {
    const feed = document.getElementById("mock-feed");
    feed.textContent = "";

    const makeCell = (id, handle, text) => {
      const cell = document.createElement("div");
      cell.setAttribute("data-testid", "cellInnerDiv");
      // Simula aninhamento real do X (cellInnerDiv > div > div > article)
      const wrap1 = document.createElement("div");
      const wrap2 = document.createElement("div");
      const article = document.createElement("article");
      article.setAttribute("data-testid", "tweet");
      article.style.padding = "14px";
      article.style.borderBottom = "1px solid #2f3336";
      const link = document.createElement("a");
      link.setAttribute("href", `/${handle}/status/${id}`);
      link.textContent = `@${handle}`;
      const p = document.createElement("p");
      p.textContent = text;
      article.appendChild(link);
      article.appendChild(p);
      wrap2.appendChild(article);
      wrap1.appendChild(wrap2);
      cell.appendChild(wrap1);
      return cell;
    };

    const cell1 = makeCell("5001", "rage_user", "Voce nao vai acreditar nisso!");
    const cell2 = makeCell("5002", "rage_user", "Outro clickbait do mesmo autor");
    feed.appendChild(cell1);
    feed.appendChild(cell2);

    let trustedHandle = null;
    const origNS = window.__TEST_LIVE_NS__;
    origNS.bridge = {
      trustAuthor: async (h) => {
        trustedHandle = h;
        const nextCfg = NS.createDefaultConfig();
        nextCfg.debugMode = true;
        nextCfg.trustedAuthors = [h];
        NS.domController.onConfigUpdate(nextCfg);
        return { ok: true, config: nextCfg };
      },
    };

    const cfg = NS.createDefaultConfig();
    cfg.debugMode = true;
    NS.domController.onConfigUpdate(cfg);

    NS.domController.handleDecision({
      tweetId: "5001",
      action: "hide",
      matchedRule: { raw: "voce nao vai acreditar", source: "clickbait" },
      matchLocation: "main",
      targetAuthor: { userId: "777", screenName: "rage_user" },
      reason: "Fora da bolha",
    });
    NS.domController.handleDecision({
      tweetId: "5002",
      action: "hide",
      matchedRule: { raw: "voce nao vai acreditar", source: "clickbait" },
      matchLocation: "main",
      targetAuthor: { userId: "777", screenName: "rage_user" },
      reason: "Fora da bolha",
    });

    assert(document.body.contains(cell1), "cellInnerDiv nunca deve ser removido do DOM");
    const bar1 = cell1.querySelector(".xbf-debug-bar");
    const art1 = cell1.querySelector('article[data-testid="tweet"]');
    assert(bar1 !== null, "Barra discreta deve aparecer no Modo Debug");
    assertEqual(art1.getAttribute("data-xbf-hidden"), "true", "article deve ficar oculto inicialmente");

    // Clica em [Ver]
    const revealBtn = bar1.querySelector(".xbf-btn-reveal");
    revealBtn.click();
    assert(art1.getAttribute("data-xbf-hidden") === null, "Clicar em [Ver] deve revelar o article");
    assertEqual(revealBtn.textContent, "Ocultar", "Texto do botão deve virar Ocultar");

    // Clica em [Confiar @rage_user]
    const trustBtn = bar1.querySelector(".xbf-btn-trust");
    trustBtn.click();
    await wait(30);
    assertEqual(trustedHandle, "rage_user", "Bridge deve receber trustAuthor");
    assertEqual(document.querySelectorAll(".xbf-debug-bar").length, 0, "Todas as barras do autor devem sumir");
    assert(
      cell2.querySelector('article[data-testid="tweet"]').getAttribute("data-xbf-hidden") === null,
      "Segundo tweet do autor confiado deve ser revelado"
    );
  });

  // =========================================================================
  // 8. Popup UI / Tema X
  // =========================================================================
  await test("DOM Controller: detecção de tema X (lights-out / dim / light)", () => {
    const orig = document.body.style.backgroundColor;
    document.body.style.backgroundColor = "rgb(0, 0, 0)";
    assertEqual(NS.domController.detectXTheme(), "lights-out", "Tema Lights Out");
    document.body.style.backgroundColor = "rgb(21, 32, 43)";
    assertEqual(NS.domController.detectXTheme(), "dim", "Tema Dim");
    document.body.style.backgroundColor = "rgb(255, 255, 255)";
    assertEqual(NS.domController.detectXTheme(), "light", "Tema Light");
    document.body.style.backgroundColor = orig;
  });

  // =========================================================================
  // 9. GraphCache (IndexedDB real no Firefox)
  // =========================================================================
  await test("GraphCache IndexedDB: putBatch, get, TTL 7d, snapshot e clear", async () => {
    const cache = NS.createGraphCache({
      dbName: "xbf_test_db_" + Date.now(),
      ttlMs: 1000 * 60 * 60, // 1h para teste
    });
    await cache.init();
    await cache.putBatch([
      { userId: "1", screenName: "amigo1", degree: 1, following: true, checkedAt: Date.now() },
      { userId: "2", screenName: "mutual2", degree: 2, mutualCount: 3, checkedAt: Date.now() },
      { userId: "3", screenName: "expired3", degree: 2, mutualCount: 5, checkedAt: Date.now() - 1000 * 60 * 60 * 2 },
    ]);

    const r1 = await cache.get("1");
    assert(r1 && r1.degree === 1 && r1.following === true, "1º grau deve ser persistido");

    const r2 = await cache.get("2");
    assert(r2 && r2.mutualCount === 3, "2º grau válido deve retornar");

    const r3 = await cache.get("3");
    assert(r3 === null, "Entrada 2º grau expirada deve retornar null");

    const stats = await cache.getStats();
    assertEqual(stats.total, 2, "Stats deve contar apenas entradas válidas");
    assertEqual(stats.degree1, 1, "Stats degree1");
    assertEqual(stats.degree2, 1, "Stats degree2");

    const snap = await cache.exportCompactSnapshot();
    assertEqual(snap.length, 2, "Snapshot compacto deve omitir expirados");

    await cache.clear();
    const afterClear = await cache.getStats();
    assertEqual(afterClear.total, 0, "Cache limpo deve ter 0 entradas");
  });

  // =========================================================================
  // 10. LookupQueue: dedupe, rate-limit, parse e Circuit Breaker
  // =========================================================================
  await test("LookupQueue: captura queryId, dedupe, resolve mutuals e dispara circuit breaker em 429", async () => {
    let calls = 0;
    const resolved = [];
    const mockFetch = async (url) => {
      calls += 1;
      if (url.includes("999")) {
        return { status: 429, ok: false, json: async () => ({}) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          data: {
            user: {
              result: {
                timeline: {
                  timeline: {
                    instructions: [
                      {
                        entries: [
                          { entryId: "user-1", content: { itemContent: { user_results: { result: { __typename: "User" } } } } },
                          { entryId: "user-2", content: { itemContent: { user_results: { result: { __typename: "User" } } } } },
                          { entryId: "cursor-bottom-1", content: { __typename: "TimelineTimelineCursor" } },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          },
        }),
      };
    };

    const q = NS.createLookupQueue({
      minIntervalMs: 10,
      jitterMs: 0,
      fetchImpl: mockFetch,
      onResolved: (uid, res) => resolved.push({ uid, res }),
    });

    // Antes de capturar queryId, fica em standby
    assertEqual(q.getStatus().state, "standby", "Deve iniciar em standby sem queryId");

    // Captura passiva de um request real do X
    q.captureRequestMeta(
      "/i/api/graphql/dynQidABC/FollowersYouKnow?variables=%7B%22userId%22%3A%221%22%7D",
      { authorization: "Bearer test", "x-csrf-token": "ct0test" }
    );
    assertEqual(q.getStatus().state, "ready", "Deve ir para ready após capturar queryId");

    // Enfileira duas vezes o mesmo userId (dedupe)
    q.enqueue("501", "user_501");
    q.enqueue("501", "user_501");
    await wait(60);

    assertEqual(calls, 1, "Dedupe deve evitar request duplicado para o mesmo userId");
    assertEqual(resolved[0].res.mutualCount, 2, "Deve contar 2 conexões em comum ignorando cursor");

    // Dispara HTTP 429 -> Circuit Breaker entra em cooldown
    q.enqueue("999", "user_999");
    await wait(60);
    assertEqual(q.getStatus().state, "cooldown", "Circuit breaker deve entrar em cooldown após HTTP 429");
  });

  // =========================================================================
  // 11. Passive Harvester
  // =========================================================================
  await test("Passive Harvester: colhe 1º grau e 2º grau (socialContext) de timeline", () => {
    const tl = window.__XBF_FIXTURES__.buildSampleTimeline();
    const updates = NS.harvestGraphUpdates(tl, "HomeTimeline", "/i/api/graphql/q/HomeTimeline");
    const friendUpd = updates.find((u) => u.userId === "100" && u.following === true);
    const mutualUpd = updates.find((u) => u.userId === "204" && u.mutualCount === 3);
    assert(Boolean(friendUpd), "Deve colher 1º grau do amigo 100");
    assert(Boolean(mutualUpd), "Deve colher 2º grau (mutualCount=3) do socialContext");
  });

  // =========================================================================
  // 12. Casos avançados de Quote Tweets & Retweets
  // =========================================================================
  await test("QTs & RTs: dunk em QT estranho oculta, interesse no QT libera, amigo citando amigo libera", () => {
    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = false;
    cfg.interestWhitelist = ["linux", "programacao"];
    const pipe = NS.createPipeline(cfg);

    // Amigo dando dunk em QT ragebait -> HIDE
    const d1 = pipe.evaluateTweet({
      tweetId: "q1",
      text: "inacreditável esse post",
      author: { userId: "1", screenName: "amigo", following: true },
      quote: {
        tweetId: "q1_orig",
        text: "Homem de alto valor nao divide a conta com mulher",
        author: { userId: "2", screenName: "estranho", following: false },
      },
    });
    assertEqual(d1.action, "hide", "Dunk de amigo em QT ragebait de estranho deve ocultar");
    assertEqual(d1.matchLocation, "quote", "Match deve ser identificado no QT");

    // Amigo citando outro amigo -> ALLOW
    const d2 = pipe.evaluateTweet({
      tweetId: "q2",
      text: "concordo com a crítica",
      author: { userId: "1", screenName: "amigo", following: true },
      quote: {
        tweetId: "q2_orig",
        text: "Esses papos de redpill estão ridículos",
        author: { userId: "3", screenName: "amigo2", following: true },
      },
    });
    assertEqual(d2.action, "allow", "Amigo citando amigo deve liberar");

    // QT com ragebait mas texto fala de linux (whitelist) -> ALLOW
    const d3 = pipe.evaluateTweet({
      tweetId: "q3",
      text: "comparação boba, no linux é melhor",
      author: { userId: "1", screenName: "amigo", following: true },
      quote: {
        tweetId: "q3_orig",
        text: "Voce nao vai acreditar nesse golpe do tigrinho",
        author: { userId: "2", screenName: "estranho", following: false },
      },
    });
    assertEqual(d3.action, "allow", "Whitelist de interesse deve liberar mesmo com QT flagged");

    // Ambos main e QT flagged, 1 seguido e 1 estranho -> HIDE
    const d4 = pipe.evaluateTweet({
      tweetId: "q4",
      text: "esse papo de redpill é triste",
      author: { userId: "1", screenName: "amigo", following: true },
      quote: {
        tweetId: "q4_orig",
        text: "redpill salvou minha vida",
        author: { userId: "2", screenName: "estranho", following: false },
      },
    });
    assertEqual(d4.action, "hide", "Quando ambos main e QT são flagged e um é estranho, deve ocultar");
  });

  // =========================================================================
  // 13. Popup UI: [hidden], packs expansíveis, toggle individual e tabs
  // =========================================================================
  await test("Popup CSS: #perm-banner oculta corretamente com atributo hidden", async () => {
    const iframe = document.createElement("iframe");
    iframe.style.width = "412px";
    iframe.style.height = "560px";
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";

    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar popup.html no iframe"));
      iframe.src = "/src/popup/popup.html";
      document.body.appendChild(iframe);
    });

    const doc = iframe.contentDocument;
    const banner = doc.getElementById("perm-banner");
    assert(banner !== null, "#perm-banner deve existir");

    banner.hidden = true;
    const hiddenDisplay = iframe.contentWindow.getComputedStyle(banner).display;
    assertEqual(hiddenDisplay, "none", "#perm-banner[hidden] deve ter display: none");

    banner.hidden = false;
    const shownDisplay = iframe.contentWindow.getComputedStyle(banner).display;
    assertEqual(shownDisplay, "flex", "#perm-banner visível deve ter display: flex");

    iframe.remove();
  });

  await test("Popup UI: expandir pack mostra regras, pausar regra mantém gaveta aberta e live badge valida ReDoS", async () => {
    const iframe = document.createElement("iframe");
    iframe.style.width = "412px";
    iframe.style.height = "560px";
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";

    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar popup.html no iframe"));
      iframe.src = "/src/popup/popup.html";
      document.body.appendChild(iframe);
    });

    const doc = iframe.contentDocument;
    const ev = iframe.contentWindow.Event;
    await wait(40);

    // Verifica título XitterWall
    assertEqual(doc.title, "XitterWall", "Título do popup deve ser XitterWall");

    // Expande o pack clickbait
    const expandBtn = doc.querySelector('[data-expand-pack="clickbait"]');
    assert(expandBtn !== null, "Botão Ver regras do pack clickbait deve existir");
    expandBtn.click();

    let card = doc.querySelector('[data-pack-id="clickbait"]');
    let drawer = card.querySelector(".pack-rules-drawer");
    assert(drawer !== null, "Gaveta de regras deve abrir ao clicar em Ver regras");
    const ruleItems = drawer.querySelectorAll(".pack-rule-item");
    assertEqual(ruleItems.length, 12, "Pack clickbait deve listar 12 regras");
    assert(drawer.querySelector(".rule-type-badge") !== null, "Cada regra deve exibir badge de tipo");

    // Pausa a primeira regra individual -> deve atualizar contagem e manter gaveta aberta
    const firstRuleToggle = ruleItems[0].querySelector('input[type="checkbox"]');
    firstRuleToggle.checked = false;
    firstRuleToggle.dispatchEvent(new ev("change", { bubbles: true }));
    await wait(20);

    card = doc.querySelector('[data-pack-id="clickbait"]');
    drawer = card.querySelector(".pack-rules-drawer");
    assert(drawer !== null, "Gaveta deve permanecer aberta após pausar regra");
    const countText = card.querySelector(".pack-count").textContent;
    assert(countText.includes("11/12"), `Contagem esperada 11/12, obtido: ${countText}`);

    // Troca de aba: Filtros -> Bolha -> Config
    doc.querySelector('[data-tab="bubble"]').click();
    assert(doc.getElementById("tab-bubble").classList.contains("active"), "Aba Bolha deve ativar");
    doc.querySelector('[data-tab="config"]').click();
    assert(doc.getElementById("tab-config").classList.contains("active"), "Aba Config deve ativar");
    doc.querySelector('[data-tab="filters"]').click();

    // Feedback ao vivo no input de regra personalizada
    const input = doc.getElementById("input-flagged");
    input.value = "/(a+)+$/";
    input.dispatchEvent(new ev("input", { bubbles: true }));
    const badge = doc.getElementById("rule-live-badge");
    assertEqual(badge.hidden, false, "Badge ao vivo deve aparecer");
    assertEqual(badge.textContent, "Inválida", "Regex ReDoS deve exibir badge Inválida");
    assertEqual(doc.getElementById("flagged-error").hidden, false, "Erro inline deve aparecer para ReDoS");

    iframe.remove();
  });

  // =========================================================================
  // 14. Regressões pré-E2E: api.x.com/graphql e canLookup()
  // =========================================================================
  await test("Parser & LookupQueue: detecta api.x.com/graphql e canLookup() evita pending falso", () => {
    const ep1 = NS.detectEndpoint("https://api.x.com/graphql/xyz999/HomeTimeline?variables=%7B%7D");
    assert(ep1 && ep1.operationName === "HomeTimeline" && ep1.queryId === "xyz999", "api.x.com/graphql deve ser detectado");

    const ep2 = NS.detectEndpoint("https://x.com/i/api/graphql/abc123/SearchTimeline");
    assert(ep2 && ep2.operationName === "SearchTimeline" && ep2.queryId === "abc123", "/i/api/graphql deve ser detectado");

    const q = NS.createLookupQueue({ minIntervalMs: 10, jitterMs: 0 });
    assertEqual(q.canLookup(), false, "Sem queryId, canLookup() deve ser false");

    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = true;
    const pipe = NS.createPipeline(cfg);
    const dec = pipe.evaluateTweet(
      {
        tweetId: "reg1",
        text: "Voce nao vai acreditar nisso!",
        author: { userId: "99999", screenName: "estranho_novo", following: false },
      },
      { canActiveLookup: false }
    );
    assertEqual(dec.action, "hide", "Quando canActiveLookup=false, deve finalizar como hide sincronamente");
  });

  // =========================================================================
  // 15. Android & Mobile Web: Popup responsivo, options_ui, api.x.com origin e Userscript E2E
  // =========================================================================
  await test("Mobile Popup (360x740): layout responsivo sem overflow, botão tela cheia e importar via Colar JSON", async () => {
    const iframe = document.createElement("iframe");
    iframe.style.width = "360px";
    iframe.style.height = "740px";
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";

    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar popup.html mobile no iframe"));
      iframe.src = "/src/popup/popup.html";
      document.body.appendChild(iframe);
    });

    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    await wait(40);

    assert(doc.documentElement.classList.contains("is-mobile"), "html deve ter classe is-mobile em 360px");
    assert(
      doc.documentElement.scrollWidth <= 360,
      `Popup mobile não pode ter overflow horizontal (scrollWidth=${doc.documentElement.scrollWidth})`
    );

    const fullBtn = doc.getElementById("btn-open-fullpage");
    assert(fullBtn !== null, "#btn-open-fullpage deve existir");
    assert(
      win.getComputedStyle(fullBtn).display !== "none",
      "#btn-open-fullpage deve ficar visível no modo mobile"
    );

    // Testa fluxo de backup via Colar JSON (sem depender de file picker no Android)
    doc.querySelector('[data-tab="config"]').click();
    doc.getElementById("btn-toggle-paste-json").click();
    const box = doc.getElementById("paste-import-box");
    assertEqual(box.hidden, false, "Caixa de Colar JSON deve abrir");

    const samplePayload = {
      app: "XitterWall",
      schemaVersion: 1,
      config: { flaggedTerms: ["teste_android_json"] },
    };
    doc.getElementById("input-import-json").value = JSON.stringify(samplePayload);
    doc.getElementById("btn-paste-merge").click();
    await wait(30);

    assertEqual(box.hidden, true, "Caixa deve fechar após importar JSON");
    doc.querySelector('[data-tab="filters"]').click();
    assert(
      doc.getElementById("flagged-list").textContent.includes("teste_android_json"),
      "Regra importada via Colar JSON deve aparecer na lista"
    );

    iframe.remove();
  });

  await test("Full-page options_ui (?mode=full): ativa html.is-fullpage em 720x800", async () => {
    const iframe = document.createElement("iframe");
    iframe.style.width = "720px";
    iframe.style.height = "800px";
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";

    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar popup.html?mode=full no iframe"));
      iframe.src = "/src/popup/popup.html?mode=full";
      document.body.appendChild(iframe);
    });

    const doc = iframe.contentDocument;
    await wait(30);

    assert(doc.documentElement.classList.contains("is-fullpage"), "html deve ter classe is-fullpage");
    assertEqual(doc.title, "XitterWall", "Título deve ser XitterWall");

    iframe.remove();
  });

  await test("Popup Desktop & Chromium/Edge AutoResize (25x25 -> 412x580): sem colapso, sem corte no header e scroll interno", async () => {
    const iframe = document.createElement("iframe");
    iframe.style.width = "25px";
    iframe.style.height = "25px";
    iframe.style.border = "0";
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";

    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar popup.html no teste AutoResize"));
      iframe.src = "/src/popup/popup.html";
      document.body.appendChild(iframe);
    });

    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    await wait(30);

    // Durante o passe inicial 25x25 do Chromium/Edge AutoResize, CSS DEVE reportar 412x580 sem ativar is-mobile
    assert(!doc.documentElement.classList.contains("is-mobile"), "25x25 inicial não pode ativar is-mobile");
    const htmlCs = win.getComputedStyle(doc.documentElement);
    const bodyCs = win.getComputedStyle(doc.body);
    assertEqual(htmlCs.width, "412px", "html width deve permanecer 412px no passe inicial 25x25");
    assertEqual(bodyCs.width, "412px", "body width deve permanecer 412px no passe inicial 25x25");
    assertEqual(bodyCs.height, "580px", "body height deve permanecer 580px no passe inicial 25x25");
    assert(
      String(htmlCs.colorScheme || "").includes("dark"),
      `color-scheme deve incluir dark (obtido: ${htmlCs.colorScheme})`
    );

    // Simula Chromium/Edge concluindo ResizeDueToAutoResize para 412x580 e aguarda settle (250ms)
    iframe.style.width = "412px";
    iframe.style.height = "580px";
    await wait(320);

    assert(!doc.documentElement.classList.contains("is-mobile"), "Após expandir para 412x580, não pode ativar is-mobile");
    assert(doc.documentElement.scrollWidth <= 412, `Sem overflow horizontal em 412px (scrollWidth=${doc.documentElement.scrollWidth})`);
    assert(doc.documentElement.scrollHeight <= 580, `Sem scrollbar externa vertical em 580px (scrollHeight=${doc.documentElement.scrollHeight})`);
    assertEqual(win.getComputedStyle(doc.getElementById("btn-open-fullpage")).display, "none", "Botão tela cheia deve ficar oculto no desktop");
    assert(win.getComputedStyle(doc.querySelector(".debug-pill span")).display !== "none", "Texto 'Debug' deve ficar visível no desktop");
    assert(win.getComputedStyle(doc.querySelector(".tab svg")).display !== "none", "Ícones das abas devem ficar visíveis no desktop");

    // Stress test no header e abas: Debug Mode ON + badge "99+"
    const dbg = doc.getElementById("toggle-debug");
    dbg.checked = true;
    dbg.dispatchEvent(new win.Event("change", { bubbles: true }));
    const badge = doc.getElementById("recent-badge");
    badge.textContent = "99+";
    badge.hidden = false;
    await wait(20);

    const swRect = doc.querySelector(".app-header .switch").getBoundingClientRect();
    assert(swRect.right <= 412 && swRect.left >= 0, `Master switch cortado no desktop: left=${swRect.left}, right=${swRect.right}`);
    const tabsEl = doc.querySelector(".tabs");
    assert(tabsEl.scrollWidth <= tabsEl.clientWidth + 1, `Abas com overflow horizontal: scroll=${tabsEl.scrollWidth}, client=${tabsEl.clientWidth}`);
    for (const lbl of doc.querySelectorAll(".metric-label")) {
      assertEqual(win.getComputedStyle(lbl).textAlign, "center", "metric-label deve ficar centralizado");
    }

    iframe.remove();
  });

  await test("Popup Mobile Ultra-Narrow (320x640): botões circulares, header intacto e zero overflow em todas as abas", async () => {
    const iframe = document.createElement("iframe");
    iframe.style.width = "320px";
    iframe.style.height = "640px";
    iframe.style.border = "0";
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";

    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar popup.html em 320x640"));
      iframe.src = "/src/popup/popup.html";
      document.body.appendChild(iframe);
    });

    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    await wait(40);

    assert(doc.documentElement.classList.contains("is-mobile"), "320x640 deve ativar is-mobile");
    const fullRect = doc.getElementById("btn-open-fullpage").getBoundingClientRect();
    assertEqual(Math.round(fullRect.width), Math.round(fullRect.height), `Botão expandir deve ser circular (${fullRect.width}x${fullRect.height})`);
    const dbgRect = doc.querySelector(".debug-pill").getBoundingClientRect();
    assertEqual(Math.round(dbgRect.width), Math.round(dbgRect.height), `Debug pill compacta deve ser circular (${dbgRect.width}x${dbgRect.height})`);
    const swRect = doc.querySelector(".app-header .switch").getBoundingClientRect();
    assert(swRect.right <= 320 && swRect.left >= 0, `Master switch cortado em 320px: right=${swRect.right}`);

    // Testa todas as 4 abas + gaveta expandida em 320px
    const expandBtn = doc.querySelector('[data-expand-pack="clickbait"]');
    if (expandBtn) expandBtn.click();
    for (const tabName of ["filters", "bubble", "recent", "config"]) {
      doc.querySelector(`[data-tab="${tabName}"]`).click();
      await wait(15);
      assert(
        doc.documentElement.scrollWidth <= 320,
        `Overflow horizontal em 320px na aba ${tabName}: scrollWidth=${doc.documentElement.scrollWidth}`
      );
    }

    iframe.remove();
  });

  await test("LookupQueue: preserva origem https://api.x.com/graphql capturada", async () => {
    let seenUrl = "";
    const mockFetch = async (url) => {
      seenUrl = String(url);
      return {
        status: 200,
        ok: true,
        json: async () => ({
          data: {
            user: {
              result: {
                timeline: {
                  timeline: {
                    instructions: [{ entries: [] }],
                  },
                },
              },
            },
          },
        }),
      };
    };

    const q = NS.createLookupQueue({ minIntervalMs: 5, jitterMs: 0, fetchImpl: mockFetch });
    q.captureRequestMeta(
      "https://api.x.com/graphql/mobQid/FollowersYouKnow?variables=%7B%22userId%22%3A%221%22%7D",
      { authorization: "Bearer test" }
    );
    q.enqueue("777", "alvo_mobile");
    await wait(50);

    assert(
      seenUrl.startsWith("https://api.x.com/graphql/mobQid/FollowersYouKnow?"),
      `Origem esperada api.x.com/graphql, obtido: ${seenUrl}`
    );
  });

  await test("Android Userscript E2E: stealth, filtro fetch, FAB e bottom-sheet persistem debugMode", async () => {
    try {
      localStorage.removeItem("xbf_config_v1");
      localStorage.removeItem("xbf_stats_v1");
      localStorage.removeItem("xbf_recent_v1");
    } catch (_) {
      // ignore
    }

    const iframe = document.createElement("iframe");
    iframe.style.width = "390px";
    iframe.style.height = "844px";
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";

    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar userscript_frame.html"));
      iframe.src = "/tests/userscript_frame.html";
      document.body.appendChild(iframe);
    });

    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    await wait(60);

    assert(win.__XBF_NS__ === undefined, "Userscript não deve vazar globalThis.__XBF_NS__");

    // Fetch real no runner Python é interceptado pelo userscript
    const resp = await win.fetch("/i/api/graphql/usTest/HomeTimeline");
    const json = await resp.json();
    const entries = json.data.home.home_timeline_urt.instructions[0].entries;
    const ids = entries.map((e) => e.entryId);
    assert(ids.includes("tweet-1"), "Tweet normal deve permanecer");
    assert(ids.includes("tweet-3"), "Tweet de amigo deve permanecer");
    assert(ids.includes("cursor-bottom-12345"), "Cursor deve permanecer");
    assert(!ids.includes("tweet-2"), "Clickbait de desconhecido deve ser removido pelo userscript");
    assert(!ids.includes("tweet-6"), "Golpe tigrinho/pix de desconhecido deve ser removido");

    const fab = doc.querySelector(".xbf-us-fab");
    assert(fab !== null, "FAB mobile .xbf-us-fab deve ser montado");
    fab.click();
    await wait(20);

    const drawer = doc.querySelector(".xbf-us-drawer");
    assert(drawer !== null, "Drawer mobile .xbf-us-drawer deve abrir ao clicar no FAB");

    const debugBtn = Array.from(drawer.querySelectorAll("button")).find((b) => b.textContent === "Debug");
    assert(debugBtn !== null, "Botão Debug deve existir no drawer");
    debugBtn.click();
    await wait(20);

    const savedCfg = JSON.parse(win.localStorage.getItem("xbf_config_v1") || "{}");
    assertEqual(savedCfg.debugMode, true, "debugMode deve persistir no localStorage");

    // Limpa estado para não vazar entre execuções
    try {
      win.localStorage.removeItem("xbf_config_v1");
      win.localStorage.removeItem("xbf_stats_v1");
      win.localStorage.removeItem("xbf_recent_v1");
    } catch (_) {
      // ignore
    }
    iframe.remove();
  });

  // =========================================================================
  // 16. Regressões Chrome/Edge MV3 (#324096753, SW real, perfis, URL fetch, 2º grau)
  // =========================================================================
  await test("Chromium Bug #324096753: dist/chrome injeta MAIN e ISOLATED sem colisão e sem TypeError", async () => {
    const manifestResp = await fetch("/dist/chrome/manifest.json");
    assert(manifestResp.ok, "dist/chrome/manifest.json deve estar disponível");
    const manifest = await manifestResp.json();

    const mainBlock = manifest.content_scripts.find((c) => c.world === "MAIN");
    const isoBlock = manifest.content_scripts.find((c) => c.world !== "MAIN");
    assert(Boolean(mainBlock) && Boolean(isoBlock), "Blocos MAIN e ISOLATED devem existir");

    // Simula a deduplicação cross-world do Chromium (#324096753):
    // qualquer caminho JS já injetado no MAIN seria pulado no ISOLATED!
    const injectedPaths = new Set();

    const runScriptsInFrame = async (paths, setupBeforeLoad) => {
      const iframe = document.createElement("iframe");
      iframe.style.position = "absolute";
      iframe.style.left = "-9999px";
      await new Promise((resolve, reject) => {
        iframe.onload = resolve;
        iframe.onerror = () => reject(new Error("Falha ao carregar blank_frame.html"));
        iframe.src = "/tests/blank_frame.html";
        document.body.appendChild(iframe);
      });
      const win = iframe.contentWindow;
      const doc = iframe.contentDocument;
      const errors = [];
      win.addEventListener("error", (e) => errors.push(e.message || String(e.error || e)));
      if (typeof setupBeforeLoad === "function") setupBeforeLoad(win, doc);

      for (const rel of paths) {
        if (injectedPaths.has(rel)) {
          // Simula Chromium pulando script duplicado entre mundos!
          continue;
        }
        injectedPaths.add(rel);
        await new Promise((resolve, reject) => {
          const s = doc.createElement("script");
          s.src = `/dist/chrome/${rel}`;
          s.onload = resolve;
          s.onerror = () => reject(new Error(`Falha ao carregar /dist/chrome/${rel}`));
          doc.head.appendChild(s);
        });
      }
      return { iframe, win, doc, errors };
    };

    const mainRun = await runScriptsInFrame(mainBlock.js);
    assertEqual(mainRun.errors.length, 0, `MAIN world não pode ter erros: ${mainRun.errors.join("; ")}`);
    assert(mainRun.win.__XBF_NS__ === undefined, "MAIN world deve limpar __XBF_NS__");

    const bgCalls = [];
    const isoRun = await runScriptsInFrame(isoBlock.js, (win) => {
      win.chrome = {
        runtime: {
          onMessage: { addListener() {} },
          async sendMessage(msg) {
            bgCalls.push(msg);
            if (msg?.type === "XBF_BG_GET_BOOTSTRAP") {
              return {
                ok: true,
                config: { enabled: true, flaggedTerms: ["white album 2", "WA2"], trustFollowing: false },
                snapshot: [],
                viewerId: null,
              };
            }
            return { ok: true };
          },
        },
      };
    });

    await wait(40);
    assertEqual(isoRun.errors.length, 0, `ISOLATED world não pode ter erros: ${isoRun.errors.join("; ")}`);
    assert(Boolean(isoRun.win.__XBF_NS__?.bridge), "bridge.js deve inicializar no ISOLATED world");
    assert(Boolean(isoRun.win.__XBF_NS__?.domController), "domController.js deve inicializar no ISOLATED world");
    assert(
      bgCalls.some((m) => m.type === "XBF_BG_GET_BOOTSTRAP"),
      "bridge.js deve requisitar GET_BOOTSTRAP ao background"
    );

    // Simula mensagens vindas do MAIN world -> bridge deve encaminhar para o SW
    isoRun.win.__postFromSelf({
      channel: NS.PROTOCOL.CHANNEL,
      source: "main",
      type: NS.PROTOCOL.TO_BRIDGE.GRAPH_EDGES,
      payload: [{ userId: "808", screenName: "kevinngw808", degree: 0, following: false, checkedAt: Date.now() }],
    });
    isoRun.win.__postFromSelf({
      channel: NS.PROTOCOL.CHANNEL,
      source: "main",
      type: NS.PROTOCOL.TO_BRIDGE.TWEET_DECISION,
      payload: { tweetId: "88801", action: "hide", matchedRule: { raw: "WA2" } },
    });
    await wait(30);
    assert(bgCalls.some((m) => m.type === "XBF_BG_GRAPH_UPSERT"), "bridge deve encaminhar GRAPH_UPSERT ao SW");
    assert(bgCalls.some((m) => m.type === "XBF_BG_RECORD_FILTERED"), "bridge deve encaminhar RECORD_FILTERED ao SW");

    mainRun.iframe.remove();
    isoRun.iframe.remove();
  });

  await test("Chrome/Edge Service Worker real: importScripts('/core/...') + storage + IndexedDB + stats", async () => {
    const res = await new Promise((resolve, reject) => {
      const worker = new Worker("/tests/chrome_sw_test_worker.js");
      const timer = setTimeout(() => {
        worker.terminate();
        reject(new Error("Timeout aguardando chrome_sw_test_worker.js"));
      }, 8000);
      worker.onmessage = (ev) => {
        clearTimeout(timer);
        worker.terminate();
        resolve(ev.data);
      };
      worker.onerror = (err) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(err?.message || "Erro no chrome_sw_test_worker.js"));
      };
    });
    assert(res && res.ok === true, `Service Worker falhou: ${res?.error || JSON.stringify(res)}`);
  });

  await test("Interceptor: suporta fetch(new URL(...)) e cenário real do usuário (white album / WA2)", async () => {
    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = false;
    cfg.debugMode = false;
    cfg.trustFollowing = false;
    cfg.flaggedTerms = ["macro", "white album", "lula", "white album 2", "WA2", "white+album", "white+album2"];
    cfg.surfaces.UserTweets = true;
    sendBridgeMsg(NS.PROTOCOL.TO_MAIN.CONFIG_UPDATE, { config: cfg });
    await wait(25);

    const urlObj = new URL("/i/api/graphql/urlObjQid/HomeTimeline", window.location.origin);
    const resp = await fetch(urlObj);
    const json = await resp.json();
    const ids = json.data.home.home_timeline_urt.instructions[0].entries.map((e) => e.entryId);
    assert(!ids.includes("tweet-2"), "fetch(new URL) deve remover clickbait");
    assert(ids.includes("cursor-bottom-12345"), "fetch(new URL) deve preservar cursor");
  });

  await test("Perfis: UserTweets/Replies/Media obedecem toggle, filtram TimelinePinEntry e TimelineAddToModule", async () => {
    const baseCfg = NS.createDefaultConfig();
    baseCfg.enableActiveLookup = false;
    baseCfg.debugMode = false;
    baseCfg.flaggedTerms = ["white album", "WA2"];

    // 1) Com UserTweets = false -> NENHUMA aba de perfil filtra, mas colheita passiva continua
    baseCfg.surfaces.UserTweets = false;
    sendBridgeMsg(NS.PROTOCOL.TO_MAIN.CONFIG_UPDATE, { config: baseCfg });
    await wait(25);

    for (const ep of ["UserTweets", "UserTweetsAndReplies", "UserMedia"]) {
      const r = await fetch(`/i/api/graphql/profOff/${ep}`);
      const data = await r.json();
      const insts = data.data.user.result.timeline_v2.timeline.instructions;
      const pinInst = insts.find((i) => i.type === "TimelinePinEntry");
      const addInst = insts.find((i) => i.type === "TimelineAddEntries");
      const modInst = insts.find((i) => i.type === "TimelineAddToModule");
      assert(Boolean(pinInst), `${ep} com UserTweets=false deve manter TimelinePinEntry`);
      assertEqual(addInst.entries.length, 3, `${ep} com UserTweets=false deve manter todas entries`);
      assertEqual(modInst.moduleItems.length, 2, `${ep} com UserTweets=false deve manter moduleItems`);
    }

    // 2) Com UserTweets = true -> filtra TimelinePinEntry, entries e TimelineAddToModule
    baseCfg.surfaces.UserTweets = true;
    sendBridgeMsg(NS.PROTOCOL.TO_MAIN.CONFIG_UPDATE, { config: baseCfg });
    await wait(25);

    for (const ep of ["UserTweets", "UserTweetsAndReplies", "UserMedia"]) {
      const r = await fetch(`/i/api/graphql/profOn/${ep}`);
      const data = await r.json();
      const insts = data.data.user.result.timeline_v2.timeline.instructions;
      const pinInst = insts.find((i) => i.type === "TimelinePinEntry");
      const addInst = insts.find((i) => i.type === "TimelineAddEntries");
      const modInst = insts.find((i) => i.type === "TimelineAddToModule");
      assert(!pinInst, `${ep} com UserTweets=true deve remover TimelinePinEntry com 'White Album 2'`);
      const entryIds = addInst.entries.map((e) => e.entryId);
      assert(!entryIds.includes("tweet-7002"), `${ep} deve remover tweet-7002 ('WA2')`);
      assert(entryIds.includes("tweet-7003"), `${ep} deve manter tweet-7003 normal`);
      assert(entryIds.includes("cursor-bottom-7000"), `${ep} deve preservar cursor`);
      const modIds = modInst.moduleItems.map((m) => m.entryId);
      assert(!modIds.includes("profile-conversation-1-tweet-7004"), `${ep} deve remover reply 'White Album' em moduleItems`);
      assert(modIds.includes("profile-conversation-1-tweet-7005"), `${ep} deve manter reply normal em moduleItems`);
    }
  });

  await test("Pipeline 2º grau: colheita passiva (following=false) não envenena cache de mutualCount", () => {
    const cfg = NS.createDefaultConfig();
    cfg.enableActiveLookup = true;
    cfg.minMutuals = 1;
    const pipe = NS.createPipeline(cfg);

    const tl = window.__XBF_FIXTURES__.buildSampleTimeline();
    const updates = NS.harvestGraphUpdates(tl, "HomeTimeline", "/i/api/graphql/q/HomeTimeline");
    pipe.applyTrustUpdates(updates);

    // Estranho 201 foi colhido com following=false, mas mutualCount ainda não foi consultado -> deve ser PENDING!
    const d1 = pipe.evaluateTweet(
      {
        tweetId: "p2_1",
        text: "Voce nao vai acreditar nisso!",
        author: { userId: "201", screenName: "random_rage", following: false },
      },
      { canActiveLookup: true }
    );
    assertEqual(d1.action, "pending", "Estranho apenas colhido passivamente deve ir para pending quando lookup ativo pode rodar");

    // Após FollowersYouKnow confirmar mutualCount=0, próxima avaliação deve ser hide direto do cache
    pipe.applyTrustUpdates([{ userId: "201", degree: 0, mutualCount: 0, checkedAt: Date.now() }]);
    const d2 = pipe.evaluateTweet(
      {
        tweetId: "p2_2",
        text: "Voce nao vai acreditar nisso!",
        author: { userId: "201", screenName: "random_rage", following: false },
      },
      { canActiveLookup: true }
    );
    assertEqual(d2.action, "hide", "Após confirmar mutualCount=0, deve ocultar imediatamente pelo cache");
  });

  await test("Interceptor cold-start: 1º fetch aguarda TO_MAIN.INIT atrasado (SW acordando)", async () => {
    const iframe = document.createElement("iframe");
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";
    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = () => reject(new Error("Falha ao carregar blank_frame.html"));
      iframe.src = "/tests/blank_frame.html";
      document.body.appendChild(iframe);
    });
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;

    const manifestResp = await fetch("/dist/chrome/manifest.json");
    const manifest = await manifestResp.json();
    const mainBlock = manifest.content_scripts.find((c) => c.world === "MAIN");
    for (const rel of mainBlock.js) {
      await new Promise((resolve, reject) => {
        const s = doc.createElement("script");
        s.src = `/dist/chrome/${rel}`;
        s.onload = resolve;
        s.onerror = () => reject(new Error(`Falha ao carregar ${rel}`));
        doc.head.appendChild(s);
      });
    }

    // Dispara fetch ANTES de receber TO_MAIN.INIT, enviando regra custom "cachyos" 45ms depois
    const fetchPromise = win.fetch("/i/api/graphql/coldBoot/HomeTimeline");
    setTimeout(() => {
      win.__postFromSelf({
        channel: NS.PROTOCOL.CHANNEL,
        source: "bridge",
        type: NS.PROTOCOL.TO_MAIN.INIT,
        payload: {
          config: { enabled: true, debugMode: false, enableActiveLookup: false, flaggedTerms: ["cachyos"] },
          snapshot: [],
        },
      });
    }, 45);

    const resp = await fetchPromise;
    const json = await resp.json();
    const ids = json.data.home.home_timeline_urt.instructions[0].entries.map((e) => e.entryId);
    assert(!ids.includes("tweet-1"), "1º fetch cold-start deveria aguardar INIT e ocultar tweet-1 com regra 'cachyos'");
    assert(ids.includes("cursor-bottom-12345"), "Cursor deve ser preservado");
    iframe.remove();
  });

  // =========================================================================
  // Finalização e envio para o runner Python
  // =========================================================================
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  const summary = { passed, failed, total: results.length, results };

  document.getElementById("results").textContent = JSON.stringify(summary, null, 2);

  try {
    await fetch("/__test_result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(summary),
    });
  } catch (err) {
    console.error("Failed to report results:", err);
  }
})();
