// Bocha Web Search engine (optional extension package).
const BOCHA_URL = "https://api.bochaai.com/v1/web-search";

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

function bochaFreshness(timeRange) {
  if (!timeRange || typeof timeRange !== "object") return "noLimit";
  if (typeof timeRange.after === "string" && /^\d{4}-\d{2}-\d{2}$/.test(timeRange.after)) {
    const today = new Date().toISOString().slice(0, 10);
    return timeRange.after <= today ? `${timeRange.after}..${today}` : "noLimit";
  }
  if (typeof timeRange.days === "number" && Number.isFinite(timeRange.days) && timeRange.days > 0) {
    if (timeRange.days <= 1) return "oneDay";
    if (timeRange.days <= 7) return "oneWeek";
    if (timeRange.days <= 30) return "oneMonth";
    return "oneYear";
  }
  return "noLimit";
}

function day(value) {
  if (!value) return "";
  const text = String(value).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : "";
}

export async function searchBocha(query, maxResults, apiKey, timeRange, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("Bocha search requires BOCHA_API_KEY");
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), 50);
  const body = {
    query,
    freshness: bochaFreshness(timeRange),
    summary: true,
    count: limit,
  };
  const response = await fetchImpl(BOCHA_URL, {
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
      throw new Error(`Bocha API key is invalid (HTTP ${response.status}) - update it in Settings > Plugins > Free Search`);
    }
    if (response.status === 402) {
      throw new Error("Bocha balance exhausted (HTTP 402) - check your quota on open.bochaai.com");
    }
    if (response.status === 429) {
      throw new Error("Bocha rate limit exceeded (HTTP 429)");
    }
    throw new Error(`Bocha API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  if (typeof data?.code === "number" && data.code !== 200) {
    throw new Error(`Bocha API error (${data.code}): ${String(data.msg || "").slice(0, 200)}`);
  }
  const items = Array.isArray(data?.data?.webPages?.value) ? data.data.webPages.value : [];
  const sources = items
    .filter((r) => r?.url)
    .map((r) => {
      const title = r.name || r.title || "";
      const snippet = r.summary || r.snippet || "";
      const publishedAt = day(r.datePublished || r.dateLastCrawled);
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
  id: "bocha",
  label: { zh: "Bocha · 博查搜索", en: "Bocha Search" },
  link: "https://open.bochaai.com",
  time: true,
  requiresKey: ["BOCHA_API_KEY"],
  async search({ query, maxResults, timeRange, keys, fetch, signal }) {
    return searchBocha(query, maxResults, keys?.BOCHA_API_KEY ?? "", timeRange, signal, fetch);
  },
};

export default freeSearchEngine;
