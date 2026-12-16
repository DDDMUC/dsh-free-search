// 「全局回退优先级」是一张固定清单：全部引擎都在里面，成员不增不减。
// 顺序可调，开关决定某个引擎此刻是否进入回退链。
import assert from "node:assert/strict";

const root = new URL("..", import.meta.url);
const {
  ALL_ENGINES,
  DEFAULT_FALLBACK_ORDER,
  enabledEngines,
  hasCustomFallbackOrder,
  normalizeFallbackOrder,
  routeEngines,
} = await import(new URL("lib/index.js", root));
const { EXPLICIT_ONLY_ENGINES, DEFAULT_CHAIN_ENABLED, FALLBACK_CATALOG } = await import(new URL("lib/engine_meta.js", root));

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

await check("an empty order means the full catalog, with the default chain first", () => {
  const order = normalizeFallbackOrder([]);
  assert.equal(order.length, ALL_ENGINES.length, "the list holds every engine");
  assert.deepEqual(order.slice(0, DEFAULT_FALLBACK_ORDER.length), DEFAULT_FALLBACK_ORDER, "default chain keeps its order at the head");
  assert.equal(order[0], "exa");
  assert.equal(order.includes("baidu-html"), true, "HTML family is listed too; the switch keeps it off the chain");
});

await check("the switch, not the list, decides membership", () => {
  // 清单恒全量；开关默认只开默认链那 31 个。
  assert.equal(normalizeFallbackOrder([]).length, ALL_ENGINES.length);
  const onChain = enabledEngines([], [], []);
  assert.equal(onChain.length, DEFAULT_CHAIN_ENABLED.length, "only the default-on engines are on the chain");
  assert.equal(onChain.includes("baidu-html"), false);
  assert.equal(onChain.includes("metaso"), false);
  assert.equal(onChain.includes("exa"), true);
});

await check("a saved order keeps its head and the catalog fills the rest", () => {
  // 顺序是权威的，但成员不能少：没排到的补在后面。
  const a = normalizeFallbackOrder(["exa", "bing"]);
  assert.deepEqual(a.slice(0, 2), ["exa", "bing"]);
  assert.equal(a.length, ALL_ENGINES.length);

  const b = normalizeFallbackOrder(["bing", "exa", "bing"]);
  assert.deepEqual(b.slice(0, 2), ["bing", "exa"], "duplicates collapse");

  const c = normalizeFallbackOrder(["exa", "ghost", 7, null]);
  assert.equal(c[0], "exa");
  assert.equal(c.includes("ghost"), false, "unknown ids are dropped");
  assert.equal(c.length, ALL_ENGINES.length);
});

await check("reordering never loses an engine", () => {
  // 以前把引擎从链里删掉就真的没了；现在只有开关能移出链，清单永远完整。
  const order = normalizeFallbackOrder(["exa", "bing"]);
  assert.equal(order.includes("tavily"), true, "the catalog fills the tail");
  assert.equal(order.includes("ddg"), true);
  assert.equal(order.length, ALL_ENGINES.length);
});

await check("the list holds every engine in a fixed order that can be rearranged", () => {
  // 任何已保存的顺序都只是「顺序」：清单永远是全部引擎。
  for (const saved of [["sogou", "exa"], ["exa", "metaso"], ["specstream", "metaso"]]) {
    const order = normalizeFallbackOrder(saved);
    assert.deepEqual(order.slice(0, saved.length), saved, "the saved head is respected");
    assert.equal(order.length, ALL_ENGINES.length, "and the catalog is never shorter");
  }
});

await check("the switch decides whether a billed engine runs, not its presence in the list", () => {
  assert.equal(DEFAULT_FALLBACK_ORDER.includes("metaso"), false, "billed explicit-only engines are off the default chain");
  assert.equal(normalizeFallbackOrder(["exa", "metaso"]).includes("metaso"), true, "but they are always in the list");

  // 开关默认不开它们，所以自动搜索不会用到。
  assert.equal(enabledEngines([], ["exa", "metaso"], []).includes("metaso"), false);
  // 明确打开之后才会。
  assert.equal(enabledEngines([], ["exa", "metaso"], [], ["exa", "metaso"]).includes("metaso"), true);
});

await check("hasCustomFallbackOrder compares against the full catalog", () => {
  assert.equal(hasCustomFallbackOrder([]), false);
  assert.equal(hasCustomFallbackOrder(FALLBACK_CATALOG), false, "the default order is not custom");
  assert.equal(hasCustomFallbackOrder(["bing", ...FALLBACK_CATALOG.filter((id) => id !== "bing")]), true, "a rearranged list is custom");
});

await check("auto routing stays inside the chain", () => {
  const routed = routeEngines("deepseek harness", { fallbackOrder: ["exa", "bing"], chainEnabled: ["exa", "bing"] });
  assert.deepEqual(new Set(routed), new Set(["exa", "bing"]), "nothing outside the chain");
  assert.equal(routed.length, 2, "no duplicates");

  // 语言池决定起点顺序，链决定成员：英文池 bing/exa，所以 bing 先。
  assert.deepEqual(routed, ["bing", "exa"], "the pool decides the head");

  const zh = routeEngines("可转债 套利", { fallbackOrder: ["zhipu", "bing"], chainEnabled: ["zhipu", "bing"] });
  assert.deepEqual(new Set(zh), new Set(["zhipu", "bing"]));

  // 关掉的引擎不参与，哪怕它在池里。
  const off = routeEngines("deepseek harness", { fallbackOrder: ["exa", "bing"], chainEnabled: ["bing"] });
  assert.deepEqual(off, ["bing"], "the switch wins over the pool");
});

await check("the client mirrors the server catalog and wires the switch", async () => {
  const fs = await import("node:fs");
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

  const listed = client.match(/const DEFAULT_FALLBACK_ORDER = \[([^\]]+)\];/)?.[1] ?? "";
  const ids = [...listed.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids, DEFAULT_FALLBACK_ORDER, "client default order must equal the server's");

  // 清单是全量；开关决定成员；不能再增删成员。
  assert.match(client, /const FALLBACK_CATALOG/, "the client knows the full list");
  assert.match(client, /chainEnabled/, "and it tracks the switch");
  assert.match(client, /toggleChainEngine/, "the switch is wired");
  assert.match(client, /path: \["chainEnabled"\]/, "and it is saved");
  assert.doesNotMatch(client, /addFallbackEngine/, "no way to add a member");
  assert.doesNotMatch(client, /removeFallbackEngine/, "no way to remove a member");
});


// 扩展引擎装好之后必须和内置引擎一样能用：出现在清单里、开关默认开、
// 能被路由到；卸载后立刻消失，不留残影。
await check("an installed external engine joins the list and is on by default", async () => {
  const { setExternalEngines } = await import(new URL("lib/index.js", root));

  setExternalEngines([]);
  const before = normalizeFallbackOrder([]);
  assert.equal(before.length, FALLBACK_CATALOG.length, "nothing installed, nothing extra");

  setExternalEngines([{ id: "webz", label: { en: "Webz" }, time: true, requiresKey: [] }]);
  try {
    const chain = normalizeFallbackOrder([]);
    assert.equal(chain.length, FALLBACK_CATALOG.length + 1, "it appears in the list");
    assert.equal(chain[chain.length - 1], "webz", "at the end, where the catalog puts it");

    // 默认就在链上：装完即用，不用再找开关。
    assert.equal(enabledEngines([], [], []).includes("webz"), true, "switched on by default");

    // 旧配置里存着一份「不含 webz」的开关列表时，装完也要补进去，
    // 否则装完即用就断在这一步。
    const savedEnabled = DEFAULT_CHAIN_ENABLED.slice();
    const afterInstall = enabledEngines([], [], [], savedEnabled);
    assert.equal(afterInstall.includes("webz"), true, "an older saved switch list still picks it up");

    // 路由能到它。
    const routed = routeEngines("test", { fallbackOrder: chain, chainEnabled: chain });
    assert.equal(routed.includes("webz"), true, "auto can route to it");
  } finally {
    setExternalEngines([]);
  }

  // 卸载后不留残影。
  const after = normalizeFallbackOrder([]);
  assert.equal(after.length, FALLBACK_CATALOG.length, "uninstalling removes it from the list");
  assert.equal(after.includes("webz"), false);
  assert.equal(enabledEngines([], [], []).includes("webz"), false);
});
console.log(`OK: ${checks} fallback-order checks passed`);
