// Gemini Interactions web_search engine (optional extension package).
const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
const GEMINI_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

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

function geminiInteractionsUrl(baseUrl) {
  const base = (typeof baseUrl === "string" && baseUrl.trim() ? baseUrl.trim() : GEMINI_DEFAULT_BASE_URL).replace(/\/+$/, "");
  return base.endsWith("/interactions") ? base : base + "/interactions";
}

export async function searchGemini(query, maxResults, apiKey, options, signal, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error("Gemini search requires GEMINI_API_KEY");
  const model = (typeof options?.model === "string" && options.model.trim()) || (typeof options?.geminiModel === "string" && options.geminiModel.trim()) || GEMINI_DEFAULT_MODEL;
  const response = await fetchImpl(geminiInteractionsUrl(options?.baseUrl ?? options?.geminiBaseUrl), {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify({
      model,
      input: String(query),
      tools: [{ type: "google_search" }],
    }),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(45000)]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new Error("Gemini API key or request rejected (HTTP " + response.status + ") - check GEMINI_API_KEY and the model name. " + detail.slice(0, 160));
    }
    if (response.status === 429) {
      throw new Error("Gemini rate limit or quota exceeded (HTTP 429) - check your Google AI Studio quota");
    }
    throw new Error("Gemini search API error (HTTP " + response.status + "): " + detail.slice(0, 200));
  }
  const data = await response.json();
  if (data?.error) {
    throw new Error("Gemini response failed: " + (data.error.message ?? JSON.stringify(data.error).slice(0, 200)));
  }
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  let answer = typeof data?.output_text === "string" ? data.output_text : "";
  const sources = [];
  for (const step of steps) {
    if (!step || step.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const block of step.content) {
      if (!block || block.type !== "text") continue;
      const text = typeof block.text === "string" ? block.text : "";
      if (!answer && text.trim()) answer = text;
      for (const annotation of block.annotations ?? []) {
        if (annotation?.type !== "url_citation" || typeof annotation.url !== "string" || !annotation.url) continue;
        sources.push({
          url: annotation.url,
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
  id: "gemini",
  label: { zh: "Gemini · 模型内置", en: "Gemini · Built-in search" },
  link: "https://aistudio.google.com/apikey",
  time: false,
  explicitOnly: true,
  requiresKey: ["GEMINI_API_KEY"],
  keyFallbacks: { GEMINI_API_KEY: ["GOOGLE_API_KEY"] },
  options: {
    model: { config: "geminiModel", mcpEnv: "MCP_GEMINI_MODEL" },
    baseUrl: { config: "geminiBaseUrl", mcpEnv: "MCP_GEMINI_BASE_URL" },
  },
  async search({ query, maxResults, keys, fetch, signal, options }) {
    return searchGemini(query, maxResults, keys?.GEMINI_API_KEY ?? "", options, signal, fetch);
  },
};

export default freeSearchEngine;
