// Browser-side offline harness for tools/e2e/run.mjs.
// Loads the real shipped lib/client.js with a minimal fake DSH host and mounts
// either the standalone settings page or an embedded plugin-detail card.
(() => {
  const realFetch = window.fetch.bind(window);
  const PACKAGE_VERSION = "__E2E_PACKAGE_VERSION__";
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const defaultConfig = () => ({
    provider: "bing",
    sidebarEntry: true,
    slashCommands: true,
    keylessFirst: false,
    engineAccessPolicy: {},
    activityPanel: true,
    activityPersist: true,
    disabledEngines: [],
    allowedEngines: [],
    fallbackOrder: [],
    chainEnabled: [],
    poolPolicy: "off",
    zhPool: [],
    enPool: [],
    fallbackOn: [],
    quotaKeyFailover: true,
    blockedDomains: [],
    uiLang: "",
    promptStatePages: [],
    promptDisplayPages: [],
    promptDisplayIndex: 0,
    lang: "zh",
    bingMarket: "zh-CN",
    promptLanguage: "zh",
    promptToolsLang: "zh",
    cache: true,
    cacheTtl: 5,
    safeSearch: "off",
    multiMaxResults: 20,
    searchBudgetMs: 30000,
    toolbox: true,
    enginePromptMode: "compact",
    maxFetchesPerTurn: 4,
    maxCharsPerTurn: 24000,
    snippetBudgetChars: 6000,
    disabledTools: [],
    sessionEnginePolicy: { scheduled: { disabledEngines: [] }, rules: [] },
  });
  const defaultExtensions = () => ({
    installed: [],
    installable: [
      {
        packageName: "dsh-free-search-engine-brave",
        id: "brave",
        kind: "engine",
        label: { zh: "Brave Search", en: "Brave Search" },
        description: { zh: "Brave 官方 Search API，支持时间过滤。", en: "Official Brave Search API with time filtering." },
        requiresKey: ["BRAVE_API_KEY"],
        link: "https://api-dashboard.search.brave.com",
      },
    ],
  });

  const state = {
    config: defaultConfig(),
    extensions: defaultExtensions(),
    requests: [],
    mutations: [],
    sessionPolicySets: [],
    sessionManualById: {},
    activitySnapshot: null,
    activityPayloads: {},
    slots: [],
    localeListeners: new Set(),
    localeEventListeners: new Set(),
    snapshot: { active: "zh", locales: [], revision: 0 },
    exports: null,
    applied: false,
    ctx: null,
    root: null,
    mode: "standalone",
    creds: {},
  };
  window.__E2E_STATE__ = state;

  const jsonResponse = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => clone(body),
  });

  const endpointOf = (url) => {
    try {
      return new URL(url, window.location.href).pathname.split("/").filter(Boolean).pop() || "";
    } catch {
      return String(url).split("/").pop() || "";
    }
  };

  window.fetch = async (url, options = {}) => {
    const endpoint = endpointOf(url);
    const body = typeof options.body === "string" && options.body.trim() ? JSON.parse(options.body) : null;
    state.requests.push({ endpoint, method: options.method || "GET", body });
    if (endpoint === "describe") {
      return jsonResponse({ ok: true, value: { writable: true, namespaces: [{ ns: "web-search-free", value: clone(state.config) }] } });
    }
    if (endpoint === "mutate") {
      state.mutations.push(body);
      for (const op of body?.ops ?? []) {
        if (op.op === "set") state.config[op.path[0]] = op.value;
      }
      return jsonResponse({ ok: true, value: { value: clone(state.config) } });
    }
    if (endpoint === "credentials-status") {
      return jsonResponse({ ok: true, value: { configured: clone(state.creds) } });
    }
    if (endpoint === "credentials-set" || endpoint === "credentials-unset") {
      return jsonResponse({ ok: true });
    }
    if (endpoint === "extensions") {
      return jsonResponse({
        ok: true,
        value: {
          installed: clone(state.extensions.installed),
          failures: [],
          installable: clone(state.extensions.installable),
          canInstall: true,
          installProfile: "web",
          keysConfigured: {},
          credentialsAvailable: true,
          researchInstalled: [],
          researchFailures: [],
        },
      });
    }
    if (endpoint === "extensions-update") {
      return jsonResponse({ ok: true, value: { packageName: body?.packageName, message: "updated" } });
    }
    if (endpoint === "extensions-install") {
      const pkg = body?.packageName;
      const index = state.extensions.installable.findIndex((entry) => entry.packageName === pkg);
      if (index >= 0) {
        const [entry] = state.extensions.installable.splice(index, 1);
        state.extensions.installed.push({
          packageName: pkg,
          id: entry.id,
          label: entry.label,
          requiresKey: entry.requiresKey ?? [],
          link: entry.link ?? null,
          explicitOnly: false,
        });
      }
      return jsonResponse({ ok: true });
    }
    if (endpoint === "extensions-remove") {
      const pkg = body?.packageName;
      const index = state.extensions.installed.findIndex((entry) => `dsh-free-search-engine-${entry.id}` === pkg);
      if (index >= 0) {
        const [entry] = state.extensions.installed.splice(index, 1);
        state.extensions.installable.push({
          packageName: pkg,
          id: entry.id,
          kind: "engine",
          label: entry.label,
          description: { zh: entry.label?.zh ?? entry.id, en: entry.label?.en ?? entry.id },
          requiresKey: entry.requiresKey ?? [],
          link: entry.link ?? null,
        });
      }
      return jsonResponse({ ok: true });
    }
    if (endpoint === "extensions-progress") {
      return jsonResponse({ ok: true, value: { stage: "resolving", imported: 0, message: "" } });
    }
    if (endpoint === "activity" || endpoint === "activity-payload" || endpoint === "activity-clear") {
      if (endpoint === "activity") {
        return jsonResponse({
          ok: true,
          value: state.activitySnapshot ?? { entries: [], runs: [], latest: null, stats: { total: 0 }, current: [], history: [] },
        });
      }
      if (endpoint === "activity-payload") {
        return jsonResponse({ ok: true, value: state.activityPayloads[String(body?.callId ?? "")] ?? null });
      }
      return jsonResponse({ ok: true, value: { cleared: true } });
    }
    if (endpoint === "session-policy" || endpoint === "session-policy-set") {
      const sid = String(body?.sessionId ?? "");
      if (endpoint === "session-policy-set") {
        state.sessionPolicySets.push(clone(body));
        state.sessionManualById[sid] = Array.isArray(body?.disabledEngines) ? body.disabledEngines.slice() : [];
      }
      const manual = state.sessionManualById[sid] ?? [];
      const policyList = sid === "e2e-sched-1"
        ? (state.config.sessionEnginePolicy?.scheduled?.disabledEngines ?? [])
        : [];
      const all = [...new Set([...policyList, ...manual])];
      return jsonResponse({
        ok: true,
        value: {
          sessionId: sid,
          sourceKind: sid === "e2e-sched-1" ? "schedule" : "user",
          cwd: "E:/workspace/kb",
          agentPreset: "research",
          origin: "",
          policyDisabled: policyList,
          manualDisabled: manual,
          disabledEngines: all,
          scheduledApplied: sid === "e2e-sched-1" && policyList.length > 0,
          matchedRules: [],
          candidateEngines: ["yuanbao", "bing", "tavily"],
        },
      });
    }
    if (endpoint === "quota") {
      if (state.quotaDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.quotaDelayMs));
      const quotaValue = state.quota ?? {
        checkedAt: "2026-12-31T00:00:00Z",
        engines: [
          { id: "serpapi", label: "SerpApi", status: "ok", field: "serpapiApiKey", cost: "keyFree", link: "https://serpapi.com", remaining: 42, limit: 250, used: 208, unit: "searches", resetAt: "2027-01-04", plan: "Developer", detail: "extra credits: 2", updatedAt: "2026-12-31T00:00:00Z" },
          { id: "searchapi", label: "SearchApi", status: "unconfigured", field: "searchapiApiKey", cost: "keyFree", link: "https://www.searchapi.io" },
          { id: "serpbase", label: "SerpBase", status: "unconfigured", field: "serpbaseApiKey", cost: "keyFree", link: "https://serpbase.dev" },
          { id: "tavily", label: "Tavily", status: "unconfigured", field: "tavilyApiKey", cost: "optional", link: "https://app.tavily.com/home" },
          { id: "firecrawl", label: "Firecrawl", status: "unconfigured", field: "firecrawlApiKey", cost: "optional", link: "https://www.firecrawl.dev" },
          { id: "you", label: "You.com", status: "unconfigured", field: "youcomApiKey", cost: "optional", link: "https://you.com/platform/api-keys" },
          { id: "linkup", label: "Linkup", status: "unconfigured", field: "LINKUP_API_KEY", cost: "keyFree", link: "https://app.linkup.so" },
          { id: "parallel", label: "Parallel (OAuth)", status: "unconfigured", field: "PARALLEL_CLIENT_ID", secondaryField: "PARALLEL_CLIENT_SECRET", cost: "optional", link: "https://platform.parallel.ai/settings" },
        ],
      };
      const provider = typeof body?.provider === "string" ? body.provider : "";
      const engines = provider ? quotaValue.engines.filter((entry) => entry.id === provider) : quotaValue.engines;
      return jsonResponse({ ok: true, value: { ...quotaValue, engines } });
    }
    if (endpoint === "check-update") return jsonResponse(state.checkUpdate ?? { ok: false, message: "offline" });
    if (endpoint === "doctor") return jsonResponse({ ok: true, value: { text: `dsh-free-search ${PACKAGE_VERSION}\nnode 22.0.0` } });
    if (endpoint === "diagnostics") {
      return jsonResponse({
        ok: true,
        value: {
          text: `dsh-free-search ${PACKAGE_VERSION}\ndsh 0.3.0-rc.1\nnode 22.0.0 · ~/.dsh\nmigrations: 3 moved engines (openai, gemini, claude)\n`,
        },
      });
    }
    return jsonResponse({ ok: false, code: "not-found", message: `unexpected endpoint: ${endpoint}` }, 404);
  };

  function makeCtx() {
    const cleanups = [];
    const scope = {
      get(key) {
        if (key === "locale") return face;
        if (key === "commandUi") return command;
        return undefined;
      },
      on(name, fn) {
        if (name === "locale/change") {
          state.localeEventListeners.add(fn);
          return () => state.localeEventListeners.delete(fn);
        }
        return () => {};
      },
      effect(fn) {
        const dispose = fn();
        if (typeof dispose === "function") cleanups.push(dispose);
        return () => {
          try { dispose?.(); } catch {}
        };
      },
    };
    const face = {
      getLocale: () => state.snapshot,
      getSnapshot: () => state.snapshot,
      subscribe(fn) {
        state.localeListeners.add(fn);
        return () => state.localeListeners.delete(fn);
      },
      setLocale() {
        throw new Error("the plugin must never set the host locale");
      },
    };
    const command = {
      register(contribution) {
        state.commands = state.commands || [];
        state.commands.push(contribution);
        return () => {};
      },
    };
    const effect = (fn) => {
      const dispose = fn();
      if (typeof dispose === "function") cleanups.push(dispose);
      return () => {
        try { dispose?.(); } catch {}
      };
    };
    return {
      get() { return undefined; },
      effect,
      inject(keys, fn) {
        if (keys.includes("sidebarRightTabs")) {
          fn({ ...scope, effect, sidebarRightTabs: { register() { return () => {}; } } });
        } else {
          fn(scope);
        }
      },
      slots: {
        inject(_name, fn) {
          const dispose = fn();
          if (typeof dispose === "function") cleanups.push(dispose);
          return dispose;
        },
        register(meta, component) {
          const entry = { meta, component, disposed: false };
          state.slots.push(entry);
          return () => { entry.disposed = true; };
        },
      },
    };
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`failed to load ${src}`));
      document.head.appendChild(script);
    });
  }

  async function ensureClient() {
    if (state.exports) return state.exports;
    window.__ModuleLoader__ = {
      load({ factory }) {
        const vendor = window.__E2E_VENDOR__;
        const requireShim = (name) => {
          if (name === "react") return vendor.react;
          if (name === "react-dom") return vendor.react_dom;
          if (name === "react/jsx-runtime") return vendor.react_jsx_runtime;
          throw new Error(`unexpected require: ${name}`);
        };
        state.exports = factory(requireShim);
      },
    };
    await loadScript("/client.js");
    if (!state.exports) throw new Error("client module did not register through __ModuleLoader__");
    return state.exports;
  }

  function slot(name) {
    return state.slots.findLast((entry) => !entry.disposed && entry.meta?.name === name) ?? null;
  }

  async function mount(options = {}) {
    state.mode = options.mode ?? "standalone";
    state.config = { ...defaultConfig(), ...(options.config ?? {}) };
    state.extensions = options.extensions ? clone(options.extensions) : defaultExtensions();
    state.snapshot = { active: options.locale ?? "zh", locales: [], revision: 1 };
    const mod = await ensureClient();
    if (!state.applied) {
      state.ctx = makeCtx();
      mod.apply(state.ctx);
      state.applied = true;
    }
    const app = document.getElementById("app");
    app.innerHTML = "";
    const mountPoint = document.createElement("div");
    mountPoint.id = "mount";
    const React = window.__E2E_VENDOR__.react;
    const ReactDOMClient = window.__E2E_VENDOR__.react_dom_client;
    let component;
    if (state.mode === "embedded") {
      const pageBody = document.createElement("div");
      pageBody.id = "scroller";
      pageBody.className = "pageBody";
      Object.assign(pageBody.style, {
        height: "100vh",
        overflowY: "auto",
        boxSizing: "border-box",
        padding: "0 24px 48px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      });
      mountPoint.style.width = "100%";
      mountPoint.style.maxWidth = "960px";
      mountPoint.style.flex = "none";
      pageBody.appendChild(mountPoint);
      app.appendChild(pageBody);
      const entry = slot("plugins.row.config");
      if (!entry) throw new Error("plugins.row.config slot was not registered");
      component = React.createElement(entry.component, {});
    } else {
      mountPoint.style.height = "100vh";
      app.appendChild(mountPoint);
      const entry = slot("main");
      if (!entry) throw new Error("main slot was not registered");
      component = React.createElement(entry.component);
    }
    state.root = ReactDOMClient.createRoot(mountPoint);
    state.root.render(component);
    return true;
  }

  function setLocale(next) {
    state.snapshot = { active: next, locales: [], revision: state.snapshot.revision + 1 };
    for (const fn of state.localeListeners) fn();
    for (const fn of state.localeEventListeners) fn(state.snapshot);
    return true;
  }

  async function reloadClient() {
    const response = await realFetch("/client.js?reload=" + Date.now());
    const text = await response.text();
    // The loader stub is already installed; evaluating the bundle refreshes its style tag.
    (0, eval)(text);
    return true;
  }

  async function mountRightbar(options = {}) {
    const sessionId = options.sessionId ?? "e2e-sched-1";
    state.snapshot = { active: options.locale ?? "zh", locales: [], revision: state.snapshot.revision + 1 };
    const mod = await ensureClient();
    if (!state.applied) {
      state.ctx = makeCtx();
      mod.apply(state.ctx);
      state.applied = true;
    }
    const app = document.getElementById("app");
    app.innerHTML = '<div id="rightbar-root"><div id="rightbar-title"></div><div id="rightbar-body"></div></div>';
    const React = window.__E2E_VENDOR__.react;
    const ReactDOMClient = window.__E2E_VENDOR__.react_dom_client;
    const titleEntry = slot("sidebar.right.pane.tab.title");
    const bodyEntry = slot("sidebar.right.pane.tab");
    if (!titleEntry || !bodyEntry) throw new Error("right sidebar slots were not registered");
    const titleRoot = ReactDOMClient.createRoot(document.getElementById("rightbar-title"));
    const bodyRoot = ReactDOMClient.createRoot(document.getElementById("rightbar-body"));
    titleRoot.render(React.createElement(titleEntry.component, {}));
    bodyRoot.render(React.createElement(bodyEntry.component, { sessionId }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    return true;
  }

  window.__E2E__ = {
    state,
    mount,
    mountRightbar,
    setLocale,
    reloadClient,
    slot,
    endpoints: () => state.requests.map((entry) => entry.endpoint),
  };
})();
