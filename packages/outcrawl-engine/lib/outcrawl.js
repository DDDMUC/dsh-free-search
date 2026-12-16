// Outcrawl search engine (optional extension package).
const OUTCRAWL_URL = "https://api.outcrawl.ai/v1/search";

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

export async function searchOutcrawl(query, maxResults, apiKey, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("Outcrawl search requires OUTCRAWL_API_KEY");
  const response = await fetchImpl(OUTCRAWL_URL, {
    method: "POST",
    redirect: "error",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify({ query, limit: Math.min(Math.max(maxResults ?? 10, 1), 20) }),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(15000)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Outcrawl API key is invalid (HTTP ${response.status}) - update it in Settings > Plugins > Free Search`);
    }
    throw new Error(`Outcrawl API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  const sources = (data.hits ?? [])
    .filter((r) => r.url)
    .map((r) => ({
      url: r.url,
      ...(r.title ? { title: String(r.title) } : {}),
      ...(r.snippet ? { snippet: String(r.snippet) } : {}),
    }));
  return { sources: uniqueSources(sources, maxResults ?? 10), truncated: false };
}

export const freeSearchEngine = {
  apiVersion: 1,
  id: "outcrawl",
  label: { zh: "Outcrawl", en: "Outcrawl" },
  link: "https://outcrawl.ai",
  time: false,
  requiresKey: ["OUTCRAWL_API_KEY"],
  async search({ query, maxResults, keys, fetch, signal }) {
    return searchOutcrawl(query, maxResults, keys?.OUTCRAWL_API_KEY ?? "", signal, fetch);
  },
};

export default freeSearchEngine;
