// Provider takeover + registration idempotence across DSH web APIs. No network or API key.
// Node >= 20: node tools/assert-provider-takeover.mjs
import assert from "node:assert/strict";
import fs from "node:fs";

// 本脚本会 import 真实 lib/index.js 并真的跑 provider.search，活动记录会落盘。
// 关掉落盘，否则跑一次断言就污染用户真实的历史。
process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";

const { apply, ALL_ENGINES } = await import("../lib/index.js");
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log(`  ok  ${name}`); };
const checkAsync = async (name, fn) => { await fn(); checks++; console.log(`  ok  ${name}`); };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const baseConfig = () => ({
  provider: "bing",
  cache: false,
  disabledEngines: ALL_ENGINES.filter((engine) => engine !== "bing" && engine !== "ddg"),
});

function makeCtx({ searchProvider, fetchProvider, hasConfigRefs = false, duplicateRegisters = false, describeValue = null, describeUid = null } = {}) {
  const mutations = [];
  const registrations = { search: 0, fetch: 0 };
  const handlers = {};
  const described = { value: describeValue, uid: describeUid };
  const settings = {
    mutate: async (ns, ops) => { mutations.push({ ns, ops }); },
    configure() {},
    describe: () => (described.value === null ? [] : [{ ns: "web", value: described.value, schema: { uid: described.uid } }]),
  };
  const duplicate = (what) => Object.assign(new Error(`a web provider with id "${what}" is already registered`), { code: "WEB_DUPLICATE_PROVIDER" });
  const web = {
    registerSearchProvider() {
      registrations.search++;
      if (duplicateRegisters) throw duplicate("ddg");
    },
    registerFetchProvider() {
      registrations.fetch++;
      if (duplicateRegisters) throw duplicate("fs-quality-fetch");
    },
  };
  if (hasConfigRefs) {
    web.config = {};
    if (searchProvider !== undefined) web.config.searchProvider = { get: () => searchProvider };
    if (fetchProvider !== undefined) web.config.fetchProvider = { get: () => fetchProvider };
  } else {
    if (searchProvider !== undefined) web.searchProviderId = searchProvider;
    if (fetchProvider !== undefined) web.fetchProviderId = fetchProvider;
  }
  const logs = [];
  const ctx = {
    logger: { info: (...args) => logs.push(args.join(" ")), warn: (...args) => logs.push(args.join(" ")) },
    get() { return undefined; },
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes("settings")) {
        callback({ settings, effect: () => () => {}, on: (event, handler) => { handlers[event] = handler; } });
      }
    },
    web,
  };
  return { ctx, web, mutations, registrations, logs, handlers, described };
}

function run(options = {}) {
  const { config, ...rest } = options;
  const { ctx, web, mutations, registrations, logs } = makeCtx(rest);
  apply(ctx, { ...baseConfig(), ...(config ?? {}) });
  return { web, mutations: mutations.filter((entry) => entry.ns === "web"), registrations, logs };
}

check("legacy API: an unset searchProvider is taken over", () => {
  const { web } = run({});
  assert.equal(web.searchProviderId, "ddg");
});

check("legacy API: the factory default deepseek-official is replaced", () => {
  const { web } = run({ searchProvider: "deepseek-official", fetchProvider: "http" });
  assert.equal(web.searchProviderId, "ddg");
  assert.equal(web.fetchProviderId, "fs-quality-fetch");
});

check("legacy API: the 0.2.2-rc.2 default deepseek-search-api is replaced", () => {
  const { web } = run({ searchProvider: "deepseek-search-api", fetchProvider: "http" });
  assert.equal(web.searchProviderId, "ddg");
  assert.equal(web.fetchProviderId, "fs-quality-fetch");
});

check("legacy API: DSH's explicit DeepSeek switch keeps search but reclaims fetch", () => {
  const { web } = run({ searchProvider: "deepseek-search-api", fetchProvider: "deepseek-fetch-api" });
  assert.equal(web.searchProviderId, "deepseek-search-api");
  assert.equal(web.fetchProviderId, "fs-quality-fetch");
});

check("legacy API: fetchProviderForce overrides DSH's deepseek-fetch-api", () => {
  const { web } = run({
    searchProvider: "deepseek-search-api",
    fetchProvider: "deepseek-fetch-api",
    config: { fetchProviderForce: true },
  });
  // 搜索仍是官方（开关是用户的显式选择），只把抓取抢回来。
  assert.equal(web.searchProviderId, "deepseek-search-api");
  assert.equal(web.fetchProviderId, "fs-quality-fetch");
});

check("rc.2 API: fetchProviderForce writes only the fetch provider", () => {
  const { mutations } = run({
    searchProvider: "deepseek-search-api",
    fetchProvider: "deepseek-fetch-api",
    hasConfigRefs: true,
    config: { fetchProviderForce: true },
  });
  assert.equal(mutations.length, 1);
  assert.deepEqual(mutations[0].ops, [{ op: "set", path: ["fetchProvider"], value: "fs-quality-fetch" }]);
});

check("legacy API: an explicit foreign provider is left alone", () => {
  const { web } = run({ searchProvider: "someone-else", fetchProvider: "someone-else" });
  assert.equal(web.searchProviderId, "someone-else");
  assert.equal(web.fetchProviderId, "someone-else");
});

check("rc.2 API: the takeover goes through a single settings.mutate(web)", () => {
  const { mutations } = run({ searchProvider: "deepseek-official", fetchProvider: "http", hasConfigRefs: true });
  assert.equal(mutations.length, 1);
  assert.deepEqual(mutations[0].ops, [
    { op: "set", path: ["fetchProvider"], value: "fs-quality-fetch" },
    { op: "set", path: ["searchProvider"], value: "ddg" },
  ]);
});

check("rc.2 API: deepseek-search-api is treated as the factory default", () => {
  const { mutations } = run({ searchProvider: "deepseek-search-api", fetchProvider: "http", hasConfigRefs: true });
  assert.equal(mutations.length, 1);
  assert.deepEqual(mutations[0].ops, [
    { op: "set", path: ["fetchProvider"], value: "fs-quality-fetch" },
    { op: "set", path: ["searchProvider"], value: "ddg" },
  ]);
});

check("rc.2 API: the explicit DeepSeek switch keeps search but reclaims fetch", () => {
  const { mutations } = run({ searchProvider: "deepseek-search-api", fetchProvider: "deepseek-fetch-api", hasConfigRefs: true });
  assert.equal(mutations.length, 1);
  assert.deepEqual(mutations[0].ops, [{ op: "set", path: ["fetchProvider"], value: "fs-quality-fetch" }]);
});

check("rc.2 API: no takeover when a foreign provider is selected", () => {
  const { mutations } = run({ searchProvider: "someone-else", fetchProvider: "someone-else", hasConfigRefs: true });
  assert.equal(mutations.length, 0);
});

check("rc.2 API: an explicit plugin id is not rewritten", () => {
  const { mutations } = run({ searchProvider: "ddg", fetchProvider: "fs-quality-fetch", hasConfigRefs: true });
  assert.equal(mutations.length, 0);
});

check("rc.2 API: deepseek-fetch-api is reclaimed when the plugin owns search (#225)", () => {
  const { mutations } = run({ searchProvider: "ddg", fetchProvider: "deepseek-fetch-api", hasConfigRefs: true });
  assert.equal(mutations.length, 1);
  assert.deepEqual(mutations[0].ops, [{ op: "set", path: ["fetchProvider"], value: "fs-quality-fetch" }]);
});

check("rc.2 API: deepseek-fetch-api is reclaimed when search is unset (#225)", () => {
  const { web, mutations } = run({ fetchProvider: "deepseek-fetch-api", hasConfigRefs: true });
  assert.equal(web.searchProviderId, "ddg");
  assert.equal(mutations.length, 1);
  assert.deepEqual(mutations[0].ops, [{ op: "set", path: ["fetchProvider"], value: "fs-quality-fetch" }]);
});

check("legacy API: fetchProviderTakeover=false leaves an explicit http alone", () => {
  const { web } = run({
    searchProvider: "deepseek-official",
    fetchProvider: "http",
    config: { fetchProviderTakeover: false },
  });
  assert.equal(web.searchProviderId, "ddg");
  assert.equal(web.fetchProviderId, "http");
});

check("legacy API: fetchProviderTakeover=false still fills an unset provider", () => {
  const { web } = run({ config: { fetchProviderTakeover: false } });
  assert.equal(web.fetchProviderId, "fs-quality-fetch");
});

check("re-entering apply on the same context is a no-op", () => {
  const { ctx, registrations } = makeCtx();
  apply(ctx, baseConfig());
  apply(ctx, baseConfig());
  apply(ctx, baseConfig());
  assert.deepEqual(registrations, { search: 1, fetch: 1 });
});

check("a duplicate id from another plugin aborts apply instead of reusing it", () => {
  // #194：dsh 的 provider 登记挂在调用者 fiber 上，正常重跑时上一轮早已撤销，
  // 不会撞名。能撞上的只有另一个插件登记了同名 id——那时「复用」会让接管照做
  // 但搜索实际走对方，设置页和引擎配置全部失效，用户只看到一条警告。
  // 撞名要让 apply 失败，在插件列表里可见。
  const { ctx, registrations } = makeCtx({ duplicateRegisters: true });
  assert.throws(
    () => apply(ctx, baseConfig()),
    /already registered by another plugin/,
    "a duplicate provider id must fail apply",
  );
  assert.equal(registrations.search, 1, "it stops at the search provider");
});

check("repeated takeover logs are deduplicated per process", () => {
  const foreign = "someone-else-" + Date.now();
  const first = run({ searchProvider: foreign, fetchProvider: foreign });
  assert.ok(first.logs.length > 0, "the takeover should log at least once");
  const second = run({ searchProvider: foreign, fetchProvider: foreign });
  assert.equal(second.logs.length, 0, "the same messages must not be logged twice");
});

await checkAsync("#82 diagnostic ignores describe()-triggered noise", async () => {
  const { ctx, handlers, logs } = makeCtx({
    searchProvider: "ddg",
    fetchProvider: "fs-quality-fetch",
    hasConfigRefs: true,
    describeValue: { searchProvider: "ddg", fetchProvider: "fs-quality-fetch", cache: true },
    describeUid: 94,
  });
  apply(ctx, baseConfig());
  handlers["settings/document-updated"]("web");
  await tick();
  handlers["settings/document-updated"]("web");
  await tick();
  assert.equal(logs.filter((entry) => entry.includes("the web entry changed")).length, 0);
});

await checkAsync("#82 diagnostic reports a nested config change", async () => {
  const { ctx, handlers, described, logs } = makeCtx({
    searchProvider: "ddg",
    fetchProvider: "fs-quality-fetch",
    hasConfigRefs: true,
    describeValue: { cache: true, providers: { search: "ddg" } },
    describeUid: 94,
  });
  apply(ctx, baseConfig());
  handlers["settings/document-updated"]("web");
  await tick();
  described.value = { cache: true, providers: { search: "someone-else" } };
  handlers["settings/document-updated"]("web");
  await tick();
  const line = logs.find((entry) => entry.includes("the web entry changed"));
  assert.ok(line, "the change must be logged");
  assert.match(line, /config providers\.search: "ddg" → "someone-else"/);
  assert.doesNotMatch(line, /cache/);
});

await checkAsync("#82 diagnostic reports a web service rebuild", async () => {
  const { ctx, handlers, described, logs } = makeCtx({
    searchProvider: "ddg",
    fetchProvider: "fs-quality-fetch",
    hasConfigRefs: true,
    describeValue: { searchProvider: "ddg", fetchProvider: "fs-quality-fetch" },
    describeUid: 94,
  });
  apply(ctx, baseConfig());
  handlers["settings/document-updated"]("web");
  await tick();
  described.uid = 95;
  handlers["settings/document-updated"]("web");
  await tick();
  const line = logs.find((entry) => entry.includes("the web entry changed"));
  assert.ok(line, "the rebuild must be logged");
  assert.match(line, /entry uid 94 → 95/);
});

await checkAsync("#86 reclaims the shipped default after DSH's search switch is turned off", async () => {
  const { ctx, handlers, described, mutations } = makeCtx({
    searchProvider: "ddg",
    fetchProvider: "fs-quality-fetch",
    hasConfigRefs: true,
    describeValue: { searchProvider: "ddg", fetchProvider: "fs-quality-fetch" },
    describeUid: 94,
  });
  apply(ctx, baseConfig());
  handlers["settings/document-updated"]("web");
  await tick();
  // 关掉 DSH 的「DeepSeek 搜索 API」开关：整行 web 被删，provider 回到出厂默认
  described.value = { searchProvider: "deepseek-official", fetchProvider: "http" };
  handlers["settings/document-updated"]("web");
  await tick();
  await tick();
  const ops = mutations.filter((entry) => entry.ns === "web").flatMap((entry) => entry.ops);
  assert.equal(ops.find((op) => op.path?.[0] === "searchProvider")?.value, "ddg");
  assert.equal(ops.find((op) => op.path?.[0] === "fetchProvider")?.value, "fs-quality-fetch");
});

await checkAsync("#86 reclaims the 0.2.2-rc.2 deepseek-search-api default after the switch is turned off", async () => {
  const { ctx, handlers, described, mutations } = makeCtx({
    searchProvider: "ddg",
    fetchProvider: "fs-quality-fetch",
    hasConfigRefs: true,
    describeValue: { searchProvider: "ddg", fetchProvider: "fs-quality-fetch" },
    describeUid: 94,
  });
  apply(ctx, baseConfig());
  handlers["settings/document-updated"]("web");
  await tick();
  described.value = { searchProvider: "deepseek-search-api", fetchProvider: "http" };
  handlers["settings/document-updated"]("web");
  await tick();
  await tick();
  const ops = mutations.filter((entry) => entry.ns === "web").flatMap((entry) => entry.ops);
  assert.equal(ops.find((op) => op.path?.[0] === "searchProvider")?.value, "ddg");
  assert.equal(ops.find((op) => op.path?.[0] === "fetchProvider")?.value, "fs-quality-fetch");
});

await checkAsync("saving the plugin settings with force on re-takes fetch immediately (#142)", async () => {
  const { ctx, handlers, mutations } = makeCtx({
    searchProvider: "deepseek-search-api",
    fetchProvider: "deepseek-fetch-api",
    hasConfigRefs: true,
  });
  apply(ctx, { ...baseConfig(), fetchProviderForce: true });
  await tick();
  const before = mutations.length;
  handlers["settings/document-updated"]("web-search-free");
  await tick();
  assert.equal(mutations.length, before + 1, "one mutate for the forced re-takeover");
  assert.deepEqual(mutations[mutations.length - 1].ops, [{ op: "set", path: ["fetchProvider"], value: "fs-quality-fetch" }]);
});

await checkAsync("without force, saving the plugin settings touches no web provider (#142)", async () => {
  const { ctx, handlers, mutations } = makeCtx({
    searchProvider: "deepseek-search-api",
    fetchProvider: "deepseek-fetch-api",
    hasConfigRefs: true,
  });
  apply(ctx, baseConfig());
  await tick();
  const before = mutations.length;
  handlers["settings/document-updated"]("web-search-free");
  await tick();
  assert.equal(mutations.length, before);
});

check("the settings UI exposes the force switch", () => {
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(client, /path: \["fetchProviderForce"\]/);
  assert.match(client, /t\.fetchForceLabel/);
  assert.match(client, /t\.fetchForceHint/);
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /fetchProviderForce: z\.boolean\(\)\.default\(false\)/);
});
console.log(`OK: ${checks} provider takeover checks passed`);
