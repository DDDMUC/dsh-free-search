// #197：抓取层（web_fetch / research）得有自己的代理入口。
//
// 这条路径用 node:http(s) 的 CONNECT 隧道，看不到搜索链的 undici dispatcher，
// 所以 searchProxy 一直是「配了也没用」。这里钉住三件事：
//   1. 设置项存在，且「沿用搜索代理」默认关（不改动别人既有的部署）
//   2. 取值顺序：fetchProxy > 沿用 searchProxy > 空（交给环境变量）
//   3. 三个入口都把它写进活动值，否则冷进程下又退回直连
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8").replace(/\r\n/g, "\n");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8").replace(/\r\n/g, "\n");
const { effectiveFetchProxy } = await import(new URL("lib/index.js", root));

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("both settings exist and the inheritance is off by default", () => {
  assert.match(index, /fetchProxy: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(index, /fetchUsesSearchProxy: z\.boolean\(\)\.default\(false\)\.volatile\(\)/);
});

check("an explicit fetchProxy wins, and nothing else touches the env fallback", () => {
  assert.equal(effectiveFetchProxy({ fetchProxy: "http://p:1", searchProxy: "http://s:2" }), "http://p:1");
  assert.equal(effectiveFetchProxy({ fetchProxy: "  http://p:1  ", searchProxy: "" }), "http://p:1");
});

check("reuse is opt-in: searchProxy alone does not leak into fetching", () => {
  // 默认关 —— 搜索走代理、抓取直连是合法部署，不能替用户改。
  assert.equal(effectiveFetchProxy({ searchProxy: "http://s:2" }), "");
  assert.equal(effectiveFetchProxy({ searchProxy: "http://s:2", fetchUsesSearchProxy: false }), "");
  assert.equal(effectiveFetchProxy({}), "");
  assert.equal(effectiveFetchProxy(undefined), "");
});

check("turning the switch on hands searchProxy to the fetch layer", () => {
  assert.equal(effectiveFetchProxy({ searchProxy: "http://s:2", fetchUsesSearchProxy: true }), "http://s:2");
  // 显式值仍然优先
  assert.equal(
    effectiveFetchProxy({ fetchProxy: "http://p:1", searchProxy: "http://s:2", fetchUsesSearchProxy: true }),
    "http://p:1"
  );
});

check("the resolved value is what the fetch layer actually receives", async () => {
  const { setConfiguredFetchProxy, getConfiguredFetchProxy } = await import(new URL("lib/proxy.js", root));
  setConfiguredFetchProxy(effectiveFetchProxy({ fetchProxy: "http://p:1", searchProxy: "http://s:2" }));
  assert.equal(getConfiguredFetchProxy(), "http://p:1");
  setConfiguredFetchProxy(effectiveFetchProxy({ searchProxy: "http://s:2", fetchUsesSearchProxy: true }));
  assert.equal(getConfiguredFetchProxy(), "http://s:2");
  setConfiguredFetchProxy(effectiveFetchProxy({ searchProxy: "http://s:2" }));
  assert.equal(getConfiguredFetchProxy(), "", "off means the env vars decide, not searchProxy");
});

check("every entry point that bypasses searchOnce sets the fetch proxy too", () => {
  // 三个入口：searchOnce、runEngineTest（免费测试 / 多搜索 / 设置页「测试引擎」）、
  // runMultiSearchOnce（multi_search 工具直连）。它们共用 applyActiveSearchContext；
  // 少调一处，那条路径就无声退回直连。
  const flat = index.replace(/[ \t]+/g, " ");
  const helperAt = flat.indexOf("function applyActiveSearchContext(cfg)");
  assert.ok(helperAt >= 0, "the shared active-context helper exists");
  const helper = flat.slice(helperAt, helperAt + 420);
  assert.match(helper, /setActiveBlockedDomains\(cfg\.blockedDomains\);/);
  assert.match(helper, /setActiveSearchProxy\(cfg\.searchProxy\);/);
  const at = helper.indexOf("setActiveSearchProxy(cfg.searchProxy);");
  assert.ok(at >= 0, "missing search proxy write");
  // 搜索代理与抓取代理必须成对写入（#155 / #197）
  assert.ok(
    helper.slice(at, at + 220).includes("setConfiguredFetchProxy(effectiveFetchProxy(cfg));"),
    "setActiveSearchProxy(cfg.searchProxy); must be followed by setConfiguredFetchProxy(effectiveFetchProxy(cfg));"
  );
  assert.match(helper, /(?:activitySetPersistEnabled|setPersistEnabled)\(effectiveActivityPersist\(cfg\)\)/);
  // 三个入口都必须调用它（searchOnce / runEngineTest 传 cfg，multi 传 current()）
  assert.equal((flat.match(/\bapplyActiveSearchContext\((?:cfg|current\(\))\);/g) ?? []).length, 3, "three call sites");
  assert.equal((flat.match(/setConfiguredFetchProxy\(effectiveFetchProxy\(/g) ?? []).length, 1, "fetch proxy is wired in one shared place");
});

check("the settings card round-trips both keys", () => {
  assert.match(client, /const \[fetchProxy, setFetchProxy\] = react\.useState\(""\)/);
  assert.match(client, /const \[fetchUsesSearchProxy, setFetchUsesSearchProxy\] = react\.useState\(false\)/);
  assert.match(client, /setFetchProxy\(String\(v\.fetchProxy \?\? ""\)\)/);
  assert.match(client, /setFetchUsesSearchProxy\(v\.fetchUsesSearchProxy === true\)/);
  assert.match(client, /path: \["fetchProxy"\], value: String\(fetchProxy \?\? ""\)\.trim\(\)/);
  assert.match(client, /path: \["fetchUsesSearchProxy"\], value: fetchUsesSearchProxy === true/);
  // 两个控件都要真的画出来
  assert.match(client, /value: fetchProxy,/);
  assert.match(client, /checked: fetchUsesSearchProxy,/);
});

check("the card explains that socks5 is refused, not ignored", () => {
  assert.match(client, /抓取层走的是 CONNECT 隧道，没有 SOCKS 客户端/);
  assert.match(client, /The fetch tiers use a CONNECT tunnel with no SOCKS client/);
});

console.log(`OK: ${checks} fetch-proxy config checks passed`);
