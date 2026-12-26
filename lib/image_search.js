// DeepSeek Search API 图片搜索：以文搜图 / 以图搜图 / 局部框选。
//
// 文档：https://api-docs.deepseek.com/zh-cn/guides/search/#image-search
// 端点与文本搜索同一个（POST /v1/tools/search），Bearer 鉴权，靠请求体的
// `type` 区分：`text_to_image`（只要 query）、`image_to_image`（image 必填，
// query 可选，可用 image.region 只搜图片中的一块区域）。
//
// 与文本搜索的差别都在返回上：每条结果带 `image`（原图/临时链接/缩略图/alt），
// `content` 是图文混排的数组而不是字符串；`need_content` 默认 false 时是空数组。
// 计费按成功请求次数（5 元 / 1000 次，文本图片同价），与 count 无关。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proxyFetch } from "./proxy_fetch.js";
import { deepseekToolsEndpoint } from "./engines/deepseek-tools.js";

export const IMAGE_SEARCH_DEFAULT_COUNT = 10;
export const IMAGE_SEARCH_MAX_COUNT = 50;
export const IMAGE_SEARCH_MAX_BYTES = 32 * 1024 * 1024;
export const IMAGE_SEARCH_URL_MAX_CHARS = 8192;
export const IMAGE_SEARCH_MIN_SIDE = 10;
export const IMAGE_SEARCH_MAX_SIDE = 8192;
export const IMAGE_SEARCH_QUERY_MAX_CHARS = 10000;
export const IMAGE_SEARCH_TYPES = ["text_to_image", "image_to_image"];
export const IMAGE_SEARCH_PROVIDER = "deepseek-image";

const MIB = 1024 * 1024;

function tagged(message, cls) {
  const error = new Error(message);
  error.class = cls;
  return error;
}

// ---------------------------------------------------------------------------
// 图片输入：URL / 本地文件 / base64
// ---------------------------------------------------------------------------

/** 按文件头识别格式与尺寸（JPEG / PNG / GIF / WebP）。不认识的格式返回 null。 */
export function sniffImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // PNG：8 字节签名 + IHDR（宽高在 16/20 的大端 uint32）
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return { mime: "image/png", width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  // GIF：GIF87a / GIF89a，宽高在 6/8 的小端 uint16
  const gifHead = buffer.toString("ascii", 0, 6);
  if (gifHead === "GIF87a" || gifHead === "GIF89a") {
    return { mime: "image/gif", width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  // JPEG：扫描段直到 SOF（C0–CF，去掉 C4/C8/CC），宽高在 SOF 段里
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let i = 2;
    while (i + 3 < buffer.length) {
      if (buffer[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buffer[i + 1];
      if (marker === 0xff) {
        i += 1;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      if (i + 4 > buffer.length) break;
      const length = buffer.readUInt16BE(i + 2);
      if (length < 2) break;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (i + 9 > buffer.length) break;
        return { mime: "image/jpeg", height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
      }
      i += 2 + length;
    }
    return { mime: "image/jpeg", width: 0, height: 0 };
  }
  // WebP：RIFF....WEBP，三种块各自编码宽高
  if (buffer.length >= 16 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buffer.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buffer.length >= 30) {
      const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      return { mime: "image/webp", width, height };
    }
    if (chunk === "VP8 " && buffer.length >= 30) {
      const width = buffer.readUInt16LE(26) & 0x3fff;
      const height = buffer.readUInt16LE(28) & 0x3fff;
      return { mime: "image/webp", width, height };
    }
    if (chunk === "VP8L" && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      const width = 1 + (bits & 0x3fff);
      const height = 1 + ((bits >> 14) & 0x3fff);
      return { mime: "image/webp", width, height };
    }
    return { mime: "image/webp", width: 0, height: 0 };
  }
  return null;
}

/** 尺寸必须在 API 支持的单边 10–8192 像素内；读不出尺寸（0）时交给 API 判定。 */
export function assertImageSides(info, label = "image") {
  const { width, height } = info ?? {};
  if (!width || !height) return;
  if (
    width < IMAGE_SEARCH_MIN_SIDE || height < IMAGE_SEARCH_MIN_SIDE ||
    width > IMAGE_SEARCH_MAX_SIDE || height > IMAGE_SEARCH_MAX_SIDE
  ) {
    throw new Error(
      `${label} is ${width}x${height}; each side must be between ${IMAGE_SEARCH_MIN_SIDE} and ${IMAGE_SEARCH_MAX_SIDE} pixels`,
    );
  }
}

/** 图片地址：http/https、带 host、不带账号密码、不超过 8192 字符。 */
export function resolveImageUrl(value) {
  const raw = String(value ?? "").trim();
  if (raw === "") throw new Error("image URL is empty");
  if (raw.length > IMAGE_SEARCH_URL_MAX_CHARS) {
    throw new Error(`image URL is too long (${raw.length} chars, max ${IMAGE_SEARCH_URL_MAX_CHARS})`);
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("image must be an http(s) URL, an existing local image file, or base64 data");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("image URL must be http(s)");
  }
  if (!url.hostname) throw new Error("image URL must include a host");
  if (url.username !== "" || url.password !== "") {
    throw new Error("image URL must not carry a username or password");
  }
  return { url: url.toString() };
}

/** 纯 Base64（不接受 data: 前缀；这里顺手剥掉，方便调用方直接传 data URL）。 */
export function resolveImageBase64(value) {
  const clean = String(value ?? "").replace(/\s+/g, "");
  if (clean === "" || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
    throw new Error("image base64 is not valid standard base64");
  }
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const bytes = Math.floor((clean.length * 3) / 4) - padding;
  if (bytes > IMAGE_SEARCH_MAX_BYTES) {
    throw new Error(`image is too large (${(bytes / MIB).toFixed(1)} MiB, max 32 MiB)`);
  }
  const buffer = Buffer.from(clean, "base64");
  const info = sniffImage(buffer);
  if (!info) throw new Error("unsupported image format (use JPEG, PNG, GIF or WebP)");
  assertImageSides(info);
  return { base64: clean, meta: { ...info, bytes } };
}

/** 本地文件：先 stat 再读，限制 32 MiB，按文件头校验格式与尺寸。 */
export function resolveImageFile(filePath, stat) {
  const info = stat ?? fs.statSync(filePath);
  if (info.size > IMAGE_SEARCH_MAX_BYTES) {
    throw new Error(`image file is too large (${(info.size / MIB).toFixed(1)} MiB, max 32 MiB)`);
  }
  const buffer = fs.readFileSync(filePath);
  const sniffed = sniffImage(buffer);
  if (!sniffed) throw new Error("unsupported image format (use JPEG, PNG, GIF or WebP)");
  assertImageSides(sniffed);
  return { base64: buffer.toString("base64"), meta: { ...sniffed, bytes: buffer.length, file: filePath } };
}

/**
 * 把工具参数里的 `image` 归一成 API 的 `image` 字段。
 * 接受：http(s) URL、本地图片路径（支持 ~）、data:image/...;base64 或纯 base64。
 */
export function resolveImageInput(image) {
  const raw = typeof image === "string" ? image.trim() : "";
  if (raw === "") throw new Error("image is required: pass an http(s) image URL, a local image file path, or base64");
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) {
    return resolveImageBase64(raw.slice(raw.indexOf(",") + 1));
  }
  if (/^https?:\/\//i.test(raw)) return resolveImageUrl(raw);
  const filePath = raw.startsWith("~") ? path.join(os.homedir(), raw.slice(1)) : raw;
  let stat = null;
  try {
    stat = fs.statSync(filePath);
  } catch {
    stat = null;
  }
  if (stat !== null && stat.isFile()) return resolveImageFile(filePath, stat);
  const compact = raw.replace(/\s+/g, "");
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(compact) && compact.length >= 16) {
    try {
      return resolveImageBase64(compact);
    } catch (error) {
      // 解码出来不是图片：按「既不是 URL 也不是文件」处理，别把普通单词报成图片格式错误。
      if (!/unsupported image format/.test(String(error?.message ?? ""))) throw error;
    }
  }
  throw new Error("image must be an http(s) URL, an existing local image file, or base64 data");
}

/** 局部搜索区域：相对坐标 [0,1]，缺省 0/0/1/1，要求 x_max > x_min、y_max > y_min。 */
export function normalizeImageRegion(region) {
  if (region === undefined || region === null) return undefined;
  if (typeof region !== "object" || Array.isArray(region)) {
    throw new Error("region must be an object like {x_min, y_min, x_max, y_max}");
  }
  const allowed = new Set(["x_min", "y_min", "x_max", "y_max"]);
  for (const key of Object.keys(region)) {
    if (!allowed.has(key)) throw new Error(`region has unknown field "${key}"`);
  }
  const read = (key, fallback) => {
    const value = region[key];
    if (value === undefined || value === null) return fallback;
    const num = Number(value);
    if (!Number.isFinite(num)) throw new Error(`region.${key} must be a number between 0 and 1`);
    if (num < 0 || num > 1) throw new Error(`region.${key} must be between 0 and 1 (got ${num})`);
    return num;
  };
  const x_min = read("x_min", 0);
  const y_min = read("y_min", 0);
  const x_max = read("x_max", 1);
  const y_max = read("y_max", 1);
  if (!(x_max > x_min)) throw new Error("region requires x_max > x_min");
  if (!(y_max > y_min)) throw new Error("region requires y_max > y_min");
  return { x_min, y_min, x_max, y_max };
}

/**
 * 组装请求体。
 *
 * 有 image → image_to_image（query 可选、region 可选）；没有 image → text_to_image
 * （query 必填，传 image 会 400）。type 可由调用方显式指定，默认按这个规则推断。
 */
export function buildImageSearchBody(options = {}) {
  const { image, query, region, count, needContent, oriQuestion, localization, type } = options;
  const text = typeof query === "string" ? query.trim() : "";
  const hasImage = image !== undefined && image !== null && String(image).trim() !== "";
  const resolved = hasImage ? resolveImageInput(image) : null;
  const searchType = type ?? (resolved ? "image_to_image" : "text_to_image");
  if (!IMAGE_SEARCH_TYPES.includes(searchType)) {
    throw new Error(`unsupported image search type "${searchType}" (use text_to_image or image_to_image)`);
  }
  if (searchType === "text_to_image") {
    if (resolved) throw new Error("text_to_image does not accept image; omit image or use image_to_image");
    if (text === "") throw new Error("query is required when image is omitted (text_to_image)");
  } else if (!resolved) {
    throw new Error("image is required for image_to_image");
  }
  if (text.length > IMAGE_SEARCH_QUERY_MAX_CHARS) {
    throw new Error(`query is too long (${text.length} chars, max ${IMAGE_SEARCH_QUERY_MAX_CHARS})`);
  }
  const body = { type: searchType, need_content: needContent === true };
  if (text !== "") body.query = text;
  if (resolved) {
    body.image = resolved.url ? { url: resolved.url } : { base64: resolved.base64 };
    const normalized = normalizeImageRegion(region);
    if (normalized) body.image.region = normalized;
  } else if (region !== undefined && region !== null) {
    throw new Error("region requires an image (it selects an area of the query image)");
  }
  const numeric = Number(count);
  body.count = Number.isFinite(numeric)
    ? Math.min(IMAGE_SEARCH_MAX_COUNT, Math.max(1, Math.trunc(numeric)))
    : IMAGE_SEARCH_DEFAULT_COUNT;
  const question = typeof oriQuestion === "string" ? oriQuestion.trim() : "";
  if (question !== "") body.ori_question = question.slice(0, IMAGE_SEARCH_QUERY_MAX_CHARS);
  const loc = typeof localization === "string" ? localization.trim() : "";
  if (loc !== "") body.localization = loc;
  return { body, resolved };
}

// ---------------------------------------------------------------------------
// 响应 → 来源
// ---------------------------------------------------------------------------

/** 把 `content` 图文分段归一成 {type, text?, imageUrl?, imageAlt?}。 */
function mapContentBlocks(content) {
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string" && block.text !== "") {
      out.push({ type: "text", text: block.text });
    } else if (block.type === "image") {
      const imgUrl = typeof block.img_url === "string" ? block.img_url : "";
      const imgAlt = typeof block.img_alt === "string" ? block.img_alt : "";
      if (imgUrl === "" && imgAlt === "") continue;
      out.push({ type: "image", ...(imgUrl ? { imageUrl: imgUrl } : {}), ...(imgAlt ? { imageAlt: imgAlt } : {}) });
    }
  }
  return out;
}

/** 图片搜索响应 → 统一的 sources（保留图片字段与质量信号）。 */
export function mapImageSearchResults(data) {
  const rows = Array.isArray(data?.results) ? data.results : [];
  const sources = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const url = typeof row.url === "string" ? row.url.trim() : "";
    if (url === "") continue;
    const image = row.image && typeof row.image === "object" ? row.image : {};
    const summary = typeof row.summary === "string" ? row.summary.trim() : "";
    const snippet = typeof row.snippet === "string" ? row.snippet.trim() : "";
    const text = summary && snippet && summary !== snippet ? `${summary}\n${snippet}` : summary || snippet;
    const site = typeof row.site_name === "string" ? row.site_name.trim() : "";
    const date = typeof row.date === "string" ? row.date.trim() : "";
    const imageUrl = typeof image.url === "string" ? image.url.trim() : "";
    const thumbnailUrl = typeof image.thumbnail_url === "string" ? image.thumbnail_url.trim() : "";
    const imageOriginUrl = typeof image.originurl === "string" ? image.originurl.trim() : "";
    const imageAlt = typeof image.image_alt === "string" ? image.image_alt.trim() : "";
    const content = mapContentBlocks(row.content);
    const title = typeof row.title === "string" ? row.title.trim() : "";
    sources.push({
      url,
      ...(title !== "" ? { title } : {}),
      ...(text !== "" ? { snippet: text } : {}),
      ...(site !== "" ? { site } : {}),
      ...(date !== "" ? { publishedAt: date } : {}),
      ...(typeof row.rerank_score === "number" && Number.isFinite(row.rerank_score) ? { score: row.rerank_score } : {}),
      ...(typeof row.authority === "number" && Number.isFinite(row.authority) ? { authority: row.authority } : {}),
      ...(imageUrl !== "" ? { imageUrl } : {}),
      ...(thumbnailUrl !== "" ? { thumbnailUrl } : {}),
      ...(imageOriginUrl !== "" ? { imageOriginUrl } : {}),
      ...(imageAlt !== "" ? { imageAlt } : {}),
      ...(content.length > 0 ? { content } : {}),
    });
  }
  return sources;
}

/** 结果 → 模型可读的文本行（不含外壳首行）。 */
export function formatImageSearchBody(result) {
  const sources = Array.isArray(result?.sources) ? result.sources : [];
  const lines = [];
  for (const source of sources) {
    const meta = [];
    if (source.site) meta.push(source.site);
    if (source.publishedAt) meta.push(String(source.publishedAt).slice(0, 10));
    if (typeof source.score === "number") meta.push(`score ${Number(source.score).toFixed(2)}`);
    if (typeof source.authority === "number" && source.authority >= 0) meta.push(`authority ${source.authority}`);
    const suffix = meta.length > 0 ? ` (${meta.join(" · ")})` : "";
    lines.push(`- [${source.title || source.url}](${source.url})${suffix}${source.snippet ? ` — ${source.snippet}` : ""}`);
    const picture = source.imageUrl || source.imageOriginUrl;
    if (picture) lines.push(`  image: ${picture}${source.imageAlt ? ` (${source.imageAlt})` : ""}`);
    if (source.thumbnailUrl) lines.push(`  thumbnail: ${source.thumbnailUrl}`);
    if (Array.isArray(source.content) && source.content.length > 0) {
      const parts = source.content
        .map((block) => {
          if (block.type === "image") {
            const url = block.imageUrl ?? "";
            const alt = block.imageAlt ? ` (${block.imageAlt})` : "";
            return url || alt ? `[image: ${url}${alt}]` : "";
          }
          return String(block.text ?? "");
        })
        .filter((part) => part !== "");
      if (parts.length > 0) lines.push(`  content: ${parts.join(" ")}`);
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 请求
// ---------------------------------------------------------------------------

/**
 * 调 DeepSeek Search API 的图片搜索。
 * @param requestBody - buildImageSearchBody 的 `body`
 * @returns { provider, type, content, sources }
 */
export async function searchDeepSeekImage(requestBody, { apiKey, baseUrl = "", signal } = {}) {
  if (!apiKey) throw new Error("DeepSeek image search requires DEEPSEEK_API_KEY (or DEEPSEEK_TOOLS_API_KEY)");
  const response = await proxyFetch(deepseekToolsEndpoint(baseUrl), {
    method: "POST",
    redirect: "error",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "deepseek-harness/free-search",
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.any([...(signal !== undefined ? [signal] : []), AbortSignal.timeout(30000)]),
  });
  if (!response.ok) {
    const raw = await response.text().catch(() => "");
    let detail = raw.slice(0, 200);
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.error?.message === "string") detail = parsed.error.message.slice(0, 200);
      else if (typeof parsed?.error === "string") detail = parsed.error.slice(0, 200);
    } catch {
      // 非 JSON 错误体：保留截断后的原文
    }
    const tail = detail ? `: ${detail}` : "";
    if (response.status === 401) {
      throw tagged("DeepSeek API key is invalid (HTTP 401) - update it in Settings > Plugins > Free Search", "auth");
    }
    if (response.status === 402) {
      throw tagged("DeepSeek account balance is insufficient (HTTP 402) - top up at https://platform.deepseek.com", "quota");
    }
    if (response.status === 429) {
      throw tagged("DeepSeek Search rate limit exceeded (HTTP 429) - retry later", "quota");
    }
    if (response.status === 503) {
      throw tagged(`DeepSeek image preprocessing is busy (HTTP 503) - retry later${tail}`, "transient");
    }
    if (response.status === 408 || response.status === 504) {
      throw tagged(`DeepSeek image search timed out (HTTP ${response.status})${tail}`, "transient");
    }
    if (response.status >= 500) {
      throw tagged(`DeepSeek image search failed (HTTP ${response.status})${tail}`, "transient");
    }
    if (response.status === 400 && /content exists risk/i.test(detail)) {
      throw tagged("DeepSeek image search rejected the query image: content moderation (Content Exists Risk)", "invalid-response");
    }
    throw tagged(`DeepSeek image search rejected the request (HTTP ${response.status})${tail}`, "invalid-response");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw tagged("DeepSeek image search returned invalid JSON", "invalid-response");
  }
  const type = typeof data?.type === "string" && data.type !== "" ? data.type : requestBody.type;
  return { provider: IMAGE_SEARCH_PROVIDER, type, content: "", sources: mapImageSearchResults(data) };
}
