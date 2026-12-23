// #199 回归：缓存命中不能崩，也不能重新跑引擎。
//
// 1.0.0 - 1.0.2 上 `searchOnce()` 的命中分支引用了 `search()` 里的局部变量
// `activity`，那是 ESM 严格模式下的 ReferenceError —— 同一个问题问第二遍就报错。
// 线上没有任何一条断言连续调两次 provider.search，所以这个分支一直没人走。
//
// 这里用外部引擎的接缝造一个离线引擎：它数自己跑了几次，两次调用之间不能增加。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = new URL("..", import.meta.url);
const mod = await import(new URL("lib/index.js", root));
const { ALL_ENGINES } = mod;

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const savedHome = process.env.DSH_HOME;
const savedPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
const savedArgv = process.argv.slice();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fs-cache-"));

try {
  process.env.DSH_HOME = tmp;
  process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";

  const profile = path.join(tmp, "profiles", "cache");
  const nm = path.join(profile, "node_modules");
  fs.mkdirSync(path.join(nm, "dsh-free-search"), { recursive: true });
  fs.writeFileSync(path.join(nm, "dsh-free-search", "package.json"), JSON.stringify({ name: "dsh-free-search", version: "1.0.2" }));

  const pkgDir = path.join(nm, "dsh-free-search-engine-cache-probe");
  fs.mkdirSync(path.join(pkgDir, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, "package.json"),
    JSON.stringify({ name: "dsh-free-search-engine-cache-probe", version: "1.0.0", dsh: { freeSearch: "./lib/entry.js" } }),
  );
  fs.writeFileSync(
    path.join(pkgDir, "lib", "entry.js"),
    `export const freeSearchEngine = {
      apiVersion: 1,
      id: "cache-probe",
      label: { en: "Cache probe" },
      time: false,
      async search() {
        globalThis.__cacheProbeCalls = (globalThis.__cacheProbeCalls ?? 0) + 1;
        return { sources: [{ url: "https://cache.test/" + globalThis.__cacheProbeCalls, title: "hit " + globalThis.__cacheProbeCalls }] };
      },
    };`,
  );
  process.argv.push(profile);

  let provider = null;
  const ctx = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    get() { return undefined; },
    inject() {},
    effect() { return () => {}; },
    on() { return () => {}; },
    slots: { register: () => () => {}, inject: (n, fn) => { fn(); return () => {}; } },
    web: {
      searchProviderId: "cache-probe-search",
      fetchProviderId: "cache-probe-fetch",
      registerSearchProvider(value) { provider = value; },
      registerFetchProvider() {},
    },
  };

  globalThis.__cacheProbeCalls = 0;
  const config = {
    provider: "cache-probe",
    cache: true,
    cacheTtl: 5,
    disabledEngines: ALL_ENGINES,
  };
  mod.apply(ctx, config);
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.notEqual(provider, null, "the probe provider must register");

  await check("the first call runs the engine and is not a hit", async () => {
    const first = await provider.search({ query: "cache-hit probe", maxResults: 3 });
    assert.equal(first.sources?.length, 1);
    assert.notEqual(first._cache, "hit", "a cold call must not claim a cache hit");
    assert.equal(globalThis.__cacheProbeCalls, 1);
  });

  await check("a repeated call is served from cache without throwing (#199)", async () => {
    // 1.0.2：这一行抛 `ReferenceError: activity is not defined`。
    const second = await provider.search({ query: "cache-hit probe", maxResults: 3 });
    assert.equal(second._cache, "hit", "the second identical call must hit the cache");
    assert.equal(second.sources?.[0]?.url, "https://cache.test/1", "and return the cached payload");
    assert.equal(globalThis.__cacheProbeCalls, 1, "the engine must not run again");
  });

  await check("a different query is a miss again", async () => {
    const third = await provider.search({ query: "cache-hit probe 2", maxResults: 3 });
    assert.notEqual(third._cache, "hit");
    assert.equal(globalThis.__cacheProbeCalls, 2);
  });

  await check("the cache key covers budget, result ceiling, and result-changing settings", async () => {
    const { buildCacheKey } = mod;
    const base = ["q", 5, "", "auto", [], [], [], 0, 1, [], [], "off"];
    const baseKey = buildCacheKey(...base);
    assert.notEqual(baseKey, buildCacheKey(...base, { searchBudgetMs: 1000 }));
    assert.notEqual(baseKey, buildCacheKey(...base, { multiMaxResults: 10 }));
    assert.notEqual(baseKey, buildCacheKey(...base, { fallbackOn: ["quota"] }));
    assert.notEqual(baseKey, buildCacheKey(...base, { keylessFirst: false }));
    assert.notEqual(baseKey, buildCacheKey(...base, { engineAccessPolicy: { exa: "authOnly" } }));
    assert.notEqual(baseKey, buildCacheKey(...base, { quotaKeyFailover: false }));
    assert.notEqual(baseKey, buildCacheKey(...base, { lang: "ja" }));
    assert.notEqual(baseKey, buildCacheKey(...base, { bingMarket: "ja-JP" }));
    assert.notEqual(baseKey, buildCacheKey(...base, { safeSearch: "strict" }));
    assert.equal(
      buildCacheKey(...base, { engineAccessPolicy: { exa: "authOnly" } }),
      buildCacheKey(...base, { engineAccessPolicy: { exa: "authOnly" } }),
      "the same settings must produce the same key",
    );
  });

  await check("changing budget or result ceiling invalidates an existing cache entry", async () => {
    const before = globalThis.__cacheProbeCalls;
    config.multiMaxResults = 1;
    const afterCeiling = await provider.search({ query: "cache-hit probe", maxResults: 3 });
    assert.notEqual(afterCeiling._cache, "hit", "changing multiMaxResults must miss the old cache entry");
    assert.equal(globalThis.__cacheProbeCalls, before + 1);

    config.searchBudgetMs = 5000;
    const afterBudget = await provider.search({ query: "cache-hit probe", maxResults: 3 });
    assert.notEqual(afterBudget._cache, "hit", "changing searchBudgetMs must miss the old cache entry");
    assert.equal(globalThis.__cacheProbeCalls, before + 2);

    config.safeSearch = "strict";
    const afterSafeSearch = await provider.search({ query: "cache-hit probe", maxResults: 3 });
    assert.notEqual(afterSafeSearch._cache, "hit", "changing a result-changing setting must miss the old cache entry");
    assert.equal(globalThis.__cacheProbeCalls, before + 3);

    const repeated = await provider.search({ query: "cache-hit probe", maxResults: 3 });
    assert.equal(repeated._cache, "hit", "an unchanged configuration must still hit the new cache entry");
    assert.equal(globalThis.__cacheProbeCalls, before + 3);
  });

  await check("the hit path still attributes the engine to the activity record", async () => {
    const activity = await import(new URL("lib/activity.js", root));
    // 命中分支会给面板补一条引擎记录；这里只要它不抛、且记录里能看见缓存。
    const history = activity.snapshot("").history;
    const hits = history.filter((entry) => entry.cache === "hit");
    assert.ok(hits.length >= 1, "the cache hit must leave a record");
    const engines = hits[0].engines ?? [];
    assert.ok(engines.length >= 1, "and name the engine that produced the cached result");
    assert.equal(engines[0].cached, true, "marked as cached, not as a fresh engine run");
  });
} finally {
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  if (savedPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedPersist;
  process.argv.length = 0;
  process.argv.push(...savedArgv);
  delete globalThis.__cacheProbeCalls;
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`OK: ${checks} search cache checks passed`);
