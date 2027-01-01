// #106: an allowedEngines whitelist narrows the engine set without teaching
// every downstream consumer about it.
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const {
  ALL_ENGINES,
  Config,
  DEFAULT_ALLOWED_ENGINES,
  buildBuiltinPromptBlocks,
  effectiveDisabledEngines,
  enabledEngines,
  normalizeAllowedEngines,
  routeEngines,
} = await import(new URL("lib/index.js", root));

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("allowed entries are normalised like the disabled ones", () => {
  assert.deepEqual(normalizeAllowedEngines(["exa", "exa", "nope", 7, null]), ["exa"]);
  assert.deepEqual(normalizeAllowedEngines(undefined), []);
  assert.deepEqual(normalizeAllowedEngines("exa"), []);
});

check("allowlist is the only enabled set; legacy blacklist derives it", () => {
  // 空配置 = 这台机器还没配置过：用首次安装的默认白名单，不是全开。
  assert.deepEqual(effectiveDisabledEngines({}), ALL_ENGINES.filter((id) => !DEFAULT_ALLOWED_ENGINES.includes(id)));

  // 写过 disabledEngines 就说明配置过，老路径照旧：黑名单之外全开。
  assert.deepEqual(effectiveDisabledEngines({ disabledEngines: ["ddg"] }), ["ddg"]);
  assert.deepEqual(effectiveDisabledEngines({ allowedEngines: [] }), ALL_ENGINES.filter((id) => !DEFAULT_ALLOWED_ENGINES.includes(id)));

  // 显式白名单优先于默认值。
  assert.deepEqual(effectiveDisabledEngines({ allowedEngines: [...ALL_ENGINES] }), []);
});

check("a whitelist disables every other engine, including future ones", () => {
  const disabled = effectiveDisabledEngines({ allowedEngines: ["exa"] });
  assert.equal(disabled.length, ALL_ENGINES.length - 1);
  assert.equal(disabled.includes("exa"), false);
  for (const id of ALL_ENGINES) {
    if (id !== "exa") assert.equal(disabled.includes(id), true, id);
  }
});

check("disabledEngines no longer subtracts from an explicit whitelist", () => {
  const disabled = effectiveDisabledEngines({ allowedEngines: ["exa"], disabledEngines: ["tavily"] });
  assert.equal(disabled.includes("exa"), false);
  assert.equal(disabled.length, ALL_ENGINES.length - 1);
  assert.equal(disabled.includes("tavily"), true);
});

check("a typo-only whitelist behaves like no whitelist instead of killing search", () => {
  assert.deepEqual(effectiveDisabledEngines({ allowedEngines: ["exaa"] }), []);
});

check("the whitelist narrows the chain and never extends it", () => {
  // 白名单是许可，不是成员：它只能把链上的引擎剔除，不能把链外的加进来。
  const onlyExa = enabledEngines(effectiveDisabledEngines({ allowedEngines: ["exa"] }), [], ["exa"]);
  assert.deepEqual(onlyExa, ["exa"], "exa is on the chain by default, so it survives");

  const serp = enabledEngines(effectiveDisabledEngines({ allowedEngines: ["baidu-html"] }), [], ["baidu-html"]);
  assert.deepEqual(serp, [], "the switch is off, so allowing it does not put it on the chain");

  const paid = enabledEngines(effectiveDisabledEngines({ allowedEngines: ["metaso"] }), [], ["metaso"]);
  assert.deepEqual(paid, [], "same for a billed explicit-only engine");

  // 开关打开 + 白名单允许 -> 才会出现在链上。
  const bothOn = enabledEngines(effectiveDisabledEngines({ allowedEngines: ["baidu-html"] }), [], ["baidu-html"], ["baidu-html"]);
  assert.deepEqual(bothOn, ["baidu-html"], "switch on and whitelisted means it runs");

  const baseline = enabledEngines([], [], []);
  assert.equal(baseline.includes("metaso"), false);
});

check("auto routing stays inside the chain for normal, SERP and explicit-only engines", () => {
  // 白名单只做许可：它能把链上的引擎剔除，不能把链外（开关关着）的加进来。
  assert.deepEqual(routeEngines("deepseek harness", { disabledEngines: effectiveDisabledEngines({ allowedEngines: ["exa"] }), allowedEngines: ["exa"] }), ["exa"]);

  // baidu-html 默认开关是关的，所以即便白名单允许也不参与。
  assert.deepEqual(routeEngines("电影 2026", { disabledEngines: effectiveDisabledEngines({ allowedEngines: ["baidu-html"] }), allowedEngines: ["baidu-html"] }), []);
  assert.deepEqual(routeEngines("deepseek harness", { disabledEngines: effectiveDisabledEngines({ allowedEngines: ["metaso"] }), allowedEngines: ["metaso"] }), []);

  // 开关打开 + 白名单允许 -> 才路由得到。
  assert.deepEqual(
    routeEngines("deepseek harness", { disabledEngines: [], allowedEngines: ["metaso"], fallbackOrder: ["metaso"], chainEnabled: ["metaso"] }),
    ["metaso"],
  );
});

check("the built-in prompt lists only allowed engines without preferred mode", () => {
  const blocks = buildBuiltinPromptBlocks({ provider: "exa", enginePromptMode: "full", allowedEngines: ["exa"] });
  const [line] = blocks.state.en.split("\n");
  assert.equal(line, "Enabled engines: exa.");
  assert.equal(blocks.state.en.includes("Current mode"), false);
  assert.equal(blocks.state.en.includes("tavily"), false);
  const zh = buildBuiltinPromptBlocks({ provider: "auto", enginePromptMode: "full", allowedEngines: ["exa"] }).state.zh;
  assert.match(zh, /^已启用引擎：exa。/);
  assert.equal(zh.includes("tavily"), false);
});

check("the schema keeps an empty default as the legacy migration signal", () => {
  assert.deepEqual(Config({}).allowedEngines.get(), []);
  assert.deepEqual(Config({ allowedEngines: ["exa"] }).allowedEngines.get(), ["exa"]);
  assert.deepEqual(Config({ engineAccessPolicy: { exa: "authOnly" } }).engineAccessPolicy.get(), { exa: "authOnly" });
});

// 诊断（doctor）要回答「哪些引擎现在是活的」，不是「插件认识哪些引擎」。
// 曾经用 fallbackOrder ∪ allowedEngines，而 fallbackOrder 是固定全量清单，
// 于是免 key 用户首装就看到二十几行「缺凭据」——那些开关是关的，一次都不跑。
check("the doctor lists the live engines, not the whole catalog", () => {
  const source = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  assert.ok(
    source.includes("for (const id of enabledEngines("),
    "the doctor iterates the enabled set",
  );
  assert.equal(
    source.includes("for (const id of [...new Set([...normalizeFallbackOrder(cfg.fallbackOrder), ...normalizeAllowedEngines(cfg.allowedEngines)])])"),
    false,
    "it no longer unions the fixed catalog with the whitelist",
  );
});

console.log(`OK: ${checks} allowed-engines checks passed`);
