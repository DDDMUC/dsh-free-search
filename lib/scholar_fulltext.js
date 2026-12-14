// Open-access full-text resolution and extraction for scholar_fulltext.
//
// Resolution is metadata-only: OpenAlex and Europe PMC supply the OA links.
// Fetching is injected (`fetchText`) so the plugin and the MCP server share the
// same logic without importing the host's fetch stack. PDFs are never parsed
// here: when the fetch layer cannot turn one into text, the PDF link is
// returned with a note instead.
import { httpsJson, htmlToText } from "./fetch_upstream.js";
import { extractMainHtml } from "./html_extract.js";
import { cleanDoi, cleanOaUrl } from "./scholar_meta.js";
import { ENGINES } from "./domain_engines.js";

const UA = { "User-Agent": "dsh-free-search/1.0 (plugin)", Accept: "application/json" };
const DEFAULT_MAX_CHARS = 12_000;
const MAX_MAX_CHARS = 30_000;
const MIN_MAX_CHARS = 1_000;

async function getJson(url) {
  const response = await httpsJson("GET", url, { headers: UA, timeoutMs: 20_000 });
  if (response.status !== 200) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
  return JSON.parse(response.text);
}

/** Europe PMC fullTextXML is slower than the JSON API: one retry, 15 s each. */
async function fetchXmlDefault(url) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await httpsJson("GET", url, {
        headers: { ...UA, Accept: "application/xml" },
        timeoutMs: 15_000,
      });
      if (response.status === 200 && String(response.text).trim()) {
        return { text: response.text, statusCode: response.status, url };
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("fetch failed");
}

function isPdfUrl(value) {
  try {
    const url = new URL(String(value));
    return /\.pdf$/i.test(url.pathname) || /(?:^|[?&])pdf=/i.test(url.search);
  } catch {
    return /\.pdf(?:[?#]|$)/i.test(String(value));
  }
}

function europePmcLinks(result) {
  const list = Array.isArray(result?.fullTextUrlList?.fullTextUrl)
    ? result.fullTextUrlList.fullTextUrl
    : result?.fullTextUrlList?.fullTextUrl
      ? [result.fullTextUrlList.fullTextUrl]
      : [];
  const open = /^Y$/i.test(String(result?.isOpenAccess || ""))
    || list.some((entry) => /open|free/i.test(String(entry?.availability || "")));
  if (!open) return {};
  const pdf = list.find((entry) => /pdf/i.test(`${entry?.documentStyle || ""} ${entry?.url || ""}`));
  const html = list.find((entry) => /html|xml/i.test(String(entry?.documentStyle || "")));
  return {
    pdfUrl: cleanOaUrl(pdf?.url),
    fullTextUrl: cleanOaUrl(html?.url) || (result?.pmcid ? `https://europepmc.org/articles/${result.pmcid}` : ""),
    xmlUrl: result?.pmcid ? `https://www.ebi.ac.uk/europepmc/webservices/rest/${result.pmcid}/fullTextXML` : "",
  };
}

/**
 * Resolve a DOI through OpenAlex and Europe PMC. Both are best-effort: one may
 * fail or have no OA copy, the other can still answer.
 */
export async function resolveDoiFullText(doi, { getJsonFn = getJson } = {}) {
  const clean = cleanDoi(doi);
  if (!clean) throw new Error(`not a DOI: ${doi}`);
  const encoded = encodeURIComponent(clean).replace(/%2F/gi, "/");
  let work = null;
  let epmc = null;
  const failures = [];
  try {
    work = await getJsonFn(`https://api.openalex.org/works/https://doi.org/${encoded}`);
  } catch (error) {
    failures.push(`openalex: ${error?.message ?? String(error)}`);
  }
  try {
    const search = await getJsonFn(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:%22${encodeURIComponent(clean)}%22&format=json&resultType=core&pageSize=1`);
    epmc = search?.resultList?.result?.[0] ?? null;
  } catch (error) {
    failures.push(`europepmc: ${error?.message ?? String(error)}`);
  }
  if (!work && !epmc) {
    throw new Error(`no metadata found for DOI ${clean}${failures.length ? ` (${failures.join("; ")})` : ""}`);
  }

  const best = work?.best_oa_location;
  const primary = work?.primary_location;
  const openAlexPdf = cleanOaUrl(best?.pdf_url);
  const openAlexFull = cleanOaUrl(best?.landing_page_url || primary?.landing_page_url);
  const epmcLinks = europePmcLinks(epmc);
  const pdfUrl = openAlexPdf || epmcLinks.pdfUrl || "";
  const fullTextUrl = epmcLinks.fullTextUrl || openAlexFull || "";
  return {
    title: epmc?.title || work?.display_name || "",
    doi: clean,
    url: `https://doi.org/${clean}`,
    pdfUrl,
    fullTextUrl,
    landingUrl: openAlexFull || "",
    xmlUrl: epmcLinks.xmlUrl || "",
    oaUrl: pdfUrl || fullTextUrl,
    source: [work ? "openalex" : "", epmc ? "europepmc" : ""].filter(Boolean).join("+"),
  };
}

/** A direct URL is already the target; only classify it as PDF or HTML. */
export function resolveUrlFullText(value) {
  const url = cleanOaUrl(value);
  if (!url) throw new Error(`url must be an http(s) link: ${value}`);
  const kind = isPdfUrl(url) ? "pdf" : "html";
  return {
    title: "",
    doi: "",
    url,
    pdfUrl: kind === "pdf" ? url : "",
    fullTextUrl: kind === "html" ? url : "",
    oaUrl: url,
    source: "direct",
  };
}

/** Search scholar and resolve the first hit that has a DOI or an OA link. */
export async function resolveQueryFullText(query, options = {}) {
  const searchScholar = options.searchScholar
    ?? ((value) => ENGINES.scholar.run(value, { maxResults: 5 }));
  const rows = await searchScholar(query);
  const row = (Array.isArray(rows) ? rows : []).find((entry) => entry?.doi || entry?.fullTextUrl || entry?.pdfUrl);
  if (!row) throw new Error(`no scholarly result with an open-access link for "${query}"`);
  if (row.doi) {
    const resolved = await resolveDoiFullText(row.doi, options);
    return {
      ...resolved,
      title: resolved.title || row.title || "",
      source: `scholar+${resolved.source}`,
    };
  }
  return {
    title: row.title || "",
    doi: "",
    url: row.url || "",
    pdfUrl: cleanOaUrl(row.pdfUrl),
    fullTextUrl: cleanOaUrl(row.fullTextUrl),
    landingUrl: cleanOaUrl(row.url),
    oaUrl: cleanOaUrl(row.oaUrl),
    source: "scholar",
  };
}

/** Pick the best text target: HTML/XML first, then a PDF. */
export function pickFullTextTargets(resolution) {
  const targets = [];
  const push = (value, kindHint) => {
    const url = cleanOaUrl(value);
    if (!url || targets.some((target) => target.url === url)) return;
    targets.push({ kind: kindHint || (isPdfUrl(url) ? "pdf" : "html"), url });
  };
  push(resolution?.xmlUrl, "xml");
  push(resolution?.fullTextUrl);
  push(resolution?.landingUrl);
  push(resolution?.pdfUrl);
  push(resolution?.oaUrl);
  return targets;
}

export function pickFullTextTarget(resolution) {
  return pickFullTextTargets(resolution)[0] ?? null;
}

/** JATS XML: drop front matter and the reference list, then flatten the body. */
export function jatsToText(xml) {
  const source = String(xml ?? "");
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(source)?.[1] ?? source;
  return htmlToText(
    body
      .replace(/<ref-list\b[\s\S]*?<\/ref-list>/gi, " ")
      .replace(/<back\b[\s\S]*?<\/back>/gi, " "),
  );
}

function stripPublisherChrome(text) {
  return text
    .replace(/^(?:\s*(?:Loading metrics|Open Access|Peer-reviewed|Research Article|Check for updates|Article)\s*)+/i, "")
    .trim();
}

export function extractScholarText(raw, kind) {
  const text = String(raw ?? "");
  if (!text) return "";
  if (kind === "xml" || /<article-meta\b|<article\b[^>]*\barticle-type=|<front\b[^>]*>|<ref-list\b/i.test(text)) return jatsToText(text);
  if (kind === "html") {
    const extracted = extractMainHtml(text);
    return stripPublisherChrome(htmlToText(extracted || text));
  }
  return text;
}

function clampMaxChars(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_CHARS;
  return Math.min(Math.max(Math.floor(n), MIN_MAX_CHARS), MAX_MAX_CHARS);
}

async function resolveInput(input, options) {
  if (input?.url) return resolveUrlFullText(input.url);
  if (input?.doi) return resolveDoiFullText(input.doi, options);
  if (input?.query) return resolveQueryFullText(input.query, options);
  throw new Error("one of doi, url or query is required");
}

/**
 * Main entry: resolve, fetch, extract, cap.
 * `fetchText(url)` must return `{ text, statusCode?, url? }`.
 */
export async function runScholarFulltext(input = {}, options = {}) {
  const resolution = await resolveInput(input, options);
  const maxChars = clampMaxChars(input.maxChars ?? options.maxChars);
  const targets = pickFullTextTargets(resolution).slice(0, 3);
  const first = targets[0] ?? null;
  const base = {
    title: resolution.title || "",
    doi: resolution.doi || "",
    url: resolution.url || "",
    pdfUrl: resolution.pdfUrl || "",
    fullTextUrl: resolution.fullTextUrl || "",
    oaUrl: resolution.oaUrl || "",
    source: resolution.source || "",
    kind: first?.kind ?? "none",
    statusCode: 0,
    text: "",
    truncated: false,
    note: "",
  };
  if (!first) {
    return {
      ...base,
      note: "No open-access full text found; try web_fetch on the DOI or the publisher page.",
    };
  }
  if (typeof options.fetchText !== "function" && typeof options.fetchXml !== "function") {
    return { ...base, note: "No fetch layer available; open the link directly." };
  }

  const finish = (candidate, note) => {
    const text = candidate.text;
    const truncated = text.length > maxChars;
    return {
      ...base,
      kind: candidate.target.kind,
      statusCode: candidate.fetched?.statusCode ?? 0,
      text: truncated ? text.slice(0, maxChars) : text,
      truncated,
      note: truncated ? `truncated to ${maxChars} chars` : note,
    };
  };

  let best = null;
  let lastError = "";
  for (const target of targets) {
    const fetcher = target.kind === "xml" ? (options.fetchXml ?? fetchXmlDefault) : options.fetchText;
    if (typeof fetcher !== "function") {
      lastError = "no fetch layer for this target";
      continue;
    }
    let fetched;
    try {
      fetched = await fetcher(target.url);
    } catch (error) {
      lastError = error?.message ?? String(error);
      continue;
    }
    const text = extractScholarText(String(fetched?.text ?? ""), target.kind);
    const candidate = { target, text, fetched };
    if (text.trim().length >= 200) return finish(candidate, "");
    if (!best || text.length > best.text.length) best = candidate;
  }
  if (best && best.text.trim()) {
    return finish(best, `Only ${best.text.trim().length} chars extracted; the page may be a redirect or paywall.`);
  }
  return {
    ...base,
    kind: first.kind,
    statusCode: best?.fetched?.statusCode ?? 0,
    note: lastError
      ? `Fetch failed: ${lastError}; open the link directly.`
      : first.kind === "pdf"
        ? "PDF text was not extractable; open the PDF link directly."
        : "The page returned no readable text; open the link directly.",
  };
}
