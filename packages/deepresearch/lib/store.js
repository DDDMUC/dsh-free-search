// Run store & evidence ledger for Deep Research v2 (Phase 1).
//
// Stores all run artifacts under `<runDir>`:
//   - plan.json          structured research plan
//   - evidence.jsonl     append-only deduplicated atomic evidence ledger
//   - pages/<hash>.txt   cached raw extracted page text for deterministic audit
//   - gaps.json          latest gap & contradiction critic output
//   - sections/<id>.md   individual drafted report sections
//   - audit.json         deterministic citation & grounding audit
//   - metrics.json       run telemetry for A/B benchmarking
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SOURCE_TIERS = ["primary", "academic", "secondary", "forum", "unknown"];

const ACADEMIC_HOSTS = [
  "arxiv.org",
  "pubmed.ncbi.nlm.nih.gov",
  "pmc.ncbi.nlm.nih.gov",
  "europepmc.org",
  "openalex.org",
  "crossref.org",
  "semanticscholar.org",
  "biorxiv.org",
  "medrxiv.org",
  "dl.acm.org",
  "ieeexplore.ieee.org",
  "nature.com",
  "science.org",
  "springer.com",
  "sciencedirect.com",
  "openreview.net",
  "aclanthology.org",
  "doaj.org",
  "zenodo.org",
];

const FORUM_HOSTS = [
  "reddit.com",
  "news.ycombinator.com",
  "stackoverflow.com",
  "stackexchange.com",
  "zhihu.com",
  "v2ex.com",
  "linux.do",
  "quora.com",
  "medium.com",
  "dev.to",
  "x.com",
  "twitter.com",
  "bilibili.com",
  "youtube.com",
  "csdn.net",
];

const PRIMARY_HOST_RE = /(?:^|\.)(?:gov|edu|mil)(?:\.[a-z]{2})?$|^(?:docs?|developer|developers|api|spec|specs|rfc-editor|github|gitlab|sec)\./i;

export function normalizeUrl(raw) {
  const s = String(raw ?? "").trim().replace(/[),.;]+$/, "");
  if (!/^https?:\/\//i.test(s)) return "";
  try {
    const u = new URL(s);
    u.hash = "";
    for (const key of Array.from(u.searchParams.keys())) {
      if (/^(?:utm_|fbclid$|gclid$|spm$)/i.test(key)) u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return "";
  }
}

export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

export function classifySourceTier(url, declaredTier = "") {
  const d = String(declaredTier ?? "").trim().toLowerCase();
  if (SOURCE_TIERS.includes(d) && d !== "unknown") return d;
  const host = domainOf(url);
  if (!host) return "unknown";
  if (ACADEMIC_HOSTS.some((item) => host === item || host.endsWith(`.${item}`))) return "academic";
  if (PRIMARY_HOST_RE.test(host)) return "primary";
  if (FORUM_HOSTS.some((item) => host === item || host.endsWith(`.${item}`))) return "forum";
  return "secondary";
}

export function sha256Short(text) {
  return createHash("sha256").update(String(text ?? ""), "utf8").digest("hex").slice(0, 16);
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);
}

export function createRunStore(runDir) {
  const dir = path.resolve(String(runDir));
  const pagesDir = path.join(dir, "pages");
  const sectionsDir = path.join(dir, "sections");
  const evidencePath = path.join(dir, "evidence.jsonl");

  const entries = [];
  const byId = new Map();
  const byUrl = new Map(); // normalized url -> entry
  const contentHashes = new Set();
  const domainCounts = new Map(); // `${subQ}|${domain}` -> count
  let seq = 0;

  const ensureDirs = () => {
    fs.mkdirSync(dir, { recursive: true });
  };

  const track = (entry) => {
    entries.push(entry);
    byId.set(entry.id, entry);
    byUrl.set(entry.url, entry);
    if (entry.contentHash) contentHashes.add(entry.contentHash);
    const dk = `${entry.subQ || "*"}|${entry.domain || ""}`;
    domainCounts.set(dk, (domainCounts.get(dk) ?? 0) + 1);
  };

  // Load any pre-existing ledger (supports future resume runs).
  if (fs.existsSync(evidencePath)) {
    const raw = fs.readFileSync(evidencePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && parsed.id && parsed.url) {
          track(parsed);
          const n = Number(String(parsed.id).replace(/^E/i, ""));
          if (Number.isFinite(n) && n > seq) seq = n;
        }
      } catch {
        // Ignore a torn final line.
      }
    }
  }

  const writeJson = (name, data) => {
    ensureDirs();
    writeAtomic(path.join(dir, name), JSON.stringify(data, null, 2) + "\n");
  };

  const readJson = (name, fallback = null) => {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) return fallback;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return fallback;
    }
  };

  const savePageText = (url, text) => {
    const cleanText = String(text ?? "").trim();
    if (!cleanText) return "";
    const hash = sha256Short(cleanText);
    fs.mkdirSync(pagesDir, { recursive: true });
    const file = path.join(pagesDir, `${hash}.txt`);
    if (!fs.existsSync(file)) writeAtomic(file, cleanText);
    return hash;
  };

  const readPageText = (hash) => {
    if (!hash || !/^[a-f0-9]{16}$/.test(hash)) return "";
    const file = path.join(pagesDir, `${hash}.txt`);
    if (!fs.existsSync(file)) return "";
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return "";
    }
  };

  /**
   * Add one atomic evidence item. Deduplicates by normalized URL (merging
   * newly discovered claims/excerpts if richer) and caps per-domain hits per
   * sub-question to maintain source diversity.
   */
  const addEvidence = (raw, { maxPerDomainPerSubQ = 3, pageText = "" } = {}) => {
    const url = normalizeUrl(raw?.url);
    if (!url) return null;
    const subQ = String(raw?.subQ ?? "").trim();
    const domain = domainOf(url);
    const title = String(raw?.title ?? "").trim();
    const publishedAt = String(raw?.publishedAt ?? "").trim();
    const verbatimExcerpt = String(raw?.verbatimExcerpt ?? raw?.excerpt ?? "").trim();
    const claims = Array.isArray(raw?.claims)
      ? raw.claims.map((c) => String(c ?? "").trim()).filter(Boolean).slice(0, 12)
      : [];
    const fetchedOk = raw?.fetchedOk !== false;
    const fetchedVia = String(raw?.fetchedVia ?? "agent").trim();
    const sourceTier = classifySourceTier(url, raw?.sourceTier);
    const pageHash = pageText ? savePageText(url, pageText) : String(raw?.pageHash ?? "");
    const contentHash = pageHash || (verbatimExcerpt ? sha256Short(verbatimExcerpt) : "");

    const existing = byUrl.get(url);
    if (existing) {
      if (title && !existing.title) existing.title = title;
      if (publishedAt && !existing.publishedAt) existing.publishedAt = publishedAt;
      if (verbatimExcerpt.length > (existing.verbatimExcerpt?.length ?? 0)) {
        existing.verbatimExcerpt = verbatimExcerpt;
      }
      if (pageHash && !existing.pageHash) existing.pageHash = pageHash;
      if (fetchedOk) existing.fetchedOk = true;
      for (const claim of claims) {
        if (!existing.claims.includes(claim)) existing.claims.push(claim);
      }
      return existing;
    }

    const dk = `${subQ || "*"}|${domain}`;
    if (domain && maxPerDomainPerSubQ > 0 && (domainCounts.get(dk) ?? 0) >= maxPerDomainPerSubQ) {
      return null;
    }

    seq += 1;
    const entry = {
      id: `E${seq}`,
      subQ,
      url,
      domain,
      title,
      publishedAt,
      sourceTier,
      verbatimExcerpt,
      claims,
      fetchedOk,
      fetchedVia,
      pageHash,
      contentHash,
      addedAt: new Date().toISOString(),
    };
    ensureDirs();
    fs.appendFileSync(evidencePath, JSON.stringify(entry) + "\n", "utf8");
    track(entry);
    return entry;
  };

  /** Rewrite ledger cleanly after in-place merges so disk matches memory. */
  const flushEvidence = () => {
    ensureDirs();
    const body = entries.map((item) => JSON.stringify(item)).join("\n") + (entries.length > 0 ? "\n" : "");
    writeAtomic(evidencePath, body);
  };

  const saveSection = (id, markdown) => {
    const safeId = String(id ?? "section").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 64) || "section";
    fs.mkdirSync(sectionsDir, { recursive: true });
    writeAtomic(path.join(sectionsDir, `${safeId}.md`), String(markdown ?? "").trim() + "\n");
  };

  const stats = () => {
    const domains = new Set();
    const tiers = { primary: 0, academic: 0, secondary: 0, forum: 0, unknown: 0 };
    let fetchedOkCount = 0;
    for (const item of entries) {
      if (item.domain) domains.add(item.domain);
      tiers[item.sourceTier] = (tiers[item.sourceTier] ?? 0) + 1;
      if (item.fetchedOk) fetchedOkCount += 1;
    }
    const primaryLike = tiers.primary + tiers.academic;
    return {
      evidenceCount: entries.length,
      fetchedOkCount,
      uniqueDomains: domains.size,
      sourceTiers: tiers,
      primaryRatio: entries.length > 0 ? Number((primaryLike / entries.length).toFixed(3)) : 0,
    };
  };

  return {
    dir,
    pagesDir,
    sectionsDir,
    evidencePath,
    entries: () => entries.slice(),
    getById: (id) => byId.get(String(id ?? "").toUpperCase()) ?? null,
    getByUrl: (url) => byUrl.get(normalizeUrl(url)) ?? null,
    addEvidence,
    flushEvidence,
    savePageText,
    readPageText,
    saveSection,
    writePlan: (plan) => writeJson("plan.json", plan),
    readPlan: () => readJson("plan.json", null),
    writeGaps: (gaps) => writeJson("gaps.json", gaps),
    writeAudit: (audit) => writeJson("audit.json", audit),
    writeMetrics: (metrics) => writeJson("metrics.json", metrics),
    stats,
  };
}
