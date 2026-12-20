// The key-status dot on an engine pill must know about credentials declared by
// an installed extension. The server reports those checks under the package's
// own credential names (requiresKey), not under the engine id (#230).
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
const pkg = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));
const source = fs.readFileSync(new URL(pkg.exports["./client"], root), "utf8");

let checks = 0;
async function check(name, fn) {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
}
const clone = (value) => JSON.parse(JSON.stringify(value));
const text = (node) => {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  return text(node.children);
};

function fixture({ value = {}, configured = {}, installed = [], keysConfigured = {} } = {}) {
  const config = { provider: "bing", lang: "zh", promptLanguage: "zh", promptToolsLang: "zh", ...value };
  const cleanups = [];
  const registrations = [];
  let snapshot = Object.freeze({ active: "en", locales: [], revision: 0 });
  const face = {
    getLocale: () => snapshot,
    getSnapshot: () => snapshot,
    subscribe(fn) { return () => { void fn; }; },
  };
  const bind = (fn) => { const dispose = fn(); if (typeof dispose === "function") cleanups.push(dispose); };
  const command = {
    register() { return () => {}; },
  };
  const scope = {
    get: (key) => key === "locale" ? face : key === "commandUi" ? command : undefined,
    on: () => () => {},
    effect(fn) { bind(fn); },
  };
  const ctx = {
    get: scope.get,
    effect(fn) { bind(fn); },
    inject(keys, fn) { fn({ ...scope, effect: ctx.effect }); },
    slots: {
      inject(name, fn) { void name; bind(fn); },
      register(meta, component) {
        const entry = { meta, component, disposed: false };
        registrations.push(entry);
        return () => { entry.disposed = true; };
      },
    },
  };
  const response = (body) => ({
    ok: true,
    status: 200,
    json: async () => clone(body),
    text: async () => JSON.stringify(clone(body)),
  });
  const fetch = async (url) => {
    const endpoint = new URL(url, "http://fixture/").pathname.split("/").pop();
    if (endpoint === "describe") {
      return response({ ok: true, value: { writable: true, namespaces: [{ ns: "web-search-free", value: clone(config) }] } });
    }
    if (endpoint === "credentials-status") return response({ ok: true, value: { configured: clone(configured) } });
    if (endpoint === "extensions") {
      return response({
        ok: true,
        value: {
          installed: clone(installed),
          failures: [],
          installable: [],
          canInstall: false,
          installProfile: null,
          keysConfigured: clone(keysConfigured),
          credentialsAvailable: true,
        },
      });
    }
    assert.fail(`unexpected network request: ${url}`);
  };
  const window = {
    location: { hash: "" }, innerHeight: 800, scrollY: 0,
    addEventListener() {}, removeEventListener() {},
    __ModuleLoader__: { load({ factory }) {
      const exports = factory((id) => id === "react-dom" ? { createPortal: (child) => child } : require(id));
      exports.apply(ctx);
    } },
  };
  vm.runInNewContext(source, {
    window, navigator: { language: "zh-CN", languages: ["zh-CN"] },
    document: {
      baseURI: "http://fixture/", body: {}, documentElement: { scrollHeight: 0 },
      querySelector: (selector) => selector.startsWith("style[") ? {} : null,
      getElementById: () => null,
    },
    fetch, URL, AbortSignal, setTimeout, console,
  }, { filename: "lib/client.js" });
  return {
    slot(name) { return registrations.findLast((r) => !r.disposed && r.meta.name === name); },
    dispose() { for (const fn of cleanups.splice(0).reverse()) fn(); },
  };
}

async function render(f) {
  let card;
  await act(async () => {
    card = TestRenderer.create(React.createElement(f.slot("plugins.bundle.config").component));
  });
  // The card loads describe and extensions separately; let both effects settle.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  return {
    card,
    async close() { await act(async () => { card.unmount(); f.dispose(); }); },
    pill(title) {
      return this.card.root.findAll((node) =>
        typeof node.props.className === "string" &&
        node.props.className.split(/\s+/).includes("dshfs-pill") &&
        typeof node.props.title === "string" &&
        node.props.title.startsWith(title)
      )[0];
    },
    status(title) {
      const pill = this.pill(title);
      assert.ok(pill, `pill ${title} must be rendered`);
      return pill.findAll((node) =>
        typeof node.props.className === "string" &&
        node.props.className.split(/\s+/).includes("dshfs-keyStatus")
      )[0];
    },
  };
}

await check("an installed extension with its declared key configured shows the configured dot", async () => {
  const f = fixture({
    value: { allowedEngines: ["bing", "webz"] },
    installed: [{ id: "webz", label: { zh: "Webz.io 新闻", en: "Webz.io News" }, requiresKey: ["WEBZ_API_TOKEN"], packageName: "dsh-free-search-engine-webz" }],
    keysConfigured: { WEBZ_API_TOKEN: true },
  });
  const r = await render(f);
  try {
    const dot = r.status("Webz.io News");
    assert.ok(dot, "the keyed extension pill needs a key-status dot");
    assert.match(dot.props.className, /dshfs-keyStatus-ok/, "a configured declared key must render green, not orange");
  } finally { await r.close(); }
});

await check("an installed extension without its declared key still shows the missing dot", async () => {
  const f = fixture({
    value: { allowedEngines: ["bing", "webz"] },
    installed: [{ id: "webz", label: { zh: "Webz.io 新闻", en: "Webz.io News" }, requiresKey: ["WEBZ_API_TOKEN"], packageName: "dsh-free-search-engine-webz" }],
    keysConfigured: { WEBZ_API_TOKEN: false },
  });
  const r = await render(f);
  try {
    assert.match(r.status("Webz.io News").props.className, /dshfs-keyStatus-miss/);
  } finally { await r.close(); }
});

await check("every key declared by an extension must be configured before the dot turns green", async () => {
  const installed = [{ id: "dual", label: { zh: "双 Key 引擎", en: "Dual Key Engine" }, requiresKey: ["FIRST_KEY", "SECOND_KEY"], packageName: "dsh-free-search-engine-dual" }];
  const partial = fixture({
    value: { allowedEngines: ["bing", "dual"] },
    installed,
    keysConfigured: { FIRST_KEY: true, SECOND_KEY: false },
  });
  const r1 = await render(partial);
  try {
    assert.match(r1.status("Dual Key Engine").props.className, /dshfs-keyStatus-miss/);
  } finally { await r1.close(); }

  const complete = fixture({
    value: { allowedEngines: ["bing", "dual"] },
    installed,
    keysConfigured: { FIRST_KEY: true, SECOND_KEY: true },
  });
  const r2 = await render(complete);
  try {
    assert.match(r2.status("Dual Key Engine").props.className, /dshfs-keyStatus-ok/);
  } finally { await r2.close(); }
});

await check("built-in engine key status still follows the existing config and credential maps", async () => {
  const f = fixture({
    value: { allowedEngines: ["bing", "exa"] },
    configured: { exaApiKey: true },
  });
  const r = await render(f);
  try {
    const pill = r.card.root.findAll((node) =>
      typeof node.props.className === "string" &&
      node.props.className.split(/\s+/).includes("dshfs-pill") &&
      /Exa/.test(node.props.title)
    )[0];
    assert.ok(pill, "the built-in Exa pill must be rendered");
    const dot = pill.findAll((node) =>
      typeof node.props.className === "string" &&
      node.props.className.split(/\s+/).includes("dshfs-keyStatus")
    )[0];
    assert.ok(dot);
    assert.match(dot.props.className, /dshfs-keyStatus-ok/);
    assert.match(text(r.card.toJSON()), /Exa/);
  } finally { await r.close(); }
});

console.log(`OK: ${checks} external engine key status checks passed`);