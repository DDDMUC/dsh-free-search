// Unit tests for the visible V2 deep-research preset prototype:
// preset-scoped tools (`research_plan`, `research_record`, `research_audit`),
// shared ledger persistence, path-traversal guard, deterministic audit, and report saving.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { apply } from "../lib/deep_research_preset.js";
import { listReports } from "../lib/deep_research.js";
import { resolveRunDir } from "../lib/deep_research_ledger.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-dr-v2-preset-"));
process.on("exit", () => fs.rmSync(tmpRoot, { recursive: true, force: true }));

await check("resolveRunDir rejects path traversal and invalid runIds", () => {
  assert.throws(() => resolveRunDir(tmpRoot, "../escape"), /invalid runId/);
  assert.throws(() => resolveRunDir(tmpRoot, "a/b"), /invalid runId/);
  const ok = resolveRunDir(tmpRoot, "dr-20261230-abc123");
  assert.ok(ok.startsWith(path.join(tmpRoot, ".runs")));
});

await check("deep-research preset registers V2 tools alongside prompt and cleans up both on dispose", async () => {
  const sections = [];
  const tools = new Map();
  const cleanups = [];
  const reportDir = path.join(tmpRoot, "reports");
  const ctx = {
    logger: { info() {} },
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    },
    systemPrompt: {
      section(def) {
        sections.push(def);
        return () => { def.disposed = true; };
      },
    },
    tools: {
      register(def) {
        tools.set(def.name, def);
        return () => { tools.delete(def.name); };
      },
    },
  };

  apply(ctx, { lang: "zh", rounds: 2, subagents: 4, reportDir });
  assert.equal(sections.length, 1);
  assert.match(sections[0].text, /research_plan/);
  assert.match(sections[0].text, /research_record/);
  assert.match(sections[0].text, /research_audit/);
  assert.deepEqual([...tools.keys()].sort(), ["research_audit", "research_plan", "research_record"]);

  // Stage 1: plan
  const planOut = await tools.get("research_plan").execute({
    topic: "2026 搜索缓存方案对比",
    rounds: 2,
    scope: "对比 TTL 缓存与 singleflight",
    subQuestions: [
      { id: "Q1", question: "TTL 收益", angle: "benchmark", searchQueries: ["dns ttl cache"] },
      { id: "Q2", question: "失效风险", angle: "criticism", searchQueries: ["stale cache outage"] },
    ],
    keyMetricsToVerify: ["查找减少比例"],
    counterQueries: ["dns cache stale failover risk"],
  });
  assert.ok(planOut.runId.startsWith("dr-"));
  assert.ok(fs.existsSync(path.join(planOut.runDir, "plan.json")));

  // Stage 2: record (including dedup + pageText cache)
  const recOut = await tools.get("research_record").execute({
    runId: planOut.runId,
    subQ: "Q1",
    items: [
      {
        url: "https://docs.example.org/cache?utm_source=x",
        title: "Official Cache Spec",
        verbatimExcerpt: "Lookup traffic dropped by 42% with 30s TTL.",
        claims: ["30s TTL reduced lookup traffic by 42%."],
        pageText: 'Official doc states "Lookup traffic dropped by 42% with 30s TTL" in 2026.',
      },
      {
        url: "https://docs.example.org/cache",
        verbatimExcerpt: "Lookup traffic dropped by 42% with 30s TTL and bounded size 256.",
        claims: ["Bounded size is 256."],
      },
    ],
  });
  assert.equal(recOut.recorded[0].id, "E1");
  assert.equal(recOut.recorded[0].status, "added");
  assert.equal(recOut.recorded[1].id, "E1");
  assert.equal(recOut.recorded[1].status, "merged");
  assert.equal(recOut.stats.evidenceCount, 1);

  // Stage 3: deterministic audit + saveReport integration with sidebar listReports()
  const draft = [
    "# 2026 搜索缓存方案对比",
    "",
    '官方文档显示 [Official Cache Spec](https://docs.example.org/cache) [E1]："Lookup traffic dropped by 42% with 30s TTL"，2026 年实测下降 42%。',
    "某博客声称节省 99.9% [Official Cache Spec](https://docs.example.org/cache) [E1]，并引用不存在的 [Fake](https://fake.example.org/x) [E9]。",
    "",
    "## Sources",
    "- https://docs.example.org/cache",
  ].join("\n");

  const auditOut = await tools.get("research_audit").execute({
    runId: planOut.runId,
    markdown: draft,
    lang: "zh",
    saveReport: true,
  });
  assert.equal(auditOut.audit.verifiedClaims, 3); // quote + 2026 + 42%
  assert.ok(auditOut.audit.flaggedClaims.some((f) => f.kind === "number-not-found" && f.value === "99.9%"));
  assert.deepEqual(auditOut.audit.unknownUrls, ["https://fake.example.org/x"]);
  assert.deepEqual(auditOut.audit.unknownEvidenceIds, ["E9"]);
  assert.ok(fs.existsSync(auditOut.reportPath));
  assert.match(fs.readFileSync(auditOut.reportPath, "utf8"), /引用核验未完全通过/);
  assert.ok(fs.existsSync(path.join(planOut.runDir, "audit.json")));

  const listed = listReports(reportDir, 10);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].provider, "deep-research-v2");
  assert.equal(listed[0].citationPassRate, 0.75);

  cleanups[0]();
  assert.equal(sections[0].disposed, true);
  assert.equal(tools.size, 0);
});

console.log(`OK: ${checks} deep-research v2 preset checks passed`);
