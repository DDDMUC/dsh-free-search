// HTML SERP 引擎（5 个）的纯函数断言：不需要 key、不发起网络请求、不依赖测试框架。
//
// 运行（Node >= 20）：
//   node tools/assert-serp-engines.mjs
//
// 与 tools/assert-engines.mjs 互补：那个测 API 引擎与路由，这个测 lib/serp_engines.js
// 本身，以及它在 lib/index.js 里的四处注册点（ALL_ENGINES / TIME_ENGINES /
// normalizeFallbackOrder / routeEngines）。index.js 需要宿主依赖，解析不到时自动 SKIP
// 集成段（clone 后 `npm install` 即可全跑）。
//
// 全部通过输出 `OK: N assertions passed` 并以 0 退出；任何失败以 1 退出并列失败项。
import {
  BLOCK_MARKERS,
  SERP_ENGINE_IDS,
  SERP_ENGINES,
  SERP_FAMILY,
  SERP_TIME_ENGINES,
  decodeEntities,
  findSerpEngine,
  isSerpEngine,
  searchSerpEngine,
  stripTags,
} from "../lib/serp_engines.js";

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
const same = (actual, expected, name) =>
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${name}（实际 ${JSON.stringify(actual)}）`);
const section = (t) => console.log("\n== " + t + " ==");

const EXPECTED_IDS = [
  "baidu-html",
  "so360",
  "so360-baike",
  "so360-image",
  "so360-news",
  "sogou",
  "wechat",
  "toutiao",
];

// ---------- A. 注册表不变式 ----------
section("A. SERP 注册表");
same(SERP_ENGINE_IDS, EXPECTED_IDS, "8 个 HTML 引擎，顺序固定（设置页顺序即此顺序）");
same(SERP_ENGINES.map((engine) => engine.id), EXPECTED_IDS, "SERP_ENGINES 与 SERP_ENGINE_IDS 一一对应");
assert(new Set(SERP_ENGINE_IDS).size === SERP_ENGINE_IDS.length, "id 无重复");
same([...SERP_FAMILY].sort(), [...EXPECTED_IDS].sort(), "SERP_FAMILY 覆盖全部 8 个 id");
assert(
  SERP_ENGINES.every(
    (engine) =>
      typeof engine.label === "string" &&
      engine.label.length > 0 &&
      ["cn", "global"].includes(engine.region) &&
      typeof engine.url === "function" &&
      typeof engine.parse === "function"
  ),
  "每个引擎都有 label / region / url() / parse()"
);
assert(
  SERP_ENGINES.every((engine) => /^https:\/\//.test(engine.url("测试 query"))),
  "url() 一律返回 https 绝对地址"
);
assert(isSerpEngine("baidu-html") && isSerpEngine("toutiao"), "isSerpEngine 认得家族成员");
assert(!isSerpEngine("baidu") && !isSerpEngine("bing") && !isSerpEngine("multi"), "isSerpEngine 不把 API 引擎当家族成员");
assert(findSerpEngine("nope") === undefined, "findSerpEngine 未知 id 返回 undefined");

// ---------- B. 时间过滤元数据 ----------
section("B. 时间过滤");
same(SERP_TIME_ENGINES, ["so360", "sogou"], "仅 2 个引擎声明时间过滤");
assert(
  SERP_TIME_ENGINES.every((id) => ["bing", "ddg", "google", "generic"].includes(findSerpEngine(id).timeFilter)),
  "声明时间过滤的引擎都有合法 timeFilter"
);
assert(
  SERP_ENGINE_IDS.filter((id) => !SERP_TIME_ENGINES.includes(id)).every((id) => findSerpEngine(id).timeFilter === undefined),
  "未声明的引擎不带 timeFilter（避免给不支持的站点乱加参数）"
);

// ---------- C. 与 index.js 的集成（缺宿主依赖时 SKIP） ----------
section("C. index.js 集成");
let host = null;
try {
  host = await import("../lib/index.js");
} catch (error) {
  console.log("  SKIP 无法解析宿主依赖（" + String(error.message).split("\n")[0] + "）——在 clone + npm install 的仓库内可全跑");
}
if (host !== null) {
  const { ALL_ENGINES, normalizeFallbackOrder, routeEngines, enabledEngines } = host;
  const { ENGINE_REGISTRY } = await import("../lib/engine_meta.js");
  assert(ALL_ENGINES.length === ENGINE_REGISTRY.length, `ALL_ENGINES 与 ENGINE_REGISTRY 一致（实际 ${ALL_ENGINES.length} vs ${ENGINE_REGISTRY.length}）`);
  assert(new Set(ALL_ENGINES).size === ALL_ENGINES.length, "ALL_ENGINES 合并后无重复 id");
  assert(EXPECTED_IDS.every((id) => ALL_ENGINES.includes(id)), "家族全部并入 ALL_ENGINES");
  assert(!EXPECTED_IDS.includes("baidu"), "HTML 版百度改名为 baidu-html，不与 API 版 baidu 撞 id");

  // 清单包含全部引擎（含 HTML 家族），但默认开关只开默认链那 31 个。
  const catalog = normalizeFallbackOrder([]);
  assert(catalog.length === ALL_ENGINES.length, "清单列出全部引擎");
  assert(catalog[0] === "exa", "默认回退顺序仍以 exa 开头（未破坏既有优先级）");
  const onChain = enabledEngines([], [], []);
  assert(onChain.every((id) => !SERP_FAMILY.has(id)), "HTML 家族默认不进回退链");

  const zhAuto = routeEngines("可转债 套利", {});
  assert(zhAuto.every((id) => !SERP_FAMILY.has(id)), "auto 路由默认不带 HTML 家族");
  // 语言池只决定起点，不能把链外的引擎拉进来。
  const zhWithSerp = routeEngines("可转债 套利", { zhPool: ["bing", "sogou"] });
  assert(!zhWithSerp.includes("sogou"), "pool alone does not pull a SERP engine in");
  const onlySerp = routeEngines("可转债 套利", { zhPool: ["wechat", "toutiao"] });
  assert(!onlySerp.includes("wechat") && !onlySerp.includes("toutiao"), "a SERP-only pool still pulls nothing");
  const chained = routeEngines("可转债 套利", { zhPool: ["bing", "sogou"], fallbackOrder: ["bing", "sogou"], chainEnabled: ["bing", "sogou"] });
  assert(chained.includes("sogou"), "with the switch on it takes part");
}

// ---------- D. 解析器（内联 fixture，离线） ----------
section("D. 解析器");
const parse = (id, html) => findSerpEngine(id).parse(html);

const baidu = parse(
  "baidu-html",
  '<div class="result c-container"><h3><a href="https://example.com/a">标题一</a></h3><div class="content-right">摘要一</div></div>'
);
same(baidu, [{ title: "标题一", url: "https://example.com/a", snippet: "摘要一" }], "baidu-html 取 mu / h3 / content-right");

const sogou = parse("sogou", '<div class="vrwrap"><h3><a href="https://mp.weixin.qq.com/s?x=1">搜狗标题</a></h3></div>');
same(sogou, [{ title: "搜狗标题", url: "https://mp.weixin.qq.com/s?x=1", snippet: "" }], "sogou 按 vrwrap 切块");

const wechat = parse("wechat", '<li id="sogou_vr_11002601_box_0"><h3><a href="/link?url=ABC&token=1">公众号标题</a></h3></li>');
same(
  wechat,
  [{ title: "公众号标题", url: "https://weixin.sogou.com/link?url=ABC&token=1", snippet: "" }],
  "wechat 认 sogou_vr_11002601_box 块 + 相对签名链补全"
);

const toutiao = parse("toutiao", '{"title":"头条标题","article_url":"https://toutiao.com/group/123456/?upstream_biz=search"}');
same(toutiao, [{ title: "头条标题", url: "https://www.toutiao.com/group/123456/", snippet: "" }], "toutiao 从内嵌 JSON 取 title + article_url");

same(parse("so360", "<html></html>"), [], "无结果时返回空数组（由 index.js 决定是否重试）");

// 360 衍生引擎（百科 / 图片 / 新闻）：URL 形状与解析边界
assert(findSerpEngine("so360-baike").url("猫").startsWith("https://baike.so.com/search/?"), "so360-baike 指向 baike.so.com/search/");
assert(findSerpEngine("so360-news").url("科技").startsWith("https://news.so.com/ns?"), "so360-news 指向 news.so.com/ns");
const imageUrl = findSerpEngine("so360-image").url("猫");
assert(imageUrl.startsWith("https://image.so.com/j?") && /[?&]sn=0\b/.test(imageUrl) && !/[?&]pn=/.test(imageUrl), "so360-image 用 sn=0 且不带 pn（pn=0 只回 1 条）");

const baikeHtml = '<a href="https://baike.so.com/doc/search?word={query}&src={src}">搜索模板</a>'
  + '<li class="res-list"><h3 class="res-title"><a href="https://baike.so.com/doc/123-456.html">示例词条_360百科</a></h3>'
  + '<p class="res-desc">正文<b>摘要</b><br><cite>https://baike.so.com/doc/123-456.html 2026-01-01</cite></p></li>';
const baikeParsed = parse("so360-baike", baikeHtml);
assert(baikeParsed.length === 1, `so360-baike 只取真词条、过滤 /doc/search 模板（实际 ${baikeParsed.length}）`);
assert(baikeParsed[0]?.url === "https://baike.so.com/doc/123-456.html" && baikeParsed[0]?.title === "示例词条", "so360-baike 取直链并去掉 _360百科 后缀");
assert(!/cite|2026-01-01/.test(baikeParsed[0]?.snippet ?? ""), "so360-baike 摘要不含 cite 尾巴");

const imageJson = JSON.stringify({ list: [
  { title: "图一 &quot;引号&quot;", img: "https://img.example.com/a.jpg", link: "https://site.example/post/1", width: "800", height: "600", imgsize: "12KB", imgtype: "jpg", site: "site.example" },
  { title: "图二（同一来源页）", img: "https://img.example.com/b.jpg", link: "https://site.example/post/1", width: "400", height: "300", imgtype: "png", site: "site.example" },
  { title: "只有来源页", link: "https://site.example/other", site: "site.example" },
] });
const imageParsed = parse("so360-image", imageJson);
assert(imageParsed.length === 3, "so360-image 同一来源页的不同原图不会被合并");
assert(imageParsed[0]?.url === "https://img.example.com/a.jpg" && imageParsed[0]?.title === '图一 "引号"', "so360-image 取原图直链并解码实体");
assert(/800×600/.test(imageParsed[0]?.snippet ?? "") && /来源 site\.example/.test(imageParsed[0]?.snippet ?? ""), "so360-image 摘要带尺寸与来源站点");
let imageParseThrew = false;
try { parse("so360-image", "not json"); } catch { imageParseThrew = true; }
assert(imageParseThrew, "so360-image 非法 JSON 抛错交由上层判 invalid-response");

const newsHtml = '<li class="full-txt res-list pure-txt" data-from="news" data-url="https://example.com/news/1"><h3 class="g-title"><div class="g-title-inner"><div class="g-txt-inner g-ellipsis">标题 <em>DeepSeek</em> 新闻</div></div></h3><p class="summary g-ellipsis3">摘要正文</p></li>'
  + '<li class="res-list full-txtwemedia"><h3><a href="https://www.so.com/link?m=internal" title="内部跳转壳不用"></a><a href="https://other.example.com/a">备用直链</a></h3><div class="g-txt-inner">第二条新闻标题</div></li>';
const newsParsed = parse("so360-news", newsHtml);
assert(newsParsed.length === 2, `so360-news 解析两类块（实际 ${newsParsed.length}）`);
assert(newsParsed[0]?.url === "https://example.com/news/1" && newsParsed[0]?.title === "标题 DeepSeek 新闻", "so360-news 优先 data-url 并从 g-txt-inner 取标题");
assert(newsParsed[1]?.url === "https://other.example.com/a", "so360-news 拒绝 so.com 内部链接并回退外部源站 href");

// ---------- E. 反爬识别与文本清洗 ----------
section("E. 反爬与清洗");
assert(BLOCK_MARKERS.some((re) => re.test("请输入验证码后继续访问")), "识别中文验证码墙");
assert(BLOCK_MARKERS.some((re) => re.test("Our systems have detected unusual traffic")), "识别英文反爬墙");
assert(!BLOCK_MARKERS.some((re) => re.test("可转债 套利 策略 研究")), "正常查询结果页不误判");
same(stripTags("<b>粗</b> 体"), "粗 体", "stripTags 去标签保留文本");
same(decodeEntities("&amp;&lt;&#39;&quot;&nbsp;x"), "&<'\" x", "decodeEntities 解码实体与 &nbsp;");

// ---------- F. 失败语义 ----------
section("F. 失败语义");
await searchSerpEngine("nope", "x", {}).then(
  () => assert(false, "未知引擎应抛错"),
  (error) => assert(/unknown serp engine/.test(error.message), "未知引擎抛 unknown serp engine（便于定位拼写错误）")
);

// ---------- 汇总 ----------
console.log("");
if (failures.length > 0) {
  console.log(`FAILED: ${failures.length} assertion(s)`);
  for (const name of failures) console.log("  - " + name);
  process.exit(1);
}
console.log(`OK: ${pass} assertions passed`);
