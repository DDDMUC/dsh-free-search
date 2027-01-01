// Phase 1 core package: exports, pure modules, extracted search planning.
import assert from "node:assert/strict";
import fs from "node:fs";
import * as core from "../packages/core/src/index.js";
import * as hostContract from "../packages/core/src/host_contract.js";
import * as toolboxMeta from "../packages/core/src/toolbox_meta.js";
import * as libHostContract from "../lib/host_contract.js";
import * as libToolboxMeta from "../lib/toolbox_meta.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const known = new Set(["bing", "ddg", "google", "exa"]);
const isKnownEngine = (id) => known.has(id);
const noDisabled = () => [];

await check("packages/core declares the host-agnostic core package and exports", async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../packages/core/package.json", import.meta.url), "utf8"));
  assert.equal(pkg.name, "dsh-free-search-core");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.private, true);
  assert.equal(pkg.exports["."], "./src/index.js");
  assert.equal(pkg.exports["./host-contract"], "./src/host_contract.js");
  assert.equal(pkg.exports["./search-plan"], "./src/search_plan.js");
  assert.equal(pkg.exports["./source-tier"], "./src/source_tier.js");
  assert.equal(pkg.exports["./toolbox-meta"], "./src/toolbox_meta.js");
  assert.equal(core.CORE_API_VERSION, 1);
  assert.equal(typeof core.resolveSearchMode, "function");
  assert.equal(typeof core.planSearchChain, "function");
  assert.equal(typeof core.filterCoolingChain, "function");
  assert.equal(core.createHostAdapter, hostContract.createHostAdapter);
  assert.equal(libHostContract.createHostAdapter, hostContract.createHostAdapter);
  assert.deepEqual(libToolboxMeta.TOOLBOX_TOOLS, toolboxMeta.TOOLBOX_TOOLS);
  assert.equal(libToolboxMeta.toolOfMode("weather"), "weather");
});

await check("core source files stay free of DSH and Node imports", async () => {
  for (const file of ["host_contract.js", "search_plan.js", "source_tier.js", "toolbox_meta.js", "index.js"]) {
    const source = fs.readFileSync(new URL(`../packages/core/src/${file}`, import.meta.url), "utf8");
    assert.equal(/from\s+["'](?:node:|@deepseek-ai\/|\.\.\/\.\.\/\.\.\/)/.test(source), false, `${file} must not import DSH/Node/root modules`);
  }
});

await check("resolveSearchMode follows session > explicit > profile > provider precedence", async () => {
  const deps = {
    isKnownEngine,
    profileAppliesTo: (profile, provider) => ["fast", "balanced", "deep"].includes(profile) && provider === "bing",
    profileWantsMulti: (profile) => profile === "deep",
  };
  assert.deepEqual(core.resolveSearchMode({ ...deps, requestEngine: "auto", sessionEngine: "google", provider: "bing", searchProfile: "fast" }), {
    explicitEngine: "auto", sessionEngine: "google", profileDrives: false, preferred: "google",
  });
  assert.equal(core.resolveSearchMode({ ...deps, requestEngine: "google", provider: "bing", searchProfile: "fast" }).preferred, "google");
  assert.equal(core.resolveSearchMode({ ...deps, requestEngine: "bogus", provider: "bing", searchProfile: "fast" }).preferred, "auto");
  assert.equal(core.resolveSearchMode({ ...deps, requestEngine: "bogus", provider: "bing", searchProfile: "deep" }).preferred, "multi");
  assert.equal(core.resolveSearchMode({ ...deps, provider: "exa", searchProfile: "off" }).preferred, "exa");
  assert.equal(core.resolveSearchMode({ ...deps, provider: "", searchProfile: "off", defaultProvider: "bing" }).preferred, "bing");
  assert.equal(core.resolveSearchMode({ ...deps, sessionEngine: "not-a-mode", requestEngine: "google", provider: "bing", searchProfile: "fast" }).preferred, "google");
});

await check("planSearchChain plans auto routes, single chains, time ranges and disabled engines", async () => {
  const routeCalls = [];
  const routeEngines = (query, options) => {
    routeCalls.push({ query, options });
    return ["bing", "exa", "disabled-one"];
  };
  const enabledEngines = (disabled, order, allowed, chainEnabled) => order.filter((id) => !disabled.includes(id) && !chainEnabled?.includes?.(id) === false);
  const enabledOrder = ["google", "exa", "ddg", "bing"];
  const enabled = () => enabledOrder;
  const auto = core.planSearchChain({
    query: "hello",
    preferred: "auto",
    disabledEngines: ["disabled-one"],
    zhPool: ["bing"],
    enPool: ["exa"],
    poolPolicy: "auto",
    engineRotation: true,
    rotationOffset: 2,
    keylessFirst: true,
    fallbackOrder: ["bing", "exa", "disabled-one"],
    allowedEngines: ["bing", "exa"],
    chainEnabled: ["bing", "exa"],
    routeEngines,
    enabledEngines: enabled,
    isTimeEngine: (id) => id === "google",
  });
  assert.deepEqual(auto.chain, ["bing", "exa"]);
  assert.equal(auto.preferredSkippedReason, null);
  assert.equal(routeCalls.length, 1);
  assert.equal(routeCalls[0].options.zhPool[0], "bing");
  assert.equal(routeCalls[0].options.rotationOffset, 2);
  assert.equal(routeCalls[0].options.keylessFirst, true);

  const disabledPreferred = core.planSearchChain({
    query: "q", preferred: "exa", disabledEngines: ["exa"], fallbackOrder: ["exa", "bing", "google"], customFallbackOrder: true,
    routeEngines, enabledEngines: () => ["exa", "bing", "google"], isTimeEngine: (id) => id === "google",
    isExplicitOnlyEngine: (id) => id === "google",
  });
  assert.equal(disabledPreferred.preferredSkippedReason, "disabled");
  assert.deepEqual(disabledPreferred.chain, ["bing", "google"]);

  const timeRange = core.planSearchChain({
    query: "q", preferred: "bing", timeRange: { days: 7 }, fallbackOrder: ["bing", "google", "ddg"],
    routeEngines, enabledEngines: () => ["bing", "google", "ddg"], isTimeEngine: (id) => id === "google",
  });
  assert.equal(timeRange.preferredSkippedReason, "time-filter");
  assert.deepEqual(timeRange.chain, ["google", "ddg"]);

  const explicitFiltered = core.planSearchChain({
    query: "q", preferred: "bing", fallbackOrder: ["bing", "google", "ddg"],
    routeEngines, enabledEngines: () => ["bing", "google", "ddg"], isTimeEngine: () => false,
    isExplicitOnlyEngine: (id) => id === "google",
  });
  assert.deepEqual(explicitFiltered.chain, ["bing", "ddg"]);

  const degoogSkipped = core.planSearchChain({
    query: "q", preferred: "bing", fallbackOrder: ["bing", "degoog"], degoogInstances: [],
    routeEngines, enabledEngines: () => ["bing", "degoog"], isTimeEngine: () => false,
  });
  assert.deepEqual(degoogSkipped.chain, ["bing"]);
  const degoogExplicit = core.planSearchChain({
    query: "q", preferred: "degoog", fallbackOrder: ["bing", "degoog"], degoogInstances: [],
    routeEngines, enabledEngines: () => ["bing", "degoog"], isTimeEngine: () => false,
  });
  assert.deepEqual(degoogExplicit.chain, ["degoog", "bing"]);

  assert.throws(() => core.planSearchChain({
    query: "q", preferred: "bing", disabledEngines: ["bing"], fallbackOrder: ["bing"],
    routeEngines: () => [], enabledEngines: () => [], isTimeEngine: () => false,
  }), /all search engines are disabled/);
});

await check("filterCoolingChain skips cooling engines and reports preferred cooldown", async () => {
  const result = core.filterCoolingChain({
    chain: ["google", "exa", "bing"],
    preferred: "google",
    now: 123,
    isCoolingDown: (id) => id === "google" || id === "exa",
    isSessionCooldown: (id) => id === "google",
  });
  assert.deepEqual(result.chain, ["bing"]);
  assert.deepEqual(result.cooling, ["google", "exa"]);
  assert.equal(result.preferredFailure, "after a terminal quota/auth failure");
  assert.equal(result.preferredFailureClass, "cooldown");
  const botWall = core.filterCoolingChain({
    chain: ["exa", "bing"], preferred: "exa", isCoolingDown: (id) => id === "exa", isSessionCooldown: () => false,
  });
  assert.equal(botWall.preferredFailure, "after an anti-bot block");
  assert.throws(() => core.filterCoolingChain({ chain: ["bing"], isCoolingDown: () => true }), /all search engines are unavailable/);
});

await check("DSH adapter delegates the extracted search planning to packages/core", async () => {
  const source = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  assert.match(source, /from "\.\.\/\.\.\/packages\/core\/src\/search_plan\.js"/);
  assert.match(source, /resolveSearchMode\(\{/);
  assert.match(source, /planSearchChain\(\{/);
  assert.match(source, /filterCoolingChain\(\{/);
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.files.includes("packages/core/src/"));
  const built = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(built, /from '\.\.\/packages\/core\/src\/search_plan\.js'/);
});

console.log(`OK: ${checks} core package checks passed`);
