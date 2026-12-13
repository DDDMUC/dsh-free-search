// #58 评审意见 E 的可复现断言：语言分池路由 / 池配置 / keyless 口径。
// 纯函数断言，不需要 key、不发起网络请求、不依赖测试框架。
// 运行（Node >= 20，需要能解析 @deepseek-ai/{schemastery,dsh-tools,dsh-settings}，
// git clone 后 `npm install` 即满足；在 DSH 安装目录的插件包内也可直接跑）：
//   node tools/assert-engines.mjs
// 全部通过输出 `OK: N assertions passed` 并以 0 退出；任何失败以 1 退出并列出失败项。

import { KEYLESS_ENGINES, OPTIONAL_KEY_ENGINES, KEY_REQUIRED_ENGINES, ALL_ENGINES, TIME_ENGINES, DEFAULT_FALLBACK_ORDER, EXPLICIT_ONLY_ENGINES, routeEngines, Config, stripZhihuTracking } from "../lib/index.js";
import { REQUIRED_CREDENTIALS } from "../lib/multi_policy.js";
import fs from "node:fs";

let pass = 0;
const failures = [];
const assert = (cond, name) => {
  if (cond) {
    pass += 1;
    console.log("  ok  " + name);
  } else {
    failures.push(name);
    console.log("  FAIL " + name);
  }
};
const section = (t) => console.log("\n== " + t + " ==");

// ---------- A. keyless 口径：能力，不是费用 ----------
section("A. keyless 引擎清单");
assert(
  KEYLESS_ENGINES.join(",") ===
    "ddg,ddg-lite,bing,searxng,degoog,anysearch,exa,tavily,keenable,firecrawl,parallel,you,agy,baidu-html,so360,sogou,wechat,toutiao",
  "KEYLESS_ENGINES = 18 个真正免凭据的引擎（含 5 个 HTML 家族；exa/tavily/keenable/firecrawl/parallel/you 有匿名档）",
);
assert(
  OPTIONAL_KEY_ENGINES.join(",") === "searxng,degoog,anysearch,exa,tavily,keenable,firecrawl,parallel,you",
  "OPTIONAL_KEY_ENGINES = 免凭据但可配 key 提额的那 9 个（ddg/bing 根本不收 key）",
);
assert(
  !KEYLESS_ENGINES.includes("zhihu_global") && !KEYLESS_ENGINES.includes("zhihu_site"),
  "KEYLESS_ENGINES 不含 zhihu_global / zhihu_site（需要 ZHIHU_API_KEY）",
);
assert(
  KEYLESS_ENGINES.length + KEY_REQUIRED_ENGINES.length === ALL_ENGINES.length,
  "keyless + 需要 key = 全部引擎，两类互斥且穷尽",
);
assert(
  KEY_REQUIRED_ENGINES.every((id) => !KEYLESS_ENGINES.includes(id)),
  "两类的交集为空",
);

// ---------- B. 语言分池路由（意见 B.1） ----------
section("B0. 默认池只放免 key 的");
// 中文池曾经是 bing/baidu/aliyun/anysearch：4 个里 2 个要 key。
// 那样 multi 里 partitionByCredentials 会把它们剔掉——用户看到 4 个、实际并发 2 个
// （#69：并发上限先被 baidu/aliyun 占走，唯一能跑的 anysearch 被切掉，整次 multi 失败）。
//
// 这里直接读源码常量而不是看 routeEngines 的结果：默认链上已经有 baidu/aliyun 时
// 它们会被 enabledSet 过滤掉，测不出池配置本身写的是什么。
{
  const source = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  const m = source.match(/const DEFAULT_ZH_POOL = \[([^\]]+)\]/);
  assert(m !== null, "DEFAULT_ZH_POOL 已声明");
  const pool = m[1].match(/"([a-z0-9-]+)"/g).map((x) => x.replace(/"/g, ""));
  assert(pool.join(",") === "bing,anysearch,exa,tavily", `默认中文池是 4 个免 key 的（实际 ${pool.join(",")}）`);
  assert(!pool.includes("baidu"), "baidu 要 key，不该在默认中文池里");
  assert(!pool.includes("aliyun"), "aliyun 要 key，不该在默认中文池里");
}

section("B. 语言分池路由（routeEngines）");
const zhChain = routeEngines("深度学习 框架 对比", {});
assert(
  zhChain.slice(0, 4).join(",") === "bing,anysearch,exa,tavily",
  "中文查询 routeHead = 默认中文池 bing/anysearch/exa/tavily"
);
const enChain = routeEngines("deep learning framework comparison", {});
assert(
  enChain.slice(0, 3).join(",") === "bing,exa,tavily",
  "英文查询 routeHead = 默认英文池 bing/exa/tavily"
);
const customZh = routeEngines("中文问题", { zhPool: ["searxng", "anysearch", "ddg"] });
assert(
  customZh.slice(0, 3).join(",") === "searxng,anysearch,ddg",
  "配置 zhPool 覆盖默认中文池（顺序保留）"
);
const customEn = routeEngines("english question", { enPool: ["ddg", "searxng", "bing"] });
assert(
  customEn.slice(0, 3).join(",") === "ddg,searxng,bing",
  "配置 enPool 覆盖默认英文池（顺序保留）"
);
const junkPool = routeEngines("中文问题", { zhPool: ["searxng", "no-such-engine", "ddg"] });
assert(
  junkPool.slice(0, 2).join(",") === "searxng,ddg",
  "池配置中的未知引擎被过滤（不落入路由头）"
);
const disabledHead = routeEngines("中文问题", { disabledEngines: ["bing", "anysearch"] });
assert(
  disabledHead.slice(0, 2).join(",") === "exa,tavily",
  "禁用的池引擎从路由头剔除，其余池成员照常路由"
);
const timeChain = routeEngines("中文问题", { timeRange: true });
assert(
  TIME_ENGINES.includes(timeChain[0]) && timeChain.slice(0, 4).every((id) => TIME_ENGINES.includes(id)),
  "timeRange 时 TIME_ENGINES 池成员浮前（时间路由保留）"
);
// 显式-only 引擎（按次计费）永不入池：写进池配置也必须被过滤掉，否则全池并发会自动计费。
const billedPoolZh = routeEngines("中文问题", { zhPool: ["bing", "openai", "gemini", "claude"] });
assert(
  billedPoolZh.slice(0, 1).join(",") === "bing" && !["openai", "gemini", "claude"].includes(billedPoolZh[1]),
  "显式-only 引擎写进 zhPool 后被过滤（池头只剩 bing，openai/gemini/claude 不入池）"
);
const billedPoolEn = routeEngines("english question", { enPool: ["bing", "openai", "gemini", "claude"] });
assert(
  billedPoolEn.slice(0, 1).join(",") === "bing" && !["openai", "gemini", "claude"].includes(billedPoolEn[1]),
  "显式-only 引擎写进 enPool 后被过滤（英文侧同源）"
);

// ---------- C. Config 池字段（意见 B.1：zhPool/enPool 独立可编辑） ----------
section("C. Config 池字段");
const configFields = Config.dict ?? {};
assert(
  configFields.zhPool && configFields.zhPool.type === "array" && configFields.enPool && configFields.enPool.type === "array",
  "Config 声明 zhPool / enPool 两个独立数组字段"
);
assert(!("primaryPool" in configFields), "Config 不再声明 primaryPool（单池层已按评审拆掉）");
// #59 合入后 escalationEngines 由 registerResearchTool 注册进 Config，属预期演进（PR #59 评审 6016010103）。
assert(
  !("escalationEngines" in configFields) || configFields.escalationEngines,
  "escalationEngines：缺省=未注册（#58 基线），在则必为 research 注册的实字段（#59 之后）"
);

// ---------- D. 引擎清单完整性（回归钉子） ----------
section("D. 引擎清单");
assert(ALL_ENGINES.includes("zhihu_global") && ALL_ENGINES.includes("zhihu_site"), "知乎双引擎仍在 ALL_ENGINES（作为需 key 引擎）");
assert(routeEngines("", {}).length > 0, "空查询仍返回完整回退链（基本路径不因池化断链）");

// ---------- E. 知乎 URL 剥 utm（评审意见：去重键与展示不带脏尾巴） ----------
section("E. 知乎 URL 剥离");
assert(
  stripZhihuTracking("https://zhuanlan.zhihu.com/p/2088652596533896117?utm_medium=openapi_platform&utm_source=openapi") ===
    "https://zhuanlan.zhihu.com/p/2088652596533896117",
  "zhihuToSources 剥掉 utm_* 参数（保留业务查询参数与路径）"
);
assert(
  stripZhihuTracking("https://www.zhihu.com/question/1/answer/2?foo=bar&utm_source=x") ===
    "https://www.zhihu.com/question/1/answer/2?foo=bar",
  "只剥 utm_*，非营销参数原样保留"
);
assert(stripZhihuTracking("not a url") === "not a url", "非法 URL 原样返回（不抛异常）");

// ---------- H. Bing 不做「空 SERP 重试」（实测结论：重试只会加重限流） ----------
// 2026-10-13 实测：Bing 对可疑出口 IP 间歇返回约 91KB 空 SERP（b_algo=0）。曾加过「多试一次」
// 的兜底，但请求数翻倍后反而更容易被压死；根因在出口 IP（直连正常、走该代理为 0），不在解析。
// 因此这里反向钉住：searchBing 必须保持「单次抓取 + 单次解析」，不得重新引入重试循环。
section("H. Bing 不重试（防回退到加重限流的写法）");
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.join(here, "..", "lib", "engines", "bing.js"), "utf8");
  const start = src.indexOf("async function searchBing(");
  const end = src.indexOf("//#region searxng");
  const body = start >= 0 && end > start ? src.slice(start, end) : "";
  assert(body.length > 0, "能定位 searchBing 函数体");
  assert(!/for\s*\(\s*let attempt = 1; attempt <= \d+; attempt\+\+\s*\)/.test(body),
    "searchBing 内没有重试循环（空 SERP 重试已实测为有害）");
  assert(/const html = await fetchHtmlWithRetry\(/.test(body), "仍走带重试的统一抓取（仅网络错/短响应时重试）");
}

// ---------- I. runEngineTest 的重试分支必须走统一收尾（防结果被静默丢弃） ----------
// 背景（2026-10-13 实测定位）：重试分支曾直接 `return await attempt()`，而大多数引擎的 attempt()
// 返回 `{ sources, truncated }`（没有 ok 字段）。调用方 `if (res.ok)` 遇 undefined 即当失败 ——
// 于是「首次空、重试成功」的引擎，结果被丢弃并报成 `[unknown] (unknown error)`（连错误信息都是空的）。
// exa / bing 都实测踩过。此断言钉住：重试路径与首次路径共用同一收尾，且不得再出现裸 return。
section("I. runEngineTest 重试分支收口");
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.join(here, "..", "lib", "index.js"), "utf8");
  const start = src.indexOf("const runEngineTest = async (");
  const end = src.indexOf("runMultiSearch = async (");
  const body = start >= 0 && end > start ? src.slice(start, end) : "";
  assert(body.length > 0, "能定位 runEngineTest 函数体");

  const code = body
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
  const helperFree = code.replace(/const attemptWithKeyRotation = async \(\) => \{[\s\S]*?\n    \};/, "");
  assert(!/return await attempt\(\)/.test(helperFree), "代码里没有裸 `return await attempt()`（重试不得原样返回）");
  assert(/await attemptWithKeyRotation\(\)/.test(code), "首次与重试都经 attemptWithKeyRotation（#96 多 key 轮换）");
  assert(/const finalize = \(r\) => \(/.test(body), "存在统一收尾函数 finalize");
  assert(/return finalize\(result\)/.test(code), "首次成功路径走 finalize");
  assert(/return finalize\(retried\)/.test(code), "重试成功路径走 finalize（修复点）");
  assert(/if \(retried\.ok === false\) return retried;/.test(code), "重试若返回付费引擎的失败结果，仍如实透传");
}

// ---------- J. deepseek-tools（原生 /v1/tools/search）注册点齐全 ----------
// 背景（2026-10-17）：官方上线原生搜索 API——直接 POST /v1/tools/search 返回结构化 results[]，
// 无模型参与。同 query 下实测 ~0.3s vs 旧 Anthropic web_search 工具路径的 ~5-6s，且不耗 token。
// 新引擎最容易漏的是「声明点不全」：漏一处就会在某一入口上静默不可见或不可用，
// 因此这里把 6 个接入点逐一钉住。
section("J. deepseek-tools 注册点");
assert(ALL_ENGINES.includes("deepseek-tools"), "ALL_ENGINES 含 deepseek-tools（否则配置/UI/工具参数都会拒收）");
assert(
  DEFAULT_FALLBACK_ORDER.includes("deepseek-tools") && DEFAULT_FALLBACK_ORDER.indexOf("deepseek-tools") < DEFAULT_FALLBACK_ORDER.indexOf("deepseek-official"),
  "回退链含 deepseek-tools 且排在 deepseek-official 之前（同一把 key 下优先走快的那条）"
);
assert(TIME_ENGINES.includes("deepseek-tools"), "TIME_ENGINES 含 deepseek-tools（时间过滤走 query 的 after: 语法）");
assert(
  !!REQUIRED_CREDENTIALS["deepseek-tools"]?.some((r) => r.env === "DEEPSEEK_API_KEY" && r.settings === "deepseekApiKey"),
  "REQUIRED_CREDENTIALS 声明 DEEPSEEK_API_KEY（缺 key 时被合格性筛选跳过，而不是发起必然失败的请求）"
);
assert(!KEYLESS_ENGINES.includes("deepseek-tools"), "deepseek-tools 需要 key，不得进入 KEYLESS_ENGINES");
assert(!ALL_ENGINES.includes("deepseek-tool"), "没有拼写漂移的 deepseek-tool 残留");
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.join(here, "..", "lib", "index.js"), "utf8");
  const engines = readFileSync(path.join(here, "..", "lib", "engines", "deepseek-tools.js"), "utf8");
  const shared = readFileSync(path.join(here, "..", "lib", "engines", "shared.js"), "utf8");
  // 两处分派必须都在：provider 主循环 + runEngineTest（缺后者则 free_search_test 测不到它）
  const dispatch = src.match(/"deepseek-tools": async/g) ?? [];
  assert(dispatch.length >= 1, "provider registry has a deepseek-tools runner");
  assert(/case "deepseek-tools":/.test(src), "runEngineTest 的 switch 里有 deepseek-tools 分支");
  const factory = engines.indexOf("async function searchDeepSeekTools(");
  const end = engines.length;
  const body = factory >= 0 && end > factory ? engines.slice(factory, end) : "";
  assert(body.length > 0, "能定位 searchDeepSeekTools 函数体");
  assert(/\/v1\/tools\/search/.test(engines), "走原生 /v1/tools/search 端点");
  assert(/summary/.test(body), "优先取 summary（600~800 字，面向模型）而非 snippet（100~200 字）");
  assert(!/tools\/fetch/.test(body), "搜索函数不掺 Fetch 端点");
  // 摘要上限：新引擎的 summary 若按默认 300 截断会被拦腰砍断
  const cap = shared.indexOf("SNIPPET_MAX_BY_ENGINE");
  const capLine = shared.slice(cap, shared.indexOf("\n", shared.indexOf("{", cap)));
  assert(/"deepseek-tools"\s*:\s*2000/.test(capLine), "SNIPPET_MAX_BY_ENGINE 为 deepseek-tools 放宽到 2000（否则 summary 被截半）");
}

// ---------- K. outcrawl 注册点与请求形状 ----------
// 与 serply 同一契约：需 key 的引擎，无 key 跳过；POST /v1/search + Bearer，返回 hits[]。
section("K. outcrawl 注册点");
assert(ALL_ENGINES.includes("outcrawl"), "ALL_ENGINES 含 outcrawl");
assert(
  DEFAULT_FALLBACK_ORDER.indexOf("outcrawl") === DEFAULT_FALLBACK_ORDER.indexOf("serply") + 1,
  "回退链里 outcrawl 紧跟 serply（不抢已有引擎的优先级）"
);
assert(!KEYLESS_ENGINES.includes("outcrawl"), "outcrawl 需要 key，不得进入 KEYLESS_ENGINES");
assert(!TIME_ENGINES.includes("outcrawl"), "outcrawl 没有时间过滤参数，不进 TIME_ENGINES");
assert(
  !!REQUIRED_CREDENTIALS.outcrawl?.some((r) => r.env === "OUTCRAWL_API_KEY" && r.settings === "outcrawlApiKey"),
  "REQUIRED_CREDENTIALS 声明 OUTCRAWL_API_KEY"
);
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.join(here, "..", "lib", "index.js"), "utf8");
  const client = readFileSync(path.join(here, "..", "lib", "client.js"), "utf8");
  assert(/outcrawl: async/.test(src), "provider registry has an outcrawl runner");
  assert(/case "outcrawl":/.test(src), "runEngineTest 的 switch 里有 outcrawl 分支");
  assert(/outcrawlApiKey: "OUTCRAWL_API_KEY"/.test(src), "KEY_REF_MAP 映射 outcrawlApiKey");
  assert(/outcrawlApiKey: z\.string\(\)\.role\("secret"\)/.test(src), "Config 里 outcrawlApiKey 为 secret");
  assert(/\{ id: "outcrawl", label: "Outcrawl"/.test(client), "设置页引擎列表含 Outcrawl");
  assert(/\["outcrawlApiKey", outcrawlKey\]/.test(client), "设置页保存 outcrawlApiKey");
}
{
  const { searchOutcrawl } = await import("../lib/index.js");
  const realFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify({
      hits: [
        { url: "https://a.com/x", title: "A", snippet: "sa", rank: 1 },
        { url: "", title: "no url", rank: 2 },
        { url: "https://b.com/y", title: "B", rank: 3 },
      ],
      usage: { credits: "0.5" },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await searchOutcrawl("outcrawl test", 50, "oc-test-key");
    const body = JSON.parse(captured.init.body);
    assert(captured.url === "https://api.outcrawl.ai/v1/search" && captured.init.method === "POST", "POST 到 api.outcrawl.ai/v1/search");
    assert(captured.init.headers.authorization === "Bearer oc-test-key", "key 走 Bearer 头，不进 URL");
    assert(body.query === "outcrawl test" && body.limit === 20, "limit 夹到 1..20");
    assert(
      JSON.stringify(result.sources) === JSON.stringify([
        { url: "https://a.com/x", title: "A", snippet: "sa" },
        { url: "https://b.com/y", title: "B" },
      ]),
      "hits 映射为 sources，丢弃无 url 的条目"
    );
    globalThis.fetch = async () => new Response('{"error":"invalid key"}', { status: 401 });
    const err401 = await searchOutcrawl("q", 5, "bad").catch((e) => e);
    assert(/Outcrawl API key is invalid \(HTTP 401\)/.test(err401?.message ?? ""), "401 报 key 无效（classifyFailure 归为 auth）");
    globalThis.fetch = async () => new Response('{"error":"out of credits"}', { status: 402 });
    const err402 = await searchOutcrawl("q", 5, "k").catch((e) => e);
    assert(/Outcrawl API error \(HTTP 402\)/.test(err402?.message ?? ""), "402 保留状态码（classifyFailure 归为 quota）");
    const errNoKey = await searchOutcrawl("q", 5, "").catch((e) => e);
    assert(/requires OUTCRAWL_API_KEY/.test(errNoKey?.message ?? ""), "无 key 直接报错，不发请求");
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ---------- L. specstream 注册点与显式专用契约 ----------
// 显式专用引擎：需 key，不进默认回退链 / Auto 路由 / 语言池；GET /v1/web-search + Bearer，返回 data.sources[]。
section("L. specstream 注册点");
assert(ALL_ENGINES.includes("specstream"), "ALL_ENGINES 含 specstream");
assert(!DEFAULT_FALLBACK_ORDER.includes("specstream"), "specstream 不在 DEFAULT_FALLBACK_ORDER 里");
assert(EXPLICIT_ONLY_ENGINES.includes("specstream"), "specstream 在 EXPLICIT_ONLY_ENGINES 里");
assert(!KEYLESS_ENGINES.includes("specstream"), "specstream 需要 key，不得进入 KEYLESS_ENGINES");
assert(!TIME_ENGINES.includes("specstream"), "specstream 不接 timeRange，不进 TIME_ENGINES");
assert(!routeEngines("specstream test", {}).includes("specstream"), "英文 Auto 路由不含 specstream");
assert(!routeEngines("中文查询", {}).includes("specstream"), "中文 Auto 路由不含 specstream");
assert(
  !routeEngines("specstream test", { enPool: ["bing", "specstream"] }).includes("specstream"),
  "specstream 不能进入 enPool"
);
assert(
  !routeEngines("中文查询", { zhPool: ["bing", "specstream"] }).includes("specstream"),
  "specstream 不能进入 zhPool"
);
assert(
  !!REQUIRED_CREDENTIALS.specstream?.some((r) => r.env === "SPECSTREAM_API_KEY" && r.settings === "specstreamApiKey"),
  "REQUIRED_CREDENTIALS 声明 SPECSTREAM_API_KEY"
);
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.join(here, "..", "lib", "index.js"), "utf8");
  const client = readFileSync(path.join(here, "..", "lib", "client.js"), "utf8");
  assert(/specstream: async/.test(src), "provider registry has a specstream runner");
  assert(/case "specstream":/.test(src), "runEngineTest 的 switch 里有 specstream 分支");
  assert(/specstreamApiKey: "SPECSTREAM_API_KEY"/.test(src), "KEY_REF_MAP 映射 specstreamApiKey");
  assert(/specstreamApiKey: z\.string\(\)\.role\("secret"\)/.test(src), "Config 里 specstreamApiKey 为 secret");
  assert(/\{ id: "specstream", label: "SpecStream"/.test(client), "设置页引擎列表含 SpecStream");
  assert(/\["specstreamApiKey", specstreamKey\]/.test(client), "设置页保存 specstreamApiKey");
  const clientExplicit = client.match(/const EXPLICIT_ONLY_ENGINES = \[([^\]]+)\];/)?.[1] ?? "";
  assert(clientExplicit.includes('"specstream"'), "设置页 EXPLICIT_ONLY_ENGINES 含 specstream");
  const clientFallback = client.match(/const DEFAULT_FALLBACK_ORDER = \[([^\]]+)\];/)?.[1] ?? "";
  assert(!clientFallback.includes('"specstream"'), "设置页 DEFAULT_FALLBACK_ORDER 不含 specstream");
  // 「仅手动选择」区块已删除：这些引擎现在都在回退优先级清单里，key 挂在行上。
  assert(/!\["metaso", "yandex", "yuanbao", "specstream", "tapline", "searchapi", "serpapi"\]\.includes\(engine\.id\)/.test(client), "MODEL_ENGINES 排除 specstream");
  assert(!/specstreamPh/.test(client), "设置页不恢复旧版全局 key 输入框");
}
{
  const { searchSpecStream } = await import("../lib/index.js");
  const realFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify({
      data: {
        request_id: "r1", query: "specstream test", kind: "fact", columns: [], answer: null, rows: [],
        handoff: null, took_ms: 900, price_usd: 0.005,
        sources: [
          { url: "https://a.com/x", title: "A", site: "a.com", snippet: "sa", cited: true, published: "2026-10-01T08:00:00Z" },
          { url: "", title: "no url", site: "", snippet: "", cited: false },
          { url: "https://b.com/y", title: "B", site: "b.com", snippet: "", cited: false },
        ],
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await searchSpecStream("specstream test", 50, "ss-test-key");
    const sent = new URL(captured.url);
    assert(sent.origin + sent.pathname === "https://api.specstream.ai/v1/web-search" && captured.init.method === "GET", "GET 到 api.specstream.ai/v1/web-search");
    assert(captured.init.headers.authorization === "Bearer ss-test-key" && !captured.url.includes("ss-test-key"), "key 走 Bearer 头，不进 URL");
    assert(sent.searchParams.get("q") === "specstream test" && sent.searchParams.get("num") === "10", "num 夹到 1..10");
    assert(
      JSON.stringify(result.sources) === JSON.stringify([
        { url: "https://a.com/x", title: "A", snippet: "sa", publishedAt: "2026-10-01" },
        { url: "https://b.com/y", title: "B" },
      ]),
      "data.sources 映射为 sources（含发布日期），丢弃无 url 的条目"
    );
    globalThis.fetch = async () => new Response('{"error":{"code":"invalid_token","message":"invalid key"}}', { status: 401 });
    const err401 = await searchSpecStream("q", 5, "bad").catch((e) => e);
    assert(
      /SpecStream API key is invalid \(HTTP 401\)/.test(err401?.message ?? "")
        && /Free Search/.test(err401?.message ?? "")
        && !/Settings > Plugins > Free Search/.test(err401?.message ?? ""),
      "401 报 key 无效并指向 Free Search 独立页（classifyFailure 归为 auth）"
    );
    globalThis.fetch = async () => new Response('{"error":{"code":"insufficient_balance","message":"balance is empty"}}', { status: 402 });
    const err402 = await searchSpecStream("q", 5, "k").catch((e) => e);
    assert(/insufficient balance \(HTTP 402\)/.test(err402?.message ?? ""), "402 保留状态码（classifyFailure 归为 quota）");
    globalThis.fetch = async () => new Response('{"error":{"code":"capacity","message":"search is busy"}}', { status: 503, headers: { "retry-after": "5" } });
    const err503 = await searchSpecStream("q", 5, "k").catch((e) => e);
    assert(/SpecStream API error \(HTTP 503\): search is busy/.test(err503?.message ?? ""), "503 保留状态码与上游消息（classifyFailure 归为 transient）");
    const errNoKey = await searchSpecStream("q", 5, "").catch((e) => e);
    assert(/requires SPECSTREAM_API_KEY/.test(errNoKey?.message ?? ""), "无 key 直接报错，不发请求");
  } finally {
    globalThis.fetch = realFetch;
  }
}


console.log("");
// agy 自己跑一轮模型要几十秒，但它的单次超时不能超过整次搜索的总预算：
// 否则它一旦在链上就吃掉全部预算，排在后面的引擎一个都跑不到。
section("G. 超时预算");
{
  const agy = fs.readFileSync(new URL("../lib/agy.js", import.meta.url), "utf8");
  const m = agy.match(/const RUN_TIMEOUT_MS = ([\d_]+);/);
  assert(m !== null, "agy 声明了 RUN_TIMEOUT_MS");
  const agyMs = Number(m[1].replace(/_/g, ""));
  const budget = Number(
    (fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8")
      .match(/const SEARCH_BUDGET_MS = (\d+);/) ?? [])[1],
  );
  assert(Number.isFinite(budget) && budget > 0, "整次搜索有总预算");
  assert(agyMs <= budget, `agy 单次超时 ${agyMs}ms 不超过总预算 ${budget}ms`);
}

if (failures.length === 0) {
  console.log(`OK: ${pass} assertions passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const f of failures) console.log("  - " + f);
  process.exitCode = 1;
}
