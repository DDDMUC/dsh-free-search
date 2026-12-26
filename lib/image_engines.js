// 图片搜索的引擎目录（image_search 专用，不进 web_search 的文本引擎池）。
//
// - deepseek-image：DeepSeek Search API，支持以文搜图 / 以图搜图 / 局部框选 /
//   need_content，需要 DEEPSEEK_API_KEY 或 DEEPSEEK_TOOLS_API_KEY，按成功请求计费。
// - baidu-shitu：百度识图（免 key），只支持以图搜图；auto 在没有 DeepSeek key
//   （或 DeepSeek 返回鉴权/额度错误）时用它兜底。
// - tracemoe：trace.moe（免 key），只支持以图搜图，且只认动漫截图；显式专用
//   （explicitOnly）——auto 永远不会选它，必须显式点名 engine=tracemoe。

export const IMAGE_ENGINE_AUTO = "auto";

export const IMAGE_ENGINES = Object.freeze([
  Object.freeze({
    id: "deepseek-image",
    label: { zh: "DeepSeek 图片搜索", en: "DeepSeek Image Search" },
    keyless: false,
    explicitOnly: false,
    textToImage: true,
    imageToImage: true,
    region: true,
    content: true,
  }),
  Object.freeze({
    id: "baidu-shitu",
    label: { zh: "百度识图", en: "Baidu Shitu" },
    keyless: true,
    explicitOnly: false,
    textToImage: false,
    imageToImage: true,
    region: false,
    content: false,
  }),
  Object.freeze({
    id: "tracemoe",
    label: { zh: "trace.moe", en: "trace.moe" },
    keyless: true,
    explicitOnly: true,
    textToImage: false,
    imageToImage: true,
    region: false,
    content: false,
  }),
]);

export const IMAGE_ENGINE_IDS = Object.freeze(IMAGE_ENGINES.map((engine) => engine.id));

const ALIASES = Object.freeze({
  "deepseek-image": "deepseek-image",
  deepseek: "deepseek-image",
  "baidu-shitu": "baidu-shitu",
  baidu: "baidu-shitu",
  "baidu-image": "baidu-shitu",
  tracemoe: "tracemoe",
  "trace.moe": "tracemoe",
  "trace-moe": "tracemoe",
});

/** 查一个图片引擎的元数据；未知 id 返回 undefined。 */
export function imageEngineMeta(id) {
  return IMAGE_ENGINES.find((engine) => engine.id === id);
}

/** 归一 engine 参数：空 / auto → "auto"；支持常见别名；未知值抛错。 */
export function normalizeImageEngine(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "" || raw === IMAGE_ENGINE_AUTO) return IMAGE_ENGINE_AUTO;
  const id = ALIASES[raw];
  if (id === undefined) {
    throw new Error(`unknown image search engine "${value}" (use auto, ${IMAGE_ENGINE_IDS.join(", ")})`);
  }
  return id;
}
