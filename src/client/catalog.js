// Client module (catalog); edit here and run `npm run build`.
import {
  ENGINE_REGISTRY,
  EXPLICIT_ONLY_ENGINES,
  DEFAULT_FALLBACK_ORDER,
  DEFAULT_ALLOWED_ENGINES,
  DEFAULT_CHAIN_ENABLED,
  DEFAULT_ZH_POOL,
  DEFAULT_EN_POOL,
} from "../../lib/engine_meta.js";
import { SERP_ENGINE_IDS } from "../../lib/serp_meta.js";


const recentPositionEdits = new Set();



// Derived directly from lib/engine_meta.js (ENGINE_REGISTRY) so client and server cannot drift.
const ENGINES = [
  { id: "auto", label: "Auto · 智能路由", labelEn: "Auto · Smart routing", badge: "AUTO", link: null },
  { id: "multi", label: "Multi Search · 多引擎", labelEn: "Multi Search · Multiple engines", badge: "MULTI", link: null },
  ...ENGINE_REGISTRY.map(({ id, label, labelEn, badge, link }) =>
    labelEn ? { id, label, labelEn, badge, link } : { id, label, badge, link },
  ),
];
const engineLabel = (engine, active) => active === "zh" ? engine.label : engine.labelEn ?? engine.label;
// 角标里的「免凭据 / 需要凭据」不再手写。服务端 engine_meta.js 是唯一出处，
// 客户端只按它派生：keyless → FREE，其余 → API KEY。
// AUTO / MULTI / EXT / HTML / CLI 是结构性角标，与凭据无关，保持原样。
// 服务端没下发清单时（旧版本）退回静态角标，不会把「需要 key」误显示成 FREE。
const STRUCTURAL_BADGES = ["AUTO", "MULTI", "EXT", "HTML", "CLI"];
// describe 回来后由卡片填这里（卡片每次挂载都会读一次），渲染函数在工厂作用域，
// 所以能力表放在作用域上，React state 只负责触发重渲染。
let serverEngineCaps = { keyless: [], optionalKey: [] };
const setServerEngineCaps = (value) => {
  serverEngineCaps = value;
};
const capabilityBadge = (id) => {
  if (serverEngineCaps.keyless.length === 0) return null;
  return serverEngineCaps.keyless.includes(id) ? "FREE" : "API KEY";
};
const engineBadge = (engine) =>
  STRUCTURAL_BADGES.includes(engine.badge) ? engine.badge : capabilityBadge(engine.id) ?? engine.badge;
// 已安装的外部引擎（扩展包）运行时目录。内置 ENGINES 是静态常量；外部引擎由
// loadExtensions() 填进来，之后「搜索引擎下拉 / 语言池 / 回退链」与内置引擎同等对待。
// 不写进 ENGINES 本身：那是「本版本内置 46 个」的清单，改它会让计数与文案全错。
let externalEngines = [];
const setExternalEngines = (value) => {
  externalEngines = value;
};
const engineCatalog = () => (externalEngines.length > 0 ? [...ENGINES, ...externalEngines] : ENGINES);

// 胶囊短名：去掉「 · 搜索」「 (FREE)」等后缀；同品牌多引擎保留区分后缀，避免同名混淆。
const engineShortName = (engine, active) => {
  if (!engine) return "";
  const full = String(engineLabel(engine, active) ?? engine.id ?? "");
  const parts = full.split(" · ");
  const head = parts[0].split(" (")[0];
  if (parts.length < 2) return head;
  const suffix = parts.slice(1).join(" · ").split(" (")[0];
  const headCount = engineCatalog().filter((item) => {
    const other = String(engineLabel(item, active));
    return other.split(" · ")[0].split(" (")[0] === head;
  }).length;
  if (headCount <= 1) return head;
  return /[\u3400-\u9fff]/.test(suffix) ? suffix : `${head} ${suffix}`;
};
const catalogEngine = (id) => engineCatalog().find((engine) => engine.id === id) ?? null;
const isExternalEngine = (id) => externalEngines.some((engine) => engine.id === id);
const engineCostGroup = (engineOrId) => {
  const id = typeof engineOrId === "string" ? engineOrId : engineOrId?.id;
  if (!id || id === "auto" || id === "multi") return null;
  return ENGINE_COST_GROUPS.find((group) => group.match(id)) ?? null;
};
const engineCostLabel = (engineOrId, active) => {
  const group = engineCostGroup(engineOrId);
  if (!group) return "";
  const locale = active === "zh" ? "zh" : active === "ru" ? "ru" : "en";
  return group.label?.[locale] ?? group.label?.en ?? "";
};
// 外部引擎没有内置的 badge（FREE / API KEY）——包自己给名字，角标只在有值时拼。
const engineTitle = (engine, active) => {
  const name = engineLabel(engine, active);
  const badge = engineBadge(engine);
  return badge ? `${name} (${badge})` : name;
};
// 合法引擎 id 的形状。用形状而不是「必须在清单里」来清洗白名单：
// 外部引擎要等扩展清单返回后才知道，先按内置表过滤会把它们删掉。
const isPlausibleEngineId = (id) => typeof id === "string" && /^[a-z0-9_-]+$/i.test(id) && id !== "auto" && id !== "multi";
// 白名单优先；空白名单只用于迁移旧配置。供斜杠命令与输入栏切换器共用。
const filterEnabledEngines = (list, view) => {
  const disabled = new Set(Array.isArray(view?.value?.disabledEngines) ? view.value.disabledEngines : []);
  const allowed = new Set(Array.isArray(view?.value?.allowedEngines) ? view.value.allowedEngines : []);
  const enabled = (id) => (allowed.size > 0 ? allowed.has(id) : !disabled.has(id));
  return list.filter((e) => e.id === "auto" || e.id === "multi" || enabled(e.id));
};
const ENGINE_IDS = ENGINES.filter((engine) => engine.id !== "auto" && engine.id !== "multi").map((engine) => engine.id);
// 标题里的 (n/m)：n = 已勾选引擎数，m = 当前版本引擎总数（不含 auto / multi）。
const engineEnableLabel = (text, checked, total) => {
  const safeChecked = Number.isFinite(Number(checked)) ? Math.max(0, Math.floor(Number(checked))) : 0;
  const safeTotal = Number.isFinite(Number(total)) ? Math.max(0, Math.floor(Number(total))) : 0;
  const base = String(text ?? "").trim();
  const counts = `(${safeChecked}/${safeTotal})`;
  return base ? `${base} ${counts}` : counts;
};
// 扩展行的名称可点：有包自带的 link 就打开对应站点（通常是拿 key 的地方）。
const engineLinkTitle = (name, openLabel) => `${name} · ${openLabel}`;
// 与 lib/index.js 的 EXPLICIT_ONLY_ENGINES 同源：按次计费、只在显式选中时运行，因此不提供入池候选。
// #152：按次计费引擎入池策略，与服务端 lib/index.js 的 normalizePoolPolicy 同源。
const POOL_POLICIES = ["off", "auto", "multi"];
const normalizePoolPolicy = (value) => {
  const id = String(value ?? "").trim().toLowerCase();
  return POOL_POLICIES.includes(id) ? id : "off";
};
const isExplicitOnlyEngine = (id) =>
  EXPLICIT_ONLY_ENGINES.includes(id) || (isExternalEngine(id) && catalogEngine(id)?.explicitOnly === true);

// 「全局回退优先级」列出的完整清单：全部引擎，成员固定，只有顺序可调。
// 与服务端 lib/engine_meta.js 的 FALLBACK_CATALOG 同源：默认链在前，
// HTML 家族与按次计费引擎补在后。
/**
 * 白名单里的成本分组。顺序就是用户决策的顺序：
 * 先用不花钱的，再考虑要 key 的，付费的放最后，抓页面的单独一组。
 */
/**
 * 白名单里的成本分组。分组依据是**引擎本身的请求形态**，不是插件里的标记：
 *
 *   free    请求不需要凭据
 *   key     纯搜索接口，只有 query，返回结果列表，按次计费
 *   model   请求体带 model + tools，走完整模型轮次，按 token 计费
 *   summary 请求要求服务端额外生成摘要，钱随摘要长度走
 *   serp    抓网页，没有 API 计费，代价是验证码与反爬
 *
 * 判断口径写在 match 里，改动这里之前先看对应的引擎实现文件。
 */
/**
 * 接受 key、但不填也能跑的引擎。
 *
 * 与 engine_meta.js 的 OPTIONAL_KEY_ENGINES 同源：这些引擎有匿名额度，
 * 配 key 只是提额或提质量。分组时它们和「根本不接受凭据」的引擎分开，
 * 因为用户的行动不同——一个不用管，一个可以考虑去申请。
 *
 * searxng 与 degoog 也在这里：前者在启用鉴权的实例上要 token，后者要
 * 实例地址（不是 key，但同样属于「配了才更完整」）。
 */
const OPTIONAL_KEY_ENGINE_IDS = [
  "searxng", "degoog", "anysearch",
  "exa", "tavily", "keenable", "firecrawl", "parallel", "you",
];

const MODEL_SEARCH_ENGINES = ["openai", "gemini", "claude"];
const isModelSearchEngine = (id) =>
  MODEL_SEARCH_ENGINES.includes(id) || (isExternalEngine(id) && catalogEngine(id)?.explicitOnly === true);
const SUMMARY_SEARCH_ENGINES = ["metaso"];

// 需要 Key 的引擎再按是否有免费额度细分。两表互斥，覆盖所有非模型内置的需 Key 引擎。
const KEY_FREE_QUOTA_ENGINE_IDS = [
  "serpbase", "serply", "serper", "google", "yuanbao", "searchapi", "serpapi", "doubao", "zhihu_global", "zhihu_site",
  "webz", "brave", "outcrawl", "tinyfish", "jina", "baidu", "aliyun", "bocha", "linkup", "tapline",
];
const KEY_PAID_ONLY_ENGINE_IDS = [
  "zhipu", "zhipu-coding", "perplexity", "yandex", "deepseek-official", "deepseek-tools",
  "kimi", "kimi-global", "stepfun", "stepfun-plan", "minimax-plan", "specstream",
];

const ENGINE_COST_GROUPS = [
  {
    id: "free",
    color: "#34c759",
    label: { zh: "免 KEY", en: "No key" },
    // 根本不接受凭据。有 key 输入框的引擎不算在内——那些是「可选」。
    // agy 的 badge 是 CLI：不收 key，但要本机装 Antigravity。
    match: (id) => {
      if (isExternalEngine(id)) return (catalogEngine(id)?.requiresKey?.length ?? 0) === 0;
      if (isModelSearchEngine(id) || SUMMARY_SEARCH_ENGINES.includes(id) || SERP_ENGINE_IDS.includes(id)) return false;
      const engine = catalogEngine(id);
      const freeByBadge = !engine || !engine.badge || engine.badge === "FREE" || engine.badge === "CLI";
      return freeByBadge && !OPTIONAL_KEY_ENGINE_IDS.includes(id);
    },
  },
  {
    id: "optional",
    color: "#30b0c7",
    label: { zh: "选 KEY", en: "Optional key" },
    // 不填也能跑（匿名额度），填了额度或质量更高。
    match: (id) => {
      if (isExternalEngine(id)) return false;
      if (isModelSearchEngine(id) || SUMMARY_SEARCH_ENGINES.includes(id) || SERP_ENGINE_IDS.includes(id)) return false;
      return OPTIONAL_KEY_ENGINE_IDS.includes(id);
    },
  },
  {
    id: "keyFree",
    color: "#ff9500",
    label: { zh: "需 KEY · 免费额度", en: "Needs key · Free quota", ru: "Нужен ключ · Бесплатный лимит" },
    // 纯搜索接口，必须先填 Key；但账户自带免费额度或注册/每月赠送额度。
    match: (id) => KEY_FREE_QUOTA_ENGINE_IDS.includes(id),
  },
  {
    id: "keyPaid",
    color: "#d70015",
    label: { zh: "需 KEY · 仅付费", en: "Needs key · Paid only", ru: "Нужен ключ · Только платно" },
    // 纯搜索接口，必须先填 Key；没有可用免费额度，只能付费使用。
    // 未知的外部需 Key 扩展保守归入「仅付费」，避免被误报为有免费额度。
    match: (id) =>
      KEY_PAID_ONLY_ENGINE_IDS.includes(id) ||
      (isExternalEngine(id) && !isModelSearchEngine(id) && (catalogEngine(id)?.requiresKey?.length ?? 0) > 0 && !KEY_FREE_QUOTA_ENGINE_IDS.includes(id)),
  },
  {
    id: "model",
    color: "#ff3b30",
    label: { zh: "模型内置搜索", en: "Model built-in" },
    // openai / gemini / claude：请求体带 model 与 tools，跑完整模型轮次。
    // 计费含输入 token、输出 token 和搜索工具调用，账单随回答长度变化。
    match: (id) => isModelSearchEngine(id),
  },
  {
    id: "summary",
    color: "#af52de",
    label: { zh: "生成摘要 · 需 KEY", en: "Generates a summary · Needs key", ru: "Генерирует сводку · Нужен ключ" },
    // 请求里要求服务端额外产出摘要（includeSummary 之类），钱随摘要长度走。
    match: (id) => SUMMARY_SEARCH_ENGINES.includes(id),
  },
  {
    id: "serp",
    color: "#8e8e93",
    label: { zh: "网页抓取（免 KEY）", en: "Page scraping (No key)" },
    match: (id) => SERP_ENGINE_IDS.includes(id),
  },
];

const FALLBACK_CATALOG = ENGINE_IDS.slice();
// 清单 = 内置全部 + 已安装的外部引擎。内置部分固定，外部补在后面。
const fallbackCatalog = () => [...FALLBACK_CATALOG, ...externalEngines.map((engine) => engine.id)];
// 默认就进回退链的引擎（默认链那 31 个）。按次计费与 HTML 家族默认关。
// 首次安装时勾上的引擎：这 16 个。
//
// 选它们的依据是「装完什么都不用做就能搜」——不需要申请 key，也不需要先装
// 别的东西，而且不花钱：
//   免 KEY 3 个    ddg, ddg-lite, bing
//   选 KEY 8 个    anysearch, searxng, exa, tavily,
//                  keenable, firecrawl, parallel, you
//   网页抓取 8 个   baidu-html, so360, so360-baike, so360-image, so360-news, sogou, wechat, toutiao
//
// 免 KEY 里排除了两个（它们免 key，但「装完就能用」不成立）：
//   agy     要本机装 Antigravity CLI 并登录，没装直接 EngineSkip
//   degoog  要自建实例列表（degoogInstances），没配就 all instances failed
// 勾上它们等于给新用户两行「已启用但不可用」，和默认值想表达的姿态相反。
//
// 需 KEY（22）、模型内置（3）、生成摘要（1）不勾：它们要么要先去申请 key，
// 要么按 token / 摘要计费，装完就默认打开等于替用户决定花钱。
//
// 只在首次安装生效。用户保存过一次之后以配置里的 allowedEngines 为准：
// 更新插件不许覆盖用户的选择（判据是宿主的 userSet，见 load()）。
// 默认白名单 / 默认链来自 lib/engine_meta.js（与设置页保存前服务端、提示词预览同源）。
const FALLBACK_CHAIN_IDS = DEFAULT_FALLBACK_ORDER.slice();
// 开关状态。空 = 没配过，用默认开启集。
//
// 外部引擎默认开：装一个扩展引擎的意图就是用它，默认关着还得再找开关
// 打开一次。已保存的配置里没有新装的扩展引擎时也补进去，否则「装完即用」
// 就断在这一步。
// #261: when the extension roster is not ready yet (e.g. cold-start failure),
// callers can pass `{ preserveUnknown: true }` so plausible saved extension IDs
// are kept instead of silently stripped out of routing lists.
const isKnownEngineOrPending = (id, preserveUnknown) =>
  ENGINE_IDS.includes(id) || isExternalEngine(id) || (preserveUnknown === true && isPlausibleEngineId(id));

const normalizeChainEnabled = (value, options = {}) => {
  const preserveUnknown = options?.preserveUnknown === true;
  if (!Array.isArray(value) || value.length === 0) {
    return [...DEFAULT_CHAIN_ENABLED, ...externalEngines.map((engine) => engine.id)];
  }
  const unique = [...new Set(value.filter((id) => isKnownEngineOrPending(id, preserveUnknown)))];
  for (const engine of externalEngines) {
    if (!unique.includes(engine.id)) unique.push(engine.id);
  }
  return unique;
};

const normalizeFallbackOrder = (value, options = {}) => {
  const preserveUnknown = options?.preserveUnknown === true;
  const configured = Array.isArray(value)
    ? value.filter((id) => isKnownEngineOrPending(id, preserveUnknown))
    : [];
  const unique = [...new Set(configured)];
  // 清单固定全量：已保存的只是顺序，没排到的引擎补在后面。
  const catalog = fallbackCatalog();
  if (unique.length === 0) return catalog;
  const seen = new Set(unique);
  return [...unique, ...catalog.filter((id) => !seen.has(id))];
};
// 保存时只写用户真正改过的字段：值和加载时的基线相同就跳过。JSON 比较足够——
// 这些字段都是字符串 / 数字 / 布尔 / 字符串数组。
const sameSettingValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
// 语言分池默认值来自 lib/engine_meta.js（与设置页保存前服务端、提示词预览同源）。
const normalizePoolIds = (value, fallback, options = {}) => {
  const preserveUnknown = options?.preserveUnknown === true;
  const configured = [...new Set((Array.isArray(value) ? value : []).filter((id) => isKnownEngineOrPending(id, preserveUnknown)))];
  return configured.length > 0 ? configured : fallback.slice();
};
const FAILURE_CLASSES = [
  { id: "quota", labelKey: "classQuota" },
  { id: "auth", labelKey: "classAuth" },
  { id: "bot-wall", labelKey: "classBotWall" },
  { id: "transient", labelKey: "classTransient" },
  { id: "invalid-response", labelKey: "classInvalidResponse" },
  { id: "unknown", labelKey: "classUnknown" },
];
const normalizeFallbackOn = (value) => {
  if (!Array.isArray(value)) return FAILURE_CLASSES.map((cls) => cls.id);
  return [...new Set(value.filter((id) => FAILURE_CLASSES.some((cls) => cls.id === id)))];
};
// 域名黑名单：本地解析（显示 + 保存）。
// 注意：清洗规则必须与 lib/domain_filter.js 的 normalizeDomainList 保持一致——
// 服务端也会规范化一次（用户可直接编辑 YAML 绕过 UI），两边结果相同才不会有"存进去对、读回来错"。
// 这里额外返回统计量，用于字段下方的非阻断提示。
const parseBlockedDomains = (text) => {
  const lines = String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const stats = { corrected: 0, dupes: 0, dropped: 0 };
  const seen = new Set();
  const domains = [];
  for (const line of lines) {
    let s = line.toLowerCase();
    const before = s;
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    const cut = s.search(/[/?#]/);
    if (cut >= 0) s = s.slice(0, cut);
    if (!s) {
      stats.dropped++;
      continue;
    }
    const colon = s.lastIndexOf(":");
    if (colon >= 0 && /^\d+$/.test(s.slice(colon + 1))) s = s.slice(0, colon);
    s = s.replace(/^www\./, "").replace(/\.+$/, "");
    if (!s || !/^[a-z0-9][a-z0-9.-]*$/.test(s) || s.startsWith(".")) {
      stats.dropped++;
      continue;
    }
    if (before !== s) stats.corrected++;
    if (seen.has(s)) {
      stats.dupes++;
      continue;
    }
    seen.add(s);
    domains.push(s);
  }
  return { domains, stats };
};


export { recentPositionEdits, ENGINES, engineLabel, engineShortName, STRUCTURAL_BADGES, serverEngineCaps, setServerEngineCaps, capabilityBadge, engineBadge, externalEngines, setExternalEngines, engineCatalog, catalogEngine, isExternalEngine, engineTitle, engineCostGroup, engineCostLabel, KEY_FREE_QUOTA_ENGINE_IDS, KEY_PAID_ONLY_ENGINE_IDS, isPlausibleEngineId, filterEnabledEngines, ENGINE_IDS, engineEnableLabel, engineLinkTitle, POOL_POLICIES, normalizePoolPolicy, EXPLICIT_ONLY_ENGINES, isExplicitOnlyEngine, SERP_ENGINE_IDS, DEFAULT_FALLBACK_ORDER, OPTIONAL_KEY_ENGINE_IDS, MODEL_SEARCH_ENGINES, isModelSearchEngine, SUMMARY_SEARCH_ENGINES, ENGINE_COST_GROUPS, FALLBACK_CATALOG, fallbackCatalog, DEFAULT_ALLOWED_ENGINES, DEFAULT_CHAIN_ENABLED, FALLBACK_CHAIN_IDS, normalizeChainEnabled, normalizeFallbackOrder, sameSettingValue, DEFAULT_ZH_POOL, DEFAULT_EN_POOL, normalizePoolIds, FAILURE_CLASSES, normalizeFallbackOn, parseBlockedDomains };
