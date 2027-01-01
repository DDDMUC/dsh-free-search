// DSH 0.4.1-alpha.2 WebImageSearchRequest/WebImageSearchResult adapter.
// Pure mapping between the host's image-search contract and the existing
// image_search pipeline (runImageSearch). No network or DSH imports.
import { stripLoneSurrogates } from "./safe_text.js";

export const WEB_IMAGE_MAX_RESULTS = 50;
export const WEB_IMAGE_DEFAULT_MAX_RESULTS = 10;

const cleanText = (value) => {
  if (typeof value !== "string") return "";
  return stripLoneSurrogates(value).trim();
};

/**
 * Translate a DSH WebImageSearchRequest into runImageSearch options.
 * - `image.kind === "url"` stays a URL; `"bytes"` becomes standard base64.
 * - DSH `region` ({xMin,yMin,xMax,yMax}) becomes image_search's
 *   ({x_min,y_min,x_max,y_max}).
 * - `maxResults` becomes `count`, bounded to the image engines' 1..50 range.
 */
export function toImageSearchArgs(request = {}) {
  if (request === null || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("image search request must be an object");
  }
  const query = typeof request.query === "string" ? request.query.trim() : "";
  let image;
  if (request.image !== undefined && request.image !== null) {
    const spec = request.image;
    if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
      throw new TypeError("image must be an object with kind url or bytes");
    }
    if (spec.kind === "url") {
      const url = typeof spec.url === "string" ? spec.url.trim() : "";
      if (url === "") throw new Error("image.url is required");
      image = url;
    } else if (spec.kind === "bytes") {
      if (!(spec.data instanceof Uint8Array)) throw new TypeError("image.data must be a Uint8Array");
      if (spec.data.length === 0) throw new Error("image.data is empty");
      image = Buffer.from(spec.data).toString("base64");
    } else {
      throw new Error('image.kind must be "url" or "bytes"');
    }
  }
  if (image === undefined && query === "") {
    throw new Error("query or image is required");
  }

  let region;
  if (request.region !== undefined && request.region !== null) {
    const raw = request.region;
    if (typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("region must be an object");
    }
    const pick = (camel, snake) => (raw[camel] !== undefined ? raw[camel] : raw[snake]);
    const mapped = {
      x_min: pick("xMin", "x_min"),
      y_min: pick("yMin", "y_min"),
      x_max: pick("xMax", "x_max"),
      y_max: pick("yMax", "y_max"),
    };
    region = {};
    for (const [key, value] of Object.entries(mapped)) {
      if (value !== undefined) region[key] = value;
    }
  }

  const numeric = Number(request.maxResults);
  const count = Number.isFinite(numeric) && numeric > 0
    ? Math.min(WEB_IMAGE_MAX_RESULTS, Math.max(1, Math.trunc(numeric)))
    : WEB_IMAGE_DEFAULT_MAX_RESULTS;

  return {
    query,
    ...(image !== undefined ? { image } : {}),
    ...(region !== undefined ? { region } : {}),
    count,
  };
}

/**
 * Translate a runImageSearch result into DSH's WebImageSearchResult.
 * Every source keeps only the public page fields plus the required `image`
 * object; sources without any image address are dropped, and `sources` is
 * truncated to `maxResults` with `truncated` reflecting that cut.
 */
export function mapWebImageSearchResult(result, { maxResults } = {}) {
  const rawSources = Array.isArray(result?.sources) ? result.sources : [];
  const mapped = [];
  for (const source of rawSources) {
    if (source === null || typeof source !== "object") continue;
    const url = cleanText(source.url);
    if (url === "") continue;
    const imageUrl = cleanText(source.imageUrl) || cleanText(source.imageOriginUrl) || cleanText(source.thumbnailUrl);
    if (imageUrl === "") continue;
    const image = { url: imageUrl };
    const thumbnailUrl = cleanText(source.thumbnailUrl);
    if (thumbnailUrl !== "") image.thumbnailUrl = thumbnailUrl;
    const originUrl = cleanText(source.imageOriginUrl);
    if (originUrl !== "") image.originUrl = originUrl;
    const alt = cleanText(source.imageAlt);
    if (alt !== "") image.alt = alt;

    const out = { url };
    const title = cleanText(source.title);
    if (title !== "") out.title = title;
    const snippet = cleanText(source.snippet);
    if (snippet !== "") out.snippet = snippet;
    const publishedAt = cleanText(source.publishedAt);
    if (publishedAt !== "") out.publishedAt = publishedAt;
    out.image = image;
    mapped.push(out);
  }

  const numeric = Number(maxResults);
  const hasLimit = Number.isFinite(numeric) && numeric > 0;
  const sources = hasLimit ? mapped.slice(0, Math.trunc(numeric)) : mapped;
  return {
    sources,
    truncated: hasLimit && mapped.length > sources.length,
  };
}
