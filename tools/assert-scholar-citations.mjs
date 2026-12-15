// scholar_citations assertions: DOI resolution, OpenAlex references/citations,
// Semantic Scholar fallback, direction/limit normalisation and tool render.
// No network: getJson and searchScholar are injected.
// Run: node tools/assert-scholar-citations.mjs
import {
  normalizeCitationDirection,
  normalizeCitationLimit,
  runScholarCitations,
} from "../lib/scholar_citations.js";
import { registerScholarCitationsTool } from "../lib/scholar_citations_tool.js";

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

const work = (id, title, year, citations, doi) => ({
  id: `https://openalex.org/${id}`,
  display_name: title,
  publication_year: year,
  cited_by_count: citations,
  doi,
  authorships: [{ author: { display_name: "Ada Lovelace" } }],
});
const paper = work("W1", "A Paper", 2017, 132000, "https://doi.org/10.1000/x");
paper.referenced_works = ["https://openalex.org/W2", "https://openalex.org/W3"];
const reference = work("W2", "A Reference", 2015, 50, "https://doi.org/10.1000/ref");
const citing = work("W4", "A Citing Paper", 2024, 12, "https://doi.org/10.1000/cite");

const getJsonFn = async (url) => {
  if (url.includes("/works/https://doi.org/")) return paper;
  if (url.includes("filter=openalex_id:")) return { results: [reference] };
  if (url.includes("filter=cites:")) return { results: [citing] };
  throw new Error(`unexpected URL ${url}`);
};

section("A. normalisation");
assert(normalizeCitationDirection("references") === "references" && normalizeCitationDirection("nope") === "both", "direction falls back to both");
assert(normalizeCitationLimit(0) === 10 && normalizeCitationLimit(99) === 25 && normalizeCitationLimit("5") === 5, "limit defaults and clamps");

section("B. OpenAlex graph");
const both = await runScholarCitations({ doi: "10.1000/x" }, { getJsonFn });
assert(both.paper.title === "A Paper" && both.paper.doi === "10.1000/x", "the paper title and DOI are returned");
assert(both.paper.citations === 132000 && both.source === "openalex", "the paper citation count and source are returned");
assert(both.references.length === 1 && both.references[0].title === "A Reference", "references are mapped");
assert(both.citations.length === 1 && both.citations[0].title === "A Citing Paper", "citations are mapped");
assert(both.references[0].doi === "10.1000/ref" && both.references[0].citations === 50, "reference DOI and citation count are carried");
assert(both.citations[0].url === "https://doi.org/10.1000/cite", "a DOI becomes the citation URL");

const refsOnly = await runScholarCitations({ doi: "10.1000/x", direction: "references" }, { getJsonFn });
assert(refsOnly.citations.length === 0 && refsOnly.references.length === 1, "direction=references skips citations");
const citesOnly = await runScholarCitations({ doi: "10.1000/x", direction: "citations" }, { getJsonFn });
assert(citesOnly.references.length === 0 && citesOnly.citations.length === 1, "direction=citations skips references");

section("C. query and fallback");
const queried = await runScholarCitations({ query: "attention" }, {
  searchScholar: async () => [{ title: "A Paper", doi: "10.1000/x" }],
  getJsonFn,
});
assert(queried.paper.doi === "10.1000/x" && queried.references.length === 1, "a query resolves the first DOI and fetches the graph");
const noDoi = await errorOf(() => runScholarCitations({ query: "attention" }, {
  searchScholar: async () => [{ title: "No DOI" }],
}));
assert(/no result with a DOI/.test(noDoi?.message ?? ""), "a query without a DOI is rejected");

const s2 = await runScholarCitations({ doi: "10.1000/x" }, {
  getJsonFn: async (url) => {
    if (url.includes("api.openalex.org")) throw new Error("openalex down");
    if (url.includes("semanticscholar.org")) {
      return {
        title: "S2 Paper",
        references: [{ title: "S2 Ref", year: 2014, externalIds: { DOI: "10.1000/s2ref" }, citationCount: 3 }],
        citations: [{ title: "S2 Cite", year: 2025, externalIds: {}, citationCount: 1 }],
      };
    }
    throw new Error("unexpected");
  },
});
assert(s2.source === "semantic-scholar" && s2.paper.title === "S2 Paper", "OpenAlex failure falls back to Semantic Scholar");
assert(s2.references[0].doi === "10.1000/s2ref" && s2.citations[0].title === "S2 Cite", "S2 references and citations are mapped");
assert(/OpenAlex failed/.test(s2.note), "the fallback is noted");
let s2Headers = null;
await runScholarCitations({ doi: "10.1000/x" }, {
  s2ApiKey: "s2-key",
  getJsonFn: async (url, headers) => {
    if (url.includes("api.openalex.org")) throw new Error("openalex down");
    s2Headers = headers;
    return { title: "Keyed", references: [], citations: [] };
  },
});
assert(s2Headers?.["x-api-key"] === "s2-key", "the Semantic Scholar key is forwarded in x-api-key");

const noGraph = await errorOf(() => runScholarCitations({ doi: "10.1000/x" }, {
  getJsonFn: async () => {
    throw new Error("down");
  },
}));
assert(/no citation graph found/.test(noGraph?.message ?? ""), "both providers failing is an actionable error");

section("D. tool registration");
let registered = null;
const fakeCtx = { inject: (_slots, fn) => fn({ effect: (f) => f(), tools: { register: (tool) => { registered = tool; return () => {}; } } }) };
registerScholarCitationsTool(fakeCtx, { wrapUntrustedBlock: (text) => `<u>${text}</u>` });
assert(registered?.name === "scholar_citations", "the tool registers under scholar_citations");
for (const param of ["doi", "query", "direction", "limit"]) {
  assert(Object.prototype.hasOwnProperty.call(registered.parameters?.properties ?? {}, param), `the tool exposes ${param}`);
}
const rendered = registered.output.render({}, both);
assert(rendered[0].text.includes("A Reference") && rendered[0].text.includes("A Citing Paper"), "render lists both directions");
assert(rendered[0].text.includes("<u>"), "render wraps the untrusted block");
const bad = await registered.execute({});
assert(/one of doi or query/.test(bad.error ?? ""), "an empty input returns an actionable error");

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} scholar citation checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const failure of failures) console.log("  - " + failure);
  process.exitCode = 1;
}
