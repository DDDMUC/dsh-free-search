// Stable short citation handle for fetched pages. Pure JS, deterministic
// across runs/hosts so a cached page can be referenced as [Rxxxxxxxx].
export function citationRef(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `R${hash.toString(36).toUpperCase().padStart(7, "0")}`;
}

export function formatCitationHeader(url, extra = {}) {
  const ref = citationRef(url);
  if (!ref) return "";
  const cached = extra.cached === true ? " (cached)" : "";
  return `Ref: [${ref}]${cached}`;
}
