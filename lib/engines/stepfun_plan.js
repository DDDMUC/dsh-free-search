// StepFun Step Plan Web Search MCP engine (StepSearch MCP).
// Endpoint: https://api.stepfun.com/step_plan/v1/mcp/web_search/mcp
// Auth:     Authorization: Bearer <STEPFUN_PLAN_API_KEY> (isolated from pay-as-you-go STEPFUN_API_KEY)
// Billing:  web_search is billed at ¥0.04/call from the shared Step Plan monthly Credit pool.
import { uniqueSources } from "./shared.js";
import { mcpCall, mcpContentText } from "../mcp_adapter.js";

export const STEPFUN_PLAN_URL = "https://api.stepfun.com/step_plan/v1/mcp/web_search/mcp";
export const STEPFUN_PLAN_TIMEOUT_MS = 20000;
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})/;

/**
 * Parse a StepSearch MCP `web_search` CallToolResult into normalized sources.
 * Supports direct arrays, `{ results }`, `{ search_result }`, `{ data }` wrappers,
 * and double-encoded JSON strings returned by MCP gateways.
 */
export function parseStepfunPlanResult(result) {
  const text = mcpContentText(result);
  if (!text) return [];
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`StepFun Plan MCP returned malformed JSON: ${text.slice(0, 200)}`);
  }
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      throw new Error(`StepFun Plan MCP returned malformed nested JSON: ${data.slice(0, 200)}`);
    }
  }
  if (data && !Array.isArray(data) && data.error) {
    const code = data.error.code ?? data.error.type ?? "unknown";
    const message = data.error.message ?? "unknown error";
    throw new Error(`StepFun Plan search error ${code}: ${message}`);
  }
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? data.results
      : Array.isArray(data?.search_result)
        ? data.search_result
        : Array.isArray(data?.data)
          ? data.data
          : [];
  return rows
    .filter((row) => row && typeof (row.url ?? row.link) === "string" && String(row.url ?? row.link).trim())
    .map((row) => {
      const url = String(row.url ?? row.link).trim();
      const rawSnippet = row.snippet ? String(row.snippet) : (row.content ? String(row.content) : "");
      const snippet = rawSnippet.trim().slice(0, 400);
      const date = ISO_DATE.exec(String(row.time ?? row.publish_date ?? row.publishedAt ?? "").trim());
      return {
        url,
        ...(row.title ? { title: String(row.title) } : {}),
        ...(snippet ? { snippet } : {}),
        ...(date ? { publishedAt: date[1] } : {}),
      };
    });
}

export async function searchStepfunPlan(query, maxResults, apiKey, _timeRange, signal) {
  if (!apiKey) throw new Error("StepFun Step Plan search requires STEPFUN_PLAN_API_KEY");
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), 20);
  const result = await mcpCall(
    STEPFUN_PLAN_URL,
    {
      authorization: `Bearer ${apiKey}`,
      "user-agent": "deepseek-harness/free-search",
    },
    "tools/call",
    {
      name: "web_search",
      arguments: { query: String(query) },
    },
    {
      timeoutMs: STEPFUN_PLAN_TIMEOUT_MS,
      signal,
      label: "stepfun-plan",
    },
  );
  const sources = parseStepfunPlanResult(result);
  return { sources: uniqueSources(sources, limit), truncated: false };
}
