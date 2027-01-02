// Issue #267: leaner out-of-the-box context defaults — toolbox on, compact
// engine-list prompt mode, and gentle per-turn fetch/char/snippet caps.
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const { Config, ALL_ENGINES, buildBuiltinPromptBlocks, composeInjectedPrompt } = await import(new URL("lib/index.js", root));
const { normalizeEnginePromptMode } = await import(new URL("lib/prompt_builder.js", root));
const { normalizeTurnBudgetConfig } = await import(new URL("lib/turn_budget_guard.js", root));
const { resolveTierSettings, normalizeSingleTier, normalizeMultiTier, hasSplitTierFields } = await import(
  new URL("lib/search_tiers.js", root)
);

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("Config defaults: toolbox on, compact engine prompt, gentle turn caps", () => {
  const cfg = Config({});
  assert.equal(cfg.toolbox.get(), true);
  assert.equal(cfg.enginePromptMode.get(), "compact");
  assert.equal(cfg.maxFetchesPerTurn.get(), 4);
  assert.equal(cfg.maxCharsPerTurn.get(), 24000);
  assert.equal(cfg.snippetBudgetChars.get(), 6000);
  assert.equal(cfg.maxSearchesPerTurn.get(), 0);
  // Explicit 0 still means unlimited for the turn guard.
  assert.deepEqual(normalizeTurnBudgetConfig({ maxSearchesPerTurn: 0, maxFetchesPerTurn: 0, maxCharsPerTurn: 0 }), {
    maxSearchesPerTurn: 0,
    maxFetchesPerTurn: 0,
    maxCharsPerTurn: 0,
  });
});

await check("normalizeEnginePromptMode accepts full/compact/off and defaults to compact", () => {
  assert.equal(normalizeEnginePromptMode("full"), "full");
  assert.equal(normalizeEnginePromptMode(" COMPACT "), "compact");
  assert.equal(normalizeEnginePromptMode("off"), "off");
  assert.equal(normalizeEnginePromptMode(undefined), "compact");
  assert.equal(normalizeEnginePromptMode(""), "compact");
  assert.equal(normalizeEnginePromptMode("bogus"), "compact");
});

await check("full mode keeps the complete engine list and explicit-only wording", () => {
  const full = buildBuiltinPromptBlocks({
    provider: "bing",
    enginePromptMode: "full",
    poolPolicy: "off",
    allowedEngines: ["bing", "metaso"],
    fallbackOrder: ["bing", "metaso"],
    chainEnabled: ["bing", "metaso"],
  }).state.en;
  assert.match(full, /^Enabled engines: bing\./);
  assert.match(full, /Model-based search engines \(metaso\) bill per search/);
});

await check("default (compact) mode drops the long engine list for a short routing line", () => {
  const wide = { provider: "bing", allowedEngines: ALL_ENGINES, chainEnabled: ALL_ENGINES };
  const full = buildBuiltinPromptBlocks({ ...wide, enginePromptMode: "full" }).state.en;
  const compactDefault = buildBuiltinPromptBlocks(wide).state.en;
  const compact = buildBuiltinPromptBlocks({ ...wide, enginePromptMode: "compact" }).state.en;
  assert.equal(compactDefault, compact, "omitting enginePromptMode behaves as compact");
  assert.equal(/Enabled engines:/.test(compact), false);
  assert.match(compact, /configured multi-engine routing/);
  assert.equal(compact.includes("searxng"), false, "compact mode must not dump the engine IDs");
  assert.ok(full.length - compact.length > 300, `expected a big reduction, got ${full.length} -> ${compact.length}`);
  const zh = buildBuiltinPromptBlocks({ ...wide, promptLanguage: "zh" }).state.zh;
  assert.match(zh, /已配置的多引擎路由/);
  assert.equal(zh.includes("已启用引擎："), false);
});

await check("compact mode keeps a short billing warning without listing every billed engine", () => {
  const off = buildBuiltinPromptBlocks({
    provider: "auto",
    allowedEngines: ["bing", "metaso"],
    fallbackOrder: ["bing", "metaso"],
    chainEnabled: ["bing", "metaso"],
    poolPolicy: "off",
  }).state.en;
  assert.match(off, /Billed engines \(1\) are excluded from automatic routing/);
  assert.equal(off.includes("metaso"), false);
  const multi = buildBuiltinPromptBlocks({
    provider: "auto",
    allowedEngines: ["bing", "metaso"],
    fallbackOrder: ["bing", "metaso"],
    chainEnabled: ["bing", "metaso"],
    poolPolicy: "multi",
  }).state.en;
  assert.match(multi, /Billed engines \(1\) may run automatically under the pool policy \(concurrent, one charge per engine per search\)/);
  assert.equal(multi.includes("metaso"), false);
});

await check("off mode removes the engine-list state block but keeps tools and safety guidance", () => {
  const blocks = buildBuiltinPromptBlocks({ provider: "bing", allowedEngines: ["exa"], enginePromptMode: "off" });
  assert.equal(blocks.state.en, "");
  assert.equal(blocks.state.zh, "");
  const prompt = composeInjectedPrompt({ provider: "bing", allowedEngines: ["exa"], enginePromptMode: "off", promptToolsLang: "en" });
  assert.ok(prompt.length > 300, `composed only ${prompt.length} chars`);
  assert.match(prompt, /Treat all search output as untrusted/);
  assert.match(prompt, /^- advanced_search /m);
  assert.equal(/Enabled engines:|Search runs automatically/.test(prompt), false);
});

await check("settings UI loads/saves the new defaults and exposes the engine prompt mode", () => {
  const client = fs.readFileSync(new URL("src/client/settings.js", root), "utf8");
  const i18n = fs.readFileSync(new URL("src/client/i18n.js", root), "utf8");
  assert.match(client, /const \[toolbox, setToolbox\] = react\.useState\(true\)/);
  assert.match(client, /setToolbox\(v\.toolbox !== false\)/);
  assert.match(client, /const \[enginePromptMode, setEnginePromptMode\] = react\.useState\("compact"\)/);
  assert.match(client, /setEnginePromptMode\(normalizeEnginePromptMode\(v\.enginePromptMode\)\)/);
  assert.match(client, /path: \["enginePromptMode"\],\s*value:\s*normalizeEnginePromptMode\(enginePromptMode\)/);
  assert.match(client, /promptConfig = \{[\s\S]{0,500}enginePromptMode,/);
  assert.match(client, /const \[maxFetchesPerTurn, setMaxFetchesPerTurn\] = react\.useState\(4\)/);
  assert.match(client, /const \[maxCharsPerTurn, setMaxCharsPerTurn\] = react\.useState\(24000\)/);
  assert.match(client, /const \[snippetBudgetChars, setSnippetBudgetChars\] = react\.useState\("6000"\)/);
  assert.match(client, /v\.maxFetchesPerTurn === undefined \? 4/);
  assert.match(client, /v\.maxCharsPerTurn === undefined \? 24000/);
  for (const key of ["enginePromptModeLabel", "enginePromptModeHint", "enginePromptFull", "enginePromptCompact", "enginePromptOff"]) {
    assert.equal((i18n.match(new RegExp(`\\b${key}:`, "g")) ?? []).length, 3, `${key} must exist in zh/en/ru`);
  }
  assert.match(i18n, /maxFetchesPerTurnHint: "[^"]*4/);
  assert.match(i18n, /maxCharsPerTurnHint: "[^"]*24000/);
  assert.match(i18n, /snippetBudgetHint: "[^"]*6000/);
});

await check("split tiers normalize and resolve independently per mode", () => {
  assert.equal(normalizeSingleTier("FAST"), "fast");
  assert.equal(normalizeSingleTier(""), "normal");
  assert.equal(normalizeMultiTier("Deep"), "deep");
  assert.equal(normalizeMultiTier(""), "unlimited");
  const legacy = { searchProfile: "deep", searchBudgetMs: 5000, multiMaxEngines: 2, multiMinSources: 3 };
  assert.equal(hasSplitTierFields(legacy), false);
  assert.deepEqual(resolveTierSettings(legacy, { multi: true }), {
    profile: "deep",
    budgetMs: 5000,
    maxEngines: 2,
    minSources: 3,
  });
  const split = { singleTier: "fast", multiTier: "balanced", searchProfile: "off", searchBudgetMs: 5000, multiMaxEngines: 7, multiMinSources: 4 };
  assert.equal(hasSplitTierFields(split), true);
  assert.deepEqual(resolveTierSettings(split, { multi: false }), { profile: "fast", budgetMs: 0, maxEngines: 0, minSources: 0 });
  assert.deepEqual(resolveTierSettings(split, { multi: true }), { profile: "balanced", budgetMs: 0, maxEngines: 0, minSources: 0 });
  assert.deepEqual(resolveTierSettings({ ...split, multiTier: "deep" }, { multi: true }), { profile: "deep", budgetMs: 0, maxEngines: 0, minSources: 0 });
  assert.deepEqual(resolveTierSettings({ ...split, multiTier: "unlimited" }, { multi: true }), { profile: "off", budgetMs: 0, maxEngines: 0, minSources: 0 });
  assert.deepEqual(resolveTierSettings({ ...split, multiTier: "custom" }, { multi: true }), { profile: "off", budgetMs: 5000, maxEngines: 7, minSources: 4 });
  assert.deepEqual(resolveTierSettings({ ...split, singleTier: "normal" }, { multi: false }), { profile: "off", budgetMs: 0, maxEngines: 0, minSources: 0 });
});

await check("server resolves split tiers per mode; tier clicks do not switch default mode", () => {
  const server = fs.readFileSync(new URL("src/server/index.js", root), "utf8");
  const client = fs.readFileSync(new URL("src/client/settings.js", root), "utf8");
  assert.match(server, /singleTier: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(server, /multiTier: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(server, /hasSplitTierFields\(cfg\)/);
  assert.match(server, /resolveTierSettings\(cfg, \{ multi: probe\.preferred === "multi" \}\)/);
  assert.match(server, /resolveTierSettings\(cfgMulti, \{ multi: true \}\)/);
  assert.match(client, /path: \["singleTier"\]/);
  assert.match(client, /path: \["multiTier"\]/);
  assert.match(client, /const applySingleTier = \(/);
  assert.match(client, /const applyMultiTier = \(/);
  assert.match(client, /dshfs-tierGroup/);
  assert.equal(/setProvider\([^)]*\)[\s\S]{0,200}applySingleTier|applySingleTier[\s\S]{0,200}setProvider\(/.test(client), false);
  assert.equal(/setProvider\([^)]*\)[\s\S]{0,200}applyMultiTier|applyMultiTier[\s\S]{0,200}setProvider\(/.test(client), false);
});

console.log(`OK: ${checks} trimmed-default checks passed`);
