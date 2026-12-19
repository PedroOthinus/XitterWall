(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g;
  const DIACRITICS_RE = /[\u0300-\u036f]/g;
  const MULTI_SPACE_RE = /\s+/g;
  const STRETCH_RE = /(.)\1{2,}/g;
  const URL_TCO_RE = /https?:\/\/t\.co\/[A-Za-z0-9]+/gi;

  const LEET_MAP = {
    "0": "o",
    "1": "i",
    "3": "e",
    "4": "a",
    "5": "s",
    "7": "t",
    "@": "a",
    "$": "s",
    "!": "i",
    "|": "i",
  };

  // Mapeamento defensivo de homógrafos cirílicos/gregos comuns usados em evasão
  const HOMOGLYPH_MAP = {
    а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i",
    Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m",
    Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
  };

  const HOMOGLYPH_RE = /[аеорсухіΑΒΕΖΗΙΚΜΝΟΡΤΥΧ]/g;

  // Tokens técnicos/curtos comuns onde dígito no início/fim faz parte do termo real
  const TECH_TOKEN_RE = /^(?:[a-z]{1,4}\d{1,2}|\d[a-z]|v\d+(?:\.\d+)*|h2o|m4|mp[34]|es\d+|ps\d+|b\d{2}|g\d+|k\d+|r\d+|x86|x64|win\d+|utf8)$/i;

  function shouldDeleetToken(token) {
    if (!/[a-z]/.test(token)) return false; // Número puro: 2026, 99, 100
    const hasLeetSymbol = /[@$|!]/.test(token);
    if (hasLeetSymbol) return true;

    const digitMatches = token.match(/[013457]/g);
    if (!digitMatches || digitMatches.length === 0) return false;

    // Preserva siglas/versões técnicas como css3, mp3, v3, es6, 3d, h2o
    if (TECH_TOKEN_RE.test(token)) return false;

    // Múltiplos dígitos misturados com letras (ex: f3m1n1sm0, h0m3m, r4g3b41t)
    if (digitMatches.length >= 2) return true;

    // Um único dígito cercado por letras (ex: mulh3r, h0mem, m4cho, tr4icao)
    if (/[a-z][013457][a-z]/.test(token)) return true;

    // Dígito no início seguido por 3+ letras (ex: 3xposto, 4lpha, 0tario)
    if (/^[013457][a-z]{3,}$/.test(token)) return true;

    return false;
  }

  function deleetToken(token) {
    if (!shouldDeleetToken(token)) return token;
    let out = "";
    for (let i = 0; i < token.length; i++) {
      const ch = token[i];
      out += Object.prototype.hasOwnProperty.call(LEET_MAP, ch) ? LEET_MAP[ch] : ch;
    }
    return out;
  }

  function applyDeleet(plain) {
    if (!plain) return "";
    // Só atua por token quando houver algum caractere candidato
    if (!/[013457@$!|]/.test(plain)) return plain;
    return plain.replace(/[^\s,.;:?()[\]{}"']+/g, (tok) => deleetToken(tok));
  }

  function stripTcoUrls(raw) {
    if (!raw) return "";
    return raw.replace(URL_TCO_RE, " ");
  }

  function normalizeText(raw) {
    if (typeof raw !== "string" || raw.length === 0) {
      return { plain: "", deleet: "", compact: "" };
    }

    const cleaned = raw
      .normalize("NFKC")
      .replace(ZERO_WIDTH_RE, "")
      .replace(HOMOGLYPH_RE, (c) => HOMOGLYPH_MAP[c] || c)
      .normalize("NFD")
      .replace(DIACRITICS_RE, "")
      .toLowerCase()
      .replace(/[’‘`]/g, "'")
      .replace(MULTI_SPACE_RE, " ")
      .trim();

    if (!cleaned) {
      return { plain: "", deleet: "", compact: "" };
    }

    const deleet = applyDeleet(cleaned);
    const compact = deleet.replace(STRETCH_RE, "$1");

    return {
      plain: cleaned,
      deleet,
      compact,
    };
  }

  NS.normalizeText = normalizeText;
  NS.stripTcoUrls = stripTcoUrls;
})();
