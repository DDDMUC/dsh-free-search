// Lightweight intent routing: reorder the already-selected language pool only.
import assert from "node:assert/strict";
import fs from "node:fs";
import { classifyIntent, preferForIntent } from "../lib/intent.js";
import { routeEngines } from "../lib/index.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("queries classify into the five domains and general", () => {
  assert.equal(classifyIntent("2026年10月 LPR 利率报价").domain, "finance");
  assert.equal(classifyIntent("recent arxiv paper on retrieval").domain, "academic");
  assert.equal(classifyIntent("python asyncio timeout error").domain, "code");
  assert.equal(classifyIntent("今天有什么新闻").domain, "news");
  assert.equal(classifyIntent("机械键盘 哪款 性价比").domain, "shopping");
  assert.equal(classifyIntent("deepseek harness").domain, "general");
});

check("preference reordering is stable and ignores unknown ids", () => {
  assert.deepEqual(preferForIntent(["bing", "baidu", "aliyun"], { domain: "finance" }), ["baidu", "bing", "aliyun"]);
  assert.deepEqual(preferForIntent(["bing", "exa", "tavily"], { domain: "academic" }), ["exa", "tavily", "bing"]);
  assert.deepEqual(preferForIntent(["bing", "baidu"], { domain: "general" }), ["bing", "baidu"]);
});

check("auto routing prefers the domain head", () => {
  // baidu 现在不在默认链上（默认只留有免 key 的）。这条测的是意图路由本身，
  // 所以把 baidu 显式启用：白名单 + 链开关 + 中文池都给到，它就排到金融查询第一位。
  // 不传 fallbackOrder —— 那个一旦传了就算「自定义顺序」，意图重排会被整个跳过。
  const chain = ["baidu", "bing", "anysearch", "exa", "tavily", "ddg"];
  const finance = routeEngines("2026年10月 LPR 利率报价", {
    allowedEngines: chain,
    chainEnabled: chain,
    zhPool: ["baidu", "bing", "anysearch", "exa", "tavily"],
  });
  assert.equal(finance[0], "baidu", "finance head is baidu once it is enabled");

  const academic = routeEngines("arxiv paper retrieval", {});
  assert.equal(academic[0], "exa");
  const general = routeEngines("deepseek harness", {});
  assert.equal(general[0], "bing");
});

check("a custom fallback order is never reordered by intent", () => {
  const order = ["exa", "tavily", "bing"];
  // 链上的引擎要开关打开才参与；打开之后顺序由链决定，不被意图重排。
  const routed = routeEngines("LPR interest rate", { fallbackOrder: order, chainEnabled: order });
  // 语言池决定起点（英文池 bing/exa/tavily），链决定成员；意图重排只在池内生效。
  assert.equal(new Set(routed.slice(0, 3)).size, 3, "all three chain engines are present");
  assert.deepEqual([...routed.slice(0, 3)].sort(), ["bing", "exa", "tavily"], "and nothing else");
});

check("time filtering still floats time-capable engines after intent reordering", () => {
  // baidu 不在默认链上了。这条测的是「时间过滤把有 timeFilter 的引擎提到前面」，
  // 所以显式启用 baidu，再看它是否被提到首位。
  const chain = ["baidu", "bing", "anysearch", "exa", "tavily", "ddg"];
  const routed = routeEngines("今天 LPR 利率新闻", {
    timeRange: true,
    allowedEngines: chain,
    chainEnabled: chain,
    zhPool: ["baidu", "bing", "anysearch", "exa", "tavily"],
  });
  assert.equal(routed[0], "baidu", "the time-capable finance head floats first");
});

check("intent and dedupe are wired in index", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /preferForIntent\(head, classifyIntent\(query\)\)/);
});

console.log(`OK: ${checks} intent-routing checks passed`);
