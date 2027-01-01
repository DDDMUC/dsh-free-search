// Custom language pools: pure rule matching/normalization, pool routing,
// cache-key isolation, core passthrough and settings/UI wiring.
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  normalizeCustomPools,
  customPoolRuleError,
  customPoolMatches,
} from "../lib/language_pools.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const root = new URL("..", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");

await check("normalizeCustomPools trims fields, dedupes engines and fills defaults", () => {
  assert.deepEqual(
    normalizeCustomPools([
      {
        id: " ru ",
        name: " 俄语池 ",
        matchType: "REGEX",
        rule: " [\\u0400-\\u04FF] ",
        engines: [" yandex ", "bing", "bing", ""],
      },
      { name: "  ", matchType: "other", rule: " foo ", engines: null },
      "not-a-pool",
    ]),
    [
      { id: "ru", name: "俄语池", matchType: "regex", rule: "[\\u0400-\\u04FF]", engines: ["yandex", "bing"] },
      { id: "custom_pool_2", name: "自定义池 2", matchType: "keyword", rule: "foo", engines: [] },
    ]
  );
  assert.deepEqual(normalizeCustomPools(null), []);
});

await check("customPoolRuleError reports empty and invalid regex rules", () => {
  assert.equal(customPoolRuleError({ matchType: "keyword", rule: "foo, bar" }), "");
  assert.equal(customPoolRuleError({ matchType: "keyword", rule: "  " }), "empty");
  assert.equal(customPoolRuleError({ matchType: "regex", rule: "[\\u0400-\\u04FF]" }), "");
  assert.equal(customPoolRuleError({ matchType: "regex", rule: "[" }), "invalid-regex");
  assert.equal(customPoolRuleError({ matchType: "regex", rule: "" }), "empty");
});

await check("keyword and regex rules match queries case-insensitively", () => {
  assert.equal(customPoolMatches("Свежие НОВОСТИ сегодня", { matchType: "keyword", rule: "новости, 天气" }), true);
  assert.equal(customPoolMatches("今日 天气 怎么样", { matchType: "keyword", rule: "новости，天气" }), true);
  assert.equal(customPoolMatches("latest news", { matchType: "keyword", rule: "новости;weather" }), false);
  assert.equal(customPoolMatches("новости", { matchType: "keyword", rule: " , \n " }), false);
  assert.equal(customPoolMatches("Новости", { matchType: "regex", rule: "[\\u0400-\\u04FF]" }), true);
  assert.equal(customPoolMatches("Latest News", { matchType: "regex", rule: "[\\u0400-\\u04FF]" }), false);
  assert.equal(customPoolMatches("abc", { matchType: "regex", rule: "(?<bad" }), false);
});

await check("languagePool prefers matching custom pools and falls back to zh/en pools", async () => {
  const { languagePool } = await import(new URL("lib/index.js", root));
  const custom = [
    {
      id: "ru",
      name: "俄语池",
      matchType: "regex",
      rule: "[\\u0400-\\u04FF]",
      engines: ["bing", "tavily"],
    },
  ];
  const base = { zhPool: ["exa"], enPool: ["tavily"], poolPolicy: "off" };
  assert.deepEqual(languagePool("новости", { ...base, customPools: custom }), ["bing", "tavily"]);
  assert.deepEqual(languagePool("latest news", { ...base, customPools: custom }), ["tavily"]);
  assert.deepEqual(languagePool("中文", { ...base, customPools: custom }), ["exa"]);
  // A matching pool with no usable engines is skipped, not returned empty.
  assert.deepEqual(
    languagePool("новости", {
      ...base,
      customPools: [
        { ...custom[0], engines: [] },
        { id: "ru2", name: "俄语池 2", matchType: "keyword", rule: "новости", engines: ["exa"] },
      ],
    }),
    ["exa"]
  );
  // Invalid regex pools do not match and do not throw.
  assert.deepEqual(
    languagePool("новости", {
      ...base,
      customPools: [{ id: "bad", name: "bad", matchType: "regex", rule: "[", engines: ["bing"] }],
    }),
    ["tavily"]
  );
  // Explicit-only billed engines are filtered when the pool policy is off.
  assert.deepEqual(
    languagePool("俄语", {
      zhPool: ["exa"],
      enPool: ["tavily"],
      poolPolicy: "off",
      customPools: [{ id: "billed", name: "billed", matchType: "keyword", rule: "俄语", engines: ["metaso"] }],
    }),
    ["exa"]
  );
});

await check("routeEngines uses a matched custom pool as the route head", async () => {
  const { routeEngines } = await import(new URL("lib/index.js", root));
  const ordered = routeEngines("новости", {
    enabledEngines: () => ["bing", "exa", "tavily"],
    fallbackOrder: ["bing", "exa", "tavily"],
    chainEnabled: ["bing", "exa", "tavily"],
    enPool: ["tavily"],
    zhPool: ["bing"],
    customPools: [{ id: "ru", name: "ru", matchType: "keyword", rule: "новости", engines: ["exa"] }],
  });
  assert.equal(ordered[0], "exa");
  assert.deepEqual(ordered, ["exa", "bing", "tavily"]);
});

await check("buildCacheKey changes when custom pools change", async () => {
  const { buildCacheKey } = await import(new URL("lib/index.js", root));
  const base = ["q", 5, "", "auto", [], [], [], 0, 1, ["bing"], ["bing"], "off"];
  const a = { id: "ru", name: "ru", matchType: "keyword", rule: "новости", engines: ["yandex"] };
  const b = { ...a, engines: ["yandex", "bing"] };
  const keyA = buildCacheKey(...base, { customPools: [a] });
  const keyA2 = buildCacheKey(...base, { customPools: [a] });
  const keyB = buildCacheKey(...base, { customPools: [b] });
  const keyNone = buildCacheKey(...base, {});
  assert.equal(keyA, keyA2);
  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, keyNone);
});

await check("planSearchChain passes customPools to routeEngines", async () => {
  const { planSearchChain } = await import(new URL("packages/core/src/search_plan.js", root));
  const custom = [{ id: "ru", name: "ru", matchType: "keyword", rule: "новости", engines: ["yandex"] }];
  let seen = null;
  const plan = planSearchChain({
    query: "новости",
    preferred: "auto",
    customPools: custom,
    routeEngines: (query, options) => {
      seen = options.customPools;
      return ["bing"];
    },
    enabledEngines: () => ["bing"],
  });
  assert.deepEqual(seen, custom);
  assert.deepEqual(plan.chain, ["bing"]);
});

await check("server wiring reads customPools in schema, routing, cache key and multi search", () => {
  const server = read("src/server/index.js");
  const config = read("src/server/config.js");
  assert.match(server, /customPools:\s*z\.array\(z\.object\(/);
  assert.match(server, /customPools:\s*cfg\.customPools/);
  assert.match(config, /function languagePool\(query,\s*\{[^}]*customPools/);
  assert.match(config, /function routeEngines\(query,\s*\{[^}]*customPools/);
  assert.match(config, /const routeHead = languagePool\(query,\s*\{[^}]*customPools/);
  assert.match(config, /customPools/);
  assert.match(server, /languagePool\(q,\s*\{[\s\S]{0,400}customPools:/);
  assert.match(server, /routeEngines\(q,\s*\{[\s\S]{0,700}customPools:/);
});

await check("settings UI creates, edits, validates and saves custom pools", () => {
  const client = read("src/client/settings.js");
  const built = read("lib/client.js");
  const i18n = read("src/client/i18n.js");
  assert.match(client, /import\s*\{[^}]*normalizeCustomPools[^}]*customPoolRuleError[^}]*\}\s*from\s*"\.\.\/\.\.\/lib\/language_pools\.js"/);
  assert.match(client, /const \[customPools, setCustomPools\] = react\.useState\(\[\]\)/);
  assert.match(client, /setCustomPools\(normalizeCustomPools\(v\.customPools\)\)/);
  assert.match(client, /path: \["customPools"\],\s*value:\s*normalizeCustomPools\(customPools\)/);
  assert.match(client, /const addCustomPool = \(\) =>/);
  assert.match(client, /const updateCustomPool = \(/);
  assert.match(client, /const removeCustomPool = \(/);
  assert.match(client, /const moveCustomPoolTo = \(/);
  assert.match(client, /customPoolRuleError\(pool\)/);
  assert.match(client, /t\.customPoolsLabel/);
  assert.match(client, /t\.customPoolAdd/);
  assert.match(built, /customPools/);
  for (const key of ["customPoolsLabel", "customPoolsHint", "customPoolAdd", "customPoolDefaultName", "customPoolNamePlaceholder", "customPoolMatchKeyword", "customPoolMatchRegex", "customPoolKeywordPlaceholder", "customPoolRegexPlaceholder", "customPoolKeywordHint", "customPoolRegexHint", "customPoolInvalidRegex", "customPoolInvalidRegexSave"]) {
    assert.equal((i18n.match(new RegExp(`\\b${key}:`, "g")) ?? []).length, 3, `${key} must exist in zh/en/ru`);
  }
  for (const removed of ["customPoolsEmpty", "customPoolRuleEmpty", "customPoolEngineEmpty"]) {
    assert.equal((i18n.match(new RegExp(`\\b${removed}:`, "g")) ?? []).length, 0, `${removed} must stay removed`);
    assert.equal(built.includes(removed), false, `${removed} must not be rendered`);
  }
});

console.log(`OK: ${checks} custom language pool checks passed`);
