// #248: 会话/来源级引擎硬排除。
// 覆盖：来源识别（跳过内部通知、轮次边界）、规则匹配、schema volatile、
// apply 钩子 ALS 贯穿 provider.search / multi_search / free_search_test、
// 显式点名被排除引擎也跳过、无冷却/不请求、缓存隔离、本会话内存手动覆盖与桥接路由守卫。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";
process.env.DSH_FREE_SEARCH_DEFAULT = "bing";
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-free-search-sp-"));
process.env.DSH_HOME = tempHome;
process.env.TENCENTCLOUD_WSA_APIKEY = "wsa-test-key";
process.env.TAVILY_API_KEY = "tvly-test-key";

const root = new URL("../", import.meta.url);
const z = (await import("@deepseek-ai/schemastery")).default;
const {
  Config,
  apply,
  engineCooldowns,
} = await import(new URL("lib/index.js", root));
const sp = await import(new URL("lib/session_policy.js", root));

let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log(`  ok  ${name}`); };
const checkAsync = async (name, fn) => { await fn(); checks++; console.log(`  ok  ${name}`); };

// ---------------------------------------------------------------------------
// A. 纯函数：来源识别
// ---------------------------------------------------------------------------
const makeSessionEvents = (items) => {
  // items: [seq, type, sourceKind?]
  const map = new Map(items.map(([seq, type, kind]) => [
    seq,
    { type, seq, data: kind ? { source: { kind } } : {} },
  ]));
  const maxSeq = items.reduce((m, it) => Math.max(m, it[0]), 0) + 1;
  const session = {
    seq: maxSeq,
    snapshotEvents(from = 0, to = maxSeq) {
      return [...map.values()].filter((e) => e.seq >= from && e.seq < to);
    },
    eventAt(seq) { return map.get(seq); },
    surface: { nodes: [...map.values()].filter((e) => e.type.includes("message")).map((e) => e.seq) },
  };
  return session;
};

check("detectTurnSourceKind skips runtime-context and agent-instructions notices in the same turn", () => {
  const session = makeSessionEvents([
    [0, "turn/start"],
    [1, "user/message", "schedule"],
    [2, "user/message", "runtime-context"],
    [3, "user/message", "agent-instructions"],
    [4, "step/start"],
  ]);
  assert.equal(sp.detectTurnSourceKind(session, { openTurnStartSeq: 0 }), "schedule");
  assert.equal(sp.detectTurnSourceKind(session, { openTurnStartSeq: null }), "schedule");
});

check("detectTurnSourceKind respects openTurnStartSeq and picks a later human prompt over schedule", () => {
  const session = makeSessionEvents([
    [0, "turn/start"],
    [1, "user/message", "schedule"],
    [2, "turn/end"],
    [10, "turn/start"],
    [11, "user/message", "user"],
    [12, "user/message", "model-selection"],
  ]);
  assert.equal(sp.detectTurnSourceKind(session, { openTurnStartSeq: 10 }), "user");
  assert.equal(sp.detectTurnSourceKind(session, { openTurnStartSeq: 0 }), "schedule", "closed turn 1 still reads its own schedule message");
  const session2 = makeSessionEvents([
    [0, "turn/start"],
    [1, "user/message", "schedule"],
    [2, "user/message", "user"],
  ]);
  assert.equal(sp.detectTurnSourceKind(session2, { openTurnStartSeq: 0 }), "user", "steered human message in same turn wins");
});

check("detectTurnSourceKind falls back to eventAt/surface when snapshotEvents is absent", () => {
  const s = makeSessionEvents([
    [0, "turn/start"],
    [1, "user/message", "schedule"],
    [2, "user/message", "runtime-context"],
  ]);
  delete s.snapshotEvents;
  assert.equal(sp.detectTurnSourceKind(s, { openTurnStartSeq: 0 }), "schedule");
});

// ---------------------------------------------------------------------------
// B. 纯函数：规则归一化与求值
// ---------------------------------------------------------------------------
const isKnownTest = (id) => ["yuanbao", "tavily", "bing"].includes(id);

check("normalizeSessionEnginePolicy accepts object and bare-array scheduled forms and filters unknown engines", () => {
  assert.deepEqual(
    sp.normalizeSessionEnginePolicy({ scheduled: { disabledEngines: ["yuanbao", "nope", "yuanbao"] } }, isKnownTest),
    { scheduledDisabled: ["yuanbao"], rules: [] },
  );
  assert.deepEqual(
    sp.normalizeSessionEnginePolicy({ scheduled: ["yuanbao"] }, isKnownTest).scheduledDisabled,
    ["yuanbao"],
  );
});

check("rules require all non-empty fields (AND); empty rules never match; disabled rules skip", () => {
  const policy = {
    rules: [
      { sessionId: "", cwd: "", agentPreset: "", disabledEngines: ["yuanbao"] },
      { sessionId: "s1", cwd: "E:\\KB\\", agentPreset: "", disabledEngines: ["yuanbao"] },
      { enabled: false, sessionId: "s1", disabledEngines: ["tavily"] },
    ],
  };
  const hit = sp.evaluateSessionPolicy(
    { policy, context: { sessionId: "s1", sourceKind: "user", cwd: "e:/kb" } },
    { isKnown: isKnownTest, caseFold: true },
  );
  assert.deepEqual(hit.disabledEngines, ["yuanbao"]);
  assert.equal(hit.matchedRules.length, 1);

  const emptyMatch = sp.evaluateSessionPolicy(
    { policy: { rules: [{}] }, context: { sessionId: "s1", sourceKind: "schedule" } },
    { isKnown: isKnownTest },
  );
  assert.deepEqual(emptyMatch.disabledEngines, [], "a fully blank rule must never exclude anything");

  const wrongCwd = sp.evaluateSessionPolicy(
    { policy: { rules: [{ sessionId: "s1", cwd: "E:/other", disabledEngines: ["yuanbao"] }] }, context: { sessionId: "s1", cwd: "E:/kb", sourceKind: "user" } },
    { isKnown: isKnownTest, caseFold: true },
  );
  assert.deepEqual(wrongCwd.disabledEngines, [], "all filled fields must match together");
});

check("scheduled default only applies to schedule source; manual union is additive and deterministic", () => {
  const base = { scheduled: { disabledEngines: ["yuanbao"] } };
  const scheduled = sp.evaluateSessionPolicy(
    { policy: base, context: { sessionId: "s1", sourceKind: "schedule" }, manualDisabled: ["tavily"] },
    { isKnown: isKnownTest },
  );
  assert.equal(scheduled.scheduledApplied, true);
  assert.deepEqual(scheduled.policyDisabled, ["yuanbao"]);
  assert.deepEqual(scheduled.manualDisabled, ["tavily"]);
  assert.deepEqual(scheduled.disabledEngines, ["tavily", "yuanbao"]);

  const interactive = sp.evaluateSessionPolicy(
    { policy: base, context: { sessionId: "s1", sourceKind: "user" } },
    { isKnown: isKnownTest },
  );
  assert.equal(interactive.scheduledApplied, false);
  assert.deepEqual(interactive.disabledEngines, []);
});

check("manual override refuses empty sessionId and never un-excludes policy exclusions", () => {
  sp.resetSessionPolicyForTests();
  assert.deepEqual(sp.setSessionManualDisabled("", ["yuanbao"], isKnownTest), []);
  assert.deepEqual(sp.getSessionManualDisabled(""), []);
  sp.setSessionManualDisabled("s1", ["tavily", "yuanbao"], isKnownTest);
  const ev = sp.evaluateSessionPolicy(
    { policy: { scheduled: { disabledEngines: ["yuanbao"] } }, context: { sessionId: "s1", sourceKind: "schedule" }, manualDisabled: sp.getSessionManualDisabled("s1") },
    { isKnown: isKnownTest },
  );
  assert.deepEqual(ev.policyDisabled, ["yuanbao"]);
  assert.deepEqual(ev.manualDisabled, ["tavily"], "yuanbao is already policy-excluded, not a separate manual override");
  sp.clearSessionManualDisabled("s1");
  assert.deepEqual(sp.getSessionManualDisabled("s1"), []);
});

// ---------------------------------------------------------------------------
// C. Schema：volatile 且无嵌套 volatile
// ---------------------------------------------------------------------------
check("sessionEnginePolicy schema is top-level volatile with plain inner fields and defaults", () => {
  const field = Config.dict.sessionEnginePolicy;
  assert.equal(field.meta.volatile, true);
  assert.equal(field.dict.rules.meta.volatile, undefined);
  assert.equal(field.dict.scheduled.meta.volatile, undefined);
  const [resolved] = z.resolve({}, z.object({ sessionEnginePolicy: field }));
  assert.deepEqual(resolved.sessionEnginePolicy.get(), { scheduled: { disabledEngines: [] }, rules: [] });
});

// ---------------------------------------------------------------------------
// D. 集成：真实 apply + tools/execute 钩子 + fetch 拦截
// ---------------------------------------------------------------------------
let querySeq = 0;
const uniq = (tag) => `q-${tag}-${Date.now()}-${++querySeq}`;

function makeHost(baseCfg) {
  const cfg = { ...baseCfg };
  const tools = new Map();
  const listeners = new Map();
  const registeredRoutes = new Map();
  const sessionListeners = [];
  const providers = [];
  const liveAgents = new Map();
  let providerSearch = null;

  const addListener = (event, fn) => {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(fn);
  };

  const web = {
    registerSearchProvider(p) {
      providers.push(p);
      if (p?.id === "ddg") providerSearch = p.search;
      return () => {};
    },
    registerFetchProvider() { return () => {}; },
  };

  const sctx = {
    settings: {
      describe: () => [
        { ns: "web-search-free", value: { ...cfg }, user: { ...cfg } },
        { ns: "web", value: { searchProvider: "ddg", fetchProvider: "http" } },
      ],
      mutate: async () => {},
      configure() {},
    },
    tools: {
      register(def) { tools.set(def.name, def); return () => { if (tools.get(def.name) === def) tools.delete(def.name); }; },
    },
    systemPrompt: { section() { return () => {}; } },
    web,
    webServer: {
      register(route) { registeredRoutes.set(route.path, route); return () => { registeredRoutes.delete(route.path); }; },
    },
    agents: {
      turnBoundaryOf(session) { return { openTurnStartSeq: session.__openStart ?? null, lastTurn: session.__turn ?? 1 }; },
      get(sessionId) { return liveAgents.get(sessionId) ?? null; },
    },
    get(key) {
      if (key === "webServer") return sctx.webServer;
      if (key === "web") return web;
      if (key === "agents") return sctx.agents;
      if (key === "sessionTitle") return { get: (session) => (session.__title ? { title: session.__title } : undefined) };
      if (key === "connection") return { admit: () => ({ peer: "loopback" }) };
      return undefined;
    },
    on(event, fn) {
      if (event === "tools/execute" || event === "tools/result") { addListener(event, fn); return () => {}; }
      return () => {};
    },
    effect(fn) {
      const d = fn();
      return () => { if (typeof d === "function") d(); };
    },
    inject(deps, cb) { cb(sctx); },
  };

  const ctx = {
    logger: { info() {}, warn() {}, debug() {} },
    web,
    get(key) { return sctx.get(key); },
    effect(fn) {
      const d = fn();
      return () => { if (typeof d === "function") d(); };
    },
    on(event, fn) {
      if (event === "session/event") { sessionListeners.push(fn); return () => {}; }
      return () => {};
    },
    inject(deps, cb) { cb(sctx); },
    slots: { register() { return () => {}; }, inject() {} },
  };

  apply(ctx, cfg);
  assert.equal(typeof providerSearch, "function", "provider.search was registered");

  const execInTool = (agent, callId, body) => {
    const hook = (listeners.get("tools/execute") ?? [])[0];
    assert.equal(typeof hook, "function", "tools/execute hook was registered");
    return hook({ agent, callId }, () => body());
  };

  const callBridge = async (pathSuffix, method, bodyObj) => {
    const route = registeredRoutes.get(`/api/dsh-free-search-settings/${pathSuffix}`);
    assert.ok(route, `route ${pathSuffix} is registered`);
    const req = {
      method,
      headers: { host: "127.0.0.1" },
      socket: { remoteAddress: "127.0.0.1" },
      async *[Symbol.asyncIterator]() {
        if (bodyObj !== undefined) yield Buffer.from(JSON.stringify(bodyObj));
      },
    };
    const res = {
      status: 0,
      text: "",
      writeHead(status) { this.status = status; },
      end(payload) { this.text = String(payload ?? ""); },
    };
    await route.handler(req, res);
    return { status: res.status, body: res.text ? JSON.parse(res.text) : null };
  };

  return { cfg, tools, providerSearch, execInTool, callBridge, sessionListeners, listeners, liveAgents };
}

const baseCfg = () => ({
  provider: "auto",
  poolPolicy: "multi",
  zhPool: ["yuanbao", "tavily"],
  enPool: ["yuanbao", "tavily"],
  allowedEngines: ["yuanbao", "tavily"],
  disabledEngines: [],
  fallbackOrder: ["yuanbao", "tavily"],
  chainEnabled: ["yuanbao", "tavily"],
  poolPolicyOverride: undefined,
  fallbackOn: ["quota", "auth", "bot-wall", "transient", "invalid-response", "unknown"],
  cache: false,
  cacheTtl: 5,
  searchBudgetMs: 15000,
  searchProfile: "off",
  yuanbaoApiKey: "wsa-test-key",
  tavilyApiKey: "tvly-test-key",
  lang: "zh",
  sessionEnginePolicy: { scheduled: { disabledEngines: ["yuanbao"] }, rules: [] },
});

// session fixture: turn 1 with promptKind + trailing internal notices.
function makeAgentSession({ id, promptKind = "schedule", cwd = "", agentPreset = "", origin }) {
  let events = [];
  const header = { id, cwd, agentPreset, ...(origin ? { origin } : {}) };
  const state = { seq: 0, openStart: 0, turn: 1 };
  const push = (type, data) => { events.push({ type, seq: state.seq++, data: data ?? {} }); };
  const makeTurn = (kind) => {
    push("turn/start", { turn: state.turn });
    state.openStart = state.seq - 1;
    push("user/message", { source: { kind } });
    push("user/message", { source: { kind: "runtime-context" } });
    push("user/message", { source: { kind: "agent-instructions" } });
  };
  makeTurn(promptKind);
  const session = {
    id,
    header,
    get seq() { return state.seq; },
    __openStart: state.openStart,
    __turn: state.turn,
    snapshotEvents(from = 0, to = state.seq) { return events.filter((e) => e.seq >= from && e.seq < to); },
    eventAt(seq) { return events[seq]; },
    surface: { nodes: events.filter((e) => e.type === "user/message").map((e) => e.seq) },
    append(type, data) { push(type, data); },
    addHumanTurn(textKind = "user") {
      state.turn += 1;
      this.__turn = state.turn;
      makeTurn(textKind);
      this.__openStart = state.openStart;
      return this;
    },
  };
  return session;
}

await (async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  const engineOfUrl = (u) => {
    if (u.includes("api.wsa.cloud.tencent.com")) return "yuanbao";
    if (u.includes("api.tavily.com")) return "tavily";
    return "other";
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url ?? input);
    const engine = engineOfUrl(url);
    calls.push({ url, engine });
    let reqBody = {};
    try { reqBody = init?.body ? JSON.parse(String(init.body)) : {}; } catch {}
    const qText = String(reqBody.Query ?? reqBody.query ?? "search");
    const slug = Buffer.from(qText).toString("hex").slice(0, 16);
    let payload;
    if (engine === "yuanbao") {
      payload = {
        Response: {
          Pages: [1, 2, 3].map((n) => JSON.stringify({
            title: `元宝 ${qText} 权威结果 ${n}`,
            url: `https://yb.example.com/${slug}/${n}`,
            passage: `${qText} 的详细说明摘要，包含相关事实与上下文`,
            date: "2026-12-20",
          })),
        },
      };
    } else if (engine === "tavily") {
      payload = {
        results: [1, 2, 3].map((n) => ({
          title: `Tavily ${qText} result ${n}`,
          url: `https://tv.example.com/${slug}/${n}`,
          content: `${qText} detailed snippet content for verification`,
        })),
      };
    } else {
      payload = {};
    }
    const status = engine === "other" ? 500 : 200;
    return {
      ok: status === 200,
      status,
      headers: { get: () => "application/json" },
      json: async () => payload,
      text: async () => JSON.stringify(payload),
      arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(payload)).buffer,
    };
  };

  try {
    const h = makeHost(baseCfg());
    const bridgeSessionGet = async (sessionId) => (await h.callBridge("session-policy", "POST", { sessionId })).body.value;
    const bridgeSessionSet = async (sessionId, disabledEngines) => (await h.callBridge("session-policy-set", "POST", { sessionId, disabledEngines })).body;

    await checkAsync("interactive auto search uses yuanbao in pool; scheduled session skips yuanbao before request", async () => {
      calls.length = 0;
      const interactive = { session: makeAgentSession({ id: "sess-inter-1", promptKind: "user", cwd: "E:/work" }) };
      const sched = { session: makeAgentSession({ id: "sess-sched-1", promptKind: "schedule", cwd: "E:/work" }) };

      await h.execInTool(interactive, "c-i1", () => h.providerSearch({ query: uniq("inter") }, undefined));
      const interYuanbao = calls.filter((c) => c.engine === "yuanbao").length;
      assert.ok(interYuanbao > 0, "interactive auto search must still be able to use yuanbao");

      calls.length = 0;
      const r = await h.execInTool(sched, "c-s1", () => h.providerSearch({ query: uniq("sched") }, undefined));
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0, "scheduled session must never call yuanbao");
      assert.ok(calls.some((c) => c.engine === "tavily"), "scheduled session falls through to remaining pool engine");
      assert.ok((r.sources ?? []).length > 0, "scheduled search returns results instead of failing");

      assert.equal(engineCooldowns.isCooling("yuanbao"), false, "excluded engine is never cooled down");
      const info = await bridgeSessionGet("sess-sched-1");
      assert.equal(info.sourceKind, "schedule", "bridge reports schedule source even after internal notices");
      assert.deepEqual(info.policyDisabled, ["yuanbao"]);
      assert.equal(info.scheduledApplied, true);
    });

    await checkAsync("explicit engine=yuanbao is also skipped in scheduled session and used in interactive one", async () => {
      const interactive = { session: makeAgentSession({ id: "sess-inter-2", promptKind: "user" }) };
      const sched = { session: makeAgentSession({ id: "sess-sched-2", promptKind: "schedule" }) };

      calls.length = 0;
      await h.execInTool(interactive, "c-i2", () => h.providerSearch({ query: uniq("exp-i"), engine: "yuanbao" }, undefined));
      assert.ok(calls.some((c) => c.engine === "yuanbao"), "interactive explicit yuanbao runs yuanbao");

      calls.length = 0;
      const r = await h.execInTool(sched, "c-s2", () => h.providerSearch({ query: uniq("exp-s"), engine: "yuanbao" }, undefined));
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0, "scheduled explicit yuanbao must be skipped");
      assert.ok(calls.some((c) => c.engine === "tavily"), "scheduled explicit yuanbao falls back to tavily");
      assert.match(String(r.content ?? ""), /yuanbao/);
    });

    await checkAsync("a later human turn in a persistent session restores yuanbao access", async () => {
      const s = makeAgentSession({ id: "sess-persist", promptKind: "schedule" });
      const schedAgent = { session: s };
      calls.length = 0;
      await h.execInTool(schedAgent, "c-t1", () => h.providerSearch({ query: uniq("t1") }, undefined));
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0);

      s.addHumanTurn("user");
      calls.length = 0;
      await h.execInTool({ session: s }, "c-t2", () => h.providerSearch({ query: uniq("t2") }, undefined));
      assert.ok(calls.some((c) => c.engine === "yuanbao"), "human turn after schedule is not treated as scheduled");
      const info = await bridgeSessionGet("sess-persist");
      assert.equal(info.sourceKind, "user");
    });

    await checkAsync("cwd rule excludes yuanbao only for matching workspace", async () => {
      h.cfg.sessionEnginePolicy = {
        scheduled: { disabledEngines: [] },
        rules: [{ enabled: true, sessionId: "", cwd: "E:\\KB\\投研", agentPreset: "", disabledEngines: ["yuanbao"] }],
      };
      try {
        const match = { session: makeAgentSession({ id: "sess-cwd-1", promptKind: "user", cwd: "E:/KB/投研" }) };
        const other = { session: makeAgentSession({ id: "sess-cwd-2", promptKind: "user", cwd: "E:/other" }) };

        calls.length = 0;
        await h.execInTool(match, "c-c1", () => h.providerSearch({ query: uniq("cwd1"), engine: "yuanbao" }, undefined));
        assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0, "matching cwd rule excludes yuanbao on interactive session");

        calls.length = 0;
        await h.execInTool(other, "c-c2", () => h.providerSearch({ query: uniq("cwd2"), engine: "yuanbao" }, undefined));
        assert.ok(calls.some((c) => c.engine === "yuanbao"), "non-matching cwd is unaffected");
      } finally {
        h.cfg.sessionEnginePolicy = { scheduled: { disabledEngines: ["yuanbao"] }, rules: [] };
      }
    });

    await checkAsync("multi_search filters explicit engines and refuses when all are excluded, without calling them", async () => {
      const sched = { session: makeAgentSession({ id: "sess-multi-1", promptKind: "schedule" }) };
      const multi = h.tools.get("multi_search");
      assert.ok(multi, "multi_search tool is registered");

      calls.length = 0;
      await assert.rejects(
        h.execInTool(sched, "m1", () => multi.execute({ query: uniq("multi1"), engines: ["yuanbao"] }, { callId: "m1", signal: new AbortController().signal })),
        /No enabled engines selected/,
      );
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0, "excluded explicit multi engine is never requested");

      calls.length = 0;
      const r = await h.execInTool(sched, "m2", () => multi.execute({ query: uniq("multi2"), engines: ["yuanbao", "tavily"] }, { callId: "m2", signal: new AbortController().signal }));
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0, "mixed multi engines drops yuanbao and keeps tavily");
      assert.ok((r.sources ?? []).length > 0);
    });

    await checkAsync("free_search_test reports session-excluded engine as disabled without running it", async () => {
      const sched = { session: makeAgentSession({ id: "sess-ft-1", promptKind: "schedule" }) };
      const ft = h.tools.get("free_search_test");
      assert.ok(ft, "free_search_test tool is registered");
      calls.length = 0;
      const out = await h.execInTool(sched, "ft1", () => ft.execute({ query: uniq("ft"), engines: ["yuanbao"] }, { callId: "ft1" }));
      assert.equal(out.results[0]?.status, "disabled");
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0);
    });

    await checkAsync("session manual override via bridge excludes engine for that session only and clears cleanly", async () => {
      const a = { session: makeAgentSession({ id: "sess-man-a", promptKind: "user" }) };
      const b = { session: makeAgentSession({ id: "sess-man-b", promptKind: "user" }) };

      const setRes = await bridgeSessionSet("sess-man-a", ["yuanbao"]);
      assert.equal(setRes.ok, true);
      assert.deepEqual(setRes.value.manualDisabled, ["yuanbao"]);

      calls.length = 0;
      await h.execInTool(a, "ma1", () => h.providerSearch({ query: uniq("ma1"), engine: "yuanbao" }, undefined));
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0, "session A manual exclusion blocks explicit yuanbao");

      calls.length = 0;
      await h.execInTool(b, "mb1", () => h.providerSearch({ query: uniq("mb1"), engine: "yuanbao" }, undefined));
      assert.ok(calls.some((c) => c.engine === "yuanbao"), "session B is unaffected by session A override");

      const clearRes = await bridgeSessionSet("sess-man-a", []);
      assert.equal(clearRes.ok, true);
      assert.deepEqual(clearRes.value.manualDisabled, []);

      const bad = await bridgeSessionSet("", ["yuanbao"]);
      assert.equal(bad.ok, false, "empty sessionId override is rejected");
    });

    await checkAsync("cached interactive result from yuanbao is not served to a scheduled session", async () => {
      h.cfg.cache = true;
      try {
        const q = uniq("cache-key");
        const interactive = { session: makeAgentSession({ id: "sess-cache-i", promptKind: "user" }) };
        const sched = { session: makeAgentSession({ id: "sess-cache-s", promptKind: "schedule" }) };

        calls.length = 0;
        const r1 = await h.execInTool(interactive, "ci", () => h.providerSearch({ query: q, engine: "yuanbao" }, undefined));
        assert.equal(r1.provider, "yuanbao", "interactive cached result came from yuanbao");

        calls.length = 0;
        const r2 = await h.execInTool(sched, "cs", () => h.providerSearch({ query: q, engine: "yuanbao" }, undefined));
        assert.notEqual(r2.provider, "yuanbao", "scheduled session must not reuse a yuanbao cache entry");
        assert.notEqual(r2._cache, "hit", "scheduled session cache key is isolated from interactive cache key");
        assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0);
      } finally {
        h.cfg.cache = false;
      }
    });

    await checkAsync("session/event listener updates bridge source before any tool call runs", async () => {
      const s = makeAgentSession({ id: "sess-event-only", promptKind: "user" });
      for (const fn of h.sessionListeners) {
        fn(s, { type: "user/message", seq: 99, data: { source: { kind: "schedule" } } });
      }
      const info = await bridgeSessionGet("sess-event-only");
      assert.equal(info.sourceKind, "schedule");
      assert.equal(info.scheduledApplied, true);
    });

    await checkAsync("session-policy bridge routes enforce POST and host guards", async () => {
      const getRes = await h.callBridge("session-policy", "GET", {});
      assert.equal(getRes.status, 405);
      const setMalformed = await h.callBridge("session-policy-set", "POST", { sessionId: "" });
      assert.equal(setMalformed.status, 200);
      assert.equal(setMalformed.body.ok, false);
    });

    await checkAsync("session-policy query enriches from a live session on cold cache and matches sessionId rules", async () => {
      const sidLive = "sess-live-cold-" + Date.now();
      const rawSession = makeSessionEvents([
        [0, "turn/start"],
        [1, "user/message", "schedule"],
        [2, "user/message", "runtime-context"],
      ]);
      rawSession.id = sidLive;
      rawSession.header = { cwd: "E:/live-workspace/kb-proj", agentPreset: "research-pro", id: sidLive };
      rawSession.__title = "定时晨报汇总";
      h.liveAgents.set(sidLive, { session: rawSession });
      const prevPolicy = h.cfg.sessionEnginePolicy;
      h.cfg.sessionEnginePolicy = { scheduled: { disabledEngines: [] }, rules: [{ enabled: true, sessionId: sidLive, cwd: "", agentPreset: "", disabledEngines: ["yuanbao"] }] };
      try {
        const info = (await h.callBridge("session-policy", "POST", { sessionId: sidLive })).body.value;
        assert.equal(info.sourceKind, "schedule", "reads live turn source without prior tool execution");
        assert.equal(info.cwd, "E:/live-workspace/kb-proj");
        assert.equal(info.agentPreset, "research-pro");
        assert.equal(info.title, "定时晨报汇总", "reads session title from sessionTitle service");
        assert.deepEqual(info.policyDisabled, ["yuanbao"], "sessionId rule matches on cold cache query");

        // 重叠归属：定时排除 tavily + 规则0同时排除 yuanbao/tavily + 手动 exa → provenance 分开给全
        h.cfg.sessionEnginePolicy = {
          scheduled: { disabledEngines: ["tavily"] },
          rules: [{ enabled: true, sessionId: sidLive, cwd: "", agentPreset: "", disabledEngines: ["yuanbao", "tavily"] }],
        };
        await h.callBridge("session-policy-set", "POST", { sessionId: sidLive, disabledEngines: ["exa"] });
        const ov = (await h.callBridge("session-policy", "POST", { sessionId: sidLive })).body.value;
        assert.deepEqual(ov.provenance.scheduled, ["tavily"]);
        assert.deepEqual(ov.provenance.rules, [{ index: 0, engines: ["yuanbao", "tavily"] }]);
        assert.deepEqual(ov.provenance.manual, ["exa"]);
      } finally {
        await h.callBridge("session-policy-set", "POST", { sessionId: sidLive, disabledEngines: [] });
        h.cfg.sessionEnginePolicy = prevPolicy;
        h.liveAgents.delete(sidLive);
      }
    });

    await checkAsync("live volatile edit to sessionEnginePolicy applies on the next tool call", async () => {
      const sched = { session: makeAgentSession({ id: "sess-live-v", promptKind: "schedule" }) };
      calls.length = 0;
      await h.execInTool(sched, "lv1", () => h.providerSearch({ query: uniq("lv1"), engine: "yuanbao" }, undefined));
      assert.equal(calls.filter((c) => c.engine === "yuanbao").length, 0);

      h.cfg.sessionEnginePolicy = { scheduled: { disabledEngines: [] }, rules: [] };
      calls.length = 0;
      await h.execInTool(sched, "lv2", () => h.providerSearch({ query: uniq("lv2"), engine: "yuanbao" }, undefined));
      assert.ok(calls.some((c) => c.engine === "yuanbao"), "clearing policy via volatile config immediately stops excluding");
      h.cfg.sessionEnginePolicy = { scheduled: { disabledEngines: ["yuanbao"] }, rules: [] };
    });
  } finally {
    globalThis.fetch = realFetch;
    try { fs.rmSync(tempHome, { recursive: true, force: true }); } catch {}
  }
})();

// ---------------------------------------------------------------------------
// E. 源码接线守护（产物 lib/index.js、lib/client.js）
// ---------------------------------------------------------------------------
import fsSync from "node:fs";
const serverBundle = fsSync.readFileSync(new URL("lib/index.js", root), "utf8");
const clientBundle = fsSync.readFileSync(new URL("lib/client.js", root), "utf8");

check("tools/execute wraps activityWithToolScope inside runWithSessionPolicy", () => {
  const at = serverBundle.indexOf('sctx.on("tools/execute"');
  assert.ok(at >= 0);
  const hookSrc = serverBundle.slice(at, at + 2200);
  assert.match(hookSrc, /runWithSessionPolicy\([\s\S]*?,\s*\(\)\s*=>\s*\n?\s*(?:activityWithToolScope|withToolScope)\(\{ sessionId, turn, callId: exec\?\.callId \}/);
});

check("client wires sessionEnginePolicy in state, load and buildSaveOps and session-policy bridge calls", () => {
  assert.ok(clientBundle.includes('path: ["sessionEnginePolicy"]'), "buildSaveOps writes sessionEnginePolicy");
  assert.ok(clientBundle.includes("normalizeSessionPolicyState(v.sessionEnginePolicy)"), "load reads sessionEnginePolicy");
  assert.ok(clientBundle.includes("session-policy-set"), "right sidebar saves manual override via bridge");
  assert.ok(clientBundle.includes('href: "#/panel/dsh-free-search/behavior"'), "right sidebar links to behavior settings section");
});

check("right sidebar uses Select all / Unselect all buttons and has no manual tag or clear-manual button", () => {
  assert.ok(clientBundle.includes("selectAllEngines") && clientBundle.includes("unselectAllEngines"), "both select-all and unselect-all keys present");
  assert.ok(clientBundle.includes('unselectAllEngines: "全不选"'), "zh label is 全不选");
  assert.equal(clientBundle.includes("clearSessionOverride"), false, "old clearSessionOverride key removed");
  assert.equal(clientBundle.includes("tagManual"), false, "manual tag label removed");
  assert.ok(clientBundle.includes("dsfs-sp-chip") && clientBundle.includes('role: "checkbox"'), "engine chips use styled role=checkbox buttons");
  assert.equal(clientBundle.includes("dsfs-act-kvRow"), false, "legacy kv-row debug layout removed");
  assert.ok(clientBundle.includes("dsfs-sp-name") && clientBundle.includes("untitledSession"), "panel renders session title");
  assert.ok(clientBundle.includes("provenance") && clientBundle.includes("manualSourceLabel"), "panel wires per-engine provenance tooltips");
});

check("SessionPolicyView updates optimistically, queues writes without locking chips, and ignores stale polls", () => {
  const start = clientBundle.indexOf("function SessionPolicyView(");
  const end = clientBundle.indexOf("function DeepResearchView(", start);
  assert.ok(start > 0 && end > start, "SessionPolicyView block found");
  const block = clientBundle.slice(start, end);
  assert.equal(block.includes("setBusy"), false, "no global busy lock dims all chips");
  assert.match(block, /const canEdit = sessionId !== "";/, "chips stay interactive during saves");
  assert.match(block, /applyOptimisticManual/, "updates UI optimistically before POST completes");
  assert.match(block, /pendingManualRef/, "coalesces and serializes queued writes");
  assert.match(block, /manualRef\.current/, "rapid clicks accumulate against latest local manual list");
  assert.match(block, /pollMutationSeq !== mutationSeqRef\.current/, "stale polls cannot overwrite newer clicks");
  assert.match(block, /writingEpochRef\.current === epoch/, "polls pause applying while writes are in flight");
});

console.log(`\nOK: ${checks} session engine policy checks passed`);
