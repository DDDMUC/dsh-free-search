// Brave Search API engine (optional extension package).
// Endpoint: GET /res/v1/web/search, authenticated with X-Subscription-Token.
export const BRAVE_URL = "https://api.search.brave.com/res/v1/web/search";
export const BRAVE_TIMEOUT_MS = 15000;

const decodeEntities = (text) =>
  String(text)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

const stripTags = (html) =>
  decodeEntities(String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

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

export function braveFreshness(timeRange) {
  if (!timeRange) return undefined;
  if (typeof timeRange.after === "string" && timeRange.after) {
    const end = new Date().toISOString().slice(0, 10);
    return `${timeRange.after}to${end}`;
  }
  const days = Number(timeRange.days);
  if (!Number.isFinite(days) || days <= 0) return undefined;
  if (days <= 1) return "pd";
  if (days <= 7) return "pw";
  if (days <= 31) return "pm";
  return "py";
}

const RELATIVE_AGE = /^(?:about\s+|over\s+)?(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago$/i;
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})/;

const isoDate = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

function relativeDate(amount, unit, now) {
  const date = new Date(now);
  if (unit === "second") date.setUTCSeconds(date.getUTCSeconds() - amount);
  else if (unit === "minute") date.setUTCMinutes(date.getUTCMinutes() - amount);
  else if (unit === "hour") date.setUTCHours(date.getUTCHours() - amount);
  else if (unit === "day") date.setUTCDate(date.getUTCDate() - amount);
  else if (unit === "week") date.setUTCDate(date.getUTCDate() - 7 * amount);
  else if (unit === "month") date.setUTCMonth(date.getUTCMonth() - amount);
  else date.setUTCFullYear(date.getUTCFullYear() - amount);
  return date.toISOString().slice(0, 10);
}

export function bravePublishedAt(item, now = Date.now()) {
  const pageAge = typeof item?.page_age === "string" ? item.page_age.trim() : "";
  const fromPageAge = ISO_DATE.exec(pageAge);
  if (fromPageAge) return fromPageAge[1];
  const age = typeof item?.age === "string" ? item.age.trim() : "";
  if (!age) return "";
  const relative = RELATIVE_AGE.exec(age);
  if (relative) return relativeDate(Number(relative[1]), relative[2].toLowerCase(), now);
  const parsed = Date.parse(age);
  return Number.isFinite(parsed) ? isoDate(new Date(parsed)) : "";
}

export function parseBraveResponse(text, now = Date.now()) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Brave returned malformed JSON");
  }
  const rows = data?.web?.results;
  if (!Array.isArray(rows)) return [];
  return rows.map((item) => ({
    title: stripTags(String(item?.title ?? "")),
    url: String(item?.url ?? ""),
    snippet: stripTags(String(item?.description ?? "")),
    publishedAt: bravePublishedAt(item, now),
  }));
}

export async function searchBrave(query, maxResults, apiKey, timeRange, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("Brave search requires BRAVE_API_KEY");
  const count = Math.min(Math.max(maxResults ?? 10, 1), 20);
  const params = new URLSearchParams({ q: String(query).slice(0, 400), count: String(count) });
  const freshness = braveFreshness(timeRange);
  if (freshness !== undefined) params.set("freshness", freshness);

  const response = await fetchImpl(`${BRAVE_URL}?${params.toString()}`, {
    method: "GET",
    redirect: "error",
    headers: {
      accept: "application/json",
      "x-subscription-token": apiKey,
      "user-agent": "deepseek-harness/free-search",
    },
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(BRAVE_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Brave auth failed (HTTP ${response.status}) - check BRAVE_API_KEY (brave.com/search/api)`);
    }
    if (response.status === 429) {
      throw new Error("Brave rate limited (HTTP 429) - free plan is $5 credit/month (~1000 queries)");
    }
    throw new Error(`Brave API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const sources = uniqueSources(parseBraveResponse(await response.text()), count);
  return { sources, truncated: false };
}

export const freeSearchEngine = {
  apiVersion: 1,
  id: "brave",
  label: { zh: "Brave Search", en: "Brave Search" },
  link: "https://api-dashboard.search.brave.com",
  time: true,
  requiresKey: ["BRAVE_API_KEY"],
  async search({ query, maxResults, timeRange, keys, fetch, signal }) {
    return searchBrave(query, maxResults, keys?.BRAVE_API_KEY ?? "", timeRange, signal, fetch);
  },
};

export default freeSearchEngine;
