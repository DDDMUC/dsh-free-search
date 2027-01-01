// The prompt must not claim billed engines are "explicit only" once the user
// let them into a pool, and Multi's listed pool must match what actually runs.
import assert from "node:assert/strict";

const root = new URL("..", import.meta.url);
const { buildBuiltinPromptBlocks } = await import(new URL("lib/index.js", root));

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

// The billed engine must be enabled (allowlisted) for the prompt to mention it.
const blocks = (cfg) =>
  buildBuiltinPromptBlocks({
    provider: "auto",
    enginePromptMode: "full",
    allowedEngines: ["metaso", "bing"],
    zhPool: ["metaso", "bing"],
    enPool: ["bing"],
    ...cfg,
  });

// Line 2 of the state block is the pool description for Multi.
const multiPoolLine = (state) => String(state).split("\n")[1] ?? "";

check("off announces nothing when the billed engine is switched off", () => {
  // openai 被白名单允许，但回退链上的开关没开，自动搜索到不了它，提示词不该提它。
  const state = blocks({ poolPolicy: "off", chainEnabled: ["bing"] }).state.en;
  assert.equal(/Model-based search engines/.test(state), false, "nothing to announce when it cannot run");
  assert.equal(/run only when explicitly selected/.test(state), false, "the old wording overstates the rule");
});

check("a billed engine on the chain is announced with the chain rule", () => {
  const state = blocks({ poolPolicy: "off", fallbackOrder: ["bing", "metaso"], chainEnabled: ["bing", "metaso"] }).state.en;
  assert.match(state, /only reach them when the user turns them on in the fallback list/);
});

check("auto rewrites the sentence instead of contradicting itself", () => {
  const state = blocks({ poolPolicy: "auto", fallbackOrder: ["bing", "metaso"], chainEnabled: ["bing", "metaso"] }).state.en;
  assert.equal(/run only when explicitly selected/.test(state), false, "old sentence must be gone");
  assert.match(state, /allowed into the language pools/);
  assert.match(state, /at most one per search, one charge/);
});

check("multi widens the wording to concurrent charges", () => {
  const state = blocks({ poolPolicy: "multi", fallbackOrder: ["bing", "metaso"], chainEnabled: ["bing", "metaso"] }).state.en;
  assert.match(state, /one charge per engine per search/);
});

check("pool prompt stays stable across provider=multi vs bing while reflecting poolPolicy", () => {
  const withMulti = buildBuiltinPromptBlocks({
    provider: "multi",
    enginePromptMode: "full",
    poolPolicy: "multi",
    allowedEngines: ["metaso", "bing"],
    fallbackOrder: ["bing", "metaso"],
    chainEnabled: ["bing", "metaso"],
  }).state.en;
  const withBing = buildBuiltinPromptBlocks({
    provider: "bing",
    enginePromptMode: "full",
    poolPolicy: "multi",
    allowedEngines: ["metaso", "bing"],
    fallbackOrder: ["bing", "metaso"],
    chainEnabled: ["bing", "metaso"],
  }).state.en;
  assert.equal(withMulti, withBing);
  assert.match(withMulti, /one charge per engine per search/);
  assert.equal(withMulti.includes("Multi Search runs"), false);
});

check("the Chinese copy describes the same rule", () => {
  const on = blocks({ poolPolicy: "auto", fallbackOrder: ["bing", "metaso"], chainEnabled: ["bing", "metaso"] }).state.zh;
  // 文案说：池决定起点，但引擎还要在回退链里打开才会跑。
  assert.match(on, /全局回退优先级/, "the Chinese copy points at the fallback list");
  assert.equal(/仅在显式指定时调用/.test(on), false, "no claim that the pool alone is enough");
});

console.log(`OK: ${checks} pool prompt checks passed`);
