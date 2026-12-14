// Cross-source scholarly search (Phase 2).
//
// The individual academic adapters already return the same optional fields.
// This module runs several of them, merges duplicates by DOI or normalised
// title, ranks with reciprocal rank fusion, and applies the year filter.
// Pure functions are exported so the tests never touch the network.
export const SCHOLAR_SOURCES = Object.freeze(["openalex", "crossref", "arxiv", "s2", "pubmed", "europepmc"]);
export const SCHOLAR_EXTRA_SOURCES = Object.freeze(["doaj"]);
export const SCHOLAR_ALL_SOURCES = Object.freeze([...SCHOLAR_SOURCES, ...SCHOLAR_EXTRA_SOURCES]);
export const DEFAULT_SCHOLAR_SOURCES = Object.freeze([...SCHOLAR_SOURCES]);
export const SCHOLAR_SORTS = Object.freeze(["relevance", "citations", "year"]);
export const SCHOLAR_DEFAULT_MAX_RESULTS = 10;
export const SCHOLAR_MAX_RESULTS = 20;
export const SCHOLAR_SOURCE_TIMEOUT_MS = 12_000;

const RRF_K = 60;

export function normalizeScholarSources(value) {
  if (!Array.isArray(value) || value.length === 0) return [...DEFAULT_SCHOLAR_SOURCES];
  const ids = [...new Set(
    value
      .map((entry) => String(entry ?? "").trim().toLowerCase())
      .filter((id) => SCHOLAR_ALL_SOURCES.includes(id)),
  )];
  if (ids.length === 0) {
    throw new Error(`scholar sources must be one of: ${SCHOLAR_ALL_SOURCES.join(", ")}`);
  }
  return ids;
}

export function normalizeScholarSort(value) {
  const id = String(value ?? "").trim().toLowerCase();
  return SCHOLAR_SORTS.includes(id) ? id : "relevance";
}

export function normalizeScholarYear(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  const year = Math.floor(n);
  return year >= 1900 && year <= 2100 ? year : undefined;
}

export function normalizeScholarMaxResults(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return SCHOLAR_DEFAULT_MAX_RESULTS;
  return Math.min(Math.max(Math.floor(n), 1), SCHOLAR_MAX_RESULTS);
}

/** Year from the leading YYYY of publishedAt; undefined when the row has no usable date. */
export function scholarYearOf(row) {
  const match = /^(\d{4})/.exec(String(row?.publishedAt ?? "").trim());
  return match ? Number(match[1]) : undefined;
}

function titleKey(title) {
  return String(title ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 240);
}

function compatibleYears(a, b) {
  const left = scholarYearOf(a);
  const right = scholarYearOf(b);
  return left === undefined || right === undefined || Math.abs(left - right) <= 1;
}

function isPdf(url) {
  return /pdf/i.test(String(url ?? ""));
}

function mergeAuthors(left, right) {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  if (a.length === 0) return b.slice(0, 6);
  if (b.length === 0) return a.slice(0, 6);
  if (a.length !== b.length) return (a.length > b.length ? a : b).slice(0, 6);
  const out = [...a];
  const seen = new Set(a.map((name) => String(name).toLowerCase()));
  for (const name of b) {
    if (!seen.has(String(name).toLowerCase())) out.push(name);
  }
  return out.slice(0, 6);
}

function mergeInto(target, row, source, rank) {
  target._ranks.push({ source, rank });
  target.seenIn = [...new Set([...target.seenIn, source])];
  target.authors = mergeAuthors(target.authors, row.authors);
  if (!target.venue && row.venue) target.venue = row.venue;
  if (!target.doi && row.doi) {
    target.doi = row.doi;
    target.url = `https://doi.org/${row.doi}`;
  }
  if (Number.isFinite(row.citations)) {
    target.citations = Number.isFinite(target.citations) ? Math.max(target.citations, row.citations) : row.citations;
  }
  if (row.oaUrl && (!target.oaUrl || (!isPdf(target.oaUrl) && isPdf(row.oaUrl)))) {
    target.oaUrl = row.oaUrl;
  }
  if (!target.publishedAt || (row.publishedAt && row.publishedAt.length > target.publishedAt.length)) {
    target.publishedAt = row.publishedAt;
  }
  if (row.snippet && (!target.snippet || row.snippet.length > target.snippet.length)) {
    target.snippet = row.snippet;
  }
  if (!target.title && row.title) target.title = row.title;
}

/**
 * Merge rows from several sources. DOI wins; a missing DOI falls back to the
 * normalised title, with a one-year tolerance so a preprint and its proceedings
 * version can merge while unrelated papers with the same short title do not.
 */
export function mergeScholarRows(groups) {
  const byDoi = new Map();
  const byTitle = new Map();
  const merged = [];

  for (const group of groups) {
    const source = String(group?.source ?? "");
    const rows = Array.isArray(group?.rows) ? group.rows : [];
    rows.forEach((row, rank) => {
      if (!row || typeof row !== "object" || !row.url) return;
      const doi = String(row.doi ?? "").trim().toLowerCase();
      const title = titleKey(row.title);
      let target = doi ? byDoi.get(doi) : undefined;
      if (!target && title) {
        const candidates = byTitle.get(title) || [];
        target = candidates.find((candidate) => compatibleYears(candidate, row));
      }
      if (target) {
        mergeInto(target, row, source, rank);
      } else {
        target = { ...row, seenIn: [source], _ranks: [{ source, rank }] };
        merged.push(target);
      }
      if (doi) byDoi.set(doi, target);
      if (title) {
        const candidates = byTitle.get(title) || [];
        if (!candidates.includes(target)) candidates.push(target);
        byTitle.set(title, candidates);
      }
    });
  }
  return merged;
}

/** Inclusive year filter; rows without a year cannot satisfy it and are dropped. */
export function filterScholarYears(rows, yearFrom, yearTo) {
  let from = normalizeScholarYear(yearFrom);
  let to = normalizeScholarYear(yearTo);
  if (from === undefined && to === undefined) return rows;
  if (from !== undefined && to !== undefined && from > to) [from, to] = [to, from];
  return rows.filter((row) => {
    const year = scholarYearOf(row);
    if (year === undefined) return false;
    if (from !== undefined && year < from) return false;
    if (to !== undefined && year > to) return false;
    return true;
  });
}

/** Reciprocal rank fusion: a row found by several sources outranks a single hit. */
export function rankScholarRows(rows, sort = "relevance") {
  const mode = normalizeScholarSort(sort);
  const scored = rows.map((row) => {
    const score = (row._ranks || []).reduce((sum, entry) => sum + 1 / (RRF_K + entry.rank + 1), 0);
    const { _ranks, ...rest } = row;
    return { ...rest, _score: score };
  });
  const citationsOf = (row) => (Number.isFinite(row.citations) ? row.citations : -1);
  const yearOf = (row) => scholarYearOf(row) ?? -1;
  scored.sort((a, b) => {
    if (mode === "citations") {
      return citationsOf(b) - citationsOf(a) || b._score - a._score || yearOf(b) - yearOf(a);
    }
    if (mode === "year") {
      return yearOf(b) - yearOf(a) || citationsOf(b) - citationsOf(a) || b._score - a._score;
    }
    return b._score - a._score || citationsOf(b) - citationsOf(a) || yearOf(b) - yearOf(a);
  });
  return scored.map(({ _score, ...row }) => row);
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Run the selected sources, merge, filter, rank and cap.
 * `runSource(id, query, options)` is injected so the orchestrator is testable.
 */
export async function runScholarSearch(query, options = {}) {
  const sources = normalizeScholarSources(options.sources);
  const sort = normalizeScholarSort(options.sort);
  const maxResults = normalizeScholarMaxResults(options.maxResults);
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : SCHOLAR_SOURCE_TIMEOUT_MS;
  const runSource = options.runSource;
  if (typeof runSource !== "function") throw new Error("scholar search needs a runSource function");

  const settled = await Promise.allSettled(
    sources.map(async (source) => {
      let apiKey = "";
      if (typeof options.credential === "function") {
        try {
          apiKey = String((await options.credential(source)) ?? "");
        } catch {
          apiKey = "";
        }
      }
      const rows = await withTimeout(
        Promise.resolve(runSource(source, query, apiKey ? { apiKey } : undefined)),
        timeoutMs,
      );
      return { source, rows: Array.isArray(rows) ? rows : [] };
    }),
  );

  const groups = [];
  const failures = [];
  settled.forEach((result, index) => {
    if (result.status === "fulfilled") {
      groups.push(result.value);
    } else {
      failures.push(`${sources[index]}: ${result.reason?.message ?? String(result.reason)}`);
    }
  });
  if (groups.length === 0) {
    throw new Error(`all scholar sources failed (${failures.join("; ")})`);
  }

  const merged = mergeScholarRows(groups);
  const filtered = filterScholarYears(merged, options.yearFrom, options.yearTo);
  return rankScholarRows(filtered, sort).slice(0, maxResults);
}
