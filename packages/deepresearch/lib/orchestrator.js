// 6-stage Evidence-First Deep Research orchestrator (Phase 1).
//
// Stages:
//   1. Planner -> plan.json (sub-questions, key metrics, counter-queries)
//   2. Parallel Collectors -> evidence.jsonl (+ cached pages/*.txt when host.fetchPage exists)
//   3. Gap & Contradiction Critic -> gaps.json (targeted follow-up or early stop)
//   4. Outline -> Section-by-Section Writers (each sees only its assigned evidence)
//   5. Deterministic Citation & Grounding Auditor -> audit.json
//   6. Assembly + Executive Summary + Verification Summary + metrics.json
//
// Gracefully falls back when a host returns freeform Markdown instead of JSON
// (e.g., older models or minimal integration test mocks).
import { auditReport, formatAuditSummary } from "./auditor.js";
import {
  buildCollectorPrompt,
  buildCriticPrompt,
  buildOutlinePrompt,
  buildSectionPrompt,
  buildSynthesisPrompt,
  buildPlannerPrompt,
  detectLanguage,
  parseJsonBlock,
} from "./prompts.js";
import { createRunStore } from "./store.js";

function checkAbort(signal) {
  if (signal?.aborted) {
    const err = new Error("deep research was cancelled");
    err.code = "research-cancelled";
    throw err;
  }
}

async function mapWithLimit(items, limit, worker) {
  const cap = Math.max(1, Number(limit) || 1);
  const results = new Array(items.length);
  let next = 0;
  const runWorker = async () => {
    while (next < items.length) {
      const idx = next;
      next += 1;
      results[idx] = await worker(items[idx], idx);
    }
  };
  const workers = Array.from({ length: Math.min(cap, items.length) }, runWorker);
  await Promise.all(workers);
  return results;
}

function compactIndex(entries) {
  return entries.map((e) => ({
    id: e.id,
    subQ: e.subQ,
    url: e.url,
    domain: e.domain,
    title: e.title,
    sourceTier: e.sourceTier,
    fetchedOk: e.fetchedOk,
    claims: e.claims.slice(0, 4),
    excerpt: e.verbatimExcerpt.slice(0, 220),
  }));
}

function extractSourcesFromMarkdown(markdown) {
  const out = [];
  const seen = new Set();
  const add = (url, title) => {
    const clean = String(url ?? "").trim().replace(/[),.;]+$/, "");
    if (!/^https?:\/\//i.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push({ url: clean, ...(title ? { title: String(title).trim() } : {}) });
  };
  for (const m of String(markdown ?? "").matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) add(m[2], m[1]);
  for (const m of String(markdown ?? "").matchAll(/(?<![(<\[])(https?:\/\/[^\s<>)"'\]]+)/g)) add(m[1]);
  return out.slice(0, 50);
}

function buildSourcesSection(entries) {
  if (entries.length === 0) return "## Sources\n- (none)";
  const lines = ["## Sources"];
  for (const e of entries) {
    const meta = [e.sourceTier, e.publishedAt].filter(Boolean).join(" · ");
    lines.push(`- [${e.id}] [${e.title || e.url}](${e.url})${meta ? ` (${meta})` : ""}`);
  }
  return lines.join("\n");
}

function normalizePlan(parsed, topic) {
  const lang = parsed?.language || detectLanguage(topic);
  const rawSubs = Array.isArray(parsed?.subQuestions) ? parsed.subQuestions : [];
  const subQuestions = rawSubs
    .filter((q) => q && String(q.question ?? "").trim() !== "")
    .slice(0, 6)
    .map((q, i) => ({
      id: String(q.id || `Q${i + 1}`).trim(),
      question: String(q.question).trim(),
      angle: String(q.angle || "evidence").trim(),
      targetSourceTypes: Array.isArray(q.targetSourceTypes) ? q.targetSourceTypes : ["primary", "academic"],
      searchQueries: Array.isArray(q.searchQueries) ? q.searchQueries.map(String).filter(Boolean).slice(0, 4) : [],
      priority: String(q.priority || "high").trim(),
    }));
  if (subQuestions.length === 0) return null;
  const counterQueries = Array.isArray(parsed?.counterQueries)
    ? parsed.counterQueries.map(String).filter(Boolean).slice(0, 4)
    : [];
  const keyMetricsToVerify = Array.isArray(parsed?.keyMetricsToVerify)
    ? parsed.keyMetricsToVerify.map(String).filter(Boolean).slice(0, 8)
    : [];
  return { topic, language: lang, scope: String(parsed?.scope ?? "").trim(), subQuestions, keyMetricsToVerify, counterQueries };
}

export async function runPipeline({ query, rounds = 2, host, signal }) {
  const topic = String(query ?? "").trim();
  const maxRounds = Math.max(1, Math.min(10, Number(rounds) || 2));
  const concurrency = Math.max(1, Math.min(8, Number(host.subagents) || 1));
  const store = createRunStore(host.runDir);
  const startedAt = Date.now();
  const stageMetrics = [];
  let lastSessionId = "";
  let anyTimedOut = false;

  const progress = (stage, detail = {}) => {
    try {
      host.onProgress?.({ stage, runDir: store.dir, ...detail });
    } catch {
      // Never let UI observers break the research pipeline.
    }
  };

  const runStage = async (name, prompt, title) => {
    checkAbort(signal);
    const t0 = Date.now();
    progress(name, { status: "start", title });
    const res = await host.run({ prompt, title: title || `${topic} [${name}]`, waitChildren: false, signal });
    const text = String(res?.text ?? res ?? "").trim();
    if (res?.sessionId) lastSessionId = String(res.sessionId);
    if (res?.timedOut === true) anyTimedOut = true;
    const durationMs = Date.now() - t0;
    stageMetrics.push({ stage: name, durationMs, chars: text.length, timedOut: res?.timedOut === true });
    progress(name, { status: "done", durationMs, chars: text.length });
    return { text, timedOut: res?.timedOut === true, sessionId: String(res?.sessionId ?? "") };
  };

  const ingestEvidence = async (subQ, text) => {
    const parsed = parseJsonBlock(text);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.evidence) ? parsed.evidence : [];
    let added = 0;
    for (const item of list) {
      if (!item || !item.url) continue;
      let pageText = "";
      if (typeof host.fetchPage === "function" && item.fetchedOk !== false) {
        try {
          const fetched = await host.fetchPage(item.url, { signal });
          if (typeof fetched === "string") pageText = fetched;
          else if (typeof fetched?.text === "string") pageText = fetched.text;
        } catch {
          // Keep collector's excerpt if deterministic re-fetch fails.
        }
      }
      const entry = store.addEvidence({ ...item, subQ }, { pageText });
      if (entry) added += 1;
    }
    store.flushEvidence();
    return added;
  };

  // ---- Stage 1: Planner ----
  const planRes = await runStage("planner", buildPlannerPrompt({ topic, rounds: maxRounds }), `${topic} [plan]`);
  const parsedPlan = parseJsonBlock(planRes.text);
  const plan = normalizePlan(parsedPlan, topic);

  // Graceful fallback: if the host returned a finished freeform Markdown report
  // (e.g., weak model or single-shot mock), audit it and emit metrics cleanly.
  if (!plan) {
    const fallbackReport = planRes.text;
    const audit = auditReport(fallbackReport, store);
    store.writeAudit(audit);
    const metrics = {
      mode: "fallback-single-pass",
      query: topic,
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      stages: stageMetrics,
      roundsExecuted: 1,
      subQuestions: 0,
      ...store.stats(),
      audit: {
        totalClaims: audit.totalClaims,
        verifiedClaims: audit.verifiedClaims,
        unknownUrls: audit.unknownUrls.length,
        passRate: audit.passRate,
      },
      reportChars: fallbackReport.length,
    };
    store.writeMetrics(metrics);
    return {
      report: fallbackReport,
      sources: extractSourcesFromMarkdown(fallbackReport),
      sessionId: lastSessionId,
      timedOut: anyTimedOut,
      runDir: store.dir,
      audit,
      metrics,
    };
  }

  const lang = plan.language || detectLanguage(topic);
  store.writePlan(plan);

  // ---- Stage 2 & 3: Collect + Gap/Contradiction Critic Loop ----
  let roundsExecuted = 0;
  let contradictions = [];
  let pendingFollowUp = new Map(); // subQ -> string[]

  for (let round = 1; round <= maxRounds; round += 1) {
    checkAbort(signal);
    roundsExecuted = round;

    const targets =
      round === 1
        ? plan.subQuestions.map((sq, idx) => ({
            subQuestion: sq,
            extraQueries: idx === 0 ? plan.counterQueries : [],
          }))
        : plan.subQuestions
            .filter((sq) => pendingFollowUp.has(sq.id))
            .map((sq) => ({ subQuestion: sq, extraQueries: pendingFollowUp.get(sq.id) ?? [] }));

    if (targets.length === 0) break;

    await mapWithLimit(targets, concurrency, async ({ subQuestion, extraQueries }) => {
      const collectorRes = await runStage(
        `collector-r${round}-${subQuestion.id}`,
        buildCollectorPrompt({ topic, subQuestion, extraQueries }),
        `${topic} [${subQuestion.id}]`,
      );
      await ingestEvidence(subQuestion.id, collectorRes.text);
    });

    if (round >= maxRounds || anyTimedOut) break;

    const criticRes = await runStage(
      `critic-r${round}`,
      buildCriticPrompt({ topic, plan, evidenceIndex: compactIndex(store.entries()), round, maxRounds }),
      `${topic} [critic r${round}]`,
    );
    const critic = parseJsonBlock(criticRes.text);
    if (!critic) break;
    store.writeGaps(critic);
    if (Array.isArray(critic.contradictions)) contradictions = critic.contradictions;
    if (critic.stop === true) break;
    pendingFollowUp = new Map();
    if (Array.isArray(critic.followUp)) {
      for (const item of critic.followUp) {
        if (item?.subQ && Array.isArray(item.queries) && item.queries.length > 0) {
          pendingFollowUp.set(String(item.subQ), item.queries.map(String).filter(Boolean).slice(0, 4));
        }
      }
    }
    if (pendingFollowUp.size === 0) break;
  }

  // ---- Stage 4: Outline -> Section-by-Section Writers ----
  const entries = store.entries();
  const evidenceIndex = compactIndex(entries);
  const outlineRes = await runStage(
    "outline",
    buildOutlinePrompt({ topic, plan, evidenceIndex, contradictions, lang }),
    `${topic} [outline]`,
  );
  const parsedOutline = parseJsonBlock(outlineRes.text);
  const reportTitle = String(parsedOutline?.title || topic).trim();
  const outlineSections =
    Array.isArray(parsedOutline?.sections) && parsedOutline.sections.length > 0
      ? parsedOutline.sections.slice(0, 10)
      : plan.subQuestions.map((sq, idx) => ({
          id: `s${idx + 1}`,
          heading: sq.question,
          goal: sq.question,
          includeTable: false,
          evidenceIds: entries.filter((e) => e.subQ === sq.id).map((e) => e.id),
        }));

  const draftedSections = await mapWithLimit(outlineSections, concurrency, async (section, idx) => {
    const secId = String(section.id || `s${idx + 1}`);
    const ids = Array.isArray(section.evidenceIds) ? section.evidenceIds.map((x) => String(x).toUpperCase()) : [];
    const assigned =
      ids.length > 0
        ? ids.map((id) => store.getById(id)).filter(Boolean)
        : entries.slice(0, 8);
    const secRes = await runStage(
      `writer-${secId}`,
      buildSectionPrompt({ topic, title: reportTitle, section, evidenceItems: assigned, contradictions, lang }),
      `${topic} [${secId}]`,
    );
    const body = secRes.text || `## ${section.heading}\n\n(No draft produced.)`;
    store.saveSection(secId, body);
    return { id: secId, heading: String(section.heading || secId), body };
  });

  // ---- Stage 5: Deterministic Citation & Grounding Audit ----
  const bodyDraft = draftedSections.map((s) => s.body).join("\n\n");
  const preAudit = auditReport(bodyDraft, store);
  const preAuditSummary = formatAuditSummary(preAudit, lang);

  // ---- Stage 6: Executive Summary & Final Assembly ----
  const synRes = await runStage(
    "synthesis",
    buildSynthesisPrompt({ topic, title: reportTitle, sections: draftedSections, auditSummary: preAuditSummary, lang }),
    `${topic} [summary]`,
  );

  const sourcesSection = buildSourcesSection(entries);
  const parts = [`# ${reportTitle}`];
  if (synRes.text) parts.push(synRes.text);
  parts.push(bodyDraft);
  parts.push(sourcesSection);
  const preliminaryReport = parts.join("\n\n").trim();

  // Final audit covers the complete report (including summary & sources).
  const audit = auditReport(preliminaryReport, store);
  const auditSummary = formatAuditSummary(audit, lang);
  const finalReport = `${preliminaryReport}\n\n${auditSummary}\n`;
  store.writeAudit(audit);

  const metrics = {
    mode: "v2-pipeline",
    query: topic,
    language: lang,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    stages: stageMetrics,
    roundsExecuted,
    subQuestions: plan.subQuestions.length,
    contradictionsFound: contradictions.length,
    ...store.stats(),
    audit: {
      totalClaims: audit.totalClaims,
      verifiedClaims: audit.verifiedClaims,
      unknownUrls: audit.unknownUrls.length,
      unfetchedUrls: audit.unfetchedUrls.length,
      flaggedClaims: audit.flaggedClaims.length,
      passRate: audit.passRate,
    },
    reportChars: finalReport.length,
  };
  store.writeMetrics(metrics);

  const sources = entries.slice(0, 50).map((e) => ({
    url: e.url,
    ...(e.title ? { title: e.title } : {}),
  }));

  return {
    report: finalReport,
    sources,
    sessionId: lastSessionId,
    timedOut: anyTimedOut,
    runDir: store.dir,
    audit,
    metrics,
  };
}
