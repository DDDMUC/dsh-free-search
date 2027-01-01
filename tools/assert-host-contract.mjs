// P0 host-adapter contract and architecture boundary checks.
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  HOST_CONTRACT_VERSION,
  EXTENSION_CONTRACT_VERSION,
  HOST_CAPABILITIES,
  HOST_STATE,
  createHostAdapter,
  hasHostCapability,
  normalizeCredentialRequest,
  resolveHostCredential,
  parseExtensionDeclaration,
  validateHostState,
} from "../lib/host_contract.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const baseSpec = (overrides = {}) => ({
  id: "test-host",
  displayName: "Test Host",
  capabilities: { search: true, fetch: true },
  credentials: { resolve: async () => "  secret-key  " },
  storage: { get: async () => null, set: async () => {} },
  logger: { info: () => {}, warn: () => {} },
  registerTools: () => {},
  ...overrides,
});

await check("the contract module is host-agnostic pure JS with no imports", async () => {
  const source = fs.readFileSync(new URL("../packages/core/src/host_contract.js", import.meta.url), "utf8");
  assert.equal(/^\s*import\s/m.test(source), false, "host_contract.js must not import Node/DSH modules");
  const libWrapper = fs.readFileSync(new URL("../lib/host_contract.js", import.meta.url), "utf8");
  assert.match(libWrapper, /packages\/core\/src\/host_contract\.js/);
  assert.equal(HOST_CONTRACT_VERSION, 1);
  assert.equal(EXTENSION_CONTRACT_VERSION, 1);
  assert.ok(Object.isFrozen(HOST_CAPABILITIES));
  assert.ok(HOST_CAPABILITIES.includes("search"));
  assert.ok(HOST_CAPABILITIES.includes("extensionAutoUpdate"));
});

await check("createHostAdapter validates required host primitives and capabilities", async () => {
  const host = createHostAdapter(baseSpec());
  assert.equal(host.contractVersion, 1);
  assert.equal(host.id, "test-host");
  assert.equal(hasHostCapability(host, "search"), true);
  assert.equal(hasHostCapability(host, "quota"), false);
  assert.equal(host.locale.get(), "en");
  assert.equal(typeof host.fetch, "function");
  assert.equal(typeof host.logger.debug, "function");
  const rich = createHostAdapter(baseSpec({ locale: { get: () => "zh" }, capabilities: { search: true, quota: false } }));
  assert.equal(rich.locale.get(), "zh");
  assert.equal(hasHostCapability(rich, "quota"), false);
  assert.throws(() => createHostAdapter(baseSpec({ id: "Bad ID" })), /host\.id/);
  assert.throws(() => createHostAdapter(baseSpec({ credentials: {} })), /credentials\.resolve/);
  assert.throws(() => createHostAdapter(baseSpec({ storage: { get: async () => null } })), /storage\.get/);
  assert.throws(() => createHostAdapter(baseSpec({ logger: { info: () => {} } })), /logger\.info/);
  assert.throws(() => createHostAdapter(baseSpec({ registerTools: null })), /registerTools/);
  assert.throws(() => createHostAdapter(baseSpec({ contractVersion: 2 })), /contract version/);
  assert.throws(() => createHostAdapter(baseSpec({ capabilities: { nope: true } })), /unknown host capability/);
  assert.throws(() => createHostAdapter(baseSpec({ capabilities: { search: "yes" } })), /must be a boolean/);
});

await check("credential requests normalize and resolve through the host adapter", async () => {
  assert.deepEqual(normalizeCredentialRequest("SERPAPI_API_KEY"), { env: "SERPAPI_API_KEY", settings: null, peek: false });
  assert.deepEqual(normalizeCredentialRequest({ env: "TAVILY_API_KEY", settings: "tavilyApiKey", peek: true }), {
    env: "TAVILY_API_KEY",
    settings: "tavilyApiKey",
    peek: true,
  });
  assert.throws(() => normalizeCredentialRequest(""), /env name/);
  assert.throws(() => normalizeCredentialRequest({}), /needs env or settings/);
  const seen = [];
  const host = createHostAdapter(baseSpec({
    credentials: { resolve: async (request) => { seen.push(request); return "  secret-key  "; } },
  }));
  assert.equal(await resolveHostCredential(host, "EXAMPLE_KEY"), "secret-key");
  assert.deepEqual(seen[0], { env: "EXAMPLE_KEY", settings: null, peek: false });
});

await check("extension declarations support the new host-agnostic shape and legacy DSH markers", async () => {
  const modernEngine = parseExtensionDeclaration({ freeSearch: { apiVersion: 1, kind: "engine", entry: "./lib/engine.js" } });
  assert.deepEqual(modernEngine, { declared: true, valid: true, legacy: false, apiVersion: 1, kind: "engine", entry: "./lib/engine.js" });
  const modernResearch = parseExtensionDeclaration({ freeSearch: { apiVersion: 1, kind: "research", entry: "lib/research.js" } });
  assert.equal(modernResearch.kind, "research");
  const legacyEngine = parseExtensionDeclaration({ dsh: { freeSearch: "./lib/old-engine.js" } });
  assert.deepEqual(legacyEngine, { declared: true, valid: true, legacy: true, apiVersion: 1, kind: "engine", entry: "./lib/old-engine.js" });
  const legacyResearch = parseExtensionDeclaration({ dsh: { freeResearch: "./lib/old-research.js" } });
  assert.equal(legacyResearch.kind, "research");
  assert.equal(legacyResearch.legacy, true);
  assert.deepEqual(parseExtensionDeclaration({ name: "plain-package" }), { declared: false });
  assert.equal(parseExtensionDeclaration({ freeSearch: { apiVersion: 2, kind: "engine", entry: "x" } }).reason.includes("apiVersion"), true);
  assert.equal(parseExtensionDeclaration({ freeSearch: { apiVersion: 1, kind: "tool", entry: "x" } }).reason.includes("kind"), true);
  assert.equal(parseExtensionDeclaration({ freeSearch: { apiVersion: 1, kind: "engine", entry: "" } }).reason.includes("entry"), true);
  assert.equal(parseExtensionDeclaration({ freeSearch: "not-object" }).valid, false);
});

await check("host state matrix covers DSH, Pi Roam and MCP with complete capability keys", async () => {
  assert.deepEqual(Object.keys(HOST_STATE), ["dsh", "pi-roam", "mcp"]);
  assert.equal(HOST_STATE.dsh.packageName, "dsh-free-search");
  assert.equal(HOST_STATE["pi-roam"].packageName, "any-free-search");
  assert.equal(HOST_STATE.mcp.packageName, "dsh-free-search-mcp");
  for (const state of Object.values(HOST_STATE)) {
    assert.equal(validateHostState(state), true);
    assert.deepEqual(Object.keys(state.capabilities), [...HOST_CAPABILITIES]);
    for (const value of Object.values(state.capabilities)) assert.equal(typeof value, "boolean");
  }
  assert.equal(HOST_STATE.dsh.capabilities.extensionAutoUpdate, true);
  assert.equal(HOST_STATE.dsh.capabilities.quota, true);
  assert.equal(HOST_STATE["pi-roam"].capabilities.quota, false);
  assert.equal(HOST_STATE["pi-roam"].capabilities.extensionInstall, false);
  assert.equal(HOST_STATE.mcp.capabilities.settingsUi, false);
});

await check("the host-contract subpath export is declared", async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.exports["./host-contract"], "./lib/host_contract.js");
});

console.log(`OK: ${checks} host contract checks passed`);
