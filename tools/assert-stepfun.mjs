// Offline assertions for StepFun (REST /v1/search) and StepFun Step Plan (StepSearch MCP).
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  STEPFUN_URL,
  normalizeStepfunCategory,
  parseStepfunResponse,
  searchStepfun,
} from "../lib/engines/stepfun.js";
import {
  STEPFUN_PLAN_URL,
  parseStepfunPlanResult,
  searchStepfunPlan,
} from "../lib/engines/stepfun_plan.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("both stepfun engines are registered and opt-in with isolated credentials", async () => {
  const meta = await import("../lib/engine_meta.js");
  assert.equal(meta.ALL_ENGINES.includes("stepfun"), true);
  assert.equal(meta.ALL_ENGINES.includes("stepfun-plan"), true);
  assert.equal(meta.TIME_ENGINES.includes("stepfun"), false);
  assert.equal(meta.TIME_ENGINES.includes("stepfun-plan"), false);
  assert.equal(meta.DEFAULT_ALLOWED_ENGINES.includes("stepfun"), false);
  assert.equal(meta.DEFAULT_ALLOWED_ENGINES.includes("stepfun-plan"), false);
  assert.equal(meta.ENGINE_BY_ID.stepfun.envVars[0].envVar, "STEPFUN_API_KEY");
  assert.equal(meta.ENGINE_BY_ID["stepfun-plan"].envVars[0].envVar, "STEPFUN_PLAN_API_KEY");
  const { REQUIRED_CREDENTIALS } = await import("../lib/multi_policy.js");
  assert.equal(REQUIRED_CREDENTIALS.stepfun[0].env, "STEPFUN_API_KEY");
  assert.equal(REQUIRED_CREDENTIALS["stepfun-plan"][0].env, "STEPFUN_PLAN_API_KEY");
});

await check("normalizeStepfunCategory accepts only documented categories", async () => {
  assert.equal(normalizeStepfunCategory("programming"), "programming");
  assert.equal(normalizeStepfunCategory(" RESEARCH "), "research");
  assert.equal(normalizeStepfunCategory("gov"), "gov");
  assert.equal(normalizeStepfunCategory("business"), "business");
  assert.equal(normalizeStepfunCategory("unknown"), "");
  assert.equal(normalizeStepfunCategory(""), "");
});

await check("parseStepfunResponse maps results, caps long content, and surfaces errors", async () => {
  const longContent = "x".repeat(1200);
  const parsed = parseStepfunResponse(JSON.stringify({
    query: "stepfun",
    category: "research",
    results: [
      { url: "https://a.example/1", title: "A", snippet: "Short summary", time: "2026-12-01T10:00:00Z", content: longContent },
      { url: "https://b.example/2", title: "B", content: longContent, time: "2026-11-15" },
      { title: "Missing URL" },
    ],
  }));
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { url: "https://a.example/1", title: "A", snippet: "Short summary", publishedAt: "2026-12-01" });
  assert.equal(parsed[1].snippet.length, 400);
  assert.equal(parsed[1].publishedAt, "2026-11-15");
  assert.throws(() => parseStepfunResponse("{"), /malformed JSON/);
  assert.throws(() => parseStepfunResponse(JSON.stringify({ error: { code: "bad_request", message: "invalid" } })), /bad_request: invalid/);
});

await check("searchStepfun calls CN endpoint with auth, n, and optional category", async () => {
  await assert.rejects(() => searchStepfun("q", 5, ""), /STEPFUN_API_KEY/);
  const realFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        results: [
          { url: "https://example.com/1", title: "One", snippet: "S1", time: "2026-12-20" },
        ],
      }),
    };
  };
  try {
    const out = await searchStepfun("python tutorial", 5, "sk-step", undefined, undefined, "programming");
    assert.equal(captured.url, STEPFUN_URL);
    assert.equal(captured.init.headers.authorization, "Bearer sk-step");
    assert.deepEqual(JSON.parse(captured.init.body), { query: "python tutorial", n: 5, category: "programming" });
    assert.equal(out.sources.length, 1);
    assert.equal(out.sources[0].url, "https://example.com/1");

    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => "unauthorized" });
    await assert.rejects(() => searchStepfun("q", 5, "bad"), /STEPFUN_API_KEY/);
    globalThis.fetch = async () => ({ ok: false, status: 402, text: async () => "no balance" });
    await assert.rejects(() => searchStepfun("q", 5, "sk"), /quota exhausted/);
    globalThis.fetch = async () => ({ ok: false, status: 429, text: async () => "rate limit" });
    await assert.rejects(() => searchStepfun("q", 5, "sk"), /rate limit/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await check("parseStepfunPlanResult parses arrays, wrappers, double-encoded JSON, and errors", async () => {
  assert.equal(STEPFUN_PLAN_URL, "https://api.stepfun.com/step_plan/v1/mcp/web_search/mcp");
  const fromArray = parseStepfunPlanResult({
    content: [{ type: "text", text: JSON.stringify([{ link: "https://example.com/a", title: "A", content: "Body", publish_date: "2026-12-10T01:02:03Z" }]) }],
  });
  assert.deepEqual(fromArray, [{ url: "https://example.com/a", title: "A", snippet: "Body", publishedAt: "2026-12-10" }]);
  const fromWrapper = parseStepfunPlanResult({
    content: [{ type: "text", text: JSON.stringify({ results: [{ url: "https://example.com/b", title: "B", snippet: "S2" }] }) }],
  });
  assert.equal(fromWrapper[0].url, "https://example.com/b");
  const fromDouble = parseStepfunPlanResult({
    content: [{ type: "text", text: JSON.stringify(JSON.stringify({ data: [{ url: "https://example.com/c", title: "C" }] })) }],
  });
  assert.equal(fromDouble[0].url, "https://example.com/c");
  assert.throws(() => parseStepfunPlanResult({ content: [{ type: "text", text: "not-json" }] }), /malformed JSON/);
  assert.throws(() => parseStepfunPlanResult({ content: [{ type: "text", text: JSON.stringify({ error: { code: 400, message: "bad" } }) }] }), /400: bad/);
});

await check("searchStepfunPlan fails fast without key and server/client wire both engines", async () => {
  await assert.rejects(() => searchStepfunPlan("q", 5, ""), /STEPFUN_PLAN_API_KEY/);
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /stepfunApiKey: z\.string\(\)\.role\("secret"\)\.volatile\(\)/);
  assert.match(index, /stepfunCategory: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(index, /stepfunPlanApiKey: z\.string\(\)\.role\("secret"\)\.volatile\(\)/);
  assert.match(index, /case "stepfun":/);
  assert.match(index, /case "stepfun-plan":/);
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(client, /"stepfun-plan"/);
  assert.match(client, /stepfunCategory/);
  assert.match(client, /stepfunPlanApiKey/);
});

console.log(`OK: ${checks} stepfun checks passed`);
