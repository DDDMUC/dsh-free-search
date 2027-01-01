// Host-agnostic source authority classification shared by search results,
// deep research ledgers and both host adapters. Pure JS (no Node imports).

export const SOURCE_TIERS = Object.freeze(["primary", "academic", "secondary", "forum", "unknown"]);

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

export function domainOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

export function classifySourceTier(url, declaredTier = "") {
  const declared = String(declaredTier ?? "").trim().toLowerCase();
  if (SOURCE_TIERS.includes(declared) && declared !== "unknown") return declared;
  const host = domainOf(url);
  if (!host) return "unknown";
  if (ACADEMIC_HOSTS.some((item) => host === item || host.endsWith(`.${item}`))) return "academic";
  if (PRIMARY_HOST_RE.test(host)) return "primary";
  if (FORUM_HOSTS.some((item) => host === item || host.endsWith(`.${item}`))) return "forum";
  return "secondary";
}

/** Small deterministic ranking bonus; lower order values sort first. */
export const SOURCE_TIER_BONUS = Object.freeze({
  primary: 0.6,
  academic: 0.5,
  secondary: 0,
  unknown: 0,
  forum: -0.25,
});

export function sourceTierBonus(tier) {
  return SOURCE_TIER_BONUS[tier] ?? 0;
}

export function annotateSourceTier(source) {
  if (source === null || typeof source !== "object") return source;
  return {
    ...source,
    source_tier: classifySourceTier(source.url, source.source_tier),
  };
}

export function annotateSourceTiers(sources) {
  return Array.isArray(sources) ? sources.map(annotateSourceTier) : sources;
}
