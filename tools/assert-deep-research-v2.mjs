// Offline assertions for Deep Research v2 Phase 1:
// Evidence ledger (store.js), deterministic citation auditor (auditor.js),
// prompt JSON extraction (prompts.js), and 6-stage orchestrator (orchestrator.js).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRunStore, classifySourceTier, normalizeUrl } from "../packages/deepresearch/lib/store.js";
import { auditReport, formatAuditSummary } from "../packages/deepresearch/lib/auditor.js";
import { parseJsonBlock, detectLanguage } from "../packages/deepresearch/lib/prompts.js";
import { runPipeline } from "../packages/deepresearch/lib/orchestrator.js";
import { freeResearchProvider } from "../packages/deepresearch/lib/provider.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-dr-v2-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

await check("store normalizes URLs, classifies tiers, deduplicates and caps per domain", () => {
  assert.equal(normalizeUrl("https://docs.example.org/a?utm_source=x&id=1#sec"), "https://docs.example.org/a?id=1");
  assert.equal(classifySourceTier("https://arxiv.org/abs/2601.00001"), "academic");
  assert.equal(classifySourceTier("https://docs.example.org/guide"), "primary");
  assert.equal(classifySourceTier("https://reddit.com/r/ml/1"), "forum");
  assert.equal(classifySourceTier("https://blog.example.net/post"), "secondary");

  const runDir = path.join(tmp, "store-1");
  const store = createRunStore(runDir);
  const e1 = store.addEvidence(
    {
      subQ: "Q1",
      url: "https://docs.example.org/page1?utm_medium=social",
      title: "Official Doc",
      verbatimExcerpt: "Throughput improved by 42%.",
      claims: ["Throughput improved by 42%."],
    },
    { pageText: "Official benchmark: Throughput improved by 42% in version 2.0." },
  );
  assert.equal(e1.id, "E1");
  assert.equal(e1.sourceTier, "primary");
  assert.ok(e1.pageHash);

  // Duplicate URL merges claims & longer excerpt instead of creating E2.
  const e1Again = store.addEvidence({
    subQ: "Q1",
    url: "https://docs.example.org/page1",
    verbatimExcerpt: "Throughput improved by 42% in version 2.0 over baseline.",
    claims: ["Measured in version 2.0."],
  });
  assert.equal(e1Again.id, "E1");
  assert.equal(store.entries().length, 1);
  assert.equal(e1Again.claims.length, 2);

  // Domain diversity cap per sub-question (default 3).
  store.addEvidence({ subQ: "Q1", url: "https://docs.example.org/p2", title: "P2" });
  store.addEvidence({ subQ: "Q1", url: "https://docs.example.org/p3", title: "P3" });
  const capped = store.addEvidence({ subQ: "Q1", url: "https://docs.example.org/p4", title: "P4" });
  assert.equal(capped, null);
  store.flushEvidence();

  // Reload from disk preserves ledger entries & sequence counter.
  const reloaded = createRunStore(runDir);
  assert.equal(reloaded.entries().length, 3);
  const e4 = reloaded.addEvidence({ subQ: "Q2", url: "https://arxiv.org/abs/2601.12345", title: "Paper" });
  assert.equal(e4.id, "E4");
  const st = reloaded.stats();
  assert.equal(st.evidenceCount, 4);
  assert.equal(st.uniqueDomains, 2);
  assert.equal(st.sourceTiers.primary, 3);
  assert.equal(st.sourceTiers.academic, 1);
  assert.equal(st.primaryRatio, 1);
});

await check("auditor verifies real URLs/quotes/numbers and flags hallucinations", () => {
  const store = createRunStore(path.join(tmp, "audit-1"));
  store.addEvidence(
    {
      subQ: "Q1",
      url: "https://docs.example.org/spec",
      title: "Spec",
      fetchedOk: true,
      verbatimExcerpt: "Latency dropped to 12.5 ms.",
    },
    { pageText: 'Full text says "singleflight coalescing reduced duplicates" and Latency dropped to 12.5 ms in 2026.' },
  );
  store.addEvidence({
    subQ: "Q1",
    url: "https://broken.example.org/404",
    title: "Broken",
    fetchedOk: false,
  });

  const md = [
    "# Draft",
    'According to [Spec](https://docs.example.org/spec) [E1], "singleflight coalescing reduced duplicates" and latency hit 12.5 ms in 2026.',
    "It also claims 99.9% savings [Spec](https://docs.example.org/spec) and cites [Ghost](https://fake.example.org/nope) [E99] plus [Dead](https://broken.example.org/404).",
    "",
    "## Sources",
    "- https://docs.example.org/spec",
  ].join("\n");

  const audit = auditReport(md, store);
  assert.deepEqual(audit.unknownUrls, ["https://fake.example.org/nope"]);
  assert.deepEqual(audit.unfetchedUrls, ["https://broken.example.org/404"]);
  assert.deepEqual(audit.unknownEvidenceIds, ["E99"]);
  assert.equal(audit.verifiedClaims, 3); // quote + 12.5 + 2026
  assert.ok(audit.flaggedClaims.some((f) => f.kind === "number-not-found" && f.value === "99.9%"));
  assert.match(formatAuditSummary(audit, "en"), /Verification Summary/);
  assert.match(formatAuditSummary(audit, "zh"), /引用核验摘要/);
});

await check("prompts parse fenced, bare, and prose-wrapped JSON", () => {
  assert.deepEqual(parseJsonBlock('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonBlock('Here is the result:\n{"subQuestions":[]}\nThanks!'), { subQuestions: [] });
  assert.equal(parseJsonBlock("# Just markdown\nNo json here."), null);
  assert.equal(detectLanguage("2026 年搜索引擎架构对比"), "zh");
  assert.equal(detectLanguage("Search engine benchmark 2026"), "en");
});

await check("orchestrator runs full 6-stage pipeline with gap loop, page caching, audit and metrics", async () => {
  const runDir = path.join(tmp, "pipe-full");
  const seenPrompts = [];
  const progressEvents = [];
  const res = await runPipeline({
    query: "Compare DNS caching strategies",
    rounds: 2,
    host: {
      subagents: 2,
      runDir,
      onProgress: (ev) => progressEvents.push(ev),
      fetchPage: async (url) => {
        if (url.includes("dns-a")) return "Official docs report 30% fewer lookups with 30s TTL caching.";
        if (url.includes("dns-b")) return "Paper finds 60% reduction under singleflight coalescing in 2026.";
        if (url.includes("dns-c")) return "Critique warns stale entries can hurt failover during outages.";
        return "";
      },
      async run({ prompt, title, waitChildren }) {
        assert.equal(waitChildren, false);
        seenPrompts.push({ prompt, title });
        if (prompt.includes("# Stage 1: Research Planner")) {
          return {
            sessionId: "s-plan",
            text: JSON.stringify({
              language: "en",
              scope: "DNS caching and singleflight tradeoffs",
              subQuestions: [
                { id: "Q1", question: "TTL caching gains", searchQueries: ["dns ttl cache"], priority: "high" },
                { id: "Q2", question: "Singleflight and failure modes", searchQueries: ["singleflight dns"], priority: "high" },
              ],
              keyMetricsToVerify: ["lookup reduction %"],
              counterQueries: ["dns cache stale failover risk"],
            }),
          };
        }
        if (prompt.includes("# Stage 2: Evidence Collector") && prompt.includes("(Q1)")) {
          return {
            sessionId: "s-q1",
            text: JSON.stringify({
              subQ: "Q1",
              evidence: [
                {
                  url: "https://docs.example.org/dns-a",
                  title: "DNS A",
                  sourceTier: "primary",
                  fetchedOk: true,
                  verbatimExcerpt: "30% fewer lookups with 30s TTL caching.",
                  claims: ["TTL caching gives 30% fewer lookups."],
                },
              ],
            }),
          };
        }
        if (prompt.includes("# Stage 2: Evidence Collector") && prompt.includes("(Q2)")) {
          if (prompt.includes("criticism followup")) {
            return {
              sessionId: "s-q2-r2",
              text: JSON.stringify({
                subQ: "Q2",
                evidence: [
                  {
                    url: "https://blog.example.net/dns-c",
                    title: "Critique",
                    sourceTier: "secondary",
                    fetchedOk: true,
                    verbatimExcerpt: "stale entries can hurt failover during outages.",
                    claims: ["Stale cache entries hurt failover."],
                  },
                ],
              }),
            };
          }
          return {
            sessionId: "s-q2-r1",
            text: JSON.stringify({
              subQ: "Q2",
              evidence: [
                {
                  url: "https://arxiv.org/abs/dns-b",
                  title: "DNS Paper",
                  sourceTier: "academic",
                  fetchedOk: true,
                  verbatimExcerpt: "60% reduction under singleflight coalescing in 2026.",
                  claims: ["Singleflight achieves 60% reduction in 2026."],
                },
              ],
            }),
          };
        }
        if (prompt.includes("# Stage 3: Gap & Contradiction Critic")) {
          return {
            sessionId: "s-critic",
            text: JSON.stringify({
              stop: false,
              reason: "Q2 needs counter-evidence",
              coverage: [
                { id: "Q1", status: "covered", note: "ok" },
                { id: "Q2", status: "thin", note: "missing critique" },
              ],
              followUp: [{ subQ: "Q2", queries: ["criticism followup"] }],
              contradictions: [{ topic: "30% vs 60% reduction", evidenceIds: ["E1", "E2"] }],
            }),
          };
        }
        if (prompt.includes("# Stage 4a: Report Outline")) {
          return {
            sessionId: "s-outline",
            text: JSON.stringify({
              title: "DNS Caching Analysis",
              sections: [
                { id: "s1", heading: "Performance Gains", goal: "Compare 30% vs 60%", includeTable: true, evidenceIds: ["E1", "E2"] },
                { id: "s2", heading: "Failure Modes", goal: "Cover stale cache risks", evidenceIds: ["E3"] },
              ],
            }),
          };
        }
        if (prompt.includes("Write ONLY this section: ## Performance Gains")) {
          assert.equal(prompt.includes("https://blog.example.net/dns-c"), false, "section writer only sees assigned evidence");
          return {
            sessionId: "s-w1",
            text: "## Performance Gains\n\nTTL yields 30% fewer lookups [DNS A](https://docs.example.org/dns-a) [E1], while singleflight yields 60% reduction in 2026 [DNS Paper](https://arxiv.org/abs/dns-b) [E2].",
          };
        }
        if (prompt.includes("Write ONLY this section: ## Failure Modes")) {
          return {
            sessionId: "s-w2",
            text: "## Failure Modes\n\nStale entries can hurt failover [Critique](https://blog.example.net/dns-c) [E3].",
          };
        }
        if (prompt.includes("# Stage 4c: Executive Summary")) {
          return {
            sessionId: "s-syn",
            text: "Both approaches reduce lookups.\n\n## Caveats & Limitations\nMagnitude depends on workload.",
          };
        }
        throw new Error(`unexpected prompt: ${prompt.slice(0, 80)}`);
      },
    },
  });

  assert.equal(res.metrics.mode, "v2-pipeline");
  assert.equal(res.metrics.roundsExecuted, 2);
  assert.equal(res.metrics.evidenceCount, 3);
  assert.equal(res.metrics.uniqueDomains, 3);
  assert.equal(res.metrics.contradictionsFound, 1);
  assert.equal(res.audit.unknownUrls.length, 0);
  assert.equal(res.audit.passRate, 1);
  assert.match(res.report, /# DNS Caching Analysis/);
  assert.match(res.report, /## Verification Summary/);
  assert.ok(fs.existsSync(path.join(runDir, "plan.json")));
  assert.ok(fs.existsSync(path.join(runDir, "evidence.jsonl")));
  assert.ok(fs.existsSync(path.join(runDir, "gaps.json")));
  assert.ok(fs.existsSync(path.join(runDir, "audit.json")));
  assert.ok(fs.existsSync(path.join(runDir, "metrics.json")));
  assert.ok(fs.readdirSync(path.join(runDir, "pages")).length >= 3);
  assert.ok(progressEvents.length >= 6);
  // Q1 must NOT be re-run in round 2.
  const q1Calls = seenPrompts.filter((p) => p.prompt.includes("# Stage 2: Evidence Collector") && p.prompt.includes("(Q1)"));
  assert.equal(q1Calls.length, 1);
});

await check("orchestrator early-stops after round 1 when critic returns stop=true", async () => {
  let calls = 0;
  const res = await runPipeline({
    query: "Simple topic",
    rounds: 4,
    host: {
      subagents: 1,
      runDir: path.join(tmp, "pipe-early"),
      async run({ prompt }) {
        calls += 1;
        if (prompt.includes("Stage 1")) {
          return { text: JSON.stringify({ subQuestions: [{ id: "Q1", question: "What is it?" }] }) };
        }
        if (prompt.includes("Stage 2")) {
          return { text: JSON.stringify({ evidence: [{ url: "https://example.org/x", title: "X", fetchedOk: true, verbatimExcerpt: "ok" }] }) };
        }
        if (prompt.includes("Stage 3")) {
          return { text: JSON.stringify({ stop: true, reason: "covered" }) };
        }
        if (prompt.includes("Stage 4a")) {
          return { text: JSON.stringify({ title: "T", sections: [{ id: "s1", heading: "H", evidenceIds: ["E1"] }] }) };
        }
        if (prompt.includes("Stage 4b")) return { text: "## H\n\nSummary [X](https://example.org/x) [E1]." };
        return { text: "Direct answer.\n\n## Caveats & Limitations\nNone." };
      },
    },
  });
  assert.equal(res.metrics.roundsExecuted, 1);
  assert.equal(calls, 6);
});

await check("provider gracefully falls back on freeform markdown and honors v1 hosts", async () => {
  // v2 host whose model ignores JSON -> single-pass fallback with audit & metrics.
  const fallback = await freeResearchProvider.research({
    query: "Fallback test",
    rounds: 2,
    host: {
      v2: true,
      subagents: 0,
      runDir: path.join(tmp, "pipe-fallback"),
      async run() {
        return { text: "# Plain Report\n\nAnswer [src](https://example.org/a).", sessionId: "s-fb" };
      },
    },
  });
  assert.equal(fallback.metrics.mode, "fallback-single-pass");
  assert.equal(fallback.sessionId, "s-fb");
  assert.equal(fallback.sources[0].url, "https://example.org/a");

  // v1 host (no v2/runDir) -> classic single prompt with waitChildren: true.
  const legacy = await freeResearchProvider.research({
    query: "Legacy test",
    rounds: 2,
    host: {
      subagents: 0,
      async run({ waitChildren, prompt }) {
        assert.equal(waitChildren, true);
        assert.match(prompt, /Deep research task/);
        assert.doesNotMatch(prompt, /Follow this method/);
        return { text: "# Legacy\n\nOk [src](https://example.org/b).", sessionId: "s-leg" };
      },
    },
  });
  assert.equal(legacy.sessionId, "s-leg");
  assert.equal(legacy.runDir, undefined);
});

await check("bundled deepresearch package no longer ships legacy methods.md", async () => {
  const pkgDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "packages", "deepresearch");
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
  assert.equal(fs.existsSync(path.join(pkgDir, "methods.md")), false);
  assert.equal((pkg.files ?? []).includes("methods.md"), false);
  assert.notEqual(pkg.version, "0.2.0");
});

await check("orchestrator respects an already-aborted signal", async () => {
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () =>
      runPipeline({
        query: "Cancelled",
        host: { subagents: 1, runDir: path.join(tmp, "pipe-abort"), async run() { return { text: "" }; } },
        signal: ac.signal,
      }),
    /cancelled/,
  );
});

console.log(`OK: ${checks} deep research v2 checks passed`);
