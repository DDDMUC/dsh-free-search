// Tapline Brave Search API (optional extension package, explicit-only).
// GET https://api.tapline.sh/v1/brave-search/search?query=... with an X-API-Key header.
const TAPLINE_URL = "https://api.tapline.sh/v1/brave-search/search";
const TAPLINE_USER_AGENT = "dsh-free-search (+https://github.com/DDDMUC/dsh-free-search)";
const MAX_RESULTS = 20;

function stripTags(value) {
  return String(value ?? "").replace(/<[^>]+>/g, "");
}

function uniqueSources(sources, limit = 10) {
  const seen = new Set();
  const out = [];
  for (const source of sources) {
    if (source?.url && !seen.has(source.url)) {
      seen.add(source.url);
      out.push(source);
    }
    if (out.length >= limit) break;
  }
  return out;
}

function taplineErrorMessage(status, detail) {
  let upstream = "";
  try {
    upstream = JSON.parse(detail)?.message ?? "";
  } catch {}
  const suffix = upstream ? `: ${String(upstream).slice(0, 200)}` : "";
  if (status === 401) {
    return "Tapline API key is invalid (HTTP 401); update it on the Free Search page";
  }
  if (status === 402) return `Tapline account has insufficient credits (HTTP 402)${suffix}`;
  if (status === 429) return `Tapline rate limited (HTTP 429)${suffix}`;
  return `Tapline API error (HTTP ${status})${suffix}`;
}

export function buildTaplineTimeParams(timeRange) {
  if (!timeRange) return {};
  if (typeof timeRange.after === "string" && timeRange.after) {
    return { date_from: timeRange.after, date_to: new Date().toISOString().slice(0, 10) };
  }
  const days = Number(timeRange.days);
  if (!Number.isFinite(days) || days <= 0) return {};
  if (days <= 1) return { freshness: "past_day" };
  if (days <= 7) return { freshness: "past_week" };
  if (days <= 31) return { freshness: "past_month" };
  return { freshness: "past_year" };
}

function publishedDate(value) {
  const text = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : "";
}

export async function searchTapline(query, maxResults, apiKey, timeRange, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("Tapline search requires TAPLINE_API_KEY");
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), MAX_RESULTS);
  const params = new URLSearchParams({ query: String(query).slice(0, 400), ...buildTaplineTimeParams(timeRange) });

  let response;
  try {
    response = await fetchImpl(`${TAPLINE_URL}?${params}`, {
      method: "GET",
      redirect: "error",
      headers: {
        "x-api-key": apiKey,
        accept: "application/json",
        "user-agent": TAPLINE_USER_AGENT,
      },
      signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(30000)]),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error?.name === "TimeoutError") throw new Error("Tapline request timed out");
    throw new Error(`Tapline request failed: ${error?.message ?? String(error)}`);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(taplineErrorMessage(response.status, detail));
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Tapline returned an invalid JSON response");
  }

  const items = Array.isArray(data?.results) ? data.results : [];
  const sources = items
    .map((item) => {
      const link = String(item?.url ?? "").trim();
      if (!link) return null;
      const snippet = stripTags(String(item?.description ?? "")).trim();
      const date = publishedDate(item?.published_at);
      return {
        url: link,
        ...(item?.title ? { title: stripTags(String(item.title)) } : {}),
        ...(snippet ? { snippet } : {}),
        ...(date ? { publishedAt: date } : {}),
      };
    })
    .filter(Boolean);

  return { sources: uniqueSources(sources, limit), truncated: false };
}

export const freeSearchEngine = {
  apiVersion: 1,
  id: "tapline",
  label: { zh: "Tapline", en: "Tapline" },
  link: "https://tapline.sh",
  time: true,
  explicitOnly: true,
  requiresKey: ["TAPLINE_API_KEY"],
  async search({ query, maxResults, timeRange, keys, fetch, signal }) {
    return searchTapline(query, maxResults, keys?.TAPLINE_API_KEY ?? "", timeRange, signal, fetch);
  },
};

export default freeSearchEngine;
