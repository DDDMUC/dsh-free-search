// Stage prompts and resilient JSON extraction for Deep Research v2.

export function parseJsonBlock(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  // 1. Prefer fenced ```json ... ``` blocks.
  for (const match of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    try {
      return JSON.parse(match[1].trim());
    } catch {
      // Try next block.
    }
  }
  // 2. Direct parse.
  try {
    return JSON.parse(raw);
  } catch {
    // Try extracting outermost object/array slice.
  }
  const objStart = raw.indexOf("{");
  const arrStart = raw.indexOf("[");
  const start =
    objStart >= 0 && arrStart >= 0 ? Math.min(objStart, arrStart) : Math.max(objStart, arrStart);
  if (start < 0) return null;
  const open = raw[start];
  const close = open === "{" ? "}" : "]";
  const end = raw.lastIndexOf(close);
  if (end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function detectLanguage(topic) {
  return /[\u3400-\u9fff]/.test(String(topic ?? "")) ? "zh" : "en";
}

export function buildPlannerPrompt({ topic, rounds }) {
  return [
    "# Stage 1: Research Planner",
    "",
    `Topic: ${topic}`,
    `Round budget: ${rounds}`,
    "",
    "Create a structured, non-overlapping research plan. Include counter-evidence / criticism queries so the report does not suffer from confirmation bias.",
    "Do NOT run web searches in this step. Return ONLY a single JSON block matching this exact schema:",
    "```json",
    JSON.stringify(
      {
        language: detectLanguage(topic),
        scope: "1-2 sentence scope statement",
        subQuestions: [
          {
            id: "Q1",
            question: "Specific non-overlapping sub-question",
            angle: "definition | evidence | benchmark | tradeoff | timeline | criticism",
            targetSourceTypes: ["primary", "academic"],
            searchQueries: ["search query 1", "search query 2"],
            priority: "high",
          },
        ],
        keyMetricsToVerify: ["concrete metric/number/date requiring >=2 independent sources"],
        counterQueries: ["criticism / limitation / failure mode query"],
      },
      null,
      2,
    ),
    "```",
    "Rules: 3 to 6 subQuestions. At least 1 counterQuery. Keep JSON valid and concise.",
  ].join("\n");
}

export function buildCollectorPrompt({ topic, subQuestion, extraQueries = [] }) {
  const queries = [...(subQuestion.searchQueries ?? []), ...extraQueries].filter(Boolean);
  return [
    "# Stage 2: Evidence Collector",
    "",
    `Topic: ${topic}`,
    `Sub-question (${subQuestion.id}): ${subQuestion.question}`,
    `Suggested queries: ${queries.join(" | ") || subQuestion.question}`,
    `Preferred source tiers: ${(subQuestion.targetSourceTypes ?? ["primary", "academic"]).join(", ")}`,
    "",
    "Instructions:",
    "- Use `web_search` to discover sources and `web_fetch` to read the strongest primary pages (not just snippets).",
    "- Prefer primary docs, official filings, academic papers, or independent benchmarks over aggregators/SEO blogs.",
    "- Record exact verbatim excerpts (numbers, dates, quotes) so downstream verification can match them.",
    "- Do NOT write the final report. Do NOT invent URLs or quotes.",
    "",
    "Return ONLY a single JSON block:",
    "```json",
    JSON.stringify(
      {
        subQ: subQuestion.id,
        evidence: [
          {
            url: "https://exact-fetched-url",
            title: "Page title",
            publishedAt: "YYYY-MM-DD or empty",
            sourceTier: "primary | academic | secondary | forum",
            fetchedOk: true,
            verbatimExcerpt: "Exact short quote containing key numbers/facts from the fetched page",
            claims: ["One atomic factual claim supported by verbatimExcerpt"],
          },
        ],
      },
      null,
      2,
    ),
    "```",
    "Collect 3 to 6 high-signal, domain-diverse sources.",
  ].join("\n");
}

export function buildCriticPrompt({ topic, plan, evidenceIndex, round, maxRounds }) {
  return [
    "# Stage 3: Gap & Contradiction Critic",
    "",
    `Topic: ${topic}`,
    `Completed round: ${round} / ${maxRounds}`,
    "",
    "Research plan:",
    "```json",
    JSON.stringify(plan.subQuestions, null, 2),
    "```",
    "",
    "Evidence ledger index (compact):",
    "```json",
    JSON.stringify(evidenceIndex, null, 2),
    "```",
    "",
    "Evaluate every sub-question honestly. Look for: (1) unanswered questions, (2) single-source-only claims, (3) conflicting numbers/facts across sources, (4) missing counter-evidence.",
    "Do NOT search in this step. Return ONLY a single JSON block:",
    "```json",
    JSON.stringify(
      {
        stop: false,
        reason: "short reason to continue or stop",
        coverage: [{ id: "Q1", status: "covered | thin | unanswered | conflicting", note: "brief note" }],
        followUp: [{ subQ: "Q1", queries: ["targeted gap or contradiction-checking query"] }],
        contradictions: [{ topic: "what disagrees", evidenceIds: ["E1", "E4"] }],
      },
      null,
      2,
    ),
    "```",
    "Set `stop: true` if every high-priority sub-question is `covered` with sufficient independent sources, or if this was the final allowed round.",
  ].join("\n");
}

export function buildOutlinePrompt({ topic, plan, evidenceIndex, contradictions = [], lang }) {
  return [
    "# Stage 4a: Report Outline",
    "",
    `Topic: ${topic}`,
    `Language: ${lang}`,
    "",
    "Sub-questions:",
    "```json",
    JSON.stringify(plan.subQuestions, null, 2),
    "```",
    "",
    "Available evidence index:",
    "```json",
    JSON.stringify(evidenceIndex, null, 2),
    "```",
    contradictions.length > 0 ? `\nKnown contradictions to address:\n${JSON.stringify(contradictions, null, 2)}` : "",
    "",
    "Design a tight, analytical outline mapping each section ONLY to the relevant `evidenceIds` (do not dump every ID into every section).",
    "Return ONLY a single JSON block:",
    "```json",
    JSON.stringify(
      {
        title: "Report title",
        sections: [
          {
            id: "s1",
            heading: "Section heading",
            goal: "What this section must answer/compare",
            includeTable: false,
            evidenceIds: ["E1", "E2"],
          },
        ],
      },
      null,
      2,
    ),
    "```",
  ].join("\n");
}

export function buildSectionPrompt({ topic, title, section, evidenceItems, contradictions = [], lang }) {
  return [
    "# Stage 4b: Section Writer",
    "",
    `Report: ${title} (Topic: ${topic})`,
    `Language: ${lang}`,
    `Write ONLY this section: ## ${section.heading}`,
    `Goal: ${section.goal}`,
    section.includeTable ? "Include a concise Markdown comparison table if numbers/features allow." : "",
    "",
    "Assigned evidence (use ONLY facts supported here; never invent URLs or numbers):",
    "```json",
    JSON.stringify(evidenceItems, null, 2),
    "```",
    contradictions.length > 0 ? `\nDisagreements to report transparently (do not silently pick one): ${JSON.stringify(contradictions)}` : "",
    "",
    "Citation rules:",
    "- Cite every factual claim inline as `[label](url) [E#]` using the exact URL and `id` from the assigned evidence.",
    "- Preserve exact numbers and dates verbatim from `verbatimExcerpt` / `claims`.",
    "- Start directly with `## " + section.heading + "`. Do NOT write an executive summary or `## Sources` list.",
  ].join("\n");
}

export function buildSynthesisPrompt({ topic, title, sections, auditSummary, lang }) {
  const joined = sections.map((s) => `### ${s.heading}\n${s.body.slice(0, 1200)}`).join("\n\n");
  return [
    "# Stage 4c: Executive Summary & Caveats",
    "",
    `Report title: ${title} (Topic: ${topic})`,
    `Language: ${lang}`,
    "",
    "Completed sections (excerpted):",
    joined,
    "",
    "Verification audit:",
    auditSummary,
    "",
    "Return ONLY two short Markdown sections (no `# title`, no `## Sources`):",
    "1. A 3-6 sentence direct answer / executive summary highlighting the strongest conclusions.",
    "2. `## Caveats & Limitations` summarizing conflicting evidence, gaps, and any unverified audit items.",
  ].join("\n");
}

export function buildLegacyPrompt(query, rounds, subagents, methods) {
  const n = Math.max(0, Math.min(8, Number(subagents) || 0));
  const r = Math.max(1, Math.min(10, Number(rounds) || 2));
  return [
    "# Deep research task",
    "",
    `Topic: ${query}`,
    "",
    "Follow this method:",
    methods,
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
  ].join("\n");
}
