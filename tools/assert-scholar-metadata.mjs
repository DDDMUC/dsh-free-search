// Scholarly metadata mapping assertions (#217): the nine academic adapters
// enrich the same optional fields, and the sanitizers keep bad values out.
// Pure fixtures: no key, no network, no test framework.
// Run: node tools/assert-scholar-metadata.mjs
import {
  cleanAuthors,
  cleanCitations,
  cleanDoi,
  cleanOaUrl,
  cleanVenue,
  cleanStatus,
  cleanBibtex,
  extractCodeUrl,
  isPreprintVenue,
  openAlexAbstract,
  scholarTag,
} from "../lib/scholar_meta.js";
import {
  DBLP_TIMEOUT_MS,
  isDblpEmptyPool,
  mapCrossrefWork,
  mapDoajResult,
  mapDblpHit,
  mapEuropePmcResult,
  mapOpenAlexWork,
  mapOpenaireResult,
  mapPubmedSummary,
  mapS2Paper,
  mapZenodoRecord,
  mapChinaXivPaper,
  mapArxivEntry,
  parseArxivEntries,
} from "../lib/domain_engines.js";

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

section("A. sanitizers");

const manyAuthors = ["A One", "B Two", "C Three", "D Four", "E Five", "F Six", "G Seven", "A One"];
assert(
  JSON.stringify(cleanAuthors(manyAuthors)) === JSON.stringify(["A One", "B Two", "C Three", "D Four", "E Five", "F Six"]),
  "authors cap at six and de-duplicate case-insensitively",
);
assert(cleanAuthors(["  Ada   Lovelace ", "", null, 42]).length === 1, "blank and non-string authors are dropped");
assert(cleanAuthors("Ada").length === 0, "a bare string is not an author list");

const longVenue = "x".repeat(200);
assert(cleanVenue("  Journal   of\nTests  ") === "Journal of Tests", "venue collapses whitespace");
assert(cleanVenue(longVenue).length === 120, "venue is capped at 120 chars");

assert(cleanDoi("https://doi.org/10.1145/3292500.3330701") === "10.1145/3292500.3330701", "DOI URLs are stripped");
assert(cleanDoi("doi: 10.1000/xyz") === "10.1000/xyz", "the doi: prefix is stripped");
assert(cleanDoi("https://example.com/paper") === "", "a non-DOI link is not accepted as a DOI");
assert(cleanDoi("10.1000/") === "", "an empty DOI suffix is rejected");

assert(cleanCitations("12") === 12, "a numeric string becomes a count");
assert(cleanCitations(-1) === undefined && cleanCitations("n/a") === undefined, "negative and non-numeric counts are absent");

assert(cleanOaUrl("https://example.com/paper.pdf") === "https://example.com/paper.pdf", "an https OA link is kept");
assert(cleanOaUrl("javascript:alert(1)") === "" && cleanOaUrl("not a url") === "", "non-http OA values are dropped");

const tag = scholarTag({
  authors: ["Ada Lovelace", "Alan Turing"],
  venue: "Journal of Tests",
  citations: 42,
  doi: "10.1000/xyz",
  oaUrl: "https://example.com/paper.pdf",
});
assert(tag.includes("Ada Lovelace, Alan Turing"), "the tag carries authors");
assert(tag.includes("Journal of Tests") && tag.includes("cited 42"), "the tag carries venue and citations");
assert(tag.includes("doi:10.1000/xyz") && tag.includes("OA: https://example.com/paper.pdf"), "the tag carries DOI and OA URL");
assert(scholarTag({ authors: ["A", "B", "C", "D"] }).includes("A, B, C +1"), "the display caps authors at three plus a count");
assert(scholarTag({ pdfUrl: "https://example.com/paper.pdf" }).includes("PDF: https://example.com/paper.pdf"), "a PDF link is labelled PDF");
assert(scholarTag({ venue: "v".repeat(400) }).length <= 262, "a long tag is capped");

assert(
  openAlexAbstract({ We: [0], study: [1], retrieval: [2], "and": [3], ranking: [4] }) === "We study retrieval and ranking",
  "an inverted abstract is rebuilt in position order",
);
assert(openAlexAbstract(null) === "" && openAlexAbstract([]) === "", "a missing inverted abstract stays empty");

section("B. Crossref");
const crossref = mapCrossrefWork({
  DOI: "10.1145/3292500.3330701",
  title: ["A Crossref Paper"],
  author: [{ given: "Ada", family: "Lovelace" }, { name: "The Org" }],
  "container-title": ["Proceedings of Tests"],
  "is-referenced-by-count": 17,
  issued: { "date-parts": [[2024, 5, 1]] },
  abstract: "<jats:p>An abstract.</jats:p>",
});
assert(crossref.url === "https://doi.org/10.1145/3292500.3330701", "Crossref links through the DOI");
assert(JSON.stringify(crossref.authors) === JSON.stringify(["Ada Lovelace", "The Org"]), "Crossref authors are normalised");
assert(crossref.venue === "Proceedings of Tests" && crossref.citations === 17, "Crossref venue and citations are carried");
assert(crossref.doi === "10.1145/3292500.3330701" && crossref.publishedAt === "2024", "Crossref DOI and year are carried");
assert(crossref.snippet === "An abstract.", "Crossref abstract text replaces the old DOI-only snippet");

section("C. OpenAlex");
const openalex = mapOpenAlexWork({
  id: "https://openalex.org/W1",
  doi: "https://doi.org/10.1000/abc",
  display_name: "An OpenAlex Paper",
  publication_year: 2023,
  cited_by_count: 99,
  authorships: [{ author: { display_name: "Ada Lovelace" } }, { author: { display_name: "Alan Turing" } }],
  primary_location: { source: { display_name: "Nature" }, pdf_url: null },
  best_oa_location: { pdf_url: "https://example.com/oa.pdf", landing_page_url: "https://example.com/paper" },
  abstract_inverted_index: { We: [0], study: [1], search: [2] },
});
assert(openalex.url === "https://doi.org/10.1000/abc" && openalex.doi === "10.1000/abc", "OpenAlex prefers the DOI");
assert(openalex.authors.length === 2 && openalex.venue === "Nature", "OpenAlex authors and venue are carried");
assert(openalex.citations === 99 && openalex.publishedAt === "2023", "OpenAlex citations and year are carried");
assert(openalex.oaUrl === "https://example.com/oa.pdf", "OpenAlex uses the OA PDF before the landing page");
assert(openalex.pdfUrl === "https://example.com/oa.pdf" && openalex.fullTextUrl === "https://example.com/paper", "OpenAlex separates the PDF from the landing page");
assert(openalex.snippet === "We study search", "OpenAlex snippets contain the rebuilt abstract");

section("D. Semantic Scholar");
const s2 = mapS2Paper({
  paperId: "abc123",
  title: "An S2 Paper",
  year: 2022,
  url: null,
  abstract: "An S2 abstract.",
  citationCount: 5,
  authors: [{ name: "Ada Lovelace" }],
  venue: "NeurIPS",
  externalIds: { DOI: "10.1000/s2" },
  openAccessPdf: { url: "https://example.com/s2.pdf" },
});
assert(s2.url === "https://www.semanticscholar.org/paper/abc123", "S2 falls back to the paperId URL");
assert(JSON.stringify(s2.authors) === JSON.stringify(["Ada Lovelace"]) && s2.venue === "NeurIPS", "S2 authors and venue are carried");
assert(s2.doi === "10.1000/s2" && s2.citations === 5, "S2 DOI and citations are carried");
assert(s2.oaUrl === "https://example.com/s2.pdf" && s2.publishedAt === "2022", "S2 OA link and year are carried");
assert(s2.pdfUrl === "https://example.com/s2.pdf", "S2 exposes the PDF separately");

section("E. arXiv");
const arxivXml = `<feed xmlns="http://www.w3.org/2005/Atom">
<entry>
  <id>http://arxiv.org/abs/2401.12345v1</id>
  <published>2024-01-22T10:00:00Z</published>
  <title>A Preprint</title>
  <summary>  A short   abstract. </summary>
  <author><name>Ada Lovelace</name></author>
  <author><name>Alan Turing</name></author>
  <arxiv:doi>10.1000/arxiv</arxiv:doi>
  <link href="http://arxiv.org/pdf/2401.12345v1" rel="related" title="pdf" type="application/pdf"/>
</entry>
</feed>`;
const parsed = parseArxivEntries(arxivXml);
assert(parsed.length === 1, "one Atom entry is parsed");
const arxiv = mapArxivEntry(parsed[0]);
assert(arxiv.title === "A Preprint" && arxiv.publishedAt === "2024-01-22", "arXiv title and date are carried");
assert(JSON.stringify(arxiv.authors) === JSON.stringify(["Ada Lovelace", "Alan Turing"]), "arXiv authors are parsed");
assert(arxiv.doi === "10.1000/arxiv" && arxiv.oaUrl === "http://arxiv.org/pdf/2401.12345v1", "arXiv DOI and PDF link are parsed");
assert(arxiv.pdfUrl === "http://arxiv.org/pdf/2401.12345v1", "arXiv exposes the PDF separately");
assert(arxiv.snippet === "A short abstract.", "arXiv summaries collapse whitespace");

section("F. PubMed");
const pubmed = mapPubmedSummary("12345678", {
  title: "A PubMed Paper",
  source: "Test J",
  fulljournalname: "The Test Journal",
  pubdate: "2021 Mar 15",
  authors: [{ name: "Lovelace A" }, { name: "Turing A" }],
  articleids: [{ idtype: "doi", value: "10.1000/pubmed" }, { idtype: "pmc", value: "PMC7654321" }],
  elocationid: "doi: 10.1000/other",
});
assert(pubmed.url === "https://pubmed.ncbi.nlm.nih.gov/12345678/", "PubMed keeps its canonical URL");
assert(pubmed.authors.length === 2 && pubmed.venue === "The Test Journal", "PubMed authors and journal are carried");
assert(pubmed.doi === "10.1000/pubmed", "PubMed prefers the DOI in articleids");
assert(pubmed.publishedAt === "2021", "PubMed extracts the year from pubdate");
assert(pubmed.fullTextUrl === "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/", "PubMed exposes the PMC full text");

section("G. Europe PMC");
const europepmc = mapEuropePmcResult({
  id: "PMC123",
  source: "MED",
  title: "A Europe PMC Paper",
  authorString: "Lovelace A, Turing A.",
  journalTitle: "The Test Journal",
  pubYear: "2020",
  firstPublicationDate: "2020-02-02",
  doi: "10.1000/epmc",
  citedByCount: 8,
  isOpenAccess: "Y",
  abstractText: "An EPMC abstract.",
  fullTextUrlList: { fullTextUrl: [
    { availability: "Open access", documentStyle: "pdf", url: "https://example.com/epmc.pdf" },
    { availability: "Open access", documentStyle: "html", url: "https://europepmc.org/article/MED/123" },
  ] },
});
assert(europepmc.url === "https://doi.org/10.1000/epmc", "Europe PMC links through the DOI");
assert(JSON.stringify(europepmc.authors) === JSON.stringify(["Lovelace A", "Turing A"]), "Europe PMC author strings are split");
assert(europepmc.venue === "The Test Journal" && europepmc.citations === 8, "Europe PMC venue and citations are carried");
assert(europepmc.oaUrl === "https://example.com/epmc.pdf" && europepmc.snippet === "An EPMC abstract.", "Europe PMC OA link and abstract are carried");
assert(europepmc.pdfUrl === "https://example.com/epmc.pdf" && europepmc.fullTextUrl === "https://europepmc.org/article/MED/123", "Europe PMC separates the PDF from the HTML full text");

section("H. dblp");
const dblp = mapDblpHit({
  info: {
    title: "A dblp Paper",
    venue: "ICSE",
    year: "2019",
    doi: "10.1000/dblp",
    authors: { author: [{ text: "Ada Lovelace" }, { text: "Alan Turing" }] },
    url: "https://dblp.org/rec/conf/icse/x",
  },
});
assert(dblp.authors.length === 2 && dblp.venue === "ICSE", "dblp authors and venue are carried");
assert(dblp.doi === "10.1000/dblp" && dblp.publishedAt === "2019", "dblp DOI and year are carried");

section("I. Zenodo");
const zenodo = mapZenodoRecord({
  id: 42,
  metadata: {
    title: "A Dataset",
    description: "<p>Dataset <b>description</b>.</p>",
    publication_date: "2018-03-04",
    creators: [{ name: "Lovelace, Ada" }],
    journal_title: "Data Journal",
    doi: "10.5281/zenodo.42",
  },
  files: [{ key: "dataset.pdf", type: "application/pdf", links: { self: "https://zenodo.org/records/42/files/dataset.pdf" } }],
});
assert(zenodo.url === "https://zenodo.org/records/42" && zenodo.publishedAt === "2018-03-04", "Zenodo record URL and date are carried");
assert(zenodo.authors[0] === "Lovelace, Ada" && zenodo.venue === "Data Journal", "Zenodo creators and journal are carried");
assert(zenodo.doi === "10.5281/zenodo.42" && zenodo.oaUrl === "https://zenodo.org/records/42/files/dataset.pdf", "Zenodo DOI and PDF are carried");
assert(zenodo.pdfUrl === "https://zenodo.org/records/42/files/dataset.pdf", "Zenodo exposes the PDF separately");

section("J. DOAJ");
const doaj = mapDoajResult({
  bibjson: {
    title: "An OA Article",
    year: "2017",
    author: [{ name: "Ada Lovelace" }, { name: "Alan Turing" }],
    journal: { title: "Open Journal" },
    identifier: [{ type: "doi", id: "10.1000/doaj" }, { type: "pissn", id: "1234-5678" }],
    link: [{ url: "https://example.com/article" }],
  },
});
assert(doaj.authors.length === 2 && doaj.venue === "Open Journal", "DOAJ authors and journal are carried");
assert(doaj.doi === "10.1000/doaj" && doaj.oaUrl === "https://example.com/article", "DOAJ DOI and article link are carried");
assert(doaj.fullTextUrl === "https://example.com/article" && doaj.pdfUrl === undefined, "DOAJ exposes the landing page as full text, without inventing a PDF");
assert(doaj.publishedAt === "2017", "DOAJ year is carried");

section("K. ChinaXiv and OpenAIRE");
const chinaxiv = mapChinaXivPaper({
  id: "chinaxiv-202609.00292",
  title: "A ChinaXiv Preprint",
  authors: ["Liu Zuhong, Zhou Ronggang", "He Xiaohan"],
  abstract: "A Chinese preprint abstract.",
  date: "2026-09-21",
  source_url: "https://chinaxiv.org/abs/202609.00292",
  _links: { pdf: "/api/v1/papers/chinaxiv-202609.00292/pdf", self: "/api/v1/papers/chinaxiv-202609.00292" },
});
assert(chinaxiv.url === "https://chinaxiv.org/abs/202609.00292" && chinaxiv.publishedAt === "2026-09-21", "ChinaXiv keeps the source URL and date");
assert(JSON.stringify(chinaxiv.authors) === JSON.stringify(["Liu Zuhong", "Zhou Ronggang", "He Xiaohan"]), "ChinaXiv comma-separated authors are split");
assert(chinaxiv.pdfUrl === "https://chinarxiv.org/api/v1/papers/chinaxiv-202609.00292/pdf", "ChinaXiv PDF links are absolute");

const openaire = mapOpenaireResult({
  metadata: { "oaf:entity": { "oaf:result": {
    title: { $: "改进的神经网络" },
    creator: [{ $: "梁海波" }, { $: "丁帅" }],
    description: { $: "中文摘要。" },
    dateofacceptance: { $: "2022-01-01" },
    measure: [{ "@id": "citationCount", "@score": "3" }],
    journal: { "@name": "色谱" },
    children: { instance: {
      alternateidentifier: { "@classid": "doi", $: "10.1000/openaire" },
      url: [{ $: "https://example.com/article" }],
    } },
  } } },
});
assert(openaire.title === "改进的神经网络" && openaire.authors.length === 2, "OpenAIRE keeps Chinese titles and creators");
assert(openaire.venue === "色谱" && openaire.doi === "10.1000/openaire" && openaire.citations === 3, "OpenAIRE venue, DOI and citations are carried");
assert(openaire.fullTextUrl === "https://example.com/article" && openaire.publishedAt === "2022", "OpenAIRE keeps the landing page and year");

section("L. shared result shape");
const all = [crossref, openalex, s2, arxiv, pubmed, europepmc, dblp, zenodo, doaj];
assert(all.every((row) => typeof row.url === "string" && row.url.length > 0), "every result has a URL");
assert(all.every((row) => typeof row.title === "string" && row.title.length > 0), "every result has a title");
assert(all.every((row) => row.snippet.length <= 280), "every snippet stays within 280 chars");
assert(all.every((row) => !Object.values(row).includes(undefined)), "absent optional fields are omitted, not undefined");

section("M. CS scholar Phase 1 guards (status, codeUrl, bibtex, DBLP 503)");
assert(isPreprintVenue("arXiv") && isPreprintVenue("CoRR") && !isPreprintVenue("ICLR 2026"), "preprint venues are distinguished from published venues");
assert(cleanStatus("RETRACTED") === "retracted" && cleanStatus("unknown") === "", "status sanitizer accepts only published/preprint/retracted");
assert(cleanBibtex("@inproceedings{a2026,title={X}}").startsWith("@inproceedings") && cleanBibtex("not bibtex") === "", "bibtex sanitizer keeps only native entries");
assert(extractCodeUrl("See code at https://github.com/org/repo.") === "https://github.com/org/repo", "code URL extracted without trailing punctuation");
assert(extractCodeUrl("Model on https://huggingface.co/org/model-v1, weights included") === "https://huggingface.co/org/model-v1", "Hugging Face repo URL extracted");
assert(extractCodeUrl("Visit https://example.com/blog") === "", "non-code URLs are ignored");
const retractedCrossref = mapCrossrefWork({
  DOI: "10.1145/123",
  title: ["Retracted Work"],
  "container-title": ["SIGMOD"],
  "update-to": [{ type: "retraction" }],
});
assert(retractedCrossref.status === "retracted", "Crossref retraction update marks status=retracted");
const retractedOa = mapOpenAlexWork({ id: "https://openalex.org/W2", display_name: "R", is_retracted: true, primary_location: { source: { display_name: "NeurIPS" } } });
assert(retractedOa.status === "retracted", "OpenAlex is_retracted marks status=retracted");
const arxivComment = parseArxivEntries(`<feed><entry><id>https://arxiv.org/abs/2601.12345v2</id><title>T</title><summary>S</summary><arxiv:comment>Accepted at ICLR 2026. Code: https://github.com/demo/cool.</arxiv:comment></entry></feed>`)[0];
const arxivMapped = mapArxivEntry(arxivComment);
assert(arxivMapped.status === "preprint" && arxivMapped.arxivId === "2601.12345" && arxivMapped.codeUrl === "https://github.com/demo/cool", "arXiv comment yields codeUrl, bare arxivId and preprint status");
assert(scholarTag({ status: "retracted", venue: "NeurIPS", codeUrl: "https://github.com/a/b" }).includes("RETRACTED"), "scholarTag highlights retracted papers");
assert(scholarTag({ status: "published", venue: "ICLR 2026" }).includes("Published: ICLR 2026"), "scholarTag labels published venue");
assert(scholarTag({ status: "preprint", arxivId: "2601.12345" }).includes("Preprint: arXiv 2601.12345"), "scholarTag labels preprint arXiv id");
assert(DBLP_TIMEOUT_MS <= 8000 && isDblpEmptyPool(503) && !isDblpEmptyPool(200), "DBLP uses short timeout and detects 503 empty pool");

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} scholar metadata checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const failure of failures) console.log("  - " + failure);
  process.exitCode = 1;
}
