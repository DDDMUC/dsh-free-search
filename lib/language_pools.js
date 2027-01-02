// Custom language pools: pure normalization, rule matching and validation.
// Shared by the server routing layer and the settings UI; no Node or DSH imports.

export const CUSTOM_POOL_MATCH_TYPES = Object.freeze(["keyword", "regex"]);
export const CUSTOM_POOL_DEFAULT_NAME = "自定义池";

/** Split a keyword rule on commas (ASCII/full-width), semicolons and newlines. */
export function parseCustomPoolKeywords(rule) {
  return String(rule ?? "")
    .split(/[\n,，;；]+/)
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Normalize the persisted customPools config array. Invalid entries are
 * dropped; ids are made unique; missing names/types fall back to safe defaults.
 */
export function normalizeCustomPools(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const usedIds = new Set();
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    let id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || usedIds.has(id)) {
      let n = index + 1;
      id = `custom_pool_${n}`;
      while (usedIds.has(id)) {
        n += 1;
        id = `custom_pool_${n}`;
      }
    }
    usedIds.add(id);
    const name = typeof entry.name === "string" && entry.name.trim() !== ""
      ? entry.name.trim()
      : `${CUSTOM_POOL_DEFAULT_NAME} ${out.length + 1}`;
    const rawType = typeof entry.matchType === "string" ? entry.matchType.trim().toLowerCase() : "";
    const matchType = rawType === "regex" ? "regex" : "keyword";
    const rule = typeof entry.rule === "string" ? entry.rule.trim() : "";
    const engines = [...new Set(
      (Array.isArray(entry.engines) ? entry.engines : [])
        .map((engine) => (typeof engine === "string" ? engine.trim() : ""))
        .filter(Boolean)
    )];
    out.push({ id, name, matchType, rule, engines });
  }
  return out;
}

const MAX_POOL_REGEX_CACHE = 128;
const POOL_REGEX_CACHE = new Map();

function compilePoolRegex(rule) {
  if (POOL_REGEX_CACHE.has(rule)) return POOL_REGEX_CACHE.get(rule);
  try {
    const compiled = new RegExp(rule, "i");
    if (POOL_REGEX_CACHE.size >= MAX_POOL_REGEX_CACHE) {
      POOL_REGEX_CACHE.delete(POOL_REGEX_CACHE.keys().next().value);
    }
    POOL_REGEX_CACHE.set(rule, compiled);
    return compiled;
  } catch {
    return null;
  }
}

/** Empty string when the rule is usable, else "empty" or "invalid-regex". */
export function customPoolRuleError(pool) {
  const rule = typeof pool?.rule === "string" ? pool.rule.trim() : "";
  if (rule === "") return "empty";
  if (pool?.matchType === "regex") {
    return compilePoolRegex(rule) === null ? "invalid-regex" : "";
  }
  return parseCustomPoolKeywords(rule).length === 0 ? "empty" : "";
}

/** Whether one normalized/custom pool rule matches a query. Never throws. */
export function customPoolMatches(query, pool) {
  const text = String(query ?? "");
  const rule = typeof pool?.rule === "string" ? pool.rule.trim() : "";
  if (rule === "") return false;
  if (pool?.matchType === "regex") {
    const compiled = compilePoolRegex(rule);
    return compiled !== null && compiled.test(text);
  }
  const keywords = parseCustomPoolKeywords(rule);
  if (keywords.length === 0) return false;
  const lower = text.toLowerCase();
  return keywords.some((keyword) => lower.includes(keyword));
}

/** First custom pool whose rule matches the query, or null. */
export function findMatchingCustomPool(query, pools) {
  for (const pool of normalizeCustomPools(pools)) {
    if (customPoolMatches(query, pool)) return pool;
  }
  return null;
}
