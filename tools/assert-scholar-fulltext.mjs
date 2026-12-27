// scholar_fulltext assertions: DOI/URL/query resolution, OA target priority,
// XML/HTML extraction, truncation and the tool registration/render path.
// No network: the resolver, fetch and search layers are injected.
// Run: node tools/assert-scholar-fulltext.mjs
import {
  extractScholarText,
  jatsToText,
  pickFullTextTarget,
  resolveDoiFullText,
  resolveQueryFullText,
  resolveUrlFullText,
  runScholarFulltext,
} from "../lib/scholar_fulltext.js";
import { registerScholarFulltextTool } from "../lib/scholar_fulltext_tool.js";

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

const openAlexWork = {
  display_name: "A Paper",
  best_oa_location: { pdf_url: "https://example.com/paper.pdf", landing_page_url: "https://example.com/paper" },
  primary_location: { landing_page_url: "https://publisher.example/paper" },
};
const epmcResult = {
  title: "A Paper",
  pmcid: "PMC1",
  isOpenAccess: "Y",
  fullTextUrlList: { fullTextUrl: [
    { availability: "Open access", documentStyle: "html", url: "https://europepmc.org/articles/PMC1" },
    { availability: "Open access", documentStyle: "pdf", url: "https://europepmc.org/articles/PMC1?pdf=render" },
  ] },
};
const getJsonFn = async (url) => {
  if (url.includes("api.openalex.org")) return openAlexWork;
  if (url.includes("/europepmc/webservices")) return { resultList: { result: [epmcResult] } };
  throw new Error(`unexpected URL ${url}`);
};

section("A. DOI resolution");
const resolved = await resolveDoiFullText("10.1000/x", { getJsonFn });
assert(resolved.title === "A Paper" && resolved.doi === "10.1000/x", "title and DOI are carried");
assert(resolved.fullTextUrl === "https://europepmc.org/articles/PMC1", "Europe PMC HTML full text wins");
assert(resolved.pdfUrl === "https://example.com/paper.pdf", "the OpenAlex PDF is kept separately");
assert(resolved.xmlUrl === "https://www.ebi.ac.uk/europepmc/webservices/rest/PMC1/fullTextXML", "Europe PMC exposes the JATS XML endpoint");
let openAlexOptions = null;
await resolveDoiFullText("10.1000/x", {
  openAlexApiKey: "oa-key",
  getJsonFn: async (url, options) => {
    if (url.includes("api.openalex.org")) {
      openAlexOptions = options;
      return openAlexWork;
    }
    return { resultList: { result: [epmcResult] } };
  },
});
assert(openAlexOptions?.openAlexApiKey === "oa-key", "the OpenAlex key is forwarded to the resolver");
assert(resolved.oaUrl === "https://example.com/paper.pdf", "the best OA link prefers the PDF");
assert(resolved.source === "openalex+europepmc", "both resolvers are named");

const noEpmc = await resolveDoiFullText("10.1000/x", {
  getJsonFn: async (url) => {
    if (url.includes("api.openalex.org")) return openAlexWork;
    throw new Error("epmc down");
  },
});
assert(noEpmc.fullTextUrl === "https://example.com/paper" && noEpmc.source === "openalex", "a failed Europe PMC leaves the OpenAlex links intact");

const bothFailed = await errorOf(() => resolveDoiFullText("10.1000/x", {
  getJsonFn: async () => {
    throw new Error("down");
  },
}));
assert(/no metadata found for DOI/.test(bothFailed?.message ?? ""), "both resolvers failing names the DOI");
assert(!!(await errorOf(() => resolveDoiFullText("not-a-doi", { getJsonFn }))), "an invalid DOI is rejected before any request");

section("B. URL and query resolution");
const directPdf = resolveUrlFullText("https://example.com/paper.pdf");
assert(directPdf.kind === undefined && directPdf.pdfUrl === "https://example.com/paper.pdf" && directPdf.fullTextUrl === "", "a direct PDF is classified as a PDF");
const arxivPdf = resolveUrlFullText("https://arxiv.org/pdf/1706.03762v7");
assert(arxivPdf.pdfUrl === "https://arxiv.org/pdf/1706.03762v7", "an arXiv /pdf/ URL is classified as a PDF");
const directHtml = resolveUrlFullText("https://example.com/paper");
assert(directHtml.fullTextUrl === "https://example.com/paper" && directHtml.pdfUrl === "", "a direct article is classified as HTML");
assert(!!(await errorOf(() => resolveUrlFullText("javascript:alert(1)"))), "a non-http URL is rejected");

const queried = await resolveQueryFullText("attention", {
  searchScholar: async () => [{ title: "A Paper", doi: "10.1000/x", url: "https://example.com/paper" }],
  getJsonFn,
});
assert(queried.doi === "10.1000/x" && queried.source.startsWith("scholar+"), "a query result with a DOI is resolved further");
const queriedDirect = await resolveQueryFullText("attention", {
  searchScholar: async () => [{ title: "Direct OA", fullTextUrl: "https://example.com/oa", url: "https://example.com/oa" }],
});
assert(queriedDirect.fullTextUrl === "https://example.com/oa" && queriedDirect.source === "scholar", "a query result with only a link is used directly");
assert(!!(await errorOf(() => resolveQueryFullText("nothing", { searchScholar: async () => [] }))), "an empty search result is an actionable error");

section("C. target priority");
assert(pickFullTextTarget({ fullTextUrl: "https://example.com/a", pdfUrl: "https://example.com/a.pdf" }).url === "https://example.com/a", "HTML beats PDF");
assert(pickFullTextTarget({ pdfUrl: "https://example.com/a.pdf" }).kind === "pdf", "a PDF-only record returns a PDF target");
assert(pickFullTextTarget({ oaUrl: "https://example.com/a.pdf" }).kind === "pdf", "the OA fallback is classified by extension");
assert(pickFullTextTarget({}) === null, "no links means no target");

section("D. text extraction");
const jats = `<article><front><title>Front</title></front><body><sec><title>Intro</title><p>Hello <italic>world</italic>.</p></sec></body><back><ref-list><ref><p>Ref</p></ref></ref-list></back></article>`;
assert(jatsToText(jats).includes("Hello world"), "JATS body text is flattened");
assert(!jatsToText(jats).includes("Front") && !jatsToText(jats).includes("Ref"), "front matter and references are dropped");
const html = `<html><body><nav>menu</nav><article><h1>Title</h1><p>${"Long article text. ".repeat(40)}</p></article><footer>foot</footer></body></html>`;
const extracted = extractScholarText(html, "html");
assert(extracted.includes("Long article text") && !extracted.includes("menu"), "HTML extraction drops navigation");
assert(extractScholarText("<article><body><p>XML body</p></body></article>", "html").includes("XML body"), "JATS is detected even when the target is labelled HTML");

section("E. runScholarFulltext");
const fetched = [];
const full = await runScholarFulltext({ doi: "10.1000/x" }, {
  getJsonFn,
  fetchXml: async (url) => {
    fetched.push(url);
    return { text: `<article><body><p>${"Body text. ".repeat(30)}</p></body></article>`, statusCode: 200 };
  },
  fetchText: async (url) => {
    fetched.push(url);
    return { text: "html fallback", statusCode: 200 };
  },
});
assert(fetched[0] === "https://www.ebi.ac.uk/europepmc/webservices/rest/PMC1/fullTextXML", "the XML full text is fetched first");
assert(full.kind === "xml" && full.text.includes("Body text") && full.truncated === false, "extracted text is returned");
assert(full.pdfUrl && full.fullTextUrl && full.statusCode === 200, "links and status are returned");

const truncated = await runScholarFulltext({ doi: "10.1000/x", maxChars: 1000 }, {
  getJsonFn,
  fetchXml: async () => ({ text: `<article><body><p>${"x".repeat(5000)}</p></body></article>`, statusCode: 200 }),
});
assert(truncated.truncated === true && truncated.text.length === 1000, "maxChars caps the extracted text");
assert(/truncated/.test(truncated.note), "truncation is noted");

const pdfOnly = await runScholarFulltext({ url: "https://example.com/paper.pdf" }, {
  fetchPdfText: async () => ({ text: "", statusCode: 200 }),
  fetchText: async () => ({ text: "", statusCode: 200 }),
});
assert(pdfOnly.kind === "pdf" && pdfOnly.text === "" && /PDF text/.test(pdfOnly.note), "an unreadable PDF returns the link and a note");

const pdfParsed = await runScholarFulltext({ url: "https://example.com/paper.pdf" }, {
  fetchPdfText: async () => ({ text: "PDF body text. ".repeat(40), statusCode: 200 }),
  fetchText: async () => ({ text: "provider text", statusCode: 200 }),
});
assert(pdfParsed.kind === "pdf" && pdfParsed.text.includes("PDF body"), "a PDF parser can supply the text before the provider fallback");

const noOa = await runScholarFulltext({ url: "https://example.com/plain" }, {
  fetchText: async () => ({ text: "plain page text. ".repeat(30), statusCode: 200 }),
});
assert(noOa.text.includes("plain page text") && noOa.note === "", "a plain HTML page is still readable");

const fallback = await runScholarFulltext({ doi: "10.1000/x" }, {
  getJsonFn,
  fetchXml: async () => {
    throw new Error("xml 406");
  },
  fetchText: async (url) => {
    if (url.includes("europepmc.org")) return { text: "Handle Redirect https://publisher", statusCode: 200 };
    return { text: "<article><body><p>" + "Fallback body. ".repeat(40) + "</p></body></article>", statusCode: 200 };
  },
});
assert(fallback.text.includes("Fallback body") && fallback.kind === "html", "a short Europe PMC page falls back to the OpenAlex landing page");

const failedFetch = await runScholarFulltext({ url: "https://example.com/paper" }, {
  fetchText: async () => {
    throw new Error("network down");
  },
});
assert(/Fetch failed/.test(failedFetch.note) && failedFetch.text === "", "a fetch failure becomes a note, not a thrown error");

const noLinks = await runScholarFulltext({ doi: "10.1000/x" }, {
  getJsonFn: async () => ({ display_name: "No OA", best_oa_location: null, primary_location: null }),
  fetchText: async () => ({ text: "unused" }),
});
assert(noLinks.kind === "none" && noLinks.fulltextKind === "abstract-only" && /No open-access/.test(noLinks.note), "a paper without OA links says so and marks abstract-only");

section("E2. CS Phase 1: arXiv HTML/ar5iv priority, fulltextKind, bibtex");
const arxivTargets = [];
const arxivFull = await runScholarFulltext({ url: "https://arxiv.org/pdf/2501.00001v2" }, {
  fetchText: async (url) => {
    arxivTargets.push(url);
    if (url.startsWith("https://arxiv.org/html/")) throw new Error("404 no html");
    return { text: `<html><body><article><p>${"ar5iv body text. ".repeat(25)}</p></article></body></html>`, statusCode: 200 };
  },
  fetchPdfText: async (url) => {
    arxivTargets.push(url);
    return { text: "pdf fallback", statusCode: 200 };
  },
});
assert(arxivTargets[0] === "https://arxiv.org/html/2501.00001", "official arXiv HTML is tried before PDF");
assert(arxivTargets[1] === "https://ar5iv.labs.arxiv.org/html/2501.00001", "ar5iv is tried after official arXiv HTML");
assert(arxivFull.fulltextKind === "html" && arxivFull.text.includes("ar5iv body text"), "ar5iv success returns fulltextKind=html");
assert(!arxivTargets.some((u) => u.includes("/pdf/")), "PDF is skipped when HTML succeeds");

const bibResolved = await resolveDoiFullText("10.1145/12345", {
  getJsonFn: async (url) => {
    if (url.includes("api.openalex.org")) {
      return {
        display_name: "ACM Paper",
        primary_location: { source: { display_name: "SIGCOMM" } },
        best_oa_location: { pdf_url: "https://example.com/acm.pdf" },
      };
    }
    return { resultList: { result: [] } };
  },
  includeBibtex: true,
  fetchBibtexFn: async () => "@inproceedings{acm2026,title={ACM Paper}}",
});
assert(bibResolved.bibtex === "@inproceedings{acm2026,title={ACM Paper}}" && bibResolved.status === "published", "resolveDoiFullText surfaces native BibTeX and published status");

section("F. tool registration");
let registered = null;
const fakeCtx = { inject: (_slots, fn) => fn({ effect: (f) => f(), tools: { register: (tool) => { registered = tool; return () => {}; } } }) };
registerScholarFulltextTool(fakeCtx, {
  wrapUntrustedBlock: (text) => `<u>${text}</u>`,
  fetchText: async () => ({ text: "tool text", statusCode: 200 }),
});
assert(registered?.name === "scholar_fulltext", "the tool registers under scholar_fulltext");
for (const param of ["doi", "url", "query", "maxChars"]) {
  assert(Object.prototype.hasOwnProperty.call(registered.parameters?.properties ?? {}, param), `the tool exposes ${param}`);
}
assert(Object.prototype.hasOwnProperty.call(registered.output.schema.properties, "text"), "the output schema exposes text");
const rendered = registered.output.render({}, await registered.execute({ url: "https://example.com/paper" }));
assert(rendered[0].text.includes("tool text") && rendered[0].text.includes("<u>"), "render returns the extracted text inside the untrusted block");
const bad = await registered.execute({});
assert(/one of doi, url or query/.test(bad.error ?? ""), "an empty input returns an actionable error");
assert(registered.output.render({}, bad)[0].text.includes("failed"), "the error path renders");

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} scholar fulltext checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const failure of failures) console.log("  - " + failure);
  process.exitCode = 1;
}
