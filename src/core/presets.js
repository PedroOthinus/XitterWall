(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  const PACKS = {
    clickbait: {
      id: "clickbait",
      name: "Clickbait & Isca de Engajamento",
      description: "Fórmulas apelativas em PT-BR e EN para forçar cliques, comentários ou bookmarks.",
      defaultEnabled: true,
      rules: [
        "voce nao vai acreditar",
        "ninguem esta falando sobre",
        "leia antes que apaguem",
        "99% das pessoas nao sabem",
        "(comente|digite) + (para receber|eu quero)",
        "salve esse post + (antes|agora)",
        "curta se voce",
        "you won't believe",
        "nobody is talking about",
        "drop a + below",
        "like if you agree",
        "bookmark this + before",
      ],
    },
    genderWar: {
      id: "genderWar",
      name: "Briga de Gênero & Ragebait",
      description: "Guerra dos sexos, redpill/blackpill e debates fabricados de relacionamento.",
      defaultEnabled: true,
      rules: [
        "redpill",
        "blackpill",
        "incel",
        "femcel",
        "mgtow",
        "homem de alto valor",
        "mulher de alto valor",
        "valor de mercado sexual",
        "hipergamia",
        "guerra dos sexos",
        "briga de genero",
        "(homem|homens|cara) + (mulher|mulheres) + (pagar a conta|dividir a conta|nao presta|interesseira|hoje em dia|merece)",
        "(homem|mulher) + (traiu|traicao) + (quem esta certo|opiniao)",
      ],
    },
    gamblingScam: {
      id: "gamblingScam",
      name: "Apostas & Golpes de Renda Extra",
      description: "Tigrinho, bets suspeitas e promessas de dinheiro fácil no PIX.",
      defaultEnabled: true,
      rules: [
        "tigrinho",
        "fortune tiger",
        "plataforma pagando",
        "casa de aposta*",
        "renda extra + pix",
        "ganhe + por dia + celular",
        "link na bio + (pix|lucro|estrategia)",
        "(bet|cassino) + (deposito|saque|bonus)",
      ],
    },
    gossipBbb: {
      id: "gossipBbb",
      name: "Fofoca & Reality (BBB)",
      description: "Paredão, subcelebridades e exposed de relacionamento.",
      defaultEnabled: false,
      rules: [
        "paredao + bbb",
        "fofoca + (chocou|vazou)",
        "subcelebridade",
        "expos + (ex|traicao|prints)",
      ],
    },
    politicalRage: {
      id: "politicalRage",
      name: "Ragebait Político",
      description: "Xingamentos partidários genéricos e provocação de baixa qualidade.",
      defaultEnabled: false,
      rules: [
        "(esquerdista|direitista) + (burro|idiota|lixo)",
        "lacracao",
        "mimimi + (esquerda|direita)",
      ],
    },
  };

  const WHITELIST_STARTERS = [
    "programacao",
    "linux",
    "ia",
    "ciencia",
    "games",
    "cinema",
    "musica",
    "design",
    "hardware",
    "open source",
  ];

  function collectActiveFlaggedRules(config) {
    const out = [];
    const activePacks = config?.activePacks || {};
    const disabledMap = config?.disabledPackRules || {};

    for (const [packId, pack] of Object.entries(PACKS)) {
      if (!activePacks[packId]) continue;
      const disabledSet = new Set(
        (disabledMap[packId] || []).map((r) => String(r).trim().toLowerCase())
      );
      for (const rule of pack.rules) {
        if (disabledSet.has(rule.trim().toLowerCase())) continue;
        out.push({
          raw: rule,
          source: packId,
          sourceLabel: pack.name,
        });
      }
    }

    for (const rule of config?.flaggedTerms || []) {
      const trimmed = String(rule || "").trim();
      if (!trimmed) continue;
      out.push({
        raw: trimmed,
        source: "custom",
        sourceLabel: "Regra personalizada",
      });
    }

    return out;
  }

  NS.PACKS = PACKS;
  NS.WHITELIST_STARTERS = WHITELIST_STARTERS;
  NS.collectActiveFlaggedRules = collectActiveFlaggedRules;
})();
