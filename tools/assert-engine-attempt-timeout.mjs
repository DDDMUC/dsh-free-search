// Per-engine attempt timeout in the serial fallback chain.
// Offline: fake external probe engines in an isolated temp DSH_HOME.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  normalizeEngineTimeoutMs,
  effectiveAttemptTimeoutMs,
  ATTEMPT_TIMEOUT_COOLDOWN_MS,
  ENGINE_TIMEOUT_MAX_MS,
} from "../lib/search_tiers.js";
import { runWithSignalAbort } from "../lib/engine_runtime.js";
import { getSearchTrace } from "../lib/search_trace.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};
const checkAsync = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// Pure helpers
check("normalizeEngineTimeoutMs clamps positive values to 1s..60s and maps invalid/0 to auto (0)", () => {
  assert.equal(normalizeEngineTimeoutMs(0), 0);
  assert.equal(normalizeEngineTimeoutMs(undefined), 0);
  assert.equal(normalizeEngineTimeoutMs(-10), 0);
  assert.equal(normalizeEngineTimeoutMs("abc"), 0);
  assert.equal(normalizeEngineTimeoutMs(100), 1000);
  assert.equal(normalizeEngineTimeoutMs(2500), 2500);
  assert.equal(normalizeEngineTimeoutMs(999999), 60000);
  assert.equal(ENGINE_TIMEOUT_MAX_MS, 60000);
  assert.equal(ATTEMPT_TIMEOUT_COOLDOWN_MS, 60000);
});

check("effectiveAttemptTimeoutMs: auto is min(10s, half budget); explicit is capped by budget", () => {
  assert.equal(effectiveAttemptTimeoutMs({ engineTimeoutMs: 0, budgetMs: 8000 }), 4000);
  assert.equal(effectiveAttemptTimeoutMs({ engineTimeoutMs: 0, budgetMs: 15000 }), 7500);
  assert.equal(effectiveAttemptTimeoutMs({ engineTimeoutMs: 0, budgetMs: 30000 }), 10000);
  assert.equal(effectiveAttemptTimeoutMs({ engineTimeoutMs: 2000, budgetMs: 15000 }), 2000);
  assert.equal(effectiveAttemptTimeoutMs({ engineTimeoutMs: 20000, budgetMs: 15000 }), 15000);
});

await checkAsync("runWithSignalAbort rejects at abort even when inner promise never settles, and swallows late rejection", async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("cutoff")), 40);
  const inner = new Promise((_, reject) => setTimeout(() => reject(new Error("late failure")), 200));
  const started = Date.now();
  let caught = null;
  try {
    await runWithSignalAbort(() => inner, controller.signal);
  } catch (e) {
    caught = e;
  }
  assert.ok(caught, "rejects on abort");
  assert.equal(caught.message, "cutoff");
  assert.ok(Date.now() - started < 180, "does not wait for slow inner promise");
  await new Promise((r) => setTimeout(r, 220));
});

// Integration harness with isolated DSH_HOME so cooldown files never touch the real profile.
const root = new URL("..", import.meta.url);
const savedHome = process.env.DSH_HOME;
const savedPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
const savedArgv = process.argv.slice();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fs-attempt-timeout-"));

process.env.DSH_HOME = tmp;
process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";

const mod = await import(new URL("lib/index.js", root));
const { ALL_ENGINES, engineCooldowns } = mod;

function writeProbe(profile, id, source) {
  const pkgDir = path.join(profile, "node_modules", `dsh-free-search-engine-${id}`);
  fs.mkdirSync(path.join(pkgDir, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, "package.json"),
    JSON.stringify({ name: `dsh-free-search-engine-${id}`, version: "1.0.0", dsh: { freeSearch: "./lib/entry.js" } }),
  );
  fs.writeFileSync(path.join(pkgDir, "lib", "entry.js"), source);
}

const withKeepAlive = async (fn) => {
  const timer = setTimeout(() => {}, 20000);
  try { return await fn(); } finally { clearTimeout(timer); }
};

function makeHarness(config) {
  let provider = null;
  const ctx = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    get() { return undefined; },
    inject() {},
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
    cacheTtl: 0,
    disabledEngines: [...ALL_ENGINES],
    ...config,
  });
  return { getProvider: () => provider };
}

const waitFor = async (fn, timeoutMs = 10000, stepMs = 50) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error("waitFor timed out");
};

try {
  globalThis.__attemptCalls = {};
  const profile = path.join(tmp, "profiles", "attempts");
  fs.mkdirSync(path.join(profile, "node_modules", "dsh-free-search"), { recursive: true });
  fs.writeFileSync(
    path.join(profile, "node_modules", "dsh-free-search", "package.json"),
    JSON.stringify({ name: "dsh-free-search", version: "1.5.1" }),
  );

  // Ignores ctx.signal entirely and never resolves: proves outer runWithSignalAbort cuts it off.
  writeProbe(
    profile,
    "hang-probe",
    `export const freeSearchEngine = {
      apiVersion: 1, id: "hang-probe", label: { en: "Hang probe" }, time: false,
      async search() {
        globalThis.__attemptCalls["hang-probe"] = (globalThis.__attemptCalls["hang-probe"] ?? 0) + 1;
        return new Promise(() => {});
      },
    };`,
  );
  writeProbe(
    profile,
    "good-probe",
    `export const freeSearchEngine = {
      apiVersion: 1, id: "good-probe", label: { en: "Good probe" }, time: false,
      async search() {
        globalThis.__attemptCalls["good-probe"] = (globalThis.__attemptCalls["good-probe"] ?? 0) + 1;
        return { sources: [
          { url: "https://example.test/deepseek-harness-a", title: "DeepSeek Harness guide A", snippet: "deepseek harness setup and usage" },
          { url: "https://example.test/deepseek-harness-b", title: "DeepSeek Harness guide B", snippet: "deepseek harness configuration reference" },
        ] };
      },
    };`,
  );

  process.argv.push(profile);
  const baseConfig = {
    allowedEngines: ["hang-probe", "good-probe"],
    chainEnabled: ["hang-probe", "good-probe"],
    disabledEngines: [...ALL_ENGINES].filter((id) => id !== "hang-probe" && id !== "good-probe"),
    fallbackOrder: ["hang-probe", "good-probe"],
  };

  await new Promise((resolve) => setTimeout(resolve, 1000));
  engineCooldowns.clear("hang-probe");

  await checkAsync("first engine hangs (ignores signal): explicit attempt timeout falls back to next engine with cooldown", async () => {
    engineCooldowns.clear("hang-probe");
    globalThis.__attemptCalls = {};
    const harness = makeHarness({
      ...baseConfig,
      provider: "hang-probe",
      engineTimeoutMs: 1200,
      searchBudgetMs: 8000,
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const provider = harness.getProvider();
    assert.ok(provider, "provider registered");

    const started = Date.now();
    const result = await withKeepAlive(() => provider.search({ query: "deepseek harness", maxResults: 3 }));
    const elapsed = Date.now() - started;
    assert.equal(result.provider, "good-probe", "second engine serves the query");
    assert.ok(elapsed >= 1000, `did not wait for full attempt timeout (${elapsed}ms)`);
    assert.ok(elapsed < 4500, `did not burn total budget or hang forever (${elapsed}ms)`);
    const trace = getSearchTrace(result);
    assert.deepEqual(trace.fallbackChain, ["hang-probe", "good-probe"]);
    assert.equal(trace.degraded, true);
    assert.match(trace.failureReason, /hang-probe.*timed out/);
    assert.equal(engineCooldowns.isCooling("hang-probe"), true, "hung engine is in short cooldown");

    // Next call with cache off must skip the cooled hung engine immediately and NOT call it again.
    const callsBefore = globalThis.__attemptCalls["hang-probe"] ?? 0;
    const secondStarted = Date.now();
    const second = await provider.search({ query: "deepseek harness second", maxResults: 3 });
    const secondElapsed = Date.now() - secondStarted;
    assert.equal(second.provider, "good-probe");
    assert.ok(secondElapsed < 1500, `cooling skips hung engine fast (${secondElapsed}ms)`);
    assert.equal(globalThis.__attemptCalls["hang-probe"] ?? 0, callsBefore, "cooled engine was not called again");
  });

  await checkAsync("clearing cooldown restores the engine into the candidate chain", async () => {
    engineCooldowns.clear("hang-probe");
    globalThis.__attemptCalls = {};
    const harness = makeHarness({
      ...baseConfig,
      provider: "hang-probe",
      engineTimeoutMs: 900,
      searchBudgetMs: 6000,
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const provider = harness.getProvider();
    const result = await withKeepAlive(() => provider.search({ query: "deepseek harness restored", maxResults: 3 }));
    assert.equal(result.provider, "good-probe");
    assert.equal(globalThis.__attemptCalls["hang-probe"], 1, "hung engine was tried again after cooldown cleared");
    engineCooldowns.clear("hang-probe");
  });

  await checkAsync("engineTimeoutMs=0 uses auto half-budget cap and leaves budget for the fallback engine", async () => {
    engineCooldowns.clear("hang-probe");
    const harness = makeHarness({
      ...baseConfig,
      provider: "hang-probe",
      engineTimeoutMs: 0,
      searchBudgetMs: 6000,
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const provider = harness.getProvider();
    const started = Date.now();
    const result = await withKeepAlive(() => provider.search({ query: "deepseek harness auto", maxResults: 3 }));
    const elapsed = Date.now() - started;
    assert.equal(result.provider, "good-probe");
    assert.ok(elapsed >= 2500 && elapsed < 5200, `auto attempt cap is half of 6s budget (elapsed=${elapsed}ms)`);
    engineCooldowns.clear("hang-probe");
  });

  await checkAsync("total budget deadline still aborts with budget timeout message and no engine cooldown", async () => {
    engineCooldowns.clear("hang-probe");
    const harness = makeHarness({
      allowedEngines: ["hang-probe"],
      chainEnabled: ["hang-probe"],
      disabledEngines: [...ALL_ENGINES].filter((id) => id !== "hang-probe"),
      fallbackOrder: ["hang-probe"],
      provider: "hang-probe",
      engineTimeoutMs: 5000,
      searchBudgetMs: 1200,
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const provider = harness.getProvider();
    let error = null;
    const started = Date.now();
    try {
      await withKeepAlive(() => provider.search({ query: "deepseek harness budget", maxResults: 3 }));
    } catch (e) {
      error = e;
    }
    assert.ok(error, "budget timeout rejects");
    assert.match(error.message, /search timed out after 1\.2s/);
    assert.ok(Date.now() - started < 4000, "rejects near the 1.2s budget");
    assert.equal(engineCooldowns.isCooling("hang-probe"), false, "budget timeout does not cool down engine");
  });

  await checkAsync("caller abort signal cancels immediately without cooldown", async () => {
    engineCooldowns.clear("hang-probe");
    const harness = makeHarness({
      ...baseConfig,
      provider: "hang-probe",
      engineTimeoutMs: 10000,
      searchBudgetMs: 20000,
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const provider = harness.getProvider();
    const controller = new AbortController();
    let calls = 0;
    const pending = provider.search({ query: "deepseek harness abort", maxResults: 3 }, controller.signal).then(
      (v) => ({ ok: true, v }),
      (e) => ({ ok: false, e }),
    );
    await waitFor(() => {
      // request started once runner invoked — poll attempts trace via small delay fallback too
      calls += 1;
      return calls >= 2 ? true : false;
    }, 3000, 100);
    controller.abort();
    const outcome = await pending;
    assert.equal(outcome.ok, false);
    assert.match(String(outcome.e?.message ?? outcome.e), /search aborted/);
    assert.equal(engineCooldowns.isCooling("hang-probe"), false, "caller cancel is not an engine fault");
  });

  await checkAsync("fallbackOn without transient stops on attempt timeout and does not try later engines", async () => {
    engineCooldowns.clear("hang-probe");
    globalThis.__attemptCalls = {};
    const harness = makeHarness({
      ...baseConfig,
      provider: "hang-probe",
      engineTimeoutMs: 900,
      searchBudgetMs: 6000,
      fallbackOn: ["auth", "quota", "bot-wall", "invalid-response"],
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const provider = harness.getProvider();
    let error = null;
    try {
      await withKeepAlive(() => provider.search({ query: "deepseek harness stop", maxResults: 3 }));
    } catch (e) {
      error = e;
    }
    assert.ok(error, "attempt timeout stops chain when transient excluded from fallbackOn");
    assert.match(error.message, /fallbackOn/);
    assert.equal(globalThis.__attemptCalls["good-probe"] ?? 0, 0, "fallback engine not called when fallbackOn blocks transient");
    engineCooldowns.clear("hang-probe");
  });

  check("config schema, runtime attribution and settings UI (HintCard + 3 locales) wire engineTimeoutMs", () => {
    const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
    const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
    assert.match(index, /engineTimeoutMs: z\.number\(\)\.default\(0\)\.volatile\(\)/);
    assert.match(index, /effectiveAttemptTimeoutMs\(\{ engineTimeoutMs: cfg\.engineTimeoutMs, budgetMs: BUDGET_MS \}\)/);
    assert.ok(index.includes("budgetSignal.aborted || Date.now() >= deadline"), "budget timeout uses budgetSignal");
    assert.ok(index.includes("attemptSignal.aborted"), "attempt timeout branch present");
    assert.ok(index.includes("runWithSignalAbort("), "outer abort race used");
    assert.match(client, /const \[engineTimeoutSec, setEngineTimeoutSec\] = react\.useState\("0"\)/);
    assert.match(client, /path: \["engineTimeoutMs"\]/);
    assert.ok(client.includes("text: t.engineTimeoutMsHint"));
    assert.ok(client.includes("children: t.engineTimeoutMs"));
    assert.equal((client.match(/engineTimeoutMsHint:/g) ?? []).length, 3, "zh, en, ru hints present");
  });

  console.log(`OK: ${checks} engine attempt timeout checks passed`);
} finally {
  engineCooldowns.clear("hang-probe");
  process.env.DSH_HOME = savedHome;
  if (savedHome === undefined) delete process.env.DSH_HOME;
  process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedPersist ?? "1";
  if (savedPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  process.argv.splice(0, process.argv.length, ...savedArgv);
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
