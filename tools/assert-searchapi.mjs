// SearchApi engine assertions: explicit-only catalog/credential wiring, request shape,
// time_period mapping, response parsing (zero-hit 200s, Google link_token resolution,
// dates) and error classification.
// Mocked fetch: no key, no network, no test framework.
// Run: node tools/assert-searchapi.mjs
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
import { buildSearchapiTimeParams, searchSearchApi, searchapiPublishedAt } from "../lib/engines/searchapi.js";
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
  assert(ALL_ENGINES.includes("searchapi"), "searchapi is in the engine catalog");
  assert(EXPLICIT_ONLY_ENGINES.includes("searchapi"), "searchapi is explicit-only");
  assert(!DEFAULT_FALLBACK_ORDER.includes("searchapi"), "searchapi is not in the default fallback order");
  assert(!KEYLESS_ENGINES.includes("searchapi"), "searchapi needs a key, so it is not a keyless engine");
  assert(TIME_ENGINES.includes("searchapi"), "searchapi is declared time-filter capable");
  assert(!routeEngines("searchapi test", {}).includes("searchapi"), "English Auto routing leaves searchapi out");
  assert(!routeEngines("中文查询", {}).includes("searchapi"), "Chinese Auto routing leaves searchapi out");
  assert(
    !routeEngines("searchapi test", { enPool: ["bing", "searchapi"] }).includes("searchapi"),
    "searchapi cannot enter the English pool",
  );
  assert(
    JSON.stringify(REQUIRED_CREDENTIALS.searchapi) === '[{"env":"SEARCHAPI_API_KEY","settings":"searchapiApiKey"}]',
    "multi_search knows searchapi needs SEARCHAPI_API_KEY",
  );
  assert(MCP_ENGINE_IDS.includes("searchapi"), "the MCP server can name searchapi");
  assert(/case "searchapi":/.test(indexSrc), "runEngineTest handles searchapi");
  assert(/searchapi: async \(\{ query, maxResults, cfg, timeRange, signal \}\)/.test(indexSrc), "the provider runner routes searchapi");
  assert(/searchapiApiKey: "SEARCHAPI_API_KEY"/.test(indexSrc), "KEY_REF_MAP maps searchapiApiKey");
  assert(/searchapiApiKey: z\.string\(\)\.role\("secret"\)/.test(indexSrc), "searchapiApiKey is a secret config field");
  assert(/id: "searchapi"[\s\S]{0,120}?label: "SearchApi · Google"/.test(clientSrc), "the settings page lists searchapi");
  assert(/\["searchapiApiKey", searchapiKey\]/.test(clientSrc), "the settings page saves searchapiApiKey");
  assert(EXPLICIT_ONLY_ENGINES.includes("searchapi"), "the shared explicit-only list marks searchapi explicit-only");
  assert(clientSrc.includes("EXPLICIT_ONLY_ENGINES"), "the settings page uses the shared explicit-only list");
  const clientFallback = clientSrc.match(/const DEFAULT_FALLBACK_ORDER = \[([^\]]+)\];/)?.[1] ?? "";
  assert(!clientFallback.includes('"searchapi"'), "the settings page fallback order leaves searchapi out");

  section("B. request shape");
  const result = await capture(
    okFetch({
      search_parameters: { engine: "google", q: "deepseek harness" },
      organic_results: [
        { position: 1, title: "Redirected", link: "https://www.google.com/goto?url=CAESabc", snippet: "via goto", date: "Dec 1, 2026" },
        { position: 2, title: "Direct", link: "https://a.example/1", snippet: "snip a", date: "3 days ago" },
        { position: 3, title: "A dup", link: "https://a.example/1", snippet: "dup" },
        { position: 4, title: "No link", link: "", snippet: "dropped" },
        { position: 5, title: "B", link: "https://b.example/2", snippet: "" },
      ],
    }),
    () => searchSearchApi("deepseek harness", 50, "test-key", { lang: "en" }, { days: 3 }),
  );
  const url = new URL(calls[0].url);
  assert(`${url.origin}${url.pathname}` === "https://www.searchapi.io/api/v1/search", "requests hit the SearchApi search endpoint");
  assert(url.searchParams.get("engine") === "google", "the Google engine is selected");
  assert(url.searchParams.get("q") === "deepseek harness", "the query is passed in q");
  assert(url.searchParams.get("num") === "10", "num is clamped to Google's 10 per request");
  assert(url.searchParams.get("hl") === "en" && url.searchParams.get("gl") === "us", "hl/gl default to en/us");
  assert(url.searchParams.get("time_period") === "last_week", "a 3-day window maps to time_period=last_week");
  assert(url.searchParams.get("api_key") === null && !calls[0].url.includes("test-key"), "the key never appears in the URL");
  assert(calls[0].init.method === "GET", "the request uses GET");
  assert(calls[0].init.redirect === "error", "redirects are rejected");
  assert(calls[0].init.headers.authorization === "Bearer test-key", "the key travels in a Bearer header");
  assert(
    calls[0].init.headers["user-agent"] === "dsh-free-search (+https://github.com/DDDMUC/dsh-free-search)",
    "the repository User-Agent is sent",
  );
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  assert(
    JSON.stringify(result.sources) ===
      JSON.stringify([
        { url: "https://www.google.com/goto?url=CAESabc", title: "Redirected", snippet: "via goto", publishedAt: "2026-12-01" },
        { url: "https://a.example/1", title: "Direct", snippet: "snip a", publishedAt: threeDaysAgo },
        { url: "https://b.example/2", title: "B" },
      ]),
    "organic_results map to sources: google.com/goto links kept, dates normalised, duplicates and empty links dropped",
  );
  assert(calls.length === 1, "a redirect without a link_token does not trigger a resolve request");

  const many = Array.from({ length: 10 }, (_, i) => ({ title: `t${i}`, link: `https://c.example/${i}` }));
  const capped = await capture(okFetch({ organic_results: many }), () => searchSearchApi("q", 5, "k", { lang: "zh" }));
  assert(capped.sources.length === 5, "maxResults caps the returned sources");
  assert(new URL(calls[0].url).searchParams.get("num") === "5", "num follows maxResults below 10");
  assert(new URL(calls[0].url).searchParams.get("hl") === "zh-CN" && new URL(calls[0].url).searchParams.get("gl") === "cn", "lang zh selects hl=zh-CN gl=cn");
  assert(new URL(calls[0].url).searchParams.get("time_period") === null, "no time range means no time_period");

  const missingKey = await errorOf(() => searchSearchApi("q", 1, ""));
  assert(/requires SEARCHAPI_API_KEY/.test(missingKey?.message ?? ""), "a missing key fails fast with an actionable message");
  assert(classifyFailure(missingKey).class === "auth", "a missing key classifies as auth");

  section("B2. Google redirect tokens");
  let resolveRequest = null;
  const resolveRoutes = async (url, init) => {
    if (String(url).includes("engine=google_resolve")) {
      resolveRequest = JSON.parse(init.body);
      return new Response(JSON.stringify({
        results: [
          { id: "0", link: "https://dest.example/page" },
          { id: "1", link_token: "TOKEN_B", error: "Google did not return a destination for this link." },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      organic_results: [
        { title: "Wrapped", link: "https://www.google.com/goto?url=CAESabc", link_token: "TOKEN_A", snippet: "via goto" },
        { title: "Will not resolve", link: "https://www.google.com/goto?url=CAESdef", link_token: "TOKEN_B", snippet: "pending" },
        { title: "Direct", link: "https://direct.example/1" },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const redirected = await capture(resolveRoutes, () => searchSearchApi("q", 5, "k", { lang: "en" }));
  assert(calls.length === 2, "one search request plus one resolve request");
  assert(new URL(calls[1].url).searchParams.get("engine") === "google_resolve", "the resolve endpoint is used");
  assert(resolveRequest?.engine === "google_resolve" && resolveRequest.results.length === 2, "only rows with a token are sent");
  assert(resolveRequest.results[0].link_token === "TOKEN_A" && resolveRequest.results[0].id === "0", "the token and its row id are sent");
  assert(redirected.sources[0].url === "https://dest.example/page", "a resolved redirect becomes the destination URL");
  assert(redirected.sources[1].url === "https://www.google.com/goto?url=CAESdef", "a row that cannot resolve keeps the original link");
  assert(redirected.sources[2].url === "https://direct.example/1", "a direct link is untouched");

  const failedResolve = await capture(async (url) => {
    if (String(url).includes("engine=google_resolve")) return new Response("nope", { status: 500 });
    return new Response(JSON.stringify({
      organic_results: [{ title: "Wrapped", link: "https://www.google.com/goto?url=CAESx", link_token: "TOKEN_X" }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }, () => searchSearchApi("q", 5, "k"));
  assert(failedResolve.sources[0].url === "https://www.google.com/goto?url=CAESx", "a failed resolve falls back to the original link");

  const abortController = new AbortController();
  const abortedResolve = await errorOf(() => capture(async (url) => {
    if (String(url).includes("engine=google_resolve")) {
      abortController.abort();
      throw new DOMException("aborted", "AbortError");
    }
    return new Response(JSON.stringify({
      organic_results: [{ title: "Wrapped", link: "https://www.google.com/goto?url=CAESa", link_token: "TOKEN_A" }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }, () => searchSearchApi("q", 5, "k", {}, undefined, abortController.signal)));
  assert(abortedResolve?.name === "AbortError", "a cancelled resolve propagates cancellation instead of returning wrappers");

  section("C. zero-hit and error payloads on HTTP 200");
  const none = await capture(
    okFetch({ search_metadata: { status: "Success" }, search_parameters: { engine: "google" }, error: "Google didn't return any results." }),
    () => searchSearchApi("q", 5, "k"),
  );
  assert(Array.isArray(none.sources) && none.sources.length === 0 && none.truncated === false, "a 200 with 'Google didn't return any results.' is an empty result, not a failure");
  const badParam = await capture(
    okFetch({ error: "Unsupported value `custom` in time_period parameter." }),
    () => errorOf(() => searchSearchApi("q", 5, "k")),
  );
  assert(/SearchApi error: Unsupported value/.test(badParam?.message ?? ""), "any other 200 with an error message is reported as a failure");
  const invalid = await capture(() => new Response("<html>", { status: 200 }), () => errorOf(() => searchSearchApi("q", 5, "k")));
  assert(/invalid JSON/.test(invalid?.message ?? ""), "a non-JSON body names the failure");
  assert(classifyFailure(invalid).class === "invalid-response", "a non-JSON body classifies as invalid-response");

  section("D. time_period mapping");
  assert(buildSearchapiTimeParams({ days: 1 }).time_period === "last_day", "1 day maps to last_day");
  assert(buildSearchapiTimeParams({ days: 7 }).time_period === "last_week", "7 days map to last_week");
  assert(buildSearchapiTimeParams({ days: 31 }).time_period === "last_month", "31 days map to last_month");
  assert(buildSearchapiTimeParams({ days: 365 }).time_period === "last_year", "365 days map to last_year");
  assert(Object.keys(buildSearchapiTimeParams(undefined)).length === 0, "no time range sends nothing");
  const range = buildSearchapiTimeParams({ after: "2026-01-15" });
  assert(range.time_period_min === "01/15/2026" && range.time_period === undefined, "an absolute after-date becomes time_period_min in MM/DD/YYYY");

  section("E. published dates");
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  assert(searchapiPublishedAt("Dec 1, 2026") === "2026-12-01", "an absolute date normalises to YYYY-MM-DD");
  assert(searchapiPublishedAt("3 days ago", now) === "2026-12-08", "a relative day count resolves against now");
  assert(searchapiPublishedAt("13 hours ago", now) === "2026-12-10", "a relative hour count resolves against now");
  assert(searchapiPublishedAt("2 weeks ago", now) === "2026-11-27", "a relative week count resolves against now");
  assert(searchapiPublishedAt("") === "" && searchapiPublishedAt(undefined) === "", "a missing date stays empty");
  assert(searchapiPublishedAt("yesterday-ish") === "", "unparseable text stays empty instead of leaking prose");

  section("F. error classification");
  const failureOf = (status, body) => capture(errFetch(status, body), () => errorOf(() => searchSearchApi("q", 1, "k")));
  const err401 = await failureOf(401, '{"error":"Invalid API key."}');
  assert(/SearchApi API key is invalid \(HTTP 401\)/.test(err401?.message ?? ""), "401 says the key is invalid");
  assert(classifyFailure(err401).class === "auth", "HTTP 401 classifies as auth");
  const err402 = await failureOf(402, '{"error":"You have run out of requests."}');
  assert(/no requests left \(HTTP 402\): You have run out of requests\./.test(err402?.message ?? ""), "402 keeps the status and upstream message");
  assert(classifyFailure(err402).class === "quota", "HTTP 402 classifies as quota");
  const err429 = await failureOf(429, '{"error":"Too many requests."}');
  assert(classifyFailure(err429).rateLimited === true, "HTTP 429 is a rate-limited failure");
  const err503 = await failureOf(503, "busy");
  assert(/SearchApi API error \(HTTP 503\)/.test(err503?.message ?? ""), "5xx keeps the status");
  assert(classifyFailure(err503).class === "transient", "HTTP 5xx classifies as transient");
} catch (error) {
  console.error(error);
  failures.push("unexpected exception");
} finally {
  globalThis.fetch = realFetch;
}

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} searchapi checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const f of failures) console.log("  - " + f);
  process.exitCode = 1;
}
