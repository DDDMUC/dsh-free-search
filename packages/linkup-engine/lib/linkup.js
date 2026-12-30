// Linkup Search engine (optional extension package).
const LINKUP_URL = "https://api.linkup.so/v1/search";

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

function linkupFromDate(timeRange) {
  if (!timeRange || typeof timeRange !== "object") return "";
  if (typeof timeRange.after === "string" && /^\d{4}-\d{2}-\d{2}$/.test(timeRange.after)) {
    return timeRange.after;
  }
  if (typeof timeRange.days === "number" && Number.isFinite(timeRange.days) && timeRange.days > 0) {
    return new Date(Date.now() - timeRange.days * 86400000).toISOString().slice(0, 10);
  }
  return "";
}

function day(value) {
  if (!value) return "";
  const text = String(value).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : "";
}

export async function searchLinkup(query, maxResults, apiKey, timeRange, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("Linkup search requires LINKUP_API_KEY");
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), 20);
  const fromDate = linkupFromDate(timeRange);
  const body = {
    q: query,
    depth: "standard",
    outputType: "searchResults",
    maxResults: limit,
    ...(fromDate ? { fromDate } : {}),
  };
  const response = await fetchImpl(LINKUP_URL, {
    method: "POST",
    redirect: "error",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(15000)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Linkup API key is invalid (HTTP ${response.status}) - update it in Settings > Plugins > Free Search`);
    }
    if (response.status === 402) {
      throw new Error("Linkup credit exhausted (HTTP 402) - check your balance on app.linkup.so");
    }
    if (response.status === 429) {
      throw new Error("Linkup rate limit exceeded (HTTP 429)");
    }
    throw new Error(`Linkup API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  const items = Array.isArray(data?.results) ? data.results : [];
  const sources = items
    .filter((r) => r?.url)
    .map((r) => {
      const title = r.name || r.title || "";
      const snippet = r.content || r.snippet || "";
      const publishedAt = day(r.publishedAt || r.date);
      return {
        url: r.url,
        ...(title ? { title: String(title) } : {}),
        ...(snippet ? { snippet: String(snippet).slice(0, 400) } : {}),
        ...(publishedAt ? { publishedAt } : {}),
      };
    });
  return { sources: uniqueSources(sources, maxResults ?? 10), truncated: false };
}

export const freeSearchEngine = {
  apiVersion: 1,
  id: "linkup",
  label: { zh: "Linkup", en: "Linkup" },
  link: "https://app.linkup.so",
  time: true,
  requiresKey: ["LINKUP_API_KEY"],
  async search({ query, maxResults, timeRange, keys, fetch, signal }) {
    return searchLinkup(query, maxResults, keys?.LINKUP_API_KEY ?? "", timeRange, signal, fetch);
  },
};

export default freeSearchEngine;
