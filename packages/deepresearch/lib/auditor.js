// Deterministic Citation & Grounding Auditor (Phase 1, zero LLM calls).
//
// Checks every cited URL, [E#] reference, quoted phrase, and key numeric token
// against the persisted evidence ledger and cached raw page texts.
import { normalizeUrl } from "./store.js";

function normText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/,/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Extract inline Markdown citations, [E#] ids, and bare URLs. */
export function extractCitations(markdown) {
  const text = String(markdown ?? "");
  const urls = [];
  const evidenceIds = [];
  const seenUrls = new Set();
  const seenIds = new Set();

  for (const m of text.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const clean = normalizeUrl(m[2]);
    if (clean && !seenUrls.has(clean)) {
      seenUrls.add(clean);
      urls.push({ url: clean, label: m[1].trim() });
    }
  }
  for (const m of text.matchAll(/(?<![(<\[])(https?:\/\/[^\s<>)"'\]]+)/g)) {
    const clean = normalizeUrl(m[1]);
    if (clean && !seenUrls.has(clean)) {
      seenUrls.add(clean);
      urls.push({ url: clean, label: "" });
    }
  }
  for (const m of text.matchAll(/\[(E\d+)\]/gi)) {
    const id = m[1].toUpperCase();
    if (!seenIds.has(id)) {
      seenIds.add(id);
      evidenceIds.push(id);
    }
  }
  return { urls, evidenceIds };
}

/** Extract quoted phrases worth checking verbatim (>= 10 chars). */
function extractQuotes(line) {
  const quotes = [];
  for (const m of line.matchAll(/"([^"\n]{10,180})"|\u201c([^\u201d\n]{10,180})\u201d|\u300c([^\u300d\n]{8,180})\u300d/g)) {
    const q = (m[1] || m[2] || m[3] || "").trim();
    if (q) quotes.push(q);
  }
  return quotes;
}

/** Extract quantitative tokens (percentages, currency, multipliers, years/big ints). */
function extractNumbers(line) {
  const cleaned = line
    .replace(/\[[^\]]*\]\(https?:\/\/[^)\s]+\)/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[E\d+\]/gi, " ")
    .replace(/^\s*#+\s*\d+[\.\)]\s*/, " ")
    .replace(/^\s*\d+[\.\)]\s+/, " ");
  const out = [];
  const seen = new Set();
  for (const m of cleaned.matchAll(/(?:[$€£¥]\s?\d+(?:[.,]\d+)?(?:\s?(?:k|m|b|t|million|billion|trillion|万|亿))?|\d+(?:[.,]\d+)?\s?%|\d+(?:\.\d+)?x\b|\b\d{1,3}(?:,\d{3})+\b|\b(?:19|20)\d{2}\b|\b\d+\.\d+\b)/gi)) {
    const tok = m[0].trim();
    const core = tok.replace(/[,\s]/g, "").toLowerCase();
    if (!seen.has(core)) {
      seen.add(core);
      out.push({ raw: tok, core });
    }
  }
  return out;
}

function sourceCorpusFor(entry, store) {
  if (!entry) return "";
  const pageText = entry.pageHash ? store.readPageText(entry.pageHash) : "";
  const parts = [pageText, entry.verbatimExcerpt, ...(entry.claims ?? []), entry.title];
  return normText(parts.filter(Boolean).join("\n"));
}

function numberPresentInCorpus(numObj, corpus) {
  if (!corpus) return false;
  if (corpus.includes(numObj.core)) return true;
  // Also allow bare digit sequence (e.g. "$45 million" matching "45" near text).
  const digits = numObj.core.replace(/[^0-9.]/g, "");
  if (digits.length >= 2 && corpus.includes(digits)) return true;
  return false;
}

/**
 * Audit a drafted Markdown report against the RunStore.
 * Returns structured `audit.json` payload.
 */
export function auditReport(markdown, store) {
  const text = String(markdown ?? "");
  const citations = extractCitations(text);
  const unknownUrls = [];
  const unfetchedUrls = [];
  const unknownEvidenceIds = [];

  for (const item of citations.urls) {
    const entry = store.getByUrl(item.url);
    if (!entry) unknownUrls.push(item.url);
    else if (!entry.fetchedOk) unfetchedUrls.push(item.url);
  }
  for (const id of citations.evidenceIds) {
    const entry = store.getById(id);
    if (!entry) unknownEvidenceIds.push(id);
  }

  // Build corpus cache per evidence entry.
  const corpusCache = new Map();
  const getCorpus = (entry) => {
    if (!corpusCache.has(entry.id)) corpusCache.set(entry.id, sourceCorpusFor(entry, store));
    return corpusCache.get(entry.id);
  };

  let totalClaims = 0;
  let verifiedClaims = 0;
  const flaggedClaims = [];

  const lines = text.split(/\r?\n/);
  let inSourcesSection = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (/^##\s+(?:sources|references|参考资料|来源|verification summary|核验摘要)\b/i.test(line)) {
      inSourcesSection = true;
      continue;
    }
    if (/^##\s+/.test(line) && inSourcesSection) {
      inSourcesSection = false;
    }
    if (inSourcesSection || !line || line.startsWith("#") || line.startsWith("```") || line.startsWith("|---")) {
      continue;
    }

    const lineUrls = [...line.matchAll(/\(?(https?:\/\/[^)\s]+)\)?/g)]
      .map((m) => normalizeUrl(m[1]))
      .filter(Boolean);
    const lineIds = [...line.matchAll(/\[(E\d+)\]/gi)].map((m) => m[1].toUpperCase());

    const citedEntries = [];
    for (const u of lineUrls) {
      const e = store.getByUrl(u);
      if (e) citedEntries.push(e);
    }
    for (const id of lineIds) {
      const e = store.getById(id);
      if (e && !citedEntries.includes(e)) citedEntries.push(e);
    }
    if (citedEntries.length === 0) continue;

    const quotes = extractQuotes(line);
    const numbers = extractNumbers(line);
    if (quotes.length === 0 && numbers.length === 0) continue;

    const combinedCorpus = citedEntries.map(getCorpus).join("\n");
    for (const q of quotes) {
      totalClaims += 1;
      const nq = normText(q);
      if (nq && combinedCorpus.includes(nq)) {
        verifiedClaims += 1;
      } else {
        flaggedClaims.push({
          line: i + 1,
          kind: "quote-not-found",
          value: q.slice(0, 120),
          evidenceIds: citedEntries.map((e) => e.id),
        });
      }
    }
    for (const num of numbers) {
      totalClaims += 1;
      if (numberPresentInCorpus(num, combinedCorpus)) {
        verifiedClaims += 1;
      } else {
        flaggedClaims.push({
          line: i + 1,
          kind: "number-not-found",
          value: num.raw,
          evidenceIds: citedEntries.map((e) => e.id),
        });
      }
    }
  }

  const hasLedger = store.entries().length > 0;
  const passRate = totalClaims > 0 ? Number((verifiedClaims / totalClaims).toFixed(3)) : hasLedger && unknownUrls.length === 0 ? 1 : null;

  return {
    checkedAt: new Date().toISOString(),
    ledgerSize: store.entries().length,
    citedUrlCount: citations.urls.length,
    citedEvidenceIdCount: citations.evidenceIds.length,
    unknownUrls,
    unfetchedUrls,
    unknownEvidenceIds,
    totalClaims,
    verifiedClaims,
    flaggedClaims: flaggedClaims.slice(0, 40),
    passRate,
  };
}

export function formatAuditSummary(audit, lang = "en") {
  const isZh = String(lang).toLowerCase().startsWith("zh");
  const lines = [];
  lines.push(isZh ? "## 引用核验摘要" : "## Verification Summary");
  const pct = audit.passRate === null ? (isZh ? "N/A（无证据账本）" : "N/A (no evidence ledger)") : `${Math.round(audit.passRate * 100)}%`;
  if (isZh) {
    lines.push(`- 证据账本条目：${audit.ledgerSize}，文内引用 URL：${audit.citedUrlCount}`);
    lines.push(`- 断言/数字核验：${audit.verifiedClaims} / ${audit.totalClaims}（通过率 ${pct}）`);
    if (audit.unknownUrls.length > 0) lines.push(`- 未在账本中出现的链接（${audit.unknownUrls.length}）：${audit.unknownUrls.slice(0, 5).join(", ")}`);
    if (audit.unfetchedUrls.length > 0) lines.push(`- 未成功抓取全文的链接（${audit.unfetchedUrls.length}）：${audit.unfetchedUrls.slice(0, 5).join(", ")}`);
    if (audit.unknownEvidenceIds.length > 0) lines.push(`- 无效证据 ID：${audit.unknownEvidenceIds.join(", ")}`);
    if (audit.flaggedClaims.length > 0) {
      lines.push(`- 需人工复核项（前 ${Math.min(5, audit.flaggedClaims.length)} / ${audit.flaggedClaims.length} 条）：`);
      for (const f of audit.flaggedClaims.slice(0, 5)) {
        lines.push(`  - L${f.line} [${f.kind}] \`${f.value}\` (${f.evidenceIds.join(", ")})`);
      }
    }
  } else {
    lines.push(`- Evidence ledger entries: ${audit.ledgerSize}; cited URLs: ${audit.citedUrlCount}`);
    lines.push(`- Claim/number verification: ${audit.verifiedClaims} / ${audit.totalClaims} (${pct})`);
    if (audit.unknownUrls.length > 0) lines.push(`- Unrecorded URLs (${audit.unknownUrls.length}): ${audit.unknownUrls.slice(0, 5).join(", ")}`);
    if (audit.unfetchedUrls.length > 0) lines.push(`- Unfetched URLs (${audit.unfetchedUrls.length}): ${audit.unfetchedUrls.slice(0, 5).join(", ")}`);
    if (audit.unknownEvidenceIds.length > 0) lines.push(`- Unknown evidence IDs: ${audit.unknownEvidenceIds.join(", ")}`);
    if (audit.flaggedClaims.length > 0) {
      lines.push(`- Flagged for manual review (top ${Math.min(5, audit.flaggedClaims.length)} / ${audit.flaggedClaims.length}):`);
      for (const f of audit.flaggedClaims.slice(0, 5)) {
        lines.push(`  - L${f.line} [${f.kind}] \`${f.value}\` (${f.evidenceIds.join(", ")})`);
      }
    }
  }
  return lines.join("\n");
}
