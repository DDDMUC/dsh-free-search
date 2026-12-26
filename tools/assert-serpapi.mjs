// SerpApi engine assertions: explicit-only catalog/credential wiring, request shape,
// tbs time mapping, response parsing (zero-hit 200s, dates), error classification and
// key redaction.
// Mocked fetch: no key, no network, no test framework.
// Run: node tools/assert-serpapi.mjs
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
import { buildSerpapiTimeParams, searchSerpApi, serpapiPublishedAt } from "../lib/engines/serpapi.js";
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
  assert(ALL_ENGINES.includes("serpapi"), "serpapi is in the engine catalog");
  assert(EXPLICIT_ONLY_ENGINES.includes("serpapi"), "serpapi is explicit-only");
  assert(!DEFAULT_FALLBACK_ORDER.includes("serpapi"), "serpapi is not in the default fallback order");
  assert(!KEYLESS_ENGINES.includes("serpapi"), "serpapi needs a key, so it is not a keyless engine");
  assert(TIME_ENGINES.includes("serpapi"), "serpapi is declared time-filter capable");
  assert(!routeEngines("serpapi test", {}).includes("serpapi"), "English Auto routing leaves serpapi out");
  assert(!routeEngines("中文查询", {}).includes("serpapi"), "Chinese Auto routing leaves serpapi out");
  assert(
    !routeEngines("serpapi test", { enPool: ["bing", "serpapi"] }).includes("serpapi"),
    "serpapi cannot enter the English pool",
  );
  assert(
    JSON.stringify(REQUIRED_CREDENTIALS.serpapi) === '[{"env":"SERPAPI_API_KEY","settings":"serpapiApiKey"}]',
    "multi_search knows serpapi needs SERPAPI_API_KEY",
  );
  assert(MCP_ENGINE_IDS.includes("serpapi"), "the MCP server can name serpapi");
  assert(/case "serpapi":/.test(indexSrc), "runEngineTest handles serpapi");
  assert(/serpapi: async \(\{ query, maxResults, cfg, timeRange, signal \}\)/.test(indexSrc), "the provider runner routes serpapi");
  assert(/serpapiApiKey: "SERPAPI_API_KEY"/.test(indexSrc), "KEY_REF_MAP maps serpapiApiKey");
  assert(/serpapiApiKey: z\.string\(\)\.role\("secret"\)/.test(indexSrc), "serpapiApiKey is a secret config field");
  assert(/id: "serpapi"[\s\S]{0,120}?label: "SerpApi · Google"/.test(clientSrc), "the settings page lists serpapi");
  assert(/\["serpapiApiKey", serpapiKey\]/.test(clientSrc), "the settings page saves serpapiApiKey");
  assert(EXPLICIT_ONLY_ENGINES.includes("serpapi"), "the shared explicit-only list marks serpapi explicit-only");
  assert(clientSrc.includes("EXPLICIT_ONLY_ENGINES"), "the settings page uses the shared explicit-only list");
  const clientFallback = clientSrc.match(/const DEFAULT_FALLBACK_ORDER = \[([^\]]+)\];/)?.[1] ?? "";
  assert(!clientFallback.includes('"serpapi"'), "the settings page fallback order leaves serpapi out");

  section("B. request shape");
  const result = await capture(
    okFetch({
      search_metadata: { status: "Success" },
      organic_results: [
        { position: 1, title: "One", link: "https://a.example/1", snippet: "snip a", date: "Dec 1, 2026" },
        { position: 2, title: "One again", link: "https://a.example/1", snippet: "dup" },
        { position: 3, title: "No link", link: "", snippet: "dropped" },
        { position: 4, title: "Two", link: "https://b.example/2", snippet: "", date: "3 days ago" },
      ],
    }),
    () => searchSerpApi("deepseek harness", 50, "test-key", { lang: "en" }, { days: 3 }),
  );
  const url = new URL(calls[0].url);
  assert(`${url.origin}${url.pathname}` === "https://serpapi.com/search.json", "requests hit the SerpApi search endpoint");
  assert(url.searchParams.get("engine") === "google", "the Google engine is selected");
  assert(url.searchParams.get("q") === "deepseek harness", "the query is passed in q");
  assert(url.searchParams.get("num") === null, "no num parameter is sent (SerpApi has no such parameter)");
  assert(url.searchParams.get("hl") === "en" && url.searchParams.get("gl") === "us", "hl/gl default to en/us");
  assert(url.searchParams.get("tbs") === "qdr:w", "a 3-day window maps to tbs=qdr:w");
  assert(url.searchParams.get("api_key") === "test-key", "the key travels in api_key, as SerpApi documents");
  assert(calls[0].init.method === "GET", "the request uses GET");
  assert(calls[0].init.redirect === "error", "redirects are rejected");
  assert(
    calls[0].init.headers["user-agent"] === "dsh-free-search (+https://github.com/DDDMUC/dsh-free-search)",
    "the repository User-Agent is sent",
  );
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  assert(
    JSON.stringify(result.sources) ===
      JSON.stringify([
        { url: "https://a.example/1", title: "One", snippet: "snip a", publishedAt: "2026-12-01" },
        { url: "https://b.example/2", title: "Two", publishedAt: threeDaysAgo },
      ]),
    "organic_results map to sources: dates normalised, duplicates and empty links dropped",
  );

  const many = Array.from({ length: 10 }, (_, i) => ({ title: `t${i}`, link: `https://c.example/${i}` }));
  const capped = await capture(okFetch({ organic_results: many }), () => searchSerpApi("q", 5, "k", { lang: "zh" }));
  assert(capped.sources.length === 5, "maxResults caps the returned sources");
  assert(new URL(calls[0].url).searchParams.get("hl") === "zh-CN" && new URL(calls[0].url).searchParams.get("gl") === "cn", "lang zh selects hl=zh-CN gl=cn");
  assert(new URL(calls[0].url).searchParams.get("tbs") === null, "no time range means no tbs");

  const missingKey = await errorOf(() => searchSerpApi("q", 1, ""));
  assert(/requires SERPAPI_API_KEY/.test(missingKey?.message ?? ""), "a missing key fails fast with an actionable message");
  assert(classifyFailure(missingKey).class === "auth", "a missing key classifies as auth");

  section("C. zero-hit and error payloads on HTTP 200");
  const none = await capture(
    okFetch({ search_metadata: { status: "Success" }, error: "Google hasn't returned any results for this query." }),
    () => searchSerpApi("q", 5, "k"),
  );
  assert(Array.isArray(none.sources) && none.sources.length === 0 && none.truncated === false, "a 200 with 'hasn't returned any results' is an empty result, not a failure");
  const badParam = await capture(
    okFetch({ error: "Unsupported `tbs` parameter." }),
    () => errorOf(() => searchSerpApi("q", 5, "k")),
  );
  assert(/SerpApi error: Unsupported/.test(badParam?.message ?? ""), "any other 200 with an error message is a failure");
  const invalid = await capture(() => new Response("<html>", { status: 200 }), () => errorOf(() => searchSerpApi("q", 5, "k")));
  assert(/invalid JSON/.test(invalid?.message ?? ""), "a non-JSON body names the failure");
  assert(classifyFailure(invalid).class === "invalid-response", "a non-JSON body classifies as invalid-response");

  section("D. tbs time mapping");
  assert(buildSerpapiTimeParams({ days: 1 }).tbs === "qdr:d", "1 day maps to qdr:d");
  assert(buildSerpapiTimeParams({ days: 7 }).tbs === "qdr:w", "7 days map to qdr:w");
  assert(buildSerpapiTimeParams({ days: 31 }).tbs === "qdr:m", "31 days map to qdr:m");
  assert(buildSerpapiTimeParams({ days: 365 }).tbs === "qdr:y", "365 days map to qdr:y");
  assert(Object.keys(buildSerpapiTimeParams(undefined)).length === 0, "no time range sends nothing");
  assert(buildSerpapiTimeParams({ after: "2026-01-15" }).tbs === "cdr:1,cd_min:1/15/2026", "an absolute after-date becomes cdr:1,cd_min in M/D/YYYY");

  section("E. published dates");
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  assert(serpapiPublishedAt("Dec 1, 2026") === "2026-12-01", "an absolute date normalises to YYYY-MM-DD");
  assert(serpapiPublishedAt("3 days ago", now) === "2026-12-08", "a relative day count resolves against now");
  assert(serpapiPublishedAt("13 hours ago", now) === "2026-12-10", "a relative hour count resolves against now");
  assert(serpapiPublishedAt("2 weeks ago", now) === "2026-11-27", "a relative week count resolves against now");
  assert(serpapiPublishedAt("") === "" && serpapiPublishedAt(undefined) === "", "a missing date stays empty");
  assert(serpapiPublishedAt("yesterday-ish") === "", "unparseable text stays empty instead of leaking prose");

  section("F. error classification and key redaction");
  const failureOf = (status, body) => capture(errFetch(status, body), () => errorOf(() => searchSerpApi("q", 1, "k")));
  const err401 = await failureOf(401, '{"error":"Invalid API key."}');
  assert(/SerpApi API key is invalid \(HTTP 401\)/.test(err401?.message ?? ""), "401 says the key is invalid");
  assert(classifyFailure(err401).class === "auth", "HTTP 401 classifies as auth");
  const err429 = await failureOf(429, '{"error":"Your account has run out of searches."}');
  assert(/quota exceeded \(HTTP 429\): Your account has run out of searches\./.test(err429?.message ?? ""), "429 about the monthly allowance keeps the upstream message");
  assert(classifyFailure(err429).class === "quota", "a spent monthly allowance classifies as quota");
  const errHourly = await failureOf(429, '{"error":"Too many requests per hour."}');
  assert(/SerpApi rate limited \(HTTP 429\)/.test(errHourly?.message ?? ""), "429 about throughput says rate limited");
  assert(classifyFailure(errHourly).rateLimited === true, "a throughput 429 is a rate-limited failure");
  const err503 = await failureOf(503, "busy");
  assert(/SerpApi API error \(HTTP 503\)/.test(err503?.message ?? ""), "5xx keeps the status");
  assert(classifyFailure(err503).class === "transient", "HTTP 5xx classifies as transient");

  const network = await errorOf(() =>
    capture(() => {
      throw new Error("fetch failed for https://serpapi.com/search.json?api_key=secret-key");
    }, () => searchSerpApi("q", 1, "secret-key")),
  );
  assert(!network.message.includes("secret-key"), "a network error never echoes the query-string key");
} catch (error) {
  console.error(error);
  failures.push("unexpected exception");
} finally {
  globalThis.fetch = realFetch;
}

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} serpapi checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const f of failures) console.log("  - " + f);
  process.exitCode = 1;
}
