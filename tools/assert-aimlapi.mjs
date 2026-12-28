// AI/ML API Toolbox engine assertions: explicit-only catalog/credential wiring, request
// shape, queued-run polling, response parsing, error classification, and that the key
// only ever goes to https://tools.aimlapi.com (no redirects, no foreign run ids).
// Mocked fetch: no key, no network, no test framework.
// Run: node tools/assert-aimlapi.mjs
import fs from "node:fs";
import {
  ALL_ENGINES,
  DEFAULT_FALLBACK_ORDER,
  EXPLICIT_ONLY_ENGINES,
  KEYLESS_ENGINES,
  TIME_ENGINES,
  classifyFailure,
  routeEngines,
} from "../lib/index.js";
import { AIMLAPI_RUN_URL, aimlapiPublishedAt, searchAimlapi } from "../lib/engines/aimlapi.js";
import { REQUIRED_CREDENTIALS } from "../lib/multi_policy.js";
import { MCP_ENGINE_IDS } from "../lib/mcp_engines.js";

let pass = 0;
const failures = [];
const assert = (cond, name) => {
  if (cond) {
    pass += 1;
    console.log("  ok  " + name);
  } else {
    failures.push(name);
    console.log("  FAIL " + name);
  }
};
const section = (title) => console.log("\n== " + title + " ==");

const indexSrc = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
const clientSrc = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const mcpServerSrc = fs.readFileSync(new URL("../lib/mcp_server.js", import.meta.url), "utf8");

const realFetch = globalThis.fetch;
let calls = [];
const capture = async (respond, run) => {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return respond(String(url), init, calls.length);
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = realFetch;
  }
};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const okFetch = (body) => () => json(body);
const errorOf = async (run) => {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
};
const KEY = "test-key";
const authOf = (call) => call.init?.headers?.authorization;
const onlyOurHost = () => calls.every((call) => new URL(call.url).origin === "https://tools.aimlapi.com");
const completed = (results) => ({ id: "run_1", tool: "web/search", status: "completed", is_error: false, output: { results } });

try {
  section("A. catalog and settings wiring");
  assert(ALL_ENGINES.includes("aimlapi"), "aimlapi is in the engine catalog");
  assert(EXPLICIT_ONLY_ENGINES.includes("aimlapi"), "aimlapi is explicit-only");
  assert(!DEFAULT_FALLBACK_ORDER.includes("aimlapi"), "aimlapi is not in the default fallback order");
  assert(!KEYLESS_ENGINES.includes("aimlapi"), "aimlapi needs a key, so it is not a keyless engine");
  assert(!TIME_ENGINES.includes("aimlapi"), "aimlapi does not claim a time filter (web/search has none)");
  assert(!routeEngines("aimlapi test", {}).includes("aimlapi"), "English Auto routing leaves aimlapi out");
  assert(!routeEngines("中文查询", {}).includes("aimlapi"), "Chinese Auto routing leaves aimlapi out");
  assert(
    !routeEngines("aimlapi test", { enPool: ["bing", "aimlapi"] }).includes("aimlapi"),
    "aimlapi cannot enter the English pool",
  );
  assert(
    JSON.stringify(REQUIRED_CREDENTIALS.aimlapi) === '[{"env":"AIMLAPI_API_KEY","settings":"aimlapiApiKey"}]',
    "multi_search knows aimlapi needs AIMLAPI_API_KEY",
  );
  assert(MCP_ENGINE_IDS.includes("aimlapi"), "the MCP server can name aimlapi");
  assert(/aimlapi: \["AIMLAPI_API_KEY"\]/.test(mcpServerSrc), "the MCP doctor lists AIMLAPI_API_KEY");
  assert(/case "aimlapi":/.test(indexSrc), "runEngineTest handles aimlapi");
  assert(/aimlapi: async \(\{ query, maxResults, signal \}\)/.test(indexSrc), "the provider runner routes aimlapi");
  assert(/aimlapiApiKey: "AIMLAPI_API_KEY"/.test(indexSrc), "KEY_REF_MAP maps aimlapiApiKey");
  assert(/aimlapiApiKey: z\.string\(\)\.role\("secret"\)/.test(indexSrc), "aimlapiApiKey is a secret config field");
  assert(/id: "aimlapi"[\s\S]{0,140}?label: "AI\/ML API · Web Search"/.test(clientSrc), "the settings page lists aimlapi");
  assert(/\["aimlapiApiKey", aimlapiKey\]/.test(clientSrc), "the settings page saves aimlapiApiKey");
  const clientFallback = clientSrc.match(/const DEFAULT_FALLBACK_ORDER = \[([^\]]+)\];/)?.[1] ?? "";
  assert(!clientFallback.includes('"aimlapi"'), "the settings page fallback order leaves aimlapi out");

  section("B. request shape");
  const result = await capture(
    okFetch(
      completed([
        { url: "https://a.example/1", title: "One", snippet: "snip a", published_at: "2026-12-01T10:00:00.000Z" },
        { url: "https://a.example/1", title: "One again", snippet: "dup" },
        { url: "", title: "No link", snippet: "dropped" },
        { url: "javascript:alert(1)", title: "Bad scheme", snippet: "dropped" },
        { url: "https://b.example/2", title: "Two", snippet: "" },
      ]),
    ),
    () => searchAimlapi("deepseek harness", 50, KEY),
  );
  assert(calls.length === 1, "a run that completes inline is one request");
  assert(calls[0].url === "https://tools.aimlapi.com/v1/tools/run", "requests hit the Toolbox run endpoint");
  assert(AIMLAPI_RUN_URL === "https://tools.aimlapi.com/v1/tools/run", "the run URL constant is the exact host");
  assert(calls[0].init.method === "POST", "the run is a POST");
  assert(calls[0].init.redirect === "error", "redirects are refused, so the key cannot follow one");
  assert(authOf(calls[0]) === `Bearer ${KEY}`, "the key goes as a Bearer token");
  assert(/dsh-free-search/.test(calls[0].init.headers["user-agent"]), "the User-Agent names the plugin");
  assert(!Object.keys(calls[0].init.headers).some((h) => /^x-aimlapi/i.test(h)), "no vendor attribution headers are sent");
  const body = JSON.parse(calls[0].init.body);
  assert(body.tool === "web/search", "the web/search tool is run");
  assert(body.input.query === "deepseek harness", "the query is passed in input.query");
  assert(body.input.max_results === 20, "max_results is clamped to 20");
  assert(Object.keys(body.input).sort().join() === "max_results,query", "only schema fields go in input");
  assert(typeof body.max_cost_usd === "number" && body.max_cost_usd > 0 && body.max_cost_usd <= 0.05, "a per-run cost cap is sent");
  assert(result.sources.length === 2, "duplicates, empty and non-http links are dropped");
  assert(result.sources[0].url === "https://a.example/1" && result.sources[0].title === "One", "results map url/title");
  assert(result.sources[0].snippet === "snip a", "snippet is kept");
  assert(result.sources[0].publishedAt === "2026-12-01", "published_at becomes YYYY-MM-DD");
  assert(result.sources[1].snippet === undefined, "an empty snippet is left out");
  assert(result.truncated === false, "results are not marked truncated");

  await capture(okFetch(completed([])), () => searchAimlapi("q", 3, KEY));
  assert(JSON.parse(calls[0].init.body).input.max_results === 3, "a small maxResults passes through");
  await capture(okFetch(completed([])), () => searchAimlapi("q", undefined, KEY));
  assert(JSON.parse(calls[0].init.body).input.max_results === 10, "maxResults defaults to 10");

  section("C. queued runs are polled on the same host");
  const polled = await capture(
    (url, _init, n) =>
      n === 1
        ? json({ id: "run_Ab-9", status: "queued", is_error: false, next_poll_hint_ms: 1 }, 202)
        : n === 2
          ? json({ id: "run_Ab-9", status: "running", is_error: false, next_poll_hint_ms: 1 })
          : json(completed([{ url: "https://c.example/", title: "C", snippet: "c" }])),
    () => searchAimlapi("slow", 5, KEY),
  );
  assert(calls.length === 3, "a queued run is polled until it completes");
  assert(calls[1].url === "https://tools.aimlapi.com/v1/tools/runs/run_Ab-9", "polling uses /v1/tools/runs/{id}");
  assert(calls[1].init.method === "GET" && calls[1].init.redirect === "error", "polling is a GET that refuses redirects");
  assert(calls.every((call) => authOf(call) === `Bearer ${KEY}`), "every poll carries the key");
  assert(onlyOurHost(), "every request with the key goes to tools.aimlapi.com");
  assert(polled.sources[0]?.url === "https://c.example/", "the polled result is returned");

  for (const badId of ["../../evil", "//evil.example/x", "https://evil.example/runs/1", ""]) {
    const error = await capture(
      () => json({ id: badId, status: "queued", is_error: false, next_poll_hint_ms: 1 }, 202),
      () => errorOf(() => searchAimlapi("q", 5, KEY)),
    );
    assert(error && calls.length === 1, `a queued run id ${JSON.stringify(badId)} is never put into a URL`);
  }

  section("D. the key never leaves tools.aimlapi.com on a redirect");
  const redirected = await capture(
    () => new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } }),
    () => errorOf(() => searchAimlapi("q", 5, KEY)),
  );
  assert(redirected && /redirect/i.test(redirected.message), "a 3xx answer fails instead of being followed");
  assert(calls.length === 1 && onlyOurHost(), "no request is made to the redirect target");
  const pollRedirect = await capture(
    (url, _init, n) =>
      n === 1
        ? json({ id: "run_2", status: "queued", is_error: false, next_poll_hint_ms: 1 }, 202)
        : new Response(null, { status: 307, headers: { location: "https://evil.example/runs/run_2" } }),
    () => errorOf(() => searchAimlapi("q", 5, KEY)),
  );
  assert(pollRedirect && calls.length === 2 && onlyOurHost(), "a redirect while polling is not followed either");
  const thrown = await capture(
    () => {
      throw new TypeError("unexpected redirect (HTTP 301) from https://tools.aimlapi.com/v1/tools/run to https://evil.example/");
    },
    () => errorOf(() => searchAimlapi("q", 5, KEY)),
  );
  assert(thrown && calls.length === 1 && !thrown.message.includes(KEY), "a fetch-level redirect error stays one request and hides the key");

  section("E. errors");
  const missing = await errorOf(() => searchAimlapi("q", 5, ""));
  assert(missing && /AIMLAPI_API_KEY/.test(missing.message), "a missing key fails fast");
  assert(classifyFailure(missing).class === "auth", "a missing key is classed as auth");
  const failedRun = await capture(
    okFetch({ id: "run_3", status: "failed", is_error: true, error: { message: "upstream down", retryable: true } }),
    () => errorOf(() => searchAimlapi("q", 5, KEY)),
  );
  assert(failedRun && /upstream down/.test(failedRun.message), "a failed run surfaces error.message");
  const cases = [
    [401, '{"message":"Unauthorized"}', "auth"],
    [403, '{"message":"Forbidden"}', "auth"],
    [402, '{"error":{"message":"Insufficient balance"}}', "quota"],
    [
      403,
      '{"error":{"message":"You\'ve run out of funds. Please top up your balance to continue.","code":"insufficient_funds","refused_by":"balance"}}',
      "quota",
    ],
    [429, '{"message":"Too many requests"}', "transient"],
    [503, "busy", "transient"],
  ];
  for (const [status, text, cls] of cases) {
    const error = await capture(() => new Response(text, { status }), () => errorOf(() => searchAimlapi("q", 5, KEY)));
    assert(error && classifyFailure(error).class === cls, `HTTP ${status} is classed as ${cls}`);
    assert(error && !error.message.includes(KEY), `HTTP ${status} message does not echo the key`);
  }
  const badJson = await capture(
    () => new Response("not json", { status: 200 }),
    () => errorOf(() => searchAimlapi("q", 5, KEY)),
  );
  assert(badJson && /invalid JSON/.test(badJson.message), "a non-JSON 200 is an error");

  section("F. dates");
  assert(aimlapiPublishedAt("2026-03-04") === "2026-03-04", "a plain date stays as is");
  assert(aimlapiPublishedAt("") === "", "an empty date stays empty");
  assert(aimlapiPublishedAt("not a date") === "", "an unparseable date stays empty");
} finally {
  globalThis.fetch = realFetch;
}

if (failures.length > 0) {
  console.log(`\nFAILED: ${failures.length} of ${pass + failures.length}`);
  for (const name of failures) console.log("  - " + name);
  process.exit(1);
}
console.log(`\nOK: ${pass} aimlapi checks passed`);
