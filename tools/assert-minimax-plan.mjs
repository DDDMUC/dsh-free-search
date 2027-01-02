// Offline assertions for MiniMax Coding Plan (M Plan) REST search engine.
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  MINIMAX_PLAN_URLS,
  minimaxPlanEndpoint,
  parseMinimaxPlanResponse,
  searchMinimaxPlan,
} from "../lib/engines/minimax_plan.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("registered in catalog, opt-in, with isolated MINIMAX_PLAN_API_KEY", async () => {
  const meta = await import("../lib/engine_meta.js");
  assert.equal(meta.ALL_ENGINES.includes("minimax-plan"), true);
  assert.equal(meta.TIME_ENGINES.includes("minimax-plan"), false);
  assert.equal(meta.DEFAULT_ALLOWED_ENGINES.includes("minimax-plan"), false);
  assert.equal(meta.ENGINE_BY_ID["minimax-plan"].envVars[0].envVar, "MINIMAX_PLAN_API_KEY");
  const { REQUIRED_CREDENTIALS } = await import("../lib/multi_policy.js");
  assert.equal(REQUIRED_CREDENTIALS["minimax-plan"][0].env, "MINIMAX_PLAN_API_KEY");
});

await check("minimaxPlanEndpoint switches between mainland CN and global", async () => {
  assert.equal(minimaxPlanEndpoint("cn"), MINIMAX_PLAN_URLS.cn);
  assert.equal(minimaxPlanEndpoint("global"), MINIMAX_PLAN_URLS.global);
  assert.equal(minimaxPlanEndpoint(""), MINIMAX_PLAN_URLS.cn);
  assert.equal(MINIMAX_PLAN_URLS.cn, "https://api.minimaxi.com/v1/coding_plan/search");
  assert.equal(MINIMAX_PLAN_URLS.global, "https://api.minimax.io/v1/coding_plan/search");
});

await check("parseMinimaxPlanResponse maps organic results and surfaces errors", async () => {
  const longSnippet = "a".repeat(600);
  const parsed = parseMinimaxPlanResponse(JSON.stringify({
    organic: [
      { title: "One", link: "https://example.com/1", snippet: "Summary 1", date: "2026-12-28T08:00:00Z" },
      { title: "Two", url: "https://example.com/2", snippet: longSnippet, date: "2026-12-01" },
      { title: "No URL" },
    ],
    related_searches: ["follow up"],
  }));
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { url: "https://example.com/1", title: "One", snippet: "Summary 1", publishedAt: "2026-12-28" });
  assert.equal(parsed[1].snippet.length, 400);
  assert.throws(() => parseMinimaxPlanResponse("{"), /malformed JSON/);
  assert.throws(() => parseMinimaxPlanResponse(JSON.stringify({ base_resp: { status_code: 1004, status_msg: "quota exceeded" } })), /1004: quota exceeded/);
  assert.throws(() => parseMinimaxPlanResponse(JSON.stringify({ error: { code: "auth", message: "invalid key" } })), /auth: invalid key/);
});

await check("searchMinimaxPlan calls selected region with Bearer auth and handles HTTP errors", async () => {
  await assert.rejects(() => searchMinimaxPlan("q", 5, ""), /MINIMAX_PLAN_API_KEY/);
  const realFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        organic: [{ title: "MiniMax", link: "https://minimax.io/doc", snippet: "Docs", date: "2026-12-30" }],
      }),
    };
  };
  try {
    const out = await searchMinimaxPlan("minimax api", 5, "sk-cp-test", undefined, undefined, "global");
    assert.equal(captured.url, MINIMAX_PLAN_URLS.global);
    assert.equal(captured.init.headers.authorization, "Bearer sk-cp-test");
    assert.deepEqual(JSON.parse(captured.init.body), { q: "minimax api" });
    assert.equal(out.sources.length, 1);

    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => "unauthorized" });
    await assert.rejects(() => searchMinimaxPlan("q", 5, "bad"), /MINIMAX_PLAN_API_KEY/);
    globalThis.fetch = async () => ({ ok: false, status: 429, text: async () => "rate limit" });
    await assert.rejects(() => searchMinimaxPlan("q", 5, "sk-cp"), /rate limit/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await check("server and client wire minimaxPlanApiKey and region selector", async () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /minimaxPlanApiKey: z\.string\(\)\.role\("secret"\)\.volatile\(\)/);
  assert.match(index, /minimaxPlanRegion: z\.string\(\)\.default\("cn"\)\.volatile\(\)/);
  assert.match(index, /case "minimax-plan":/);
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(client, /"minimax-plan"/);
  assert.match(client, /minimaxPlanRegion/);
  assert.match(client, /minimaxPlanApiKey/);
});

console.log(`OK: ${checks} minimax-plan checks passed`);
