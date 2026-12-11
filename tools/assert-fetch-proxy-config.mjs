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

check("every entry point that bypasses searchOnce sets the fetch proxy too", () => {  // 三个入口：runEngineTest（免费测试 / 多搜索 / 设置页「测试引擎」）、
  // runMultiSearch、以及冷启动那次。少一处，那条路径就无声退回直连。
  const flat = index.replace(/[ \t]+/g, " ");
  const pairs = [
    ["setActiveSearchProxy(cfg.searchProxy);", "setConfiguredFetchProxy(effectiveFetchProxy(cfg));"],
    ["setActiveSearchProxy(current().searchProxy);", "setConfiguredFetchProxy(effectiveFetchProxy(current()));"],
  ];
  for (const [search, fetch] of pairs) {
    const at = flat.indexOf(search);
    assert.ok(at >= 0, "missing " + search);
    // 紧跟其后（中间只允许注释行）
    const tail = flat.slice(at, at + search.length + 240);
    assert.ok(tail.includes(fetch), `${search} must be followed by ${fetch}`);
  }
  assert.equal((flat.match(/setConfiguredFetchProxy\(effectiveFetchProxy\(/g) ?? []).length, 3, "three call sites");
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
