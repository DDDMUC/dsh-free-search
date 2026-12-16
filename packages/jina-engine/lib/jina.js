// Jina Search engine (optional extension package).
const JINA_URL = "https://s.jina.ai/";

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

export async function searchJina(query, maxResults, apiKey, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("Jina search requires JINA_API_KEY");
  const params = new URLSearchParams({ q: query });
  const response = await fetchImpl(`${JINA_URL}?${params}`, {
    method: "GET",
    redirect: "error",
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: "application/json",
      "user-agent": "deepseek-harness/free-search",
    },
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(20000)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Jina API key is invalid (HTTP ${response.status}) - update it in Settings > Plugins > Free Search`);
    }
    if (response.status === 429) {
      throw new Error("Jina rate limit exceeded (HTTP 429) - check your plan at jina.ai");
    }
    throw new Error(`Jina API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  const sources = (data.data ?? [])
    .filter((r) => r.url)
    .map((r) => ({
      url: r.url,
      ...(r.title ? { title: String(r.title) } : {}),
      ...(r.description ? { snippet: String(r.description).slice(0, 300) } : {}),
    }));
  return { sources: uniqueSources(sources, maxResults ?? 10), truncated: false };
}

export const freeSearchEngine = {
  apiVersion: 1,
  id: "jina",
  label: { zh: "Jina · 搜索", en: "Jina · Search" },
  link: "https://jina.ai/",
  time: false,
  requiresKey: ["JINA_API_KEY"],
  async search({ query, maxResults, keys, fetch, signal }) {
    return searchJina(query, maxResults, keys?.JINA_API_KEY ?? "", signal, fetch);
  },
};

export default freeSearchEngine;
