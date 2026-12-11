// #94: tool descriptions share one engine-id list and stay inside a character budget.
// Guards against re-embedding per-engine sentences into the schema (every request pays for them).
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const idx = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const vert = fs.readFileSync(new URL("lib/vertical.js", root), "utf8");
const domain = fs.readFileSync(new URL("lib/domain_engines.js", root), "utf8");
const { ALL_ENGINES } = await import(new URL("lib/index.js", root));
const { toolDescription, toolParam } = await import(new URL("lib/prompt_i18n.js", root));

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const ids = ALL_ENGINES.join(", ");

check("index.js exposes a single shared engine-id list", () => {
  // The list is derived from the allowlist at register time, so it cannot be a
  // module constant any more.
  assert.match(idx, /const engineIdsPrompt = \(cfg\) =>/, "the id list helper must exist");
  assert.match(idx, /enabledEngines\(/, "it must go through the allowlist");
  assert.equal(/ALL_ENGINES\.join\(", "\)/.test(idx), false, "not the full catalog any more");
});

check("free_search_test and advanced_search reuse it instead of inline lists", () => {
  assert.equal((idx.match(/\{ ids: engineIdsPrompt\(current\(\)\) \}/g) || []).length, 2);
  assert.equal(idx.includes("Options: ddg, ddg-lite"), false);
  // A stale schema is the failure mode of computing the list at register time:
  // toggling an engine must re-register the tool.
  assert.equal((idx.match(/getKey: \(\) => engineIdsPrompt\(current\(\)\)/g) || []).length, 2, "both tools must key on the id list");
  assert.equal(idx.includes("multi (parallel full language-pool merge), auto, ddg"), false);
});

check("domain_search no longer embeds one sentence per vertical engine", () => {
  assert.equal(vert.includes("`${k} (${e.desc})`"), false);
  const text = toolDescription("en", "domain_search");
  assert.ok(text.length < 700, `domain_search description is ${text.length} chars`);
});

check("the three schemas stay under 1.65k chars (~400 tokens)", () => {
  const test = toolParam("en", "free_search_test", "engines", { ids });
  const adv = toolParam("en", "advanced_search", "engine", { ids });
  const dom = toolDescription("en", "domain_search");
  const total = test.length + adv.length + dom.length;
  assert.ok(total < 1650, `total ${total} chars`);
});

check("per-engine sentences are still available in the registries", () => {
  assert.match(domain, /desc:/);
  assert.match(idx, /label:/);
});

console.log(`OK: ${checks} schema-size checks passed`);