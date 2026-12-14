// Cross-source scholar search assertions (Phase 2): source normalisation,
// DOI/title dedupe, metadata merge, RRF ranking, year filter, timeouts and the
// orchestrator. Pure fixtures: no network.
// Run: node tools/assert-scholar-search.mjs
import {
  DEFAULT_SCHOLAR_SOURCES,
  SCHOLAR_ALL_SOURCES,
  SCHOLAR_CORE_SOURCES,
  filterScholarYears,
  isBiomedicalQuery,
  mergeScholarRows,
  normalizeScholarMaxResults,
  normalizeScholarSort,
  normalizeScholarSources,
  normalizeScholarYear,
  rankScholarRows,
  runScholarSearch,
  scholarDefaultSources,
  scholarYearOf,
} from "../lib/scholar_search.js";

let pass = 0;
const failures = [];
const assert = (cond, name) => {
  if (cond) {
    pass += 1;
    console.log("  ok  " + name);
  } else {
    failures.push(name);
    console.log("  FAIL " + name);
  }
};
const section = (title) => console.log("\n== " + title + " ==");
const errorOf = async (run) => {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
};

const row = (overrides = {}) => ({
  url: "https://example.com/paper",
  title: "Attention Is All You Need",
  snippet: "short abstract",
  publishedAt: "2017",
  ...overrides,
});

section("A. normalisation");
assert(JSON.stringify(normalizeScholarSources(undefined)) === JSON.stringify([...DEFAULT_SCHOLAR_SOURCES]), "the default source set is the six core sources");
assert(JSON.stringify(normalizeScholarSources(["arxiv", "doaj", "arxiv", "nope"])) === JSON.stringify(["arxiv", "doaj"]), "explicit sources are deduped and unknown ids dropped");
assert(!!(await errorOf(() => normalizeScholarSources(["nope"]))), "an all-unknown source list throws");
assert(normalizeScholarSort("citations") === "citations" && normalizeScholarSort("nope") === "relevance", "sort falls back to relevance");
assert(normalizeScholarYear("2020") === 2020 && normalizeScholarYear(1800) === undefined && normalizeScholarYear("x") === undefined, "years are four-digit and bounded");
assert(normalizeScholarMaxResults(0) === 10 && normalizeScholarMaxResults(99) === 20 && normalizeScholarMaxResults("5") === 5, "maxResults defaults and clamps");
assert(SCHOLAR_ALL_SOURCES.includes("doaj") && !SCHOLAR_ALL_SOURCES.includes("dblp"), "doaj is opt-in and dblp stays out");
assert(scholarYearOf(row()) === 2017 && scholarYearOf(row({ publishedAt: "" })) === undefined, "year comes from the leading publishedAt digits");

section("A2. topic routing");
assert(isBiomedicalQuery("crispr gene editing"), "a gene-editing query is biomedical");
assert(isBiomedicalQuery("medical imaging transformer"), "a medical query is biomedical");
assert(isBiomedicalQuery("癌症 免疫治疗"), "a Chinese biomedical query is recognised");
assert(!isBiomedicalQuery("attention is all you need"), "a CS query is not biomedical");
assert(!isBiomedicalQuery("cell phone battery life"), "a CS query containing 'cell' is not biomedical");
assert(!isBiomedicalQuery("health tech startup funding"), "a general 'health' query is not biomedical");
assert(scholarDefaultSources("crispr").includes("pubmed") && scholarDefaultSources("crispr").includes("europepmc"), "biomedical defaults add PubMed and Europe PMC");
assert(
  JSON.stringify(scholarDefaultSources("attention is all you need")) === JSON.stringify([...SCHOLAR_CORE_SOURCES]),
  "CS defaults are the four core sources",
);

section("B. merge");
const merged = mergeScholarRows([
  {
    source: "openalex",
    rows: [row({
      doi: "10.1000/x",
      authors: ["Ada Lovelace", "Alan Turing"],
      venue: "NeurIPS",
      citations: 100,
      oaUrl: "https://example.com/landing",
      fullTextUrl: "https://example.com/landing",
      snippet: "short abstract",
    })],
  },
  {
    source: "s2",
    rows: [row({
      doi: "10.1000/x",
      authors: ["Ada Lovelace", "Alan Turing", "Grace Hopper"],
      citations: 120,
      oaUrl: "https://example.com/paper.pdf",
      pdfUrl: "https://example.com/paper.pdf",
      snippet: "a much longer abstract that should win",
    })],
  },
  {
    source: "crossref",
    rows: [row({ authors: ["Ada Lovelace", "Alan Turing"], citations: 90, venue: "NeurIPS 2017" })],
  },
  {
    source: "arxiv",
    rows: [row({ oaUrl: "https://arxiv.org/pdf/1706.03762", pdfUrl: "https://arxiv.org/pdf/1706.03762", snippet: "preprint abstract" })],
  },
]);
assert(merged.length === 1, "a DOI and three title matches collapse into one row");
const paper = merged[0];
assert(JSON.stringify(paper.seenIn) === JSON.stringify(["openalex", "s2", "crossref", "arxiv"]), "seenIn lists every contributing source");
assert(paper.citations === 120, "the largest citation count wins");
assert(paper.authors.length === 3 && paper.authors[2] === "Grace Hopper", "the longer author list wins");
assert(paper.oaUrl === "https://example.com/paper.pdf", "the PDF OA link wins over a landing page");
assert(paper.pdfUrl === "https://example.com/paper.pdf", "the merged row keeps the PDF link");
assert(paper.fullTextUrl === "https://example.com/landing", "the merged row keeps the landing page as full text");
assert(paper.snippet === "a much longer abstract that should win", "the longest snippet wins");
assert(paper.doi === "10.1000/x", "the DOI is kept");
assert(paper.venue === "NeurIPS", "the first non-empty venue is kept");

const sameTitleDifferentYears = mergeScholarRows([
  { source: "openalex", rows: [row({ title: "Same Title", publishedAt: "2017", doi: "10.1/a" })] },
  { source: "crossref", rows: [row({ title: "Same Title", publishedAt: "2022", doi: "10.1/b" })] },
]);
assert(sameTitleDifferentYears.length === 2, "the same title more than a year apart stays separate");

const noDoiMerge = mergeScholarRows([
  { source: "openalex", rows: [row({ title: "No DOI Paper", doi: undefined })] },
  { source: "crossref", rows: [row({ title: "No DOI Paper", doi: undefined, venue: "ICML" })] },
]);
assert(noDoiMerge.length === 1 && noDoiMerge[0].venue === "ICML", "title-only rows merge and keep the new venue");

section("C. ranking");
const scored = rankScholarRows(
  mergeScholarRows([
    { source: "openalex", rows: [row({ title: "Only A", url: "https://a.example", doi: "10.1/a" })] },
    { source: "s2", rows: [row({ title: "Shared", url: "https://shared.example", doi: "10.1/shared" }), row({ title: "Only B", url: "https://b.example", doi: "10.1/b" })] },
    { source: "crossref", rows: [row({ title: "Shared", url: "https://shared.example", doi: "10.1/shared" })] },
  ]),
  "relevance",
);
assert(scored[0].title === "Shared", "RRF puts a row found by two sources first");
assert(!("_ranks" in scored[0]) && !("_score" in scored[0]), "internal rank fields are stripped");

const byCitations = rankScholarRows(
  mergeScholarRows([
    { source: "openalex", rows: [row({ title: "Low", doi: "10.1/low", citations: 1 })] },
    { source: "crossref", rows: [row({ title: "High", doi: "10.1/high", citations: 500 })] },
  ]),
  "citations",
);
assert(byCitations[0].title === "High", "sort=citations orders by citation count");

const byYear = rankScholarRows(
  mergeScholarRows([
    { source: "openalex", rows: [row({ title: "Old", doi: "10.1/old", publishedAt: "2010" })] },
    { source: "crossref", rows: [row({ title: "New", doi: "10.1/new", publishedAt: "2024" })] },
  ]),
  "year",
);
assert(byYear[0].title === "New", "sort=year orders newest first");

section("D. year filter");
const years = [
  row({ title: "2019", doi: "10.1/2019", publishedAt: "2019" }),
  row({ title: "2020", doi: "10.1/2020", publishedAt: "2020-05-01" }),
  row({ title: "2022", doi: "10.1/2022", publishedAt: "2022" }),
  row({ title: "2023", doi: "10.1/2023", publishedAt: "2023" }),
  row({ title: "none", doi: "10.1/none", publishedAt: "" }),
];
assert(filterScholarYears(years, 2020, 2022).map((r) => r.title).join(",") === "2020,2022", "the year filter is inclusive and drops undated rows");
assert(filterScholarYears(years, 2022, 2020).map((r) => r.title).join(",") === "2020,2022", "reversed bounds are swapped");
assert(filterScholarYears(years, undefined, undefined).length === 5, "no bounds means no filtering");

section("E. orchestrator");
const seenQueries = [];
const result = await runScholarSearch("attention", {
  sources: ["openalex", "s2"],
  maxResults: 1,
  runSource: async (id, query) => {
    seenQueries.push(`${id}:${query}`);
    return [row({ doi: `10.1/${id}`, title: `${id} paper` })];
  },
});
assert(seenQueries.length === 2 && seenQueries.includes("openalex:attention") && seenQueries.includes("s2:attention"), "every selected source gets the query");
assert(result.length === 1, "maxResults caps the merged list");

const csSources = [];
await runScholarSearch("attention is all you need", {
  runSource: async (id) => {
    csSources.push(id);
    return [];
  },
});
assert(csSources.length === 4 && !csSources.includes("pubmed") && !csSources.includes("europepmc"), "a CS query defaults to the four core sources");

const bioSources = [];
await runScholarSearch("crispr gene editing", {
  runSource: async (id) => {
    bioSources.push(id);
    return [];
  },
});
assert(bioSources.includes("pubmed") && bioSources.includes("europepmc") && bioSources.length === 6, "a biomedical query adds PubMed and Europe PMC");

const forcedSources = [];
await runScholarSearch("attention is all you need", {
  sources: ["pubmed"],
  runSource: async (id) => {
    forcedSources.push(id);
    return [];
  },
});
assert(forcedSources.length === 1 && forcedSources[0] === "pubmed", "an explicit source list overrides topic routing");

const credentialCalls = [];
const keyed = await runScholarSearch("q", {
  sources: ["openalex", "s2"],
  credential: async (id) => {
    credentialCalls.push(id);
    return id === "openalex" ? "oa-key" : "s2-key";
  },
  runSource: async (id, _query, options) => [row({ doi: `10.1/${id}`, apiKeySeen: options?.apiKey })],
});
assert(credentialCalls.join(",") === "openalex,s2", "the credential resolver is asked once per source");
assert(keyed.find((r) => r.doi === "10.1/openalex")?.apiKeySeen === "oa-key", "OpenAlex receives its own key");

const partial = await runScholarSearch("q", {
  sources: ["openalex", "s2"],
  runSource: async (id) => {
    if (id === "s2") throw new Error("429");
    return [row({ doi: "10.1/partial" })];
  },
});
assert(partial.length === 1, "a failed source does not discard the successful one");

const allFailed = await errorOf(() => runScholarSearch("q", {
  sources: ["openalex", "s2"],
  runSource: async (id) => {
    throw new Error(`${id} down`);
  },
}));
assert(/all scholar sources failed/.test(allFailed?.message ?? "") && /openalex down/.test(allFailed?.message ?? ""), "all sources failing reports each engine");

const timedOut = await errorOf(() => runScholarSearch("q", {
  sources: ["openalex"],
  timeoutMs: 20,
  runSource: async () => new Promise(() => {}),
}));
assert(/timed out/.test(timedOut?.message ?? ""), "a hanging source hits the soft timeout");

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} scholar search checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const failure of failures) console.log("  - " + failure);
  process.exitCode = 1;
}
