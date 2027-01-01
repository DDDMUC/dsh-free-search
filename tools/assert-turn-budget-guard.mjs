// Unit tests for lib/turn_budget_guard.js (#69 Phase 2.2 hard-stop mode).
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  TURN_BUDGET_LIMITS,
  classifyBudgetTool,
  normalizeTurnBudgetConfig,
  formatTurnBudgetDenial,
  createTurnBudgetGuard,
} from "../lib/turn_budget_guard.js";

let checks = 0;
function check(name, fn) {
  fn();
  console.log(`  ok  ${name}`);
  checks += 1;
}

check("defaults to 0 (unlimited) and clamps invalid/huge values", () => {
  assert.deepEqual(normalizeTurnBudgetConfig({}), {
    maxSearchesPerTurn: 0,
    maxFetchesPerTurn: 0,
    maxCharsPerTurn: 0,
  });
  assert.deepEqual(
    normalizeTurnBudgetConfig({ maxSearchesPerTurn: -3, maxFetchesPerTurn: "bad", maxCharsPerTurn: 99_999_999 }),
    {
      maxSearchesPerTurn: 0,
      maxFetchesPerTurn: 0,
      maxCharsPerTurn: TURN_BUDGET_LIMITS.MAX_CHARS,
    }
  );
  assert.deepEqual(
    normalizeTurnBudgetConfig({ maxSearchesPerTurn: 500, maxFetchesPerTurn: 500, maxCharsPerTurn: 10_000.9 }),
    {
      maxSearchesPerTurn: TURN_BUDGET_LIMITS.MAX_SEARCHES,
      maxFetchesPerTurn: TURN_BUDGET_LIMITS.MAX_FETCHES,
      maxCharsPerTurn: 10_000,
    }
  );
});

check("classifies fetch, search, extra_search online/local modes, and exempts local tools", () => {
  assert.equal(classifyBudgetTool("web_fetch", {}), "fetch");
  assert.equal(classifyBudgetTool("parallel_fetch", {}), "fetch");
  assert.equal(classifyBudgetTool("web_search", {}), "search");
  assert.equal(classifyBudgetTool("advanced_search", {}), "search");
  assert.equal(classifyBudgetTool("multi_search", {}), "search");
  assert.equal(classifyBudgetTool("research", {}), "search");
  assert.equal(classifyBudgetTool("extra_search", { mode: "multi" }), "search");
  assert.equal(classifyBudgetTool("extra_search", JSON.stringify({ mode: "image" })), "search");
  assert.equal(classifyBudgetTool("extra_search", { mode: "file" }), "");
  assert.equal(classifyBudgetTool("extra_search", { mode: "cache" }), "");
  assert.equal(classifyBudgetTool("extra_search", "bad-json"), "");
  assert.equal(classifyBudgetTool("extra_search", {}), "");
  assert.equal(classifyBudgetTool("file_search", {}), "");
  assert.equal(classifyBudgetTool("cache_search", {}), "");
  assert.equal(classifyBudgetTool("read_file", {}), "");
});

check("zero caps allow unlimited searches, fetches, and chars", () => {
  const guard = createTurnBudgetGuard();
  for (let i = 0; i < 10; i += 1) {
    assert.equal(guard.check("s1", "web_search", {}, {}), null);
    guard.recordStart("s1", "web_search", {});
    guard.recordResultChars("s1", "web_search", {}, 100_000);
  }
  assert.deepEqual(guard.get("s1"), { searches: 10, fetches: 0, chars: 1_000_000 });
});

check("hard-stop denies search, fetch, and char caps independently with session isolation", () => {
  const guard = createTurnBudgetGuard();
  const cfg = { maxSearchesPerTurn: 2, maxFetchesPerTurn: 1, maxCharsPerTurn: 1000 };

  assert.equal(guard.check("s1", "web_search", {}, cfg, "en"), null);
  guard.recordStart("s1", "web_search", {});
  guard.recordStart("s1", "advanced_search", {});

  const sDeniedZh = guard.check("s1", "multi_search", {}, cfg, "zh");
  assert.equal(sDeniedZh?.kind, "deny");
  assert.match(sDeniedZh.reason, /搜索次数/);
  assert.match(sDeniedZh.reason, /2\/2/);

  // Fetch cap is independent until reached.
  assert.equal(guard.check("s1", "web_fetch", {}, cfg, "en"), null);
  guard.recordStart("s1", "web_fetch", {});
  const fDeniedEn = guard.check("s1", "parallel_fetch", {}, cfg, "en");
  assert.equal(fDeniedEn?.kind, "deny");
  assert.match(fDeniedEn.reason, /fetch budget reached \(1\/1\)/);

  // Local tools remain allowed even when caps are exceeded.
  assert.equal(guard.check("s1", "file_search", {}, cfg, "en"), null);
  assert.equal(guard.check("s1", "extra_search", { mode: "cache" }, cfg, "en"), null);

  // Other sessions remain unaffected.
  assert.equal(guard.check("s2", "web_search", {}, cfg, "en"), null);

  // Char cap blocks both search and fetch.
  guard.recordResultChars("s2", "web_search", {}, 1200);
  const cDeniedRu = guard.check("s2", "web_fetch", {}, cfg, "ru");
  assert.equal(cDeniedRu?.kind, "deny");
  assert.match(cDeniedRu.reason, /символы: 1200\/1000/);

  // turn/end resets counters for that session only.
  guard.onTurnEnd("s1");
  assert.equal(guard.check("s1", "web_search", {}, cfg, "en"), null);
  assert.equal(guard.check("s1", "web_fetch", {}, cfg, "en"), null);
  assert.equal(guard.check("s2", "web_fetch", {}, cfg, "en")?.kind, "deny");
});

check("client bundle stays free of node builtins and wires 3 controls + tri-lingual preview", () => {
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.equal(/require\(["']node:(?:fs|path)["']\)/.test(client), false, "browser bundle must not require node:fs/path");
  for (const field of ["maxSearchesPerTurn", "maxFetchesPerTurn", "maxCharsPerTurn"]) {
    assert.ok(client.includes(`path: ["${field}"]`), `${field} saved`);
    assert.ok(client.includes(`text: t.${field}Hint`), `${field} HintCard wired`);
    assert.equal((client.match(new RegExp(`${field}Hint:`, "g")) ?? []).length, 3, `${field} has zh/en/ru hints`);
  }
  assert.match(client, /const renderTurnBudgetDeniedSegment = \(\) =>/);
  assert.match(client, /runtimeHead\(t\.runtimeTurnBudgetDeniedHint, t\.runtimeTurnBudgetDenied, runtimeLangButtons\(\)\)/);
  assert.match(client, /\["searches", "fetches", "chars"\]\.map/);
  assert.match(client, /showScope\("result"\) \? renderTurnBudgetDeniedSegment\(\) : null/);
  assert.match(formatTurnBudgetDenial("en", "searches", 2, 2), /2\/2/);
  assert.match(formatTurnBudgetDenial("zh", "fetches", 1, 1), /1\/1/);
  assert.match(formatTurnBudgetDenial("ru", "chars", 500, 400), /500\/400/);
});

check("server Config and hooks wire turn budget guard", () => {
  const server = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  assert.match(server, /maxSearchesPerTurn: z\.number\(\)\.default\(0\)\.volatile\(\)/);
  assert.match(server, /maxFetchesPerTurn: z\.number\(\)\.default\(4\)\.volatile\(\)/);
  assert.match(server, /maxCharsPerTurn: z\.number\(\)\.default\(24000\)\.volatile\(\)/);
  assert.match(server, /turnBudgetGuard\.check\(/);
  assert.match(server, /turnBudgetGuard\.recordStart\(/);
  assert.match(server, /turnBudgetGuard\.recordResultChars\(/);
  assert.match(server, /turnBudgetGuard\.onTurnEnd\(/);
});

console.log(`OK: ${checks} turn budget guard checks passed`);
