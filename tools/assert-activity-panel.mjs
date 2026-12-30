// #144: the right-sidebar activity panel.
//
// Two guarantees matter here:
//   1. the panel is opt-in and degrades to nothing on hosts without the right
//      sidebar services (0.2.1-rc.x has no `sidebarRightTabs`), and
//   2. the data face is session-scoped and capped. It *is* written to disk
//      (opt-out, #200) - a search query is user content, so the file has a
//      byte/entry/age ceiling and stops entirely when the panel is off.
import assert from "node:assert/strict";
import fs from "node:fs";

// 本脚本会 import 真实 lib/activity.js 并调用 begin/finish，那些记录会落盘。
// 关掉落盘，否则跑一次断言就覆盖掉用户真实的历史（已经踩过一次）。
process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";

const root = new URL("..", import.meta.url);
const indexSrc = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const clientSrc = fs.readFileSync(new URL("lib/client.js", root), "utf8");
const activitySrc = fs.readFileSync(new URL("lib/activity.js", root), "utf8");
const pkg = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));

const activity = await import(new URL("lib/activity.js", root));

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("the activity module persists history, bounded and versioned", () => {
  // 记录会落盘，重启后还能回看。边界有三条：
  //   1) 每条会话 500 条，全局 4000 条
  //   2) 文件带版本号，读到不认识的版本当空历史
  //   3) 读坏文件不抛错
  // 内容本身不比会话历史更多（会话里本来就存着搜索词和完整 sources）。
  assert.match(activitySrc, /writeFileSync|writeFile/, "history is written to disk");
  assert.match(activitySrc, /const HISTORY_VERSION = \d+/, "the file declares a version");
  // 声明还不够：读回时必须真的比对这个值，否则改结构后旧文件会被当成新格式。
  assert.match(activitySrc, /parsed\.version !== HISTORY_VERSION/, "the reader rejects other versions");
  assert.match(activitySrc, /const loaded = readStore\(\)/, "startup reads the file back");
  assert.match(activitySrc, /let history = trimHistoryByBytes\(trimHistory\(loaded\.entries\)\)/, "and trims it before use");
  assert.match(activitySrc, /function trimHistory/, "records are trimmed per session");
  // 定义了不等于调用了。
  assert.match(activitySrc, /history = trimHistory\(history\)/, "finish actually trims through it");
  assert.equal(
    /history = history\.slice\(0, 50\)/.test(activitySrc),
    false,
    "the old global-50 trim is gone",
  );
});

check("history keeps 500 per session and is capped globally (#200)", () => {
  const { HISTORY_PER_SESSION_MAX, HISTORY_TOTAL_MAX, HISTORY_BYTES_MAX, HISTORY_RETENTION_DAYS } = activity.ACTIVITY_LIMITS;
  assert.equal(HISTORY_PER_SESSION_MAX, 500);
  // 来源与引擎不再设上限：截断会把「12 条结果」显示成「8 个来源」，看着像丢数据。
  assert.equal("SOURCES_MAX" in activity.ACTIVITY_LIMITS, false, "sources are not capped");
  assert.equal("ENGINES_MAX" in activity.ACTIVITY_LIMITS, false, "engines are not capped");
  // 全局天花板：以前只有每会话 500，会话一多就无限长（#200）。
  assert.equal(HISTORY_TOTAL_MAX, 2000, "a global entry cap exists");
  assert.equal(HISTORY_BYTES_MAX, 2 * 1024 * 1024, "and a byte cap, which is what actually costs time");
  assert.equal(HISTORY_RETENTION_DAYS, 30, "old records expire");

  activity.resetForTests();
  // 一个会话写 600 条：只留最近 500。
  for (let i = 0; i < 600; i += 1) {
    const run = activity.begin({ query: "q" + i, sessionId: "s1" });
    activity.finish(run, { result: { sources: [] } });
  }
  assert.equal(activity.snapshot("s1").history.length, 500, "one session keeps 500");

  // 另一个会话的记录不能被上面那次挤掉——这是按会话裁剪的意义。
  const other = activity.begin({ query: "other", sessionId: "s2" });
  activity.finish(other, { result: { sources: [] } });
  assert.equal(activity.snapshot("s2").history.length, 1, "another session keeps its own");
  assert.equal(activity.snapshot("s1").history.length, 500, "and s1 is untouched");
});

check("sources are kept whole and carry a host", () => {
  activity.resetForTests();
  const run = activity.begin({ query: "q", sessionId: "s1" });
  const sources = Array.from({ length: 20 }, (_, i) => ({ url: "https://e" + i + ".example.com/a", title: "t" + i }));
  activity.finish(run, { result: { sources } });
  const latest = activity.snapshot("s1").latest;
  // 不截断：20 条进去，20 条出来。截断会让面板把「20 条结果」显示成「8 个来源」。
  assert.equal(latest.sources.length, 20, "every source is kept");
  assert.equal(latest.sources[0].host, "e0.example.com");
  assert.equal(latest.totalResults, 20);
  // 无 url 又无标题的条目仍然丢掉：面板画不出可点的行。
  const junk = activity.begin({ query: "q2", sessionId: "s1" });
  activity.finish(junk, { result: { sources: [{}, { url: "https://ok.example" }] } });
  assert.equal(activity.snapshot("s1").latest.sources.length, 1, "empty rows are still dropped");
});

check("a session only sees its own records", () => {
  activity.resetForTests();
  for (const sessionId of ["s1", "s2"]) {
    const run = activity.begin({ query: "q-" + sessionId, sessionId });
    activity.finish(run, { result: { sources: [] } });
  }
  assert.equal(activity.snapshot("s1").history.length, 1);
  assert.equal(activity.snapshot("s1").latest.query, "q-s1");
  assert.equal(activity.snapshot("s2").latest.query, "q-s2");
  assert.equal(activity.snapshot("").history.length, 2, "the global view spans sessions");
});

check("in-flight runs are reported while running and gone after finishing", () => {
  activity.resetForTests();
  const run = activity.begin({ query: "live", sessionId: "s1" });
  activity.engineStart(run, "bing");
  const during = activity.snapshot("s1");
  assert.equal(during.current.length, 1);
  assert.equal(during.current[0].currentEngine, "bing");
  assert.equal(during.current[0].engines[0].status, "running");

  activity.engineEnd(run, "bing", { count: 12 });
  activity.finish(run, { result: { sources: [{ url: "https://a.example.com/x", title: "a" }] } });
  const after = activity.snapshot("s1");
  assert.equal(after.current.length, 0, "the run must leave the in-flight list");
  assert.equal(after.latest.engines[0].status, "ok");
  assert.equal(after.latest.engines[0].count, 12);
});

check("engine outcomes are classified", () => {
  activity.resetForTests();
  const run = activity.begin({ query: "q", sessionId: "s1" });
  activity.engineStart(run, "exa");
  activity.engineEnd(run, "exa", { error: new Error("invalid api key") });
  activity.engineStart(run, "kimi");
  activity.engineEnd(run, "kimi", { skipped: true, error: new Error("does not support time filtering") });
  activity.engineStart(run, "bing");
  activity.engineEnd(run, "bing", { count: 5 });
  activity.finish(run, { result: { sources: [] } });
  const engines = activity.snapshot("s1").latest.engines;
  assert.equal(engines.find((e) => e.id === "exa").status, "failed");
  assert.equal(engines.find((e) => e.id === "exa").failureClass, "auth");
  assert.equal(engines.find((e) => e.id === "kimi").status, "skipped");
  assert.equal(engines.find((e) => e.id === "kimi").skipReason, "time-filter");
  assert.equal(engines.find((e) => e.id === "bing").status, "ok");
});

check("clear drops the session's records", () => {
  activity.resetForTests();
  const run = activity.begin({ query: "q", sessionId: "s1" });
  activity.finish(run, { result: { sources: [] } });
  activity.clear("s1");
  assert.equal(activity.snapshot("s1").history.length, 0);
  assert.equal(activity.snapshot("s1").latest, null);
});

check("the panel is on by default and only an explicit false turns it off", () => {
  assert.match(indexSrc, /activityPanel: z\.boolean\(\)\.default\(true\)\.volatile\(\)/);
  // 默认开 = 先挂上；只有读到明确的 false 才卸掉。
  assert.match(clientSrc, /if \(view\?\.value\?\.activityPanel === false\) unmountActivity\(\)/);
});

check("hosts without the right sidebar simply get no panel", () => {
  // ctx.inject on a missing service must not break the rest of the plugin.
  // 参数列表可能增加（例如 sidebarRight），只要求第一个是 sidebarRightTabs。
  assert.match(clientSrc, /ctx\.inject\(\["sidebarRightTabs"(?:,\s*"[^"]+")*\]/);
  assert.match(clientSrc, /旧宿主：没有右侧栏服务，面板整体不出现/);
  assert.equal(/ctx\.get\("sidebarRightTabs"\)/.test(clientSrc), false, "must not dereference the service directly");
});

check("the tab registers a body, a title and a guide entry", () => {
  assert.match(clientSrc, /name: "sidebar\.right\.pane\.tab", key: ACTIVITY_TAB_ID/);
  assert.match(clientSrc, /name: "sidebar\.right\.pane\.tab\.title", key: ACTIVITY_TAB_ID/);
  assert.match(clientSrc, /commandId: "free-search\.activity"/);
  assert.match(clientSrc, /icon: FreeSearchPanelIcon/, "the guide entry needs a glyph, or the card has a blank icon");
  assert.match(clientSrc, /function FreeSearchPanelIcon\(props = \{\}\)/, "the icon accepts both a size number and IconProps");
});

check("the bridge routes are POST-only and session-scoped", () => {
  assert.match(indexSrc, /path: `\$\{BRIDGE_PREFIX\}\/activity`/);
  assert.match(indexSrc, /path: `\$\{BRIDGE_PREFIX\}\/activity-clear`/);
  assert.match(indexSrc, /(?:activitySnapshot|snapshot)\(body\?\.sessionId \?\? ""\)/);
  // Both routes sit behind the same guard as the settings bridge.
  const guardUses = (indexSrc.match(/if \(!guard\(req, res\)\) return;/g) || []).length;
  assert.ok(guardUses >= 10, "the activity routes must use the shared guard");
});

check("tool dispatch carries the session so the chain can attribute a search", () => {
  assert.match(indexSrc, /sctx\.on\("tools\/execute"/);
  // The host's Agent exposes `id` (a SessionId), not `sessionId`; both are accepted.
  assert.match(indexSrc, /exec\?\.agent/);
  assert.match(indexSrc, /agent\.id/);
  // The hook now carries session + turn + callId through the tool scope.
  // callId is what ties a record to the exact text the tool handed back.
  assert.match(indexSrc, /(?:activityWithToolScope|withToolScope)\(\{ sessionId, turn, callId: exec\?\.callId \}/);
});

check("the panel polls only while mounted and stops on unmount", () => {
  assert.match(clientSrc, /const loop = \(\) => \{/);
  assert.match(clientSrc, /timer = setTimeout\(loop, 2000\)/);
  assert.match(clientSrc, /if \(timer !== null\) clearTimeout\(timer\)/);
});

check("right sidebar tab title is Free Search in zh and en (untranslated)", () => {
  const labels = clientSrc.slice(clientSrc.indexOf("const ACTIVITY_LABELS"));
  assert.ok(labels.includes('zh: { title: "Free Search"'), "zh title must be Free Search");
  assert.ok(labels.includes('en: { title: "Free Search"'), "en title must be Free Search");
});

check("the history is grouped by turn with a visible divider", () => {
  // 一轮里常连发好几次搜索，光靠行尾那个小标签看不出轮次切换。
  // 历史按下标分组成段，段与段之间画一条带「第 N 轮」的线。
  assert.match(clientSrc, /const groups = \[\];/, "the history is grouped");
  assert.match(clientSrc, /if \(last !== undefined && last\.turn === turn\) last\.entries\.push\(entry\)/, "adjacent same-turn entries merge");
  assert.match(clientSrc, /className: "dsfs-act-group"/, "each group is wrapped");
  assert.match(clientSrc, /className: "dsfs-act-divider"/, "a divider separates the groups");
  assert.match(clientSrc, /className: "dsfs-act-dividerLabel"/, "the divider names the turn");
  // 每一段都画线，只跳过没有轮次编号的段（turn=0 是「不知道第几轮」，
  // 不是「开始新一轮」）。第一段也要画：否则单轮搜索完全看不到分界线。
  assert.match(clientSrc, /group\.turn > 0\s*\n\s*\?/, "an unnumbered group has no divider");
  assert.equal(
    /groupIndex > 0 && group\.turn > 0/.test(clientSrc),
    false,
    "the first group must get a divider too",
  );
  // 分界线本身要有样式，否则只是两个空 div。
  // 不能只查 `.dsfs-act-divider{` 前缀：深色模式里另有一条同前缀的规则，
  // 删掉浅色那条断言照样通过（这个假通过踩过一次）。这里查具体规则内容。
  assert.ok(
    clientSrc.includes(`.dsfs-act-divider::before,.dsfs-act-divider::after{content:\\"\\";height:1px;`),
    "the divider draws a 1px line",
  );
  assert.match(clientSrc, /\.dsfs-act-divider\{display:flex/, "the divider lays out the label between the lines");
  assert.match(
    clientSrc,
    /\.dsfs-act-dividerLabel\{flex:none;font-size:10\.5px;color:#8e8e93;/,
    "the label is styled",
  );
});

check("the source rows carry no empty icon box", () => {
  // 来源列表里曾经有一个 14×14 的空方框（本来是 favicon 的占位，但从来没取过图标），
  // 看起来像复选框，误导人以为能勾选。去掉之后不要再加回来。
  assert.equal(clientSrc.includes("dsfs-act-fav"), false, "the placeholder box is gone");
  // 去掉方框后，来源链接只有一个子元素，flex 的 gap 和对齐也不再需要。
  assert.match(clientSrc, /\.dsfs-act-src\{display:flex;align-items:center/, "the source row centres its columns");
});

check("the diagnostics line is out of the UI but stats stays on the route", () => {
  // 那行 `hook · begin · end · hist ...` 是排查面板空白时加的临时诊断，
  // 对用户没有意义（还泄露内部结构）。界面上移除，但 /activity 仍返回 stats，
  // 需要时还能看。
  assert.equal(clientSrc.includes("dsfs-act-diag"), false, "the diagnostics line is gone from the panel");
  assert.equal(clientSrc.includes("diagText"), false, "and its builder is gone too");
  assert.match(indexSrc, /stats: (?:activityStats|stats)\(/, "the activity route still reports stats");
});

check("source links open in the sidebar browser when the host has one", () => {
  // DSH 自带右侧栏浏览器（kind 'browser'，支持 params.url）。来源链接直接
  // 在里面打开，不用切到系统浏览器。
  assert.match(
    clientSrc,
    /right\.openTab\("browser", \{ params: \{ url \} \}\)/,
    "the source opens a browser tab by kind",
  );
  // 面板只依赖 sidebarRightTabs。把 sidebarRight 也列进 inject 会让整个面板
  // 在那个服务拿不到时一起消失——指南列表里就没有「搜索动态」这一项。
  assert.match(
    clientSrc,
    /ctx\.inject\(\["sidebarRightTabs"\], \(sctx\) => \{/,
    "the panel injects only the tab registry",
  );
  assert.match(clientSrc, /sctx\.get\("sidebarRight"\)/, "the browser service is looked up optionally");
  // 查服务这一步必须包在 try 里，否则抛错会跳过 mountActivity。
  assert.match(
    clientSrc,
    /try \{\s*\n\s*const right = typeof sctx\.get === "function" \? sctx\.get\("sidebarRight"\) : sctx\.sidebarRight;/,
    "the lookup cannot abort the mount",
  );
  // 没有这个服务的宿主上不能把点击变哑：拿不到就退回系统浏览器。
  assert.match(clientSrc, /if \((?:openInSidebarBrowser|getOpenInSidebarBrowser\(\)) === null\) return;/, "it falls back when the service is missing");
  assert.match(clientSrc, /event\.preventDefault\(\);\s*\n\s*\} catch \{/, "a throw leaves the default click intact");
});

check("the two counts say what they count", () => {
  // 「8 条结果 · 8 个来源」里的后者曾是 sources.length，而 sources 上限 8 条：
  // 搜出 12 条时它会一直显示 8，看着像丢了 4 条。上限已去掉，这里只在条数
  // 确实对不上时（例如结果里有无 url 的条目被丢掉）补一句。
  assert.match(clientSrc, /record\.sources\.length !== record\.totalResults/, "the truncation note is conditional");
  assert.match(
    clientSrc,
    /countText\(t\.savedFrom, record\.sources\.length\)/,
    "the note names how many were kept",
  );

  // 底部的历史计数是「搜索次数」，不是来源数。带单位才不会被当成来源数。
  const histButton = clientSrc.slice(
    clientSrc.indexOf('onClick: () => setView("history")'),
    clientSrc.indexOf('onClick: () => setView("history")') + 400,
  );
  // 计数走 countText：模板字符串（en/zh）和俄语的三种复数形式（函数）共用一条渲染路径。
  assert.match(
    histButton,
    /countText\(t\.searchesN, history\.length\)/,
    "the history button counts searches with a unit",
  );
  // #202 之后：有记录时也要带着「历史」两个字和箭头，否则那一行看起来像计数。
  assert.match(histButton, /t\.hist \+ " · " \+ countText\(t\.searchesN, history\.length\)/, "the entry keeps the word history next to the count");
  assert.match(histButton, /dsfs-act-ghostGo/, "and carries a chevron so it reads as a button");
  assert.equal(clientSrc.includes("{n} 次搜索"), true, "the zh copy states the unit");
  assert.equal(clientSrc.includes("{n} searches"), true, "the en copy states the unit");
  // `from`（"个来源"）已无人使用，不该留一个悬空标签。
  assert.equal(/from:\s*"/.test(clientSrc), false, "the unused from label is gone");
});

check("countText resolves string templates and Russian plural functions", () => {
  // en/zh keep plain "{n} …" templates; ru turns the same labels into functions so it
  // can pick 1 / 2–4 / 5+. Both shapes go through countText, so both are asserted here:
  // a regression in either direction would silently print "undefined" or "[object Object]".
  const start = clientSrc.indexOf("const pluralRu");
  assert.ok(start > 0, "the plural helper is in the client");
  const countAt = clientSrc.indexOf("const countText", start);
  assert.ok(countAt > start, "countText follows the plural helper");
  const end = clientSrc.indexOf("\n", countAt);
  const source = clientSrc.slice(start, end === -1 ? undefined : end);
  const { countText, pluralRu } = new Function(`${source}\nreturn { countText, pluralRu };`)();
  assert.equal(countText("{n} searches", 3), "3 searches", "a string template still interpolates");
  assert.equal(countText("{n} 次搜索", 1), "1 次搜索", "zh keeps its template");
  assert.equal(countText((n) => `${n} поисков`, 5), "5 поисков", "a function label is called");
  assert.equal(countText("results", 0), "results", "a label without {n} survives untouched");
  assert.deepEqual([0, 1, 2, 4, 5, 11, 21, 22, 25].map((n) => pluralRu(n, "поиск", "поиска", "поисков")), [
    "поисков",
    "поиск",
    "поиска",
    "поиска",
    "поисков",
    "поисков",
    "поиск",
    "поиска",
    "поисков",
  ]);
});

check("sources are not truncated anywhere", () => {
  // 曾经有三处上限：存盘截到 8 条、面板折叠到 8 条、引擎记录截到 48。
  // 前两处会把「12 条结果」显示成「8 个来源」，看着像丢了数据。全部去掉。
  assert.equal(activitySrc.includes("SOURCES_MAX"), false, "the store must not cap sources");
  assert.equal(activitySrc.includes("ENGINES_MAX"), false, "the store must not cap engines");
  // 光查常量名不够：把上限改成直接写字面量就骗过去了。这里查行为。
  const engineStart = activitySrc.slice(
    activitySrc.indexOf("export function engineStart"),
    activitySrc.indexOf("export function engineEnd"),
  );
  assert.equal(/engines\.length\s*>=/.test(engineStart), false, "engineStart must not stop at a count");
  assert.equal(clientSrc.includes("sources.slice(0, 8)"), false, "the panel must not fold sources");
  // 折叠按钮随之消失，不该留下无主的样式。
  assert.equal(clientSrc.includes("dsfs-act-more"), false, "the expand button is gone");
  // 截断没了，说明文字只在条数对不上时出现（例如结果里混了无 url 的条目）。
  assert.match(clientSrc, /record\.sources\.length !== record\.totalResults/, "the note is conditional");
});

check("the panel mounts before settings are read", () => {
  // mountActivity 曾经只写在 initialSettings.then() 里。那是走桥路的网络请求，
  // 失败（服务没起来、401、超时）就什么都不挂——指南列表里连「搜索动态」都
  // 没有，用户以为功能没了。现在先挂上，之后再按设置关掉。
  const seatAt = clientSrc.indexOf("activitySeatReady = true;");
  assert.ok(seatAt > 0, "the seat flag is set inside the inject callback");
  const tail = clientSrc.slice(seatAt, seatAt + 1200);
  assert.match(tail, /mountActivity\(\);/, "the panel mounts before any network call");
  assert.match(tail, /initialSettings\s*\n?\s*\.then/, "the settings read follows the mount");
  assert.match(tail, /if \(view\?\.value\?\.activityPanel === false\) unmountActivity\(\)/, "an explicit false still unmounts");
  // 反过来的顺序（先读设置再挂）会重新引入「请求失败就没有面板」。
  // 不能只查字符串：注释里就写着旧写法。看实际代码行。
  const codeOnly = clientSrc
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
  assert.equal(
    /if \(view\?\.value\?\.activityPanel !== false\) mountActivity\(\)/.test(codeOnly),
    false,
    "the mount must not be gated on the settings read",
  );
});

check("each source records which engine found it", () => {
  // multi 路径在来源上带 seenIn（去重合并后可能多于一个引擎）。写盘时曾经
  // 丢掉它，面板就没法在每条来源上标引擎。
  activity.resetForTests();
  const run = activity.begin({ query: "q", sessionId: "s1" });
  activity.finish(run, {
    result: {
      sources: [
        { title: "A", url: "https://a.example", seenIn: ["bing"] },
        { title: "B", url: "https://b.example", seenIn: ["bing", "anysearch"] },
        { title: "C", url: "https://c.example" },
        { title: "D", url: "https://d.example", seenIn: [] },
      ],
    },
  });
  const sources = activity.snapshot("s1").latest.sources;
  assert.deepEqual(sources[0].engines, ["bing"], "a single engine is kept");
  assert.deepEqual(sources[1].engines, ["bing", "anysearch"], "a merged source keeps every engine");
  assert.equal("engines" in sources[2], false, "no seenIn means no engines field");
  assert.equal("engines" in sources[3], false, "an empty seenIn is dropped, not stored as []");

  // provider.search 的 multi 分支会先把 seenIn 改名成 engines 再往下传
  // （seenIn 是内部溯源字段，不该原样进对话历史）。只改 trimSources 不够——
  // 那条路上 seenIn 已经被删掉了，面板仍然拿不到引擎。
  assert.match(
    indexSrc,
    /Array\.isArray\(seenIn\) && seenIn\.length > 0 \? \{ \.\.\.source, engines: seenIn \} : source/,
    "the multi branch carries seenIn forward as engines",
  );
  // 两条路都要认，否则 multi_search 工具写出的记录仍然没有引擎。
  assert.match(activitySrc, /Array\.isArray\(source\?\.engines\)/, "trimSources reads engines");
  assert.match(activitySrc, /Array\.isArray\(source\?\.seenIn\)/, "trimSources still reads seenIn");

  // 面板要把它们画出来。不能只查类名字符串——CSS 里也有它。
  const chartAt = clientSrc.indexOf("function ActivitySources");
  const chart = clientSrc.slice(chartAt, clientSrc.indexOf("function ActivityCurrent"));
  assert.match(chart, /source\.engines/, "the row reads the engine list");
  assert.match(chart, /className: "dsfs-act-srcEngine"/, "it renders an engine chip");
  assert.match(chart, /source\.engines\.map/, "one chip per engine");
  // 标签在整行右侧、独立于正文块：挂在 srcBody 里面会被标题挤到中间。
  assert.ok(clientSrc.includes(".dsfs-act-srcEngines{flex:none;display:flex"), "the chip group is styled");
  assert.match(clientSrc, /\.dsfs-act-srcEngines\{[^}]*margin-left:auto/, "the chips sit at the right edge");
  // 容器必须是 srcEngines，不能被改名塞回正文块里。
  assert.match(chart, /className: "dsfs-act-srcEngines"/, "the chip group is its own column");
  assert.ok(clientSrc.includes(".dsfs-act-srcEngine{"), "the chip is styled");
  // 字号：原来 10px 太小，看不清。
  assert.match(clientSrc, /\.dsfs-act-srcEngine\{[^}]*font-size:12px/, "the chip is readable");
  // 旧布局的容器类已经删掉，别留悬空样式。
  assert.equal(clientSrc.includes("dsfs-act-srcMeta"), false, "the old inline layout is gone");
});

check("clearing the history asks first", () => {
  // 清空是硬删除：条目从 history 里过滤掉，随后整份文件被覆盖，没有回收站也没有
  // undo。一次最多抹掉这个会话的 500 条记录，所以必须先确认。
  const at = clientSrc.indexOf("const clearAll = async () =>");
  assert.ok(at > 0, "clearAll must exist");
  const block = clientSrc.slice(at, at + 700);
  assert.match(block, /await confirmDialog\(\{/, "the clear must go through the custom confirm dialog");
  assert.equal(/window\.confirm/.test(clientSrc), false, "no native window.confirm dialogs remain");
  // 确认必须在调用桥之前：放在 await 之后就成了「删完再问」。
  const confirmAt = block.indexOf("confirmDialog");
  const bridgeAt = block.indexOf("bridgeActivityClear");
  assert.ok(confirmAt > 0 && bridgeAt > confirmAt, "the confirm must come before the bridge call");
  // 两种语言都要有，否则另一种语言下弹窗是 undefined。
  assert.match(clientSrc, /clear: "清空", clearConfirm: "清空这个会话/, "zh copy exists");
  assert.match(clientSrc, /clear: "Clear", clearConfirm: "Clear every search record/, "en copy exists");
});

check("a zero-result engine is empty, not failed", () => {
  // 引擎正常应答但没搜到，跟超时/限流是两回事：说成「失败」会把人引去查网络。
  activity.resetForTests();
  const run = activity.begin({ query: "zero", mode: "provider" });
  activity.engineStart(run, "bing");
  activity.engineEnd(run, "bing", { count: 0 });
  activity.engineStart(run, "exa");
  activity.engineEnd(run, "exa", { error: new Error("timeout after 3s") });
  activity.finish(run, { result: { sources: [] } });
  const record = activity.snapshot("").history[0];
  assert.equal(record.engines[0].status, "empty");
  assert.equal(record.engines[1].status, "failed");
  // 面板照着这个值渲染文案，两种语言都要有。
  for (const copy of ["无结果", "no results"]) {
    assert.ok(clientSrc.includes(`noResults: "${copy}"`), `copy: ${copy}`);
  }
});

check("the package declares the new sources", () => {
  assert.ok(pkg.files.includes("lib/"), "lib/ ships as a directory");
});

check("the chip shows which tier served a dual-tier engine", () => {
  assert.match(clientSrc, /engine\.accessMode === "anonymous"[\s\S]{0,300}t\.accessAnon/);
  assert.match(clientSrc, /engine\.accessMode === "authenticated"[\s\S]{0,300}t\.accessKey/);
  for (const copy of ['accessAnon: "免 Key"', 'accessAnon: "keyless"', 'accessAnon: "без ключа"']) {
    assert.ok(clientSrc.includes(copy), `copy: ${copy}`);
  }
});

console.log(`OK: ${checks} activity panel checks passed`);
