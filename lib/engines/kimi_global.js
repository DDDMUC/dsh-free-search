// Kimi Global (Moonshot AI International) Web Search API.
// POST https://api.moonshot.ai/v1/tools/search
// Auth: Authorization: Bearer <MOONSHOT_AI_API_KEY> (strictly isolated from CN MOONSHOT_API_KEY)
import { uniqueSources } from "./shared.js";
import { proxyFetch } from "../proxy_fetch.js";

export const KIMI_GLOBAL_URL = "https://api.moonshot.ai/v1/tools/search";
export const KIMI_GLOBAL_TIMEOUT_MS = 35000;

/** Parse Moonshot /v1/tools/search JSON response into normalized sources. */
export function parseKimiSearchResponse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Kimi Global returned malformed JSON");
  }
  if (data?.error) {
    const code = data.error.type ?? data.error.code ?? "unknown";
    const message = data.error.message ?? "unknown error";
    throw new Error(`Kimi Global search error ${code}: ${message}`);
  }
  const rows = Array.isArray(data?.search_results) ? data.search_results : [];
  return rows
    .filter((r) => r && typeof r.url === "string" && r.url.trim())
    .map((r) => {
      let snippet = "";
      if (Array.isArray(r.chunks) && r.chunks.length > 0) {
        snippet = r.chunks
          .map((c) => (typeof c === "string" ? c : c && typeof c.text === "string" ? c.text : ""))
          .filter(Boolean)
          .join(" ");
      } else if (r.snippet) {
        snippet = String(r.snippet);
      }
      return {
        url: r.url.trim(),
        ...(r.title ? { title: String(r.title) } : {}),
        ...(snippet ? { snippet: snippet.slice(0, 300) } : {}),
        ...(r.publish_date ? { publishedAt: String(r.publish_date) } : {}),
      };
    });
}

export async function searchKimiGlobal(query, maxResults, apiKey, _timeRange, signal) {
  if (!apiKey) throw new Error("Kimi Global search requires MOONSHOT_AI_API_KEY");
  const limit = Math.min(Math.max(Number(maxResults) || 5, 1), 20);
  const body = {
    text_query: String(query),
    limit,
    timeout_seconds: 30,
  };
  const response = await proxyFetch(KIMI_GLOBAL_URL, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(KIMI_GLOBAL_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Kimi Global auth failed (HTTP ${response.status}) - check MOONSHOT_AI_API_KEY`);
    }
    if (response.status === 429) {
      throw new Error("Kimi Global rate limit (HTTP 429) - retry later or lower concurrency");
    }
    throw new Error(`Kimi Global API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const sources = parseKimiSearchResponse(await response.text());
  return { sources: uniqueSources(sources, limit), truncated: false };
}
