// Zhipu GLM Coding Plan Web Search MCP engine (webSearchPrime).
// CN:     https://open.bigmodel.cn/api/mcp/web_search_prime/mcp
// Global: https://api.z.ai/api/mcp/web_search_prime/mcp
// Auth:   Authorization: Bearer <ZHIPU_CODING_API_KEY> (Coding Plan key, isolated from standard ZHIPU_API_KEY)
import { uniqueSources } from "./shared.js";
import { zhipuRecency } from "./zhipu.js";
import { mcpCall, mcpContentText } from "../mcp_adapter.js";

export const ZHIPU_CODING_URLS = Object.freeze({
  cn: "https://open.bigmodel.cn/api/mcp/web_search_prime/mcp",
  global: "https://api.z.ai/api/mcp/web_search_prime/mcp",
});
export const ZHIPU_CODING_REGIONS = ["cn", "global"];
export const ZHIPU_CODING_TIMEOUT_MS = 20000;
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})/;

export function zhipuCodingEndpoint(region = "cn") {
  return String(region ?? "").trim().toLowerCase() === "global"
    ? ZHIPU_CODING_URLS.global
    : ZHIPU_CODING_URLS.cn;
}

/**
 * Parse a webSearchPrime MCP CallToolResult into normalized sources.
 * Supports direct JSON arrays, `{ search_result: [...] }` wrappers, and
 * double-encoded JSON strings returned by some MCP gateways.
 */
export function parseZhipuCodingResult(result) {
  const text = mcpContentText(result);
  if (!text) return [];
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Zhipu Coding MCP returned malformed JSON: ${text.slice(0, 200)}`);
  }
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      throw new Error(`Zhipu Coding MCP returned malformed nested JSON: ${data.slice(0, 200)}`);
    }
  }
  if (data && !Array.isArray(data) && data.error) {
    const code = data.error.code ?? "unknown";
    const message = data.error.message ?? "unknown error";
    throw new Error(`Zhipu Coding search error ${code}: ${message}`);
  }
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(data?.search_result)
      ? data.search_result
      : Array.isArray(data?.results)
        ? data.results
        : [];
  return rows
    .filter((row) => row && typeof (row.link ?? row.url) === "string" && String(row.link ?? row.url).trim())
    .map((row) => {
      const url = String(row.link ?? row.url).trim();
      const snippet = row.content ?? row.snippet ?? "";
      const date = ISO_DATE.exec(String(row.publish_date ?? row.publishedAt ?? "").trim());
      return {
        url,
        ...(row.title ? { title: String(row.title) } : {}),
        ...(snippet ? { snippet: String(snippet) } : {}),
        ...(date ? { publishedAt: date[1] } : {}),
      };
    });
}

export async function searchZhipuCoding(query, maxResults, apiKey, timeRange, signal, region = "cn") {
  if (!apiKey) throw new Error("Zhipu Coding search requires ZHIPU_CODING_API_KEY");
  const endpoint = zhipuCodingEndpoint(region);
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), 20);
  const recency = zhipuRecency(timeRange);
  const args = {
    search_query: String(query).slice(0, 70),
    ...(recency !== "noLimit" ? { search_recency_filter: recency } : {}),
  };
  const result = await mcpCall(
    endpoint,
    {
      authorization: `Bearer ${apiKey}`,
      "user-agent": "deepseek-harness/free-search",
    },
    "tools/call",
    {
      name: "webSearchPrime",
      arguments: args,
    },
    {
      timeoutMs: ZHIPU_CODING_TIMEOUT_MS,
      signal,
      label: "zhipu-coding",
    },
  );
  const sources = parseZhipuCodingResult(result);
  return { sources: uniqueSources(sources, limit), truncated: false };
}
