// MiniMax Coding Plan (M Plan / Token Plan) Web Search REST API.
// CN:     https://api.minimaxi.com/v1/coding_plan/search
// Global: https://api.minimax.io/v1/coding_plan/search
// Auth:   Authorization: Bearer <MINIMAX_PLAN_API_KEY> (M Plan key, typically sk-cp-...)
// Quota:  Shares M Plan 5-hour rolling window and/or weekly quota limits.
import { uniqueSources } from "./shared.js";
import { proxyFetch } from "../proxy_fetch.js";

export const MINIMAX_PLAN_URLS = Object.freeze({
  cn: "https://api.minimaxi.com/v1/coding_plan/search",
  global: "https://api.minimax.io/v1/coding_plan/search",
});
export const MINIMAX_PLAN_REGIONS = ["cn", "global"];
export const MINIMAX_PLAN_TIMEOUT_MS = 25000;
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})/;

export function minimaxPlanEndpoint(region = "cn") {
  return String(region ?? "").trim().toLowerCase() === "global"
    ? MINIMAX_PLAN_URLS.global
    : MINIMAX_PLAN_URLS.cn;
}

/** Parse MiniMax /v1/coding_plan/search JSON response into normalized sources. */
export function parseMinimaxPlanResponse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("MiniMax Plan returned malformed JSON");
  }
  if (data?.base_resp && Number(data.base_resp.status_code) !== 0) {
    const code = data.base_resp.status_code;
    const message = data.base_resp.status_msg ?? "unknown error";
    throw new Error(`MiniMax Plan search error ${code}: ${message}`);
  }
  if (data?.error) {
    const code = data.error.type ?? data.error.code ?? "unknown";
    const message = data.error.message ?? "unknown error";
    throw new Error(`MiniMax Plan search error ${code}: ${message}`);
  }
  const rows = Array.isArray(data?.organic)
    ? data.organic
    : Array.isArray(data?.results)
      ? data.results
      : [];
  return rows
    .filter((row) => row && typeof (row.link ?? row.url) === "string" && String(row.link ?? row.url).trim())
    .map((row) => {
      const url = String(row.link ?? row.url).trim();
      const snippet = row.snippet ? String(row.snippet).trim().slice(0, 400) : "";
      const date = ISO_DATE.exec(String(row.date ?? row.publishedAt ?? "").trim());
      return {
        url,
        ...(row.title ? { title: String(row.title) } : {}),
        ...(snippet ? { snippet } : {}),
        ...(date ? { publishedAt: date[1] } : {}),
      };
    });
}

export async function searchMinimaxPlan(query, maxResults, apiKey, _timeRange, signal, region = "cn") {
  if (!apiKey) throw new Error("MiniMax Plan search requires MINIMAX_PLAN_API_KEY");
  const endpoint = minimaxPlanEndpoint(region);
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), 20);
  const response = await proxyFetch(endpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify({ q: String(query) }),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(MINIMAX_PLAN_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(`MiniMax Plan auth failed (HTTP ${response.status}) - check MINIMAX_PLAN_API_KEY`);
    }
    if (response.status === 429) {
      throw new Error("MiniMax Plan rate limit (HTTP 429) - retry later or check M Plan quota");
    }
    throw new Error(`MiniMax Plan API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const sources = parseMinimaxPlanResponse(await response.text());
  return { sources: uniqueSources(sources, limit), truncated: false };
}
