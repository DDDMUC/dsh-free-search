// Unit tests for lib/evidence_summary.js (#69 Phase 2.1).
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  summarizeEvidence,
  formatEvidenceSummary,
  appendEvidenceSummary,
  stripEvidenceSummary,
} from "../lib/evidence_summary.js";
import { assessUncertainty } from "../src/server/uncertainty.js";

let checks = 0;
function check(name, fn) {
  fn();
  console.log(`  ok  ${name}`);
  checks += 1;
}

check("empty sources yield zero stats and empty summary line", () => {
  const stats = summarizeEvidence({ query: "deepseek harness", sources: [] });
  assert.equal(stats.total, 0);
  assert.equal(stats.uniqueDomains, 0);
  assert.equal(stats.clusterCount, 0);
  assert.equal(formatEvidenceSummary(stats), "");
});

check("collapses tracking URLs, www/mobile hosts, and reposted titles into clusters", () => {
  const sources = [
    {
      url: "https://www.example.com/news/release?utm_source=x",
      title: "DeepSeek Harness Release Notes 2026",
      snippet: "DeepSeek Harness adds evidence summaries.",
      publishedAt: "2026-11-12",
      seenIn: ["bing", "exa"],
    },
    {
      url: "https://m.example.com/news/release",
      title: "DeepSeek Harness Release Notes 2026",
      snippet: "Duplicate mobile copy.",
      publishedAt: "2026-11-15",
    },
    {
      url: "https://mirror.other.org/repost/123",
      title: "DeepSeek Harness: Release Notes 2026!",
      snippet: "Reposted article.",
      publishedAt: "2025-12-01",
    },
    {
      url: "https://sub.example.com/docs",
      title: "Docs",
      snippet: "General docs page.",
    },
    {
      url: "https://another.net/docs",
      title: "Docs",
      snippet: "Short generic titles should not collapse across distinct sites.",
    },
  ];
  const stats = summarizeEvidence({ query: "deepseek harness release", sources });
  assert.equal(stats.total, 5);
  assert.equal(stats.uniqueDomains, 3, "www/m/sub.example.com collapse to example.com");
  assert.equal(stats.clusterCount, 3, "tracking + mobile + repost collapse; two short 'Docs' stay separate");
  assert.equal(stats.datedCount, 3);
  assert.equal(stats.minDate, "2025-12");
  assert.equal(stats.maxDate, "2026-11");
  assert.equal(stats.hasSeenIn, true);
  assert.equal(stats.coverage, 1);

  const line = formatEvidenceSummary(stats);
  assert.equal(
    line,
    "Evidence: 5 results / 3 domains / 3 clusters; 3/5 dated (2025-12..2026-11); coverage 100%; seenIn = multi-engine hits, not independent corroboration."
  );
});

check("handles single-month dates, zero dates, low confidence, and engines field", () => {
  const sameMonth = summarizeEvidence({
    query: "quantum cryptography benchmark",
    sources: [
      {
        url: "https://a.test/one",
        title: "Unrelated topic",
        snippet: "Nothing matching here.",
        publishedAt: "2026-12-02",
        engines: ["ddg"],
      },
    ],
  });
  assert.equal(sameMonth.datedCount, 1);
  assert.equal(sameMonth.minDate, "2026-12");
  assert.equal(sameMonth.maxDate, "2026-12");
  assert.equal(sameMonth.lowConfidence, true);
  assert.equal(sameMonth.hasSeenIn, true);
  assert.equal(
    formatEvidenceSummary(sameMonth),
    "Evidence: 1 result / 1 domain / 1 cluster; 1/1 dated (2026-12); coverage 0%; low confidence; seenIn = multi-engine hits, not independent corroboration."
  );

  const undated = summarizeEvidence({
    query: "rust async",
    sources: [{ url: "https://doc.rust-lang.org/async", title: "Rust Async", snippet: "Async book" }],
  });
  assert.equal(
    formatEvidenceSummary(undated),
    "Evidence: 1 result / 1 domain / 1 cluster; 0/1 dated; coverage 100%."
  );
});

check("append/strip are idempotent and summary never triggers uncertainty partial-failure regex", () => {
  const line = formatEvidenceSummary(
    summarizeEvidence({
      query: "test",
      sources: [
        { url: "https://a.test/1", title: "test 1", seenIn: ["bing"] },
        { url: "https://b.test/2", title: "test 2" },
        { url: "https://c.test/3", title: "test 3" },
      ],
    })
  );
  const once = appendEvidenceSummary("Note: enginesUsed: [bing]", line);
  const twice = appendEvidenceSummary(once, line);
  assert.equal(twice, once);
  assert.equal(stripEvidenceSummary(once), "Note: enginesUsed: [bing]");
  assert.equal(stripEvidenceSummary(line), "");
  assert.equal(appendEvidenceSummary(undefined, ""), undefined);

  const uncertainty = assessUncertainty({
    sources: [
      { url: "https://a.test/1" },
      { url: "https://b.test/2" },
      { url: "https://c.test/3" },
    ],
    note: line,
  });
  assert.equal(uncertainty.level, "high", "summary line must not contain words like fail/error/fallback/skipped");
});

check("server wires evidence summary into provider.search, multi_search, and tool renderers", () => {
  const server = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  assert.match(server, /formatEvidenceSummary/);
  assert.match(server, /stripEvidenceSummary\(value\.content\)/);
  assert.equal((server.match(/stripEvidenceSummary\(value\.content\)/g) ?? []).length, 2);
});

console.log(`OK: ${checks} evidence summary checks passed`);
