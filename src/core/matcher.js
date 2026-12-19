(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  const MAX_REGEX_LEN = 250;
  // Detecta quantificadores aninhados clássicos de backtracking catastrófico (ReDoS)
  const REDOS_NESTED_QUANT_RE = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,)/;
  const REDOS_ALTERNATION_QUANT_RE = /\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d{2,})/;
  const REDOS_REPEAT_OVER_RE = /\{\s*(\d+)\s*,?\s*(\d*)\s*\}/g;

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function normalizeAtom(raw) {
    if (typeof NS.normalizeText === "function") {
      return NS.normalizeText(raw).plain;
    }
    return String(raw || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function isSafeRegexPattern(pattern) {
    if (pattern.length === 0) {
      return { safe: false, error: "Regex vazia." };
    }
    if (pattern.length > MAX_REGEX_LEN) {
      return { safe: false, error: `Regex excede ${MAX_REGEX_LEN} caracteres.` };
    }
    if (REDOS_NESTED_QUANT_RE.test(pattern)) {
      return { safe: false, error: "Regex insegura (quantificador aninhado / risco de ReDoS)." };
    }
    if (REDOS_ALTERNATION_QUANT_RE.test(pattern) && /\\?\.[+*]/.test(pattern)) {
      return { safe: false, error: "Regex insegura (alternância com repetição aberta)." };
    }
    if (/\\([1-9])/.test(pattern) && /[+*]/.test(pattern)) {
      return { safe: false, error: "Regex com backreference e quantificador não permitida." };
    }
    REDOS_REPEAT_OVER_RE.lastIndex = 0;
    let m;
    while ((m = REDOS_REPEAT_OVER_RE.exec(pattern)) !== null) {
      const a = Number(m[1] || 0);
      const b = m[2] ? Number(m[2]) : a;
      if (a > 100 || b > 100) {
        return { safe: false, error: "Quantificador numérico acima de 100." };
      }
    }
    return { safe: true, error: null };
  }

  function compileTermRegex(rawTerm) {
    const hasLeadingWild = rawTerm.startsWith("*");
    const hasTrailingWild = rawTerm.endsWith("*");
    const stripped = rawTerm.replace(/^\*+|\*+$/g, "").trim();
    const norm = normalizeAtom(stripped);
    if (!norm) return null;

    // Permite wildcard interno simples (ex: casa*aposta)
    const parts = norm.split("*").map((p) => escapeRegex(p).replace(/\s+/g, "\\s+"));
    const body = parts.join("[a-z0-9]*");

    const prefix = hasLeadingWild ? "" : "(?:^|[^a-z0-9])";
    const suffix = hasTrailingWild ? "" : "(?:$|[^a-z0-9])";
    return new RegExp(`${prefix}${body}${suffix}`);
  }

  function parseRuleSpec(rawInput) {
    const raw = String(rawInput || "").trim();
    if (!raw) {
      return { valid: false, error: "Regra vazia." };
    }

    // Regex literal: /pattern/flags
    const regexMatch = raw.match(/^\/(.+)\/([gimsuy]*)$/);
    if (regexMatch) {
      const pattern = regexMatch[1];
      const rawFlags = regexMatch[2] || "";
      // Remove 'g' e 'y' para evitar estado mutable em .test()
      const flags = rawFlags.replace(/[gy]/g, "").includes("i")
        ? rawFlags.replace(/[gy]/g, "")
        : rawFlags.replace(/[gy]/g, "") + "i";

      const safety = isSafeRegexPattern(pattern);
      if (!safety.safe) {
        return { valid: false, error: safety.error };
      }

      try {
        const compiled = new RegExp(pattern, flags);
        return {
          valid: true,
          type: "regex",
          raw,
          regex: compiled,
          clauses: null,
        };
      } catch (err) {
        return { valid: false, error: `Regex inválida: ${err.message}` };
      }
    }

    // Regras de co-ocorrência (+) e grupos OR (a|b)
    const rawClauses = raw.split(/\s*\+\s*/);
    const clauses = [];

    for (const part of rawClauses) {
      let clauseStr = part.trim();
      if (!clauseStr) continue;

      let alternatives = [clauseStr];
      if (clauseStr.startsWith("(") && clauseStr.endsWith(")")) {
        const inner = clauseStr.slice(1, -1).trim();
        if (!inner) {
          return { valid: false, error: "Grupo vazio em regra." };
        }
        alternatives = inner.split("|").map((s) => s.trim()).filter(Boolean);
      } else if (clauseStr.includes("|")) {
        alternatives = clauseStr.split("|").map((s) => s.trim()).filter(Boolean);
      }

      const compiledAlts = [];
      for (const alt of alternatives) {
        const re = compileTermRegex(alt);
        if (re) compiledAlts.push(re);
      }

      if (compiledAlts.length === 0) {
        return { valid: false, error: `Termo inválido em "${clauseStr}".` };
      }
      clauses.push(compiledAlts);
    }

    if (clauses.length === 0) {
      return { valid: false, error: "Nenhum termo válido na regra." };
    }

    return {
      valid: true,
      type: clauses.length > 1 ? "cooccurrence" : "term",
      raw,
      regex: null,
      clauses,
    };
  }

  function validateRule(rawInput) {
    const parsed = parseRuleSpec(rawInput);
    if (!parsed.valid) {
      return { valid: false, error: parsed.error };
    }
    return { valid: true, type: parsed.type, error: null };
  }

  function testAgainstNormalized(compiledRule, normObj) {
    if (!normObj || !normObj.plain) return false;
    const { plain, deleet, compact } = normObj;

    if (compiledRule.type === "regex") {
      const re = compiledRule.regex;
      if (re.test(plain)) return true;
      if (deleet !== plain && re.test(deleet)) return true;
      if (compact !== deleet && re.test(compact)) return true;
      return false;
    }

    // Co-ocorrência: TODAS as cláusulas precisam casar em pelo menos uma variante
    const clauses = compiledRule.clauses;
    for (let i = 0; i < clauses.length; i++) {
      const alts = clauses[i];
      let clauseMatched = false;
      for (let j = 0; j < alts.length; j++) {
        const re = alts[j];
        if (
          re.test(plain) ||
          (deleet !== plain && re.test(deleet)) ||
          (compact !== deleet && re.test(compact))
        ) {
          clauseMatched = true;
          break;
        }
      }
      if (!clauseMatched) return false;
    }
    return true;
  }

  function compileRuleSet(ruleEntries) {
    const compiled = [];
    if (!Array.isArray(ruleEntries)) return compiled;

    for (const entry of ruleEntries) {
      const isObj = entry && typeof entry === "object";
      const raw = isObj ? entry.raw : entry;
      const spec = parseRuleSpec(raw);
      if (!spec.valid) continue;
      compiled.push({
        ...spec,
        source: isObj && entry.source ? entry.source : "custom",
        sourceLabel: isObj && entry.sourceLabel ? entry.sourceLabel : "Regra personalizada",
      });
    }
    return compiled;
  }

  function findFirstMatch(compiledRules, normObj) {
    if (!compiledRules || compiledRules.length === 0 || !normObj || !normObj.plain) {
      return null;
    }
    for (let i = 0; i < compiledRules.length; i++) {
      const rule = compiledRules[i];
      if (testAgainstNormalized(rule, normObj)) {
        return {
          raw: rule.raw,
          type: rule.type,
          source: rule.source,
          sourceLabel: rule.sourceLabel,
        };
      }
    }
    return null;
  }

  NS.validateRule = validateRule;
  NS.compileRuleSet = compileRuleSet;
  NS.findFirstMatch = findFirstMatch;
  NS.testAgainstNormalized = testAgainstNormalized;
})();
