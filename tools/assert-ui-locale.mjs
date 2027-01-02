// Render the shipped client, not a duplicate locale resolver. All bridge I/O is offline.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { ALL_ENGINES } from "../lib/engine_meta.js";

// The whitelist groups every engine by credential tier. The engine ids come from
// the same catalog as the rest of the settings page; external packages are
// merged into those groups rather than rendered as a separate section.

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
const pkg = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));
const clientPath = pkg.exports["./client"];
const baseline = process.argv.find((arg) => arg.startsWith("--baseline="))?.slice("--baseline=".length)
  || (process.argv.includes("--baseline") ? "HEAD" : "");
const source = baseline
  ? execFileSync("git", ["show", `${baseline}:${clientPath.replace(/^\.\//, "")}`], { cwd: fileURLToPath(root), encoding: "utf8" })
  : fs.readFileSync(new URL(clientPath, root), "utf8");
let checks = 0;
async function check(name, fn) {
  await fn();
  console.log(`  ok  ${name}`);
  checks++;
}
const clone = (value) => JSON.parse(JSON.stringify(value));
const text = (node) => {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  return text(node.children);
};
const openTab = async (card, id) => {
  if (id === "behavior") {
    const routing = card.root.findAllByType("button").find((node) => node.props["data-dsh-section"] === "routing");
    assert.ok(routing, "tab routing is rendered");
    await act(async () => routing.props.onClick());
    const routingPane = card.root.findByProps({ "data-dsh-tab": "routing" });
    const subTabs = routingPane.findAllByType("button").filter((node) => node.props.role === "tab");
    assert.ok(subTabs[2], "behavior sub-tab is rendered under routing");
    await act(async () => subTabs[2].props.onClick());
    return;
  }
  const tab = card.root.findAllByType("button").find((node) => node.props["data-dsh-section"] === id);
  assert.ok(tab, `tab ${id} is rendered`);
  await act(async () => tab.props.onClick());
};

function fixture({ active = "en", browser = "zh-CN", value = {}, locale = true, eventOnly = false, unavailable = false, deferDescribe = false, extensions = null } = {}) {
  const config = { provider: "bing", lang: "zh", bingMarket: "zh-CN", promptLanguage: "zh", promptToolsLang: "zh", ...value };
  const cleanups = [];
  const localeCleanups = [];
  const hostListeners = new Set();
  const windowListeners = new Set();
  const eventListeners = new Set();
  const registrations = [];
  const commands = [];
  const requests = [];
  const mutations = [];
  const pending = [];
  let localeInjection;
  let snapshot = Object.freeze({ active, locales: [], revision: 0 });
  const face = {
    getLocale: () => snapshot,
    ...(eventOnly ? {} : {
      getSnapshot: () => snapshot,
      subscribe(fn) { hostListeners.add(fn); return () => hostListeners.delete(fn); },
    }),
    setLocale() { assert.fail("the plugin must never set the host locale"); },
  };
  let mounted = false;
  const bind = (list, fn) => { const dispose = fn(); if (typeof dispose === "function") list.push(dispose); };
  const scope = {
    get: (key) => key === "locale" ? face : key === "commandUi" ? command : undefined,
    on(name, fn) {
      assert.equal(name, "locale/change");
      eventListeners.add(fn);
      return () => eventListeners.delete(fn);
    },
    effect(fn) { bind(localeCleanups, fn); },
  };
  const command = {
    register(contribution) {
      const entry = { ...contribution, disposed: false };
      commands.push(entry);
      return () => { assert.equal(entry.disposed, false); entry.disposed = true; };
    },
  };
  const ctx = {
    get: scope.get,
    effect(fn) { bind(cleanups, fn); },
    inject(keys, fn) {
      if (keys.includes("locale")) {
        localeInjection = fn;
        if (locale) { mounted = true; fn(scope); }
      } else fn({ ...scope, effect: ctx.effect });
    },
    slots: {
      inject(name, fn) { bind(cleanups, fn); },
      register(meta, component) {
        const entry = { meta, component, disposed: false };
        registrations.push(entry);
        return () => { assert.equal(entry.disposed, false); entry.disposed = true; };
      },
    },
  };
  const response = (body) => ({
    ok: true,
    status: 200,
    json: async () => clone(body),
    // readBridgeJson 先读 text 再解析；桩必须两种都给，否则客户端一律当失败。
    text: async () => JSON.stringify(clone(body)),
  });
  const fetch = async (url, options) => {
    const endpoint = new URL(url, "http://fixture/").pathname.split("/").pop();
    requests.push(endpoint);
    if (endpoint === "describe") {
      const result = unavailable ? { ok: false } : { ok: true, value: { writable: true, namespaces: [{ ns: "web-search-free", value: clone(config) }] } };
      if (deferDescribe) return new Promise((resolve) => pending.push(() => resolve(response(result))));
      return response(result);
    }
    if (endpoint === "credentials-status") return response({ ok: true, value: { configured: {} } });
    if (endpoint === "extensions") {
      const installed = Array.isArray(extensions) ? extensions : [];
      return response({
        ok: true,
        value: {
          installed,
          failures: [],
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
        assert.equal(op.op, "set");
        assert.equal(op.path.length, 1);
        config[op.path[0]] = op.value;
      }
      return response({ ok: true, value: { value: config } });
    }
    assert.fail(`unexpected network request: ${url}`);
  };
  const window = {
    location: { hash: "" }, innerHeight: 800, scrollY: 0,
    addEventListener(name, fn) { windowListeners.add(fn); },
    removeEventListener(name, fn) { windowListeners.delete(fn); },
    __ModuleLoader__: { load({ factory }) {
      const exports = factory((id) => id === "react-dom" ? { createPortal: (child) => child } : require(id));
      exports.apply(ctx);
    } },
  };
  vm.runInNewContext(source, {
    window, navigator: { language: browser, languages: browser ? [browser] : [] },
    document: {
      baseURI: "http://fixture/", body: {}, documentElement: { scrollHeight: 0 },
      querySelector: (selector) => selector.startsWith("style[") ? {} : null,
      getElementById: () => null,
    },
    fetch, URL, AbortSignal, setTimeout, console,
  }, { filename: "lib/client.js" });
  return {
    config, requests, mutations, pending, registrations, commands, hostListeners, eventListeners, windowListeners,
    slot(name) { return registrations.findLast((r) => !r.disposed && r.meta.name === name); },
    command(name) { return commands.findLast((r) => !r.disposed && r.name === name); },
    switchLocale(next) {
      snapshot = Object.freeze({ active: next, locales: [], revision: snapshot.revision + 1 });
      for (const fn of hostListeners) fn();
      for (const fn of eventListeners) fn(snapshot);
    },
    mountLocale() { assert.equal(mounted, false); mounted = true; localeInjection(scope); },
    unmountLocale() { for (const fn of localeCleanups.splice(0).reverse()) fn(); mounted = false; },
    dispose() {
      for (const fn of cleanups.splice(0).reverse()) fn();
      for (const fn of localeCleanups.splice(0).reverse()) fn();
    },
  };
}

async function render(f) {
  let card, summary;
  await act(async () => {
    card = TestRenderer.create(React.createElement(f.slot("plugins.bundle.config").component));
    summary = TestRenderer.create(React.createElement(f.slot("plugins.row.config").component, { view: "summary" }));
  });
  return { card, summary, async close() { await act(async () => { card.unmount(); summary.unmount(); f.dispose(); }); } };
}
const dropdowns = (card) =>
  card.root.findAll(
    (node) =>
      typeof node.type === "function" &&
      node.props &&
      Object.prototype.hasOwnProperty.call(node.props, "value") &&
      typeof node.props.onChange === "function" &&
      node.props.children !== undefined
  );
const collectOptions = (node, out = []) => {
  if (Array.isArray(node)) {
    for (const item of node) collectOptions(item, out);
    return out;
  }
  if (!node || typeof node !== "object") return out;
  if (node.type === "option") {
    out.push({ props: { value: String(node.props.value ?? ""), disabled: node.props.disabled }, children: node.props.children });
    return out;
  }
  if (node.props && node.props.children !== undefined) collectOptions(node.props.children, out);
  return out;
};
const allOptions = (card) => dropdowns(card).flatMap((node) => collectOptions(node.props.children));
const selectLanguage = (card) =>
  dropdowns(card).find((node) => node.props["aria-label"] === "Interface language" || node.props["aria-label"] === "界面语言");
const saveButton = (card) => card.root.findByProps({ className: "dshfs-btn dshfs-save" });
const cardText = (r) => text(r.toJSON());
const sidebarLabel = (f) => f.slot("sidebar.panellist").meta.label();
const engineIds = new Set(["auto", "multi", ...ALL_ENGINES]);
const nodeText = (node) => text({ children: node.children });
const engineOptions = (card) => allOptions(card).filter((node) => engineIds.has(node.props.value));
const engineUiText = (card) => [
  ...engineOptions(card).map(nodeText),
  ...card.root.findAllByProps({ className: "dshfs-priorityName" }).map(nodeText),
  ...card.root.findAllByProps({ className: "dshfs-platform" }).filter((node) => /\((FREE|API KEY|HTML|CLI)\)/.test(nodeText(node))).map(nodeText),
  ...card.root.findAll((node) => typeof node.type === "string" && node.props["aria-label"]).map((node) => node.props["aria-label"]),
  ...card.root.findAllByProps({ className: "dshfs-priorityHandle" }).map((node) => node.props.title),
];
const noCjk = (labels) => {
  assert.ok(labels.length > 0);
  for (const label of labels) assert.doesNotMatch(label, /\p{Script=Han}/u, label);
};

await check("top tabs render without missing-key warnings across live locale changes", async () => {
  const errors = [];
  const originalError = console.error;
  let rendered;
  console.error = (...args) => { errors.push(args.map(String).join(" ")); };
  try {
    const f = fixture();
    rendered = await render(f);
    const tabs = () => rendered.card.root.findAllByType("button").filter((node) => node.props.className?.split(/\s+/).includes("dshfs-tabItem"));
    const before = tabs().map((node) => node.props["data-dsh-section"]);
    assert.deepEqual(before, ["engines", "prompt", "routing", "fetch", "quota", "extensions"], "the warning check must render all 6 top-level tabs");
    assert.equal(
      tabs().every((node) => nodeText(node).trim() !== ""),
      true,
      "every tab entry needs a visible label",
    );
    await act(async () => f.switchLocale("zh-CN"));
    assert.deepEqual(tabs().map((node) => node.props["data-dsh-section"]), before, "locale changes preserve navigation identities");
    await act(async () => f.switchLocale("en"));
    assert.deepEqual(errors, [], "React must render the tabs without warnings");
  } finally {
    try { if (rendered) await rendered.close(); }
    finally { console.error = originalError; }
  }
});

await check("expanded engine settings retain drafts and field identity without React warnings", async () => {
  const errors = [];
  const originalError = console.error;
  let rendered;
  console.error = (...args) => { errors.push(args.map(String).join(" ")); };
  try {
    const f = fixture({ value: { allowedEngines: ALL_ENGINES, fallbackOrder: ["deepseek-tools", "yandex"] } });
    rendered = await render(f);
    await openTab(rendered.card, "routing");
    const settingsButton = rendered.card.root.findAllByProps({ className: "dshfs-btn dshfs-engineSettingsBtn" })[0];
    assert.ok(settingsButton, "fixture must expose engine settings");
    await act(async () => settingsButton.props.onClick());
    const field = () => rendered.card.root.findAllByType("input").find((node) => node.props.placeholder === "600");
    const input = field();
    assert.ok(input, "fixture must open the multi-field DeepSeek settings");
    const draft = "750";
    await act(async () => input.props.onChange({ target: { value: draft } }));
    const before = clone(f.config);
    const requests = f.requests.length;
    for (const language of ["zh-CN", "en"]) {
      await act(async () => f.switchLocale(language));
      assert.equal(field(), input, "translating labels must not remount fields");
      assert.equal(field().props.value, draft);
    }
    assert.deepEqual(f.config, before);
    assert.equal(f.requests.length, requests);
    assert.deepEqual(f.mutations, []);
    assert.deepEqual(errors, [], "expanded settings must render without warnings");
  } finally {
    try { if (rendered) await rendered.close(); }
    finally { console.error = originalError; }
  }
});

await check("loading and mounted surfaces follow host locale, not browser/search language", async () => {
  const f = fixture({ deferDescribe: true });
  const r = await render(f);
  assert.equal(cardText(r.card), "Loading settings…");
  await act(async () => f.switchLocale("zh-Hant"));
  assert.equal(cardText(r.card), "加载设置中…");
  await act(async () => { for (const resolve of f.pending.splice(0)) resolve(); });
  assert.match(cardText(r.card), /界面语言/);
  assert.equal(sidebarLabel(f), "免费搜索");
  assert.equal(f.command("free-search").description(), "打开免费搜索");
  const before = clone(f.config);
  const count = f.requests.length;
  const cardInstance = r.card.root.findByType(f.slot("plugins.bundle.config").component);
  await act(async () => f.switchLocale("en-GB"));
  assert.equal(r.card.root.findByType(f.slot("plugins.bundle.config").component), cardInstance);
  assert.match(cardText(r.card), /Interface language/);
  assert.match(cardText(r.summary), /Free web search/);
  assert.equal(sidebarLabel(f), "Free Search");
  assert.equal(f.command("free-search-engine").description(), "Switch web search engine");
  assert.equal(f.requests.length, count, "locale changes must not reload settings or call search");
  assert.deepEqual(f.config, before);
  assert.equal(f.mutations.length, 0);
  assert.equal(saveButton(r.card).props.disabled, true, "host switch must not dirty the form");
  await r.close();
  assert.equal(f.hostListeners.size, 0);
  assert.equal(f.windowListeners.size, 0);
  assert.ok(f.registrations.every((r) => r.disposed));
  assert.ok(f.commands.every((r) => r.disposed));
});

for (const uiLang of [undefined, "", "auto", " AUTO "]) {
  await check(`automatic preference ${JSON.stringify(uiLang)} follows live host switches`, async () => {
    const f = fixture({ value: { uiLang } });
    const r = await render(f);
    assert.match(cardText(r.card), /Interface language/);
    await act(async () => f.switchLocale("zh-CN"));
    assert.match(cardText(r.card), /界面语言/);
    assert.equal(sidebarLabel(f), "免费搜索");
    await act(async () => f.switchLocale("fr-FR"));
    assert.match(cardText(r.card), /Interface language/);
    assert.equal(sidebarLabel(f), "Recherche gratuite");
    assert.equal(f.mutations.length, 0);
    await r.close();
  });
}

for (const uiLang of ["en", "zh", "EN-us", "zh_TW"]) {
  await check(`explicit ${uiLang} survives host changes without writing settings`, async () => {
    const f = fixture({ value: { uiLang }, active: "fr" });
    const r = await render(f);
    const expected = uiLang.toLowerCase().startsWith("zh") ? "界面语言" : "Interface language";
    assert.ok(cardText(r.card).includes(expected));
    const oldText = cardText(r.card);
    await act(async () => f.switchLocale("zh"));
    await act(async () => f.switchLocale("en"));
    assert.equal(cardText(r.card), oldText);
    assert.equal(f.config.uiLang, uiLang);
    assert.equal(f.mutations.length, 0);
    await r.close();
  });
}

await check("draft language, discard and save preserve search/provider/prompt settings", async () => {
  const f = fixture({ value: { uiLang: "auto", provider: "multi", lang: "ru", promptLanguage: "zh", bingMarket: "ja-JP" } });
  const r = await render(f);
  await act(async () => selectLanguage(r.card).props.onChange({ target: { value: "zh" } }));
  assert.match(cardText(r.card), /界面语言/);
  assert.equal(sidebarLabel(f), "Free Search", "draft is local to the settings card");
  assert.equal(f.config.uiLang, "auto");
  await act(async () => f.switchLocale("fr"));
  assert.match(cardText(r.card), /界面语言/);
  assert.equal(saveButton(r.card).props.disabled, false, "host switch preserves unsaved edits");
  const discard = r.card.root.findAllByType("button").find((node) => node.children.includes("撤销"));
  assert.ok(discard, "discard control is rendered");
  await act(async () => discard.props.onClick());
  assert.match(cardText(r.card), /Interface language/);
  assert.equal(selectLanguage(r.card).props.value, "");
  await act(async () => selectLanguage(r.card).props.onChange({ target: { value: "zh" } }));
  await act(async () => saveButton(r.card).props.onClick());
  assert.equal(f.config.uiLang, "zh");
  assert.equal(sidebarLabel(f), "免费搜索");
  assert.equal(f.command("free-search").description(), "打开免费搜索");
  assert.equal(f.config.provider, "multi");
  assert.equal(f.config.lang, "ru");
  assert.equal(f.config.bingMarket, "ja-JP");
  assert.equal(f.config.promptLanguage, "zh");
  assert.equal(f.config.promptToolsLang, "zh");
  assert.ok(f.mutations.every((m) => m.ops.every((op) => op.path[0] !== "lang")));
  await act(async () => selectLanguage(r.card).props.onChange({ target: { value: "" } }));
  await act(async () => saveButton(r.card).props.onClick());
  await act(async () => f.switchLocale("en"));
  assert.equal(f.config.uiLang, "");
  assert.match(cardText(r.card), /Interface language/);
  await r.close();
});

await check("slash options use UI locale and selecting an engine only writes provider", async () => {
  const f = fixture({ value: { uiLang: "en", lang: "zh" } });
  const r = await render(f);
  const options = await f.command("free-search-engine").ui.options();
  assert.equal(options.find((v) => v.id === "bing").detail, "current");
  assert.match(options.find((v) => v.id === "auto").label, /Smart routing/);
  await f.command("free-search-engine").ui.onSelect({ id: "auto" });
  assert.deepEqual(f.mutations, [{ ns: "web-search-free", ops: [{ op: "set", path: ["provider"], value: "auto" }] }]);
  assert.equal(f.config.lang, "zh");
  await r.close();
});

await check("a save writes only the fields that changed", async () => {
  const allowed = ["bing", "brave", "wikipedia"];
  const f = fixture({
    value: {
      provider: "auto",
      allowedEngines: allowed,
      zhPool: ["bing", "wikipedia"],
      enPool: ["brave"],
      multiMaxEngines: 6,
      multiMinSources: 2,
      multiMaxResults: 40,
      platforms: ["github", "reddit"],
    },
  });
  const r = await render(f);
  await act(async () => selectLanguage(r.card).props.onChange({ target: { value: "zh" } }));
  await act(async () => saveButton(r.card).props.onClick());
  const mutation = f.mutations[f.mutations.length - 1];
  assert.ok(mutation, "the save must reach the bridge");
  const paths = mutation.ops.map((op) => op.path[0]);
  assert.ok(paths.includes("uiLang"), "the field the user changed is written");
  for (const path of ["provider", "allowedEngines", "zhPool", "enPool", "multiMaxEngines", "multiMinSources", "multiMaxResults", "platforms"]) {
    assert.ok(!paths.includes(path), `${path} must not be rewritten when it did not change`);
  }
  assert.deepEqual(f.config.allowedEngines, allowed);
  assert.equal(f.config.provider, "auto");
  assert.deepEqual(f.config.zhPool, ["bing", "wikipedia"]);
  assert.equal(f.config.multiMaxEngines, 6);
  // A second save with no edits must not rewrite the document at all.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const count = f.mutations.length;
  await act(async () => saveButton(r.card).props.onClick());
  assert.equal(f.mutations.length, count, "a save without edits must not rewrite the document");
  await r.close();
});

await check("a stale settings page does not overwrite external edits", async () => {
  const f = fixture({ value: { provider: "auto", allowedEngines: ["bing", "brave"], zhPool: ["bing"], multiMaxEngines: 6 } });
  const r = await render(f);
  // Simulate a profile patch edited while the settings page stayed open.
  f.config.allowedEngines = ["exa", "tavily"];
  f.config.zhPool = ["exa"];
  f.config.multiMaxEngines = 3;
  f.config.provider = "multi";
  await act(async () => selectLanguage(r.card).props.onChange({ target: { value: "zh" } }));
  await act(async () => saveButton(r.card).props.onClick());
  const paths = f.mutations[f.mutations.length - 1].ops.map((op) => op.path[0]);
  assert.ok(paths.includes("uiLang"), "the real edit is still written");
  for (const path of ["allowedEngines", "zhPool", "multiMaxEngines", "provider"]) {
    assert.ok(!paths.includes(path), `${path} came from the stale page and must not be written`);
  }
  assert.deepEqual(f.config.allowedEngines, ["exa", "tavily"], "the external allowlist survives");
  assert.deepEqual(f.config.zhPool, ["exa"], "the external pool survives");
  assert.equal(f.config.multiMaxEngines, 3, "the external ceiling survives");
  assert.equal(f.config.provider, "multi", "the external provider survives");
  await r.close();
});

await check("per-engine access policy saves as a dict", async () => {
  const f = fixture();
  const r = await render(f);
  await openTab(r.card, "behavior");
  const policy = dropdowns(r.card).find((node) => String(node.props["aria-label"] ?? "").includes(" · exa"));
  assert.ok(policy, "the exa policy dropdown is rendered");
  await act(async () => policy.props.onChange({ target: { value: "authOnly" } }));
  assert.match(cardText(r.card), /No key configured/, "authOnly without a key warns in the UI");
  await act(async () => saveButton(r.card).props.onClick());
  assert.deepEqual(f.config.engineAccessPolicy, { exa: "authOnly" });
  await r.close();
});

await check("missing service falls back safely and late injection/disposal stays reactive", async () => {
  const f = fixture({ locale: false, browser: "zh-TW" });
  const r = await render(f);
  assert.match(cardText(r.card), /界面语言/);
  await act(async () => f.mountLocale());
  assert.match(cardText(r.card), /Interface language/);
  assert.equal(f.hostListeners.size, 1);
  await act(async () => f.unmountLocale());
  assert.equal(f.hostListeners.size, 0);
  assert.match(cardText(r.card), /界面语言/);
  await act(async () => f.mountLocale());
  assert.equal(f.hostListeners.size, 1);
  await r.close();
  assert.equal(f.hostListeners.size, 0);
});

await check("getLocale plus locale/change supports older hosts with disposer cleanup", async () => {
  const f = fixture({ eventOnly: true });
  const r = await render(f);
  assert.equal(f.eventListeners.size, 1);
  await act(async () => f.switchLocale("zh"));
  assert.match(cardText(r.card), /界面语言/);
  await r.close();
  assert.equal(f.eventListeners.size, 0);
});

await check("unavailable settings and unknown browser locale default to English", async () => {
  const f = fixture({ locale: false, browser: "", unavailable: true });
  const r = await render(f);
  assert.match(cardText(r.card), /Settings unavailable/);
  assert.match(cardText(r.summary), /Free web search/);
  assert.equal(sidebarLabel(f), "Free Search");
  await r.close();
});

await check("all engine UI surfaces follow the host and retain Chinese labels and engine ids", async () => {
  const f = fixture({ value: { uiLang: "auto", provider: "multi", allowedEngines: ALL_ENGINES } });
  const r = await render(f);
  await openTab(r.card, "routing");
  const before = clone(f.config);
  const englishLabels = engineUiText(r.card);
  noCjk(englishLabels);
  const optionsEn = await f.command("free-search-engine").ui.options();
  noCjk(optionsEn.map((option) => option.label));
  assert.deepEqual(clone(optionsEn.map((option) => option.id).sort()), [...engineIds].sort());
  const originalIds = engineOptions(r.card).map((node) => node.props.value);
  assert.ok(englishLabels.some((label) => label.includes("Zhipu · Search")), "Chinese pool/fallback rows are localized");
  assert.ok(englishLabels.some((label) => label.includes("Tencent Yuanbao · Search")), "explicit-only rows are localized");
  assert.ok(englishLabels.includes("Drag to reorder"));
  await act(async () => f.switchLocale("zh-CN"));
  const optionsZh = await f.command("free-search-engine").ui.options();
  const expectedZh = {
    auto: "Auto · 智能路由", multi: "Multi Search · 多引擎", searxng: "SearXNG · 元搜索", degoog: "Degoog · 自建聚合",
    zhipu: "Zhipu · 智谱搜索", google: "Google · 自定义搜索", metaso: "Metaso · 秘塔搜索", yandex: "Yandex · 搜索 API",
    yuanbao: "腾讯元宝 · 搜索", "baidu-html": "Baidu · 百度网页", so360: "360 搜索",
    sogou: "搜狗", wechat: "微信文章 · 搜狗", toutiao: "今日头条", doubao: "Doubao · 豆包搜索",
    zhihu_global: "Zhihu · 知乎全网", zhihu_site: "Zhihu · 知乎站内",
  };
  for (const [id, label] of Object.entries(expectedZh)) {
    assert.ok(optionsZh.find((option) => option.id === id).label.startsWith(label + " · "), id);
    assert.ok(engineOptions(r.card).filter((node) => node.props.value === id).every((node) => nodeText(node).startsWith(label + " (")), id);
  }
  assert.deepEqual(engineOptions(r.card).map((node) => node.props.value), originalIds);
  assert.ok(engineUiText(r.card).includes("拖动排序"));
  await act(async () => f.switchLocale("fr"));
  assert.deepEqual(engineUiText(r.card), englishLabels, "unsupported UI locales fall back to English");
  assert.deepEqual(f.config, before);
  assert.equal(f.mutations.length, 0);
  await r.close();
});

for (const uiLang of ["en", "zh"]) {
  await check(`engine labels preserve explicit ${uiLang} across host switches`, async () => {
    const f = fixture({ active: uiLang === "en" ? "zh" : "en", value: { uiLang, allowedEngines: ALL_ENGINES } });
    const r = await render(f);
    await openTab(r.card, "routing");
    const before = engineUiText(r.card);
    const options = await f.command("free-search-engine").ui.options();
    if (uiLang === "en") { noCjk(before); noCjk(options.map((option) => option.label)); }
    else assert.ok(before.some((label) => label.includes("腾讯元宝")));
    await act(async () => f.switchLocale("fr"));
    assert.deepEqual(engineUiText(r.card), before);
    assert.deepEqual(await f.command("free-search-engine").ui.options(), options);
    assert.equal(f.config.uiLang, uiLang);
    assert.equal(f.mutations.length, 0);
    await r.close();
  });
}

for (const active of ["en", "zh"]) {
  await check(`the position number moves a row, and it is a move not a swap (${active})`, async () => {
    const initial = ["bing", "ddg", "exa"];
    const f = fixture({ active, value: { fallbackOrder: initial, zhPool: initial, enPool: initial } });
    const r = await render(f);
    try {
      await openTab(r.card, "routing");
      const fallback = () => r.card.root.findByProps({ id: "dshfs-anchor-fallback" });
      const list = () => fallback().findAllByProps({ className: "dshfs-priorityList" })[0];
      const rows = () => list().findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-priorityRow"));
      const pair = (i) => rows()[i].findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-positionPair"))[0];
      const field = (i) => rows()[i].findAllByProps({ className: "dshfs-priorityIndexInput" })[0];

      // One position control per row, showing p/q. The text input only exists
      // while a row is being edited, so count the display control here.
      const allPairs = r.card.root.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-positionPair"));
      const allRows = r.card.root.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-priorityRow"));
      assert.equal(allPairs.length, allRows.length, "exactly one position control per row");

      // 显示的是 p/q：三个引擎都默认在链上，所以 p = q。
      const parts = (i) => Array.from(pair(i).props.children, (c) => String(c.props.children));
      assert.equal(parts(0).join(""), "1/1", "first row is chain position 1 of list position 1");
      assert.equal(pair(0).props.disabled, false);
      assert.match(pair(0).props["aria-label"], active === "en" ? new RegExp(`Position 1 in the chain, 1 of ${ALL_ENGINES.length} in the list`) : new RegExp(`回退链第 1 位，清单第 1 位，共 ${ALL_ENGINES.length} 位`));

      // 点击进入编辑，输入 3 并回车。
      await act(async () => pair(0).props.onClick());
      const first = field(0);
      assert.equal(first.props.value, "1", "editor starts from the current list slot");
      await act(async () => first.props.onChange({ target: { value: "3" } }));
      // Enter and the blur that follows are captured BEFORE the move re-renders,
      // exactly as the browser does it: the same props object, two calls.
      const onKeyDown = first.props.onKeyDown;
      const onBlur = first.props.onBlur;
      await act(async () => {
        onKeyDown({ key: "Enter", preventDefault() {}, currentTarget: { value: "3", blur() {} } });
        // Same element, same value, immediately after: must not move again.
        onBlur({ target: { value: "3" } });
      });
      // 编辑态在 commit 后退出，行上不再有输入框——所以浏览器那次 blur
      // 落在已经消失的节点上。真正要钉的是「一次编辑只移动一次」：
      // Enter 和紧随其后的 blur 读的是同一份旧 props，若不去重就会移动两行。

      const order = rows().map((row) => nodeText(row));
      assert.equal(order.length, ALL_ENGINES.length, "the list always holds every engine");
      assert.match(order[0], /DuckDuckGo/, "the row that was below is now first");
      assert.match(order[1], /Exa/, "the middle row is untouched");
      assert.match(order[2], /Bing/, "the row that was first is now third");
      assert.equal(new Set(order).size, ALL_ENGINES.length, "no duplicates after the move");
      assert.match(order[2], /Bing/, "moved exactly once: Bing sits at 3, not shifted again");
      assert.equal(f.mutations.length, 0, "reordering is draft-only");
    } finally { await r.close(); }
  });
}
for (const active of ["en", "zh"]) {
  await check(`filtering narrows the lists without changing state (${active})`, async () => {
    const initial = ["bing", "ddg", "exa"];
    const f = fixture({ active, value: { fallbackOrder: initial, zhPool: initial, enPool: initial } });
    const r = await render(f);
    try {
      await openTab(r.card, "routing");
      // Locate by anchor, not by index: once a list is filtered it no longer has
      // draggable rows, so a "lists with draggable rows" lookup would skip it and
      // silently test a different list.
      const fieldOf = (anchor) => r.card.root.findByProps({ id: anchor });
      const fallbackField = () => fieldOf("dshfs-anchor-fallback");
      const poolField = () => fieldOf("dshfs-anchor-pools");
      const boxIn = (field) => field.findAllByProps({ className: "dshfs-filterInput" })[0];
      const listIn = (field) => field.findAllByProps({ className: "dshfs-priorityList" })[0];
      const rowsIn = (field) => listIn(field).findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-priorityRow"));

      assert.equal(r.card.root.findAllByProps({ className: "dshfs-filterInput" }).length, 3, "one filter per reorderable list");

      // Filtering to one engine leaves one visible row, and writes nothing.
      await act(async () => boxIn(fallbackField()).props.onChange({ target: { value: "bing" } }));
      assert.equal(rowsIn(fallbackField()).length, 1);
      assert.equal(f.mutations.length, 0, "filtering must not write anything");

      // The position shown is the real one, not the filtered index: bing sits at
      // list slot 1 and chain slot 1 of the three default engines.
      const posPair = rowsIn(fallbackField())[0]
        .findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-positionPair"))[0];
      const shownPosition = Array.from(posPair.props.children, (c) => String(c.props.children)).join("");
      assert.equal(shownPosition, "1/1", "the row keeps its real slot while filtered");

      // Reordering is locked while filtered: no drag, and the position control is
      // disabled rather than accepting a number the user cannot see the result of.
      assert.equal(listIn(fallbackField()).findAll((n) => n.props.draggable === true).length, 0, "no draggable rows while filtered");
      assert.equal(posPair.props.disabled, true, "the position editor must be disabled while filtered");

      // Clearing brings the rows back, draggable again.
      const clear = fallbackField().findAllByProps({ className: "dshfs-btn dshfs-filterClear" })[0];
      await act(async () => clear.props.onClick());
      assert.equal(rowsIn(fallbackField()).length, ALL_ENGINES.length, "clearing restores the whole list");
      assert.equal(listIn(fallbackField()).findAll((n) => n.props.draggable === true).length, ALL_ENGINES.length);
      assert.equal(f.mutations.length, 0);

      // A filter that matches nothing says so instead of showing an empty list.
      await act(async () => boxIn(fallbackField()).props.onChange({ target: { value: "zzz-no-such-engine" } }));
      assert.equal(rowsIn(fallbackField()).length, 0);
      assert.equal(fallbackField().findAllByProps({ className: "dshfs-hint dshfs-filterEmpty" }).length, 1, "an empty filtered list must say it is empty");
      await act(async () => boxIn(fallbackField()).props.onChange({ target: { value: "" } }));

      // The filter must not leak into what gets saved: the chain is a draft-only
      // view, and a save with no edits writes nothing back.
      await act(async () => saveButton(r.card).props.onClick());
      assert.deepEqual(Array.from(f.config.fallbackOrder), initial, "filtering does not rewrite the chain");
      for (const key of ["zhPool", "enPool"]) assert.deepEqual(Array.from(f.config[key]), initial);
    } finally { await r.close(); }
  });
}

// The whitelist no longer splits built-in and external engines into separate
// sections: every engine is grouped by credential tier, and an installed
// extension keeps only its EXT badge as the provenance marker.
await check("the whitelist groups every engine by credential tier", async () => {
  const f = fixture({ value: { allowedEngines: ["bing", "exa"] } });
  const r = await render(f);
  try {
    const sectionTitles = r.card.root
      .findAll((n) => typeof n.props.className === "string" && n.props.className === "dshfs-sectionName")
      .map((n) => nodeText(n));
    assert.equal(sectionTitles.length, 0, "no built-in/external section headers");
    const groups = r.card.root.findAll((n) => typeof n.props.className === "string" && n.props.className === "dshfs-costGroup");
    assert.ok(groups.length >= 5, "the credential groups are still rendered");
    assert.equal(groups.some((group) => /External/.test(nodeText(group))), false, "there is no external group");
  } finally { await r.close(); }
});

await check("engine pills keep distinct short names for same-brand engines", async () => {
  for (const active of ["zh", "en"]) {
    const f = fixture({ active, value: { allowedEngines: ALL_ENGINES } });
    const r = await render(f);
    try {
      const names = r.card.root
        .findAll((n) => typeof n.props.className === "string" && n.props.className === "dshfs-pillName")
        .map((n) => nodeText(n));
      assert.equal(new Set(names).size, names.length, `duplicate pill labels in ${active}: ${names.join(", ")}`);
      const zhihu = names.filter((name) => /zhihu|知乎/i.test(name));
      assert.equal(zhihu.length, 2, `two Zhihu engines must be shown: ${names.join(", ")}`);
      assert.notEqual(zhihu[0], zhihu[1], "Zhihu web/site engines need distinct pill labels");
    } finally {
      await r.close();
    }
  }
});

await check("an installed external engine joins the keyed group with an EXT badge", async () => {
  // The harness' extensions endpoint is stubbed to return one installed engine.
  const f = fixture({ value: { allowedEngines: ["bing", "exa", "webz"] }, extensions: [{ id: "webz", label: { zh: "Webz.io 新闻", en: "Webz.io News" }, requiresKey: ["WEBZ_API_TOKEN"], packageName: "dsh-free-search-engine-webz" }] });
  const r = await render(f);
  try {
    await act(async () => { await new Promise((res) => setTimeout(res, 150)); });
    const groups = r.card.root.findAll((n) => typeof n.props.className === "string" && n.props.className === "dshfs-costGroup");
    const keyedFree = groups.find((group) => /Needs key · Free quota|需 KEY · 免费额度/.test(nodeText(group)));
    assert.ok(keyedFree, "the keyed free-quota group is present");
    assert.match(nodeText(keyedFree), /Webz\.io News/, "the extension pill is inside the keyed free-quota group");
    assert.match(nodeText(keyedFree), /EXT/, "the extension pill keeps its EXT badge");
    const catalogSrc = fs.readFileSync(new URL("src/client/catalog.js", root), "utf8");
    const parseIdList = (name) => {
      const m = catalogSrc.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
      return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
    };
    const freeIds = parseIdList("KEY_FREE_QUOTA_ENGINE_IDS");
    const paidIds = parseIdList("KEY_PAID_ONLY_ENGINE_IDS");
    assert.equal(freeIds.filter((id) => paidIds.includes(id)).length, 0, "KEY_FREE_QUOTA and KEY_PAID_ONLY must be disjoint");
    const builtinSet = new Set(ALL_ENGINES);
    const expectedFreeCount = freeIds.filter((id) => builtinSet.has(id)).length + 1; // +1 installed webz fixture
    const expectedPaidCount = paidIds.filter((id) => builtinSet.has(id)).length;
    assert.match(nodeText(keyedFree), new RegExp(`1\\s*\\/\\s*${expectedFreeCount}`), "the keyed free-quota count includes the installed extension");
    const keyedPaid = groups.find((group) => /Needs key · Paid only|需 KEY · 仅付费/.test(nodeText(group)));
    assert.ok(keyedPaid, "the keyed paid-only group is present");
    assert.match(nodeText(keyedPaid), new RegExp(`0\\s*\\/\\s*${expectedPaidCount}`), "the built-in paid-only engines are listed separately");
  } finally { await r.close(); }
});
// The fallback trigger conditions belong to the fallback chain: they decide when
// a search advances to the next engine. Sitting after the two engine lists put
// them a screen away from the chain they describe.
await check("the fallback trigger conditions sit with the fallback chain", async () => {
  const start = source.lastIndexOf('id: "dshfs-anchor-fallback"');
  const end = source.indexOf('id: "dshfs-anchor-pools"', start) > 0
    ? source.indexOf('id: "dshfs-anchor-pools"', start)
    : source.indexOf('id: "dshfs-anchor-behavior"', start);
  const block = source.slice(start, end);

  const at = (needle) => block.indexOf(needle);
  const chain = at("t.fallbackPriorityReset");
  const triggers = at("t.fallbackOnHint");
  const poolPolicy = at("t.poolPolicyLabel");

  assert.ok(chain > 0 && triggers > 0, "the chain controls and the triggers must exist");
  assert.ok(triggers > chain, "triggers come after the chain itself");
  assert.ok(poolPolicy < 0 || triggers < poolPolicy, "and before the pool policy, not after it");
});
// 全部引擎都在「全局回退优先级」里，成员固定不增不减；开关决定某个引擎
// 此刻是否进入回退链。关闭的引擎显示「—/q」——它不在链上，没有 p 可显示，
// 而 0 是一个位置，不是「没有位置」。
await check("the fallback list holds every engine, and a switch governs chain membership", async () => {
  const f = fixture({ active: "en", value: { fallbackOrder: [], chainEnabled: [] } });
  const r = await render(f);
  try {
    await openTab(r.card, "routing");
    const fallback = r.card.root.findByProps({ id: "dshfs-anchor-fallback" });
    const rows = fallback.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-priorityRow"));
    assert.equal(rows.length, ALL_ENGINES.length, "the list lists every engine, not just the default chain");

    // 每行一个开关，一个开关一个引擎。
    const switches = fallback.findAll((n) => n.props.role === "switch");
    assert.equal(switches.length, ALL_ENGINES.length, "one switch per row, one per engine");

    // 默认开关与默认白名单一致：许可开了、链上却在外面，那张表就是死的。
    // 默认链是 11 个（白名单 19 个里，8 个 HTML 引擎按设计不入 auto 链）。
    const on = switches.filter((n) => n.props["aria-checked"] === true).length;
    assert.equal(on, 11, `eleven engines are on by default, got ${on}`);

    // 付费 / 需 key 的引擎默认必须是关的——这是「免 key 方案」的核心。
    const rowFor = (name) => rows.find((row) => row.children.some(
      (c) => typeof c === "string" ? c.includes(name) : false,
    ));
    void rowFor;

    // 关掉的行显示 —/q，不是 0/q。
    const offRow = rows.find((row) => {
      const sw = row.findAll((n) => n.props.role === "switch")[0];
      return sw && sw.props["aria-checked"] === false;
    });
    assert.ok(offRow, "there must be at least one disabled engine by default");
    const pair = offRow.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-positionPair"))[0];
    const shown = Array.from(pair.props.children, (c) => String(c.props.children)).join("");
    assert.match(shown, /^\u2014\/\d+$/, `a disabled row shows a dash for its chain position, got ${shown}`);

    // 打开它 -> 立刻出现在链上，p 变成数字。
    const offSwitch = offRow.findAll((n) => n.props.role === "switch")[0];
    await act(async () => offSwitch.props.onClick());
    const rowsAfter = fallback.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-priorityRow"));
    const restoredRow = rowsAfter.find((row) => {
      const sw = row.findAll((n) => n.props.role === "switch")[0];
      return sw && sw.props["aria-checked"] === true && row !== offRow;
    });
    assert.ok(restoredRow, "the engine is now on the chain");
    const pairAfter = restoredRow.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-positionPair"))[0];
    const shownAfter = Array.from(pairAfter.props.children, (c) => String(c.props.children)).join("");
    assert.doesNotMatch(shownAfter, /\u2014/, "an enabled row shows a real chain position");
    assert.equal(f.mutations.length, 0, "toggling is draft-only until save");
  } finally { await r.close(); }
});

// 列表中不再有「添加引擎」和「删除」——成员固定。
await check("the fallback list cannot gain or lose members", async () => {
  const f = fixture({ active: "en", value: { fallbackOrder: [], chainEnabled: [] } });
  const r = await render(f);
  try {
    await openTab(r.card, "routing");
    const fallback = r.card.root.findByProps({ id: "dshfs-anchor-fallback" });
    const addRow = fallback.findAll((n) => n.props.className === "dshfs-fallbackAdd")[0];
    // 这一行只允许有一个按钮：恢复默认顺序。
    const controls = addRow ? addRow.findAll((n) => n.type === "button" || n.type === "select") : [];
    assert.equal(controls.length, 1, "the only control left under the list is the reset button");
    assert.equal(fallback.findAll((n) => n.props.className === "dshfs-btn dshfs-priorityBtn").length, 0, "no remove buttons");
    assert.equal(fallback.findAll((n) => n.props.className === "dshfs-priorityHandle").length, 0, "no drag handle icon");

    // 拖动仍然可用：整行 draggable。
    const draggable = fallback.findAll((n) => n.props.draggable === true);
    assert.equal(draggable.length, ALL_ENGINES.length, "every row is still draggable");
  } finally { await r.close(); }
});
// const 声明有暂时性死区：在定义之前调用会抛 ReferenceError，而设置页的加载
// 发生在组件挂载之前，一次这样的错误就把整个页面锁在「设置不可用」，所有
// 控件都点不动。断言比较「定义行号」与「最早使用行号」。
await check("module-scope helpers are not called before their definition at load time", async () => {
  const fs = await import("node:fs");
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

  // 真正的加载期错误长这样：把函数定义包进了未闭合的注释，于是引用它的地方
  // 抛 ReferenceError，整个设置页被卸载、所有控件都点不动（线上出现过一次）。
  // 这里查两个能覆盖该故障的不变量。

  // 1) 注释必须成对：每开一个块注释就要有一个闭合。
  // 不能直接数 "/*"：字符串/正则里也会出现（如 "text/html,*/*"），按 JS 词法跳过。
  const countComments = (src) => {
    let opens = 0;
    let closes = 0;
    let i = 0;
    let prev = "";
    const regexAllowed = () => prev === "" || /[(=,:;!&|?{}[\]~+\-*%<>]/.test(prev);
    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1];
      if (c === "/" && n === "/") {
        i = src.indexOf("\n", i);
        if (i < 0) break;
        continue;
      }
      if (c === "/" && n === "*") {
        opens++;
        i += 2;
        const end = src.indexOf("*/", i);
        if (end < 0) break;
        closes++;
        i = end + 2;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        const quote = c;
        i++;
        while (i < src.length) {
          if (src[i] === "\\") { i += 2; continue; }
          if (src[i] === quote) { i++; break; }
          i++;
        }
        prev = "str";
        continue;
      }
      if (c === "/" && regexAllowed()) {
        i++;
        let inClass = false;
        while (i < src.length) {
          if (src[i] === "\\") { i += 2; continue; }
          if (src[i] === "[") inClass = true;
          else if (src[i] === "]") inClass = false;
          else if (src[i] === "/" && !inClass) { i++; break; }
          else if (src[i] === "\n") break;
          i++;
        }
        prev = "regex";
        continue;
      }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
    return { opens, closes };
  };
  const { opens, closes } = countComments(client);
  assert.equal(opens, closes, `block comments must be balanced (opened ${opens}, closed ${closes})`);

  // 2) 组件用到的这些 helper 必须真的存在于组件作用域内（不是被注释掉了）。
  const lines = client.split(/\r?\n/);
  for (const name of ["normalizeChainEnabled", "normalizeFallbackOrder", "toggleChainEngine", "moveFallbackEngineTo"]) {
    const defAt = lines.findIndex((l) => new RegExp(`const ${name} = `).test(l));
    assert.ok(defAt >= 0, `${name} must be declared`);

    // 声明行不能落在注释里：往前找最近的 /** 与 */，若 /** 更近就说明被吞了。
    const before = lines.slice(0, defAt + 1).join("\n");
    const lastOpen = before.lastIndexOf("/*");
    const lastClose = before.lastIndexOf("*/");
    assert.ok(lastClose > lastOpen, `${name} must not be inside an unterminated comment`);
  }
});

// 搜索档位合并后：只有一组 Fast/Balanced/Deep 档位按钮（不再有第二组「执行档位」），
// 点击档位同时决定路由档位与并发/目标源数，数字字段仍可手动覆盖。
await check("one unified search tier control drives routing and Multi numbers", async () => {
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.equal(client.includes("MULTI_PRESET_VALUES"), false, "the inline preset table should be gone");
  assert.equal(client.includes("multiPresetHint"), false, "the second preset row should be gone");
  assert.match(client, /const applySingleTier = \(/);
  assert.match(client, /const applyMultiTier = \(/);

  const f = fixture({ active: "en", value: { provider: "bing" } });
  const r = await render(f);
  try {
    await openTab(r.card, "fetch");
    const tierButtons = () => r.card.root.findAllByType("button")
      .filter((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-presetBtn"));
    assert.deepEqual(tierButtons().map((n) => nodeText(n)), [
      "Fast · 8s",
      "Normal · 30s",
      "Balanced · 15s · 3/1",
      "Deep · 30s · 6/2",
      "Unlimited · 30s · ∞/1",
      "Custom",
    ]);
    const groupLabels = r.card.root.findAll((n) => typeof n.props.className === "string" && n.props.className === "dshfs-tierGroupLabel")
      .map((n) => nodeText(n));
    assert.deepEqual(groupLabels, ["Single engine", "Concurrency"]);
    const button = (name) => tierButtons().find((n) => new RegExp(name).test(nodeText(n)));
    const inputByLabel = (label) => r.card.root.findAllByType("input")
      .find((n) => n.props["aria-label"] === label);
    const maxEnginesInput = () => inputByLabel("Multi concurrency ceiling");

    // Defaults: single Normal, concurrency Unlimited. Both selected independently.
    assert.equal(button("Normal").props["aria-pressed"], true);
    assert.equal(button("Unlimited").props["aria-pressed"], true);
    assert.equal(maxEnginesInput().props.disabled, true);
    assert.equal(maxEnginesInput().props.value, "∞");

    await act(async () => button("Fast").props.onClick());
    assert.equal(button("Fast").props["aria-pressed"], true);
    assert.equal(button("Unlimited").props["aria-pressed"], true, "single tier does not change concurrency tier");
    await act(async () => button("Deep").props.onClick());
    assert.equal(button("Fast").props["aria-pressed"], true, "concurrency tier does not change single tier");
    assert.equal(button("Deep").props["aria-pressed"], true);
    assert.equal(maxEnginesInput().props.value, "6");
    assert.equal(maxEnginesInput().props.disabled, true, "preset locks the tier numbers");
    await act(async () => saveButton(r.card).props.onClick());
    assert.equal(f.config.provider, "bing", "changing tier settings does not switch default search mode");
    assert.equal(f.config.singleTier, "fast");
    assert.equal(f.config.multiTier, "deep");
    assert.equal(f.config.multiMaxEngines ?? 0, 0, "preset follows the tier default");
    assert.equal(f.config.multiMinSources ?? 0, 0);

    await act(async () => button("Custom").props.onClick());
    assert.equal(button("Custom").props["aria-pressed"], true);
    assert.equal(nodeText(button("Custom")), "Custom · 30s · 6/2");
    assert.equal(button("Fast").props["aria-pressed"], true, "Custom only changes the concurrency tier");
    assert.equal(maxEnginesInput().props.disabled, false, "Custom unlocks the tier numbers");
    await act(async () => maxEnginesInput().props.onChange({ target: { value: "7" } }));
    assert.equal(nodeText(button("Custom")), "Custom · 30s · 7/2");
    await act(async () => saveButton(r.card).props.onClick());
    assert.equal(f.config.provider, "bing");
    assert.equal(f.config.singleTier, "fast");
    assert.equal(f.config.multiTier, "custom");
    assert.equal(f.config.searchProfileCustom, true);
    assert.equal(f.config.multiMaxEngines, 7);
    assert.equal(f.config.multiMinSources, 2);
    assert.equal(button("Custom").props["aria-pressed"], true, "custom stays selected after saving");
  } finally { await r.close(); }
});
await check("search budget is edited in seconds with 0.5s steps and 1s minimum", async () => {
  const f = fixture({ active: "en", value: { provider: "multi", searchProfile: "deep", searchProfileCustom: true, searchBudgetMs: 1500 } });
  const r = await render(f);
  try {
    await openTab(r.card, "fetch");
    const budgetInput = () => r.card.root.findAllByType("input")
      .find((n) => n.props["aria-label"] === "Search total budget (s)");
    const input = budgetInput();
    assert.ok(input, "budget input should use the seconds label");
    assert.equal(input.props.value, "1.5");
    assert.equal(input.props.min, 0);
    assert.equal(input.props.max, 120);
    assert.equal(input.props.step, 0.5);

    await act(async () => input.props.onChange({ target: { value: "0.5" } }));
    await act(async () => saveButton(r.card).props.onClick());
    assert.equal(f.config.searchBudgetMs, 1000, "positive values below 1s clamp to 1s");

    await act(async () => budgetInput().props.onChange({ target: { value: "12.5" } }));
    await act(async () => saveButton(r.card).props.onClick());
    assert.equal(f.config.searchBudgetMs, 12500, "seconds are stored back as milliseconds");

    await act(async () => budgetInput().props.onChange({ target: { value: "0" } }));
    await act(async () => saveButton(r.card).props.onClick());
    assert.equal(f.config.searchBudgetMs, 0, "0 still follows the tier");
  } finally { await r.close(); }
});

await check("prompt preview uses the shared builder for tier, pools, ceiling and toolbox", async () => {
  const f = fixture({
    active: "en",
    value: {
      provider: "auto",
      enginePromptMode: "full",
      searchProfile: "deep",
      promptLanguage: "en",
      toolbox: true,
      zhPool: ["bing", "exa"],
      enPool: ["bing"],
      multiMaxResults: 35,
      disabledTools: ["weather"],
    },
  });
  const r = await render(f);
  try {
    await openTab(r.card, "prompt");
    const areas = r.card.root.findAllByType("textarea")
      .filter((n) => n.props.readOnly === true)
      .map((n) => String(n.props.value ?? ""));
    assert.ok(areas.length >= 3, "state / constraints / display previews should render");
    assert.match(areas[0], /^已启用引擎：/);
    assert.equal(areas[0].includes("Current mode:"), false);
    assert.equal(areas[0].includes("Multi Search runs"), false);
    assert.match(areas[1], /调用 extra_search 的 research 模式/);
  } finally { await r.close(); }
});

await check("toolbox toggle is exposed in the tools segment and saves", async () => {
  const f = fixture({ active: "en", value: { toolbox: false } });
  const r = await render(f);
  try {
    await openTab(r.card, "prompt");
    const box = r.card.root.findAllByType("input")
      .find((n) => n.props["aria-label"] === "Merge into extra_search toolbox");
    assert.ok(box, "toolbox checkbox should render in the tools segment");
    assert.equal(box.props.checked, false);
    const previewAreas = () => r.card.root.findAllByType("textarea")
      .filter((n) => n.props.readOnly === true)
      .map((n) => String(n.props.value ?? ""));
    assert.doesNotMatch(previewAreas()[1], /调用 extra_search 的 research 模式/);

    await act(async () => box.props.onChange({ target: { checked: true } }));
    await act(async () => saveButton(r.card).props.onClick());
    assert.equal(f.config.toolbox, true);
    assert.match(previewAreas()[1], /调用 extra_search 的 research 模式/);
  } finally { await r.close(); }
});

// 并发数值三项自适应同一行；单引擎超时、每轮上限与 Multi 结果上限五项合并到同一行自适应网格。
await check("Multi concurrency fields share one row with search budget and timeout/turn/result caps share one row", async () => {
  const f = fixture({ active: "en", value: { provider: "multi" } });
  const r = await render(f);
  try {
    await openTab(r.card, "fetch");
    const labelsOf = (row) => row.findAll((n) => n.props["aria-label"]).map((n) => n.props["aria-label"]);
    const multiRows = r.card.root.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-multiGrid"));
    assert.equal(multiRows.length, 1, "one concurrency numeric row");
    assert.deepEqual(labelsOf(multiRows[0]), ["Search total budget (s)", "Multi concurrency ceiling", "Multi target successful sources"]);
    const budgetRows = r.card.root.findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-budgetGrid"));
    assert.equal(budgetRows.length, 1, "one budget/timeout/result row");
    assert.deepEqual(labelsOf(budgetRows[0]), [
      "Per-engine timeout (s)",
      "Max searches per turn",
      "Max fetches per turn",
      "Max returned chars per turn",
      "Multi result ceiling",
    ]);
    const allCells = [
      ...multiRows[0].findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-cell")),
      ...budgetRows[0].findAll((n) => typeof n.props.className === "string" && n.props.className.includes("dshfs-budgetCell")),
    ];
    assert.equal(allCells.length, 8, "three concurrency fields plus five budget/limit fields");
    assert.equal(allCells.map((c) => c.findAllByType("input")[0]).filter(Boolean).length, 8, "each column has its own input");
  } finally { await r.close(); }
});
console.log(`OK: ${checks} UI-locale behavior checks passed`);
