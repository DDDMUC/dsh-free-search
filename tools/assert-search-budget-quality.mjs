// Search budget + result quality gate + observability meta.
// Offline: external engine probes are fake packages in a temp profile.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  PROFILE_BUDGET_MS,
  DEFAULT_SEARCH_BUDGET_MS,
  normalizeSearchBudgetMs,
  effectiveSearchBudgetMs,
} from "../lib/multi_policy.js";
import { assessResultQuality, queryTerms, QUALITY_LIMITS } from "../lib/result_quality.js";
import { getSearchTrace, observabilityMeta } from "../lib/search_trace.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};
const checkAsync = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

// ---------- A. 搜索总预算 ----------
check("profile defaults: fast 8s / balanced 15s / deep 30s / off 30s", () => {
  assert.equal(PROFILE_BUDGET_MS.fast, 8000);
  assert.equal(PROFILE_BUDGET_MS.balanced, 15000);
  assert.equal(PROFILE_BUDGET_MS.deep, 30000);
  assert.equal(PROFILE_BUDGET_MS.off, DEFAULT_SEARCH_BUDGET_MS);
  assert.equal(effectiveSearchBudgetMs({ searchBudgetMs: 0, searchProfile: "fast" }), 8000);
  assert.equal(effectiveSearchBudgetMs({ searchBudgetMs: 0, searchProfile: "balanced" }), 15000);
  assert.equal(effectiveSearchBudgetMs({ searchBudgetMs: 0, searchProfile: "deep" }), 30000);
  assert.equal(effectiveSearchBudgetMs({ searchBudgetMs: 0, searchProfile: "off" }), 30000);
  assert.equal(effectiveSearchBudgetMs({ searchBudgetMs: 0, searchProfile: "bogus" }), 30000);
});

check("explicit searchBudgetMs overrides profile; invalid values fall back to auto", () => {
  assert.equal(normalizeSearchBudgetMs(0), 0);
  assert.equal(normalizeSearchBudgetMs(-5), 0);
  assert.equal(normalizeSearchBudgetMs(Number.NaN), 0);
  assert.equal(normalizeSearchBudgetMs(""), 0);
  assert.equal(normalizeSearchBudgetMs(500), 1000);
  assert.equal(normalizeSearchBudgetMs(5000), 5000);
  assert.equal(normalizeSearchBudgetMs(999999), 120000);
  assert.equal(effectiveSearchBudgetMs({ searchBudgetMs: 5000, searchProfile: "fast" }), 5000);
  assert.equal(effectiveSearchBudgetMs({ searchBudgetMs: 0, searchProfile: "fast" }), 8000);
});

check("Config and settings UI expose searchBudgetMs", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(index, /searchBudgetMs: z\.number\(\)\.default\(0\)\.volatile\(\)/);
  assert.match(index, /effectiveSearchBudgetMs\(\{ searchBudgetMs: cfg\.searchBudgetMs, searchProfile: cfg\.searchProfile \}\)/);
  assert.match(index, /const multiBudgetMs = effectiveSearchBudgetMs\(/);
  assert.match(client, /const \[searchBudgetSec, setSearchBudgetSec\] = react\.useState\("0"\)/);
  assert.match(client, /path: \["searchBudgetMs"\],/);
  assert.match(client, /normalizeSearchBudgetMs\(Math\.round\(sec \* 1000\)\)/);
  assert.match(client, /max: SEARCH_BUDGET_MAX_MS \/ 1000/);
  assert.match(client, /step: SEARCH_BUDGET_STEP_MS \/ 1000/);
  assert.match(client, /text: t\.searchBudgetMsHint\(SEARCH_TIERS, SEARCH_BUDGET_MIN_MS, SEARCH_BUDGET_MAX_MS, SEARCH_BUDGET_STEP_MS\)/);
});

// ---------- B. 质量评估纯函数 ----------
check("queryTerms splits Latin words, skips stopwords, and bigrams CJK", () => {
  const en = queryTerms("How to use DeepSeek-Harness for AI");
  assert.ok(en.includes("deepseek") && en.includes("harness"));
  assert.equal(en.includes("how"), false);
  assert.equal(en.includes("to"), false);
  const zh = queryTerms("人工智能");
  assert.deepEqual(zh, ["人工", "工智", "智能"]);
  assert.deepEqual(queryTerms("q"), []);
});

check("empty results are low confidence", () => {
  const q = assessResultQuality({ query: "deepseek harness", sources: [] });
  assert.equal(q.level, "low");
  assert.equal(q.lowConfidence, true);
  assert.deepEqual(q.reasons, ["empty"]);
});

check("low relevance is low confidence; matching results are not", () => {
  const bad = assessResultQuality({
    query: "deepseek harness release",
    sources: [{ url: "https://cooking.test/pasta", title: "Easy pasta recipe", snippet: "boil water" }],
  });
  assert.equal(bad.level, "low");
  assert.ok(bad.reasons.includes("low-relevance"));
  const good = assessResultQuality({
    query: "deepseek harness release",
    sources: [{ url: "https://deepseek.test/harness", title: "DeepSeek Harness release", snippet: "release notes" }],
  });
  assert.equal(good.lowConfidence, false);
  assert.equal(good.level, "medium", "single source is medium, not low");
  assert.ok(good.reasons.includes("single-source"));
});

check("highly duplicate results are low confidence", () => {
  const q = assessResultQuality({
    query: "deepseek harness",
    sources: [
      { url: "https://deepseek.test/a", title: "DeepSeek Harness a" },
      { url: "https://deepseek.test/a?utm_source=x", title: "DeepSeek Harness b" },
      { url: "https://deepseek.test/a", title: "DeepSeek Harness c" },
    ],
  });
  assert.equal(q.level, "low");
  assert.ok(q.reasons.includes("duplicate"));
  assert.equal(QUALITY_LIMITS.DUPLICATE_MIN_SOURCES, 3);
});

check("obvious spam domains are low confidence only when every result is spam", () => {
  const allSpam = assessResultQuality({
    query: "casino",
    sources: [
      { url: "https://casino.top/1", title: "casino bonus" },
      { url: "https://spam.casino.top/2", title: "casino prize" },
    ],
  });
  assert.equal(allSpam.level, "low");
  assert.ok(allSpam.reasons.includes("spam"));
  const mixed = assessResultQuality({
    query: "casino",
    sources: [
      { url: "https://casino.top/1", title: "casino bonus" },
      { url: "https://news.test/casino", title: "casino news" },
    ],
  });
  assert.equal(mixed.lowConfidence, false);
});

// ---------- C. 集成：外部引擎探针 ----------
const root = new URL("..", import.meta.url);
const mod = await import(new URL("lib/index.js", root));
const { ALL_ENGINES } = mod;
const savedHome = process.env.DSH_HOME;
const savedPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
const savedArgv = process.argv.slice();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fs-budget-quality-"));

function writeProbe(profile, id, source) {
  const pkgDir = path.join(profile, "node_modules", `dsh-free-search-engine-${id}`);
  fs.mkdirSync(path.join(pkgDir, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, "package.json"),
    JSON.stringify({ name: `dsh-free-search-engine-${id}`, version: "1.0.0", dsh: { freeSearch: "./lib/entry.js" } }),
  );
  fs.writeFileSync(path.join(pkgDir, "lib", "entry.js"), source);
}

function makeHarness(config, { captureTools = false } = {}) {
  let provider = null;
  const tools = new Map();
  const toolScope = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition);
        return () => {
          if (tools.get(definition.name) === definition) tools.delete(definition.name);
        };
      },
    },
    effect(fn) {
      const dispose = fn();
      return typeof dispose === "function" ? dispose : () => {};
    },
    on() { return () => {}; },
    get() { return undefined; },
  };
  const ctx = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    get() { return undefined; },
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes("tools")) callback(toolScope);
    },
    effect() { return () => {}; },
    on() { return () => {}; },
    slots: { register: () => () => {}, inject: (n, fn) => { fn(); return () => {}; } },
    web: {
      searchProviderId: "probe-search",
      fetchProviderId: "probe-fetch",
      registerSearchProvider(value) { provider = value; },
      registerFetchProvider() {},
    },
  };
  mod.apply(ctx, {
    cache: false,
    disabledEngines: ALL_ENGINES,
    ...config,
  });
  return { getProvider: () => provider, tools, captureTools };
}

try {
  process.env.DSH_HOME = tmp;
  process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";
  globalThis.__fqCalls = {};
  const profile = path.join(tmp, "profiles", "quality");
  const nm = path.join(profile, "node_modules");
  fs.mkdirSync(path.join(nm, "dsh-free-search"), { recursive: true });
  fs.writeFileSync(
    path.join(nm, "dsh-free-search", "package.json"),
    JSON.stringify({ name: "dsh-free-search", version: "1.3.4" }),
  );
  writeProbe(
    profile,
    "low-probe",
    `export const freeSearchEngine = {
      apiVersion: 1, id: "low-probe", label: { en: "Low probe" }, time: false,
      async search() {
        globalThis.__fqCalls["low-probe"] = (globalThis.__fqCalls["low-probe"] ?? 0) + 1;
        return { sources: [{ url: "https://cooking.test/pasta", title: "Easy pasta recipe", snippet: "boil water" }] };
      },
    };`,
  );
  writeProbe(
    profile,
    "good-probe",
    `export const freeSearchEngine = {
      apiVersion: 1, id: "good-probe", label: { en: "Good probe" }, time: false,
      async search() {
        globalThis.__fqCalls["good-probe"] = (globalThis.__fqCalls["good-probe"] ?? 0) + 1;
        return { sources: [{ url: "https://deepseek.test/harness", title: "DeepSeek Harness guide", snippet: "deepseek harness setup and usage" }] };
      },
    };`,
  );
  writeProbe(
    profile,
    "slow-probe",
    `export const freeSearchEngine = {
      apiVersion: 1, id: "slow-probe", label: { en: "Slow probe" }, time: false,
      async search(ctx) {
        globalThis.__fqCalls["slow-probe"] = (globalThis.__fqCalls["slow-probe"] ?? 0) + 1;
        return await new Promise((resolve, reject) => {
          const abort = () => {
            globalThis.__fqAborted["slow-probe"] = true;
            reject(new Error("aborted"));
          };
          globalThis.__fqAborted = globalThis.__fqAborted ?? {};
          if (ctx.signal?.aborted) { abort(); return; }
          ctx.signal?.addEventListener("abort", abort, { once: true });
        });
      },
    };`,
  );
  process.argv.push(profile);

  // 1) low-quality first engine -> next candidate wins; metadata records the chain.
  const harness = makeHarness({
    provider: "low-probe",
    cache: true,
    cacheTtl: 5,
    disabledEngines: [...ALL_ENGINES],
    allowedEngines: ["low-probe", "good-probe"],
    fallbackOrder: ["low-probe", "good-probe"],
  });
  await new Promise((resolve) => setTimeout(resolve, 900));
  const provider = harness.getProvider();
  assert.notEqual(provider, null, "provider must register");

  await checkAsync("low-confidence results fall through to the next engine within budget", async () => {
    globalThis.__fqCalls = {};
    const result = await provider.search({ query: "deepseek harness", maxResults: 3 });
    assert.equal(result.provider, "good-probe");
    assert.equal(result.sources?.[0]?.url, "https://deepseek.test/harness");
    assert.equal(globalThis.__fqCalls["low-probe"], 1);
    assert.equal(globalThis.__fqCalls["good-probe"], 1);
    const trace = getSearchTrace(result);
    assert.ok(trace, "trace must be attached");
    assert.equal(trace.engineUsed, "good-probe");
    assert.equal(trace.degraded, true);
    assert.deepEqual(trace.fallbackChain, ["low-probe", "good-probe"]);
    assert.match(trace.failureReason, /low-probe.*low-confidence/);
    assert.ok(trace.latencyMs >= 0);
    assert.equal(trace.resultCount, 1);
    assert.ok(trace.quality && trace.quality.level !== "low");

    const second = await provider.search({ query: "deepseek harness", maxResults: 3 });
    assert.equal(second._cache, "hit", "good result should be cached");
    assert.equal(globalThis.__fqCalls["good-probe"], 1, "cache hit does not rerun engine");
  });

  await checkAsync("advanced_search exposes observability meta and quality", async () => {
    const toolsHarness = makeHarness(
      {
        provider: "good-probe",
        cache: false,
        disabledEngines: [...ALL_ENGINES],
        allowedEngines: ["good-probe"],
      },
      { captureTools: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 900));
    const advanced = toolsHarness.tools.get("advanced_search");
    assert.ok(advanced, "advanced_search must be registered");
    const value = await advanced.execute({ query: "deepseek harness", maxResults: 3 });
    assert.equal(value.provider, "good-probe");
    assert.equal(value.meta.engineUsed, "good-probe");
    assert.equal(typeof value.meta.latencyMs, "number");
    assert.equal(typeof value.meta.degraded, "boolean");
    assert.deepEqual(value.meta.fallbackChain, ["good-probe"]);
    assert.equal(value.meta.resultCount, 1);
    assert.ok(value.meta.quality && typeof value.meta.quality.level === "string");
    assert.deepEqual(Object.keys(observabilityMeta(getSearchTrace(value))), []);
    assert.equal(value.meta.failureReason, undefined, "lossless JSON: absent fields must be omitted");
  });

  await checkAsync("multi_search exposes observability meta", async () => {
    const toolsHarness = makeHarness(
      {
        provider: "good-probe",
        cache: false,
        disabledEngines: [...ALL_ENGINES],
        allowedEngines: ["good-probe"],
      },
      { captureTools: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 900));
    const multiTool = toolsHarness.tools.get("multi_search");
    assert.ok(multiTool, "multi_search must be registered");
    const value = await multiTool.execute({ query: "deepseek harness", engines: ["good-probe"], maxResults: 3 });
    assert.equal(value.provider, "multi_search");
    assert.equal(value.meta.engineUsed, "multi_search");
    assert.deepEqual(value.meta.fallbackChain, ["good-probe"]);
    assert.equal(value.meta.resultCount, 1);
    assert.equal(typeof value.meta.latencyMs, "number");
    assert.equal(typeof value.meta.degraded, "boolean");
    assert.ok(value.meta.quality && typeof value.meta.quality.level === "string");
    // #235：内部追踪 Symbol 不能出现在工具输出里。之前对象展开会把它复制进来，
    // 宿主因此以非 lossless JSON 拒绝整条结果。
    assert.deepEqual(Object.getOwnPropertySymbols(value), [], "multi_search output must not expose internal trace symbols");
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value, "multi_search output must round-trip as lossless JSON");
  });

  await checkAsync("low-confidence-only results are returned but never cached", async () => {
    const lowHarness = makeHarness({
      provider: "low-probe",
      cache: true,
      cacheTtl: 5,
      disabledEngines: [...ALL_ENGINES],
      allowedEngines: ["low-probe"],
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    globalThis.__fqCalls = {};
    const lowProvider = lowHarness.getProvider();
    const first = await lowProvider.search({ query: "deepseek harness", maxResults: 3 });
    const second = await lowProvider.search({ query: "deepseek harness", maxResults: 3 });
    assert.equal(globalThis.__fqCalls["low-probe"], 2, "low-confidence result must not be cached");
    assert.notEqual(second._cache, "hit");
    assert.equal(first.sources?.[0]?.url, "https://cooking.test/pasta");
    assert.match(String(first.content ?? ""), /low-confidence/);
    const trace = getSearchTrace(first);
    assert.equal(trace.engineUsed, "low-probe");
    assert.equal(trace.degraded, true);
    assert.equal(trace.quality.level, "low");
    assert.ok(trace.quality.reasons.includes("low-relevance"));
  });

  await checkAsync("per-engine attempt timeout fires early with cooldown when only one engine is configured", async () => {
    mod.engineCooldowns.clear("slow-probe");
    const budgetHarness = makeHarness({
      provider: "slow-probe",
      cache: false,
      searchBudgetMs: 1000,
      disabledEngines: [...ALL_ENGINES],
      allowedEngines: ["slow-probe"],
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const slowProvider = budgetHarness.getProvider();
    const started = Date.now();
    let error = null;
    const keepAlive = setTimeout(() => {}, 5000);
    try {
      try {
        await slowProvider.search({ query: "deepseek harness", maxResults: 3 });
      } catch (caught) {
        error = caught;
      }
    } finally {
      clearTimeout(keepAlive);
    }
    const elapsed = Date.now() - started;
    assert.ok(error, "slow engine must time out");
    assert.match(error.message, /slow-probe timed out after 0\.5s/);
    assert.ok(elapsed >= 350, `timed out too early (${elapsed}ms)`);
    assert.ok(elapsed < 3000, `attempt budget overrun (${elapsed}ms)`);
    assert.equal(mod.engineCooldowns.isCooling("slow-probe"), true, "attempt timeout records an engine cooldown");
    mod.engineCooldowns.clear("slow-probe");
  });

  await checkAsync("searchBudgetMs still reports total budget timeout without engine cooldown when deadline is hit", async () => {
    mod.engineCooldowns.clear("slow-probe");
    const budgetHarness = makeHarness({
      provider: "slow-probe",
      cache: false,
      searchBudgetMs: 1000,
      engineTimeoutMs: 5000,
      disabledEngines: [...ALL_ENGINES],
      allowedEngines: ["slow-probe"],
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const slowProvider = budgetHarness.getProvider();
    const started = Date.now();
    let error = null;
    const keepAlive = setTimeout(() => {}, 5000);
    try {
      try {
        await slowProvider.search({ query: "deepseek harness", maxResults: 3 });
      } catch (caught) {
        error = caught;
      }
    } finally {
      clearTimeout(keepAlive);
    }
    const elapsed = Date.now() - started;
    assert.ok(error, "engine must time out at budget deadline");
    assert.match(error.message, /search timed out after 1s/);
    assert.ok(elapsed >= 800, `budget timed out too early (${elapsed}ms)`);
    assert.ok(elapsed < 4000, `budget overrun (${elapsed}ms)`);
    assert.equal(mod.engineCooldowns.isCooling("slow-probe"), false, "total budget timeout must not cool down the engine");
    mod.engineCooldowns.clear("slow-probe");
  });

  await checkAsync("multi budget aborts outstanding engines and keeps partial results", async () => {
    globalThis.__fqCalls = {};
    globalThis.__fqAborted = {};
    const multiHarness = makeHarness(
      {
        provider: "good-probe",
        cache: false,
        searchBudgetMs: 1000,
        disabledEngines: [...ALL_ENGINES],
        allowedEngines: ["good-probe", "slow-probe"],
      },
      { captureTools: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 900));
    const multiTool = multiHarness.tools.get("multi_search");
    assert.ok(multiTool, "multi_search must be registered");
    const started = Date.now();
    const value = await multiTool.execute({
      query: "deepseek harness",
      engines: ["good-probe", "slow-probe"],
      maxResults: 3,
    });
    const elapsed = Date.now() - started;
    assert.equal(value.provider, "multi_search");
    assert.ok(
      value.sources?.some((source) => source.url === "https://deepseek.test/harness"),
      "partial results from engines that answered must be kept",
    );
    assert.match(String(value.content ?? ""), /slow-probe.*timeout/i);
    assert.ok(elapsed >= 800, `multi budget fired too early (${elapsed}ms)`);
    assert.ok(elapsed < 3500, `multi budget overrun (${elapsed}ms)`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(
      globalThis.__fqAborted["slow-probe"],
      true,
      "hitting the multi budget must abort the outstanding engine request",
    );
  });

  await checkAsync("caller abort cancels an in-flight multi search promptly", async () => {
    globalThis.__fqAborted = {};
    const cancelHarness = makeHarness({
      provider: "multi",
      cache: false,
      searchBudgetMs: 1500,
      zhPool: ["bing"],
      enPool: ["bing"],
      disabledEngines: [...ALL_ENGINES],
      allowedEngines: ["bing"],
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const cancelProvider = cancelHarness.getProvider();
    assert.notEqual(cancelProvider, null, "provider must register");
    const originalFetch = globalThis.fetch;
    let bingCalls = 0;
    globalThis.fetch = async (url, init = {}) => {
      if (!/bing\.com/.test(String(url))) return await originalFetch(url, init);
      bingCalls += 1;
      return await new Promise((resolve, reject) => {
        const abort = () => {
          globalThis.__fqAborted["bing-stub"] = true;
          reject(new Error("aborted"));
        };
        if (init.signal?.aborted) {
          abort();
          return;
        }
        init.signal?.addEventListener("abort", abort, { once: true });
      });
    };
    try {
      const controller = new AbortController();
      const started = Date.now();
      const pending = cancelProvider.search({ query: "deepseek harness", maxResults: 3 }, controller.signal);
      setTimeout(() => controller.abort(), 150);
      let error = null;
      try {
        await pending;
      } catch (caught) {
        error = caught;
      }
      const elapsed = Date.now() - started;
      assert.equal(bingCalls, 1, "the multi search must actually be in flight");
      assert.ok(error, "an aborted multi search must reject instead of returning partial results");
      assert.match(String(error.message), /abort/i);
      assert.ok(elapsed < 1000, `caller abort was not prompt (${elapsed}ms)`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(
        globalThis.__fqAborted["bing-stub"],
        true,
        "caller abort must reach the in-flight engine request",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
} finally {
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  if (savedPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedPersist;
  process.argv.length = 0;
  process.argv.push(...savedArgv);
  delete globalThis.__fqCalls;
  delete globalThis.__fqAborted;
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`OK: ${checks} search budget & quality checks passed`);
