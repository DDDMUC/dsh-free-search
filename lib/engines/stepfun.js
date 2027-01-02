// StepFun Open Platform standalone Web Search API.
// POST https://api.stepfun.com/v1/search (mainland China only; api.stepfun.ai returns 404)
// Auth: Authorization: Bearer <STEPFUN_API_KEY>
// Pricing: ¥0.04/call on mainland China platform.
import { uniqueSources } from "./shared.js";
import { proxyFetch } from "../proxy_fetch.js";

export const STEPFUN_URL = "https://api.stepfun.com/v1/search";
export const STEPFUN_TIMEOUT_MS = 25000;
export const STEPFUN_CATEGORIES = ["", "programming", "research", "gov", "business"];
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})/;

export function normalizeStepfunCategory(category = "") {
  const value = String(category ?? "").trim().toLowerCase();
  return STEPFUN_CATEGORIES.includes(value) ? value : "";
}

/**
 * Parse StepFun /v1/search JSON response into normalized sources.
 * Keeps `snippet` concise so optional full-page `content` returned by StepFun
 * does not blow up model context.
 */
export function parseStepfunResponse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("StepFun returned malformed JSON");
  }
  if (data?.error) {
    const code = data.error.type ?? data.error.code ?? "unknown";
    const message = data.error.message ?? "unknown error";
    throw new Error(`StepFun search error ${code}: ${message}`);
  }
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows
    .filter((row) => row && typeof row.url === "string" && row.url.trim())
    .map((row) => {
      const rawSnippet = row.snippet ? String(row.snippet) : (row.content ? String(row.content) : "");
      const snippet = rawSnippet.trim().slice(0, 400);
      const date = ISO_DATE.exec(String(row.time ?? row.publishedAt ?? "").trim());
      return {
        url: row.url.trim(),
        ...(row.title ? { title: String(row.title) } : {}),
        ...(snippet ? { snippet } : {}),
        ...(date ? { publishedAt: date[1] } : {}),
      };
    });
}

export async function searchStepfun(query, maxResults, apiKey, _timeRange, signal, category = "") {
  if (!apiKey) throw new Error("StepFun search requires STEPFUN_API_KEY");
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), 20);
  const cat = normalizeStepfunCategory(category);
  const body = {
    query: String(query),
    n: limit,
    ...(cat ? { category: cat } : {}),
  };
  const response = await proxyFetch(STEPFUN_URL, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json; charset=utf-8",
      authorization: `Bearer ${apiKey}`,
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(STEPFUN_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(`StepFun auth failed (HTTP ${response.status}) - check STEPFUN_API_KEY`);
    }
    if (response.status === 402) {
      throw new Error("StepFun quota exhausted (HTTP 402) - check account balance");
    }
    if (response.status === 429) {
      throw new Error("StepFun rate limit (HTTP 429) - retry later or lower concurrency");
    }
    throw new Error(`StepFun API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const sources = parseStepfunResponse(await response.text());
  return { sources: uniqueSources(sources, limit), truncated: false };
}
