// #144 regression: the activity panel must actually register on a live host.
//
// It is gated twice - `sidebarRightTabs` must exist (0.2.2-rc.1+) and the
// `activityPanel` config must be true. If either check silently never runs,
// the panel just never appears and nothing reports why.
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8").replace(/\r\n/g, "\n");
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8").replace(/\r\n/g, "\n");
const activity = await import(new URL("lib/activity.js", root));

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

await check("the config key is declared and defaults on", () => {
  assert.match(index, /activityPanel: z\.boolean\(\)\.default\(true\)\.volatile\(\)/);
});

await check("the settings card round-trips the key", () => {
  assert.match(client, /const \[activityPanel, setActivityPanel\] = react\.useState\(true\)/);
  assert.match(client, /setActivityPanel\(v\.activityPanel !== false\)/);
  assert.match(client, /path: \["activityPanel"\], value: activityPanel !== false/);
  assert.match(client, /activityPanelController\?\.\(v\.activityPanel !== false\)/);
  assert.match(client, /activityPanelController\?\.\(activityPanel !== false\)/);
});

// 注入点按正则定位：参数列表会变（例如加上 sidebarRight），
// 用字面量截取会在改动后静默截到空串，于是断言"通过"。
const injectAt = (src) => {
  const m = src.match(/ctx\.inject\(\["sidebarRightTabs"(?:,\s*"[^"]+")*\]/);
  return m === null ? -1 : m.index;
};

await check("the registration is gated on the service, not on a stale flag", () => {
  // `activitySeatReady` must be set inside the inject callback, so mountActivity()
  // can never run before the seat exists.
  const start = injectAt(client);
  assert.ok(start > 0, "the sidebarRightTabs injection point is missing");
  const seat = client.slice(start, client.indexOf("free-search: activity panel"));
  assert.ok(seat.includes("activitySeatReady = true"), "the seat flag is never set");
  assert.ok(seat.includes("activitySeatReady = false"), "the seat flag is never cleared");
});

await check("the panel registers even when it is already enabled at load", () => {
  // 面板先挂上（不等网络），再按设置关。设置同步路径走 controller。
  // 两者都要在，否则上一次会话里开着的开关这次不生效。
  const seatAt = client.indexOf("activitySeatReady = true;");
  assert.ok(seatAt > 0, "the seat flag is set");
  assert.match(client.slice(seatAt, seatAt + 1200), /mountActivity\(\);/, "the panel mounts at load");
  assert.match(client, /(?:activityPanelController = |setActivityPanelController\()\(enabled\) => \{/);
});

await check("the tab id is shared by the type, the body and the title", () => {
  const bodyKey = client.match(/name: "sidebar\.right\.pane\.tab", key: ACTIVITY_TAB_ID/);
  const titleKey = client.match(/name: "sidebar\.right\.pane\.tab\.title", key: ACTIVITY_TAB_ID/);
  assert.ok(bodyKey, "body key missing");
  assert.ok(titleKey, "title key missing");
  assert.match(client, /id: ACTIVITY_TAB_ID,\n\s+kind: ACTIVITY_TAB_KIND,/);
});

await check("the guide entry makes it discoverable under More tools", () => {
  const block = client.slice(client.indexOf("guide: [{"), client.indexOf("free-search: activity tab type"));
  assert.ok(block.includes('commandId: "free-search.activity"'), "guide entry needs a command id");
  assert.ok(block.includes("title: () =>"), "guide title must be a function");
  assert.ok(block.includes("description: () =>"), "guide description must be a function");
});

await check("the client declares the right-sidebar service it depends on", () => {
  // Without this the host never injects the service and ctx.inject is a no-op.
  const pkg = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));
  assert.ok(
    pkg.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-sidebar-right"),
    "package.json must declare the sidebar-right client dependency"
  );
});

await check("the panel never blocks the rest of the plugin when the service is absent", () => {
  const start = injectAt(client);
  assert.ok(start > 0, "the sidebarRightTabs injection point is missing");
  const block = client.slice(start, client.indexOf('ctx.inject(["commandUi"]'));
  assert.match(block, /catch \{/);
});

// 历史要落盘：重启后还能看到「刚才那次搜了什么」。
//
// 只写不读、或者读坏文件就抛，都会把面板变成「永远是空的」——比不持久化更糟。
await check("history survives a restart through a JSON file", async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const fsm = await import("node:fs");

  const tmp = fsm.mkdtempSync(path.join(os.tmpdir(), "act-"));
  const prevHome = process.env.DSH_HOME;
  const prevNoPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  process.env.DSH_HOME = tmp;
  // 全量断言会给子进程统一设 NO_PERSIST。这条用例专门验证落盘，写的是下面这个
  // 临时目录（不是用户真实的 ~/.dsh），所以这里必须把它解开，否则测不到。
  delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  const file = path.join(tmp, "free-search-activity.json");

  const fresh = async () => await import(`file://${new URL("lib/activity.js", root).pathname}?t=${Math.random()}`);

  try {
    // 首次启动：没有文件，不能抛。
    const a = await fresh();
    assert.deepEqual(a.snapshot("").history, [], "no file means empty history");

    // 写一条。
    const run = a.begin({ query: "落盘测试", engine: "bing" });
    a.engineStart(run, "bing");
    a.engineEnd(run, "bing", { count: 2 });
    a.finish(run, { result: { sources: [{ title: "t", url: "https://a.example" }] } });
    // 写盘现在是异步 + 250ms 合并窗口（#200），要显式 flush 才能断言。
    await a.flush();

    assert.ok(fsm.existsSync(file), "the file is written");
    // 存储是 NDJSON：一行一条，追加写入不重写整份。
    const disk = a.peekStore();
    assert.equal(disk.legacy, false, "written in the append-friendly format");
    assert.equal(disk.entries.length, 1, "one record on disk");
    assert.equal(disk.entries[0].query, "落盘测试");
    const firstLine = fsm.readFileSync(file, "utf8").split("\n")[0];
    assert.equal(JSON.parse(firstLine).op, "put", "the line names its operation");

    // 模拟重启。
    const b = await fresh();
    const snap = b.snapshot("");
    assert.equal(snap.history.length, 1, "the record comes back");
    assert.equal(snap.history[0].query, "落盘测试", "with its query");
    assert.equal(snap.history[0].engines.length, 1, "and its engine rows");

    // 坏文件不能拖垮面板。
    fsm.writeFileSync(file, "{ not json");
    assert.deepEqual((await fresh()).snapshot("").history, [], "a corrupt file reads as empty");

    // 版本不符同理。
    fsm.writeFileSync(file, JSON.stringify({ version: 99, entries: [{ id: "x", query: "y" }] }));
    assert.deepEqual((await fresh()).snapshot("").history, [], "a future version reads as empty");

    // 脏条目被丢掉，好的留下。
    fsm.writeFileSync(file, JSON.stringify({
      version: 1,
      entries: [{ id: "ok1", query: "a" }, { query: "no id" }, null, { id: "ok2", query: "b" }],
    }));
    assert.equal((await fresh()).snapshot("").history.length, 2, "malformed entries are dropped");

    // clear 也要落到盘上。
    const c = await fresh();
    const run2 = c.begin({ query: "q2", engine: "bing" });
    c.finish(run2, { result: { sources: [] } });
    await c.flush();
    c.clear("");
    await c.flush();
    assert.equal(c.peekStore().entries.length, 0, "clear empties the file");
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    if (prevNoPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
    else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = prevNoPersist;
    fsm.rmSync(tmp, { recursive: true, force: true });
  }
});

// #144：multi_search 工具直连 runMultiSearch，不经过 provider.search。
// 面板曾经因此永远是空的（hook 有、begin 0）——这条断言钉住那个入口。
await check("the multi_search tool opens its own activity run", () => {
  const src = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  const at = src.indexOf("runMultiSearch = async");
  const entry = src.slice(at, at + 1100);

  // 1) 入口处必须 begin，且包在 runWith 里，否则 engineStart/End 拿不到 run。
  assert.match(entry, /(?:activityBegin|begin)\(/, "the multi entry point begins a run");
  assert.match(entry, /(?:activityRunWith|runWith)\(/, "the run is installed as the async context");

  // 2) 从 provider.search 进来时已经有 run，不能开第二条。
  assert.match(entry, /const existing = (?:activityCurrentRun|currentRun)\(\)/, "it checks for an existing run");

  // 3) 判空必须用宽松比较。AsyncLocalStorage.getStore() 在没有 store 时返回
  //    undefined，不是 null：写成 `existing !== null` 会让「没有 run」也走复用
  //    分支，begin 永远不执行。这条以前只匹配字符串，把错代码钉成了「正确」，
  //    所以现在同时验证运行时语义。
  assert.equal(
    activity.currentRun(),
    undefined,
    "with no active run, currentRun() must be undefined, not null",
  );
  assert.match(entry, /if \(existing != null\)/, "the guard must use a nullish check");
  assert.equal(
    /existing !== null/.test(entry),
    false,
    "a strict null check would skip begin() for the tool path",
  );
});

// #144 后续：只有 provider.search 和 runMultiSearch 建记录，于是
// platform_search / video_search / domain_search 这三条直连引擎的路径在面板里
// 完全看不见。用户装了扩展、模型也真的调用了，右侧栏还是空的。
await check("the direct-engine tools open their own activity run", () => {
  const src = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  const vertical = fs.readFileSync(new URL("lib/vertical.js", root), "utf8");

  for (const [file, body] of [["lib/index.js", src], ["lib/vertical.js", vertical]]) {
    const count = (body.match(/return (?:activityScoped|scoped)\(\{/g) ?? []).length;
    assert.ok(count >= 1, `${file} must wrap at least one direct-engine tool`);
  }
  // 三个工具各一处
  assert.match(src, /(?:activityScoped|scoped)\(\{ query: args\?\.query, engine: args\?\.platform, mode: "platform" \}/, "platform_search");
  assert.match(src, /(?:activityScoped|scoped)\(\{ query: args\?\.query, engine: \(res\) => res\?\.provider, mode: "video" \}/, "video_search");
  assert.match(vertical, /(?:activityScoped|scoped)\(\{ query: args\.query, engine: args\.engine, mode: "domain" \}/, "domain_search");
});

await check("a tool scope is not mistaken for an active run", async () => {
  // withToolScope 往 runStorage 里塞 {sessionId, turn}。currentRun() 以前原样返回
  // 它，于是任何 `if (currentRun() != null) 跳过 begin` 的守卫都会误判成「已经有
  // 搜索在跑」——multi_search 曾因此一条记录都不产生。
  const activity = await import(new URL("lib/activity.js", root));
  activity.resetForTests();
  let seen;
  await activity.withToolScope({ sessionId: "s1", turn: 4 }, async () => {
    seen = activity.currentRun();
  });
  assert.equal(seen, undefined, "currentRun() must ignore the plain tool scope");

  // 但会话与轮次仍要从这里继承
  activity.resetForTests();
  let record;
  await activity.withToolScope({ sessionId: "s1", turn: 4 }, () =>
    activity.scoped({ query: "q" }, () => ({ sources: [] })),
  );
  record = activity.snapshot("s1").history[0];
  assert.equal(record?.turn, 4, "the run inherits the turn from the tool scope");
  assert.equal(record?.sessionId, "s1", "and the session");
});

await check("a nested scoped() reuses the outer run", async () => {
  // platform_search 的 vimeo 回退会调 provider.search：一次工具调用不能变成两条记录。
  const activity = await import(new URL("lib/activity.js", root));
  activity.resetForTests();
  await activity.scoped({ query: "outer" }, async () => {
    await activity.scoped({ query: "inner" }, () => ({ sources: [] }));
    return { sources: [] };
  });
  const history = activity.snapshot("").history;
  assert.equal(history.length, 1, "nested calls must not add a second record");
  assert.equal(history[0].query, "outer");
});

await check("scoped() names the engine it ran, so the panel is not empty there", async () => {
  const activity = await import(new URL("lib/activity.js", root));

  // 平台名、领域引擎名是调用前就知道的
  activity.resetForTests();
  await activity.scoped({ query: "q", engine: "github", mode: "platform" }, () => ({
    sources: [{ url: "https://a.test/1" }, { url: "https://a.test/2" }],
  }));
  let record = activity.snapshot("").history[0];
  assert.equal(record?.engines?.length, 1, "one engine entry");
  assert.equal(record.engines[0].id, "github");
  assert.equal(record.engines[0].count, 2);
  assert.equal(record.engines[0].status, "ok");

  // video_search 的真实引擎要跑完才知道
  activity.resetForTests();
  await activity.scoped({ query: "q", engine: (res) => res?.provider, mode: "video" }, () => ({
    provider: "bing+ddg",
    sources: [{ url: "https://b.test/1" }],
  }));
  record = activity.snapshot("").history[0];
  assert.equal(record?.engines?.[0]?.id, "bing+ddg", "engine resolved from the result");
  assert.equal(record.engines[0].status, "ok");
  // 起点必须拉回整次搜索的开头，否则面板显示 0ms
  assert.ok(record.engines[0].ms >= 0 && record.engines[0].ms <= record.ms, "engine ms stays inside the run");

  // 没有引擎名的调用仍然留记录，只是引擎栏空着
  activity.resetForTests();
  await activity.scoped({ query: "q" }, () => ({ sources: [] }));
  record = activity.snapshot("").history[0];
  assert.equal(record?.query, "q");
  assert.equal(record.engines.length, 0);
});

await check("provider.search reuses the run it was called inside", () => {
  // platform_search 的 vimeo 回退会从工具体里走回 provider.search。那里再 begin 一次，
  // 面板里就会出现两条：一条空的外层、一条完整的内层。
  const from = index.indexOf("    async search(request, signal) {");
  const to = index.indexOf("    async searchOnce(request, signal) {");
  assert.ok(from > 0 && to > from, "could not locate provider.search");
  const body = index.slice(from, to);

  assert.match(body, /const outerRun = (?:activityCurrentRun|currentRun)\(\);/, "must look for an outer run");
  assert.match(body, /const activity = outerRun \?\? (?:activityBegin|begin)\(/, "and reuse it instead of opening another");
  // 成功和失败两个出口都要跳过 finish，否则会把外层的记录提前收掉。
  assert.equal(
    (body.match(/if \(outerRun === undefined\) (?:activityFinish|finish)\(/g) ?? []).length,
    2,
    "both exits must skip finish when the run belongs to an outer tool",
  );
});

await check("a plain tool scope is never mistaken for a run by the helpers", async () => {
  // #196：作用域对象没有 engines / startedAt。以前 engineStart 直接 push 会抛
  // TypeError，finish 会把作用域当成记录写出去。四个 helper 现在先判定再动手。
  const activity = await import(new URL("lib/activity.js", root));
  activity.resetForTests();
  const scope = { sessionId: "s", turn: 2 };
  assert.doesNotThrow(() => {
    activity.engineStart(scope, "bing");
    activity.engineEnd(scope, "bing", { count: 3 });
    activity.noteCacheHit(scope, "bing", 3);
    activity.finish(scope, { result: { sources: [] } });
  });
  assert.equal(activity.snapshot("").history.length, 0, "nothing was recorded");
  // 真正的 run 仍然照常工作。
  const run = activity.begin({ query: "q" });
  activity.engineStart(run, "bing");
  activity.engineEnd(run, "bing", { count: 2 });
  activity.finish(run, { result: { sources: [{ url: "https://a.example" }] } });
  const record = activity.snapshot("").history[0];
  assert.equal(record?.engines?.[0]?.count, 2);
});

await check("the multi engine fan-out reports each engine to the panel", () => {
  const src = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  // 并发扇出里每个引擎都要 start/end，否则面板只剩「引擎 暂无」。
  const fanOut = src.slice(src.indexOf("const runEngine = async (engine) =>"), src.indexOf("await Promise.race("));
  assert.match(fanOut, /(?:activityEngineStart|engineStart)\(act, engine\)/, "each engine is started");
  assert.match(fanOut, /(?:activityEngineEnd|engineEnd)\(/, "and ended");
});

console.log(`OK: ${checks} activity wiring checks passed`);
