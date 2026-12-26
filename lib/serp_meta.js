// Pure SERP metadata shared by engine_meta and the browser bundle.
// Keep in sync with SERP_ENGINES in serp_engines.js (assert-serp-engines checks it).
export const SERP_ENGINE_IDS = [
  "baidu-html",
  "so360",
  "so360-baike",
  "so360-image",
  "so360-news",
  "sogou",
  "wechat",
  "toutiao",
];
export const SERP_TIME_ENGINES = ["so360", "sogou"];
export const SERP_FAMILY = new Set(SERP_ENGINE_IDS);
