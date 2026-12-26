// Deep Research provider: v2 6-stage Evidence-First pipeline when the host
// supplies `v2: true` and `runDir`; falls back to the classic single-prompt
// v1 contract otherwise.
//
// Contract (apiVersion 1):
//   research({ query, rounds, host, signal })
//     host.subagents  number of parallel subagents the host allows (0 = none)
//     host.run({ prompt, title, waitChildren, signal }) -> { text, sessionId }
//     host.v2?        optional flag enabling the 6-stage orchestrator
//     host.runDir?    optional artifact directory for plan/evidence/audit/metrics
//     host.fetchPage? optional deterministic page text fetcher for quote audit
//     host.onProgress? optional progress listener
//   returns { report, sources: [{ url, title? }], sessionId, timedOut?, runDir?, audit?, metrics? }
import fs from "node:fs";
import { runPipeline } from "./orchestrator.js";
import { buildLegacyPrompt } from "./prompts.js";

const METHODS = fs.readFileSync(new URL("../methods.md", import.meta.url), "utf8").trim();

/** Links from the report, in order, deduplicated by URL. */
function extractSources(report) {
  const out = [];
  const seen = new Set();
  const add = (url, title) => {
    const clean = String(url ?? "").trim().replace(/[),.;]+$/, "");
    if (!/^https?:\/\//i.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push({ url: clean, ...(title ? { title: String(title).trim() } : {}) });
  };
  for (const match of report.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) add(match[2], match[1]);
  for (const match of report.matchAll(/(?<![(<\[])(https?:\/\/[^\s<>)"'\]]+)/g)) add(match[1]);
  return out.slice(0, 50);
}

export const freeResearchProvider = {
  apiVersion: 1,
  id: "deepresearch",
  label: { zh: "深度研究", en: "Deep Research" },
  requiresKey: [],
  async research({ query, rounds, host, signal } = {}) {
    const topic = String(query ?? "").trim();
    if (topic === "") throw new Error("deep research requires a non-empty topic");
    if (!host || typeof host.run !== "function") throw new Error("the host does not provide a research session runner");
    if (host.v2 === true && typeof host.runDir === "string" && host.runDir.trim() !== "") {
      const out = await runPipeline({ query: topic, rounds, host, signal });
      if (!String(out?.report ?? "").trim()) throw new Error("the research session ended without a report");
      return out;
    }
    const prompt = buildLegacyPrompt(topic, rounds, host.subagents, METHODS);
    const result = await host.run({ prompt, title: topic, waitChildren: true, signal });
    const report = String(result?.text ?? result ?? "").trim();
    if (report === "") throw new Error("the research session ended without a report");
    return { report, sources: extractSources(report), sessionId: String(result?.sessionId ?? ""), timedOut: result?.timedOut === true };
  },
};
