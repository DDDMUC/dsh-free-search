// Offline test for the composer input-bar search engine switcher (conversation.input.right).
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
const source = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
async function check(name, fn) {
  await fn();
  console.log(`  ok  ${name}`);
  checks++;
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const textOf = (node) => {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.children);
};
const findTrigger = (root) =>
  root.find((n) => typeof n.props?.className === "string" && n.props.className.split(/\s+/).includes("dshfs-csTrigger"));

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function createHost({
  active = "zh",
  provider = "auto",
  allowedEngines = ["bing", "ddg", "exa"],
  disabledEngines = [],
  composerSwitcher = true,
  failMutate = false,
  throwOnComposerSlot = false,
  hasStartedBySession = {},
  confirmResult = true,
} = {}) {
  const config = { provider, composerSwitcher, allowedEngines: [...allowedEngines], disabledEngines: [...disabledEngines] };
  const webAccessState = new Map();
  const webAccessCalls = [];
  const confirms = [];
  const cleanups = [];
  const localeListeners = new Set();
  const registrations = [];
  const commands = [];
  const requests = [];
  const mutations = [];
  let layoutPanel = "";
  let snapshot = Object.freeze({ active, locales: [], revision: 0 });
  const face = {
    getSnapshot: () => snapshot,
    subscribe(fn) { localeListeners.add(fn); return () => localeListeners.delete(fn); },
  };
  const command = {
    register(contribution) {
      commands.push(contribution);
      return () => {};
    },
  };
  const scope = {
    get: (key) => (key === "locale" ? face : key === "commandUi" ? command : key === "layout" ? { selectPanel: (id) => { layoutPanel = id; } } : undefined),
    on: () => () => {},
    effect: (fn) => { const d = fn(); if (typeof d === "function") cleanups.push(d); },
  };
  const ctx = {
    get: scope.get,
    effect: scope.effect,
    inject(keys, fn) {
      if (keys.includes("locale") || keys.includes("commandUi")) fn(scope);
    },
    slots: {
      inject(name, fn) {
        if (throwOnComposerSlot && name === "conversation.input.right") {
          throw new Error("unknown slot: conversation.input.right");
        }
        const d = fn();
        if (typeof d === "function") cleanups.push(d);
      },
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
  const fetch = async (url, options = {}) => {
    const endpoint = new URL(url, "http://fixture/").pathname.split("/").pop();
    requests.push(endpoint);
    if (endpoint === "describe") {
      return response({
        ok: true,
        value: {
          writable: true,
          effectiveProvider: "bing",
          keylessEngines: ["bing", "ddg", "exa"],
          optionalKeyEngines: ["exa"],
          namespaces: [{ ns: "web-search-free", value: clone(config) }],
        },
      });
    }
    if (endpoint === "mutate") {
      const payload = JSON.parse(options.body || "{}");
      mutations.push(payload);
      if (failMutate) return response({ ok: false, error: "readonly" });
      for (const op of payload.ops || []) {
        if (op.op === "set" && op.path?.[0] === "provider") config.provider = op.value;
      }
      return response({ ok: true, value: { value: clone(config) } });
    }
    if (endpoint === "web-access") {
      const payload = JSON.parse(options.body || "{}");
      const cur = webAccessState.get(payload.sessionId) || { sessionId: payload.sessionId || "", mode: "off", prevMode: "off", omitTools: false, engine: "", engineScope: "off", prevEngine: "" };
      const started = Object.prototype.hasOwnProperty.call(hasStartedBySession, payload.sessionId)
        ? hasStartedBySession[payload.sessionId]
        : true;
      return response({ ok: true, value: { ...clone(cur), hasStarted: started } });
    }
    if (endpoint === "web-access-set") {
      const payload = JSON.parse(options.body || "{}");
      webAccessCalls.push(clone(payload));
      const sid = payload.sessionId || "";
      if (!sid) return response({ ok: false, error: "missing sessionId" });
      const prev = webAccessState.get(sid);
      const started = Object.prototype.hasOwnProperty.call(hasStartedBySession, sid)
        ? hasStartedBySession[sid]
        : true;
      if (payload.kind === "engine") {
        const next = {
          sessionId: sid,
          mode: "off",
          prevMode: payload.scope === "turn" && prev?.mode === "session" ? "session" : "off",
          omitTools: false,
          engine: payload.engine,
          engineScope: payload.scope,
          prevEngine: payload.scope === "turn" && prev?.engineScope === "session" ? prev.engine : "",
        };
        webAccessState.set(sid, next);
        return response({ ok: true, value: { ...clone(next), hasStarted: started } });
      }
      const mode = payload.mode || "off";
      if (mode === "off") {
        webAccessState.delete(sid);
        return response({ ok: true, value: { sessionId: sid, mode: "off", prevMode: "off", omitTools: false, engine: "", engineScope: "off", prevEngine: "", hasStarted: true } });
      }
      const prevMode = mode === "turn" ? (prev ? (prev.mode === "turn" ? prev.prevMode : prev.mode) : "off") : "off";
      const omitTools = mode === "session"
        ? payload.omitTools === true
        : (prevMode === "session" ? prev?.omitTools === true : false);
      const next = { sessionId: sid, mode, prevMode, omitTools, engine: "", engineScope: "off", prevEngine: "" };
      webAccessState.set(sid, next);
      return response({ ok: true, value: { ...clone(next), hasStarted: started } });
    }
    return response({ ok: true, value: {} });
  };
  const fakeDoc = {
    baseURI: "http://fixture/",
    head: { appendChild: () => {} },
    body: {},
    querySelector: () => null,
    createElement: () => ({ dataset: {}, textContent: "" }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const fakeWindow = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    confirm: (msg) => {
      confirms.push(String(msg ?? ""));
      return typeof confirmResult === "function" ? confirmResult(msg) : Boolean(confirmResult);
    },
  };
  const fakeReactDom = {
    createPortal: (node) => node,
  };
  let loaded;
  vm.runInNewContext(source, {
    window: {
      ...fakeWindow,
      __ModuleLoader__: { load: (def) => { loaded = def; } },
    },
    document: fakeDoc,
    navigator: { language: active },
    fetch,
    URL,
    AbortSignal,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
  }, { filename: "lib/client.js" });
  const mod = loaded.factory((id) => {
    if (id === "react-dom") return fakeReactDom;
    return require(id);
  });
  mod.apply(ctx);
  return {
    config,
    webAccessState,
    webAccessCalls,
    confirms,
    registrations,
    commands,
    requests,
    mutations,
    cleanups,
    getLayoutPanel: () => layoutPanel,
    setLocale(next) {
      snapshot = Object.freeze({ active: next, locales: [], revision: snapshot.revision + 1 });
      for (const fn of localeListeners) fn();
    },
    dispose() {
      for (const fn of cleanups.splice(0)) fn();
    },
  };
}

await check("registers in conversation.input.right with order 100 and cleans up", async () => {
  const host = createHost();
  const entry = host.registrations.find((r) => r.meta.name === "conversation.input.right");
  assert.ok(entry, "missing conversation.input.right registration");
  assert.equal(entry.meta.id, "dsh-free-search-engine");
  assert.equal(entry.meta.order, 100);
  assert.equal(entry.disposed, false);
  host.dispose();
  assert.equal(entry.disposed, true);
});

await check("shares initial describe, filters enabled engines, and supports search + hot switch + cross-sync", async () => {
  const host = createHost({ active: "zh", provider: "auto", allowedEngines: ["bing", "ddg", "exa"] });
  const entry = host.registrations.find((r) => r.meta.name === "conversation.input.right");
  let r1, r2;
  await act(async () => {
    r1 = TestRenderer.create(React.createElement(entry.component, {}));
    r2 = TestRenderer.create(React.createElement(entry.component, {}));
  });
  await flush();
  assert.equal(host.requests.filter((x) => x === "describe").length, 1, "two switchers and apply() share initial readSettingsOnce()");
  const trigger1 = findTrigger(r1.root);
  assert.equal(findTrigger(r1.root).props.className.includes("dshfs-csTriggerAuto"), true, "auto trigger matches AUTO badge color");
  assert.equal(textOf(findTrigger(r1.root).findByProps({ className: "dshfs-csLabel" })), "Auto");

  await act(async () => { trigger1.props.onClick(); });
  await flush();
  const options = r1.root.findAll((n) => n.props?.role === "option");
  assert.deepEqual(options.map((n) => n.props["data-engine-id"]), ["auto", "multi", "ddg", "bing", "exa"]);

  const search = r1.root.findByProps({ className: "dshfs-csSearch" });
  await act(async () => { search.props.onChange({ target: { value: "exa" } }); });
  const filtered = r1.root.findAll((n) => n.props?.role === "option");
  assert.deepEqual(filtered.map((n) => n.props["data-engine-id"]), ["exa"]);

  await act(async () => { filtered[0].props.onClick(); });
  await flush();
  assert.equal(host.mutations.length, 1);
  assert.deepEqual(host.mutations[0], { ns: "web-search-free", ops: [{ op: "set", path: ["provider"], value: "exa" }] });
  assert.equal(host.config.provider, "exa");
  assert.equal(textOf(r1.root.findByProps({ className: "dshfs-csLabel" })), "Exa");
  assert.equal(textOf(r2.root.findByProps({ className: "dshfs-csLabel" })), "Exa", "second switcher stays in sync");

  // Slash command switch updates composer switcher too.
  const slash = host.commands.find((c) => c.name === "free-search-engine");
  await act(async () => { await slash.ui.onSelect({ id: "bing" }); });
  await flush();
  assert.equal(textOf(r1.root.findByProps({ className: "dshfs-csLabel" })), "Bing");

  await act(async () => { r1.unmount(); r2.unmount(); });
  host.dispose();
});

await check("rolls back and shows alert on mutate failure, and supports opening settings", async () => {
  const host = createHost({ active: "zh", provider: "auto", allowedEngines: ["bing", "exa"], failMutate: true });
  const entry = host.registrations.find((r) => r.meta.name === "conversation.input.right");
  let r;
  await act(async () => {
    r = TestRenderer.create(React.createElement(entry.component, {}));
  });
  await flush();
  await act(async () => { findTrigger(r.root).props.onClick(); });
  await flush();
  const bingOpt = r.root.find((n) => n.props?.role === "option" && n.props?.["data-engine-id"] === "bing");
  await act(async () => { bingOpt.props.onClick(); });
  await flush();
  assert.equal(textOf(r.root.findByProps({ className: "dshfs-csLabel" })), "Auto");
  assert.match(textOf(r.root.findByProps({ role: "alert" })), /切换失败/);

  await act(async () => { r.root.findByProps({ className: "dshfs-csSettingsBtn" }).props.onClick(); });
  assert.equal(host.getLayoutPanel(), "dsh-free-search");

  await act(async () => { r.unmount(); });
  host.dispose();
});

await check("supports keyboard navigation (ArrowDown + Enter + Escape) and locale updates", async () => {
  const host = createHost({ active: "en", provider: "auto", allowedEngines: ["bing", "ddg"] });
  const entry = host.registrations.find((r) => r.meta.name === "conversation.input.right");
  let r;
  await act(async () => {
    r = TestRenderer.create(React.createElement(entry.component, {}));
  });
  await flush();
  assert.match(findTrigger(r.root).props["aria-label"], /^Search engine:/);
  await act(async () => {
    host.setLocale("ru");
  });
  await flush();
  assert.match(findTrigger(r.root).props["aria-label"], /^Поисковик:/);
  await act(async () => {
    host.setLocale("en");
  });
  await flush();

  const trigger = findTrigger(r.root);
  await act(async () => {
    trigger.props.onKeyDown({ key: "ArrowDown", preventDefault: () => {} });
  });
  await flush();
  const menu = r.root.findByProps({ className: "dshfs-csMenu" });
  await act(async () => {
    menu.props.onKeyDown({ key: "ArrowDown", preventDefault: () => {} });
  });
  await act(async () => {
    r.root.findByProps({ className: "dshfs-csMenu" }).props.onKeyDown({ key: "Enter", preventDefault: () => {} });
  });
  await flush();
  assert.equal(host.config.provider, "multi");
  assert.equal(r.root.findAllByProps({ className: "dshfs-csMenu" }).length, 0);

  await act(async () => { trigger.props.onClick(); });
  await flush();
  await act(async () => {
    r.root.findByProps({ className: "dshfs-csMenu" }).props.onKeyDown({
      key: "Escape",
      preventDefault: () => {},
      stopPropagation: () => {},
    });
  });
  assert.equal(r.root.findAllByProps({ className: "dshfs-csMenu" }).length, 0);

  await act(async () => { r.unmount(); });
  host.dispose();
});

await check("older hosts without conversation.input.right skip registration cleanly", async () => {
  const host = createHost({ throwOnComposerSlot: true });
  assert.equal(host.registrations.filter((r) => r.meta.name === "conversation.input.right").length, 0);
  host.dispose();
});

await check("composerSwitcher setting defaults on, unmounts when saved false, and persists in Config", async () => {
  const hostOff = createHost({ composerSwitcher: false });
  await flush();
  const entry = hostOff.registrations.find((r) => r.meta.name === "conversation.input.right");
  assert.ok(entry, "slot registered before initialSettings resolves");
  assert.equal(entry.disposed, true, "unmounts when persisted composerSwitcher is false");
  hostOff.dispose();

  const indexSrc = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(indexSrc, /composerSwitcher: z\.boolean\(\)\.default\(true\)\.volatile\(\)/);
  assert.match(source, /setComposerSwitcher\(v\.composerSwitcher !== false\)/);
  assert.match(source, /path: \["composerSwitcher"\], value: composerSwitcher !== false/);
  assert.match(source, /composerSwitcherLabel/);
});

await check("web access mute options (turn / session) sync across same session and resume on engine click", async () => {
  const host = createHost({ active: "zh", provider: "auto", allowedEngines: ["bing", "ddg", "exa"] });
  const entry = host.registrations.find((r) => r.meta.name === "conversation.input.right");
  let r1, r2, rOther;
  await act(async () => {
    r1 = TestRenderer.create(React.createElement(entry.component, { sessionId: "s-main" }));
    r2 = TestRenderer.create(React.createElement(entry.component, { sessionId: "s-main" }));
    rOther = TestRenderer.create(React.createElement(entry.component, { sessionId: "s-other" }));
  });
  await flush();

  await act(async () => { findTrigger(r1.root).props.onClick(); });
  await flush();
  assert.equal(r1.root.findAllByProps({ className: "dshfs-csAccess" }).length, 0, "mute item is unified into the main option list");
  const allOpts = r1.root.findAll((n) => n.props?.role === "option");
  assert.equal(allOpts[0].props["data-access-menu"], "mute");
  assert.equal(textOf(allOpts[0]), "禁搜");
  assert.equal(allOpts[1].props["data-engine-id"], "auto");
  assert.equal(r1.root.findAllByProps({ className: "dshfs-csSubmenu" }).length, 0, "submenu hidden until hovered/clicked");
  await act(async () => { allOpts[0].props.onMouseEnter(); });
  await flush();
  const subOpts = r1.root.findAll((n) => n.props?.role === "menuitemradio");
  assert.deepEqual(subOpts.map((n) => [n.props["data-access-mode"], textOf(n)]), [["turn", "单轮"], ["session", "持久"]]);
  await act(async () => { r1.root.findByProps({ "data-access-mode": "session" }).props.onClick(); });
  await flush();
  assert.equal(host.webAccessState.get("s-main")?.mode, "session");
  assert.equal(textOf(r1.root.findByProps({ className: "dshfs-csLabel" })), "持久禁搜");
  assert.equal(textOf(r2.root.findByProps({ className: "dshfs-csLabel" })), "持久禁搜");
  assert.equal(textOf(rOther.root.findByProps({ className: "dshfs-csLabel" })), "Auto", "other session unaffected");

  // Switch from session mute to turn mute: prevMode must remember "session".
  await act(async () => { r1.root.find((n) => n.props?.["data-access-state"] === "session").props.onClick(); });
  await flush();
  await act(async () => { r1.root.findByProps({ "data-access-menu": "mute" }).props.onMouseEnter(); });
  await flush();
  await act(async () => { r1.root.findByProps({ "data-access-mode": "turn" }).props.onClick(); });
  await flush();
  assert.deepEqual(host.webAccessState.get("s-main"), { sessionId: "s-main", mode: "turn", prevMode: "session", omitTools: false, engine: "", engineScope: "off", prevEngine: "" });
  assert.equal(textOf(r1.root.findByProps({ className: "dshfs-csLabel" })), "单轮禁搜");

  // Keyboard navigation into and out of submenu (ArrowRight + ArrowLeft + Escape).
  await act(async () => { r1.root.find((n) => n.props?.["data-access-state"] === "turn").props.onClick(); });
  await flush();
  await act(async () => { r1.root.findByProps({ className: "dshfs-csMenu" }).props.onKeyDown({ key: "ArrowRight", preventDefault: () => {} }); });
  await flush();
  assert.equal(r1.root.findAllByProps({ className: "dshfs-csSubmenu" }).length, 1);
  await act(async () => { r1.root.findByProps({ className: "dshfs-csMenu" }).props.onKeyDown({ key: "Escape", preventDefault: () => {}, stopPropagation: () => {} }); });
  await flush();
  assert.equal(r1.root.findAllByProps({ className: "dshfs-csSubmenu" }).length, 0, "first Escape closes submenu only");
  assert.equal(r1.root.findAllByProps({ className: "dshfs-csMenu" }).length, 1, "main menu stays open after closing submenu");

  // Hovering an engine row opens the same 单轮 / 持久 submenu and sets a session-scoped override without mutating global provider.
  const prevMutations = host.mutations.length;
  await act(async () => { r1.root.find((n) => n.props?.role === "option" && n.props?.["data-engine-id"] === "exa").props.onMouseEnter(); });
  await flush();
  const engSub = r1.root.findAll((n) => n.props?.role === "menuitemradio");
  assert.deepEqual(engSub.map((n) => [n.props["data-switch-engine"], n.props["data-access-mode"], textOf(n)]), [["exa", "turn", "单轮"], ["exa", "session", "持久"]]);
  await act(async () => { r1.root.findByProps({ "data-switch-engine": "exa", "data-access-mode": "turn" }).props.onClick(); });
  await flush();
  assert.equal(host.webAccessState.get("s-main")?.engine, "exa");
  assert.equal(host.webAccessState.get("s-main")?.engineScope, "turn");
  assert.equal(host.mutations.length, prevMutations, "session engine switch does not mutate global provider");
  assert.equal(textOf(r1.root.findByProps({ className: "dshfs-csLabel" })), "Exa");
  assert.equal(textOf(r2.root.findByProps({ className: "dshfs-csLabel" })), "Exa");
  assert.equal(textOf(rOther.root.findByProps({ className: "dshfs-csLabel" })), "Auto", "other session unaffected");
  assert.match(findTrigger(r1.root).props.title, /单轮/);

  // Direct click on a left-hand row applies single-turn ("turn") without opening the submenu.
  await act(async () => { findTrigger(r1.root).props.onClick(); });
  await flush();
  await act(async () => { r1.root.find((n) => n.props?.role === "option" && n.props?.["data-engine-id"] === "bing").props.onClick(); });
  await flush();
  assert.equal(host.webAccessState.get("s-main")?.engine, "bing");
  assert.equal(host.webAccessState.get("s-main")?.engineScope, "turn");
  await act(async () => { findTrigger(r1.root).props.onClick(); });
  await flush();
  await act(async () => { r1.root.findByProps({ "data-access-menu": "mute" }).props.onClick(); });
  await flush();
  assert.equal(host.webAccessState.get("s-main")?.mode, "turn");
  assert.equal(textOf(r1.root.findByProps({ className: "dshfs-csLabel" })), "单轮禁搜");

  await act(async () => { r1.unmount(); r2.unmount(); rOther.unmount(); });
  host.dispose();
});

await check("first-turn session mute confirms cache-break warning and sends omitTools; cancel aborts; started session skips popup", async () => {
  const hostCancel = createHost({ active: "zh", hasStartedBySession: { "s-fresh": false } });
  const entryCancel = hostCancel.registrations.find((r) => r.meta.name === "conversation.input.right");
  let rc;
  await act(async () => { rc = TestRenderer.create(React.createElement(entryCancel.component, { sessionId: "s-fresh" })); });
  await flush();
  await act(async () => { findTrigger(rc.root).props.onClick(); });
  await flush();
  await act(async () => { rc.root.findByProps({ "data-access-menu": "mute" }).props.onMouseEnter(); });
  await flush();
  await act(async () => { rc.root.findByProps({ "data-access-mode": "session" }).props.onClick(); });
  await flush();
  const cancelModal = rc.root.findByProps({ role: "dialog" });
  assert.match(textOf(cancelModal.findByProps({ className: "dshfs-confirmBody" })), /前缀缓存/);
  await act(async () => { cancelModal.findByProps({ className: "dshfs-confirmBtn dshfs-confirmCancel" }).props.onClick(); });
  await flush();
  assert.equal(rc.root.findAllByProps({ className: "dshfs-confirmCard" }).length, 0);
  assert.equal(hostCancel.webAccessCalls.length, 0, "cancel sends no write");
  assert.equal(hostCancel.webAccessState.has("s-fresh"), false);
  await act(async () => { rc.unmount(); });
  hostCancel.dispose();

  const hostOk = createHost({ active: "zh", hasStartedBySession: { "s-fresh": false, "s-started": true } });
  const entryOk = hostOk.registrations.find((r) => r.meta.name === "conversation.input.right");
  let rFresh, rStarted;
  await act(async () => {
    rFresh = TestRenderer.create(React.createElement(entryOk.component, { sessionId: "s-fresh" }));
    rStarted = TestRenderer.create(React.createElement(entryOk.component, { sessionId: "s-started" }));
  });
  await flush();
  await act(async () => { findTrigger(rFresh.root).props.onClick(); });
  await flush();
  await act(async () => { rFresh.root.findByProps({ "data-access-menu": "mute" }).props.onMouseEnter(); });
  await flush();
  await act(async () => { rFresh.root.findByProps({ "data-access-mode": "session" }).props.onClick(); });
  await flush();
  const okModal = rFresh.root.findByProps({ role: "dialog" });
  assert.equal(textOf(okModal.findByProps({ className: "dshfs-confirmTitle" })), "启用「禁搜 → 持久」");
  await act(async () => { okModal.findByProps({ className: "dshfs-confirmBtn dshfs-confirmPrimary" }).props.onClick(); });
  await flush();
  assert.deepEqual(hostOk.webAccessCalls[0], { sessionId: "s-fresh", mode: "session", omitTools: true });
  assert.match(rFresh.root.find((n) => n.props?.["data-access-state"] === "session").props.title, /已省略工具定义/);

  // Returning from turn -> session after already confirming omit does not re-prompt.
  await act(async () => { rFresh.root.find((n) => n.props?.["data-access-state"] === "session").props.onClick(); });
  await flush();
  await act(async () => { rFresh.root.findByProps({ "data-access-menu": "mute" }).props.onMouseEnter(); });
  await flush();
  await act(async () => { rFresh.root.findByProps({ "data-access-mode": "turn" }).props.onClick(); });
  await flush();
  await act(async () => { rFresh.root.find((n) => n.props?.["data-access-state"] === "turn").props.onClick(); });
  await flush();
  await act(async () => { rFresh.root.findByProps({ "data-access-menu": "mute" }).props.onMouseEnter(); });
  await flush();
  await act(async () => { rFresh.root.findByProps({ "data-access-mode": "session" }).props.onClick(); });
  await flush();
  assert.equal(rFresh.root.findAllByProps({ className: "dshfs-confirmCard" }).length, 0, "does not re-prompt when returning from turn override");
  assert.deepEqual(hostOk.webAccessCalls[2], { sessionId: "s-fresh", mode: "session", omitTools: true });

  // Already-started session never pops up and passes omitTools: false.
  await act(async () => { findTrigger(rStarted.root).props.onClick(); });
  await flush();
  await act(async () => { rStarted.root.findByProps({ "data-access-menu": "mute" }).props.onMouseEnter(); });
  await flush();
  await act(async () => { rStarted.root.findByProps({ "data-access-mode": "session" }).props.onClick(); });
  await flush();
  assert.equal(rStarted.root.findAllByProps({ className: "dshfs-confirmCard" }).length, 0, "started session skips popup");
  assert.deepEqual(hostOk.webAccessCalls[3], { sessionId: "s-started", mode: "session", omitTools: false });

  await act(async () => { rFresh.unmount(); rStarted.unmount(); });
  hostOk.dispose();
});

console.log(`OK: ${checks} composer switcher checks passed`);
