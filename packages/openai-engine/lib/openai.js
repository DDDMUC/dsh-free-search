// OpenAI Responses web_search engine (optional extension package).
const OPENAI_DEFAULT_MODEL = "gpt-6-luna";
const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";

const TRACKING_PARAMS = new Set([
  "gclid", "gclsrc", "dclid", "yclid", "fbclid", "igshid", "ttclid", "msclkid",
  "mc_cid", "mc_eid", "_gl", "spm", "spm_id_from", "vd_source", "share_medium",
  "share_source", "share_plat",
]);

function stripTags(html) {
  return String(html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTrackingParams(url) {
  const raw = String(url ?? "");
  if (!raw) return raw;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return raw;
  }
  let changed = false;
  for (const key of [...parsed.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (TRACKING_PARAMS.has(lower) || lower.startsWith("utm_")) {
      parsed.searchParams.delete(key);
      changed = true;
    }
  }
  return changed ? parsed.toString() : raw;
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

function openaiResponsesUrl(baseUrl) {
  const base = (typeof baseUrl === "string" && baseUrl.trim() ? baseUrl.trim() : OPENAI_DEFAULT_BASE_URL).replace(/\/+$/, "");
  return base.endsWith("/responses") ? base : base + "/responses";
}

export async function searchOpenai(query, maxResults, apiKey, options, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("OpenAI search requires OPENAI_API_KEY");
  const model = (typeof options?.model === "string" && options.model.trim()) || (typeof options?.openaiModel === "string" && options.openaiModel.trim()) || OPENAI_DEFAULT_MODEL;
  const response = await fetchImpl(openaiResponsesUrl(options?.baseUrl ?? options?.openaiBaseUrl), {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + apiKey,
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify({ model, input: String(query), tools: [{ type: "web_search" }] }),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(45000)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error("OpenAI API key is invalid (HTTP " + response.status + ") - update it in Settings > Plugins > Free Search");
    }
    if (response.status === 429) {
      throw new Error("OpenAI rate limit or quota exceeded (HTTP 429) - check your OpenAI usage/limits");
    }
    throw new Error("OpenAI search API error (HTTP " + response.status + "): " + detail.slice(0, 200));
  }
  const data = await response.json();
  if (data?.error) {
    throw new Error("OpenAI response failed: " + (data.error.message ?? JSON.stringify(data.error).slice(0, 200)));
  }
  const sources = [];
  for (const item of data.output ?? []) {
    if (!item || item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      const text = typeof part?.text === "string" ? part.text : "";
      for (const annotation of part?.annotations ?? []) {
        if (annotation?.type !== "url_citation" || typeof annotation.url !== "string" || !annotation.url) continue;
        sources.push({
          url: stripTrackingParams(annotation.url),
          ...(annotation.title ? { title: String(annotation.title) } : {}),
          ...(text.trim() ? { snippet: stripTags(text).slice(0, 300) } : {}),
        });
      }
    }
  }
  return { sources: uniqueSources(sources, maxResults ?? 10), truncated: false };
}

export const freeSearchEngine = {
  apiVersion: 1,
  id: "openai",
  label: { zh: "OpenAI · 模型内置", en: "OpenAI · Built-in search" },
  link: "https://platform.openai.com/api-keys",
  time: false,
  explicitOnly: true,
  requiresKey: ["OPENAI_API_KEY"],
  options: {
    model: { config: "openaiModel", mcpEnv: "MCP_OPENAI_MODEL" },
    baseUrl: { config: "openaiBaseUrl", mcpEnv: "MCP_OPENAI_BASE_URL" },
  },
  async search({ query, maxResults, keys, fetch, signal, options }) {
    return searchOpenai(query, maxResults, keys?.OPENAI_API_KEY ?? "", options, signal, fetch);
  },
};

export default freeSearchEngine;
