// Deep Research provider: the method lives here, the host runs the session.
//
// Contract (apiVersion 1):
//   research({ query, rounds, host, signal })
//     host.subagents  number of parallel subagents the host allows (0 = none)
//     host.run({ prompt, title, waitChildren, signal }) -> { text, sessionId }
//   returns { report, sources: [{ url, title? }] }
import fs from "node:fs";

const METHODS = fs.readFileSync(new URL("../methods.md", import.meta.url), "utf8").trim();

function buildPrompt(query, rounds, subagents) {
  const n = Math.max(0, Math.min(8, Number(subagents) || 0));
  const r = Math.max(1, Math.min(10, Number(rounds) || 2));
  const lines = [
    "# Deep research task",
    "",
    `Topic: ${query}`,
    "",
    "Follow this method:",
    METHODS,
    "",
    "Execution constraints:",
    `- This run has ${r} round(s). Round 1 must answer the sub-questions; later rounds only fill the gaps you list after the previous round.`,
    n > 0
      ? `- You may dispatch up to ${n} subagents in parallel, one per sub-question. Use the host's subagent tool if it is available; each subagent gathers evidence and returns a short brief with URLs, never the final report.`
      : "- Do not dispatch subagents; do the searches yourself, sequentially or with the host's parallel search tool.",
    "- Wait for every dispatched subagent to return before writing or revising the report.",
    "- Search with web_search, read pages with web_fetch, and do not invent facts or URLs.",
    "- Return exactly one Markdown report. Start with a 3–6 sentence answer, then evidence by sub-question, then caveats, then a `## Sources` section with one link per line.",
    "- Cite claims inline as [source](url). Write in the language of the topic.",
    "",
    "Do not ask follow-up questions; if something cannot be verified, say so in the report.",
  ];
  return lines.join("\n");
}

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
    const prompt = buildPrompt(topic, rounds, host.subagents);
    const result = await host.run({ prompt, title: topic, waitChildren: true, signal });
    const report = String(result?.text ?? result ?? "").trim();
    if (report === "") throw new Error("the research session ended without a report");
    return { report, sources: extractSources(report), sessionId: String(result?.sessionId ?? ""), timedOut: result?.timedOut === true };
  },
};
