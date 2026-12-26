// Offline assertions for local HTML search engine (SQLite FTS5 + weighted BM25 + JS fallback).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  extractHtmlDocument,
  formatLocalHtmlResults,
  searchLocalHtml,
  tokenizeText,
} from "../lib/local_html_search.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-lhtml-"));
const siteDir = path.join(tmp, "site");
const indexPath = path.join(tmp, "idx", "local-html.db");
fs.mkdirSync(siteDir, { recursive: true });
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

// Fixture 1: title match (should outrank body-only match)
fs.writeFileSync(
  path.join(siteDir, "dns-guide.html"),
  `<!doctype html><html><head><title>DNS Cache &amp; TTL Guide</title><meta name="description" content="How to optimize DNS lookups"></head>
   <body><script>const decoy = "banana_only_in_script";</script><style>.banana_only_in_style{color:red}</style>
   <h1>免 <b>key</b> 搜索与 DNS 缓存</h1>
   <p>Short TTL caching reduces lookup latency and prevents stale failover issues.</p></body></html>`,
);

// Fixture 2: body-only mention + Chinese phrase split across tags + >1MB inline data URI
const bigData = "A".repeat(1_200_000);
fs.writeFileSync(
  path.join(siteDir, "saved-page.html"),
  `<!doctype html><html><head><title>Archived Notes</title></head>
   <body><img src="data:image/png;base64,${bigData}" />
   <p>We read about dns cache once in passing. Also note 搜索引擎的增量索引非常重要。</p></body></html>`,
);

// Fixture 3: unrelated page
fs.writeFileSync(
  path.join(siteDir, "other.html"),
  `<!doctype html><html><head><title>Cooking Pasta</title></head><body><p>Boil water for ten minutes.</p></body></html>`,
);

// Fixture 4: hidden / ignored / sensitive
fs.mkdirSync(path.join(siteDir, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(siteDir, "node_modules", "ignored.html"), "<title>dns cache</title>");
fs.writeFileSync(path.join(siteDir, ".secret.html"), "<title>dns cache</title>");

await check("extractHtmlDocument strips script/style/data-uri and keeps cross-tag phrases", () => {
  const doc = extractHtmlDocument(fs.readFileSync(path.join(siteDir, "dns-guide.html"), "utf8"));
  assert.equal(doc.title, "DNS Cache & TTL Guide");
  assert.equal(doc.description, "How to optimize DNS lookups");
  assert.equal(doc.body.includes("banana_only_in_script"), false);
  assert.equal(doc.body.includes("banana_only_in_style"), false);
  assert.match(doc.headings, /免 key 搜索与 DNS 缓存/);
  assert.match(doc.body, /免 key 搜索/);
});

await check("tokenizeText handles ASCII, CJK unigrams/bigrams and mixed text", () => {
  const idx = tokenizeText("免key搜索引擎");
  assert.ok(idx.includes("免"));
  assert.ok(idx.includes("key"));
  assert.ok(idx.includes("搜索"));
  assert.ok(idx.includes("引擎"));
  const q = tokenizeText("搜索引擎");
  assert.ok(q.includes("搜索") && q.includes("引擎"));
});

await check("FTS5 ranks title hits above body hits, handles >1MB SingleFile HTML and skips noise/ignored", async () => {
  const r1 = await searchLocalHtml({ query: "dns cache", path: siteDir, indexPath });
  assert.equal(r1.backend, "sqlite-fts5");
  assert.equal(r1.filesTotal, 3);
  assert.equal(r1.filesIndexed, 3);
  assert.equal(r1.filesReused, 0);
  assert.equal(r1.results[0].path, "dns-guide.html");
  assert.equal(r1.results[1].path, "saved-page.html");
  assert.ok(r1.results[0].score > r1.results[1].score);
  assert.doesNotMatch(r1.results[0].snippet, /<script|<p>/);

  // Script/style decoy words must NOT match.
  const decoy = await searchLocalHtml({ query: "banana_only_in_script", path: siteDir, indexPath });
  assert.equal(decoy.results.length, 0);

  // Special FTS5 characters must never throw.
  const special = await searchLocalHtml({ query: 'dns:cache (OR) "ttl"', path: siteDir, indexPath });
  assert.ok(Array.isArray(special.results));

  // Cross-tag CJK phrase & >1MB page search.
  const zh1 = await searchLocalHtml({ query: "免 key 搜索", path: siteDir, indexPath });
  assert.equal(zh1.results[0].path, "dns-guide.html");
  const zh2 = await searchLocalHtml({ query: "搜索引擎 增量索引", path: siteDir, indexPath });
  assert.equal(zh2.results[0].path, "saved-page.html");
  assert.match(formatLocalHtmlResults(zh2), /Local HTML search/);
});

await check("incremental index reuses unchanged files, re-indexes edits and prunes deletions", async () => {
  const r2 = await searchLocalHtml({ query: "dns cache", path: siteDir, indexPath });
  assert.equal(r2.filesIndexed, 0);
  assert.equal(r2.filesReused, 3);
  assert.equal(r2.filesRemoved, 0);

  fs.writeFileSync(
    path.join(siteDir, "other.html"),
    `<!doctype html><html><head><title>Fresh DNS Cache Note</title></head><body><p>Updated content.</p></body></html>`,
  );
  const r3 = await searchLocalHtml({ query: "Fresh DNS Cache", path: siteDir, indexPath });
  assert.equal(r3.filesIndexed, 1);
  assert.equal(r3.filesReused, 2);
  assert.equal(r3.results[0].path, "other.html");

  fs.unlinkSync(path.join(siteDir, "other.html"));
  const r4 = await searchLocalHtml({ query: "Fresh DNS Cache", path: siteDir, indexPath });
  assert.equal(r4.filesRemoved, 1);
  assert.equal(r4.results.length, 0);
});

await check("pure-JS BM25 fallback ranks identically when sqlite FTS5 is forced off", async () => {
  const fb = await searchLocalHtml({ query: "dns cache", path: siteDir, forceFallback: true });
  assert.equal(fb.backend, "js-bm25");
  assert.equal(fb.results[0].path, "dns-guide.html");
  assert.equal(fb.results[1].path, "saved-page.html");
  assert.ok(fb.results[0].score > fb.results[1].score);
});

console.log(`OK: ${checks} local HTML search checks passed`);
