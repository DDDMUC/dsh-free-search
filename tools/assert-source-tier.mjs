// Core source-tier classification, ranking boost, MCP fetch refs and deep
// research audit visibility.
import assert from "node:assert/strict";
import * as core from "../packages/core/src/index.js";
import * as tier from "../packages/core/src/source_tier.js";
import * as compat from "../lib/source_tier.js";
import * as ledger from "../lib/deep_research_ledger.js";
import { rankMergedResults } from "../lib/multi_policy.js";
import { annotateSourceTiers, classifySourceTier } from "../lib/search_quality.js";
import { citationRef, formatCitationHeader } from "../lib/citation_ref.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

check("core exports the source-tier module and the lib wrapper re-exports it", () => {
  assert.equal(core.classifySourceTier, tier.classifySourceTier);
  assert.equal(compat.classifySourceTier, tier.classifySourceTier);
  assert.equal(ledger.classifySourceTier, tier.classifySourceTier);
  assert.deepEqual([...tier.SOURCE_TIERS], ["primary", "academic", "secondary", "forum", "unknown"]);
  assert.equal(core.classifySourceTier("https://arxiv.org/abs/1234"), "academic");
  assert.equal(core.classifySourceTier("https://www.reddit.com/r/x"), "forum");
  assert.equal(core.classifySourceTier("https://docs.python.org/3/"), "primary");
  assert.equal(core.classifySourceTier("https://blog.example.org/post"), "secondary");
  assert.equal(core.classifySourceTier("not-a-url"), "unknown");
  assert.equal(core.classifySourceTier("https://blog.example.org/post", "academic"), "academic");
});

check("annotateSourceTiers adds structured tiers without mutating inputs", () => {
  const input = [{ url: "https://docs.python.org/3/library/sqlite3.html", title: "sqlite" }, { url: "" }];
  const out = annotateSourceTiers(input);
  assert.equal(input[0].source_tier, undefined);
  assert.equal(out[0].source_tier, "primary");
  assert.equal(out[1].source_tier, "unknown");
  assert.equal(classifySourceTier("https://github.com/x/y"), "primary");
  assert.equal(core.sourceTierBonus("primary") > core.sourceTierBonus("secondary"), true);
  assert.equal(core.sourceTierBonus("forum") < 0, true);
});

check("merged ranking gives official/academic sources a bounded boost without dropping items", () => {
  const items = [
    { i: 0, domain: "forum.example.org", url: "https://forum.example.org/pick", order: 1, corroboration: 1 },
    { i: 1, domain: "docs.python.org", url: "https://docs.python.org/3/", order: 1, corroboration: 1 },
    { i: 2, domain: "example.org", url: "https://example.org/general", order: 3, corroboration: 1 },
  ];
  const out = rankMergedResults(items);
  assert.equal(out.length, 3);
  assert.equal(out[0].i, 1, "official source wins a same-order comparison");
  assert.equal(out.some((item) => item.i === 2), true, "ranking must not drop general results");
  // Entries without URL keep their old deterministic order.
  const plain = rankMergedResults([{ i: 0, domain: "a.com", order: 0 }, { i: 1, domain: "b.com", order: 1 }]);
  assert.equal(plain.map((x) => x.i).join(","), "0,1");
});

check("citation refs are short, stable and URL-specific", () => {
  const a = citationRef("https://docs.python.org/3/library/sqlite3.html");
  const b = citationRef("https://docs.python.org/3/library/sqlite3.html");
  const c = citationRef("https://example.org/other");
  assert.match(a, /^R[0-9A-Z]{7}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(citationRef(""), "");
  assert.match(formatCitationHeader("https://example.org/other", { cached: true }), /^Ref: \[R[0-9A-Z]{7}\] \(cached\)$/);
});

check("deep research audit banner marks unverified reports and stays empty when clean", () => {
  const dirty = ledger.formatAuditBanner({ unknownUrls: ["https://fake.example/x"], unknownEvidenceIds: ["E9"], flaggedClaims: [] }, "zh");
  assert.match(dirty, /引用核验未完全通过/);
  assert.match(dirty, /未登记链接 1/);
  assert.match(dirty, /无效证据 ID 1/);
  const en = ledger.formatAuditBanner({ unfetchedUrls: ["https://a.example/x"] }, "en");
  assert.match(en, /Citation audit found issues/);
  assert.match(en, /unfetched URLs 1/);
  assert.equal(ledger.formatAuditBanner({ unknownUrls: [], unfetchedUrls: [], unknownEvidenceIds: [], flaggedClaims: [] }, "zh"), "");
});

console.log(`OK: ${checks} source-tier checks passed`);
