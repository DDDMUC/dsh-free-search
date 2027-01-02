// Wiring checks for the external engine extension point.
//
// The discovery module is asserted in assert-external-engines.mjs. This one
// covers the part that lives in lib/index.js: the id sets, the predicate swap,
// what gets registered into engineRunners, and the fact that none of it leaks
// into the default engine sets.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { ENGINE_REGISTRY } from "../lib/engine_meta.js";
const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const install = fs.readFileSync(new URL("lib/external_install.js", root), "utf8");

// 不让 apply() 的启动地区探测发真实网络请求：测试只需要确定性的默认值，
// 否则网络/代理卡住时后台 fetch 可能拖住进程退出（并行跑全量时表现为超时）。
if (!process.env.DSH_FREE_SEARCH_DEFAULT) process.env.DSH_FREE_SEARCH_DEFAULT = "bing";

const mod = await import(new URL("lib/index.js", root));
const {
  ALL_ENGINES,
  Config,
  enabledEngines,
  isKnownEngine,
  normalizeAllowedEngines,
  normalizeDisabledEngines,
  normalizeFallbackOrder,
  normalizeLanguagePool,
  routeEngines,
  setExternalEngines,
  externalEngineStatus,
} = mod;

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// ------------------------------------------------------------------ 判据
await check("the built-in catalog is untouched", async () => {
  assert.equal(ALL_ENGINES.length, ENGINE_REGISTRY.length, "ALL_ENGINES matches ENGINE_REGISTRY");
  assert.equal(new Set(ALL_ENGINES).size, ALL_ENGINES.length, "ALL_ENGINES has no duplicates");
});

await check("an unknown id is not a known engine until it is registered", async () => {
  assert.equal(isKnownEngine("webz"), false);
  assert.equal(isKnownEngine("bing"), true);
  assert.equal(isKnownEngine("auto"), false, "routing modes are not engines");
  assert.equal(isKnownEngine(undefined), false);
  assert.equal(isKnownEngine(""), false);
});

await check("setExternalEngines makes the id known, and clearing it undoes that", async () => {
  setExternalEngines([]);
  assert.equal(isKnownEngine("webz"), false);
  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: true, requiresKey: ["WEBZ_API_TOKEN"] }]);
  assert.equal(isKnownEngine("webz"), true);
  // The credential name is registered in KEY_REF_MAP, not in the engine id set:
  // an env var must never be mistaken for an engine.
  assert.equal(isKnownEngine("WEBZ_API_TOKEN"), false, "credential names are not engine ids");
  setExternalEngines([]);
  assert.equal(isKnownEngine("webz"), false, "clearing removes the id again");
});

// ------------------------------------------------------------------ 默认集合
await check("an external engine is switched on by default", async () => {
  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: true, requiresKey: ["WEBZ_API_TOKEN"] }]);
  // A legacy config with an empty allowlist derives the whitelist from ALL_ENGINES,
  // so the external id must not appear there.
  const fresh = Config({});
  assert.deepEqual(normalizeAllowedEngines([]), []);
  assert.deepEqual(normalizeDisabledEngines([]), []);
  // 装一个扩展引擎的意图就是用它：默认在链上，不用再找开关。
  assert.equal(
    enabledEngines([], [], []).includes("webz"),
    true,
    "an external engine joins the chain by default",
  );
  // 但它不进白名单默认集：白名单仍然只由内置引擎回填。
  assert.deepEqual(normalizeAllowedEngines([]), []);
  void fresh;
});

await check("an external id survives normalization once it is registered", async () => {
  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: true, requiresKey: ["WEBZ_API_TOKEN"] }]);
  assert.deepEqual(normalizeAllowedEngines(["webz", "bing", "nope"]), ["webz", "bing"], "`nope` is not an engine");
  assert.deepEqual(normalizeDisabledEngines(["webz", "nope"]), ["webz"]);
  const normalized = normalizeFallbackOrder(["webz", "bing"]);
  assert.equal(normalized[0], "webz", "the saved head is respected");
  assert.equal(normalized[1], "bing");
  assert.ok(normalized.length > 2, "the catalog fills the rest");
  assert.deepEqual(normalizeLanguagePool(["webz"], ["bing"]), ["webz"], "an explicit pool accepts it");
});

await check("the default fallback chain is unchanged", async () => {
  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: true, requiresKey: ["WEBZ_API_TOKEN"] }]);
  const chain = normalizeFallbackOrder([]);
  assert.equal(chain[0], "exa", "the default chain still starts with exa");
  // 清单里没有外部引擎：它不在内置目录里，也不会被补进来。
  assert.equal(chain.slice(0, 36).includes("webz"), false, "the built-in catalog has no external engine");
});

// ------------------------------------------------------------------ 路由
await check("auto routing keeps external engines out unless the chain names them", async () => {
  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: true, requiresKey: ["WEBZ_API_TOKEN"] }]);
  // 默认开启集不含外部引擎，所以它不会自己跑出来。
  const auto = routeEngines("anything", { disabledEngines: [], allowedEngines: ["bing", "ddg"] });
  assert.equal(auto.includes("webz"), false, "auto must not pick up an external engine by itself");

  // 链上点名 + 开关打开，才会走它。
  const custom = routeEngines("anything", { disabledEngines: [], allowedEngines: ["webz", "bing"], fallbackOrder: ["bing", "webz"], chainEnabled: ["bing", "webz"] });
  assert.equal(custom[0], "bing", "the chain order is respected");
  assert.equal(custom.includes("webz"), true, "a custom chain may contain it");
});

await check("a time-filtered route treats a time-capable external engine correctly", async () => {
  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: true, requiresKey: ["WEBZ_API_TOKEN"] }]);
  const withTime = routeEngines("anything", {
    timeRange: true,
    disabledEngines: [],
    allowedEngines: ["webz", "bing"],
    fallbackOrder: ["bing", "webz"],
    chainEnabled: ["bing", "webz"],
  });
  // bing 不在 TIME_ENGINES，webz 声明 time: true，所以 webz 排前面。
  assert.equal(withTime[0], "webz", "a time filter must prefer the time-capable engine");
  assert.equal(withTime.includes("bing"), true);

  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: false, requiresKey: [] }]);
  const noTime = routeEngines("anything", {
    timeRange: true,
    disabledEngines: [],
    allowedEngines: ["webz", "bing"],
    fallbackOrder: ["bing", "webz"],
    chainEnabled: ["bing", "webz"],
  });
  assert.notEqual(noTime[0], "webz", "a non-time engine must not lead a time-filtered route");
});

// ------------------------------------------------------------------ 状态回传
await check("describe reports the external engines with their declared shape", async () => {
  setExternalEngines([
    { id: "webz", label: { zh: "Webz.io 新闻", en: "Webz.io News" }, time: true, requiresKey: ["WEBZ_API_TOKEN"], packageName: "dsh-free-search-engine-webz", link: "https://app.webz.io" },
  ]);
  const status = externalEngineStatus();
  assert.equal(status.length, 1);
  assert.equal(status[0].id, "webz");
  assert.equal(status[0].label.en, "Webz.io News");
  assert.equal(status[0].time, true);
  assert.deepEqual(status[0].requiresKey, ["WEBZ_API_TOKEN"]);
  assert.equal(status[0].status, "ready");
});

await check("the bridge describe exposes the list", async () => {
  assert.match(index, /externalEngines: externalEngineStatus\(\)/);
});

// ------------------------------------------------------------------ 接线
await check("the predicate swap covers every engine gate", async () => {
  // These are the gates that used to hard-code ALL_ENGINES / TIME_ENGINES: an
  // external id must pass all of them. The only surviving raw uses are the two
  // helper definitions themselves; any other straggler breaks the feature.
  assert.equal((index.match(/ALL_ENGINES\.includes/g) ?? []).length, 1, "only isKnownEngine may test the constant");
  assert.equal((index.match(/TIME_ENGINES\.includes/g) ?? []).length, 1, "only isTimeEngine may test the constant");
  assert.match(index, /const isKnownEngine = \(id\) => typeof id === "string" && \(ALL_ENGINES\.includes\(id\) \|\| externalEngineIds\.has\(id\)\)/);
  assert.match(index, /const isTimeEngine = \(id\) => TIME_ENGINES\.includes\(id\) \|\| externalTimeIds\.has\(id\)/);
});

await check("discovery runs at apply time and registers a runner per engine", async () => {
  const applyBlock = index.slice(index.indexOf("function apply(ctx, config)"));
  assert.match(applyBlock, /discoverExternalEngines\(\{ profileDir, builtinIds: ALL_ENGINES \}\)/);
  assert.match(applyBlock, /engineRunners\[engine\.id\] = async \(\{ query, maxResults, timeRange, signal \}\) =>/);
  assert.match(applyBlock, /(?:void|const initialDiscover =) discover\(\);/, "discovery must not block apply");
  // Registering after keylessFirst wrapping is intentional: external engines have
  // no keyless tier, so they must not be re-wrapped.
  const keylessAt = applyBlock.indexOf("withKeylessFirst(id, () => keyFirstRunner(args), args?.signal)");
  const externalAt = applyBlock.indexOf("const registerExternalEngine");
  assert.ok(keylessAt > 0 && externalAt > keylessAt, "external registration must come after the keyless wrapper");
});

await check("the runner resolves only declared credentials and uses proxyFetch", async () => {
  const block = index.slice(index.indexOf("const registerExternalEngine"), index.indexOf("const discover = async"));
  assert.match(block, /const names = externalCredentialNames\(engine\)/);
  assert.match(block, /await resolveApiKey\(name, LEGACY_EXTERNAL_KEY_FIELDS\[name\] \?\? null\)/, "the key comes from the credential center / env, with only known legacy fields as fallback");
  assert.match(block, /fetch: proxyFetch/, "the engine gets the proxy-aware fetch, not the global one");
  assert.match(block, /throw new EngineSkip\(/);
  assert.match(block, /normalizeEngineResult\(result,/, "a bad shape must be caught before it leaves the runner");
});

// #195：`fetch: proxyFetch` 这行本身写在代码里，但 proxyFetch 可能压根没 import。
// 0.9.100 就是这样发的：每个外部引擎在 0 ms 内抛 ReferenceError，然后静默回退到
// 内置引擎，用户只看到一条 "Note: webz unavailable or failed (proxyFetch is not
// defined)"。上面那条只匹配字符串，抓不到这种「用了但没绑定的名字」。
//
// 这里真的跑一遍：造一个 profile、放一个外部引擎，让 apply() 发现它，再通过
// provider 调它。引擎返回的是 fetch 的类型——漏 import 时这条路径会抛。
await check("an external engine actually runs through the runner", async () => {
  const savedHome = process.env.DSH_HOME;
  const savedToken = process.env.SAMPLE_TOKEN;
  const savedPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  const savedArgv = process.argv.slice();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-run-"));

  try {
    process.env.DSH_HOME = tmp;
    process.env.SAMPLE_TOKEN = "test-token";
    process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";

    const profile = path.join(tmp, "profiles", "test");
    const nm = path.join(profile, "node_modules");
    fs.mkdirSync(path.join(nm, "dsh-free-search"), { recursive: true });
    fs.writeFileSync(
      path.join(nm, "dsh-free-search", "package.json"),
      JSON.stringify({ name: "dsh-free-search", version: "1.0.0" }),
    );

    const pkgDir = path.join(nm, "dsh-free-search-engine-runner-probe");
    fs.mkdirSync(path.join(pkgDir, "lib"), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({
        name: "dsh-free-search-engine-runner-probe",
        version: "1.0.0",
        dsh: { freeSearch: "./lib/entry.js" },
      }),
    );
    fs.writeFileSync(
      path.join(pkgDir, "lib", "entry.js"),
      `export const freeSearchEngine = {
        apiVersion: 1,
        id: "runner-probe",
        label: { en: "Runner probe" },
        time: false,
        requiresKey: ["SAMPLE_TOKEN"],
        async search(ctx) {
          return { sources: [{ url: "https://probe.test/1", title: "fetch=" + typeof ctx.fetch }] };
        },
      };`,
    );

    // activeProfileDir() 读 process.argv 里的 <dshHome>/profiles/<name>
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
        searchProviderId: "probe-search",
        fetchProviderId: "probe-fetch",
        registerSearchProvider(value) { provider = value; },
        registerFetchProvider() {},
      },
    };

    // 内置全禁，只留外部引擎：成功或失败都只能来自它自己。
    mod.apply(ctx, { provider: "runner-probe", cache: false, disabledEngines: ALL_ENGINES });
    // discover() 是 void discover()，等它把 runner 注册上。
    await new Promise((resolve) => setTimeout(resolve, 800));

    assert.notEqual(provider, null, "the probe provider must be registered");
    const result = await provider.search({ query: "probe", engine: "runner-probe", maxResults: 3 });
    assert.equal(
      result.sources?.[0]?.title,
      "fetch=function",
      "the external engine must receive a bound fetch (a missing import throws ReferenceError)",
    );
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    if (savedToken === undefined) delete process.env.SAMPLE_TOKEN;
    else process.env.SAMPLE_TOKEN = savedToken;
    if (savedPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
    else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedPersist;
    process.argv.length = 0;
    process.argv.push(...savedArgv);
    setExternalEngines([]);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// #222：multi_search / free_search_test 走 runEngineTest，而不是 provider.search。
// 拆包后这里漏了外部引擎分支，已安装扩展在工具里报 unknown engine。
await check("external engines run through free_search_test and multi_search (#222)", async () => {
  const savedHome = process.env.DSH_HOME;
  const savedToken = process.env.SAMPLE_TOKEN;
  const savedPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  const savedArgv = process.argv.slice();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-run-test-"));

  try {
    process.env.DSH_HOME = tmp;
    process.env.SAMPLE_TOKEN = "test-token";
    process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";

    const profile = path.join(tmp, "profiles", "test");
    const nm = path.join(profile, "node_modules");
    fs.mkdirSync(path.join(nm, "dsh-free-search"), { recursive: true });
    fs.writeFileSync(
      path.join(nm, "dsh-free-search", "package.json"),
      JSON.stringify({ name: "dsh-free-search", version: "1.0.0" }),
    );

    const pkgDir = path.join(nm, "dsh-free-search-engine-tool-probe");
    fs.mkdirSync(path.join(pkgDir, "lib"), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({
        name: "dsh-free-search-engine-tool-probe",
        version: "1.0.0",
        dsh: { freeSearch: "./lib/entry.js" },
      }),
    );
    fs.writeFileSync(
      path.join(pkgDir, "lib", "entry.js"),
      `export const freeSearchEngine = {
        apiVersion: 1,
        id: "tool-probe",
        label: { en: "Tool probe" },
        time: false,
        requiresKey: ["SAMPLE_TOKEN"],
        async search() {
          return { sources: [{ url: "https://probe.test/tool", title: "Probe hit", snippet: "probe" }] };
        },
      };`,
    );
    process.argv.push(profile);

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
      on() {
        return () => {};
      },
      get() {
        return undefined;
      },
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
        registerSearchProvider() {},
        registerFetchProvider() {},
      },
    };

    mod.apply(ctx, { provider: "tool-probe", cache: false, disabledEngines: ALL_ENGINES });
    await new Promise((resolve) => setTimeout(resolve, 800));

    const testTool = tools.get("free_search_test");
    const multiTool = tools.get("multi_search");
    assert.ok(testTool, "free_search_test must be registered");
    assert.ok(multiTool, "multi_search must be registered");

    const tested = await testTool.execute({ engines: ["tool-probe"], query: "probe" });
    assert.equal(tested.results?.[0]?.status, "ok", `free_search_test saw: ${JSON.stringify(tested)}`);
    assert.equal(tested.results[0].results, 1);

    const multi = await multiTool.execute({ query: "probe", engines: ["tool-probe"], maxResults: 3 });
    assert.equal(multi.sources?.length, 1, `multi_search saw: ${JSON.stringify(multi)}`);
    assert.equal(multi.sources[0].url, "https://probe.test/tool");
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    if (savedToken === undefined) delete process.env.SAMPLE_TOKEN;
    else process.env.SAMPLE_TOKEN = savedToken;
    if (savedPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
    else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedPersist;
    process.argv.length = 0;
    process.argv.push(...savedArgv);
    setExternalEngines([]);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("no built-in engine module is touched by the extension point", async () => {
  // The extension point must not reach into lib/engines at all.
  const ext = fs.readFileSync(new URL("lib/external_engines.js", root), "utf8");
  assert.equal(/from "\.\/engines\//.test(ext), false, "external_engines must not import an engine module");
  assert.equal(/fetchBing|proxyFetch|cooldown/i.test(ext), false, "no built-in plumbing inside the discovery module");
});

// ------------------------------------------------------------------ 端到端（假 profile）
await check("a package placed in a profile is discovered and registered", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-wire-"));
  const profile = path.join(tmp, "profile");
  const pkgDir = path.join(profile, "node_modules", "dsh-free-search-engine-sample");
  fs.mkdirSync(path.join(pkgDir, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, "package.json"),
    JSON.stringify({
      name: "dsh-free-search-engine-sample",
      version: "1.0.0",
      dsh: { freeSearch: "./lib/entry.js" },
    }),
  );
  fs.writeFileSync(
    path.join(pkgDir, "lib", "entry.js"),
    `export const freeSearchEngine = {
      apiVersion: 1, id: "sample", label: { en: "Sample" }, time: false,
      requiresKey: ["SAMPLE_TOKEN"],
      async search({ keys }) {
        // The injected context must not carry cfg or settings.
        return { sources: [{ url: "https://sample.test/1", title: String(Object.keys(keys)) }] };
      },
    };`,
  );

  const { discoverExternalEngines, normalizeEngineResult } = await import(
    new URL("lib/external_engines.js", root).href
  );
  const { engines } = await discoverExternalEngines({ profileDir: profile, builtinIds: ALL_ENGINES });
  assert.equal(engines.length, 1);
  assert.equal(engines[0].id, "sample");

  // Register it and drive it through the same normalisation the runner uses.
  setExternalEngines(engines);
  assert.equal(isKnownEngine("sample"), true);
  const result = normalizeEngineResult(
    await engines[0].search({ query: "q", maxResults: 5, timeRange: undefined, keys: { SAMPLE_TOKEN: "t" }, fetch: () => {} }),
    5,
  );
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].title, "SAMPLE_TOKEN", "the engine only sees the credential it declared");

  setExternalEngines([]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

/**
 * These two guards protect the *other* plugins in the same profile.
 *
 * Every dsh profile ships a pnpm-workspace.yaml, so pnpm treats it as a
 * workspace root. While installing one extension it judges every real
 * directory in node_modules that package.json does not declare to be an
 * orphan, and parks it under node_modules/.ignored. Real directories, not
 * symlinks — verified against pnpm 11.28.5. Other plugins shipped that way stop
 * resolving the moment somebody installs an engine, which is exactly the bug
 * that took out a power-menu helper.
 *
 * The flag that silences the parking (--ignore-workspace) also discards the
 * profile's nodeLinker, allowBuilds and minimumReleaseAgeExclude, rewriting the
 * layout for everyone. So the code snapshots what is at risk and puts it back.
 */
await check("the risky packages are identified before pnpm runs", async () => {
  // 快照必须在 spawn 之前拍——跑完再拍就看不到被挪走的那些了。
  assert.match(install, /const orphanedBefore = snapshotUndeclaredPackages\(profileDir\)/);
  const snapshotAt = install.indexOf("snapshotUndeclaredPackages(profileDir)");
  const spawnAt = install.indexOf("child = spawn(call.command");
  assert.ok(snapshotAt > 0 && spawnAt > 0, "both the snapshot and the spawn exist");
  assert.ok(snapshotAt < spawnAt, "the snapshot is taken before pnpm touches node_modules");
});

await check("undeclared real directories are restored after the job", async () => {
  // 成功和失败两条出口都要还原：pnpm 失败时也可能已经清过一遍。
  assert.match(install, /const \{ restored, failed: restoreFailed \} = restoreParkedPackages\(profileDir, orphanedBefore\)/);
  const closeAt = install.indexOf('child.on("close"');
  const restoreAt = install.indexOf("restoreParkedPackages(profileDir, orphanedBefore)");
  assert.ok(closeAt > 0 && restoreAt > closeAt, "the restore runs on the close event");

  // 还原结果要能报出来，不能悄悄吞掉：成功的和失败的都要进 job result。
  assert.match(install, /restored,/, "the job result carries what was restored");
  assert.match(install, /restoreFailed,/, "and what failed to come back");
});

await check("the snapshot only covers undeclared real directories", async () => {
  const { snapshotUndeclaredPackages, restoreParkedPackages } = await import(
    new URL("../lib/external_install.js", import.meta.url).href
  );

  const base = fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-"));
  const modulesDir = path.join(base, "node_modules");
  fs.mkdirSync(modulesDir, { recursive: true });

  const put = (name, kind) => {
    const target = path.join(modulesDir, ...name.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const src = path.join(base, "src-" + name.replace(/[@/]/g, "_"));
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, "package.json"), JSON.stringify({ name, version: "1.0.0", main: "index.js" }));
    if (kind === "dir") fs.cpSync(src, target, { recursive: true });
    else fs.symlinkSync(src, target, "junction");
  };
  put("@scope/victim", "dir");   // scoped + real directory -> at risk
  put("flat-victim", "dir");     // unscoped + real directory -> at risk
  put("linked-victim", "link");  // symlink -> pnpm leaves it alone
  put("declared-thing", "dir");  // declared -> pnpm has a record of it

  fs.writeFileSync(
    path.join(base, "package.json"),
    JSON.stringify({ name: "p", version: "1.0.0", dependencies: { "declared-thing": "1.0.0" } }),
  );

  const snapshot = snapshotUndeclaredPackages(base);
  assert.deepEqual(snapshot.sort(), ["@scope/victim", "flat-victim"], "only the undeclared real directories are at risk");

  // 模拟 pnpm 把它们挪走，再还原。
  fs.mkdirSync(path.join(modulesDir, ".ignored", "@scope"), { recursive: true });
  fs.renameSync(path.join(modulesDir, "@scope", "victim"), path.join(modulesDir, ".ignored", "@scope", "victim"));
  fs.mkdirSync(path.join(modulesDir, ".ignored"), { recursive: true });
  fs.renameSync(path.join(modulesDir, "flat-victim"), path.join(modulesDir, ".ignored", "flat-victim"));

  const { restored, failed } = restoreParkedPackages(base, snapshot);
  assert.deepEqual(restored.sort(), ["@scope/victim", "flat-victim"], "both are put back");
  assert.deepEqual(failed, [], "and none are reported as failed");
  assert.ok(fs.existsSync(path.join(modulesDir, "@scope", "victim", "package.json")), "the scoped one is back in place");
  assert.ok(fs.existsSync(path.join(modulesDir, "flat-victim", "package.json")), "the unscoped one is back in place");

  // 幂等：再跑一次什么都不该动。
  const second = restoreParkedPackages(base, snapshot);
  assert.deepEqual(second.restored, [], "a second pass is a no-op");
  assert.deepEqual(second.failed, [], "and still reports nothing failed");

  fs.rmSync(base, { recursive: true, force: true });
});

console.log(`OK: ${checks} external wiring checks passed`);
