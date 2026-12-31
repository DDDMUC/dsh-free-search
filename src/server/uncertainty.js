// Server module (uncertainty); edit here and run `npm run build`.
import { promptLanguageOf, toolLanguageOf, systemCopy, toolDescription, toolParam, localizedEffect, effectivePromptText, normalizePromptPages, PROMPT_SEGMENTS, PROMPT_BUILTIN_LANGS } from "../../lib/prompt_i18n.js";
import { DDG_HTML_URL, DDG_LITE_URL, BING_URL, TAVILY_URL, FIRECRAWL_URL, FIRECRAWL_KEYLESS_COOLDOWN_MS, firecrawlKeylessBlock, proxyFingerprint, PARALLEL_URL, PARALLEL_MCP_URL, PARALLEL_USER_AGENT, KEENABLE_URL, KEENABLE_MCP_URL, SERPBASE_URL, SERPLY_URL, YOUCOM_URL, YOUCOM_FREE_URL, YOUCOM_KEYS_LINK, DOUBAO_SEARCH_URL, ZHIHU_MCP_URL, USER_AGENT, ACCEPT_LANG, activeAcceptLanguage, LANG_PROFILES, MARKET_TO_LANG, TIME_RANGES, DAYS_BY_RANGE, KEENABLE_REL, SEARXNG_TIME, isoDaysAgo, parseTimeRange, approximateTimeRange, decodeEntities, SNIPPET_NOISE, cleanSnippet, SNIPPET_MAX_BY_ENGINE, snippetCap, stripTags, extractDdgUrl, uniqueSources, fetchHtml, fetchHtmlWithRetry, SEARXNG_INSTANCES, ANYSEARCH_URL, EXA_MCP_URL, activeOutputLanguage, isFirecrawlKeylessRefusal, isFirecrawlKeylessBlocked, splitApiKeys, markFirecrawlKeylessBlocked, acceptLanguageFor, setActiveAcceptLanguage, searchLanguage, configLanguage, outputLanguage, setActiveOutputLanguage, getActiveOutputLanguage, stripZhihuTracking } from "../../lib/engines/shared.js";

// 输出契约（小步版）：给 advanced_search / multi_search 增加 meta.uncertainty。
// 只做启发式提示，不改变结果本身；agent 可以据此决定是否二次核对。
const UNCERTAINTY_AGGREGATORS = /(^|\.)(zhihu|sohu|sina|163|qq|toutiao|baijiahao|csdn|jianshu|medium|substack|reddit|quora|stackexchange)\./i;

// 置信度说明的文案表：只有 zh / en 两套，其它语言回退 en（#92）。
const UNCERTAINTY_NOTES = {
  empty: { zh: "没有返回结果", en: "no results returned" },
  single: { zh: "只有 1 个来源", en: "only one source" },
  sameSite: { zh: "所有结果来自同一站点", en: "all results come from a single site" },
  two: { zh: "只有 2 个来源", en: "only two sources" },
  noDates: { zh: "带时间过滤但结果没有发布时间", en: "time filter applied but the results carry no publish dates" },
  partial: { zh: "部分引擎失败，结果可能不完整", en: "some engines failed; the result may be incomplete" },
  aggregator: { zh: "包含聚合站内容，建议二次核对", en: "includes aggregator content; worth a second look" },
};

function assessUncertainty({ sources = [], timeRange = false, note: rawNote = "", lang, promptLanguage, promptToolsLang } = {}) {
  // 运行时文案与工具说明同一套语言；显式传了 lang 且未传 promptToolsLang 时按 lang 回退（#92）。
  const resolvedToolLang = promptToolsLang ? toolLanguageOf({ promptLanguage, promptToolsLang }) : "";
  const noteLang = resolvedToolLang
    ? (resolvedToolLang === "zh" || resolvedToolLang === "zh-TW" ? "zh" : "en")
    : outputLanguage(lang);
  const note = (key) => UNCERTAINTY_NOTES[key][noteLang];
  const list = Array.isArray(sources) ? sources : [];
  const notes = [];
  const domains = new Set();
  for (const source of list) {
    try {
      domains.add(new URL(String(source.url ?? "")).hostname.replace(/^www\./i, "").toLowerCase());
    } catch {}
  }
  let level = "high";
  if (list.length === 0) {
    level = "low";
    notes.push(note("empty"));
  } else if (list.length === 1) {
    level = "low";
    notes.push(note("single"));
  } else if (domains.size === 1) {
    level = "medium";
    notes.push(note("sameSite"));
  } else if (list.length === 2) {
    level = "medium";
    notes.push(note("two"));
  }
  if (timeRange && list.every((source) => !source.publishedAt)) {
    if (level === "high") level = "medium";
    notes.push(note("noDates"));
  }
  if (rawNote && /fail|error|fallback|skipped|failed/i.test(rawNote)) {
    level = "low";
    notes.push(note("partial"));
  }
  if ([...domains].some((domain) => UNCERTAINTY_AGGREGATORS.test(domain))) {
    notes.push(note("aggregator"));
    if (level === "high") level = "medium";
  }
  return { level, notes };
}

// advanced_search / multi_search 的输出 schema 片段：只新增可选字段，不改既有结构。
const UNCERTAINTY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    uncertainty: {
      type: "object",
      additionalProperties: false,
      properties: {
        level: { type: "string" },
        notes: { type: "array", items: { type: "string" } },
      },
    },
    quality: {
      type: "object",
      additionalProperties: false,
      properties: {
        level: { type: "string" },
        reasons: { type: "array", items: { type: "string" } },
      },
    },
    engineUsed: { type: "string" },
    latencyMs: { type: "number" },
    degraded: { type: "boolean" },
    fallbackChain: { type: "array", items: { type: "string" } },
    failureReason: { type: "string" },
    resultCount: { type: "number" },
  },
};

// 空 provider 表示自动：按出口地区挑默认引擎。
// 中国大陆出口连不上 parallel.ai，给 bing；其它地区给 parallel。
// 三个公开的 IP 归属源依次尝试，全部失败则退回 bing（免代理可用）。
const GEO_SOURCES = [
  { url: "https://www.cloudflare.com/cdn-cgi/trace", pick: (text) => /(?:^|\n)loc=([A-Z]{2})/.exec(text)?.[1] },
  { url: "https://api.ip.sb/geoip", pick: (text) => JSON.parse(text).country_code },
  { url: "https://ipinfo.io/json", pick: (text) => JSON.parse(text).country },
];
let autoDefaultProvider = "bing";
let autoDefaultResolve = null;

/** 当前进程里已经选定的自动默认引擎。同步读取，供提示词与请求路径使用。 */
function currentAutoDefaultProvider() {
  return autoDefaultProvider;
}

/** 探测一次出口地区并设定自动默认。DSH_FREE_SEARCH_DEFAULT=bing|parallel 可直接覆盖。 */
async function resolveAutoDefaultProvider({ fetchImpl = fetch, force = false } = {}) {
  const override = String(process.env.DSH_FREE_SEARCH_DEFAULT ?? "").trim().toLowerCase();
  if (override === "bing" || override === "parallel") {
    autoDefaultProvider = override;
    return override;
  }
  if (autoDefaultResolve !== null && !force) return autoDefaultResolve;
  autoDefaultResolve = (async () => {
    for (const source of GEO_SOURCES) {
      try {
        const response = await fetchImpl(source.url, { signal: AbortSignal.timeout(1500), headers: { accept: "application/json, text/plain, */*" } });
        if (!response.ok) continue;
        const text = await response.text();
        let country = null;
        try {
          country = source.pick(text);
        } catch {
          country = null;
        }
        if (typeof country !== "string" || country.length === 0) continue;
        autoDefaultProvider = country.trim().toUpperCase() === "CN" ? "bing" : "parallel";
        return autoDefaultProvider;
      } catch {
        // 换下一个来源
      }
    }
    // 全部失败：保持 bing，它不依赖代理，任何网络都能用。
    autoDefaultProvider = "bing";
    return autoDefaultProvider;
  })();
  return autoDefaultResolve;
}





//#region paid engines (exa / tavily / perplexity / serpbase / deepseek-official)

export { UNCERTAINTY_AGGREGATORS, UNCERTAINTY_NOTES, assessUncertainty, UNCERTAINTY_SCHEMA, GEO_SOURCES, autoDefaultProvider, currentAutoDefaultProvider, resolveAutoDefaultProvider };
