// AI/ML API Toolbox web search.
// POST https://tools.aimlapi.com/v1/tools/run with {"tool": "web/search", "input": {...}} and a Bearer key
// (the same key as the AI/ML API model endpoints). Billed per run to the AI/ML API balance, so this
// engine is keyed and stays explicit-only (never in the default fallback chain).
// A run normally finishes inside `wait_ms` (HTTP 200); a slow one comes back queued (HTTP 202) and is
// polled at GET /v1/tools/runs/{id} on the same host until it reaches a terminal status.
import { uniqueSources } from "./shared.js";
import { proxyFetch } from "../proxy_fetch.js";

export const AIMLAPI_TOOLS_ORIGIN = "https://tools.aimlapi.com";
export const AIMLAPI_RUN_URL = `${AIMLAPI_TOOLS_ORIGIN}/v1/tools/run`;
const AIMLAPI_RUNS_URL = `${AIMLAPI_TOOLS_ORIGIN}/v1/tools/runs`;
const AIMLAPI_SEARCH_TOOL = "web/search";
const AIMLAPI_USER_AGENT = "dsh-free-search (+https://github.com/DDDMUC/dsh-free-search)";
// web/search accepts 1..20 results; the price grows per result.
const MAX_RESULTS = 20;
// Upper bound for one search run. The listed price is $0.0091-$0.0221 per run; the cap only stops a
// run whose quote is unexpectedly higher.
const MAX_COST_USD = 0.05;
const TIMEOUT_MS = 30_000;
const WAIT_MS = 25_000;
const TERMINAL = new Set(["completed", "failed", "stopped", "timed_out"]);
// Run ids are short URL-safe strings; anything else is never put into a URL.
const RUN_ID = /^[A-Za-z0-9_-]{1,128}$/;

function aimlapiErrorMessage(status, detail) {
  let upstream = "";
  let code = "";
  try {
    const data = JSON.parse(detail);
    upstream = data?.error?.message ?? data?.message ?? "";
    code = String(data?.error?.code ?? data?.error?.refused_by ?? "");
  } catch {}
  const suffix = upstream ? `: ${String(upstream).slice(0, 200)}` : "";
  // An empty balance is HTTP 403 with code "insufficient_funds"; it is a quota
  // problem, not a bad key, so it must not be reported (and cooled) as auth.
  if (status === 402 || /insufficient_funds|balance/i.test(code)) {
    return `AI/ML API insufficient balance (HTTP ${status})${suffix}`;
  }
  if (status === 401 || status === 403) {
    return `AI/ML API key is invalid (HTTP ${status}); update it on the Free Search page`;
  }
  if (status === 429) return `AI/ML API rate limited (HTTP 429)${suffix}`;
  return `AI/ML API error (HTTP ${status})${suffix}`;
}

/** `published_at` is ISO text; keep only YYYY-MM-DD so `publishedAt` matches the other engines. */
export function aimlapiPublishedAt(value) {
  const text = String(value ?? "").trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  if (match) return match[1];
  if (!text) return "";
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : "";
}

async function aimlapiRequest(url, init, apiKey, signal) {
  let response;
  try {
    response = await proxyFetch(url, {
      ...init,
      // The key must never follow a redirect to another host.
      redirect: "error",
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
        "user-agent": AIMLAPI_USER_AGENT,
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      signal,
    });
  } catch (error) {
    if (signal?.aborted && error?.name !== "TimeoutError") throw error;
    if (error?.name === "TimeoutError") throw new Error("AI/ML API request timed out");
    throw new Error(`AI/ML API request failed: ${error?.message ?? String(error)}`);
  }
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`AI/ML API request failed: unexpected redirect (HTTP ${response.status})`);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(aimlapiErrorMessage(response.status, detail));
  }
  try {
    return await response.json();
  } catch {
    throw new Error("AI/ML API returned an invalid JSON response");
  }
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error("aborted"));
      },
      { once: true },
    );
  });

export async function searchAimlapi(query, maxResults, apiKey, signal) {
  if (!apiKey) throw new Error("AI/ML API search requires AIMLAPI_API_KEY");
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), MAX_RESULTS);
  const budget = AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(TIMEOUT_MS)]);

  let run = await aimlapiRequest(
    AIMLAPI_RUN_URL,
    {
      method: "POST",
      body: JSON.stringify({
        tool: AIMLAPI_SEARCH_TOOL,
        input: { query: String(query), max_results: limit },
        max_cost_usd: MAX_COST_USD,
        wait_ms: WAIT_MS,
      }),
    },
    apiKey,
    budget,
  );

  while (run && !TERMINAL.has(run.status) && run.is_error !== true) {
    const id = String(run.id ?? "");
    if (!RUN_ID.test(id)) throw new Error("AI/ML API returned a queued run without a valid id");
    const hint = Number(run.next_poll_hint_ms);
    try {
      await sleep(Math.min(Math.max(Number.isFinite(hint) ? hint : 1000, 250), 3000), budget);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error("AI/ML API request timed out");
    }
    run = await aimlapiRequest(`${AIMLAPI_RUNS_URL}/${id}`, { method: "GET" }, apiKey, budget);
  }

  if (run?.is_error === true || (run?.status && run.status !== "completed")) {
    const message = String(run?.error?.message ?? run?.status ?? "unknown error").slice(0, 200);
    throw new Error(`AI/ML API search run failed: ${message}`);
  }

  const items = Array.isArray(run?.output?.results) ? run.output.results : [];
  const sources = items
    .map((item) => {
      const url = String(item?.url ?? "").trim();
      if (!/^https?:\/\//i.test(url)) return null;
      const snippet = String(item?.snippet ?? "").trim();
      const date = aimlapiPublishedAt(item?.published_at);
      return {
        url,
        ...(item?.title ? { title: String(item.title) } : {}),
        ...(snippet ? { snippet } : {}),
        ...(date ? { publishedAt: date } : {}),
      };
    })
    .filter(Boolean);

  return { sources: uniqueSources(sources, limit), truncated: false };
}
