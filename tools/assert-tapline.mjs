// Tapline engine assertions: explicit-only catalog/credential wiring, request shape,
// freshness mapping, response parsing and error classification.
// Mocked fetch: no key, no network, no test framework.
// Run: node tools/assert-tapline.mjs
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
import { buildTaplineTimeParams, searchTapline } from "../lib/engines/tapline.js";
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

const realFetch = globalThis.fetch;
let calls = [];
const capture = async (respond, run) => {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return respond(url, init);
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = realFetch;
  }
};
const okFetch = (body) => () =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const errFetch = (status, body) => () => new Response(body, { status });
const errorOf = async (run) => {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
};

try {
  section("A. catalog and settings wiring");
  assert(ALL_ENGINES.includes("tapline"), "tapline is in the engine catalog");
  assert(EXPLICIT_ONLY_ENGINES.includes("tapline"), "tapline is explicit-only");
  assert(!DEFAULT_FALLBACK_ORDER.includes("tapline"), "tapline is not in the default fallback order");
  assert(!KEYLESS_ENGINES.includes("tapline"), "tapline needs a key, so it is not a keyless engine");
  assert(TIME_ENGINES.includes("tapline"), "tapline is declared time-filter capable");
  assert(!routeEngines("tapline test", {}).includes("tapline"), "English Auto routing leaves tapline out");
  assert(!routeEngines("中文查询", {}).includes("tapline"), "Chinese Auto routing leaves tapline out");
  assert(
    !routeEngines("tapline test", { enPool: ["bing", "tapline"] }).includes("tapline"),
    "tapline cannot enter the English pool",
  );
  assert(
    JSON.stringify(REQUIRED_CREDENTIALS.tapline) === '[{"env":"TAPLINE_API_KEY","settings":"taplineApiKey"}]',
    "multi_search knows tapline needs TAPLINE_API_KEY",
  );
  assert(MCP_ENGINE_IDS.includes("tapline"), "the MCP server can name tapline");
  assert(/case "tapline":/.test(indexSrc), "runEngineTest handles tapline");
  assert(/tapline: async \(\{ query, maxResults, timeRange, signal \}\)/.test(indexSrc), "the provider runner routes tapline");
  assert(/taplineApiKey: "TAPLINE_API_KEY"/.test(indexSrc), "KEY_REF_MAP maps taplineApiKey");
  assert(/taplineApiKey: z\.string\(\)\.role\("secret"\)/.test(indexSrc), "taplineApiKey is a secret config field");
  assert(/id: "tapline"[\s\S]{0,120}?label: "Tapline"/.test(clientSrc), "the settings page lists tapline");
  assert(/\["taplineApiKey", taplineKey\]/.test(clientSrc), "the settings page saves taplineApiKey");
  assert(EXPLICIT_ONLY_ENGINES.includes("tapline"), "the shared explicit-only list marks tapline explicit-only");
  assert(clientSrc.includes("EXPLICIT_ONLY_ENGINES"), "the settings page uses the shared explicit-only list");
  const clientFallback = clientSrc.match(/const DEFAULT_FALLBACK_ORDER = \[([^\]]+)\];/)?.[1] ?? "";
  assert(!clientFallback.includes('"tapline"'), "the settings page fallback order leaves tapline out");

  section("B. request shape");
  const result = await capture(
    okFetch({
      results: [
        { title: "A <strong>bold</strong>", url: "https://a.example/1", description: "snip <strong>a</strong>", published_at: "2026-11-10T00:00:00Z" },
        { title: "A dup", url: "https://a.example/1", description: "dup" },
        { title: "No url", url: "", description: "dropped" },
        { title: "B", url: "https://b.example/2", description: "" },
      ],
      news: null,
    }),
    () => searchTapline("deepseek harness", 50, "test-key", { days: 3 }),
  );
  const url = new URL(calls[0].url);
  assert(`${url.origin}${url.pathname}` === "https://api.tapline.sh/v1/brave-search/search", "requests hit the Tapline web search endpoint");
  assert(url.searchParams.get("query") === "deepseek harness", "the query is passed in query");
  assert(url.searchParams.get("count") === null, "no count parameter is sent (the route rejects it)");
  assert(url.searchParams.get("freshness") === "past_week", "a 3-day window maps to past_week");
  assert(!calls[0].url.includes("test-key"), "the key never appears in the URL");
  assert(calls[0].init.method === "GET", "the request uses GET");
  assert(calls[0].init.redirect === "error", "redirects are rejected");
  assert(calls[0].init.headers["x-api-key"] === "test-key", "the key travels in X-API-Key");
  assert(
    calls[0].init.headers["user-agent"] === "dsh-free-search (+https://github.com/DDDMUC/dsh-free-search)",
    "the repository User-Agent is sent",
  );
  assert(
    JSON.stringify(result.sources) ===
      JSON.stringify([
        { url: "https://a.example/1", title: "A bold", snippet: "snip a", publishedAt: "2026-11-10" },
        { url: "https://b.example/2", title: "B" },
      ]),
    "results[] map to sources: tags stripped, dates normalised, duplicates and empty URLs dropped",
  );

  const many = Array.from({ length: 20 }, (_, i) => ({ title: `t${i}`, url: `https://c.example/${i}` }));
  const capped = await capture(okFetch({ results: many }), () => searchTapline("q", 5, "k"));
  assert(capped.sources.length === 5, "maxResults caps the returned sources");
  assert(new URL(calls[0].url).searchParams.get("freshness") === null, "no time range means no freshness");

  const missingKey = await errorOf(() => searchTapline("q", 1, ""));
  assert(/requires TAPLINE_API_KEY/.test(missingKey?.message ?? ""), "a missing key fails fast with an actionable message");

  section("C. freshness mapping");
  assert(buildTaplineTimeParams({ days: 1 }).freshness === "past_day", "1 day maps to past_day");
  assert(buildTaplineTimeParams({ days: 7 }).freshness === "past_week", "7 days map to past_week");
  assert(buildTaplineTimeParams({ days: 31 }).freshness === "past_month", "31 days map to past_month");
  assert(buildTaplineTimeParams({ days: 365 }).freshness === "past_year", "365 days map to past_year");
  assert(Object.keys(buildTaplineTimeParams(undefined)).length === 0, "no time range sends nothing");
  const range = buildTaplineTimeParams({ after: "2026-01-01" });
  assert(
    range.date_from === "2026-01-01" && /^\d{4}-\d{2}-\d{2}$/.test(range.date_to) && range.freshness === undefined,
    "an absolute after-date becomes a date_from..date_to range",
  );

  section("D. error classification");
  const failureOf = (status, body) => capture(errFetch(status, body), () => errorOf(() => searchTapline("q", 1, "k")));
  const err401 = await failureOf(401, '{"code":"unauthorized","message":"Invalid API key."}');
  assert(/Tapline API key is invalid \(HTTP 401\)/.test(err401?.message ?? ""), "401 says the key is invalid");
  assert(classifyFailure(err401).class === "auth", "HTTP 401 classifies as auth");
  const err402 = await failureOf(402, '{"code":"insufficient_credits","message":"Not enough credits."}');
  assert(/insufficient credits \(HTTP 402\): Not enough credits\./.test(err402?.message ?? ""), "402 keeps the status and upstream message");
  assert(classifyFailure(err402).class === "quota", "HTTP 402 classifies as quota");
  const err429 = await failureOf(429, '{"code":"rate_limited","message":"Slow down."}');
  assert(classifyFailure(err429).rateLimited === true, "HTTP 429 is a rate-limited failure");
  const err503 = await failureOf(503, "busy");
  assert(/Tapline API error \(HTTP 503\)/.test(err503?.message ?? ""), "5xx keeps the status");
  assert(classifyFailure(err503).class === "transient", "HTTP 5xx classifies as transient");
} catch (error) {
  console.error(error);
  failures.push("unexpected exception");
} finally {
  globalThis.fetch = realFetch;
}

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} tapline checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const f of failures) console.log("  - " + f);
  process.exitCode = 1;
}
