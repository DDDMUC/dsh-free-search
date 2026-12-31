// Regression tests for Issue #261:
// Cold-starting the settings page with cached `describe` and delayed or failed
// `extensions` must not silently drop installed extension engines from
// `fallbackOrder`, `chainEnabled`, `zhPool`, or `enPool` — neither on render
// nor when saving.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { ALL_ENGINES } from "../lib/engine_meta.js";

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
const clientSource = fs.readFileSync(new URL("lib/client.js", root), "utf8");
const serverSource = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const bridgeSource = fs.readFileSync(new URL("src/server/bridge.js", root), "utf8");

let checks = 0;
async function check(name, fn) {
  await fn();
  console.log(`  ok  ${name}`);
  checks += 1;
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const EXT_ENGINES = [
  { id: "baidu", packageName: "dsh-free-search-engine-baidu", label: { zh: "百度搜索", en: "Baidu" }, requiresKey: ["BAIDU_API_KEY"] },
  { id: "jina", packageName: "dsh-free-search-engine-jina", label: { zh: "Jina", en: "Jina" }, requiresKey: ["JINA_API_KEY"] },
  { id: "tinyfish", packageName: "dsh-free-search-engine-tinyfish", label: { zh: "TinyFish", en: "TinyFish" }, requiresKey: ["TINYFISH_API_KEY"] },
];
const EXT_IDS = EXT_ENGINES.map((engine) => engine.id);
const FULL_IDS = [...ALL_ENGINES, ...EXT_IDS];

function loadClientFixture({ value = {}, delayExtensionsMs = 0, failExtensions = false } = {}) {
  const config = { provider: "bing", lang: "zh", bingMarket: "zh-CN", promptLanguage: "zh", promptToolsLang: "zh", ...clone(value) };
  const cleanups = [];
  const registrations = [];
  const mutations = [];
  const requests = [];
  const response = (body) => ({
    ok: true,
    status: 200,
    json: async () => clone(body),
    text: async () => JSON.stringify(clone(body)),
  });
  const fetch = async (url, options) => {
    const endpoint = new URL(url, "http://fixture/").pathname.split("/").pop();
    requests.push(endpoint);
    if (endpoint === "describe") {
      return response({ ok: true, value: { writable: true, namespaces: [{ ns: "web-search-free", value: clone(config) }] } });
    }
    if (endpoint === "credentials-status") return response({ ok: true, value: { configured: {} } });
    if (endpoint === "extensions") {
      if (delayExtensionsMs > 0) await new Promise((resolve) => setTimeout(resolve, delayExtensionsMs));
      if (failExtensions) return { ok: false, status: 500, json: async () => ({ ok: false, message: "boom" }), text: async () => '{"ok":false,"message":"boom"}' };
      return response({
        ok: true,
        value: {
          installed: EXT_ENGINES,
          failures: [],
          researchInstalled: [],
          researchFailures: [],
          installable: [],
          canInstall: false,
          installProfile: null,
          keysConfigured: {},
          credentialsAvailable: true,
        },
      });
    }
    if (endpoint === "mutate") {
      const payload = JSON.parse(options.body);
      mutations.push(payload);
      for (const op of payload.ops) {
        if (op.op === "set" && op.path.length === 1) config[op.path[0]] = op.value;
      }
      return response({ ok: true, value: { value: clone(config) } });
    }
    assert.fail(`unexpected request: ${url}`);
  };
  let plugin;
  const command = { register: () => () => {} };
  const ctx = {
    get: (key) => (key === "commandUi" ? command : undefined),
    effect(fn) { const d = fn(); if (typeof d === "function") cleanups.push(d); },
    inject(_keys, fn) { fn({ get: (key) => (key === "commandUi" ? command : undefined), on: () => () => {}, effect: ctx.effect }); },
    slots: {
      inject(_name, fn) { const d = fn(); if (typeof d === "function") cleanups.push(d); },
      register(meta, component) {
        registrations.push({ meta, component });
        return () => {};
      },
    },
  };
  const window = {
    location: { origin: "http://fixture", pathname: "/", search: "", hash: "" },
    innerHeight: 800,
    scrollY: 0,
    addEventListener() {},
    removeEventListener() {},
    __ModuleLoader__: {
      load({ factory }) {
        const exports = factory((id) => (id === "react-dom" ? { createPortal: (child) => child } : require(id)));
        exports.apply(ctx);
      },
    },
  };
  vm.runInNewContext(
    clientSource,
    {
      window,
      navigator: { language: "zh-CN", languages: ["zh-CN"] },
      document: {
        baseURI: "http://fixture/",
        body: {},
        documentElement: { scrollHeight: 0 },
        querySelector: (selector) => (selector.startsWith("style[") ? {} : null),
        querySelectorAll: () => [],
        getElementById: () => null,
      },
      fetch,
      URL,
      AbortSignal,
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (fn) => setTimeout(fn, 0),
      cancelAnimationFrame: clearTimeout,
      console,
    },
    { filename: "lib/client.js" },
  );
  const component = registrations.findLast((r) => r.meta.name === "plugins.bundle.config").component;
  return {
    config,
    mutations,
    requests,
    async mount() {
      let card;
      await act(async () => {
        card = TestRenderer.create(React.createElement(component, { page: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, delayExtensionsMs + 80));
      });
      return {
        card,
        async close() {
          await act(async () => { card.unmount(); });
          for (const fn of cleanups.splice(0).reverse()) fn();
        },
      };
    },
  };
}

await check("server awaits startup discovery before serving extensions()", () => {
  assert.match(serverSource, /const initialDiscover = discover\(\);/);
  assert.match(serverSource, /const initialResearchDiscover = discoverResearchExtensions\(\);/);
  assert.match(serverSource, /ready: \(\) => Promise\.all\(\[initialDiscover, initialResearchDiscover\]\)/);
  assert.match(bridgeSource, /if \(typeof extensions\.ready === "function"\) \{\s*try \{ await extensions\.ready\(\); \} catch \{\}\s*\}/);
});

await check("client waits for extensions before load() and preserves unknown IDs when extensions are not ready", () => {
  assert.match(clientSource, /Promise\.all\(\[\s*readSettingsOnce\(\)\.catch\(\(\) => null\),\s*loadExtensions\(\)\.catch\(\(\) => false\),\s*\]\)/);
  assert.match(clientSource, /const listOpts = \{ preserveUnknown: !extensionsReadyRef\.current \};/);
  assert.match(clientSource, /const listOpts = \{ preserveUnknown: extensions\.status !== "ready" \};/);
  assert.match(clientSource, /isKnownEngineOrPending\(id, preserveUnknown\)/);
});

await check("delayed extensions on cold start keep all 42 engines across routing tables and save", async () => {
  const f = loadClientFixture({
    delayExtensionsMs: 50,
    value: {
      allowedEngines: FULL_IDS,
      fallbackOrder: FULL_IDS,
      chainEnabled: FULL_IDS,
      zhPool: [...ALL_ENGINES.slice(0, 3), ...EXT_IDS],
      enPool: [...ALL_ENGINES.slice(0, 3), ...EXT_IDS],
    },
  });
  const rendered = await f.mount();
  try {
    const routingTab = rendered.card.root.findAll((node) => node.type === "button" && node.props["data-dsh-section"] === "routing")[0];
    assert.ok(routingTab, "routing tab exists");
    await act(async () => routingTab.props.onClick());
    const fallbackRows = rendered.card.root.findAll((node) => node.type === "div" && node.props["data-dsh-engine-row"]);
    assert.equal(fallbackRows.length, FULL_IDS.length, `expected ${FULL_IDS.length} fallback rows (requests=${f.requests.join(",")})`);
    for (const id of EXT_IDS) {
      assert.ok(fallbackRows.some((node) => node.props["data-dsh-engine-row"] === id), `fallback row keeps ${id}`);
    }
    const textOf = (node) => (node == null ? "" : typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(textOf).join(" ") : textOf(node.children));
    const labels = rendered.card.root.findAll((node) => node.type === "label").map(textOf);
    for (const label of ["百度搜索", "Jina", "TinyFish"]) {
      assert.ok(labels.some((text) => text.includes(label)), `whitelist/pool label includes ${label}`);
    }
    const firstSwitch = rendered.card.root.findAll((node) => node.type === "button" && node.props.role === "switch")[0];
    assert.ok(firstSwitch, "switch control exists");
    await act(async () => firstSwitch.props.onClick());
    const saveBtn = rendered.card.root.findByProps({ className: "dshfs-btn dshfs-save" });
    await act(async () => saveBtn.props.onClick());
    assert.equal(f.config.fallbackOrder.length, FULL_IDS.length);
    for (const id of EXT_IDS) {
      assert.ok(f.config.fallbackOrder.includes(id), `fallbackOrder retains ${id} after save`);
      assert.ok(f.config.chainEnabled.includes(id), `chainEnabled retains ${id} after save`);
      assert.ok(f.config.zhPool.includes(id), `zhPool retains ${id} after save`);
      assert.ok(f.config.enPool.includes(id), `enPool retains ${id} after save`);
    }
  } finally {
    await rendered.close();
  }
});

await check("failed extensions request on cold start still preserves saved extension IDs on save", async () => {
  const f = loadClientFixture({
    failExtensions: true,
    value: {
      allowedEngines: FULL_IDS,
      fallbackOrder: FULL_IDS,
      chainEnabled: FULL_IDS,
      zhPool: ["bing", "baidu", "jina"],
      enPool: ["bing", "tinyfish"],
    },
  });
  const rendered = await f.mount();
  try {
    const routingTab = rendered.card.root.findAll((node) => node.type === "button" && node.props["data-dsh-section"] === "routing")[0];
    assert.ok(routingTab, "routing tab exists");
    await act(async () => routingTab.props.onClick());
    const fallbackRows = rendered.card.root.findAll((node) => node.type === "div" && node.props["data-dsh-engine-row"]);
    assert.equal(fallbackRows.length, ALL_ENGINES.length, "renders known built-in rows while extensions metadata is unavailable");
    const firstSwitch = rendered.card.root.findAll((node) => node.type === "button" && node.props.role === "switch")[0];
    await act(async () => firstSwitch.props.onClick());
    const saveBtn = rendered.card.root.findByProps({ className: "dshfs-btn dshfs-save" });
    await act(async () => saveBtn.props.onClick());
    assert.equal(f.config.fallbackOrder.length, FULL_IDS.length, "save never truncates fallbackOrder");
    for (const id of EXT_IDS) {
      assert.ok(f.config.fallbackOrder.includes(id), `fallbackOrder preserves ${id}`);
      assert.ok(f.config.chainEnabled.includes(id), `chainEnabled preserves ${id}`);
    }
    assert.deepEqual(f.config.zhPool, ["bing", "baidu", "jina"]);
    assert.deepEqual(f.config.enPool, ["bing", "tinyfish"]);
  } finally {
    await rendered.close();
  }
});

console.log(`OK: ${checks} cold-start extensions checks passed`);
