// Client module (settings); edit here and run `npm run build`.
import { bridgeUrl, NS, bridgeRestoreProvider, bridgeCheckUpdate, bridgeDoctor, bridgeDiagnostics, readSettingsOnce, invalidateSettingsCache, bridgeDescribe, bridgeMutate, bridgeRawSearch, bridgeCredentialsStatus, bridgeCredentialsSet, bridgeExtensions, bridgeExtensionsInstall, bridgeExtensionsUpdate, bridgeExtensionsRemove, bridgeExtensionsProgress } from "./bridge.js";
import { tt, savedUiLang, sidebarEntryController, slashCommandsController, composerSwitcherController, activityPanelController, subscribeUiLocale, localeId, hostLocale, resolveUiLocale, getUiLocale, adoptUiLang, panelLabel } from "./i18n.js";
import { PLUGIN_VERSION, SOURCE_COUNTS, EXTENSION_VERSIONS, PLUGIN_REPO_URL, NAV_ITEMS, TAB_ITEMS, tabOfSection, sectionIdFromHash, findScrollParent, RUNTIME_OUTPUT_COPY, buildToolDetails } from "./copy.js";
import { renderImageSearchSection } from "./image_tab.js";
import { PROMPT_BUILTIN_LANGS, systemCopy } from "../../lib/prompt_i18n.js";
import { normalizeCustomPools, customPoolRuleError } from "../../lib/language_pools.js";
import { TOOL_IDS, buildBlocksForLang, normalizeEnginePromptMode } from "../../lib/prompt_builder.js";
import { recentPositionEdits, ENGINES, engineLabel, engineShortName, serverEngineCaps, setServerEngineCaps, engineBadge, externalEngines, setExternalEngines, engineCatalog, catalogEngine, isExternalEngine, engineTitle, engineCostGroup, engineCostLabel, isPlausibleEngineId, ENGINE_IDS, engineEnableLabel, normalizePoolPolicy, isExplicitOnlyEngine, ENGINE_COST_GROUPS, FALLBACK_CATALOG, DEFAULT_ALLOWED_ENGINES, DEFAULT_CHAIN_ENABLED, normalizeChainEnabled, normalizeFallbackOrder, sameSettingValue, DEFAULT_ZH_POOL, DEFAULT_EN_POOL, normalizePoolIds, FAILURE_CLASSES, normalizeFallbackOn, parseBlockedDomains, KEY_FREE_QUOTA_ENGINE_IDS, KEY_PAID_ONLY_ENGINE_IDS, MODEL_SEARCH_ENGINES } from "./catalog.js";
import { Dropdown, HintCard } from "./components.js";
import { useConfirmDialog } from "./confirm_dialog.js";
import { notifyProviderChange } from "./state.js";
import { QuotaView } from "./quota_view.js";
import { SEARCH_PROFILES, SEARCH_TIERS, SEARCH_BUDGET_MIN_MS, SEARCH_BUDGET_MAX_MS, SEARCH_BUDGET_STEP_MS, HEDGE_DELAY_DEFAULT_MS, HEDGE_DELAY_MIN_MS, HEDGE_DELAY_MAX_MS, HEDGE_DELAY_STEP_MS, MULTI_RESULTS_DEFAULT, MULTI_RESULTS_MAX, normalizeSearchProfile, normalizeSingleTier, normalizeMultiTier, normalizeSearchBudgetMs, normalizeEngineTimeoutMs, normalizeHedgeDelayMs, normalizeMultiMaxResults } from "../../lib/search_tiers.js";
import { TURN_BUDGET_LIMITS, formatTurnBudgetDenial } from "../../lib/turn_budget_meta.js";
import { DEEP_RESEARCH_DEFAULT_ROUNDS, buildDeepResearchPromptSection, clampDeepResearchSubagents } from "../../lib/deep_research_prompt.js";

// 配置里超时仍以秒存储（deepResearchTimeoutSec，兼容旧设置），界面统一按分钟展示。
const timeoutSecToMinutes = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "0";
  return String(Math.round((n / 60) * 100) / 100);
};

// 搜索预算配置仍以毫秒存储（searchBudgetMs，兼容旧设置），界面按秒展示、步长 0.5 秒。
const budgetMsToSeconds = (value) => {
  const ms = normalizeSearchBudgetMs(value);
  if (!(ms > 0)) return "0";
  return String(Math.round((ms / 1000) * 100) / 100);
};

const beijingTimeLabel = (iso) => {
  const ms = Date.parse(String(iso ?? ""));
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

function FreeSearchPage() {
  return react_jsx_runtime.jsx("div", {
    className: "dshfs-page",
    children: react_jsx_runtime.jsx(FreeSearchCard, { page: true }),
  });
}


// #248：会话级排除配置的状态归一化。加载与保存共用同一套字段形状，
// 配合 baselineOps 的 JSON.stringify 比较，未改动时不会多发 mutate。
// jsx 接非数组 children、jsxs 接数组 children 且不往 config 里塞 key（key 走第三参），
// 避免 React 开发模式报「缺 key / key spread / static children」警告。
const sessionPolicyEl = (type, props = {}, key) => {
  const { key: ownKey, ...rest } = props;
  const k = key !== undefined ? key : ownKey;
  return Array.isArray(rest.children) ? react_jsx_runtime.jsxs(type, rest, k) : react_jsx_runtime.jsx(type, rest, k);
};

function normalizeSessionPolicyState(value) {
  const cleanIds = (list) => Array.isArray(list)
    ? [...new Set(list.map((id) => String(id ?? "").trim()).filter((id) => isPlausibleEngineId(id)))]
    : [];
  const rawScheduled = value?.scheduled;
  const scheduledDisabled = cleanIds(Array.isArray(rawScheduled) ? rawScheduled : rawScheduled?.disabledEngines);
  const rawRules = Array.isArray(value?.rules) ? value.rules : [];
  const rules = rawRules.slice(0, 200).filter((r) => r !== null && typeof r === "object").map((r) => ({
    enabled: r.enabled !== false,
    sessionId: String(r.sessionId ?? "").trim(),
    cwd: String(r.cwd ?? "").trim(),
    agentPreset: String(r.agentPreset ?? "").trim(),
    disabledEngines: cleanIds(r.disabledEngines),
  }));
  return { scheduledDisabled, rules };
}

const SUBTAB_KEYS = {
  engines: "dsh-free-search:subtab:engines",
  routing: "dsh-free-search:subtab:routing",
  fetch: "dsh-free-search:subtab:fetch",
};
const SUBTAB_OPTIONS = {
  engines: ["web", "image", "data"],
  routing: ["fallback", "pools"],
  fetch: ["chain", "perf"],
};
const readPersistedSubTab = (group, fallback) => {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(SUBTAB_KEYS[group]);
    return SUBTAB_OPTIONS[group].includes(raw) ? raw : fallback;
  } catch {
    return fallback;
  }
};
const writePersistedSubTab = (group, value) => {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(SUBTAB_KEYS[group], value);
  } catch {}
};

function FreeSearchSummary() {
  const active = react.useSyncExternalStore(subscribeUiLocale, getUiLocale, getUiLocale);
  return tt(active).description;
}

function FreeSearchCard(props) {
  // 插件页（0.1.6-alpha.2+ 的 plugins.row.config）以 page 模式复用本卡片：
  // 页面自带标题/面包屑，卡片固定展开、表头不再可折叠。
  const pageMode = !!(props && props.page);
  const [open, setOpen] = react.useState(pageMode);
  const [railActive, setRailActive] = react.useState(TAB_ITEMS[0].id);
  const [showScrollTop, setShowScrollTop] = react.useState(false);
  const [enginesSubTab, setEnginesSubTab] = react.useState(() => readPersistedSubTab("engines", "web"));
  const [routingSubTab, setRoutingSubTab] = react.useState(() => readPersistedSubTab("routing", "fallback"));
  const [fetchSubTab, setFetchSubTab] = react.useState(() => readPersistedSubTab("fetch", "chain"));
  react.useEffect(() => { writePersistedSubTab("engines", enginesSubTab); }, [enginesSubTab]);
  react.useEffect(() => { writePersistedSubTab("routing", routingSubTab); }, [routingSubTab]);
  react.useEffect(() => { writePersistedSubTab("fetch", fetchSubTab); }, [fetchSubTab]);
  // 顶层 Tab 懒挂载：首次切到才渲染，之后保留挂载（display:none）以保存状态。
  const [visitedTabs, setVisitedTabs] = react.useState(() => ({ [TAB_ITEMS[0].id]: true }));
  react.useEffect(() => {
    setVisitedTabs((prev) => (prev[railActive] ? prev : { ...prev, [railActive]: true }));
  }, [railActive]);
  const tabMounted = (id) => railActive === id || visitedTabs[id] === true;
  const bodyRef = react.useRef(null);
  const footerRef = react.useRef(null);
  // 程序化跳转（如从概览跳到 Key 自动切换开关）在切完 Tab 后执行一次滚动+聚焦。
  const pendingJumpRef = react.useRef(null);
  const extensionsReadyRef = react.useRef(false);
  const [state, setState] = react.useState({ status: "loading" });
  const [provider, setProvider] = react.useState("bing");
  const [sidebarEntry, setSidebarEntry] = react.useState(true);
  const [slashCommands, setSlashCommands] = react.useState(true);
  const [composerSwitcher, setComposerSwitcher] = react.useState(true);
  const [keylessFirst, setKeylessFirst] = react.useState(true);
  const [engineAccessPolicy, setEngineAccessPolicy] = react.useState({});
  const [activityPanel, setActivityPanel] = react.useState(true);
  // #200：落盘开关。面板关掉时这一项不生效（服务端按 AND 处理）。
  const [activityPersist, setActivityPersist] = react.useState(true);
  // 扩展包：已安装（服务端发现到的）、可安装（服务端白名单里还没装的）、
  // 以及每个包此刻的安装进度（阶段 + 已导入包数，没有百分比）。
  const [extensions, setExtensions] = react.useState({
    status: "loading", // loading | ready | failed
    error: "",
    installed: [],
    failures: [],
    researchInstalled: [],
    researchFailures: [],
    installable: [],
    canInstall: false,
    installProfile: null,
  });
  const [installJobs, setInstallJobs] = react.useState({});
  const [extensionUpdates, setExtensionUpdates] = react.useState({});
  const [extensionCheck, setExtensionCheck] = react.useState(null);
  const [deepResearchTimeoutMin, setDeepResearchTimeoutMin] = react.useState("60");
  const [deepResearchSubagents, setDeepResearchSubagents] = react.useState("4");
  const [deepResearchReportDir, setDeepResearchReportDir] = react.useState("");
  // 外部引擎的凭据输入框：按凭据名存草稿与保存状态（不放进配置草稿，
  // 因为它写的是凭据中心，不是设置项）。
  const [extKeyState, setExtKeyState] = react.useState({});
  const [effectiveDefault, setEffectiveDefault] = react.useState("bing");
  const [allowedEngines, setAllowedEngines] = react.useState(
    ENGINES.filter((engine) => engine.id !== "auto" && engine.id !== "multi").map((engine) => engine.id)
  );
  const [fallbackOrder, setFallbackOrder] = react.useState(FALLBACK_CATALOG);
  // 开关：哪些引擎此刻进入回退链。清单固定全量，成员由它决定。
  const [chainEnabled, setChainEnabled] = react.useState(DEFAULT_CHAIN_ENABLED);
  const [dragIndex, setDragIndex] = react.useState(null);
  const [expandedEngine, setExpandedEngine] = react.useState("");
  const [highlightedEngine, setHighlightedEngine] = react.useState("");
  const highlightTimerRef = react.useRef(null);
  const [poolDrag, setPoolDrag] = react.useState(null);
  // #192: filters for the reorderable lists, one per list so a filter left on
  // in one list does not hide rows in another.
  const [listFilters, setListFilters] = react.useState({});
  const filterOf = (key) => String(listFilters[key] ?? "").trim().toLowerCase();
  const isFiltering = (key) => filterOf(key) !== "";
  const matchesFilter = (key, engine) => {
    const query = filterOf(key);
    if (query === "") return true;
    const name = String(engineLabel(engine, activeUiLocale) ?? "").toLowerCase();
    const id = String(engine?.id ?? "").toLowerCase();
    return name.includes(query) || id.includes(query);
  };
  const setFilter = (key, value) => setListFilters((prev) => ({ ...prev, [key]: value }));
  const [zhPool, setZhPool] = react.useState(DEFAULT_ZH_POOL);
  const [enPool, setEnPool] = react.useState(DEFAULT_EN_POOL);
  const [customPools, setCustomPools] = react.useState([]);
  const [fallbackOn, setFallbackOn] = react.useState(FAILURE_CLASSES.map((cls) => cls.id));
  const [blockedDomains, setBlockedDomains] = react.useState("");
  const [sessionScheduledDisabled, setSessionScheduledDisabled] = react.useState([]);
  const [sessionPolicyRules, setSessionPolicyRules] = react.useState([]);
  const [safeSearch, setSafeSearch] = react.useState("off");
  const [bingMarket, setBingMarket] = react.useState("zh-CN");
  const [fetchProviderTakeover, setFetchProviderTakeover] = react.useState(true);
  const [fetchProviderForce, setFetchProviderForce] = react.useState(false);
  const [browserFetch, setBrowserFetch] = react.useState(true);
  const [browserPath, setBrowserPath] = react.useState("");
  const [browserBackend, setBrowserBackend] = react.useState("");
  // #201：浏览器层的代理档位。system 是默认，保持原行为。
  const [browserProxy, setBrowserProxy] = react.useState("system");
  // #204 / #250：off / simple / cli；cli 另用命令与参数（每行一个）两个字段。
  const [extract, setExtract] = react.useState("off");
  const [extractCommand, setExtractCommand] = react.useState("");
  const [extractArgs, setExtractArgs] = react.useState("");
  const [searchProxy, setSearchProxy] = react.useState("");
  const [fetchProxy, setFetchProxy] = react.useState("");
  const [fetchUsesSearchProxy, setFetchUsesSearchProxy] = react.useState(false);
  const [githubPrefix, setGithubPrefix] = react.useState("");
  const [allowFakeIpCidrs, setAllowFakeIpCidrs] = react.useState("");
  const [fetchPrefer, setFetchPrefer] = react.useState("exa");
  const [fetchProTier, setFetchProTier] = react.useState("off");
  const [parallelFetch, setParallelFetch] = react.useState("ask");
  const [toolbox, setToolbox] = react.useState(true);
  const [enginePromptMode, setEnginePromptMode] = react.useState("compact");
  const [deepseekFetchUrl, setDeepseekFetchUrl] = react.useState("");
  const [deepseekFetchKey, setDeepseekFetchKey] = react.useState("");
  const [anysearchKey, setAnysearchKey] = react.useState("");
  const [exaKey, setExaKey] = react.useState("");
  const [tavilyKey, setTavilyKey] = react.useState("");
  const [tavilyUrl, setTavilyUrl] = react.useState("");
  const [keenableKey, setKeenableKey] = react.useState("");
  const [firecrawlKey, setFirecrawlKey] = react.useState("");
  const [parallelKey, setParallelKey] = react.useState("");
  const [braveKey, setBraveKey] = react.useState("");
  const [zhipuKey, setZhipuKey] = react.useState("");
  const [zhipuEngine, setZhipuEngine] = react.useState("search_std");
  const [zhipuCodingKey, setZhipuCodingKey] = react.useState("");
  const [zhipuCodingRegion, setZhipuCodingRegion] = react.useState("cn");
  const [kimiGlobalKey, setKimiGlobalKey] = react.useState("");
  const [stepfunKey, setStepfunKey] = react.useState("");
  const [stepfunCategory, setStepfunCategory] = react.useState("");
  const [stepfunPlanKey, setStepfunPlanKey] = react.useState("");
  const [minimaxPlanKey, setMinimaxPlanKey] = react.useState("");
  const [minimaxPlanRegion, setMinimaxPlanRegion] = react.useState("cn");
  const [perplexityKey, setPerplexityKey] = react.useState("");
  const [perplexityUrl, setPerplexityUrl] = react.useState("");
  const [perplexityModel, setPerplexityModel] = react.useState("");
  const [deepseekKey, setDeepseekKey] = react.useState("");
  const [serpbaseKey, setSerpbaseKey] = react.useState("");
  const [serperKey, setSerperKey] = react.useState("");
  const [serplyKey, setSerplyKey] = react.useState("");
  const [outcrawlKey, setOutcrawlKey] = react.useState("");
  const [googleKey, setGoogleKey] = react.useState("");
  const [googleCx, setGoogleCx] = react.useState("");
  const [metasoKey, setMetasoKey] = react.useState("");
  const [metasoScope, setMetasoScope] = react.useState("webpage");
  const [yandexKey, setYandexKey] = react.useState("");
  const [yandexFolder, setYandexFolder] = react.useState("");
  const [yandexType, setYandexType] = react.useState("auto");
  const [yuanbaoKey, setYuanbaoKey] = react.useState("");
  const [yuanbaoMode, setYuanbaoMode] = react.useState("0");
  const [yuanbaoSite, setYuanbaoSite] = react.useState("");
  const [specstreamKey, setSpecstreamKey] = react.useState("");
  const [taplineKey, setTaplineKey] = react.useState("");
  const [searchapiKey, setSearchapiKey] = react.useState("");
  const [serpapiKey, setSerpapiKey] = react.useState("");
  const [openalexKey, setOpenalexKey] = react.useState("");
  const [semanticScholarKey, setSemanticScholarKey] = react.useState("");
  const [context7Key, setContext7Key] = react.useState("");
  const [saucenaoKey, setSaucenaoKey] = react.useState("");
  const [googleVisionKey, setGoogleVisionKey] = react.useState("");
  const [deepseekToolsKey, setDeepseekToolsKey] = react.useState("");
  const [deepseekToolsUrl, setDeepseekToolsUrl] = react.useState("");
  const [snippetMaxChars, setSnippetMaxChars] = react.useState("600");
  const [snippetBudgetChars, setSnippetBudgetChars] = react.useState("6000");
  const [deepseekToolsMinScore, setDeepseekToolsMinScore] = react.useState("0");
  const [youcomKey, setYoucomKey] = react.useState("");
  const [baiduKey, setBaiduKey] = react.useState("");
  const [kimiKey, setKimiKey] = react.useState("");
  const [aliyunKey, setAliyunKey] = react.useState("");
  const [doubaoKey, setDoubaoKey] = react.useState("");
  const [zhihuKey, setZhihuKey] = react.useState("");
  const [tinyfishKey, setTinyfishKey] = react.useState("");
  const [jinaKey, setJinaKey] = react.useState("");
  const [searxngToken, setSearxngToken] = react.useState("");
  const [degoogKey, setDegoogKey] = react.useState("");
  const [platforms, setPlatforms] = react.useState(["github", "v2ex", "bilibili", "reddit", "hn", "stackoverflow", "wikipedia", "npm", "youtube", "vimeo", "juejin", "douban", "qiita", "x"]);
  const [cacheTtl, setCacheTtl] = react.useState(5);
  const [fetchCacheTtl, setFetchCacheTtl] = react.useState(0);
  // 独立的两组档位设置：单引擎用哪个力度 + 并发用哪个力度；不选择/不切换默认搜索模式。
  const [singleTier, setSingleTier] = react.useState("normal");
  const [multiTier, setMultiTier] = react.useState("unlimited");
  const [searchBudgetSec, setSearchBudgetSec] = react.useState("0");
  const [engineTimeoutSec, setEngineTimeoutSec] = react.useState("0");
  const [hedgeEnabled, setHedgeEnabled] = react.useState(false);
  const [hedgeDelaySec, setHedgeDelaySec] = react.useState(String(HEDGE_DELAY_DEFAULT_MS / 1000));
  const [maxSearchesPerTurn, setMaxSearchesPerTurn] = react.useState(0);
  const [maxFetchesPerTurn, setMaxFetchesPerTurn] = react.useState(4);
  const [maxCharsPerTurn, setMaxCharsPerTurn] = react.useState(24000);
  const [quotaKeyFailover, setQuotaKeyFailover] = react.useState(true);
  const [failoverSaved, setFailoverSaved] = react.useState(true);
  const [multiMaxEngines, setMultiMaxEngines] = react.useState(0);
  const [maxEnginesEditing, setMaxEnginesEditing] = react.useState(false);
  const [multiMinSources, setMultiMinSources] = react.useState(0);
  const [multiMaxResults, setMultiMaxResults] = react.useState(MULTI_RESULTS_DEFAULT);
  // 单引擎组：只改单引擎档位，不影响并发组和默认搜索模式。
  const applySingleTier = (id) => {
    setSingleTier(id === "fast" ? "fast" : "normal");
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  // 并发组：只改并发档位，不影响单引擎组和默认搜索模式。
  const applyMultiTier = (id) => {
    setMultiTier(id === "balanced" || id === "deep" || id === "unlimited" || id === "custom" ? id : "unlimited");
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const enterCustomTier = () => {
    if (multiTier === "custom") return;
    const baseId = multiTier === "balanced" ? "balanced" : multiTier === "deep" ? "deep" : "off";
    const tier = SEARCH_TIERS[baseId];
    setSearchBudgetSec(String(tier.budgetMs / 1000));
    setMultiMaxEngines(tier.maxEngines);
    setMultiMinSources(tier.minSources);
    setMultiTier("custom");
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const [keysConfigured, setKeysConfigured] = react.useState({});
  // key 存储位置：credentials（凭据中心，默认）| settings（设置页，兼容旧行为）
  const [keyStorage, setKeyStorage] = react.useState("credentials");
  // 凭据中心里已配置的 key（describe 不返回，需单独查）
  const [credConfigured, setCredConfigured] = react.useState({});
  // 引擎能力：keyless（免凭据）/ optionalKey（可选凭据）由服务端 engine_meta.js 决定。
  // 之前客户端自己抄了 NO_KEY_ENGINES / OPTIONAL_KEY_ENGINES 两份列表，
  // 与服务端漂移过（you 在服务端是 optionalKey，客户端两份都没有）。
  const [engineCapabilities, setEngineCapabilities] = react.useState({ keyless: [], optionalKey: [] });
  const hostLanguage = react.useSyncExternalStore(subscribeUiLocale, hostLocale, hostLocale);
  const [uiLang, setUiLang] = react.useState(savedUiLang);
  const [poolPolicy, setPoolPolicy] = react.useState("off");
  const [poolWarnVisible, setPoolWarnVisible] = react.useState(false);
  const poolWarnTimerRef = react.useRef(null);
  const [engineRotation, setEngineRotation] = react.useState(false);
  const [promptStatePages, setPromptStatePages] = react.useState([]);
  const [promptStateIndex, setPromptStateIndex] = react.useState(0);
  const [promptToolsLang, setPromptToolsLang] = react.useState("");
  // 当前展开"详情"的工具 id（null = 全部收起）
  const [expandedTool, setExpandedTool] = react.useState(null);
  const [drPromptOpen, setDrPromptOpen] = react.useState(false);
  const [deepResearchPromptPages, setDeepResearchPromptPages] = react.useState([]);
  const [deepResearchPromptIndex, setDeepResearchPromptIndex] = react.useState(0);
  const [promptScopeFilter, setPromptScopeFilter] = react.useState("all");
  const [gatewaysOpen, setGatewaysOpen] = react.useState(false);
  const [fetchGatewayOpen, setFetchGatewayOpen] = react.useState(false);
  // 运行时输出段的语言开关（只影响这一段的展示）。
  // 默认跟随「提示词语言」；用户点过中/EN 之后就自己说了算（runtimeLangPinned）。
  const runtimeLangPinned = react.useRef(false);
  // 保存基线：load() 完成后快照一次「此刻会写出的 ops」，保存时只发值和基线
  // 不同的字段。页面打开后配置文件又被外部改过时，没碰的字段不会被旧状态覆盖。
  const baselineOps = react.useRef(null);
  const baselinePending = react.useRef(false);
  // 池策略的计费警告只在切换策略时短暂出现；已保存的配置重新打开设置页时不再常驻。
  const clearPoolWarnTimer = () => {
    if (poolWarnTimerRef.current !== null) {
      clearTimeout(poolWarnTimerRef.current);
      poolWarnTimerRef.current = null;
    }
  };
  const hidePoolWarn = () => {
    clearPoolWarnTimer();
    setPoolWarnVisible(false);
  };
  const flashPoolWarn = () => {
    clearPoolWarnTimer();
    setPoolWarnVisible(true);
    poolWarnTimerRef.current = setTimeout(() => {
      poolWarnTimerRef.current = null;
      setPoolWarnVisible(false);
    }, 6000);
  };
  const [runtimeLang, setRuntimeLang] = react.useState(() => { const id = localeId(resolveUiLocale(savedUiLang, hostLocale())); return id === "zh" ? "zh" : (id === "ru" ? "ru" : "en"); });
  react.useEffect(() => {
    if (runtimeLangPinned.current) return;
    setRuntimeLang(((id) => (id === "zh" ? "zh" : (id === "ru" ? "ru" : "en")))(localeId(resolveUiLocale(savedUiLang, hostLocale()))));
  }, [uiLang, hostLanguage]);
  const [promptConstraintsPages, setPromptConstraintsPages] = react.useState([]);
  const [promptConstraintsIndex, setPromptConstraintsIndex] = react.useState(0);
  const [promptDisplayPages, setPromptDisplayPages] = react.useState([]);
  const [promptDisplayIndex, setPromptDisplayIndex] = react.useState(0);
  const [disabledTools, setDisabledTools] = react.useState([]);
  const [dirty, setDirty] = react.useState(false);
  const [saving, setSaving] = react.useState(false);
  const [failed, setFailed] = react.useState(false);
  // 保存失败明细（credentials-set / mutate 的 code+message），成功或改表单时清空
  const [saveError, setSaveError] = react.useState("");
  const [testing, setTesting] = react.useState(false);
  const [testResult, setTestResult] = react.useState(null);
  const [checkingUpdate, setCheckingUpdate] = react.useState(false);
  const [upgrading, setUpgrading] = react.useState(false);
  const [updateInfo, setUpdateInfo] = react.useState(null);
  const [restoreRunning, setRestoreRunning] = react.useState(false);
  const { confirm: confirmDialog, dialog: confirmDialogNode } = useConfirmDialog();
  const [restoreMessage, setRestoreMessage] = react.useState("");
  const [cleanLocalOnRestore, setCleanLocalOnRestore] = react.useState(false);
  const [cleanKeysOnRestore, setCleanKeysOnRestore] = react.useState(false);
  const [cleanReportsOnRestore, setCleanReportsOnRestore] = react.useState(false);
  const [doctorText, setDoctorText] = react.useState("");
  const [doctorRunning, setDoctorRunning] = react.useState(false);
  const [exportingDiagnostics, setExportingDiagnostics] = react.useState(false);
  // 回退优先级/池列表行内 key 输入：引擎 id → [当前值, setter]（zhihu 两引擎共享 ZHIHU_API_KEY）
  const KEY_INPUTS = {
    anysearch: [anysearchKey, setAnysearchKey],
    exa: [exaKey, setExaKey],
    tavily: [tavilyKey, setTavilyKey],
    keenable: [keenableKey, setKeenableKey],
    firecrawl: [firecrawlKey, setFirecrawlKey],
    parallel: [parallelKey, setParallelKey],
    zhipu: [zhipuKey, setZhipuKey],
    "zhipu-coding": [zhipuCodingKey, setZhipuCodingKey],
    "kimi-global": [kimiGlobalKey, setKimiGlobalKey],
    stepfun: [stepfunKey, setStepfunKey],
    "stepfun-plan": [stepfunPlanKey, setStepfunPlanKey],
    "minimax-plan": [minimaxPlanKey, setMinimaxPlanKey],
    perplexity: [perplexityKey, setPerplexityKey],
    "deepseek-official": [deepseekKey, setDeepseekKey],
    "deepseek-tools": [deepseekKey, setDeepseekKey],
    serpbase: [serpbaseKey, setSerpbaseKey],
    serper: [serperKey, setSerperKey],
    serply: [serplyKey, setSerplyKey],
    google: [googleKey, setGoogleKey],
    metaso: [metasoKey, setMetasoKey],
    yandex: [yandexKey, setYandexKey],
    yuanbao: [yuanbaoKey, setYuanbaoKey],
    searchapi: [searchapiKey, setSearchapiKey],
    serpapi: [serpapiKey, setSerpapiKey],
    you: [youcomKey, setYoucomKey],
    doubao: [doubaoKey, setDoubaoKey],
    searxng: [searxngToken, setSearxngToken],
    degoog: [degoogKey, setDegoogKey],
    zhihu_global: [zhihuKey, setZhihuKey],
    zhihu_site: [zhihuKey, setZhihuKey],
  };
  // #68 密钥状态可视化：引擎 id → 配置中心键名（少数引擎不同名），三态：已配置/可选/缺失
  const CONFIGURED_KEY_ID = { "deepseek-official": "deepseek", "deepseek-tools": "deepseek", you: "youcom", zhihu_global: "zhihu", zhihu_site: "zhihu" };
  const DUAL_TIER_ENGINE_IDS = ["anysearch", "exa", "tavily", "keenable", "firecrawl", "parallel", "you"];
  const ACCESS_POLICY_MODES = ["keylessOnly", "keylessFirst", "authFirst", "authOnly"];
  const normalizeEngineAccessPolicy = (value) => {
    const out = {};
    for (const [id, mode] of Object.entries(value ?? {})) {
      if (DUAL_TIER_ENGINE_IDS.includes(id) && ACCESS_POLICY_MODES.includes(mode)) out[id] = mode;
    }
    return out;
  };
  const hasConfiguredKey = (id) => {
    // #230：外置扩展的凭据名来自它自己声明的 requiresKey（如 BRAVE_API_KEY、
    // MOONSHOT_API_KEY），服务端 extensions.keysConfigured 也按这些原始凭据名返回；
    // 不能拿小写引擎 id 去查内置映射表。
    const external = externalEngines.find((engine) => engine.id === id);
    const requiredNames = Array.isArray(external?.requiresKey) ? external.requiresKey : [];
    if (requiredNames.length > 0) {
      return requiredNames.every((name) => extensions.keysConfigured?.[name] === true);
    }
    const k = CONFIGURED_KEY_ID[id] ?? id;
    return Boolean(keysConfigured[k] || credConfigured[k]);
  };
  const renderKeyStatus = (id) => {
    // 免凭据与「可选凭据」都来自服务端清单，客户端不再各自维护一份。
    if (engineCapabilities.keyless.includes(id) && !engineCapabilities.optionalKey.includes(id)) return null;
    const configured = hasConfiguredKey(id);
    const optional = engineCapabilities.optionalKey.includes(id) || (id === "perplexity" && perplexityUrl.trim() !== "");
    const state = configured ? "ok" : optional ? "opt" : "miss";
    const title = configured ? t.keyStatusConfigured : optional ? t.keyStatusOptional : t.keyStatusMissing;
    return react_jsx_runtime.jsx("span", {
      className: "dshfs-keyStatus dshfs-keyStatus-" + state,
      title,
      "aria-label": title,
    });
  };

  const OFFICIAL_DEEPSEEK_FETCH_RE = /^https:\/\/api\.deepseek\.com(?:\/v1(?:\/tools(?:\/fetch)?)?)?\/?$/i;
  const ENGINE_SETTINGS_IDS = ["google", "deepseek-tools", "perplexity", "zhipu", "zhipu-coding", "stepfun", "minimax-plan", "metaso", "yandex", "yuanbao"];
  const engineHasSettings = (id) => ENGINE_SETTINGS_IDS.includes(id);
  const markEngineDirty = () => {
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  // #154：每引擎支持多个 key（换行 / 逗号 / 分号分隔），key ring 按顺序轮换。
  const renderEngineKeyInput = (id) => {
    // 外部引擎的凭据不是固定的 KEY_INPUTS 映射：凭据名由扩展包自己声明
    // （requiresKey），值存在 extKeyState 里，随整表单一起保存。
    //
    // 放在这里而不是扩展分区，是因为「填 key」和「这个引擎在不在回退链上」
    // 是同一件事的两面：用户看到一行，就该能在那一行配好它。扩展分区只负责
    // 装 / 卸，不再重复一遍输入框。
    const external = externalEngines.find((engine) => engine.id === id);
    if (external) {
      const names = Array.isArray(external.requiresKey) ? external.requiresKey : [];
      if (names.length === 0) return null;
      const name = names[0];
      const state = extKeyState[name] ?? {};
      const configured = extensions.keysConfigured?.[name] === true;
      return react_jsx_runtime.jsx("textarea", {
        className: "dshfs-priorityKey",
        rows: 2,
        placeholder: configured ? "••••••••" : t.multiKeyPlaceholder,
        title: `${name} · ${configured ? t.extKeyConfigured : t.extKeyMissing}`,
        spellCheck: false,
        value: state.value ?? "",
        disabled: !ready || saving || !extensions.credentialsAvailable,
        onDragStart: (e) => { e.preventDefault(); e.stopPropagation(); },
        onChange: (e) => {
          const value = e.target.value;
          setExtKeyState((prev) => ({ ...prev, [name]: { ...prev[name], value } }));
          setDirty(true);
          setFailed(false);
          setSaveError("");
        },
      });
    }
    const k = KEY_INPUTS[id];
    if (!k) return null;
    // 多 key 提示放进 placeholder / title，不再占一行正文。
    return react_jsx_runtime.jsx("textarea", {
      className: "dshfs-priorityKey",
      rows: 2,
      placeholder: t.multiKeyPlaceholder,
      title: t.multiKeyHint,
      spellCheck: false,
      value: k[0],
      disabled: !ready || saving,
      onDragStart: (e) => { e.preventDefault(); e.stopPropagation(); },
      onChange: (e) => { k[1](e.target.value); markEngineDirty(); },
    });
  };
  const engineSettingField = (id, label, value, setter, options = {}) =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-engineSetting",
      children: [
        react_jsx_runtime.jsx("div", { className: "dshfs-label", children: label }),
        react_jsx_runtime.jsx("input", {
          className: "dshfs-input",
          type: options.type ?? "text",
          value,
          spellCheck: false,
          placeholder: options.placeholder ?? "",
          disabled: !ready || saving,
          onChange: (e) => { setter(e.target.value); markEngineDirty(); },
        }),
        options.hint
          ? react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: options.hint })
          : null,
      ],
    }, id);
  const engineSettingSelect = (id, label, value, setter, choices, hint) =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-engineSetting",
      children: [
        react_jsx_runtime.jsx("div", { className: "dshfs-label", children: label }),
        react_jsx_runtime.jsx(Dropdown, {
          value,
          disabled: !ready || saving,
          onChange: (e) => { setter(e.target.value); markEngineDirty(); },
          children: choices.map((choice) =>
            react_jsx_runtime.jsx("option", { value: choice[0], children: choice[1] }, choice[0])
          ),
        }),
        hint ? react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: hint }) : null,
      ],
    }, id);
  const renderEngineSettings = (id) => {
    let fields = [];
    if (id === "google") {
      fields = [engineSettingField("googleCx", t.googleCseIdLabel, googleCx, setGoogleCx, {
        placeholder: "0123456789:abcdef",
        hint: t.googleCseIdHint,
      })];
    } else if (id === "deepseek-tools") {
      fields = [
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-engineTriple",
          children: [
            engineSettingField("snippetMaxChars", t.snippetMaxLabel, snippetMaxChars, setSnippetMaxChars, {
              type: "number",
              placeholder: "600",
              hint: t.snippetMaxHint,
            }),
            engineSettingField("snippetBudgetChars", t.snippetBudgetLabel, snippetBudgetChars, setSnippetBudgetChars, {
              type: "number",
              placeholder: "6000",
              hint: t.snippetBudgetHint,
            }),
            engineSettingField("deepseekToolsMinScore", t.minScoreLabel, deepseekToolsMinScore, setDeepseekToolsMinScore, {
              type: "number",
              placeholder: "0",
              hint: t.minScoreHint,
            }),
          ],
        }, "deepseek-nums"),
      ];
    } else if (id === "perplexity") {
      fields = [
        engineSettingField("perplexityModel", t.perplexityModelLabel, perplexityModel, setPerplexityModel, {
          placeholder: "sonar-pro",
          hint: t.perplexityModelHint,
        }),
      ];
    } else if (id === "zhipu") {
      fields = [engineSettingSelect("zhipuEngine", t.zhipuEngineLabel, zhipuEngine, setZhipuEngine, [
        ["search_std", t.zhipuEngineStd],
        ["search_pro", t.zhipuEnginePro],
        ["search_pro_sogou", t.zhipuEngineSogou],
        ["search_pro_quark", t.zhipuEngineQuark],
      ], t.zhipuEngineHint)];
    } else if (id === "zhipu-coding") {
      fields = [engineSettingSelect("zhipuCodingRegion", t.zhipuCodingRegionLabel, zhipuCodingRegion, setZhipuCodingRegion, [
        ["cn", t.zhipuCodingRegionCn],
        ["global", t.zhipuCodingRegionGlobal],
      ], t.zhipuCodingRegionHint)];
    } else if (id === "stepfun") {
      fields = [engineSettingSelect("stepfunCategory", t.stepfunCategoryLabel, stepfunCategory, setStepfunCategory, [
        ["", t.stepfunCategoryAll],
        ["programming", t.stepfunCategoryProgramming],
        ["research", t.stepfunCategoryResearch],
        ["gov", t.stepfunCategoryGov],
        ["business", t.stepfunCategoryBusiness],
      ], t.stepfunCategoryHint)];
    } else if (id === "minimax-plan") {
      fields = [engineSettingSelect("minimaxPlanRegion", t.minimaxPlanRegionLabel, minimaxPlanRegion, setMinimaxPlanRegion, [
        ["cn", t.minimaxPlanRegionCn],
        ["global", t.minimaxPlanRegionGlobal],
      ], t.minimaxPlanRegionHint)];
    } else if (id === "metaso") {
      fields = [engineSettingSelect("metasoScope", t.metasoScopeLabel, metasoScope, setMetasoScope, [
        ["webpage", t.metasoScopeWebpage],
        ["document", t.metasoScopeDocument],
        ["scholar", t.metasoScopeScholar],
      ], t.metasoScopeHint)];
    } else if (id === "yandex") {
      fields = [
        engineSettingField("yandexFolder", t.yandexFolderLabel, yandexFolder, setYandexFolder, {
          placeholder: "b1g...",
          hint: t.yandexFolderHint,
        }),
        engineSettingSelect("yandexType", t.yandexSearchTypeLabel, yandexType, setYandexType, [
          ["auto", t.yandexSearchTypeAuto],
          ["ru", t.yandexSearchTypeRu],
          ["tr", t.yandexSearchTypeTr],
          ["com", t.yandexSearchTypeCom],
          ["kk", t.yandexSearchTypeKk],
          ["be", t.yandexSearchTypeBe],
          ["uz", t.yandexSearchTypeUz],
        ], t.yandexSearchTypeHint),
      ];
    } else if (id === "yuanbao") {
      fields = [
        engineSettingSelect("yuanbaoMode", t.yuanbaoModeLabel, yuanbaoMode, setYuanbaoMode, [
          ["0", t.yuanbaoModeNatural],
          ["1", t.yuanbaoModeVr],
          ["2", t.yuanbaoModeHybrid],
        ], t.yuanbaoModeHint),
        engineSettingField("yuanbaoSite", t.yuanbaoSiteLabel, yuanbaoSite, setYuanbaoSite, {
          placeholder: "qq.com",
          hint: t.yuanbaoSiteHint,
        }),
      ];
    }
    return fields.length === 0
      ? null
      : react_jsx_runtime.jsx("div", {
          className: "dshfs-engineSettings" + (id === "deepseek-tools" || fields.length === 1 ? " dshfs-engineSettingsSingle" : ""),
          children: fields,
        });
  };
  // 没有高级设置的引擎也渲染占位按钮（不可见），保证每一行的列宽一致。
  const renderEngineSettingsButton = (id) => {
    const hasSettings = engineHasSettings(id);
    const isOpen = expandedEngine === id && hasSettings;
    return react_jsx_runtime.jsx("button", {
      type: "button",
      className: "dshfs-btn dshfs-engineSettingsBtn" + (isOpen ? " is-open" : ""),
      disabled: !ready || saving || !hasSettings,
      style: hasSettings ? undefined : { visibility: "hidden" },
      "aria-hidden": hasSettings ? undefined : true,
      "aria-expanded": hasSettings ? isOpen : undefined,
      tabIndex: hasSettings ? undefined : -1,
      onMouseDown: (e) => e.stopPropagation(),
      onDragStart: (e) => { e.preventDefault(); e.stopPropagation(); },
      onClick: () => {
        if (!hasSettings) return;
        setExpandedEngine((prev) => (prev === id ? "" : id));
      },
      children: isOpen ? t.engineSettings + " ▴" : t.engineSettings,
    });
  };
  const load = react.useCallback(async (reuse) => {
    try {
      hidePoolWarn();
      // 首帧复用模块级那一次 describe（设置页打开时已经发出）。
      // 其他调用点（保存后 / 丢弃 / 恢复 provider）需要新数据，传 undefined。
      const result = reuse ?? (await bridgeDescribe());
      if (result.ok) {

        const view = result.value.namespaces.find((n) => n.ns === NS);
        if (view) {
          const v = view.value ?? {};
          const effective = typeof result.value.effectiveProvider === "string" ? result.value.effectiveProvider : "";
          if (effective) setEffectiveDefault(effective);
          // keyless / optionalKey 是服务端 engine_meta.js 的定义，客户端只读不抄。
          // 读不到（旧服务端）时退回空表：三态里的「可选」会退化成「缺失」，不会误报为免 key。
          const caps = {
            keyless: Array.isArray(result.value.keylessEngines) ? result.value.keylessEngines : [],
            optionalKey: Array.isArray(result.value.optionalKeyEngines) ? result.value.optionalKeyEngines : [],
          };
          setServerEngineCaps(caps);
          setEngineCapabilities(caps);
          setProvider(v.provider || effective || "bing");
          setSidebarEntry(v.sidebarEntry !== false);
          sidebarEntryController?.(v.sidebarEntry !== false);
          setSlashCommands(v.slashCommands !== false);
          slashCommandsController?.(v.slashCommands !== false);
          setComposerSwitcher(v.composerSwitcher !== false);
          composerSwitcherController?.(v.composerSwitcher !== false);
          setKeylessFirst(v.keylessFirst === true);
          setEngineAccessPolicy(v.engineAccessPolicy && typeof v.engineAccessPolicy === "object" && !Array.isArray(v.engineAccessPolicy) ? { ...v.engineAccessPolicy } : {});
          setActivityPanel(v.activityPanel !== false);
          setActivityPersist(v.activityPersist !== false);
          activityPanelController?.(v.activityPanel !== false);
          // 唯一启用列表：allowedEngines 就是白名单。
          // 旧配置可能只有 disabledEngines，读入时换算一次，之后只写 allowedEngines。
          // 注意：不能拿内置 ENGINES 过滤——外部引擎（扩展包）的 id 不在那张静态表里，
          // 过滤会把用户刚勾上的 webz 删掉，保存后连带丢配置。按 id 形状清洗即可，
          // 服务端 isKnownEngine 会再校验一次。
          const allEngineIds = ENGINE_IDS.slice();
          // 首次安装才用默认白名单；用户保存过一次就永远以他的为准。
          //
          // 判据是宿主的 user 层（toView 折成 userSet）：allowedEngines 出现在
          // 里面，说明这个字段被显式存过。不能只看「值是不是空」——老配置允许
          // allowedEngines 为空而用 disabledEngines 表达，那种情况下值是空的，
          // 但它不是新装，套默认会把用户关掉的引擎又打开。
          const savedAllowed = Array.isArray(view.userSet) && view.userSet.includes("allowedEngines");
          // 同理：老配置写的是 disabledEngines，说明这台机器早就配置过，
          // 只是用旧字段表达的。那也不算首次。
          const savedDisabled = Array.isArray(view.userSet) && view.userSet.includes("disabledEngines");
          const configuredAllowed = Array.isArray(v.allowedEngines)
            ? [...new Set(v.allowedEngines.filter((id) => isPlausibleEngineId(id)))]
            : [];
          const configuredDisabled = Array.isArray(v.disabledEngines)
            ? [...new Set(v.disabledEngines.filter((id) => isPlausibleEngineId(id)))]
            : [];
          const migratedAllowed = configuredAllowed.length > 0
            ? configuredAllowed
            : configuredDisabled.length > 0
              ? allEngineIds.filter((id) => !configuredDisabled.includes(id))
              : allEngineIds;
          const initialAllowed = savedAllowed || savedDisabled
            ? (migratedAllowed.length > 0 ? migratedAllowed : allEngineIds)
            : configuredAllowed.length > 0
              ? configuredAllowed
              : DEFAULT_ALLOWED_ENGINES.filter((id) => allEngineIds.includes(id));
          const listOpts = { preserveUnknown: !extensionsReadyRef.current };
          setAllowedEngines(initialAllowed);
          setFallbackOrder(normalizeFallbackOrder(v.fallbackOrder, listOpts));
          setChainEnabled(normalizeChainEnabled(v.chainEnabled, listOpts));
          setZhPool(normalizePoolIds(v.zhPool, DEFAULT_ZH_POOL, listOpts));
          setEnPool(normalizePoolIds(v.enPool, DEFAULT_EN_POOL, listOpts));
          setCustomPools(normalizeCustomPools(v.customPools));
          setPoolPolicy(normalizePoolPolicy(v.poolPolicy));
          setEngineRotation(v.engineRotation === true);
          setFallbackOn(normalizeFallbackOn(v.fallbackOn));
  // 黑名单以文本形式回显（一行一个）；配置里存的是数组
  setBlockedDomains((Array.isArray(v.blockedDomains) ? v.blockedDomains : []).join("\n"));
          const policyState = normalizeSessionPolicyState(v.sessionEnginePolicy);
          setSessionScheduledDisabled(policyState.scheduledDisabled);
          setSessionPolicyRules(policyState.rules);
          setSafeSearch(v.safeSearch === "strict" || v.safeSearch === "moderate" ? v.safeSearch : "off");
          setBingMarket(v.bingMarket === undefined ? "zh-CN" : v.bingMarket);
          setFetchProviderTakeover(v.fetchProviderTakeover !== false);
          setFetchProviderForce(v.fetchProviderForce === true);
          setBrowserFetch(v.browserFetch !== false);
          setBrowserPath(String(v.browserPath ?? ""));
          setBrowserBackend(v.browserBackend === "chromium" || v.browserBackend === "moli" ? v.browserBackend : "");
          setBrowserProxy(["system", "direct", "follow"].includes(v.browserProxy) ? v.browserProxy : "system");
          setExtract(["off", "simple", "cli"].includes(v.extract) ? v.extract : "off");
          setExtractCommand(String(v.extractCommand ?? ""));
          setExtractArgs((Array.isArray(v.extractArgs) ? v.extractArgs.map((arg) => String(arg ?? "")) : []).join("\n"));
          setSearchProxy(String(v.searchProxy ?? ""));
          setFetchProxy(String(v.fetchProxy ?? ""));
          setFetchUsesSearchProxy(v.fetchUsesSearchProxy === true);
          setGithubPrefix(String(v.githubPrefix ?? ""));
          setAllowFakeIpCidrs((Array.isArray(v.allowFakeIpCidrs) ? v.allowFakeIpCidrs : []).join("\n"));
          setFetchPrefer(v.fetchPrefer === "firecrawl" ? "firecrawl" : "exa");
          setFetchProTier(v.fetchProTier === "afterBrowser" || v.fetchProTier === "beforeExa" ? v.fetchProTier : "off");
          const fetchMode = v.parallelFetch ?? "ask";
          setParallelFetch(["off", "ask", "keyless", "keyed"].includes(fetchMode) ? fetchMode : "ask");
          setToolbox(v.toolbox !== false);
          setEnginePromptMode(normalizeEnginePromptMode(v.enginePromptMode));
          setDeepseekFetchUrl(v.deepseekFetchBaseUrl ?? "");
          setDeepseekFetchKey(v.deepseekFetchApiKey ?? "");
          adoptUiLang(v.uiLang);
          setUiLang(typeof v.uiLang === "string" ? v.uiLang : "");
                setPromptStatePages(Array.isArray(v.promptStatePages) ? v.promptStatePages.map((page) => String(page ?? "")) : []);
          setPromptStateIndex(Number.isFinite(v.promptStateIndex) ? Math.max(0, Math.floor(v.promptStateIndex)) : 0);
          setPromptToolsLang(typeof v.promptToolsLang === "string" ? v.promptToolsLang : "");
          setPromptConstraintsPages(Array.isArray(v.promptConstraintsPages) ? v.promptConstraintsPages.map((page) => String(page ?? "")) : []);
          setPromptConstraintsIndex(Number.isFinite(v.promptConstraintsIndex) ? Math.max(0, Math.floor(v.promptConstraintsIndex)) : 0);
          setPromptDisplayPages(Array.isArray(v.promptDisplayPages) ? v.promptDisplayPages.map((page) => String(page ?? "")) : []);
          setPromptDisplayIndex(Number.isFinite(v.promptDisplayIndex) ? Math.max(0, Math.floor(v.promptDisplayIndex)) : 0);
          setDisabledTools(Array.isArray(v.disabledTools) ? v.disabledTools.map((id) => String(id)) : []);
          setDeepResearchTimeoutMin(timeoutSecToMinutes(v.deepResearchTimeoutSec ?? 3600));
          setDeepResearchSubagents(String(v.deepResearchSubagents ?? 4));
          setDeepResearchPromptPages(Array.isArray(v.deepResearchPromptPages) ? v.deepResearchPromptPages.map((page) => String(page ?? "")) : []);
          setDeepResearchPromptIndex(Number.isFinite(v.deepResearchPromptIndex) ? Math.max(0, Math.floor(v.deepResearchPromptIndex)) : 0);
          setDeepResearchReportDir(String(v.deepResearchReportDir ?? ""));
          setAnysearchKey(v.anysearchApiKey ?? "");
          setExaKey(v.exaApiKey ?? "");
          setTavilyKey(v.tavilyApiKey ?? "");
          setTavilyUrl(v.tavilyBaseUrl ?? "");
          setKeenableKey(v.keenableApiKey ?? "");
          setFirecrawlKey(v.firecrawlApiKey ?? "");
          setParallelKey(v.parallelApiKey ?? "");
          setBraveKey(v.braveApiKey ?? "");
          setZhipuKey(v.zhipuApiKey ?? "");
          setZhipuEngine(["search_std", "search_pro", "search_pro_sogou", "search_pro_quark"].includes(v.zhipuSearchEngine) ? v.zhipuSearchEngine : "search_std");
          setZhipuCodingKey(v.zhipuCodingApiKey ?? "");
          setZhipuCodingRegion(v.zhipuCodingRegion === "global" ? "global" : "cn");
          setKimiGlobalKey(v.kimiGlobalApiKey ?? "");
          setStepfunKey(v.stepfunApiKey ?? "");
          setStepfunCategory(["programming", "research", "gov", "business"].includes(v.stepfunCategory) ? v.stepfunCategory : "");
          setStepfunPlanKey(v.stepfunPlanApiKey ?? "");
          setMinimaxPlanKey(v.minimaxPlanApiKey ?? "");
          setMinimaxPlanRegion(v.minimaxPlanRegion === "global" ? "global" : "cn");
          setPerplexityKey(v.perplexityApiKey ?? "");
          setPerplexityUrl(v.perplexityBaseUrl ?? "");
          setPerplexityModel(v.perplexityModel ?? "");
          setDeepseekKey(v.deepseekApiKey ?? "");
          setSerpbaseKey(v.serpbaseApiKey ?? "");
          setSerperKey(v.serperApiKey ?? "");
          setSerplyKey(v.serplyApiKey ?? "");
          setOutcrawlKey(v.outcrawlApiKey ?? "");
          setGoogleKey(v.googleCseApiKey ?? "");
          setGoogleCx(v.googleCseId ?? "");
          setMetasoKey(v.metasoApiKey ?? "");
          setMetasoScope(v.metasoScope === "document" || v.metasoScope === "scholar" ? v.metasoScope : "webpage");
          setYandexKey(v.yandexApiKey ?? "");
          setYandexFolder(v.yandexFolderId ?? "");
          setYandexType(["ru", "tr", "com", "kk", "be", "uz"].includes(v.yandexSearchType) ? v.yandexSearchType : "auto");
          setYuanbaoKey(v.yuanbaoApiKey ?? "");
          setYuanbaoMode(v.yuanbaoMode === 1 || v.yuanbaoMode === 2 ? String(v.yuanbaoMode) : "0");
          setYuanbaoSite(v.yuanbaoSite ?? "");
          setSpecstreamKey(v.specstreamApiKey ?? "");
          setTaplineKey(v.taplineApiKey ?? "");
          setSearchapiKey(v.searchapiApiKey ?? "");
          setSerpapiKey(v.serpapiApiKey ?? "");
          setOpenalexKey(v.openalexApiKey ?? "");
          setSemanticScholarKey(v.semanticScholarApiKey ?? "");
          setContext7Key(v.context7ApiKey ?? "");
          setSaucenaoKey(v.saucenaoApiKey ?? "");
          setGoogleVisionKey(v.googleVisionApiKey ?? "");
          setDeepseekToolsKey(v.deepseekToolsApiKey ?? "");
          setDeepseekToolsUrl(v.deepseekToolsBaseUrl ?? "");
          setSnippetMaxChars(String(v.snippetMaxChars ?? 600));
          setSnippetBudgetChars(String(v.snippetBudgetChars ?? 6000));
          setDeepseekToolsMinScore(String(v.deepseekToolsMinScore ?? 0));
          setYoucomKey(v.youcomApiKey ?? "");
          setBaiduKey(v.baiduApiKey ?? "");
          setKimiKey(v.kimiApiKey ?? "");
          setAliyunKey(v.aliyunApiKey ?? "");
          setDoubaoKey(v.doubaoApiKey ?? "");
          setZhihuKey(v.zhihuApiKey ?? "");
          setTinyfishKey(v.tinyfishApiKey ?? "");
          setJinaKey(v.jinaApiKey ?? "");
          setSearxngToken(v.searxngBearerToken ?? "");
          setDegoogKey(v.degoogApiKey ?? "");
          // 空数组是合法值（用户把平台全部取消勾选），不能当成「没配置」
          // 退回默认清单——否则重开设置页又显示全选，再保存一次就把用户
          // 关掉的平台全写回去。只有非数组才用默认值。
          setPlatforms(Array.isArray(v.platforms) ? v.platforms : ["github", "v2ex", "bilibili", "reddit", "hn", "stackoverflow", "wikipedia", "npm", "youtube", "vimeo", "juejin", "douban", "qiita", "x"]);
          setCacheTtl(v.cacheTtl === undefined ? 5 : Math.min(Math.max(Number(v.cacheTtl) ?? 5, 0), 5));
          setFetchCacheTtl(v.fetchCacheTtl === undefined ? 0 : Math.min(Math.max(Number(v.fetchCacheTtl) ?? 0, 0), 5));
          // 两组档位是独立设置；旧配置（没有 singleTier / multiTier）在这里迁移。
          const rawProvider = typeof v.provider === "string" ? v.provider.trim() : "";
          const loadedProfileRaw = normalizeSearchProfile(v.searchProfile);
          const loadedBudgetMs = normalizeSearchBudgetMs(v.searchBudgetMs);
          const loadedMaxEngines = v.multiMaxEngines === undefined ? 0 : Math.max(Number(v.multiMaxEngines) ?? 0, 0);
          const loadedMinSources = v.multiMinSources === undefined ? 0 : Math.max(Number(v.multiMinSources) ?? 0, 0);
          const loadedTierRaw = SEARCH_TIERS[loadedProfileRaw] ?? SEARCH_TIERS.off;
          const hasTierOverride =
            (loadedBudgetMs > 0 && loadedBudgetMs !== loadedTierRaw.budgetMs)
            || (loadedMaxEngines > 0 && loadedMaxEngines !== loadedTierRaw.maxEngines)
            || (loadedMinSources > 0 && loadedMinSources !== loadedTierRaw.minSources);
          const hasStoredSplit =
            (typeof v.singleTier === "string" && v.singleTier.trim() !== "")
            || (typeof v.multiTier === "string" && v.multiTier.trim() !== "");
          let nextProvider = v.provider || effective || "bing";
          let nextSingle = "normal";
          let nextMultiTier = "unlimited";
          if (hasStoredSplit) {
            nextSingle = normalizeSingleTier(v.singleTier);
            nextMultiTier = normalizeMultiTier(v.multiTier);
          } else if (rawProvider === "multi") {
            if (loadedProfileRaw === "fast") {
              // Legacy Multi + Fast actually routed single-engine auto; keep that behavior under Auto.
              nextProvider = "auto";
              nextSingle = "fast";
              nextMultiTier = "unlimited";
            } else {
              nextSingle = "normal";
              nextMultiTier = (v.searchProfileCustom === true || hasTierOverride)
                ? "custom"
                : loadedProfileRaw === "balanced"
                  ? "balanced"
                  : loadedProfileRaw === "deep"
                    ? "deep"
                    : "unlimited";
            }
          } else if (loadedProfileRaw === "balanced" || loadedProfileRaw === "deep") {
            if (rawProvider === "" || rawProvider === "auto") {
              nextProvider = "multi"; // preserve legacy profile-driven multi routing
              nextSingle = "normal";
              nextMultiTier = (v.searchProfileCustom === true || hasTierOverride) ? "custom" : loadedProfileRaw;
            } else {
              // A pinned specific engine always stayed single with the old profile.
              nextSingle = "normal";
              nextMultiTier = "unlimited";
            }
          } else if (loadedProfileRaw === "fast") {
            nextSingle = "fast";
            nextMultiTier = "unlimited";
          } else {
            nextSingle = "normal";
            nextMultiTier = "unlimited";
          }
          const nextMultiBaseId = nextMultiTier === "balanced" ? "balanced" : nextMultiTier === "deep" ? "deep" : "off";
          const nextMultiTierDef = SEARCH_TIERS[nextMultiBaseId] ?? SEARCH_TIERS.off;
          const nextMultiCustom = nextMultiTier === "custom";
          if (nextProvider !== (v.provider || effective || "bing")) setProvider(nextProvider);
          setSingleTier(nextSingle);
          setMultiTier(nextMultiTier);
          setQuotaKeyFailover(v.quotaKeyFailover !== false);
          setFailoverSaved(v.quotaKeyFailover !== false);
          setSearchBudgetSec(budgetMsToSeconds(nextMultiCustom ? loadedBudgetMs : nextMultiTierDef.budgetMs));
          setEngineTimeoutSec(budgetMsToSeconds(normalizeEngineTimeoutMs(v.engineTimeoutMs)));
          const loadedHedgeMs = normalizeHedgeDelayMs(v.hedgeDelayMs);
          setHedgeEnabled(loadedHedgeMs > 0);
          setHedgeDelaySec(loadedHedgeMs > 0 ? budgetMsToSeconds(loadedHedgeMs) : String(HEDGE_DELAY_DEFAULT_MS / 1000));
          setMaxSearchesPerTurn(v.maxSearchesPerTurn === undefined ? 0 : Math.min(Math.max(Math.floor(Number(v.maxSearchesPerTurn) || 0), 0), TURN_BUDGET_LIMITS.MAX_SEARCHES));
          setMaxFetchesPerTurn(v.maxFetchesPerTurn === undefined ? 4 : Math.min(Math.max(Math.floor(Number(v.maxFetchesPerTurn) || 0), 0), TURN_BUDGET_LIMITS.MAX_FETCHES));
          setMaxCharsPerTurn(v.maxCharsPerTurn === undefined ? 24000 : Math.min(Math.max(Math.floor(Number(v.maxCharsPerTurn) || 0), 0), TURN_BUDGET_LIMITS.MAX_CHARS));
          setMultiMaxEngines(nextMultiCustom ? loadedMaxEngines : nextMultiTierDef.maxEngines);
          setMultiMinSources(nextMultiCustom ? loadedMinSources : nextMultiTierDef.minSources);
          setMultiMaxResults(normalizeMultiMaxResults(v.multiMaxResults));
          // secrets 字段标记哪些 key 已配置（值被脱敏，仅显示"已配置"）
          const configured = {};
          for (const secret of view.secrets ?? []) {
            if (secret.set) {
              const path = secret.path.join(".");
              if (path === "anysearchApiKey") configured.anysearch = true;
              if (path === "exaApiKey") configured.exa = true;
              if (path === "tavilyApiKey") configured.tavily = true;
              if (path === "keenableApiKey") configured.keenable = true;
              if (path === "firecrawlApiKey") configured.firecrawl = true;
              if (path === "parallelApiKey") configured.parallel = true;
              if (path === "braveApiKey") configured.brave = true;
              if (path === "zhipuApiKey") configured.zhipu = true;
            if (path === "zhipuCodingApiKey") configured.zhipuCoding = true;
            if (path === "kimiGlobalApiKey") configured.kimiGlobal = true;
            if (path === "stepfunApiKey") configured.stepfun = true;
            if (path === "stepfunPlanApiKey") configured.stepfunPlan = true;
            if (path === "minimaxPlanApiKey") configured.minimaxPlan = true;
              if (path === "perplexityApiKey") configured.perplexity = true;
              if (path === "deepseekApiKey") configured.deepseek = true;
              if (path === "serpbaseApiKey") configured.serpbase = true;
              if (path === "serperApiKey") configured.serper = true;
              if (path === "serplyApiKey") configured.serply = true;
              if (path === "outcrawlApiKey") configured.outcrawl = true;
              if (path === "youcomApiKey") configured.youcom = true;
              if (path === "baiduApiKey") configured.baidu = true;
              if (path === "kimiApiKey") configured.kimi = true;
              if (path === "aliyunApiKey") configured.aliyun = true;
              if (path === "doubaoApiKey") configured.doubao = true;
              if (path === "zhihuApiKey") configured.zhihu = true;
              if (path === "tinyfishApiKey") configured.tinyfish = true;
              if (path === "jinaApiKey") configured.jina = true;
              if (path === "searxngBearerToken") configured.searxng = true;
              if (path === "degoogApiKey") configured.degoog = true;
              if (path === "googleCseApiKey") configured.google = true;
              if (path === "metasoApiKey") configured.metaso = true;
              if (path === "yandexApiKey") configured.yandex = true;
              if (path === "yuanbaoApiKey") configured.yuanbao = true;
              if (path === "specstreamApiKey") configured.specstream = true;
              if (path === "taplineApiKey") configured.tapline = true;
              if (path === "searchapiApiKey") configured.searchapi = true;
              if (path === "serpapiApiKey") configured.serpapi = true;
              if (path === "openalexApiKey") configured.openalex = true;
              if (path === "semanticScholarApiKey") configured.semanticScholar = true;
              if (path === "context7ApiKey") configured.context7 = true;
              if (path === "saucenaoApiKey") configured.saucenao = true;
              if (path === "googleVisionApiKey") configured.googleVision = true;
              if (path === "deepseekToolsApiKey") configured.deepseek = true;
            }
          }
          setKeysConfigured(configured);
          // key 存储位置（默认凭据中心）
          setKeyStorage(v.keyStorage === "settings" ? "settings" : "credentials");
          // 下一次渲染结束后把种子状态快照成保存基线（见 baselineOps 的注释）。
          baselinePending.current = true;
          setState({ status: "ready", writable: result.value.writable });
          // 查询凭据中心里各 key 的配置状态
          try {
            const cred = await bridgeCredentialsStatus();
            if (cred.ok) {
              const cc = {};
              const map = { anysearchApiKey: "anysearch", exaApiKey: "exa", tavilyApiKey: "tavily", keenableApiKey: "keenable", firecrawlApiKey: "firecrawl", parallelApiKey: "parallel", braveApiKey: "brave", zhipuApiKey: "zhipu", zhipuCodingApiKey: "zhipuCoding", kimiGlobalApiKey: "kimiGlobal", stepfunApiKey: "stepfun", stepfunPlanApiKey: "stepfunPlan", minimaxPlanApiKey: "minimaxPlan", perplexityApiKey: "perplexity", deepseekApiKey: "deepseek", serpbaseApiKey: "serpbase", serperApiKey: "serper", serplyApiKey: "serply", outcrawlApiKey: "outcrawl", specstreamApiKey: "specstream", taplineApiKey: "tapline", searchapiApiKey: "searchapi", serpapiApiKey: "serpapi", openalexApiKey: "openalex", semanticScholarApiKey: "semanticScholar", context7ApiKey: "context7", saucenaoApiKey: "saucenao", googleVisionApiKey: "googleVision", youcomApiKey: "youcom", degoogApiKey: "degoog", googleCseApiKey: "google", metasoApiKey: "metaso", yandexApiKey: "yandex", yuanbaoApiKey: "yuanbao", deepseekToolsApiKey: "deepseek", deepseekFetchApiKey: "deepseekFetch", baiduApiKey: "baidu", kimiApiKey: "kimi", aliyunApiKey: "aliyun", doubaoApiKey: "doubao", zhihuApiKey: "zhihu", tinyfishApiKey: "tinyfish", jinaApiKey: "jina", searxngBearerToken: "searxng" };
              for (const [k, v] of Object.entries(cred.value.configured ?? {})) {
                if (map[k]) cc[map[k]] = Boolean(cc[map[k]] || v);
              }
              setCredConfigured(cc);
            }
          } catch {}
        } else {
          setState({ status: "unavailable", reason: "describe response lacks namespace " + NS });
        }
      } else {
        const message = String((result && (result.message || result.error)) || "unknown error");
        setState({ status: "unavailable", reason: "describe request failed: " + message });
      }
    } catch (error) {
      setState({ status: "unavailable", reason: "describe request threw: " + String((error && error.message) || error) });
    }
  }, []);

  // 扩展包清单与 describe 分开取：describe 只回安装过的引擎，
  // 可安装清单在服务端白名单里，两个都要才知道「还能装什么」。
  const loadExtensions = react.useCallback(async () => {
    try {
      const result = await bridgeExtensions();
      if (!result || !result.ok) {
        // 读不到 ≠ 没装。把原因留下来，别让空列表冒充事实。
        extensionsReadyRef.current = false;
        setExtensions((prev) => ({
          ...prev,
          status: "failed",
          error: String((result && (result.message || result.error)) || "extensions unavailable"),
        }));
        return false;
      }
      const value = result.value ?? {};
      const installed = Array.isArray(value.installed) ? value.installed : [];
      // 外部引擎进入运行时目录：id / 名字 / 官网。之后下拉、语言池、回退链都用它。
      setExternalEngines(installed.map((engine) => ({
        id: engine.id,
        label: engine.label?.zh ?? engine.label?.en ?? engine.id,
        labelEn: engine.label?.en ?? engine.label?.zh ?? engine.id,
        badge: "EXT",
        explicitOnly: engine.explicitOnly === true,
        requiresKey: Array.isArray(engine.requiresKey) ? engine.requiresKey : [],
        link: typeof engine.link === "string" ? engine.link : null,
      })));
      extensionsReadyRef.current = true;
      setExtensions({
        status: "ready",
        error: "",
        installed,
        failures: Array.isArray(value.failures) ? value.failures : [],
        researchInstalled: Array.isArray(value.researchInstalled) ? value.researchInstalled : [],
        researchFailures: Array.isArray(value.researchFailures) ? value.researchFailures : [],
        installable: Array.isArray(value.installable) ? value.installable : [],
        canInstall: value.canInstall === true,
        installProfile: typeof value.installProfile === "string" ? value.installProfile : null,
        keysConfigured: value.keysConfigured && typeof value.keysConfigured === "object" ? value.keysConfigured : {},
        credentialsAvailable: value.credentialsAvailable === true,
      });
      return true;
    } catch (error) {
      extensionsReadyRef.current = false;
      setExtensions((prev) => ({
        ...prev,
        status: "failed",
        error: String((error && error.message) || error),
      }));
      return false;
    }
  }, []);

  const installExtension = async (packageName) => {
    setInstallJobs((prev) => ({ ...prev, [packageName]: { stage: "resolution", imported: 0, message: "", verb: "install" } }));
    // 安装可能跑一两分钟：轮询只负责显示走到哪一步，
    // 真正的结果由 extensions-install 那一个请求返回。
    let polling = true;
    const poll = async () => {
      while (polling) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (!polling) return;
        try {
          const status = await bridgeExtensionsProgress(packageName);
          if (status && status.ok && status.value) {
            setInstallJobs((prev) => ({ ...prev, [packageName]: { ...prev[packageName], ...status.value } }));
          }
        } catch {}
      }
    };
    poll();
    try {
      const result = await bridgeExtensionsInstall(packageName);
      polling = false;
      if (result && result.ok) {
        // 装完后这一行会立刻从「可安装」消失、进「已安装」。留下的 done 状态
        // 会被两行同时误读（重装后「已安装」行显示成「已卸载」），所以清掉，
        // 只用一句短暂的提示报完成。
        setInstallJobs((prev) => {
          const next = { ...prev };
          delete next[packageName];
          return next;
        });
        // 装完服务端已经重扫；这里重新读一遍，把新引擎与白名单一起刷新。
        invalidateSettingsCache();
        // 先刷新外部引擎列表：load() 里的 normalizeFallbackOrder 靠它拼清单，
        // 反过来读的话新装的引擎不会出现在回退链里。
        await loadExtensions();
        await load();
      } else {
        setInstallJobs((prev) => ({
          ...prev,
          [packageName]: { stage: "failed", imported: 0, message: (result && result.message) || "install failed" },
        }));
      }
    } catch (error) {
      polling = false;
      setInstallJobs((prev) => ({
        ...prev,
        [packageName]: { stage: "failed", imported: 0, message: String((error && error.message) || error) },
      }));
    }
  };

  const updateExtension = async (packageName) => {
    setInstallJobs((prev) => ({ ...prev, [packageName]: { stage: "resolution", imported: 0, message: "", verb: "update" } }));
    let polling = true;
    const poll = async () => {
      while (polling) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (!polling) return;
        try {
          const status = await bridgeExtensionsProgress(packageName);
          if (status && status.ok && status.value) {
            setInstallJobs((prev) => ({ ...prev, [packageName]: { ...prev[packageName], ...status.value, verb: prev[packageName]?.verb ?? "update" } }));
          }
        } catch {}
      }
    };
    poll();
    try {
      const result = await bridgeExtensionsUpdate(packageName);
      polling = false;
      if (result && result.ok) {
        setInstallJobs((prev) => {
          const next = { ...prev };
          delete next[packageName];
          return next;
        });
        setExtensionUpdates((prev) => {
          const existing = prev[packageName];
          if (!existing) return prev;
          const installedVersion = existing.latest || existing.current || "";
          return {
            ...prev,
            [packageName]: {
              ...existing,
              current: installedVersion,
              latest: existing.latest || "",
              hasUpdate: false,
            },
          };
        });
        invalidateSettingsCache();
        await loadExtensions();
        await load();
      } else {
        setInstallJobs((prev) => ({
          ...prev,
          [packageName]: { stage: "failed", imported: 0, message: (result && result.message) || "update failed", verb: "update" },
        }));
      }
    } catch (error) {
      polling = false;
      setInstallJobs((prev) => ({
        ...prev,
        [packageName]: { stage: "failed", imported: 0, message: String((error && error.message) || error), verb: "update" },
      }));
    }
  };

  // 卸载一个扩展包。与安装共用同一份 job 状态，界面复用同一条进度行。
  //
  // 二次确认：卸载会让这个引擎立刻从搜索链、语言池和工具 schema 里消失，
  // 撤销不回来——重装要走一次 pnpm add。
  const removeExtension = async (packageName, research = false) => {
    const confirmed = await confirmDialog({
      title: t.extRemoveTitle,
      message: research ? t.extRemoveConfirmResearch(packageName) : t.extRemoveConfirm(packageName),
      confirmText: t.extRemoveBtn,
      cancelText: t.dialogCancel,
      tone: "danger",
    });
    if (!confirmed) return;
    setInstallJobs((prev) => ({ ...prev, [packageName]: { stage: "resolution", imported: 0, message: "", verb: "remove" } }));
    try {
      const result = await bridgeExtensionsRemove(packageName);
      if (result && result.ok) {
        // 卸载成功后这条 job 已经没有意义：引擎从 installed 消失、回到
        // installable，留下的 done 状态会让新出现的「安装」行一直显示
        // 「已卸载，正在重新加载引擎…」。删掉它。
        setInstallJobs((prev) => {
          const next = { ...prev };
          delete next[packageName];
          return next;
        });
        setExtensionUpdates((prev) => {
          if (!prev[packageName]) return prev;
          const next = { ...prev };
          delete next[packageName];
          return next;
        });
        // 服务端已经重扫；这里把设置和扩展清单一起刷新，
        // 消失的引擎也就离开了白名单与回退链。
        invalidateSettingsCache();
        await loadExtensions();
        await load();
      } else {
        setInstallJobs((prev) => ({
          ...prev,
          [packageName]: { stage: "failed", imported: 0, message: (result && result.message) || "remove failed" },
        }));
      }
    } catch (error) {
      setInstallJobs((prev) => ({
        ...prev,
        [packageName]: { stage: "failed", imported: 0, message: String((error && error.message) || error) },
      }));
    }
  };

  react.useEffect(() => {
    // Wait for both describe and the extension roster before calling load() so
    // cold-start mounting never filters installed extension engines out (#261).
    let active = true;
    const init = async () => {
      const [settingsResult] = await Promise.all([
        readSettingsOnce().catch(() => null),
        loadExtensions().catch(() => false),
      ]);
      if (!active) return;
      if (settingsResult && settingsResult.ok) await load(settingsResult);
      else await load();
    };
    void init();
    return () => {
      active = false;
    };
  }, [load, loadExtensions]);

  const select = (value) => {
    setProvider(value);
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };

  // key 存储分流：凭据中心（默认）走 credentials-set；设置页走 settings mutate（兼容）
  const keyFields = [
    ["anysearchApiKey", anysearchKey],
    ["exaApiKey", exaKey],
    ["tavilyApiKey", tavilyKey],
    ["keenableApiKey", keenableKey],
    ["firecrawlApiKey", firecrawlKey],
    ["parallelApiKey", parallelKey],
    ["braveApiKey", braveKey],
    ["zhipuApiKey", zhipuKey],
    ["zhipuCodingApiKey", zhipuCodingKey],
    ["kimiGlobalApiKey", kimiGlobalKey],
    ["stepfunApiKey", stepfunKey],
    ["stepfunPlanApiKey", stepfunPlanKey],
    ["minimaxPlanApiKey", minimaxPlanKey],
    ["perplexityApiKey", perplexityKey],
    ["deepseekApiKey", deepseekKey],
    ["deepseekToolsApiKey", deepseekToolsKey],
    ["deepseekFetchApiKey", deepseekFetchKey],
    ["serpbaseApiKey", serpbaseKey],
    ["serperApiKey", serperKey],
    ["serplyApiKey", serplyKey],
    ["outcrawlApiKey", outcrawlKey],
    ["googleCseApiKey", googleKey],
    ["metasoApiKey", metasoKey],
    ["yandexApiKey", yandexKey],
    ["yuanbaoApiKey", yuanbaoKey],
    ["specstreamApiKey", specstreamKey],
    ["taplineApiKey", taplineKey],
    ["searchapiApiKey", searchapiKey],
    ["serpapiApiKey", serpapiKey],
    ["openalexApiKey", openalexKey],
    ["semanticScholarApiKey", semanticScholarKey],
    ["context7ApiKey", context7Key],
    ["saucenaoApiKey", saucenaoKey],
    ["googleVisionApiKey", googleVisionKey],
    ["youcomApiKey", youcomKey],
    ["baiduApiKey", baiduKey],
    ["kimiApiKey", kimiKey],
    ["aliyunApiKey", aliyunKey],
    ["doubaoApiKey", doubaoKey],
    ["zhihuApiKey", zhihuKey],
    ["tinyfishApiKey", tinyfishKey],
    ["jinaApiKey", jinaKey],
    ["searxngBearerToken", searxngToken],
    ["degoogApiKey", degoogKey],
  ];
  // 保存要写出的全部 op。基线快照和实际保存共用这一份，避免两处漂移。
  const buildSaveOps = () => {
    const ops = [{ op: "set", path: ["provider"], value: provider }];
    ops.push({ op: "set", path: ["sidebarEntry"], value: sidebarEntry !== false });
    ops.push({ op: "set", path: ["slashCommands"], value: slashCommands !== false });
    ops.push({ op: "set", path: ["composerSwitcher"], value: composerSwitcher !== false });
    ops.push({ op: "set", path: ["keylessFirst"], value: keylessFirst === true });
    ops.push({ op: "set", path: ["engineAccessPolicy"], value: normalizeEngineAccessPolicy(engineAccessPolicy) });
    ops.push({ op: "set", path: ["activityPanel"], value: activityPanel !== false });
    ops.push({ op: "set", path: ["activityPersist"], value: activityPersist !== false && activityPanel !== false });
    // 白名单是唯一启用来源：关闭「只使用勾选的引擎」时也写出一份完整名单，
    // 让之后新增的引擎保持未启用，而不是回头依赖黑名单。
    ops.push({ op: "set", path: ["disabledEngines"], value: [] });
    const listOpts = { preserveUnknown: extensions.status !== "ready" };
    ops.push({ op: "set", path: ["allowedEngines"], value: allowedEngines });
    ops.push({ op: "set", path: ["fallbackOrder"], value: normalizeFallbackOrder(fallbackOrder, listOpts) });
    ops.push({ op: "set", path: ["chainEnabled"], value: normalizeChainEnabled(chainEnabled, listOpts) });
    ops.push({ op: "set", path: ["poolPolicy"], value: normalizePoolPolicy(poolPolicy) });
    ops.push({ op: "set", path: ["engineRotation"], value: engineRotation === true });
    ops.push({ op: "set", path: ["zhPool"], value: normalizePoolIds(zhPool, DEFAULT_ZH_POOL, listOpts) });
    ops.push({ op: "set", path: ["enPool"], value: normalizePoolIds(enPool, DEFAULT_EN_POOL, listOpts) });
    ops.push({ op: "set", path: ["customPools"], value: normalizeCustomPools(customPools) });
    ops.push({ op: "set", path: ["fallbackOn"], value: normalizeFallbackOn(fallbackOn) });
    ops.push({ op: "set", path: ["quotaKeyFailover"], value: quotaKeyFailover !== false });
    ops.push({ op: "set", path: ["blockedDomains"], value: parseBlockedDomains(blockedDomains).domains });
    ops.push({
      op: "set",
      path: ["sessionEnginePolicy"],
      value: {
        scheduled: { disabledEngines: [...sessionScheduledDisabled] },
        rules: sessionPolicyRules.map((rule) => ({
          enabled: rule.enabled !== false,
          sessionId: String(rule.sessionId ?? "").trim(),
          cwd: String(rule.cwd ?? "").trim(),
          agentPreset: String(rule.agentPreset ?? "").trim(),
          disabledEngines: [...rule.disabledEngines],
        })),
      },
    });
    ops.push({ op: "set", path: ["uiLang"], value: uiLang });
    ops.push({ op: "set", path: ["promptStatePages"], value: promptStatePages });
    ops.push({ op: "set", path: ["promptStateIndex"], value: Math.max(0, Math.min(promptStateIndex, PROMPT_PAGE_COUNT - 1 + promptStatePages.length)) });
    ops.push({ op: "set", path: ["promptToolsLang"], value: promptToolsLang });
    ops.push({ op: "set", path: ["promptConstraintsPages"], value: promptConstraintsPages });
    ops.push({ op: "set", path: ["promptConstraintsIndex"], value: Math.max(0, Math.min(promptConstraintsIndex, PROMPT_PAGE_COUNT - 1 + promptConstraintsPages.length)) });
    ops.push({ op: "set", path: ["promptDisplayPages"], value: promptDisplayPages });
    ops.push({ op: "set", path: ["promptDisplayIndex"], value: Math.max(0, Math.min(promptDisplayIndex, PROMPT_PAGE_COUNT - 1 + promptDisplayPages.length)) });
    ops.push({ op: "set", path: ["disabledTools"], value: disabledTools });
    ops.push({ op: "set", path: ["toolbox"], value: toolbox === true });
    ops.push({ op: "set", path: ["enginePromptMode"], value: normalizeEnginePromptMode(enginePromptMode) });
    ops.push({
      op: "set",
      path: ["deepResearchTimeoutSec"],
      value: (() => {
        const n = Number(deepResearchTimeoutMin);
        if (!Number.isFinite(n)) return 3600;
        if (n <= 0) return 0;
        return Math.min(Math.max(Math.round(n * 60), 60), 86400);
      })(),
    });
    ops.push({
      op: "set",
      path: ["deepResearchSubagents"],
      value: (() => {
        const n = Number(deepResearchSubagents);
        return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 0), 8) : 4;
      })(),
    });
    ops.push({ op: "set", path: ["deepResearchPromptPages"], value: deepResearchPromptPages });
    ops.push({ op: "set", path: ["deepResearchPromptIndex"], value: Math.max(0, Math.min(deepResearchPromptIndex, PROMPT_PAGE_COUNT - 1 + deepResearchPromptPages.length)) });
    ops.push({ op: "set", path: ["deepResearchReportDir"], value: deepResearchReportDir.trim() });
    ops.push({ op: "set", path: ["keyStorage"], value: keyStorage });
    ops.push({ op: "set", path: ["safeSearch"], value: safeSearch });
    ops.push({ op: "set", path: ["bingMarket"], value: bingMarket });
    ops.push({ op: "set", path: ["fetchProviderTakeover"], value: fetchProviderTakeover });
    ops.push({ op: "set", path: ["fetchProviderForce"], value: fetchProviderForce });
    ops.push({ op: "set", path: ["googleCseId"], value: googleCx.trim() });
    ops.push({ op: "set", path: ["metasoScope"], value: metasoScope === "document" || metasoScope === "scholar" ? metasoScope : "webpage" });
    ops.push({ op: "set", path: ["yandexFolderId"], value: yandexFolder.trim() });
    ops.push({ op: "set", path: ["yandexSearchType"], value: ["ru", "tr", "com", "kk", "be", "uz"].includes(yandexType) ? yandexType : "auto" });
    ops.push({ op: "set", path: ["yuanbaoMode"], value: yuanbaoMode === "1" || yuanbaoMode === "2" ? Number(yuanbaoMode) : 0 });
    ops.push({ op: "set", path: ["yuanbaoSite"], value: yuanbaoSite.trim() });
    ops.push({ op: "set", path: ["deepseekToolsBaseUrl"], value: deepseekToolsUrl.trim() });
    ops.push({ op: "set", path: ["tavilyBaseUrl"], value: tavilyUrl.trim() });
    ops.push({ op: "set", path: ["perplexityBaseUrl"], value: perplexityUrl.trim() });
    ops.push({ op: "set", path: ["perplexityModel"], value: perplexityModel.trim() });
    ops.push({ op: "set", path: ["zhipuSearchEngine"], value: ["search_std", "search_pro", "search_pro_sogou", "search_pro_quark"].includes(zhipuEngine) ? zhipuEngine : "search_std" });
    ops.push({ op: "set", path: ["zhipuCodingRegion"], value: zhipuCodingRegion === "global" ? "global" : "cn" });
    ops.push({ op: "set", path: ["stepfunCategory"], value: ["programming", "research", "gov", "business"].includes(stepfunCategory) ? stepfunCategory : "" });
    ops.push({ op: "set", path: ["minimaxPlanRegion"], value: minimaxPlanRegion === "global" ? "global" : "cn" });
    ops.push({
      op: "set",
      path: ["snippetMaxChars"],
      value: Number.isFinite(Number(snippetMaxChars)) ? Math.max(0, Math.floor(Number(snippetMaxChars))) : 600,
    });
    ops.push({
      op: "set",
      path: ["snippetBudgetChars"],
      value: Number.isFinite(Number(snippetBudgetChars)) ? Math.max(0, Math.floor(Number(snippetBudgetChars))) : 0,
    });
    ops.push({
      op: "set",
      path: ["deepseekToolsMinScore"],
      // 官方评分范围 0~3；越界的输入按边界归一，别让手滑输入把整批结果滤光。
      value: Number.isFinite(Number(deepseekToolsMinScore))
        ? Math.min(3, Math.max(0, Number(deepseekToolsMinScore)))
        : 0,
    });
    ops.push({ op: "set", path: ["browserFetch"], value: browserFetch });
    ops.push({ op: "set", path: ["browserPath"], value: String(browserPath ?? "").trim() });
    ops.push({ op: "set", path: ["browserBackend"], value: ["", "chromium", "moli"].includes(browserBackend) ? browserBackend : "" });
    ops.push({ op: "set", path: ["browserProxy"], value: ["system", "direct", "follow"].includes(browserProxy) ? browserProxy : "system" });
    ops.push({ op: "set", path: ["extract"], value: ["off", "simple", "cli"].includes(extract) ? extract : "off" });
    ops.push({ op: "set", path: ["extractCommand"], value: String(extractCommand ?? "").trim() });
    ops.push({
      op: "set",
      path: ["extractArgs"],
      value: String(extractArgs ?? "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0),
    });
    ops.push({ op: "set", path: ["searchProxy"], value: String(searchProxy ?? "").trim() });
    ops.push({ op: "set", path: ["fetchProxy"], value: String(fetchProxy ?? "").trim() });
    ops.push({ op: "set", path: ["fetchUsesSearchProxy"], value: fetchUsesSearchProxy === true });
    ops.push({ op: "set", path: ["githubPrefix"], value: String(githubPrefix ?? "").trim() });
    ops.push({ op: "set", path: ["deepseekFetchBaseUrl"], value: deepseekFetchUrl.trim() });
    ops.push({
      op: "set",
      path: ["allowFakeIpCidrs"],
      value: [...new Set(String(allowFakeIpCidrs ?? "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))],
    });
    ops.push({ op: "set", path: ["fetchPrefer"], value: fetchPrefer === "firecrawl" ? "firecrawl" : "exa" });
    ops.push({ op: "set", path: ["fetchProTier"], value: fetchProTier === "afterBrowser" || fetchProTier === "beforeExa" ? fetchProTier : "off" });
    ops.push({ op: "set", path: ["parallelFetch"], value: parallelFetch });
    if (keyStorage !== "credentials") {
      // settings 模式：key 写入当前 profile 的插件条目 config（cordis.patch.yml）
      for (const [field, value] of keyFields) {
        if (value.trim()) ops.push({ op: "set", path: [field], value: value.trim() });
      }
    }
    ops.push({ op: "set", path: ["platforms"], value: platforms });
    ops.push({ op: "set", path: ["cacheTtl"], value: Math.min(Math.max(Number(cacheTtl) ?? 5, 0), 5) });
    ops.push({ op: "set", path: ["fetchCacheTtl"], value: Math.min(Math.max(Number(fetchCacheTtl) ?? 0, 0), 5) });
    const saveSingleTier = normalizeSingleTier(singleTier);
    const saveMultiTier = normalizeMultiTier(multiTier);
    const saveCustom = saveMultiTier === "custom";
    const legacyProfile = provider === "multi"
      ? (saveMultiTier === "balanced" ? "balanced" : saveMultiTier === "deep" ? "deep" : "off")
      : (saveSingleTier === "fast" ? "fast" : "off");
    ops.push({ op: "set", path: ["singleTier"], value: saveSingleTier });
    ops.push({ op: "set", path: ["multiTier"], value: saveMultiTier });
    ops.push({ op: "set", path: ["searchProfile"], value: legacyProfile });
    ops.push({ op: "set", path: ["searchProfileCustom"], value: saveCustom });
    ops.push({
      op: "set",
      path: ["searchBudgetMs"],
      value: (() => {
        if (!saveCustom) return 0;
        const sec = Number(searchBudgetSec);
        if (!Number.isFinite(sec) || sec <= 0) return 0;
        return normalizeSearchBudgetMs(Math.round(sec * 1000));
      })(),
    });
    ops.push({
      op: "set",
      path: ["engineTimeoutMs"],
      value: (() => {
        const sec = Number(engineTimeoutSec);
        if (!Number.isFinite(sec) || sec <= 0) return 0;
        return normalizeEngineTimeoutMs(Math.round(sec * 1000));
      })(),
    });
    ops.push({
      op: "set",
      path: ["hedgeDelayMs"],
      value: (() => {
        if (!hedgeEnabled) return 0;
        const sec = Number(hedgeDelaySec);
        if (!Number.isFinite(sec) || sec <= 0) return HEDGE_DELAY_DEFAULT_MS;
        return normalizeHedgeDelayMs(Math.round(sec * 1000));
      })(),
    });
    ops.push({ op: "set", path: ["maxSearchesPerTurn"], value: Math.min(Math.max(Math.floor(Number(maxSearchesPerTurn) || 0), 0), TURN_BUDGET_LIMITS.MAX_SEARCHES) });
    ops.push({ op: "set", path: ["maxFetchesPerTurn"], value: Math.min(Math.max(Math.floor(Number(maxFetchesPerTurn) || 0), 0), TURN_BUDGET_LIMITS.MAX_FETCHES) });
    ops.push({ op: "set", path: ["maxCharsPerTurn"], value: Math.min(Math.max(Math.floor(Number(maxCharsPerTurn) || 0), 0), TURN_BUDGET_LIMITS.MAX_CHARS) });
    ops.push({ op: "set", path: ["multiMaxEngines"], value: saveCustom ? Math.max(Number(multiMaxEngines) ?? 0, 0) : 0 });
    ops.push({ op: "set", path: ["multiMinSources"], value: saveCustom ? Math.max(Number(multiMinSources) ?? 0, 0) : 0 });
    ops.push({ op: "set", path: ["multiMaxResults"], value: normalizeMultiMaxResults(multiMaxResults) });
    return ops;
  };

  // 先种子状态、后快照：这样基线里是「刚加载完会写出的值」，而不是原始文件值，
  // 默认值（provider 的自动回落等）不会被误判成用户改动。
  react.useEffect(() => {
    if (!baselinePending.current || state.status !== "ready") return;
    baselinePending.current = false;
    const snapshot = new Map();
    for (const op of buildSaveOps()) snapshot.set(op.path[0], op.value);
    baselineOps.current = snapshot;
  });

  const save = async () => {
    const badCustomPool = normalizeCustomPools(customPools).find((pool) => customPoolRuleError(pool) === "invalid-regex");
    if (badCustomPool) {
      setFailed(true);
      setSaveError(t.customPoolInvalidRegexSave(badCustomPool.name));
      return;
    }
    // 空白名单不是「全开」：状态没初始化好时宁可拒绝保存，也不能把 46 个引擎写回去。
    if (allowedEngines.length === 0) {
      setFailed(true);
      setSaveError(t.saveNoEngines);
      return;
    }
    setSaving(true);
    setFailed(false);
    setSaveError("");
    const errors = [];
    // 这次保存真正写进凭据中心的外部凭据名，成功后据此清草稿。
    const written = [];
    try {
      if (keyStorage === "credentials") {
        for (const [field, value] of keyFields) {
          if (!value.trim()) continue;
          const r = await bridgeCredentialsSet(field, value.trim());
          if (!r || !r.ok) {
            const code = (r && r.code) || "error";
            const msg = (r && r.message) || "";
            errors.push(`credentials-set ${field}: ${code}${msg ? " — " + msg : ""}`);
          }
        }
        // 外部引擎的凭据与内置的走同一条路由，只是名字来自包自己的声明。
        // 不硬编码：装了什么包，就写什么槽位。
        const externalNames = [...new Set(
          extensions.installed.flatMap((engine) => (Array.isArray(engine.requiresKey) ? engine.requiresKey : []))
        )];
        for (const name of externalNames) {
          const value = String(extKeyState[name]?.value ?? "").trim();
          if (value === "") continue;
          const r = await bridgeCredentialsSet(name, value);
          if (!r || !r.ok) {
            const code = (r && r.code) || "error";
            const msg = (r && r.message) || "";
            errors.push(`credentials-set ${name}: ${code}${msg ? " — " + msg : ""}`);
          } else {
            written.push(name);
          }
        }
      }
      // 只写改了值的字段：基线是加载完成时的 ops 快照。页面打开后配置被外部
      // 改过的字段，只要这里没动，就不会被内存里的旧值覆盖。
      const ops = buildSaveOps();
      const baseline = baselineOps.current;
      const changedOps = baseline === null
        ? ops
        : ops.filter((op) => !baseline.has(op.path[0]) || !sameSettingValue(op.value, baseline.get(op.path[0])));
      const result = changedOps.length > 0
        ? await bridgeMutate({ ns: NS, ops: changedOps })
        : null;
      if (result !== null && !result.ok) {
        const code = (result && result.code) || "error";
        const msg = (result && result.message) || "";
        errors.push(`mutate: ${code}${msg ? " — " + msg : ""}`);
      }
      if (result?.ok) adoptUiLang(uiLang);
      if (errors.length === 0) {
        setDirty(false);
        setFailoverSaved(quotaKeyFailover !== false);
        // 写进去的外部凭据草稿要清掉：留着的话，下次保存会把它再写一遍，
        // 「撤销」也就没有意义了。
        if (written.length > 0) {
          setExtKeyState((prev) => {
            const next = { ...prev };
            for (const name of written) delete next[name];
            return next;
          });
          // 重扫扩展，让状态点立刻反映刚写入的 key（保存前它是橙的）。
          await loadExtensions();
        }
        const savedProvider = result?.value?.value?.provider || provider || effectiveDefault;
        setProvider(savedProvider);
        notifyProviderChange(savedProvider);
        sidebarEntryController?.(sidebarEntry !== false);
        slashCommandsController?.(slashCommands !== false);
        composerSwitcherController?.(composerSwitcher !== false);
        activityPanelController?.(activityPanel !== false);
        setFailed(false);
        setSaveError("");
        invalidateSettingsCache();
        load();
      } else {
        const detail = errors.join("; ");
        setFailed(true);
        setSaveError(detail);
        console.error("[dsh-free-search] save failed:", detail);
      }
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      setFailed(true);
      setSaveError(`exception: ${msg}`);
      console.error("[dsh-free-search] save exception:", e);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    invalidateSettingsCache();
    load();
    // 外部凭据草稿也要清：撤销之后再按保存，不该把撤销掉的 key 写进去。
    setExtKeyState({});
    setDirty(false);
    setFailed(false);
    setSaveError("");
  };

  const runRestoreProvider = async () => {
    const confirmed = await confirmDialog({
      title: t.restoreTitle,
      message: t.restoreConfirm({
        cleanLocal: cleanLocalOnRestore,
        cleanKeys: cleanKeysOnRestore,
        cleanReports: cleanReportsOnRestore,
      }),
      confirmText: t.restoreBtn,
      cancelText: t.dialogCancel,
      tone: "danger",
    });
    if (!confirmed) return;
    setRestoreRunning(true);
    setRestoreMessage("");
    try {
      const result = await bridgeRestoreProvider({
        cleanLocalData: cleanLocalOnRestore,
        cleanApiKeys: cleanKeysOnRestore,
        cleanReports: cleanReportsOnRestore,
      });
      if (result.ok) {
        const parts = [result.value?.changed ? t.restoreOfficialDone : t.restoreOfficialNone];
        const pushSummary = (entry, done, partial, none) => {
          if (!entry) return;
          const removedCount = Array.isArray(entry.removed) ? entry.removed.length : 0;
          const failedList = Array.isArray(entry.failed) ? entry.failed : [];
          if (failedList.length > 0) {
            parts.push(partial(removedCount, failedList.map((item) => item.target).join(", ")));
          } else if (removedCount > 0) {
            parts.push(done(removedCount));
          } else {
            parts.push(none);
          }
        };
        pushSummary(result.value?.localData, t.restoreLocalDone, t.restoreLocalPartial, t.restoreLocalNone);
        pushSummary(result.value?.apiKeys, t.restoreKeysDone, t.restoreKeysPartial, t.restoreKeysNone);
        pushSummary(result.value?.reports, t.restoreReportsDone, t.restoreReportsPartial, t.restoreReportsNone);
        setRestoreMessage(parts.join(" "));
        const keysChanged = Array.isArray(result.value?.apiKeys?.removed) && result.value.apiKeys.removed.length > 0;
        if (result.value?.changed || keysChanged) {
          invalidateSettingsCache();
          load();
        }
      } else {
        setRestoreMessage(t.restoreOfficialFailed(result.message ?? "unknown"));
      }
    } catch (error) {
      setRestoreMessage(t.restoreOfficialFailed(error && error.message ? error.message : String(error)));
    } finally {
      setRestoreRunning(false);
    }
  };

  const runCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateInfo(null);
    setExtensionCheck(null);
    setFailed(false);
    setSaveError("");
    try {
      const result = await bridgeCheckUpdate();
      const extensionList = Array.isArray(result?.value?.extensions)
        ? result.value.extensions
        : Array.isArray(result?.extensions) ? result.extensions : null;
      const updateMap = {};
      for (const item of extensionList ?? []) {
        if (!item || typeof item.packageName !== "string") continue;
        updateMap[item.packageName] = {
          current: typeof item.current === "string" ? item.current : "",
          latest: typeof item.latest === "string" ? item.latest : "",
          hasUpdate: item.hasUpdate === true,
          publishedAt: typeof item.publishedAt === "string" ? item.publishedAt : "",
          cooldownUntil: typeof item.cooldownUntil === "string" ? item.cooldownUntil : "",
          cooling: item.cooling === true,
        };
      }
      setExtensionUpdates(updateMap);
      setExtensionCheck({ ok: extensionList !== null, checked: (extensionList ?? []).length });
      if (result.ok && result.value && typeof result.value.current === "string" && typeof result.value.latest === "string") {
        setUpdateInfo({ ok: true, ...result.value });
      } else {
        setUpdateInfo({ ok: false });
      }
    } catch {
      setExtensionUpdates({});
      setExtensionCheck({ ok: false, checked: 0 });
      setUpdateInfo({ ok: false });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const runUpdate = async () => {
    setUpgrading(true);
    setUpdateInfo(null);
    setFailed(false);
    setSaveError("");
    try {
      const response = await fetch(bridgeUrl("update"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const result = await response.json();
      if (result.ok) {
        const updatedExtensions = Array.isArray(result.value.extensions?.updated) ? result.value.extensions.updated : [];
        if (updatedExtensions.length > 0) {
          setExtensionUpdates((prev) => {
            const next = { ...prev };
            for (const packageName of updatedExtensions) delete next[packageName];
            return next;
          });
        }
        setUpdateInfo({
          ok: true,
          hasUpdate: false,
          upgraded: true,
          message: result.value.message,
          // #163: report the version that actually landed, not the registry's latest.
          installed: result.value.installed ?? result.value.latest,
          extensions: result.value.extensions ?? null,
        });
      } else {
        setUpdateInfo({
          ok: false,
          upgradeFailed: result.message ?? "upgrade failed",
          blocked: result.code === "upgrade-blocked",
        });
      }
    } catch {
      setUpdateInfo({ ok: false, upgradeFailed: "request failed" });
    } finally {
      setUpgrading(false);
    }
  };

  const runDoctor = async () => {
    setDoctorRunning(true);
    setDoctorText("");
    try {
      const result = await bridgeDoctor();
      setDoctorText(result.ok ? String(result.value.text ?? "") : t.diagnoseFailed(result.message ?? "unknown"));
    } catch (error) {
      setDoctorText(t.diagnoseFailed(error && error.message ? error.message : String(error)));
    } finally {
      setDoctorRunning(false);
    }
  };

  // 导出已脱敏的诊断文本（服务端隐藏本机路径并脱敏），用于提交 issue。
  const exportDiagnostics = async () => {
    if (exportingDiagnostics) return;
    setExportingDiagnostics(true);
    try {
      const result = await bridgeDiagnostics();
      if (!result || !result.ok) {
        setDoctorText(t.diagnoseFailed(result?.message ?? "unknown"));
        return;
      }
      const text = String(result.value?.text ?? "");
      setDoctorText(text);
      try {
        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `dsh-free-search-diagnostics-${PLUGIN_VERSION}.txt`;
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        // 宿主不允许下载时，诊断文本已显示在下方，可手动复制。
      }
    } catch (error) {
      setDoctorText(t.diagnoseFailed(error?.message ? error.message : String(error)));
    } finally {
      setExportingDiagnostics(false);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setTestResult(null);
    setFailed(false);
    setSaveError("");
    try {
      const result = await bridgeRawSearch({
        query: "DeepSeek Harness",
        maxResults: 2,
        engine: provider,
      });
      if (result.ok) {
        const sources = result.value.sources ?? [];
        setTestResult({
          ok: true,
          count: sources.length,
          engine: result.value.provider === "multi_search" ? "multi" : (result.value.provider || provider),
          content: result.value.content ?? "",
          sample: sources[0]?.title ?? "",
        });
      } else {
        setTestResult({ ok: false, error: result.message ?? "unknown error" });
      }
    } catch {
      setTestResult({ ok: false, error: "request failed" });
    } finally {
      setTesting(false);
    }
  };

  // 嵌入宿主插件详情页时，宿主的滚动容器（.pageBody）底部有 padding；sticky bottom:0
  // 会停在 padding 上方而不是视图最底部。读取滚动容器的 padding-bottom 并抵消它，
  // 独立页（.dshfs-page 内，padding-bottom 已归零）不受影响。
  react.useEffect(() => {
    if (!open || !pageMode || typeof window === "undefined") return undefined;
    const footer = footerRef.current;
    const body = bodyRef.current;
    if (!footer || !body) return undefined;
    const standalone = body.closest(".dshfs-page") !== null;
    const card = body.closest(".dshfs-card");
    const apply = () => {
      if (standalone) {
        footer.style.removeProperty("--dshfs-footer-bottom-offset");
        card?.style.removeProperty("--dshfs-card-bottom-offset");
        card?.style.removeProperty("--dshfs-page-min-height");
        return;
      }
      const scroller = findScrollParent(body);
      if (!scroller) {
        footer.style.removeProperty("--dshfs-footer-bottom-offset");
        card?.style.removeProperty("--dshfs-card-bottom-offset");
        card?.style.removeProperty("--dshfs-page-min-height");
        return;
      }
      const scrollerStyle = window.getComputedStyle(scroller);
      const padTop = Number.parseFloat(scrollerStyle.paddingTop) || 0;
      const pad = Number.parseFloat(scrollerStyle.paddingBottom) || 0;
      const available = Math.max(0, scroller.clientHeight - padTop - pad);
      card?.style.setProperty("--dshfs-page-min-height", available > 0 ? available + "px" : "0px");
      footer.style.setProperty("--dshfs-footer-bottom-offset", pad > 0 ? -pad + "px" : "0px");
      // 宿主滚动容器底部 padding 留在卡片之外：滚到底时卡片底边会停在 padding 上方，
      // sticky footer 受包含块限制无法贴到视口底。让卡片底部也吃掉这段 padding。
      card?.style.setProperty("--dshfs-card-bottom-offset", pad > 0 ? -pad + "px" : "0px");
    };
    apply();
    window.addEventListener("resize", apply);
    let observer = null;
    const scroller = findScrollParent(body);
    if (scroller && typeof ResizeObserver === "function") {
      observer = new ResizeObserver(() => apply());
      observer.observe(scroller);
    }
    return () => {
      window.removeEventListener("resize", apply);
      observer?.disconnect();
    };
  }, [open, pageMode, state.status]);

  // 一键回到顶部：动态定位当前实际滚动的容器（宿主面板或窗口）。
  const scrollToTop = () => {
    if (typeof window === "undefined") return;
    const scroller = findScrollParent(bodyRef.current);
    if (scroller) {
      if (typeof scroller.scrollTo === "function") scroller.scrollTo({ top: 0, behavior: "smooth" });
      else scroller.scrollTop = 0;
    } else if (typeof window.scrollTo === "function") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.scrollTop = 0;
    }
  };

  react.useEffect(() => {
    if (!open || typeof window === "undefined" || typeof document === "undefined") {
      setShowScrollTop(false);
      return undefined;
    }
    const sync = () => {
      const scroller = findScrollParent(bodyRef.current);
      const top = scroller
        ? scroller.scrollTop
        : (window.scrollY || document.documentElement?.scrollTop || 0);
      setShowScrollTop(top > 180);
    };
    sync();
    if (typeof document.addEventListener === "function") {
      document.addEventListener("scroll", sync, { capture: true, passive: true });
    }
    if (typeof window.addEventListener === "function") {
      window.addEventListener("resize", sync);
    }
    return () => {
      if (typeof document.removeEventListener === "function") {
        document.removeEventListener("scroll", sync, { capture: true });
      }
      if (typeof window.removeEventListener === "function") {
        window.removeEventListener("resize", sync);
      }
    };
  }, [open, pageMode, railActive, state.status]);

  // 分区跳转：切换 Tab 后按需把目标锚点滚入视野并聚焦。
  const scrollToSection = (section, _id = "", align = "start") => {
    if (!section || typeof window === "undefined") return;
    const scroller = findScrollParent(bodyRef.current);
    const current = scroller ? scroller.scrollTop : window.scrollY;
    const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const viewport = scroller ? scroller.clientHeight : window.innerHeight;
    const max = scroller
      ? Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      : Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const rect = section.getBoundingClientRect();
    const centerOffset = align === "center" ? Math.max(0, (viewport - rect.height) / 2) : 0;
    const raw = rect.top - scrollerTop + current - centerOffset;
    const target = Math.max(0, Math.min(max, Math.round(raw)));
    if (scroller) scroller.scrollTop = target;
    else window.scrollTo(0, target);
  };

  // 分区链接：地址栏出现 #/panel/dsh-free-search/<分区> 时切到对应 Tab（只读不写 URL）。
  react.useEffect(() => {
    if (!pageMode) return undefined;
    const apply = () => {
      const id = sectionIdFromHash();
      if (!id) return;
      const tab = tabOfSection(id);
      if (!tab) return;
      setRailActive(tab);
      if (tab === "engines" && (id === "image" || id === "data" || id === "engines")) {
        setEnginesSubTab(id === "engines" ? "web" : id);
      } else if (tab === "routing") {
        setRoutingSubTab(id === "pools" ? "pools" : "fallback");
        if (id && id !== tab) pendingJumpRef.current = { anchor: `dshfs-anchor-${id}`, align: id === "keyfailover" ? "center" : "start" };
      } else if (tab === "fetch" && (id === "fetch" || id === "performance")) {
        setFetchSubTab(id === "performance" ? "perf" : "chain");
        if (id === "performance") pendingJumpRef.current = { anchor: "dshfs-anchor-performance", align: "start" };
      } else if (id && id !== tab) {
        pendingJumpRef.current = { anchor: `dshfs-anchor-${id}`, align: id === "keyfailover" ? "center" : "start" };
      }
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [pageMode]);

  react.useEffect(() => {
    const job = pendingJumpRef.current;
    if (!job || typeof document === "undefined") return;
    pendingJumpRef.current = null;
    const target = job.engineId
      ? (bodyRef.current?.querySelector?.(`[data-dsh-engine-row="${job.engineId}"]`)
        ?? document.querySelector?.(`[data-dsh-engine-row="${job.engineId}"]`))
      : document.getElementById(job.anchor);
    if (target) scrollToSection(target, "", job.align || "start");
    const focusTarget = job.focusId
      ? document.getElementById(job.focusId)
      : (job.engineId ? target?.querySelector?.('textarea.dshfs-priorityKey:not(:disabled), input[type="password"]:not(:disabled)') : null);
    if (focusTarget && typeof focusTarget.focus === "function") {
      try { focusTarget.focus({ preventScroll: true }); } catch { focusTarget.focus(); }
    }
    if (job.highlight && job.engineId) {
      const targetId = job.engineId;
      setHighlightedEngine(targetId);
      if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        highlightTimerRef.current = null;
        setHighlightedEngine((cur) => (cur === targetId ? "" : cur));
      }, 2200);
    }
  }, [railActive, enginesSubTab, expandedEngine, fetchSubTab, routingSubTab]);

  react.useEffect(() => () => {
    if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
    if (poolWarnTimerRef.current !== null) clearTimeout(poolWarnTimerRef.current);
  }, []);

  const activeUiLocale = resolveUiLocale(uiLang, hostLanguage);
  const t = tt(activeUiLocale);
  const installableEngines = extensions.installable.filter((entry) => (entry.kind ?? "engine") !== "research");
  const installableResearch = extensions.installable.filter((entry) => entry.kind === "research");
  const researchInstalled = Array.isArray(extensions.researchInstalled) ? extensions.researchInstalled : [];
  // 扩展区只保留一份清单：已装/未装由按钮表达，不再分「已安装 / 可安装」两段。
  const extensionRows = [];
  const extensionPackages = new Set();
  const addExtensionRow = (entry, kind, installed) => {
    const packageName = typeof entry?.packageName === "string" ? entry.packageName : "";
    if (packageName === "" || extensionPackages.has(packageName)) return;
    extensionPackages.add(packageName);
    extensionRows.push({ ...entry, kind, installed });
  };
  extensions.installed.forEach((entry) => addExtensionRow(entry, "engine", true));
  researchInstalled.forEach((entry) => addExtensionRow(entry, "research", true));
  installableEngines.forEach((entry) => addExtensionRow(entry, "engine", false));
  installableResearch.forEach((entry) => addExtensionRow(entry, "research", false));
  const installedExtensionCount = extensionRows.filter((entry) => entry.installed).length;
  if (state.status === "loading") return react_jsx_runtime.jsx("div", { role: "status", children: t.loading });
  const ready = state.status === "ready";
  const tabLabels = {
    engines: t.tabEngines,
    prompt: t.tabPrompt,
    routing: t.tabRouting,
    behavior: t.tabBehavior,
    fetch: t.tabFetch,
    quota: t.tabQuota,
    extensions: t.tabExtensions,
  };
  const selectTab = (id) => {
    const tab = tabOfSection(id) || TAB_ITEMS[0].id;
    setRailActive(tab);
    if (typeof window !== "undefined") {
      const scroller = findScrollParent(bodyRef.current);
      if (scroller) scroller.scrollTop = 0;
    }
  };
  const openRoutingEngine = (engineId) => {
    if (!engineId) {
      selectTab("routing");
      return;
    }
    setFilter("fallback", "");
    pendingJumpRef.current = { engineId, align: "center", highlight: true };
    setRoutingSubTab("fallback");
    setRailActive("routing");
  };
  // #102：页 1/2/3 内置英/中/俄、页 4 起自定义；当前页即注入内容。
  // 每段三页内置：页 1 英文、页 2 中文、页 3 俄语；页 4 起是用户页。
  // Pages 1..N are the built-in language pages, the rest are the user's own.
  const PROMPT_PAGE_LANGS = PROMPT_BUILTIN_LANGS;
  const PROMPT_PAGE_COUNT = PROMPT_PAGE_LANGS.length;
  // 预览与服务端注入共用 lib/prompt_builder.js：字段传全，才能把 toolbox、
  // disabledTools、parallelFetch、engineAccessPolicy、poolPolicy 等差异也显示出来。
  const promptConfig = {
    provider,
    slashCommands,
    allowedEngines,
    fallbackOrder,
    chainEnabled,
    zhPool,
    enPool,
    poolPolicy,
    safeSearch,
    bingMarket,
    multiMaxResults,
    disabledTools,
    parallelFetch,
    engineAccessPolicy,
    toolbox,
    enginePromptMode,
  };
  const promptContext = {
    defaultProvider: effectiveDefault || "bing",
    externalIds: externalEngines.map((engine) => engine.id),
    externalExplicitOnly: externalEngines.filter((engine) => engine.explicitOnly === true).map((engine) => engine.id),
  };
  const blocksEn = buildBlocksForLang(promptConfig, "en", promptContext);
  const blocksZh = buildBlocksForLang(promptConfig, "zh", promptContext);
  const blocksZhTW = buildBlocksForLang(promptConfig, "zh-TW", promptContext);
  const blocksRu = buildBlocksForLang(promptConfig, "ru", promptContext);
  // 与服务端 toolLanguageOf 同一规则：显式 promptToolsLang > 界面语言 > zh（简体中文）。
  // 设置页要用同一个值预览，否则界面显示的和真正注入的不一样。
  // 界面语言取 resolveUiLocale(uiLang, hostLanguage)，"跟随应用"时用宿主 locale。
  const uiLangNow = resolveUiLocale(uiLang, hostLanguage);
  const uiId = localeId(uiLangNow);
  const toolsLang = ["zh", "zh-TW", "en", "ru"].includes(promptToolsLang)
    ? promptToolsLang
    : (["zh", "zh-TW", "en", "ru"].includes(uiId) ? uiId : "zh");
  const toolLines = systemCopy(toolsLang).toolLines;
  const toolDetails = buildToolDetails(toolsLang);
  const promptSegments = [
    { key: "state", title: t.segState, builtins: { zh: blocksZh.state, "zh-TW": blocksZhTW.state, en: blocksEn.state, ru: blocksRu.state }, pages: promptStatePages, setPages: setPromptStatePages, index: promptStateIndex, setIndex: setPromptStateIndex },
    { key: "constraints", title: t.segConstraints, builtins: { zh: blocksZh.constraints, "zh-TW": blocksZhTW.constraints, en: blocksEn.constraints, ru: blocksRu.constraints }, pages: promptConstraintsPages, setPages: setPromptConstraintsPages, index: promptConstraintsIndex, setIndex: setPromptConstraintsIndex },
    { key: "display", title: t.segDisplay, builtins: { zh: blocksZh.display, "zh-TW": blocksZhTW.display, en: blocksEn.display, ru: blocksRu.display }, pages: promptDisplayPages, setPages: setPromptDisplayPages, index: promptDisplayIndex, setIndex: setPromptDisplayIndex },
  ];
  const deepResearchPromptSegment = {
    key: "deepResearchPresetPrompt",
    title: t.runtimeDeepResearchPreset,
    hint: t.runtimeDeepResearchPresetHint,
    builtins: {
      zh: buildDeepResearchPromptSection({ lang: "zh", rounds: DEEP_RESEARCH_DEFAULT_ROUNDS, subagents: clampDeepResearchSubagents(deepResearchSubagents) }),
      "zh-TW": buildDeepResearchPromptSection({ lang: "zh-TW", rounds: DEEP_RESEARCH_DEFAULT_ROUNDS, subagents: clampDeepResearchSubagents(deepResearchSubagents) }),
      en: buildDeepResearchPromptSection({ lang: "en", rounds: DEEP_RESEARCH_DEFAULT_ROUNDS, subagents: clampDeepResearchSubagents(deepResearchSubagents) }),
      ru: buildDeepResearchPromptSection({ lang: "ru", rounds: DEEP_RESEARCH_DEFAULT_ROUNDS, subagents: clampDeepResearchSubagents(deepResearchSubagents) }),
    },
    pages: deepResearchPromptPages,
    setPages: setDeepResearchPromptPages,
    index: Math.max(0, Math.min(deepResearchPromptIndex, PROMPT_PAGE_COUNT - 1 + deepResearchPromptPages.length)),
    setIndex: setDeepResearchPromptIndex,
    fold: { open: drPromptOpen, setOpen: setDrPromptOpen },
  };
  // 工具段的每一行：勾选框决定给不给模型，框里的句子只读，跟着语言开关走。
  const renderToolRow = (toolId) => {
    const on = !disabledTools.includes(toolId);
    const expanded = expandedTool === toolId;
    const copy = toolDetails[toolId];
    const params = copy ? Object.entries(copy.params) : [];
    return react_jsx_runtime.jsxs("div", {
      className: "dshfs-toolRow",
      children: [
        react_jsx_runtime.jsxs("label", {
          className: "dshfs-platform",
          children: [
            react_jsx_runtime.jsx("input", {
              type: "checkbox",
              checked: on,
              disabled: !ready || saving,
              onChange: (e) => {
                const next = e.target.checked ? disabledTools.filter((id) => id !== toolId) : [...new Set([...disabledTools, toolId])];
                setDisabledTools(next);
                setDirty(true);
                setFailed(false);
                setSaveError("");
              },
            }),
            toolId,
          ],
        }),
        react_jsx_runtime.jsx("div", { className: "dshfs-toolLine", children: toolLines[toolId] }),
        // 只读预览：模型真正读到的 description 与每个参数的说明。
        // 它不会被注入第二次——注入的那份来自服务端注册，这里只是显示。
        react_jsx_runtime.jsxs("button", {
          type: "button",
          className: "dshfs-toolToggle" + (expanded ? " is-open" : ""),
          "aria-expanded": expanded,
          disabled: copy === undefined,
          onClick: () => {
            setExpandedTool(expanded ? null : toolId);
          },
          children: [t.toolDetailsBtn, react_jsx_runtime.jsx("span", { className: "dshfs-toolChevron", children: "▾" })],
        }),
        expanded && copy
          ? react_jsx_runtime.jsxs("div", {
              className: "dshfs-toolBody",
              children: [
                react_jsx_runtime.jsx("div", {
                  className: "dshfs-toolDesc",
                  children: copy.description,
                }),
                params.length > 0
                  ? params.map(([name, p]) =>
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-toolParam",
                        children: [
                          react_jsx_runtime.jsxs("span", {
                            className: "dshfs-toolParamName",
                            children: [name, react_jsx_runtime.jsx("span", { className: "dshfs-toolParamType", children: p.type })],
                          }),
                          react_jsx_runtime.jsx("span", { className: "dshfs-toolParamText", children: p.description }),
                        ],
                      }, name)
                    )
                  : null,
              ],
            })
          : null,
      ],
    }, toolId);
  };
  // 运行时输出：工具返回时附带的文字。只读、可复制，不参与注入。
  //
  // 四类文字性质不同，所以各自成段（和上面提示词那几段一样），
  // 不再挤在同一个块里假装是同一种东西：
  //   置信度说明 —— 中英各一套，跟语言切换
  //   回退 Note   —— 固定英文，结果列表之后、不可信标签之内
  //   输出外壳    —— 固定文字，每个工具输出的第一行
  //   空结果占位  —— 固定文字，正文为空时的那句 + 包裹正文的边界标记
  const runtimeLine = (text, key) =>
    react_jsx_runtime.jsx("p", { className: "dshfs-runtimeLine", children: text }, key);
  const scopeMeta = (kind) => (
    kind === "sys" ? { cls: "dshfs-scopeSys", text: t.scopeSys, hint: t.scopeSysHint }
      : kind === "tool" ? { cls: "dshfs-scopeTool", text: t.scopeTool, hint: t.scopeToolHint }
        : kind === "switch" ? { cls: "dshfs-scopeSwitch", text: t.scopeSwitch, hint: t.scopeSwitchHint }
          : { cls: "dshfs-scopeResult", text: t.scopeResult, hint: t.scopeResultHint }
  );
  const scopeBadge = (kind, withHint = false) => {
    const meta = scopeMeta(kind);
    const pill = react_jsx_runtime.jsx("span", {
      className: "dshfs-scopeTag " + meta.cls,
      title: meta.hint,
      children: meta.text,
    }, "scope-" + kind);
    return withHint ? react_jsx_runtime.jsx(HintCard, { text: meta.hint, children: pill }, "scope-h-" + kind) : pill;
  };
  const renderScopeLegend = () =>
    react_jsx_runtime.jsx("div", {
      className: "dshfs-scopeLegend",
      role: "group",
      children: [
        react_jsx_runtime.jsx(HintCard, {
          text: t.scopeAllHint,
          children: react_jsx_runtime.jsx("button", {
            type: "button",
            className: "dshfs-scopeTag dshfs-scopeAll dshfs-scopeFilter",
            "aria-pressed": promptScopeFilter === "all",
            onClick: () => setPromptScopeFilter("all"),
            children: t.scopeAll,
          }, "scope-all-btn"),
        }, "scope-h-all"),
        ...["sys", "tool", "result", "switch"].map((kind) => {
          const meta = scopeMeta(kind);
          const pill = react_jsx_runtime.jsx("button", {
            type: "button",
            className: "dshfs-scopeTag dshfs-scopeFilter " + meta.cls,
            title: meta.hint,
            "aria-pressed": promptScopeFilter === kind,
            onClick: () => setPromptScopeFilter(kind),
            children: meta.text,
          }, "scope-" + kind);
          return react_jsx_runtime.jsx(HintCard, { text: meta.hint, children: pill }, "scope-h-" + kind);
        }),
      ],
    }, "scopeLegend");
  const showScope = (...kinds) => promptScopeFilter === "all" || kinds.includes(promptScopeFilter);
  const runtimeBadgeOf = (label) => (label === t.runtimeSwitchNotice ? scopeBadge("switch") : scopeBadge("result"));
  const runtimeHead = (hint, label, extra) =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-rowHead",
      children: [
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-label dshfs-labelRow",
          children: [
            react_jsx_runtime.jsx(HintCard, { text: hint, children: label }),
            runtimeBadgeOf(label),
          ],
        }, "label"),
        extra ?? null,
      ],
    }, "head");
  const runtimeRow = (name, text, key) =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-toolParam",
      children: [
        react_jsx_runtime.jsx("span", { className: "dshfs-toolParamName", children: name }, "name"),
        react_jsx_runtime.jsx("span", { className: "dshfs-toolParamText", children: text }, "text"),
      ],
    }, key);
  const runtimeLangButtons = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-pager",
      children: [
        react_jsx_runtime.jsx("button", {
          type: "button",
          className: "dshfs-pagerBtn" + (runtimeLang === "zh" ? " is-active" : ""),
          onClick: () => { runtimeLangPinned.current = true; setRuntimeLang("zh"); },
          children: "中",
        }, "zh"),
        react_jsx_runtime.jsx("button", {
          type: "button",
          className: "dshfs-pagerBtn" + (runtimeLang === "en" ? " is-active" : ""),
          onClick: () => { runtimeLangPinned.current = true; setRuntimeLang("en"); },
          children: "EN",
            }, "en"),
            react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dshfs-pagerBtn" + (runtimeLang === "ru" ? " is-active" : ""),
              onClick: () => { runtimeLangPinned.current = true; setRuntimeLang("ru"); },
              children: "RU",
            }, "ru"),
      ],
    }, "pager");

  const renderConfidenceSegment = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        runtimeHead(t.runtimeConfidenceHint, t.runtimeConfidence, runtimeLangButtons()),
        Object.entries(RUNTIME_OUTPUT_COPY.notes).map(([key, v]) =>
          runtimeRow(key, runtimeLang === "zh" ? v.zh : (runtimeLang === "ru" ? (v.ru ?? v.en) : v.en), key)
        ),
      ],
    }, "confidence");

  const renderFallbackSegment = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        runtimeHead(t.runtimeFallbackHint, t.runtimeFallback),
        RUNTIME_OUTPUT_COPY.noteTemplates.map((text, i) => runtimeLine(text, "n" + i)),
      ],
    }, "fallback");

  const renderShellSegment = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        runtimeHead(t.runtimeShellHint, t.runtimeShell),
        RUNTIME_OUTPUT_COPY.shells.map((entry, i) =>
          runtimeRow(entry.tool, entry.text, "s" + i)
        ),
      ],
    }, "shell");

  const renderPlaceholderSegment = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        runtimeHead(t.runtimePlaceholderHint, t.runtimePlaceholder),
        RUNTIME_OUTPUT_COPY.placeholders.map((entry, i) => runtimeLine(entry.text, "p" + i)),
        RUNTIME_OUTPUT_COPY.boundary.map((text, i) => runtimeLine(text, "b" + i)),
      ],
    }, "placeholder");

  const renderToolsSegment = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-rowHead",
          children: [
            react_jsx_runtime.jsxs("div", {
              className: "dshfs-label dshfs-labelRow",
              children: [t.segTools, scopeBadge("sys"), scopeBadge("tool")],
            }),
            react_jsx_runtime.jsxs("div", {
              className: "dshfs-pager",
              children: [
                react_jsx_runtime.jsx("button", { type: "button", className: "dshfs-pagerBtn" + (toolsLang === "zh" ? " is-active" : ""), disabled: !ready || saving, onClick: () => { setPromptToolsLang("zh"); setDirty(true); setFailed(false); setSaveError(""); }, children: "中" }, "zh"),
                react_jsx_runtime.jsx("button", { type: "button", className: "dshfs-pagerBtn" + (toolsLang === "en" ? " is-active" : ""), disabled: !ready || saving, onClick: () => { setPromptToolsLang("en"); setDirty(true); setFailed(false); setSaveError(""); }, children: "EN" }, "en"),
                react_jsx_runtime.jsx("button", { type: "button", className: "dshfs-pagerBtn" + (toolsLang === "ru" ? " is-active" : ""), disabled: !ready || saving, onClick: () => { setPromptToolsLang("ru"); setDirty(true); setFailed(false); setSaveError(""); }, children: "RU" }, "ru"),
              ],
            }),
          ],
        }),
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-toolsControls",
          children: [
            react_jsx_runtime.jsxs("label", {
              className: "dshfs-platform dshfs-selectAll",
              children: [
                react_jsx_runtime.jsx("input", {
                  type: "checkbox",
                  checked: disabledTools.length === 0,
                  disabled: !ready || saving,
                  ref: (node) => { if (node) node.indeterminate = disabledTools.length > 0 && disabledTools.length < TOOL_IDS.length; },
                  onChange: () => {
                    setDisabledTools(disabledTools.length === 0 ? TOOL_IDS.slice() : []);
                    setDirty(true);
                    setFailed(false);
                    setSaveError("");
                  },
                }),
                t.toolSelectAll,
              ],
            }),
            react_jsx_runtime.jsxs("label", {
              className: "dshfs-platform",
              children: [
                react_jsx_runtime.jsx("input", {
                  type: "checkbox",
                  "aria-label": t.toolboxLabel,
                  checked: toolbox,
                  disabled: !ready || saving,
                  onChange: (e) => {
                    setToolbox(e.target.checked);
                    setDirty(true);
                    setFailed(false);
                    setSaveError("");
                  },
                }),
                react_jsx_runtime.jsx(HintCard, { text: t.toolboxHint, children: t.toolboxLabel }),
              ],
            }),
          ],
        }),
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-fieldRow dshfs-enginePromptMode",
          children: [
            react_jsx_runtime.jsx("div", {
              className: "dshfs-label",
              children: react_jsx_runtime.jsx(HintCard, { text: t.enginePromptModeHint, children: t.enginePromptModeLabel }),
            }),
            react_jsx_runtime.jsx(Dropdown, {
              value: enginePromptMode,
              disabled: !ready || saving,
              onChange: (e) => {
                setEnginePromptMode(normalizeEnginePromptMode(e.target.value));
                setDirty(true);
                setFailed(false);
                setSaveError("");
              },
              children: [
                react_jsx_runtime.jsx("option", { value: "full", children: t.enginePromptFull }, "full"),
                react_jsx_runtime.jsx("option", { value: "compact", children: t.enginePromptCompact }, "compact"),
                react_jsx_runtime.jsx("option", { value: "off", children: t.enginePromptOff }, "off"),
              ],
            }),
          ],
        }),
        TOOL_IDS.map(renderToolRow),
      ],
    });

  const renderWebAccessDeniedSegment = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        runtimeHead(t.runtimeWebAccessDeniedHint, t.runtimeWebAccessDenied, runtimeLangButtons()),
        runtimeRow("webAccessDenied", systemCopy(runtimeLang).webAccessDenied, "wad"),
      ],
    }, "webAccessDenied");

  const renderTurnBudgetDeniedSegment = () =>
    react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        runtimeHead(t.runtimeTurnBudgetDeniedHint, t.runtimeTurnBudgetDenied, runtimeLangButtons()),
        ["searches", "fetches", "chars"].map((kind) =>
          runtimeRow(kind, formatTurnBudgetDenial(runtimeLang, kind, "N", "M"), "tbd-" + kind)
        ),
      ],
    }, "turnBudgetDenied");

  const renderSwitchNoticeSegment = () => {
    const copy = systemCopy(runtimeLang);
    const rows = [
      ["muteTurn", copy.switchMuteTurn({ turn: "N", prev: "<prev>" })],
      ["muteSession", copy.switchMuteSession({ turn: "N", omitTools: true })],
      ["engineTurn", copy.switchEngineTurn({ turn: "N", target: "<engine>", prev: "<prev>" })],
      ["engineSession", copy.switchEngineSession({ turn: "N", target: "<engine>" })],
      ["restore", copy.switchRestore({ turn: "N", target: "<prev>" })],
    ];
    return react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        runtimeHead(t.runtimeSwitchNoticeHint, t.runtimeSwitchNotice, runtimeLangButtons()),
        rows.map(([key, text]) => runtimeRow(key, text, "sw-" + key)),
      ],
    }, "switchNotice");
  };

  const renderPromptPager = (segment) => {
    const total = PROMPT_PAGE_COUNT + segment.pages.length;
    const kind = segment.index < PROMPT_PAGE_COUNT ? "builtin-" + PROMPT_PAGE_LANGS[segment.index] : "user";
    return react_jsx_runtime.jsxs("div", {
      className: "dshfs-pager",
      children: [
        react_jsx_runtime.jsx("button", { type: "button", className: "dshfs-pagerBtn", disabled: segment.index <= 0, onClick: () => { segment.setIndex((i) => Math.max(0, i - 1)); setDirty(true); setFailed(false); setSaveError(""); }, children: "‹" }, "prev"),
        react_jsx_runtime.jsx("span", { className: "dshfs-pagerCount", children: `${segment.index + 1} / ${total}` }),
        react_jsx_runtime.jsx("button", { type: "button", className: "dshfs-pagerBtn", disabled: segment.index >= total - 1, onClick: () => { segment.setIndex((i) => Math.min(total - 1, i + 1)); setDirty(true); setFailed(false); setSaveError(""); }, children: "›" }, "next"),
        react_jsx_runtime.jsx("button", { type: "button", className: "dshfs-pagerBtn", disabled: !ready || saving, onClick: () => { segment.setPages((prev) => [...prev, ""]); segment.setIndex(total); setDirty(true); setFailed(false); setSaveError(""); }, children: "+" }, "add"),
        react_jsx_runtime.jsx("button", { type: "button", className: "dshfs-pagerBtn", disabled: !ready || saving || kind !== "user", onClick: () => { const at = segment.index - PROMPT_PAGE_COUNT; segment.setPages((prev) => prev.filter((_, i) => i !== at)); segment.setIndex((i) => Math.max(0, i - 1)); setDirty(true); setFailed(false); setSaveError(""); }, children: "−" }, "remove"),
      ],
    }, "pager");
  };

  const renderPromptSegment = (segment) => {
    const fold = segment.fold;
    const isFoldable = Boolean(fold);
    const isOpen = !isFoldable || fold.open;
    const kind = segment.index < PROMPT_PAGE_COUNT ? "builtin-" + PROMPT_PAGE_LANGS[segment.index] : "user";
    const textAt = (index) => {
      if (index < PROMPT_PAGE_COUNT) return segment.builtins[PROMPT_PAGE_LANGS[index]] ?? "";
      return segment.pages[index - PROMPT_PAGE_COUNT] ?? "";
    };
    const toggleBtn = isFoldable
      ? react_jsx_runtime.jsxs("button", {
          type: "button",
          className: "dshfs-toolToggle" + (isOpen ? " is-open" : ""),
          "aria-expanded": isOpen,
          onClick: () => fold.setOpen((open) => !open),
          children: [
            isOpen ? t.runtimeCollapse : t.runtimeExpand,
            react_jsx_runtime.jsx("span", { className: "dshfs-toolChevron", "aria-hidden": true, children: "▾" }, "ch"),
          ],
        }, "toggle")
      : null;
    return react_jsx_runtime.jsxs("div", {
      className: "dshfs-segment",
      children: [
        react_jsx_runtime.jsxs("div", {
          className: isFoldable ? "dshfs-rowHead dshfs-foldHead" : "dshfs-rowHead",
          onClick: isFoldable ? () => fold.setOpen((open) => !open) : undefined,
          children: [
            react_jsx_runtime.jsxs("div", {
              className: "dshfs-label dshfs-labelRow",
              children: [
                react_jsx_runtime.jsx(HintCard, { text: segment.hint ?? t.promptHint, children: segment.title }),
                scopeBadge("sys"),
              ],
            }),
            isFoldable
              ? react_jsx_runtime.jsxs("div", {
                  className: "dshfs-foldActions",
                  onClick: (event) => event.stopPropagation(),
                  children: [isOpen ? renderPromptPager(segment) : null, toggleBtn],
                }, "actions")
              : renderPromptPager(segment),
          ],
        }),
        isOpen
          ? react_jsx_runtime.jsx("textarea", {
              className: "dshfs-textarea",
              rows: 12,
              spellCheck: false,
              readOnly: kind !== "user",
              placeholder: t.promptPlaceholder,
              value: textAt(segment.index),
              disabled: !ready || saving,
              onChange: (e) => {
                const at = segment.index - PROMPT_PAGE_COUNT;
                segment.setPages((prev) => {
                  const next = prev.slice();
                  next[at] = e.target.value;
                  return next;
                });
                setDirty(true);
                setFailed(false);
                setSaveError("");
              },
            })
          : null,
        isOpen && kind === "user"
          ? (() => {
              const builtinDefault = String(
                segment.builtins?.[activeUiLocale]
                  ?? segment.builtins?.zh
                  ?? segment.builtins?.en
                  ?? "",
              ).trim();
              return react_jsx_runtime.jsx("div", {
                className: "dshfs-promptUserBar",
                children: react_jsx_runtime.jsx("button", {
                  type: "button",
                  className: "dshfs-pagerBtn",
                  title: t.promptInsertDefaultTitle,
                  disabled: !ready || saving || builtinDefault === "",
                  onClick: () => {
                    const at = segment.index - PROMPT_PAGE_COUNT;
                    segment.setPages((prev) => {
                      const next = prev.slice();
                      const current = String(next[at] ?? "").trimEnd();
                      next[at] = current ? `${current}\n\n${builtinDefault}` : builtinDefault;
                      return next;
                    });
                    setDirty(true);
                    setFailed(false);
                    setSaveError("");
                  },
                  children: t.promptInsertDefault,
                }, "insert-default"),
              }, "userBar");
            })()
          : null,
      ],
    }, segment.key);
  };
  const title = panelLabel(activeUiLocale);
  const engineDisabled = (id) => !allowedEngines.includes(id);
  const catalog = engineCatalog();
  const enabledEngineCount = catalog.filter((e) => e.id !== "auto" && e.id !== "multi" && !engineDisabled(e.id)).length;
  const allEngineIds = catalog.filter((e) => e.id !== "auto" && e.id !== "multi").map((e) => e.id);
  const fallbackCandidates = catalog.filter(
    (engine) =>
      engine.id !== "auto" &&
      engine.id !== "multi" &&
      !engineDisabled(engine.id) &&
      !fallbackOrder.includes(engine.id)
  );
  const currentEngine = catalogEngine(provider) ?? catalogEngine("bing") ?? ENGINES[0];
  const labelOf = (engine) => engineTitle(engine, activeUiLocale);
  /**
   * 开关一个引擎是否进入回退链。
   *
   * 至少保留一个：全部关掉之后保存，链就是空的，普通搜索会直接报
   * "all search engines are disabled"。
   */
  const toggleChainEngine = (id) => {
    setChainEnabled((prev) => {
      const next = new Set(normalizeChainEnabled(prev, { preserveUnknown: !extensionsReadyRef.current }));
      if (next.has(id)) {
        if (next.size <= 1) return prev;
        next.delete(id);
      } else {
        next.add(id);
      }
      return [...next];
    });
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const moveFallbackEngineTo = (fromIndex, toIndex) => {
    setFallbackOrder((prev) => {
      const next = normalizeFallbackOrder(prev, { preserveUnknown: !extensionsReadyRef.current });
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= next.length || toIndex >= next.length || fromIndex === toIndex) return next;
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  // 语言分池（评审意见 B）：两块池列表，行结构复用回退优先级（拖拽排序 + 手柄），外加增删；每池最低 2 个引擎、不设上限
  const movePoolItemTo = (setPool, fromIndex, toIndex) => {
    setPool((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length || fromIndex === toIndex) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  /**
   * #192: the filter box for one reorderable list.
   *
   * Filtering is a view over the list, never a mutation: it does not touch
   * allowedEngines, the saved order or routing. While a filter is active the
   * list cannot be reordered, because row numbers and positions stop lining
   * up - moving a row there would write an order the user cannot see.
   */
  /**
   * #191: the position number is an input, not two arrow buttons.
   *
   * Arrows solved "precise moves" badly - going from 4 to 31 meant 27 clicks -
   * and they did not solve keyboard use either: reaching the 31st row's arrow
   * needs ~90 tabs. Typing the target position is one action, and it adds no
   * new chrome because the number is already drawn there.
   *
   * The move is a MOVE, not a swap: moving 4 -> 31 lifts that row out and
   * inserts it, so 5..31 each shift up by one and everything past 31 stays put.
   * Same semantics as dragging, so the two cannot disagree.
   *
   * A real component, not a render helper: it owns state, and hooks cannot live
   * in a function called from inside a map (they would land in the wrong slot).
   */
  /**
   * 位置显示与编辑：p/q。
   *
   *   q = 这一行在清单里的位置（全部引擎，含关闭的）
   *   p = 这个引擎在回退链上的真实位置（只数开关打开的）
   *
   * 关闭的引擎不在回退链上，所以 p 显示为 —，而不是 0：0 是一个位置，
   * 而「不在链上」不是一个位置。
   *
   * 编辑时输入的是 q：区域位置。p 是派生值，跟着开关和顺序自动重算。
   */
  const PositionInput = ({ index, length, moveTo, locked, editScope = "", chainPosition = null }) => {
    const value = String(index + 1);
    const [draft, setDraft] = react.useState(value);
    const [editing, setEditing] = react.useState(false);
    react.useEffect(() => {
      if (!editing) setDraft(value);
    }, [value, editing]);


    // Enter commits, then blurs - and blur commits again. In the browser both
    // handlers read the same stale props, so the row moved TWICE: 1 -> 4 put
    // the row at 4, then moved whatever had slid into slot 1, which is how a
    // different engine ended up reordered. Enter therefore cancels the blur
    // path instead of relying on a guard that a re-render can reset.
    const commit = (raw) => {
      const target = Number.parseInt(String(raw), 10);
      // Out of range clamps instead of being rejected: the intent is "move it as
      // far as it goes", not "nothing happens".
      const next = Number.isFinite(target) ? Math.min(Math.max(target, 1), length) : index + 1;
      setEditing(false);
      setDraft(String(next));
      if (next === index + 1) return;

      // Enter commits, then the browser fires blur, which commits again. The
      // blur handler is a closure captured BEFORE the move, so it still holds
      // the old index - comparing values there proves nothing and moves the row
      // twice (that is how 1 -> 4 reordered a second engine).
      //
      // The dedupe key therefore describes the EDIT, not the resulting slot,
      // and it lives outside the component: the move remounts the row and any
      // useRef here restarts with the new instance.
      const editKey = editScope + "|" + index + "->" + next;
      if (recentPositionEdits.has(editKey)) return;
      recentPositionEdits.add(editKey);
      // Bound the set: edits are cheap and rare, but it must not grow forever.
      if (recentPositionEdits.size > 64) recentPositionEdits.clear();
      moveTo(index, next - 1);
    };

    if (editing) {
      return react_jsx_runtime.jsx("input", {
        className: "dshfs-priorityIndexInput" + (locked ? " dshfs-priorityIndexInputLocked" : ""),
        type: "text",
        inputMode: "numeric",
        value: draft,
        disabled: !ready || saving || locked,
        title: locked ? t.filterReorderLocked : t.positionHint(length),
        "aria-label": chainPosition === null ? t.positionLabelOff(index + 1, length) : t.positionLabelOn(chainPosition, index + 1, length),
        onFocus: () => setEditing(true),
      onChange: (e) => {
        const digits = String(e.target.value).replace(/[^0-9]/g, "");
        setDraft(digits.slice(0, String(length).length));
      },
      onBlur: (e) => commit(e.target.value),
      onKeyDown: (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit(e.currentTarget.value);
          // The blur that follows lands on a row already sitting at `next`, so
          // commit() is a no-op there.
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          setDraft(value);
          setEditing(false);
          e.currentTarget.blur();
        }
      },
      });
    }

    // 非编辑态：p / q 两段。
    //   p = 链上位置，关闭的引擎显示 —（它不在链上，没有位置）
    //   q = 区域位置，永远有值
    return react_jsx_runtime.jsxs("button", {
      type: "button",
      className: "dshfs-positionPair" + (locked ? " dshfs-positionPairLocked" : ""),
      disabled: !ready || saving || locked,
      title: locked ? t.filterReorderLocked : t.positionHint(length),
      "aria-label": chainPosition === null
        ? t.positionLabelOff(index + 1, length)
        : t.positionLabelOn(chainPosition, index + 1, length),
      onClick: () => setEditing(true),
      children: [
        react_jsx_runtime.jsx("span", {
          className: "dshfs-positionChain" + (chainPosition === null ? " dshfs-positionDash" : ""),
          children: chainPosition === null ? "\u2014" : String(chainPosition),
        }, "chain"),
        react_jsx_runtime.jsx("span", { className: "dshfs-positionSep", children: "/" }, "sep"),
        react_jsx_runtime.jsx("span", { className: "dshfs-positionLocal", children: String(index + 1) }, "local"),
      ],
    });
  };

  /**
   * 引擎白名单：两级分组。
   *
   *   一级 内置 / 外部 —— 外部引擎来自扩展包，空的时候整段不渲染。
   *   二级 成本 —— 只在内置段内分：免 key / 需要 key / 按次计费 / 网页抓取。
   *
   * 为什么分成本：46 个引擎平铺时每个权重一样，看不出谁要 key、谁会花钱。
   * 分组之后「免 key 全开」是一键操作，而不是在 46 个里挑。
   *
   * 状态点：绿 = key 已配，橙 = 缺 key，不显示 = 不需要 key。
   */
  // 胶囊里只放短名：完整名字带 "· HTML" / "(FREE)" 之类，挤不下。
  // 同一品牌有多个引擎（DuckDuckGo HTML/Lite、Zhihu 全网/站内）时保留区分后缀，
  // 否则两个胶囊会显示成同一个名字，用户分不清哪个是哪个。
  // engineShortName 来自 catalog.js（右栏引擎芯片与这里共用同一短名规则）。



  // 勾/取消一个引擎。至少留一个：全关之后保存，普通搜索会直接报错。
  const toggleEngineEnabled = (id, nextEnabled) => {
    setAllowedEngines((prev) => {
      if (nextEnabled) return [...new Set([...prev, id])];
      const next = prev.filter((item) => item !== id);
      return next.length > 0 ? next : prev;
    });
    if (!nextEnabled && provider === id) setProvider("auto");
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };

  const renderEngineWhitelist = () => {
    // 不按内置/外部分组：所有引擎都按凭据档位归类，外部引擎仍带 EXT 角标。
    const allWhitelistIds = engineCatalog()
      .filter((engine) => engine.id !== "auto" && engine.id !== "multi")
      .map((engine) => engine.id);
    const groups = ENGINE_COST_GROUPS.map((group) => ({
      ...group,
      ids: allWhitelistIds.filter((id) => group.match(id)),
    })).filter((group) => group.ids.length > 0);

    const countIn = (ids) => ids.filter((id) => !engineDisabled(id)).length;

    const pill = (id) => {
      const engine = catalogEngine(id);
      if (!engine) return null;
      const enabled = !engineDisabled(id);
      return react_jsx_runtime.jsxs("label", {
        className: "dshfs-pill" + (enabled ? " dshfs-pillOn" : ""),
        title: engineTitle(engine, activeUiLocale),
        children: [
          react_jsx_runtime.jsx("input", {
            type: "checkbox",
            checked: enabled,
            disabled: !ready || saving || (enabled && enabledEngineCount <= 1),
            onChange: (e) => toggleEngineEnabled(id, e.target.checked),
          }),
          react_jsx_runtime.jsx("span", { className: "dshfs-pillName", children: engineShortName(engine, activeUiLocale) }),
          renderKeyStatus(id),
          isExternalEngine(id)
            ? react_jsx_runtime.jsx("span", { className: "dshfs-pillExt", children: "EXT" }, "ext")
            : null,
        ],
      }, id);
    };

    const section = (title, subtitle, ids, extra) =>
      react_jsx_runtime.jsxs("div", {
        className: "dshfs-costGroup",
        children: [
          react_jsx_runtime.jsxs("div", {
            className: "dshfs-costHead",
            children: [
              react_jsx_runtime.jsx("span", { className: "dshfs-costDot", style: { background: subtitle.color } }),
              react_jsx_runtime.jsx("span", { className: "dshfs-costName", children: title }),
              react_jsx_runtime.jsxs("span", { className: "dshfs-costCount", children: [countIn(ids), " / ", ids.length] }),
              extra ?? null,
            ],
          }),
          react_jsx_runtime.jsx("div", { className: "dshfs-pillFlow", children: ids.map(pill) }),
        ],
      }, title);

    return react_jsx_runtime.jsx("div", {
      className: "dshfs-whitelistSection",
      children: groups.map((group) =>
        section(
          group.label[activeUiLocale === "zh" ? "zh" : (activeUiLocale === "ru" ? "ru" : "en")],
          group,
          group.ids,
        ),
      ),
    });
  };

  const renderListFilter = (key, shown, total) => {
    const active = isFiltering(key);
    return react_jsx_runtime.jsxs("div", {
      className: "dshfs-listFilter",
      children: [
        react_jsx_runtime.jsx("input", {
          type: "search",
          className: "dshfs-filterInput",
          value: listFilters[key] ?? "",
          placeholder: t.filterPlaceholder,
          "aria-label": t.filterPlaceholder,
          disabled: !ready,
          onChange: (e) => setFilter(key, e.target.value),
        }),
        active
          ? react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dshfs-btn dshfs-filterClear",
              onClick: () => setFilter(key, ""),
              children: t.filterClear,
            })
          : null,
        active ? react_jsx_runtime.jsx("span", { className: "dshfs-filterCount", children: t.filterCount(shown, total) }) : null,
      ],
    });
  };
  const renderPoolField = (poolKey, label, pool, setPool, defaultPool, withHint) => {
    const removable = pool.length > 2;
    // #152：开启策略后按次计费引擎也出现在候选里；默认仍是排除。
    const billedAllowed = poolPolicy !== "off";
    // 外部引擎也进池候选：它们没有「按次计费」标记，池策略不适用于它们。
    const candidates = engineCatalog()
      .filter((engine) => engine.id !== "auto" && engine.id !== "multi")
      .map((engine) => engine.id)
      .filter((id) => !pool.includes(id) && (billedAllowed || !isExplicitOnlyEngine(id)));
    return react_jsx_runtime.jsxs("div", {
      className: "dshfs-field",
      id: poolKey === "zh" ? "dshfs-anchor-pools" : undefined,
      "data-dsh-section": poolKey === "zh" ? "pools" : undefined,
      children: [
        react_jsx_runtime.jsx("div", {
          className: "dshfs-label",
          children: label,
        }),
        renderListFilter(poolKey, pool.filter((id) => matchesFilter(poolKey, catalogEngine(id))).length, pool.length),
        react_jsx_runtime.jsx("div", {
          className: "dshfs-priorityList",
          children: pool.map((engineId, index) => {
            const engine = catalogEngine(engineId);
            if (!engine) return null;
            if (!matchesFilter(poolKey, engine)) return null;
            const isDisabled = engineDisabled(engineId);
            // While a filter is on, positions no longer line up with what is
            // shown, so reordering is disabled rather than silently wrong.
            const locked = isFiltering(poolKey);
            const dragging = poolDrag !== null && poolDrag.key === poolKey && poolDrag.index === index;
            return react_jsx_runtime.jsxs("div", {
              className: "dshfs-priorityRow" + (isDisabled ? " dshfs-priorityRowDisabled" : "") + (dragging ? " dshfs-priorityRowDragging" : ""),
              draggable: ready && !saving && !locked,
              onDragStart: (e) => {
                if (locked) return;
                setPoolDrag({ key: poolKey, index });
                try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(index)); } catch {}
              },
              onDragOver: (e) => {
                if (locked) return;
                if (poolDrag !== null && poolDrag.key === poolKey) {
                  e.preventDefault();
                  try { e.dataTransfer.dropEffect = "move"; } catch {}
                }
              },
              onDrop: (e) => {
                e.preventDefault();
                if (locked) return;
                const source = poolDrag;
                setPoolDrag(null);
                if (source !== null && source.key === poolKey && source.index !== index) movePoolItemTo(setPool, source.index, index);
              },
              onDragEnd: () => setPoolDrag(null),
              children: [
                // The position shown is the real one, not the filtered index.
                react_jsx_runtime.jsx(PositionInput, { index, length: pool.length, moveTo: (from, to) => movePoolItemTo(setPool, from, to), locked, editScope: poolKey }),
                react_jsx_runtime.jsxs("span", {
                  className: "dshfs-priorityName",
                  children: [
                    react_jsx_runtime.jsx("span", { className: "dshfs-priorityNameText", children: engineLabel(engine, activeUiLocale) }, "name"),
                    engineCostLabel(engine, activeUiLocale)
                      ? react_jsx_runtime.jsxs("span", {
                          className: "dshfs-priorityTag",
                          children: [
                            react_jsx_runtime.jsx("span", { className: "dshfs-costDot", style: { background: engineCostGroup(engine)?.color ?? "#8e8e93" } }, "dot"),
                            react_jsx_runtime.jsx("span", { children: engineCostLabel(engine, activeUiLocale) }, "text"),
                          ],
                        }, "tag")
                      : null,
                    isDisabled
                      ? react_jsx_runtime.jsx("span", { className: "dshfs-priorityTag dshfs-priorityTagMuted", children: t.priorityDisabled }, "disabled")
                      : null,
                  ],
                }),
                react_jsx_runtime.jsxs("span", {
                  className: "dshfs-priorityActions",
                  children: [
                    react_jsx_runtime.jsx("span", {
                      className: "dshfs-priorityHandle" + (locked ? " dshfs-priorityHandleLocked" : ""),
                      title: locked ? t.filterReorderLocked : t.dragToReorder,
                      "aria-hidden": "true",
                      children: "⠿",
                    }, "handle"),

                    react_jsx_runtime.jsx("button", {
                      type: "button",
                      className: "dshfs-btn dshfs-priorityBtn",
                      disabled: !ready || saving || !removable,
                      onClick: () => {
                        setPool((prev) => prev.filter((id) => id !== engineId));
                        setDirty(true);
                        setFailed(false);
                        setSaveError("");
                      },
                      "aria-label": `${engineLabel(engine, activeUiLocale)} ${t.poolRemove}`,
                      title: t.poolRemove,
                      children: "−",
                    }, "remove"),
                  ],
                }),
              ],
            }, engineId);
          }),
        }),
        // An empty filtered list must say so; otherwise it reads as "this
        // list has no engines", which is a different (and false) statement.
        isFiltering(poolKey) && pool.every((id) => !matchesFilter(poolKey, catalogEngine(id)))
          ? react_jsx_runtime.jsx("p", { className: "dshfs-hint dshfs-filterEmpty", children: t.filterNoMatch })
          : null,
        isFiltering(poolKey)
          ? react_jsx_runtime.jsx("p", { className: "dshfs-hint dshfs-filterNote", children: t.filterReorderLocked })
          : null,
        react_jsx_runtime.jsxs("div", {
          children: [
            react_jsx_runtime.jsxs(Dropdown, {
              value: "",
              disabled: !ready || saving || candidates.length === 0,
              onChange: (e) => {
                const id = e.target.value;
                if (!id) return;
                setPool((prev) => [...prev, id]);
                setDirty(true);
                setFailed(false);
                setSaveError("");
              },
              children: [
                react_jsx_runtime.jsx("option", { value: "", children: t.poolAddFirst }, "placeholder"),
                candidates.map((id) => {
                  const engine = catalogEngine(id);
                  return react_jsx_runtime.jsx("option", { value: id, children: engineTitle(engine, activeUiLocale) }, id);
                }),
              ],
            }),
            react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dshfs-btn",
              disabled: !ready || saving || pool.join(",") === defaultPool.join(","),
              onClick: () => {
                setPool(defaultPool.slice());
                setDirty(true);
                setFailed(false);
                setSaveError("");
              },
              children: t.poolReset,
            }, "reset"),
          ],
        }),
        withHint ? react_jsx_runtime.jsx("p", {
          className: "dshfs-hint",
          children: t.languagePoolHint,
        }) : null,
      ],
    });
  };
  const addCustomPool = () => {
    setCustomPools((prev) => [
      ...prev,
      {
        id: `pool_${Date.now().toString(36)}_${prev.length + 1}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${t.customPoolDefaultName} ${prev.length + 1}`,
        matchType: "keyword",
        rule: "",
        engines: [],
      },
    ]);
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const updateCustomPool = (id, patch) => {
    setCustomPools((prev) => prev.map((pool) => (pool.id === id ? { ...pool, ...patch } : pool)));
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const removeCustomPool = (id) => {
    setCustomPools((prev) => prev.filter((pool) => pool.id !== id));
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const moveCustomPoolTo = (fromIndex, toIndex) => {
    setCustomPools((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length || fromIndex === toIndex) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const moveCustomPoolEngineTo = (poolId, fromIndex, toIndex) => {
    setCustomPools((prev) =>
      prev.map((pool) => {
        if (pool.id !== poolId) return pool;
        const engines = Array.isArray(pool.engines) ? pool.engines : [];
        if (fromIndex < 0 || toIndex < 0 || fromIndex >= engines.length || toIndex >= engines.length || fromIndex === toIndex) return pool;
        const next = [...engines];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return { ...pool, engines: next };
      })
    );
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };
  const renderCustomPools = () => {
    const billedAllowed = poolPolicy !== "off";
    return react_jsx_runtime.jsxs("div", {
      className: "dshfs-field dshfs-customPools",
      id: "dshfs-custom-pools",
      children: [
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-customPoolHead",
          children: [
            react_jsx_runtime.jsx("div", {
              className: "dshfs-label",
              children: react_jsx_runtime.jsx(HintCard, { text: t.customPoolsHint, children: t.customPoolsLabel }),
            }),
            react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dshfs-btn",
              disabled: !ready || saving,
              onClick: addCustomPool,
              children: t.customPoolAdd,
            }, "add"),
          ],
        }),
        customPools.length === 0
          ? null
          : customPools.map((pool, poolIndex) => {
              const engines = Array.isArray(pool.engines) ? pool.engines : [];
              const ruleError = customPoolRuleError(pool);
              const candidates = engineCatalog()
                .filter((engine) => engine.id !== "auto" && engine.id !== "multi")
                .map((engine) => engine.id)
                .filter((id) => !engines.includes(id) && (billedAllowed || !isExplicitOnlyEngine(id)));
              const dragKey = `custom:${pool.id}`;
              const engineRows = engines.map((engineId, index) => {
                const engine = catalogEngine(engineId);
                if (!engine) return null;
                const isDisabled = engineDisabled(engineId);
                const dragging = poolDrag !== null && poolDrag.key === dragKey && poolDrag.index === index;
                return react_jsx_runtime.jsxs("div", {
                  className: "dshfs-priorityRow" + (isDisabled ? " dshfs-priorityRowDisabled" : "") + (dragging ? " dshfs-priorityRowDragging" : ""),
                  draggable: ready && !saving,
                  onDragStart: (e) => {
                    setPoolDrag({ key: dragKey, index });
                    try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(index)); } catch {}
                  },
                  onDragOver: (e) => {
                    if (poolDrag !== null && poolDrag.key === dragKey) {
                      e.preventDefault();
                      try { e.dataTransfer.dropEffect = "move"; } catch {}
                    }
                  },
                  onDrop: (e) => {
                    e.preventDefault();
                    const source = poolDrag;
                    setPoolDrag(null);
                    if (source !== null && source.key === dragKey && source.index !== index) {
                      moveCustomPoolEngineTo(pool.id, source.index, index);
                    }
                  },
                  onDragEnd: () => setPoolDrag(null),
                  children: [
                    react_jsx_runtime.jsx(PositionInput, {
                      index,
                      length: engines.length,
                      moveTo: (from, to) => moveCustomPoolEngineTo(pool.id, from, to),
                      locked: false,
                      editScope: `custom-pool-engines-${pool.id}`,
                    }),
                    react_jsx_runtime.jsxs("span", {
                      className: "dshfs-priorityName",
                      children: [
                        react_jsx_runtime.jsx("span", { className: "dshfs-priorityNameText", children: engineLabel(engine, activeUiLocale) }, "name"),
                        engineCostLabel(engine, activeUiLocale)
                          ? react_jsx_runtime.jsxs("span", {
                              className: "dshfs-priorityTag",
                              children: [
                                react_jsx_runtime.jsx("span", { className: "dshfs-costDot", style: { background: engineCostGroup(engine)?.color ?? "#8e8e93" } }, "dot"),
                                react_jsx_runtime.jsx("span", { children: engineCostLabel(engine, activeUiLocale) }, "text"),
                              ],
                            }, "tag")
                          : null,
                        isDisabled
                          ? react_jsx_runtime.jsx("span", { className: "dshfs-priorityTag dshfs-priorityTagMuted", children: t.priorityDisabled }, "disabled")
                          : null,
                      ],
                    }),
                    react_jsx_runtime.jsxs("span", {
                      className: "dshfs-priorityActions",
                      children: [
                        react_jsx_runtime.jsx("span", { className: "dshfs-priorityHandle", "aria-hidden": "true", children: "⋮⋮" }, "handle"),
                        react_jsx_runtime.jsx("button", {
                          type: "button",
                          className: "dshfs-btn dshfs-priorityBtn",
                          disabled: !ready || saving,
                          onClick: () => updateCustomPool(pool.id, { engines: engines.filter((id) => id !== engineId) }),
                          "aria-label": `${engineLabel(engine, activeUiLocale)} ${t.poolRemove}`,
                          title: t.poolRemove,
                          children: "×",
                        }, "remove"),
                      ],
                    }),
                  ],
                }, engineId);
              });
              return react_jsx_runtime.jsxs("div", {
                className: "dshfs-customPoolCard",
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-customPoolTitleRow",
                    children: [
                      react_jsx_runtime.jsx(PositionInput, {
                        index: poolIndex,
                        length: customPools.length,
                        moveTo: (from, to) => moveCustomPoolTo(from, to),
                        locked: false,
                        editScope: "custom-pool-order",
                      }),
                      react_jsx_runtime.jsx("input", {
                        className: "dshfs-input dshfs-customPoolName",
                        type: "text",
                        value: pool.name,
                        placeholder: t.customPoolNamePlaceholder,
                        "aria-label": t.customPoolNamePlaceholder,
                        disabled: !ready || saving,
                        onChange: (e) => updateCustomPool(pool.id, { name: e.target.value }),
                      }),
                      react_jsx_runtime.jsx("button", {
                        type: "button",
                        className: "dshfs-btn",
                        disabled: !ready || saving,
                        onClick: () => removeCustomPool(pool.id),
                        children: t.poolRemove,
                      }, "remove-pool"),
                    ],
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-customPoolRuleRow",
                    children: [
                      react_jsx_runtime.jsx(Dropdown, {
                        value: pool.matchType,
                        disabled: !ready || saving,
                        onChange: (e) => updateCustomPool(pool.id, { matchType: e.target.value === "regex" ? "regex" : "keyword" }),
                        children: [
                          react_jsx_runtime.jsx("option", { value: "keyword", children: t.customPoolMatchKeyword }, "keyword"),
                          react_jsx_runtime.jsx("option", { value: "regex", children: t.customPoolMatchRegex }, "regex"),
                        ],
                      }, "matchType"),
                      react_jsx_runtime.jsx("input", {
                        className: "dshfs-input dshfs-customPoolRuleInput",
                        type: "text",
                        value: pool.rule,
                        placeholder: pool.matchType === "regex" ? t.customPoolRegexPlaceholder : t.customPoolKeywordPlaceholder,
                        "aria-label": pool.matchType === "regex" ? t.customPoolRegexPlaceholder : t.customPoolKeywordPlaceholder,
                        disabled: !ready || saving,
                        onChange: (e) => updateCustomPool(pool.id, { rule: e.target.value }),
                      }),
                    ],
                  }),
                  ruleError === "invalid-regex"
                    ? react_jsx_runtime.jsx("p", { className: "dshfs-hint dshfs-warn", children: t.customPoolInvalidRegex })
                    : react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: pool.matchType === "regex" ? t.customPoolRegexHint : t.customPoolKeywordHint }),
                  engines.length > 0
                    ? react_jsx_runtime.jsx("div", { className: "dshfs-priorityList", children: engineRows })
                    : null,
                  react_jsx_runtime.jsxs("div", {
                    children: [
                      react_jsx_runtime.jsxs(Dropdown, {
                        value: "",
                        disabled: !ready || saving || candidates.length === 0,
                        onChange: (e) => {
                          const id = e.target.value;
                          if (!id) return;
                          updateCustomPool(pool.id, { engines: [...engines, id] });
                        },
                        children: [
                          react_jsx_runtime.jsx("option", { value: "", children: t.poolAddFirst }, "placeholder"),
                          candidates.map((id) => {
                            const engine = catalogEngine(id);
                            return react_jsx_runtime.jsx("option", { value: id, children: engineTitle(engine, activeUiLocale) }, id);
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }, pool.id);
            }),
      ],
    });
  };

  const singleTierNormalized = normalizeSingleTier(singleTier);
  const multiTierNormalized = normalizeMultiTier(multiTier);
  const multiTierBaseId = multiTierNormalized === "balanced" ? "balanced" : multiTierNormalized === "deep" ? "deep" : "off";
  const activeTier = SEARCH_TIERS[multiTierBaseId] ?? SEARCH_TIERS.off;
  const customActive = multiTierNormalized === "custom";
  const displayBudgetSec = customActive ? searchBudgetSec : String(activeTier.budgetMs / 1000);
  const displayMaxEngines = customActive ? multiMaxEngines : activeTier.maxEngines;
  const displayMaxEnginesText = maxEnginesEditing && displayMaxEngines === 0
    ? ""
    : (displayMaxEngines === 0 ? "∞" : String(displayMaxEngines));
  const displayMinSources = customActive ? multiMinSources : activeTier.minSources;
  const customBudgetLabel = (() => {
    const n = Number(searchBudgetSec);
    return `${Number.isFinite(n) && n > 0 ? n : activeTier.budgetMs / 1000}s`;
  })();
  const customMaxLabel = (Number(multiMaxEngines) || 0) === 0 ? "∞" : String(Math.max(Number(multiMaxEngines) || 0, 0));
  const customMinLabel = (Number(multiMinSources) || 0) > 0 ? String(Number(multiMinSources)) : String(activeTier.minSources);
  const customTierLabel = customActive
    ? `${t.searchProfileCustom} · ${customBudgetLabel} · ${customMaxLabel}/${customMinLabel}`
    : t.searchProfileCustom;

  const badgeClass =
    engineBadge(currentEngine) === "AUTO"
      ? "dshfs-badge dshfs-badgeAuto"
      : engineBadge(currentEngine) === "MULTI"
        ? "dshfs-badge dshfs-badgeMulti"
        : engineBadge(currentEngine) === "FREE"
          ? "dshfs-badge dshfs-badgeFree"
          : engineBadge(currentEngine) === "EXT"
            ? "dshfs-badge dshfs-badgeExt"
            : "dshfs-badge dshfs-badgeKey";

  const changeUiLang = (value) => {
    setUiLang(value);
    setDirty(true);
    setFailed(false);
    setSaveError("");
  };

  const extensionUpdateCount = Object.values(extensionUpdates).filter(
    (entry) => entry?.hasUpdate === true && typeof entry.latest === "string" && entry.latest.trim() !== "",
  ).length;
  let extCheckStatus = "";
  let extCheckStatusTone = "dshfs-extCheckStatusOk";
  if (!checkingUpdate && extensionCheck) {
    if (!extensionCheck.ok) {
      extCheckStatus = t.updateCheckFailed;
      extCheckStatusTone = "dshfs-extCheckStatusFail";
    } else if (extensionUpdateCount > 0) {
      extCheckStatus = t.extUpdatesFound(extensionUpdateCount);
      extCheckStatusTone = "dshfs-extCheckStatusWarn";
    } else if (extensionCheck.checked === 0) {
      extCheckStatus = t.extCheckNone;
    } else {
      extCheckStatus = t.extAllLatest(extensionCheck.checked);
    }
  }

  return react_jsx_runtime.jsxs("li", {
    className: (open ? "dshfs-card dshfs-cardOpen" : "dshfs-card") + (pageMode ? " dshfs-pageMode" : ""),
    "data-dsh-fs-section": railActive,
    // 通用契约：当前分区。侧栏每一项也有 data-dsh-fs-section（值是它自己的 id），
    // 所以读的人分不清"当前"和"某一项" —— 根上这个才是状态。
    "data-dsh-panel-section": railActive,
    children: [
      react_jsx_runtime.jsxs("button", {
        type: "button",
        className: "dshfs-header",
        "aria-expanded": pageMode ? void 0 : open,
        onClick: pageMode ? void 0 : () => setOpen(!open),
        children: [
              react_jsx_runtime.jsx("span", {
                className: "dshfs-headText",
                children: react_jsx_runtime.jsx("span", { className: "dshfs-name", children: title }),
              }),
            react_jsx_runtime.jsx("span", { className: badgeClass, children: engineBadge(currentEngine) }),
          dirty ? react_jsx_runtime.jsx("span", { className: "dshfs-pending", children: t.unsaved }) : null,
          react_jsx_runtime.jsx("span", {
            className: open ? "dshfs-chevron dshfs-chevronOpen" : "dshfs-chevron",
            children: "▾",
          }),
        ],
      }),
      open
        ? react_jsx_runtime.jsxs("div", {
            className: "dshfs-body",
            ref: bodyRef,
            children: [
              // 5 个顶层横向分页 Tab（桌面与移动端共用，正常文档流不依赖宿主顶栏高度）。
              react_jsx_runtime.jsx("nav", {
                className: "dshfs-tabs",
                role: "tablist",
                "aria-label": t.navLabel,
                children: TAB_ITEMS.map((item) =>
                  react_jsx_runtime.jsx("button", {
                    type: "button",
                    role: "tab",
                    "aria-selected": railActive === item.id,
                    className: "dshfs-tabItem" + (railActive === item.id ? " dshfs-tabItemActive" : ""),
                    "data-dsh-fs-section": item.id,
                    "data-dsh-section": item.id,
                    onClick: () => selectTab(item.id),
                    children: tabLabels[item.id],
                  }, item.id)
                ),
              }),
              // Tab 1: 引擎与 Key（网页搜索 / 图片搜索 / 数据源）
              tabMounted("engines") ? react_jsx_runtime.jsxs("div", {
                className: "dshfs-tabPane" + (railActive === "engines" ? " dshfs-tabPaneActive" : ""),
                role: "tabpanel",
                "data-dsh-tab": "engines",
                children: [
              react_jsx_runtime.jsxs("section", {
                className: "dshfs-overview",
                "aria-label": t.overviewLabel,
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-stat",
                    children: [
                      react_jsx_runtime.jsx("span", { className: "dshfs-statLabel", children: t.overviewEngine }),
                      react_jsx_runtime.jsx("strong", { className: "dshfs-statValue", children: engineLabel(currentEngine, activeUiLocale) }),
                      react_jsx_runtime.jsx("span", { className: "dshfs-statLabel", children: engineBadge(currentEngine) }),
                    ],
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-stat",
                    children: [
                      react_jsx_runtime.jsx("span", { className: "dshfs-statLabel", children: t.overviewEnabled }),
                      react_jsx_runtime.jsx("strong", {
                        className: "dshfs-statValue",
                        children: `${enabledEngineCount} / ${allEngineIds.length}`,
                      }),
                      react_jsx_runtime.jsx("span", {
                        className: "dshfs-statBar",
                        "aria-hidden": "true",
                        children: react_jsx_runtime.jsx("span", {
                          style: { width: `${Math.round(100 * enabledEngineCount / Math.max(1, allEngineIds.length))}%` },
                        }),
                      }),
                      (() => {
                        const officialExtSet = new Set(SOURCE_COUNTS.extensionIds ?? []);
                        const installedExtensions = externalEngines.filter((engine) => officialExtSet.has(engine.id)).length;
                        const extraExtensions = externalEngines.filter((engine) => !officialExtSet.has(engine.id)).length;
                        const total = SOURCE_COUNTS.total + extraExtensions;
                        return react_jsx_runtime.jsx("span", {
                          className: "dshfs-statNote",
                          children: react_jsx_runtime.jsx(HintCard, {
                            text: t.overviewAllSourcesHint({
                              ...SOURCE_COUNTS,
                              total,
                              installedExtensions,
                              extraExtensions,
                            }),
                            children: t.overviewAllSources(total),
                          }),
                        });
                      })(),
                    ],
                  }),
                  react_jsx_runtime.jsxs("button", {
                    type: "button",
                    className: "dshfs-stat",
                    title: t.keyFailoverLabel,
                    "aria-label": t.keyFailoverJump,
                    "aria-controls": "dshfs-anchor-keyfailover",
                    onClick: () => {
                      pendingJumpRef.current = { anchor: "dshfs-anchor-keyfailover", align: "center", focusId: "dshfs-keyfailover-switch" };
                      setRoutingSubTab("fallback");
                      setRailActive("routing");
                    },
                    children: [
                      react_jsx_runtime.jsx("span", { className: "dshfs-statLabel", children: t.overviewFailover }),
                      react_jsx_runtime.jsx("strong", {
                        className: "dshfs-statValue",
                        children: quotaKeyFailover ? t.keyFailoverStateOn : t.keyFailoverStateOff,
                      }),
                      react_jsx_runtime.jsx("span", { className: "dshfs-statMore", children: t.overviewJump }),
                    ],
                  }),
                  react_jsx_runtime.jsxs("button", {
                    type: "button",
                    className: "dshfs-stat",
                    title: t.overviewCache,
                    "aria-label": t.overviewCache,
                    "aria-controls": "dshfs-anchor-performance",
                    onClick: () => {
                      pendingJumpRef.current = { anchor: "dshfs-anchor-performance", align: "center", focusId: "dshfs-cache-ttl-input" };
                      setFetchSubTab("perf");
                      setRailActive("fetch");
                    },
                    children: [
                      react_jsx_runtime.jsx("span", { className: "dshfs-statLabel", children: t.overviewCache }),
                      react_jsx_runtime.jsx("strong", {
                        className: "dshfs-statValue",
                        children: Number(cacheTtl) > 0 ? `${Number(cacheTtl)} ${t.overviewMinutes}` : t.keyFailoverStateOff,
                      }),
                      react_jsx_runtime.jsx("span", { className: "dshfs-statMore", children: t.overviewJump }),
                    ],
                  }),
                ],
              }),
              // 二级切换（网页搜索 / 图片搜索 / 数据源）与界面语言合并为一行，语言在右边
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-subtabsBar",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-subtabs",
                    role: "tablist",
                    "aria-label": t.tabEngines,
                    children: [
                      ["web", t.subWeb],
                      ["image", t.subImage],
                      ["data", t.subData],
                    ].map(([subId, label]) =>
                      react_jsx_runtime.jsx("button", {
                        type: "button",
                        role: "tab",
                        "aria-selected": enginesSubTab === subId,
                        className: "dshfs-subtabItem" + (enginesSubTab === subId ? " dshfs-subtabItemActive" : ""),
                        onClick: () => setEnginesSubTab(subId),
                        children: label,
                      }, subId)
                    ),
                  }),
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-subtabsLang",
                    children: react_jsx_runtime.jsxs("div", {
                      className: "dshfs-fieldRow",
                      children: [
                        react_jsx_runtime.jsx("span", { className: "dshfs-label", children: t.uiLangLabel }),
                        react_jsx_runtime.jsxs(Dropdown, {
                          "aria-label": t.uiLangLabel,
                          value: ["en", "zh", "ru"].includes(localeId(uiLang)) ? localeId(uiLang) : "",
                          disabled: !ready || saving,
                          onChange: (e) => changeUiLang(e.target.value),
                          children: [
                            react_jsx_runtime.jsx("option", { value: "", children: t.uiLangAuto }),
                            react_jsx_runtime.jsx("option", { value: "en", children: t.uiLangEn }),
                            react_jsx_runtime.jsx("option", { value: "zh", children: t.uiLangZh }),
                            react_jsx_runtime.jsx("option", { value: "ru", children: t.uiLangRu }),
                          ],
                        }),
                      ],
                    }),
                  }),
                ],
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-subPane" + (enginesSubTab === "web" ? " dshfs-subPaneActive" : ""),
                children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                id: "dshfs-anchor-engines",
                "data-dsh-section": "engines",
                children: [
react_jsx_runtime.jsxs("div", {
                    className: "dshfs-label",
                    children: [
                      react_jsx_runtime.jsx(HintCard, { text: t.engineHint, children: t.searchEngine }),
                      react_jsx_runtime.jsx("span", { className: badgeClass, children: engineBadge(currentEngine) }),
                    ],
                  }),
                  react_jsx_runtime.jsx(Dropdown, {
                    value: provider,
                    disabled: !ready || saving,
                    onChange: (e) => select(e.target.value),
                    children: engineCatalog().map((engine) =>
                      react_jsx_runtime.jsx("option", {
                        value: engine.id,
                        disabled: engine.id !== "auto" && engine.id !== "multi" && engineDisabled(engine.id),
                        children: `${engineTitle(engine, activeUiLocale)}${engine.id !== "auto" && engine.id !== "multi" && engineDisabled(engine.id) ? " · " + t.priorityDisabled : ""}`,
                      }, engine.id)
                    ),
                  }),
                  currentEngine.link
                    ? react_jsx_runtime.jsx("a", {
                        className: "dshfs-link",
                        href: currentEngine.link,
                        target: "_blank",
                        rel: "noopener noreferrer",
                        children:
                          engineBadge(currentEngine) === "FREE" || !engineBadge(currentEngine)
                            ? t.visit
                            : t.getKey,
                      })
                    : null,
                ],
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.engineEnableHint, children: engineEnableLabel(t.engineEnable, enabledEngineCount, ENGINE_IDS.length + externalEngines.length) }),
                  }),
                  renderEngineWhitelist(),
                ],
              }),
                ],
              }),
              react_jsx_runtime.jsx("div", {
                className: "dshfs-subPane" + (enginesSubTab === "image" ? " dshfs-subPaneActive" : ""),
                children: renderImageSearchSection({
                  t,
                  saucenaoKey,
                  setSaucenaoKey,
                  googleVisionKey,
                  setGoogleVisionKey,
                  credConfigured,
                  keysConfigured,
                  deepseekConfigured: !!(credConfigured.deepseek || keysConfigured.deepseek || deepseekToolsKey.trim() || deepseekKey.trim()),
                  serpapiConfigured: !!(credConfigured.serpapi || keysConfigured.serpapi || serpapiKey.trim()),
                  ready,
                  saving,
                  markDirty: () => {
                    setDirty(true);
                    setFailed(false);
                    setSaveError("");
                  },
                  onOpenRouting: openRoutingEngine,
                }),
              }),
              react_jsx_runtime.jsx("div", {
                className: "dshfs-subPane" + (enginesSubTab === "data" ? " dshfs-subPaneActive" : ""),
                children:
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                id: "dshfs-anchor-data",
                "data-dsh-section": "data",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.dataHint, children: t.dataTitle }),
                  }, "domain-title"),
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-dataGrid",
                    children: [
                      react_jsx_runtime.jsxs("label", {
                        style: { display: "flex", flexDirection: "column", gap: "4px" },
                        children: [
                          react_jsx_runtime.jsx("span", { style: { fontSize: "12px" }, children: t.openalexKeyLabel }, "label"),
                          react_jsx_runtime.jsx("input", {
                            className: "dshfs-input",
                            type: "password",
                            autoComplete: "off",
                            spellCheck: false,
                            placeholder: credConfigured.openalex ? "••••••••" : t.domainKeyPlaceholder,
                            value: openalexKey,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setOpenalexKey(e.target.value);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }, "input"),
                        ],
                      }, "openalex"),
                      react_jsx_runtime.jsxs("label", {
                        style: { display: "flex", flexDirection: "column", gap: "4px" },
                        children: [
                          react_jsx_runtime.jsx("span", { style: { fontSize: "12px" }, children: t.semanticScholarKeyLabel }, "label"),
                          react_jsx_runtime.jsx("input", {
                            className: "dshfs-input",
                            type: "password",
                            autoComplete: "off",
                            spellCheck: false,
                            placeholder: credConfigured.semanticScholar ? "••••••••" : t.domainKeyPlaceholder,
                            value: semanticScholarKey,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setSemanticScholarKey(e.target.value);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }, "input"),
                        ],
                      }, "semanticScholar"),
                      react_jsx_runtime.jsxs("label", {
                        style: { display: "flex", flexDirection: "column", gap: "4px" },
                        children: [
                          react_jsx_runtime.jsx("span", { style: { fontSize: "12px" }, children: t.context7KeyLabel }, "label"),
                          react_jsx_runtime.jsx("input", {
                            className: "dshfs-input",
                            type: "password",
                            autoComplete: "off",
                            spellCheck: false,
                            placeholder: credConfigured.context7 ? "••••••••" : t.domainKeyPlaceholder,
                            value: context7Key,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setContext7Key(e.target.value);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }, "input"),
                        ],
                      }, "context7"),
                    ],
                  }, "domain-inputs"),
                ],
              }),
              }),
                ],
              }) : null,
              // Tab 3: 路由（回退优先级 / Key 故障切换 / 语言池）
              tabMounted("routing") ? react_jsx_runtime.jsxs("div", {
                className: "dshfs-tabPane" + (railActive === "routing" ? " dshfs-tabPaneActive" : ""),
                role: "tabpanel",
                "data-dsh-tab": "routing",
                children: [
              react_jsx_runtime.jsx("div", {
                className: "dshfs-subtabs",
                role: "tablist",
                "aria-label": t.tabRouting,
                children: [
                  ["fallback", t.routingSubFallback],
                  ["pools", t.routingSubPools],
                ].map(([subId, label]) =>
                  react_jsx_runtime.jsx("button", {
                    type: "button",
                    role: "tab",
                    "aria-selected": routingSubTab === subId,
                    className: "dshfs-subtabItem" + (routingSubTab === subId ? " dshfs-subtabItemActive" : ""),
                    onClick: () => setRoutingSubTab(subId),
                    children: label,
                  }, subId)
                ),
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-subPane" + (routingSubTab === "fallback" ? " dshfs-subPaneActive" : ""),
                children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                id: "dshfs-anchor-fallback",
                "data-dsh-section": "fallback",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.fallbackPriorityHint, children: t.fallbackPriority }),
                  }),
                  renderListFilter("fallback", fallbackOrder.filter((id) => matchesFilter("fallback", catalogEngine(id))).length, fallbackOrder.length),
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-priorityList",
                    children: fallbackOrder.map((engineId, index) => {
                      const engine = catalogEngine(engineId);
                      if (!engine) return null;
                      if (!matchesFilter("fallback", engine)) return null;
                      const isDisabled = engineDisabled(engineId);
                      // Positions stop matching the visible rows while filtered,
                      // so reordering is disabled rather than quietly wrong.
                      const locked = isFiltering("fallback");
                      // 开关状态：这个引擎是否在回退链上。
                      const onChain = chainEnabled.includes(engineId);
                      // p = 链上位置：前面开着几个，就是第几个。
                      // 关着就是 null —— 「不在链上」不是一个位置，不能显示 0。
                      const chainPosition = onChain
                        ? fallbackOrder.slice(0, index).filter((id) => chainEnabled.includes(id)).length + 1
                        : null;
                      return react_jsx_runtime.jsxs("div", {
                        className:
                          "dshfs-priorityRow" +
                          (isDisabled ? " dshfs-priorityRowDisabled" : "") +
                          (expandedEngine === engineId ? " dshfs-priorityRowExpanded" : "") +
                          (dragIndex === index ? " dshfs-priorityRowDragging" : "") +
                          (highlightedEngine === engineId ? " dshfs-priorityRowFlash" : ""),
                        "data-dsh-engine-row": engineId,
                        style: { flexWrap: "wrap" },
                        draggable: ready && !saving && !locked,
                        onDragStart: (e) => {
                          if (locked) return;
                          setDragIndex(index);
                          try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(index)); } catch {}
                        },
                        onDragOver: (e) => {
                          if (locked) return;
                          if (dragIndex !== null) {
                            e.preventDefault();
                            try { e.dataTransfer.dropEffect = "move"; } catch {}
                          }
                        },
                        onDrop: (e) => {
                          e.preventDefault();
                          if (locked) return;
                          const from = dragIndex;
                          setDragIndex(null);
                          if (from !== null && from !== index) moveFallbackEngineTo(from, index);
                        },
                        onDragEnd: () => setDragIndex(null),
                        children: [
                          react_jsx_runtime.jsx(PositionInput, { index, length: fallbackOrder.length, moveTo: moveFallbackEngineTo, locked, editScope: "fallback", chainPosition }),
                          react_jsx_runtime.jsxs("span", {
                            className: "dshfs-priorityName",
                            children: [
                              react_jsx_runtime.jsx("span", { className: "dshfs-priorityNameText", children: engineLabel(engine, activeUiLocale) }, "name"),
                              engineCostLabel(engine, activeUiLocale)
                                ? react_jsx_runtime.jsxs("span", {
                                    className: "dshfs-priorityTag",
                                    children: [
                                      react_jsx_runtime.jsx("span", { className: "dshfs-costDot", style: { background: engineCostGroup(engine)?.color ?? "#8e8e93" } }, "dot"),
                                      react_jsx_runtime.jsx("span", { children: engineCostLabel(engine, activeUiLocale) }, "text"),
                                    ],
                                  }, "tag")
                                : null,
                              isDisabled
                                ? react_jsx_runtime.jsx("span", { className: "dshfs-priorityTag dshfs-priorityTagMuted", children: t.priorityDisabled }, "disabled")
                                : null,
                            ],
                          }),
                          renderKeyStatus(engineId),
                          renderEngineKeyInput(engineId),
                          renderEngineSettingsButton(engineId),
                          // 开关：这个引擎是否进入回退链。
                          // 拖动不需要把手——整行都能拖，那个图标只是提示，删掉不影响功能。
                          react_jsx_runtime.jsx("button", {
                            type: "button",
                            role: "switch",
                            "aria-checked": onChain,
                            className: "dshfs-switch" + (onChain ? " dshfs-switchOn" : ""),
                            title: onChain ? t.chainDisable(labelOf(engine)) : t.chainEnable(labelOf(engine)),
                            "aria-label": onChain ? t.chainDisable(labelOf(engine)) : t.chainEnable(labelOf(engine)),
                            disabled: !ready || saving || locked,
                            onClick: () => toggleChainEngine(engineId),
                          }, "switch"),
                          expandedEngine === engineId ? renderEngineSettings(engineId) : null,
                        ],
                      }, engineId);
                    }),
                  }),
                  isFiltering("fallback") && fallbackOrder.every((id) => !matchesFilter("fallback", catalogEngine(id)))
                    ? react_jsx_runtime.jsx("p", { className: "dshfs-hint dshfs-filterEmpty", children: t.filterNoMatch })
                    : null,
                  isFiltering("fallback")
                    ? react_jsx_runtime.jsx("p", { className: "dshfs-hint dshfs-filterNote", children: t.filterReorderLocked })
                    : null,
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-fallbackAdd",
                    children: [
                      react_jsx_runtime.jsx("button", {
                        type: "button",
                        className: "dshfs-btn",
                        disabled: !ready || saving || (fallbackOrder.join(",") === normalizeFallbackOrder([]).join(",") && chainEnabled.join(",") === normalizeChainEnabled([]).join(",")),
                        onClick: () => {
                          setFallbackOrder(normalizeFallbackOrder([]));
                          setChainEnabled(normalizeChainEnabled([]));
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                        children: t.fallbackPriorityReset,
                      }),
                    ],
                  }),
                ],
              }),
              (() => {
                const gatewayCount = [deepseekToolsUrl, deepseekToolsKey, tavilyUrl, perplexityUrl]
                  .filter((val) => String(val ?? "").trim() !== "").length;
                return react_jsx_runtime.jsxs("div", {
                  className: "dshfs-segment",
                  children: [
                    react_jsx_runtime.jsxs("div", {
                      className: "dshfs-rowHead dshfs-foldHead",
                      onClick: () => setGatewaysOpen((open) => !open),
                      children: [
                        react_jsx_runtime.jsxs("div", {
                          className: "dshfs-label dshfs-labelRow",
                          children: [
                            react_jsx_runtime.jsx(HintCard, { text: t.customGatewaysHint, children: t.customGatewaysTitle }),
                            gatewayCount > 0
                              ? react_jsx_runtime.jsx("span", { className: "dshfs-badge dshfs-badgeKey", children: t.customGatewaysConfigured(gatewayCount) })
                              : null,
                          ],
                        }, "label"),
                        react_jsx_runtime.jsxs("div", {
                          className: "dshfs-foldActions",
                          onClick: (event) => event.stopPropagation(),
                          children: [
                            react_jsx_runtime.jsxs("button", {
                              type: "button",
                              className: "dshfs-toolToggle" + (gatewaysOpen ? " is-open" : ""),
                              "aria-expanded": gatewaysOpen,
                              onClick: () => setGatewaysOpen((open) => !open),
                              children: [
                                gatewaysOpen ? t.runtimeCollapse : t.runtimeExpand,
                                react_jsx_runtime.jsx("span", { className: "dshfs-toolChevron", "aria-hidden": true, children: "▾" }, "ch"),
                              ],
                            }, "toggle"),
                          ],
                        }, "actions"),
                      ],
                    }, "head"),
                    gatewaysOpen
                      ? react_jsx_runtime.jsxs("div", {
                          className: "dshfs-engineSettings",
                          children: [
                            engineSettingField("deepseekToolsUrl", t.deepseekToolsUrlLabel, deepseekToolsUrl, setDeepseekToolsUrl, {
                              placeholder: "https://api.deepseek.com/v1/tools/search",
                              hint: t.deepseekToolsUrlHint,
                            }),
                            engineSettingField("deepseekToolsKey", t.deepseekToolsKeyLabel, deepseekToolsKey, setDeepseekToolsKey, {
                              type: "password",
                              placeholder: "API key",
                              hint: t.deepseekToolsKeyHint,
                            }),
                            engineSettingField("tavilyUrl", t.tavilyUrlLabel, tavilyUrl, setTavilyUrl, {
                              placeholder: "https://api.tavily.com/search",
                              hint: t.tavilyUrlHint,
                            }),
                            engineSettingField("perplexityUrl", t.perplexityUrlLabel, perplexityUrl, setPerplexityUrl, {
                              placeholder: "https://api.perplexity.ai/chat/completions",
                              hint: t.perplexityUrlHint,
                            }),
                          ],
                        }, "body")
                      : null,
                  ],
                }, "customGateways");
              })(),
react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.fallbackOnHint, children: t.fallbackOnLabel }),
                  }),
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-platforms",
                    children: FAILURE_CLASSES.map((cls) => {
                      const checked = fallbackOn.includes(cls.id);
                      return react_jsx_runtime.jsxs("label", {
                        className: "dshfs-platform",
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              const on = e.target.checked;
                              setFallbackOn((prev) => (on ? [...new Set([...prev, cls.id])] : prev.filter((id) => id !== cls.id)));
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                          t[cls.labelKey],
                        ],
                      }, cls.id);
                    }),
                  }),
                ],
              }),

                                react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                id: "dshfs-anchor-keyfailover",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.keyFailoverHint, children: t.keyFailoverLabel }),
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-failoverRow",
                    children: [
                      react_jsx_runtime.jsx("span", {
                        className: "dshfs-hint",
                        children:
                          (quotaKeyFailover ? t.keyFailoverStateOn : t.keyFailoverStateOff) +
                          ((quotaKeyFailover !== false) !== failoverSaved ? " · " + t.unsaved : ""),
                      }),
                      react_jsx_runtime.jsx("button", {
                        type: "button",
                        id: "dshfs-keyfailover-switch",
                        role: "switch",
                        "aria-checked": quotaKeyFailover,
                        "aria-label": t.keyFailoverLabel,
                        title: t.keyFailoverLabel,
                        className: "dshfs-switch" + (quotaKeyFailover ? " dshfs-switchOn" : ""),
                        disabled: !ready || saving,
                        onClick: () => {
                          setQuotaKeyFailover((prev) => !prev);
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }),
                ],
              }),
                ],
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-subPane" + (routingSubTab === "pools" ? " dshfs-subPaneActive" : ""),
                children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-segment dshfs-poolPolicy",
                children: [
                  react_jsx_runtime.jsx("div", { className: "dshfs-label", children: t.poolPolicySection }, "section-label"),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-fieldRow",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-label",
                        children: react_jsx_runtime.jsx(HintCard, { text: t.poolPolicyWarn, children: t.poolPolicyLabel }),
                      }, "label"),
                      react_jsx_runtime.jsx(Dropdown, {
                        // 命名空间前缀：选项值不能和引擎 id（auto / multi）撞车。
                        value: `billed:${poolPolicy}`,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          const next = normalizePoolPolicy(String(e.target.value).replace(/^billed:/, ""));
                          setPoolPolicy(next);
                          if (next === "off") hidePoolWarn();
                          else flashPoolWarn();
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                        children: [
                          react_jsx_runtime.jsx("option", { value: "billed:off", children: t.poolPolicyOff }, "off"),
                          react_jsx_runtime.jsx("option", { value: "billed:auto", children: t.poolPolicyAuto }, "auto"),
                          react_jsx_runtime.jsx("option", { value: "billed:multi", children: t.poolPolicyMulti }, "multi"),
                        ],
                      }, "select"),
                    ],
                  }),
                  poolWarnVisible
                    ? react_jsx_runtime.jsx("p", { className: "dshfs-hint dshfs-warn", role: "status", "aria-live": "polite", children: t.poolPolicyWarn }, "warn")
                    : null,
                  react_jsx_runtime.jsxs("label", {
                    className: "dshfs-platform",
                    children: [
                      react_jsx_runtime.jsx("input", {
                        type: "checkbox",
                        checked: engineRotation,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setEngineRotation(e.target.checked);
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                      react_jsx_runtime.jsx(HintCard, { text: t.engineRotationHint, children: t.engineRotationLabel }),
                    ],
                  }),
                ],
              }),

          renderPoolField("zh", t.zhPoolLabel, zhPool, setZhPool, DEFAULT_ZH_POOL, false),
          renderPoolField("en", t.enPoolLabel, enPool, setEnPool, DEFAULT_EN_POOL, true),
          provider !== "auto" && provider !== "multi" && (zhPool.join(",") !== DEFAULT_ZH_POOL.join(",") || enPool.join(",") !== DEFAULT_EN_POOL.join(","))
            ? react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: t.languagePoolInactive })
            : null,
          renderCustomPools(),
                ],
              }),
                ],
              }) : null,
              // Tab 4: 行为（域名黑名单 / 安全搜索 / Bing 市场 / 全局开关 / 访问策略 / 会话规则）
              tabMounted("behavior") ? react_jsx_runtime.jsxs("div", {
                className: "dshfs-tabPane" + (railActive === "behavior" ? " dshfs-tabPaneActive" : ""),
                role: "tabpanel",
                "data-dsh-tab": "behavior",
                children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                id: "dshfs-anchor-behavior",
                "data-dsh-section": "behavior",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.blockedDomainsHint, children: t.blockedDomainsLabel }),
                  }),
                  react_jsx_runtime.jsx("textarea", {
                    className: "dshfs-textarea",
                    rows: 5,
                    placeholder: "csdn.net\n51cto.com",
                    value: blockedDomains,
                    spellCheck: false,
                    disabled: !ready || saving,
                    onChange: (e) => {
                      setBlockedDomains(e.target.value);
                      setDirty(true);
                      setFailed(false);
                      setSaveError("");
                    },
                  }),
                  (() => {
                    // 轻量提示：从不阻断保存，只告诉用户哪些行被自动处理了
                    const { stats } = parseBlockedDomains(blockedDomains);
                    if (stats.corrected === 0 && stats.dupes === 0 && stats.dropped === 0) return null;
                    return react_jsx_runtime.jsx("p", {
                      className: "dshfs-hint",
                      children: t.blockedDomainsWarn(stats.corrected, stats.dupes, stats.dropped),
                    });
                  })(),
                ],
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: t.safeSearchLabel,
                  }),
                  react_jsx_runtime.jsxs(Dropdown, {
                    value: safeSearch,
                    disabled: !ready || saving,
                    onChange: (e) => setSafeSearch(e.target.value),
                    children: [
                      react_jsx_runtime.jsx("option", { value: "off", children: t.safeSearchOff }, "off"),
                      react_jsx_runtime.jsx("option", { value: "moderate", children: t.safeSearchModerate }, "moderate"),
                      react_jsx_runtime.jsx("option", { value: "strict", children: t.safeSearchStrict }, "strict"),
                    ],
                  }),
                  react_jsx_runtime.jsx("p", {
                    className: "dshfs-hint",
                    children: t.safeSearchHint,
                  }),
                ],
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: t.bingMarketLabel,
                  }),
                  react_jsx_runtime.jsxs(Dropdown, {
                    value: bingMarket,
                    disabled: !ready || saving,
                    onChange: (e) => setBingMarket(e.target.value),
                    children: [
                      react_jsx_runtime.jsx("option", { value: "", children: t.marketAuto }, ""),
                      react_jsx_runtime.jsx("option", { value: "zh-CN", children: t.marketZhCN }, "zh-CN"),
                      react_jsx_runtime.jsx("option", { value: "zh-TW", children: t.marketZhTW }, "zh-TW"),
                      react_jsx_runtime.jsx("option", { value: "en-US", children: t.marketEnUS }, "en-US"),
                      react_jsx_runtime.jsx("option", { value: "en-GB", children: t.marketEnGB }, "en-GB"),
                      react_jsx_runtime.jsx("option", { value: "ru-RU", children: t.marketRuRU }, "ru-RU"),
                      react_jsx_runtime.jsx("option", { value: "ja-JP", children: t.marketJaJP }, "ja-JP"),
                      react_jsx_runtime.jsx("option", { value: "de-DE", children: t.marketDeDE }, "de-DE"),
                      react_jsx_runtime.jsx("option", { value: "fr-FR", children: t.marketFrFR }, "fr-FR"),
                      react_jsx_runtime.jsx("option", { value: "es-ES", children: t.marketEsES }, "es-ES"),
                      react_jsx_runtime.jsx("option", { value: "ko-KR", children: t.marketKoKR }, "ko-KR"),
                    ],
                  }),
                  react_jsx_runtime.jsx("p", {
                    className: "dshfs-hint",
                    children: t.bingMarketHint,
                  }),
                ],
              }),
              // #248：按定时来源 / sessionId / cwd / agentPreset 硬排除引擎（会话级，不改全局池）。
              (() => {
                const h = sessionPolicyEl;
                const hs = sessionPolicyEl;
                const baseOptions = catalog.filter((item) => item.id !== "auto" && item.id !== "multi");
                const markDirty = () => { setDirty(true); setFailed(false); setSaveError(""); };
                const toggleScheduled = (id, checked) => {
                  setSessionScheduledDisabled((prev) => checked
                    ? [...new Set([...prev, id])]
                    : prev.filter((item) => item !== id));
                  markDirty();
                };
                const updateRule = (index, patch) => {
                  setSessionPolicyRules((prev) => prev.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
                  markDirty();
                };
                const removeRule = (index) => {
                  setSessionPolicyRules((prev) => prev.filter((_, i) => i !== index));
                  markDirty();
                };
                const addRule = () => {
                  setSessionPolicyRules((prev) => [...prev, { enabled: true, sessionId: "", cwd: "", agentPreset: "", disabledEngines: [] }]);
                  markDirty();
                };
                const renderEngineChips = (selected, onToggle, extraSelected = []) => {
                  const chosen = new Set([...selected, ...extraSelected]);
                  const options = baseOptions.filter((item) => !engineDisabled(item.id) || chosen.has(item.id));
                  return h("div", {
                    className: "dshfs-toggles dshfs-exChips",
                    children: options.map((engine) => {
                      const checked = selected.includes(engine.id);
                      return h("label", {
                        className: "dshfs-exChip" + (checked ? " dshfs-exChipOn" : ""),
                        title: labelOf(engine) || engine.id,
                        key: engine.id,
                        children: [
                          h("input", {
                            type: "checkbox",
                            checked,
                            disabled: !ready || saving,
                            onChange: (e) => onToggle(engine.id, e.target.checked),
                          }),
                          h("span", { className: "dshfs-exChipName", children: engineShortName(engine, activeUiLocale) || engine.id }),
                        ],
                      });
                    }),
                  });
                };
                const fmtCount = (template, n) => String(template ?? "").replace("{n}", String(n));
                const hintLabel = (hint, label) => react_jsx_runtime.jsx(HintCard, {
                  text: hint,
                  children: label,
                });
                const fieldItem = (labelText, fieldKey, value, onChange) => hs("div", {
                  className: "dshfs-sessionField",
                  children: [
                    h("span", { className: "dshfs-sessionFieldLabel", children: labelText }),
                    h("input", {
                      type: "text",
                      className: "dshfs-input",
                      value: value ?? "",
                      placeholder: t.sessionRuleInputPlaceholder,
                      "aria-label": labelText,
                      disabled: !ready || saving,
                      onChange,
                    }),
                  ],
                }, fieldKey);
                return hs("div", {
                  className: "dshfs-field",
                  id: "dshfs-session-policy",
                  children: [
                    h("div", { className: "dshfs-label", children: hintLabel(t.sessionPolicyHint, t.sessionPolicyLabel) }),
                    hs("div", {
                      className: "dshfs-sessionPolicyBox",
                      children: [
                        hs("div", {
                          className: "dshfs-sessionSection",
                          children: [
                            hs("div", {
                              className: "dshfs-sessionSecHead",
                              children: [
                                h("div", { className: "dshfs-sessionSecTitle", children: hintLabel(t.sessionScheduledHint, t.sessionScheduledLabel) }),
                                h("span", { className: "dshfs-sessionCount", children: fmtCount(t.sessionSelectedCount, sessionScheduledDisabled.length) }),
                              ],
                            }),
                            renderEngineChips(sessionScheduledDisabled, toggleScheduled),
                          ],
                        }, "scheduled"),
                        hs("div", {
                          className: "dshfs-sessionSection",
                          children: [
                            hs("div", {
                              className: "dshfs-sessionSecHead",
                              children: [
                                h("div", { className: "dshfs-sessionSecTitle", children: hintLabel(t.sessionRulesHint, t.sessionRulesLabel) }),
                                h("button", {
                                  type: "button",
                                  className: "dshfs-btn dshfs-sessionAddBtn",
                                  disabled: !ready || saving || sessionPolicyRules.length >= 200,
                                  onClick: addRule,
                                  children: t.sessionRuleAdd,
                                }),
                              ],
                            }),
                            sessionPolicyRules.length === 0
                              ? h("div", { className: "dshfs-sessionEmpty", children: t.sessionRulesEmpty })
                              : null,
                            ...sessionPolicyRules.map((rule, index) => hs("div", {
                              className: "dshfs-sessionRule" + (rule.enabled === false ? " dshfs-sessionRuleOff" : ""),
                              "data-session-rule": String(index),
                              children: [
                                hs("div", {
                                  className: "dshfs-sessionRuleHead",
                                  children: [
                                    hs("div", {
                                      className: "dshfs-sessionRuleHeadLeft",
                                      children: [
                                        h("span", { className: "dshfs-sessionRuleName", children: fmtCount(t.sessionRuleTitle, index + 1) }),
                                        hs("label", {
                                          className: "dshfs-check",
                                          children: [
                                            h("input", {
                                              type: "checkbox",
                                              checked: rule.enabled !== false,
                                              disabled: !ready || saving,
                                              onChange: (e) => updateRule(index, { enabled: e.target.checked }),
                                            }),
                                            h("span", { children: t.sessionRuleEnabled }),
                                          ],
                                        }),
                                      ],
                                    }),
                                    h("button", {
                                      type: "button",
                                      className: "dshfs-btn dshfs-extRemoveBtn",
                                      disabled: !ready || saving,
                                      onClick: () => removeRule(index),
                                      children: t.poolRemove,
                                    }),
                                  ],
                                }),
                                hs("div", {
                                  className: "dshfs-sessionRuleBody",
                                  children: [
                                    hs("div", {
                                      className: "dshfs-sessionRuleGrid",
                                      children: [
                                        fieldItem(t.sessionRuleSessionId, "sessionId", rule.sessionId, (e) => updateRule(index, { sessionId: e.target.value })),
                                        fieldItem(t.sessionRuleCwd, "cwd", rule.cwd, (e) => updateRule(index, { cwd: e.target.value })),
                                        fieldItem(t.sessionRulePreset, "preset", rule.agentPreset, (e) => updateRule(index, { agentPreset: e.target.value })),
                                      ],
                                    }),
                                    hs("div", {
                                      className: "dshfs-sessionEngRow",
                                      children: [
                                        h("span", { className: "dshfs-sessionEngLabel", children: t.sessionRuleEngines }),
                                        h("span", { className: "dshfs-sessionCount", children: fmtCount(t.sessionSelectedCount, rule.disabledEngines.length) }),
                                      ],
                                    }),
                                    renderEngineChips(rule.disabledEngines, (engineId, checked) => {
                                      updateRule(index, {
                                        disabledEngines: checked
                                          ? [...new Set([...rule.disabledEngines, engineId])]
                                          : rule.disabledEngines.filter((item) => item !== engineId),
                                      });
                                    }, rule.disabledEngines),
                                  ],
                                }),
                              ],
                            }, "rule-" + index)),
                          ],
                        }, "rules"),
                      ],
                    }),
                  ],
                });
              })(),
              // 三个全局开关是一组，同处一行；窄屏由 CSS 自动换行。
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-toggles",
                    children: [
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-platform",
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: sidebarEntry,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setSidebarEntry(e.target.checked);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                          react_jsx_runtime.jsx(HintCard, { text: t.sidebarEntryHint, children: t.sidebarEntryLabel }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-platform",
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: slashCommands,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setSlashCommands(e.target.checked);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                          react_jsx_runtime.jsx(HintCard, { text: t.slashCommandsHint, children: t.slashCommandsLabel }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-platform",
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: composerSwitcher,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setComposerSwitcher(e.target.checked);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                          react_jsx_runtime.jsx(HintCard, { text: t.composerSwitcherHint, children: t.composerSwitcherLabel }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-platform",
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: activityPanel,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setActivityPanel(e.target.checked);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                          react_jsx_runtime.jsx(HintCard, { text: t.activityPanelHint, children: t.activityPanelLabel }),
                        ],
                      }),
                      // #200：面板关掉时这一项自动失效 —— 落盘唯一的读者就是面板。
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-platform",
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: activityPersist && activityPanel,
                            disabled: !ready || saving || !activityPanel,
                            onChange: (e) => {
                              setActivityPersist(e.target.checked);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                          react_jsx_runtime.jsx(HintCard, {
                            text: activityPanel ? t.activityPersistHint : t.activityPersistOffHint,
                            children: t.activityPersistLabel,
                          }),
                        ],
                      }),
                    ],
}),
                ],
              }),
              // 按引擎的访问策略：总开关「优先使用免 key 档」与 7 个双档引擎覆盖收进同一张卡片。
              react_jsx_runtime.jsx("div", {
                className: "dshfs-field",
                children: react_jsx_runtime.jsxs("div", {
                  className: "dshfs-accessPolicy",
                  children: [
                    react_jsx_runtime.jsxs("div", {
                      className: "dshfs-accessPolicyHead",
                      children: [
                        react_jsx_runtime.jsx("div", {
                          className: "dshfs-label",
                          children: react_jsx_runtime.jsx(HintCard, { text: t.engineAccessHint, children: t.engineAccessTitle }),
                        }),
                        react_jsx_runtime.jsxs("label", {
                          className: "dshfs-platform",
                          children: [
                            react_jsx_runtime.jsx("input", {
                              type: "checkbox",
                              checked: keylessFirst,
                              disabled: !ready || saving,
                              onChange: (e) => {
                                setKeylessFirst(e.target.checked);
                                setDirty(true);
                                setFailed(false);
                                setSaveError("");
                              },
                            }),
                            react_jsx_runtime.jsx(HintCard, { text: t.keylessFirstHint, children: t.keylessFirstLabel }),
                          ],
                        }),
                      ],
                    }),
                    react_jsx_runtime.jsx("div", {
                      className: "dshfs-accessPolicyGrid",
                      children: DUAL_TIER_ENGINE_IDS.map((id) => {
                        const mode = engineAccessPolicy[id] ?? "";
                        const warn = mode === "authOnly" && !hasConfiguredKey(id);
                        return react_jsx_runtime.jsxs("div", {
                          className:
                            "dshfs-accessPolicyRow"
                            + (mode ? " dshfs-accessPolicyRowSet" : "")
                            + (warn ? " dshfs-accessPolicyRowWarn" : ""),
                          children: [
                            react_jsx_runtime.jsxs("div", {
                              className: "dshfs-accessPolicyMain",
                              children: [
                                react_jsx_runtime.jsxs("span", {
                                  className: "dshfs-accessPolicyName",
                                  children: [
                                    react_jsx_runtime.jsx("span", { className: "dshfs-accessPolicyDot", "aria-hidden": "true" }),
                                    react_jsx_runtime.jsx("span", {
                                      className: "dshfs-accessPolicyEngine",
                                      children: engineLabel(catalogEngine(id), activeUiLocale) ?? id,
                                    }),
                                  ],
                                }),
                                react_jsx_runtime.jsx(Dropdown, {
                                  className: "dshfs-accessPolicySelect",
                                  value: mode,
                                  disabled: !ready || saving,
                                  "aria-label": `${t.engineAccessTitle} · ${id}`,
                                  onChange: (e) => {
                                    const value = e.target.value;
                                    setEngineAccessPolicy((prev) => {
                                      const next = { ...prev };
                                      if (value === "") delete next[id];
                                      else next[id] = value;
                                      return next;
                                    });
                                    setDirty(true);
                                    setFailed(false);
                                    setSaveError("");
                                  },
                                  children: [
                                    react_jsx_runtime.jsx("option", { value: "", children: t.engineAccessInherit }, "inherit"),
                                    react_jsx_runtime.jsx("option", { value: "keylessOnly", children: t.engineAccessKeylessOnly }, "keylessOnly"),
                                    react_jsx_runtime.jsx("option", { value: "keylessFirst", children: t.engineAccessKeylessFirst }, "keylessFirst"),
                                    react_jsx_runtime.jsx("option", { value: "authFirst", children: t.engineAccessAuthFirst }, "authFirst"),
                                    react_jsx_runtime.jsx("option", { value: "authOnly", children: t.engineAccessAuthOnly }, "authOnly"),
                                  ],
                                }),
                              ],
                            }),
                            warn
                              ? react_jsx_runtime.jsx("span", { className: "dshfs-accessPolicyWarn", children: t.engineAccessNoKey })
                              : null,
                          ],
                        }, id);
                      }),
                    }),
                  ],
                }),
              }),
                ],
              }) : null,
              // Tab 4: 抓取与性能
              tabMounted("fetch") ? react_jsx_runtime.jsxs("div", {
                className: "dshfs-tabPane" + (railActive === "fetch" ? " dshfs-tabPaneActive" : ""),
                role: "tabpanel",
                "data-dsh-tab": "fetch",
                children: [
              // 二级切换：网页抓取 (web_fetch) / 性能与搜索
              react_jsx_runtime.jsx("div", {
                className: "dshfs-subtabs",
                role: "tablist",
                "aria-label": t.tabFetch,
                children: [
                  ["chain", t.subFetchChain],
                  ["perf", t.subFetchPerf],
                ].map(([subId, label]) =>
                  react_jsx_runtime.jsx("button", {
                    type: "button",
                    role: "tab",
                    "aria-selected": fetchSubTab === subId,
                    className: "dshfs-subtabItem" + (fetchSubTab === subId ? " dshfs-subtabItemActive" : ""),
                    onClick: () => setFetchSubTab(subId),
                    children: label,
                  }, subId)
                ),
              }),
              // 子页 1：独立的 web_fetch 抓取模块（按实际串行顺序 T0 -> T1 -> T1.5 -> 云端兜底排列）
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-subPane" + (fetchSubTab === "chain" ? " dshfs-subPaneActive" : ""),
                id: "dshfs-anchor-fetch",
                "data-dsh-section": "fetch",
                children: [
                  react_jsx_runtime.jsx("p", {
                    className: "dshfs-fetchIntro",
                    children: t.fetchModuleHint,
                  }),
                  // 接管与网络
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-segment",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-fetchStepHead",
                        children: react_jsx_runtime.jsx("span", {
                          className: "dshfs-fetchStepTitle",
                          children: t.fetchGroupNetwork,
                        }),
                      }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-toggles",
                        children: [
                          react_jsx_runtime.jsxs("label", {
                            className: "dshfs-check",
                            children: [
                              react_jsx_runtime.jsx("input", {
                                type: "checkbox",
                                checked: fetchProviderTakeover,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setFetchProviderTakeover(e.target.checked);
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                              }),
                              react_jsx_runtime.jsx(HintCard, { text: t.fetchTakeoverHint, children: t.fetchTakeoverLabel }),
                            ],
                          }),
                          react_jsx_runtime.jsxs("label", {
                            className: "dshfs-check",
                            children: [
                              react_jsx_runtime.jsx("input", {
                                type: "checkbox",
                                checked: fetchProviderForce,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setFetchProviderForce(e.target.checked);
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                              }),
                              react_jsx_runtime.jsx(HintCard, { text: t.fetchForceHint, children: t.fetchForceLabel }),
                            ],
                          }),
                          react_jsx_runtime.jsxs("label", {
                            className: "dshfs-check",
                            children: [
                              react_jsx_runtime.jsx("input", {
                                type: "checkbox",
                                checked: fetchUsesSearchProxy,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setFetchUsesSearchProxy(e.target.checked);
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                              }),
                              react_jsx_runtime.jsx(HintCard, {
                                text: t.fetchProxyInheritHint,
                                children: t.fetchProxyInheritLabel,
                              }),
                            ],
                          }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-fetchGrid",
                        children: [
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-field",
                            children: [
                              react_jsx_runtime.jsx("div", {
                                className: "dshfs-label",
                                children: react_jsx_runtime.jsx(HintCard, {
                                  text: t.fetchProxyHint,
                                  children: t.fetchProxyLabel,
                                }),
                              }),
                              react_jsx_runtime.jsx("input", {
                                className: "dshfs-input",
                                type: "text",
                                placeholder: t.fetchProxyPlaceholder,
                                value: fetchProxy,
                                spellCheck: false,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setFetchProxy(e.target.value);
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                              }),
                            ],
                          }),
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-field",
                            children: [
                              react_jsx_runtime.jsx("div", {
                                className: "dshfs-label",
                                children: react_jsx_runtime.jsx(HintCard, {
                                  text: t.githubPrefixHint,
                                  children: t.githubPrefixLabel,
                                }),
                              }),
                              react_jsx_runtime.jsx("input", {
                                className: "dshfs-input",
                                type: "text",
                                placeholder: t.githubPrefixPlaceholder,
                                value: githubPrefix,
                                spellCheck: false,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setGithubPrefix(e.target.value);
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                              }),
                            ],
                          }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-field",
                        children: [
                          react_jsx_runtime.jsx("div", {
                            className: "dshfs-label",
                            children: react_jsx_runtime.jsx(HintCard, {
                              text: t.fakeIpCidrsHint,
                              children: t.fakeIpCidrsLabel,
                            }),
                          }),
                          react_jsx_runtime.jsx("textarea", {
                            className: "dshfs-textarea",
                            rows: 2,
                            placeholder: "198.18.0.0/15",
                            value: allowFakeIpCidrs,
                            spellCheck: false,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setAllowFakeIpCidrs(e.target.value);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                        ],
                      }),
                    ],
                  }),
                  // T0: DeepSeek 官方抓取（可选）
                  (() => {
                    const fetchTrimmed = String(deepseekFetchUrl ?? "").trim();
                    const fetchEnabled = fetchTrimmed !== "";
                    const isCustomFetchUrl = fetchEnabled && !OFFICIAL_DEEPSEEK_FETCH_RE.test(fetchTrimmed);
                    return react_jsx_runtime.jsxs("div", {
                      className: "dshfs-segment",
                      children: [
                        react_jsx_runtime.jsx("div", {
                          className: "dshfs-fetchStepHead",
                          children: react_jsx_runtime.jsxs("span", {
                            className: "dshfs-fetchStepTitle",
                            children: [
                              react_jsx_runtime.jsx("span", { className: "dshfs-badge", children: "T0" }, "tier"),
                              t.fetchTierT0Title,
                              react_jsx_runtime.jsx("span", { className: "dshfs-badge dshfs-badgeKey", children: t.fetchBadgeOptional }, "opt"),
                              isCustomFetchUrl
                                ? react_jsx_runtime.jsx("span", { className: "dshfs-badge dshfs-badgeKey", children: t.deepseekFetchCustomBadge }, "custom")
                                : null,
                            ],
                          }),
                        }),
                        react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: t.fetchTierT0Desc }),
                        react_jsx_runtime.jsxs("div", {
                          className: "dshfs-fetchToggleRow",
                          children: [
                            react_jsx_runtime.jsx("button", {
                              type: "button",
                              role: "switch",
                              "aria-checked": fetchEnabled,
                              "aria-label": t.deepseekFetchToggleLabel,
                              className: "dshfs-switch" + (fetchEnabled ? " dshfs-switchOn" : ""),
                              disabled: !ready || saving,
                              onClick: () => {
                                setDeepseekFetchUrl(fetchEnabled ? "" : "https://api.deepseek.com/v1/tools");
                                markEngineDirty();
                              },
                            }),
                            react_jsx_runtime.jsx("span", { className: "dshfs-label", children: t.deepseekFetchToggleLabel }),
                          ],
                        }),
                        react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: t.deepseekFetchToggleHint }),
                      ],
                    }, "fetchTierT0");
                  })(),
                  // T1: 本地直连与正文抽取
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-segment",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-fetchStepHead",
                        children: react_jsx_runtime.jsxs("span", {
                          className: "dshfs-fetchStepTitle",
                          children: [
                            react_jsx_runtime.jsx("span", { className: "dshfs-badge", children: "T1" }, "tier"),
                            t.fetchTierT1Title,
                            react_jsx_runtime.jsx("span", { className: "dshfs-badge dshfs-badgeFree", children: t.fetchBadgeFree }, "free"),
                          ],
                        }),
                      }),
                      react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: t.fetchTierT1Desc }),
                      // #250：正文抽取三选一（关闭 / 内置 simple / 外部命令 cli）。
                      // T1 和 T1.5 都生效，与浏览器开关无关。
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-field",
                        children: [
                          react_jsx_runtime.jsx("div", {
                            className: "dshfs-label",
                            children: react_jsx_runtime.jsx(HintCard, {
                              text: t.extractHint,
                              children: t.extractLabel,
                            }),
                          }),
                          react_jsx_runtime.jsx(Dropdown, {
                            value: extract,
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setExtract(["off", "simple", "cli"].includes(e.target.value) ? e.target.value : "off");
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                            children: [
                              react_jsx_runtime.jsx("option", { value: "off", children: t.extractModeOff }, "off"),
                              react_jsx_runtime.jsx("option", { value: "simple", children: t.extractModeSimple }, "simple"),
                              react_jsx_runtime.jsx("option", { value: "cli", children: t.extractModeCli }, "cli"),
                            ],
                          }),
                          extract === "cli"
                            ? react_jsx_runtime.jsxs("div", {
                                className: "dshfs-field",
                                children: [
                                  react_jsx_runtime.jsx("div", {
                                    className: "dshfs-label",
                                    children: react_jsx_runtime.jsx(HintCard, {
                                      text: t.extractCommandHint,
                                      children: t.extractCommandLabel,
                                    }),
                                  }),
                                  react_jsx_runtime.jsx("input", {
                                    className: "dshfs-input",
                                    type: "text",
                                    placeholder: t.extractCommandPlaceholder,
                                    value: extractCommand,
                                    spellCheck: false,
                                    disabled: !ready || saving,
                                    onChange: (e) => {
                                      setExtractCommand(e.target.value);
                                      setDirty(true);
                                      setFailed(false);
                                      setSaveError("");
                                    },
                                  }),
                                ],
                              })
                            : null,
                          extract === "cli"
                            ? react_jsx_runtime.jsxs("div", {
                                className: "dshfs-field",
                                children: [
                                  react_jsx_runtime.jsx("div", {
                                    className: "dshfs-label",
                                    children: react_jsx_runtime.jsx(HintCard, {
                                      text: t.extractArgsHint,
                                      children: t.extractArgsLabel,
                                    }),
                                  }),
                                  react_jsx_runtime.jsx("textarea", {
                                    className: "dshfs-textarea",
                                    rows: 3,
                                    placeholder: t.extractArgsPlaceholder,
                                    value: extractArgs,
                                    spellCheck: false,
                                    disabled: !ready || saving,
                                    onChange: (e) => {
                                      setExtractArgs(e.target.value);
                                      setDirty(true);
                                      setFailed(false);
                                      setSaveError("");
                                    },
                                  }),
                                ],
                              })
                            : null,
                        ],
                      }),
                    ],
                  }),
                  // T1.5: 本地无头浏览器
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-segment",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-fetchStepHead",
                        children: react_jsx_runtime.jsxs("span", {
                          className: "dshfs-fetchStepTitle",
                          children: [
                            react_jsx_runtime.jsx("span", { className: "dshfs-badge", children: "T1.5" }, "tier"),
                            t.fetchTierT15Title,
                            react_jsx_runtime.jsx("span", { className: "dshfs-badge dshfs-badgeFree", children: t.fetchBadgeFree }, "free"),
                          ],
                        }),
                      }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-field",
                        children: [
                          react_jsx_runtime.jsxs("label", {
                            className: "dshfs-platform",
                            children: [
                              react_jsx_runtime.jsx("input", {
                                type: "checkbox",
                                checked: browserFetch,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setBrowserFetch(e.target.checked);
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                              }),
                              t.browserFetchLabel,
                            ],
                          }),
                          react_jsx_runtime.jsx("p", {
                            className: "dshfs-hint",
                            children: t.browserFetchHint,
                          }),
                          // #160：浏览器路径只在启用 T1.5 时才有意义。
                          browserFetch
                            ? react_jsx_runtime.jsxs("div", {
                                className: "dshfs-field",
                                children: [
                                  react_jsx_runtime.jsx("div", {
                                    className: "dshfs-label",
                                    children: react_jsx_runtime.jsx(HintCard, {
                                      text: t.browserPathHint,
                                      children: t.browserPathLabel,
                                    }),
                                  }),
                                  react_jsx_runtime.jsx("input", {
                                    className: "dshfs-input",
                                    type: "text",
                                    placeholder: t.browserPathPlaceholder,
                                    value: browserPath,
                                    spellCheck: false,
                                    disabled: !ready || saving,
                                    onChange: (e) => {
                                      setBrowserPath(e.target.value);
                                      setDirty(true);
                                      setFailed(false);
                                      setSaveError("");
                                    },
                                  }),
                                ],
                              })
                            : null,
                          browserFetch
                            ? react_jsx_runtime.jsxs("div", {
                                className: "dshfs-fetchGrid",
                                children: [
                                  react_jsx_runtime.jsxs("div", {
                                    className: "dshfs-field",
                                    children: [
                                      react_jsx_runtime.jsx("div", {
                                        className: "dshfs-label",
                                        children: react_jsx_runtime.jsx(HintCard, {
                                          text: t.browserBackendHint,
                                          children: t.browserBackendLabel,
                                        }),
                                      }),
                                      react_jsx_runtime.jsx(Dropdown, {
                                        value: browserBackend,
                                        disabled: !ready || saving,
                                        onChange: (e) => {
                                          setBrowserBackend(e.target.value);
                                          setDirty(true);
                                          setFailed(false);
                                          setSaveError("");
                                        },
                                        children: [
                                          react_jsx_runtime.jsx("option", { value: "", children: t.browserBackendAuto }, "inherit"),
                                          react_jsx_runtime.jsx("option", { value: "chromium", children: t.browserBackendChromium }, "chromium"),
                                          react_jsx_runtime.jsx("option", { value: "moli", children: t.browserBackendMoli }, "moli"),
                                        ],
                                      }),
                                    ],
                                  }),
                                  react_jsx_runtime.jsxs("div", {
                                    className: "dshfs-field",
                                    children: [
                                      react_jsx_runtime.jsx("div", {
                                        className: "dshfs-label",
                                        children: react_jsx_runtime.jsx(HintCard, {
                                          text: t.browserProxyHint,
                                          children: t.browserProxyLabel,
                                        }),
                                      }),
                                      // 设置页不用原生 <select>：它的弹层由系统绘制，跟卡片主题对不上。
                                      react_jsx_runtime.jsx(Dropdown, {
                                        value: browserProxy,
                                        disabled: !ready || saving,
                                        onChange: (e) => {
                                          setBrowserProxy(e.target.value);
                                          setDirty(true);
                                          setFailed(false);
                                          setSaveError("");
                                        },
                                        children: [
                                          react_jsx_runtime.jsx("option", { value: "system", children: t.browserProxySystem }, "system"),
                                          react_jsx_runtime.jsx("option", { value: "direct", children: t.browserProxyDirect }, "direct"),
                                          react_jsx_runtime.jsx("option", { value: "follow", children: t.browserProxyFollow }, "follow"),
                                        ],
                                      }),
                                    ],
                                  }),
                                ],
                              })
                            : null,
                        ],
                      }),
                    ],
                  }),
                  // T2+: 云端兜底层
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-segment",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-fetchStepHead",
                        children: react_jsx_runtime.jsxs("span", {
                          className: "dshfs-fetchStepTitle",
                          children: [
                            react_jsx_runtime.jsx("span", { className: "dshfs-badge", children: "T2+" }, "tier"),
                            t.fetchTierCloudTitle,
                            react_jsx_runtime.jsx("span", { className: "dshfs-badge dshfs-badgeMulti", children: t.fetchBadgeFallback }, "fb"),
                          ],
                        }),
                      }),
                      react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: t.fetchTierCloudDesc }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-fetchGridTriple",
                        children: [
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-field",
                            children: [
                              react_jsx_runtime.jsx("div", {
                                className: "dshfs-label",
                                children: react_jsx_runtime.jsx(HintCard, {
                                  text: t.fetchProTierHint,
                                  children: t.fetchProTierLabel,
                                }),
                              }),
                              react_jsx_runtime.jsxs(Dropdown, {
                                value: fetchProTier,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  const next = e.target.value;
                                  setFetchProTier(next === "afterBrowser" || next === "beforeExa" ? next : "off");
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                                children: [
                                  react_jsx_runtime.jsx("option", { value: "off", children: t.fetchProTierOff }),
                                  react_jsx_runtime.jsx("option", { value: "afterBrowser", children: t.fetchProTierAfterBrowser }),
                                  react_jsx_runtime.jsx("option", { value: "beforeExa", children: t.fetchProTierBeforeExa }),
                                ],
                              }),
                            ],
                          }),
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-field",
                            children: [
                              react_jsx_runtime.jsx("div", {
                                className: "dshfs-label",
                                children: react_jsx_runtime.jsx(HintCard, {
                                  text: t.fetchPreferHint,
                                  children: t.fetchPreferLabel,
                                }),
                              }),
                              react_jsx_runtime.jsxs(Dropdown, {
                                value: fetchPrefer,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setFetchPrefer(e.target.value === "firecrawl" ? "firecrawl" : "exa");
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                                children: [
                                  react_jsx_runtime.jsx("option", { value: "exa", children: t.fetchPreferExa }),
                                  react_jsx_runtime.jsx("option", { value: "firecrawl", children: t.fetchPreferFirecrawl }),
                                ],
                              }),
                            ],
                          }),
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-field",
                            children: [
                              react_jsx_runtime.jsx("div", {
                                className: "dshfs-label",
                                children: react_jsx_runtime.jsx(HintCard, { text: t.parallelFetchHint, children: t.parallelFetchLabel }),
                              }),
                              react_jsx_runtime.jsxs(Dropdown, {
                                value: parallelFetch,
                                disabled: !ready || saving,
                                onChange: (e) => {
                                  setParallelFetch(e.target.value);
                                  setDirty(true);
                                  setFailed(false);
                                  setSaveError("");
                                },
                                children: [
                                  react_jsx_runtime.jsx("option", { value: "off", children: t.parallelFetchOff }),
                                  react_jsx_runtime.jsx("option", { value: "ask", children: t.parallelFetchAsk }),
                                  react_jsx_runtime.jsx("option", { value: "keyless", children: t.parallelFetchKeyless }),
                                  react_jsx_runtime.jsx("option", { value: "keyed", children: t.parallelFetchKeyed }),
                                ],
                              }),
                            ],
                          }),
                        ],
                      }),
                    ],
                  }),
                  // 独立高级卡片：自定义兼容抓取网关（与「路由」页底部对称，默认折叠）
                  (() => {
                    const fetchTrimmed = String(deepseekFetchUrl ?? "").trim();
                    const isCustomFetchUrl = fetchTrimmed !== "" && !OFFICIAL_DEEPSEEK_FETCH_RE.test(fetchTrimmed);
                    const fetchGatewayCount = (isCustomFetchUrl ? 1 : 0) + (String(deepseekFetchKey ?? "").trim() !== "" ? 1 : 0);
                    return react_jsx_runtime.jsxs("div", {
                      className: "dshfs-segment",
                      children: [
                        react_jsx_runtime.jsxs("div", {
                          className: "dshfs-rowHead dshfs-foldHead",
                          onClick: () => setFetchGatewayOpen((open) => !open),
                          children: [
                            react_jsx_runtime.jsxs("div", {
                              className: "dshfs-label dshfs-labelRow",
                              children: [
                                react_jsx_runtime.jsx(HintCard, { text: t.fetchGatewayHint, children: t.fetchGatewayTitle }),
                                fetchGatewayCount > 0
                                  ? react_jsx_runtime.jsx("span", { className: "dshfs-badge dshfs-badgeKey", children: t.customGatewaysConfigured(fetchGatewayCount) })
                                  : null,
                              ],
                            }, "label"),
                            react_jsx_runtime.jsx("div", {
                              className: "dshfs-foldActions",
                              onClick: (event) => event.stopPropagation(),
                              children: react_jsx_runtime.jsxs("button", {
                                type: "button",
                                className: "dshfs-toolToggle" + (fetchGatewayOpen ? " is-open" : ""),
                                "aria-expanded": fetchGatewayOpen,
                                onClick: () => setFetchGatewayOpen((open) => !open),
                                children: [
                                  fetchGatewayOpen ? t.runtimeCollapse : t.runtimeExpand,
                                  react_jsx_runtime.jsx("span", { className: "dshfs-toolChevron", "aria-hidden": true, children: "▾" }, "ch"),
                                ],
                              }, "toggle"),
                            }, "actions"),
                          ],
                        }, "head"),
                        fetchGatewayOpen
                          ? react_jsx_runtime.jsxs("div", {
                              className: "dshfs-engineSettings",
                              children: [
                                engineSettingField("deepseekFetchUrl", t.deepseekFetchUrlLabel, fetchTrimmed === "https://api.deepseek.com/v1/tools" ? "" : deepseekFetchUrl, setDeepseekFetchUrl, {
                                  placeholder: "http://127.0.0.1:3000/v1",
                                  hint: t.deepseekFetchUrlHint,
                                }),
                                engineSettingField("deepseekFetchKey", t.deepseekFetchKeyLabel, deepseekFetchKey, setDeepseekFetchKey, {
                                  type: "password",
                                  placeholder: "API key",
                                  hint: t.deepseekFetchKeyHint,
                                }),
                              ],
                            }, "body")
                          : null,
                      ],
                    }, "customFetchGateway");
                  })(),
                ],
              }),
              // 子页 2：性能、搜索代理、凭据存储与平台搜索（分三张卡片）
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-subPane" + (fetchSubTab === "perf" ? " dshfs-subPaneActive" : ""),
                children: [
              // 卡片 1：网络与凭据存储
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-segment",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-fetchStepHead",
                    children: react_jsx_runtime.jsx("span", {
                      className: "dshfs-fetchStepTitle",
                      children: t.perfGroupNetworkKeys,
                    }),
                  }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  // 长说明进悬停卡片：文本框只留标签，与同段其它开关一致。
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, {
                      text: t.searchProxyHint,
                      children: t.searchProxyLabel,
                    }),
                  }),
                  react_jsx_runtime.jsx("input", {
                    className: "dshfs-input",
                    type: "text",
                    placeholder: t.searchProxyPlaceholder,
                    value: searchProxy,
                    spellCheck: false,
                    disabled: !ready || saving,
                    onChange: (e) => {
                      setSearchProxy(e.target.value);
                      setDirty(true);
                      setFailed(false);
                      setSaveError("");
                    },
                  }),
                ],
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsx("p", {
                    className: "dshfs-hint",
                    children: t.keysHint,
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-fieldRow",
                    children: [
                      react_jsx_runtime.jsx("label", {
                        className: "dshfs-label",
                        children: react_jsx_runtime.jsx(HintCard, {
                          text: keyStorage === "credentials" ? t.keyStorageCredHint(credConfigured) : t.keyStorageSettingsHint,
                          children: t.keyStorage,
                        }),
                      }),
                      react_jsx_runtime.jsxs(Dropdown, {
                        value: keyStorage,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setKeyStorage(e.target.value);
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                        children: [
                          react_jsx_runtime.jsx("option", { value: "credentials", children: t.keyStorageCred }),
                          react_jsx_runtime.jsx("option", { value: "settings", children: t.keyStorageSettings }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
                ],
              }),
              // 卡片 2：平台快捷搜索
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-segment",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-fetchStepHead",
                    children: react_jsx_runtime.jsx("span", {
                      className: "dshfs-fetchStepTitle",
                      children: t.perfGroupPlatforms,
                    }),
                  }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.platformHint, children: t.platformSearch }),
                  }),
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-platforms",
                    children: [
                      ["github", "GitHub"], ["v2ex", "V2EX"], ["bilibili", "Bilibili"], ["reddit", "Reddit"],
                      ["hn", "Hacker News"], ["stackoverflow", "Stack Overflow"], ["wikipedia", "Wikipedia"], ["npm", "npm"],
                      ["youtube", "YouTube"], ["vimeo", "Vimeo"], ["juejin", "掘金"], ["douban", "豆瓣"], ["qiita", "Qiita"], ["x", "X (Twitter)"],
                    ].map(([id, label]) =>
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-platform",
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: platforms.includes(id),
                            disabled: !ready || saving,
                            onChange: (e) => {
                              setPlatforms((prev) =>
                                e.target.checked ? [...prev, id] : prev.filter((p) => p !== id)
                              );
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                          label,
                        ],
                      }, id)
                    ),
                  }),
                ],
              }),
                ],
              }),
              // 卡片 3：缓存、档位与预算
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-segment",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-fetchStepHead",
                    children: react_jsx_runtime.jsx("span", {
                      className: "dshfs-fetchStepTitle",
                      children: t.perfGroupCacheBudget,
                    }),
                  }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-cacheRow",
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-field",
                    id: "dshfs-anchor-performance",
                    "data-dsh-section": "performance",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-label",
                        children: react_jsx_runtime.jsx(HintCard, { text: t.cacheTtlHint, children: t.cacheTtl }),
                      }),
                      react_jsx_runtime.jsx("input", {
                        id: "dshfs-cache-ttl-input",
                        className: "dshfs-input dshfs-ttl",
                        type: "number",
                        min: 0,
                        max: 5,
                        step: 1,
                        value: cacheTtl,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setCacheTtl(Number(e.target.value));
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-field",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-label",
                        children: react_jsx_runtime.jsx(HintCard, { text: t.fetchCacheTtlHint, children: t.fetchCacheTtl }),
                      }),
                      react_jsx_runtime.jsx("input", {
                        id: "dshfs-fetch-cache-ttl-input",
                        className: "dshfs-input dshfs-ttl",
                        type: "number",
                        min: 0,
                        max: 5,
                        step: 1,
                        value: fetchCacheTtl,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setFetchCacheTtl(Number(e.target.value));
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }),
                ],
              }),
              // 搜索档位（统一后的单一档位）：路由、默认预算、并发上限和目标源数都由
              // 同一张 SEARCH_TIERS 表驱动；下面三个数字可手动覆盖档位默认值。
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, {
                      text: t.searchProfileHint(SEARCH_TIERS),
                      children: t.searchProfile,
                    }),
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-tierGroups",
                    children: [
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-tierGroup",
                        children: [
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-tierGroupHead",
                            children: [
                              react_jsx_runtime.jsx("span", { className: "dshfs-tierGroupLabel", children: t.searchProfileSingleGroup }),
                              react_jsx_runtime.jsx("span", { className: "dshfs-tierGroupDesc", children: t.searchProfileSingleGroupHint }),
                            ],
                          }),
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-presetRow",
                            children: [
                              ...[
                                ["fast", `Fast · ${SEARCH_TIERS.fast.budgetMs / 1000}s`],
                                ["normal", `Normal · ${SEARCH_TIERS.off.budgetMs / 1000}s`],
                              ].map(([id, label]) => {
                                const active = singleTierNormalized === id;
                                return react_jsx_runtime.jsx("button", {
                                  type: "button",
                                  className: "dshfs-presetBtn" + (active ? " is-active" : ""),
                                  disabled: !ready || saving,
                                  "aria-pressed": active,
                                  onClick: () => applySingleTier(id),
                                  children: label,
                                }, id);
                              }),
                              react_jsx_runtime.jsx("span", { className: "dshfs-hedgeDivider", "aria-hidden": true }, "hedge-sep"),
                              react_jsx_runtime.jsxs("span", {
                                className: "dshfs-hedgePill" + (hedgeEnabled ? " is-active" : ""),
                                children: [
                                  react_jsx_runtime.jsx("button", {
                                    type: "button",
                                    className: "dshfs-hedgeBtn",
                                    disabled: !ready || saving,
                                    "aria-pressed": hedgeEnabled,
                                    onClick: () => {
                                      setHedgeEnabled((prev) => !prev);
                                      setDirty(true);
                                      setFailed(false);
                                      setSaveError("");
                                    },
                                    children: t.hedgeLabel,
                                  }, "toggle"),
                                  react_jsx_runtime.jsx(HintCard, {
                                    text: t.hedgeHint,
                                    children: "",
                                  }, "hint"),
                                  react_jsx_runtime.jsx("span", { className: "dshfs-hedgeSep", "aria-hidden": true }, "sep"),
                                  react_jsx_runtime.jsx("input", {
                                    className: "dshfs-hedgeInput",
                                    type: "number",
                                    min: HEDGE_DELAY_MIN_MS / 1000,
                                    max: HEDGE_DELAY_MAX_MS / 1000,
                                    step: HEDGE_DELAY_STEP_MS / 1000,
                                    "aria-label": `${t.hedgeLabel} (${t.hedgeDelayUnit})`,
                                    value: hedgeDelaySec,
                                    disabled: !hedgeEnabled || !ready || saving,
                                    onChange: (e) => {
                                      setHedgeDelaySec(e.target.value);
                                      setDirty(true);
                                      setFailed(false);
                                      setSaveError("");
                                    },
                                  }, "delay"),
                                  react_jsx_runtime.jsx("span", { className: "dshfs-hedgeUnit", children: t.hedgeDelayUnit }, "unit"),
                                ],
                              }, "hedge"),
                            ],
                          }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-tierGroup",
                        children: [
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-tierGroupHead",
                            children: [
                              react_jsx_runtime.jsx("span", { className: "dshfs-tierGroupLabel", children: t.searchProfileMultiGroup }),
                              react_jsx_runtime.jsx("span", { className: "dshfs-tierGroupDesc", children: t.searchProfileMultiGroupHint }),
                            ],
                          }),
                          react_jsx_runtime.jsx("div", {
                            className: "dshfs-presetRow",
                            children: [
                              ["balanced", `Balanced · ${SEARCH_TIERS.balanced.budgetMs / 1000}s · ${SEARCH_TIERS.balanced.maxEngines}/${SEARCH_TIERS.balanced.minSources}`],
                              ["deep", `Deep · ${SEARCH_TIERS.deep.budgetMs / 1000}s · ${SEARCH_TIERS.deep.maxEngines}/${SEARCH_TIERS.deep.minSources}`],
                              ["unlimited", `Unlimited · ${SEARCH_TIERS.off.budgetMs / 1000}s · ∞/1`],
                              ["custom", customTierLabel],
                            ].map(([id, label]) => {
                              const active = multiTierNormalized === id;
                              return react_jsx_runtime.jsx("button", {
                                type: "button",
                                className: "dshfs-presetBtn" + (active ? " is-active" : ""),
                                disabled: !ready || saving,
                                "aria-pressed": active,
                                title: id === "custom" ? t.searchProfileCustomHint : undefined,
                                onClick: () => (id === "custom" ? enterCustomTier() : applyMultiTier(id)),
                                children: label,
                              }, id);
                            }),
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-tierNumeric",
                children: [
                  react_jsx_runtime.jsx("div", { className: "dshfs-tierNumericHead", children: t.searchProfileNumericGroupLabel }),
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-multiGrid dshfs-tierNumericGrid",
                    children: [
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-cell",
                        children: [
                          react_jsx_runtime.jsx("div", {
                            className: "dshfs-label",
                            children: react_jsx_runtime.jsx(HintCard, {
                              text: t.searchBudgetMsHint(SEARCH_TIERS, SEARCH_BUDGET_MIN_MS, SEARCH_BUDGET_MAX_MS, SEARCH_BUDGET_STEP_MS),
                              children: t.searchBudgetMs,
                            }),
                          }),
                          react_jsx_runtime.jsx("input", {
                            className: "dshfs-input dshfs-ttl",
                            type: "number",
                            min: 0,
                            max: SEARCH_BUDGET_MAX_MS / 1000,
                            step: SEARCH_BUDGET_STEP_MS / 1000,
                            "aria-label": t.searchBudgetMs,
                            title: !customActive ? t.searchProfileCustomLockedHint : undefined,
                            value: displayBudgetSec,
                            disabled: !customActive || !ready || saving,
                            onChange: (e) => {
                              setSearchBudgetSec(e.target.value);
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                        ],
                      }, "searchBudget"),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-cell",
                        children: [
                          react_jsx_runtime.jsx("div", { className: "dshfs-label", children: react_jsx_runtime.jsx(HintCard, { text: t.multiMaxEnginesHint, children: t.multiMaxEngines }) }),
                          react_jsx_runtime.jsx("input", {
                            className: "dshfs-input dshfs-ttl",
                            type: "text",
                            inputMode: "numeric",
                            placeholder: "∞",
                            "aria-label": t.multiMaxEngines,
                            title: !customActive ? t.searchProfileCustomLockedHint : undefined,
                            value: displayMaxEnginesText,
                            disabled: !customActive || !ready || saving,
                            onFocus: () => setMaxEnginesEditing(true),
                            onBlur: () => setMaxEnginesEditing(false),
                            onChange: (e) => {
                              const raw = String(e.target.value ?? "").trim();
                              if (raw === "" || raw === "∞" || raw.toLowerCase() === "infinity") {
                                setMultiMaxEngines(0);
                              } else {
                                const digits = raw.replace(/\D+/g, "");
                                const parsed = digits === "" ? 0 : Math.min(Math.max(Number(digits) || 0, 0), 24);
                                setMultiMaxEngines(parsed);
                              }
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                        ],
                      }, "maxEngines"),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-cell",
                        children: [
                          react_jsx_runtime.jsx("div", { className: "dshfs-label", children: react_jsx_runtime.jsx(HintCard, { text: t.multiMinSourcesHint, children: t.multiMinSources }) }),
                          react_jsx_runtime.jsx("input", {
                            className: "dshfs-input dshfs-ttl",
                            type: "number",
                            min: 0,
                            max: 12,
                            step: 1,
                            "aria-label": t.multiMinSources,
                            title: !customActive ? t.searchProfileCustomLockedHint : undefined,
                            value: displayMinSources,
                            disabled: !customActive || !ready || saving,
                            onChange: (e) => {
                              setMultiMinSources(Math.max(Number(e.target.value) || 0, 0));
                              setDirty(true);
                              setFailed(false);
                              setSaveError("");
                            },
                          }),
                        ],
                      }, "minSources"),
                    ],
                  }),
                ],
              }),
              react_jsx_runtime.jsx("div", {
                className: "dshfs-budgetGrid",
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-budgetCell",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-label",
                        children: react_jsx_runtime.jsx(HintCard, {
                          text: t.engineTimeoutMsHint,
                          children: t.engineTimeoutMs,
                        }),
                      }),
                      react_jsx_runtime.jsx("input", {
                        className: "dshfs-input dshfs-ttl",
                        type: "number",
                        min: 0,
                        max: 60,
                        step: 0.5,
                        "aria-label": t.engineTimeoutMs,
                        value: engineTimeoutSec,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setEngineTimeoutSec(e.target.value);
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }, "engineTimeoutMs"),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-budgetCell",
                    children: [
                      react_jsx_runtime.jsx("div", { className: "dshfs-label", children: react_jsx_runtime.jsx(HintCard, { text: t.maxSearchesPerTurnHint, children: t.maxSearchesPerTurn }) }),
                      react_jsx_runtime.jsx("input", {
                        className: "dshfs-input dshfs-ttl",
                        type: "number",
                        min: 0,
                        max: TURN_BUDGET_LIMITS.MAX_SEARCHES,
                        step: 1,
                        "aria-label": t.maxSearchesPerTurn,
                        value: maxSearchesPerTurn,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setMaxSearchesPerTurn(Math.min(Math.max(Math.floor(Number(e.target.value) || 0), 0), TURN_BUDGET_LIMITS.MAX_SEARCHES));
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }, "maxSearchesPerTurn"),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-budgetCell",
                    children: [
                      react_jsx_runtime.jsx("div", { className: "dshfs-label", children: react_jsx_runtime.jsx(HintCard, { text: t.maxFetchesPerTurnHint, children: t.maxFetchesPerTurn }) }),
                      react_jsx_runtime.jsx("input", {
                        className: "dshfs-input dshfs-ttl",
                        type: "number",
                        min: 0,
                        max: TURN_BUDGET_LIMITS.MAX_FETCHES,
                        step: 1,
                        "aria-label": t.maxFetchesPerTurn,
                        value: maxFetchesPerTurn,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setMaxFetchesPerTurn(Math.min(Math.max(Math.floor(Number(e.target.value) || 0), 0), TURN_BUDGET_LIMITS.MAX_FETCHES));
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }, "maxFetchesPerTurn"),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-budgetCell",
                    children: [
                      react_jsx_runtime.jsx("div", { className: "dshfs-label", children: react_jsx_runtime.jsx(HintCard, { text: t.maxCharsPerTurnHint, children: t.maxCharsPerTurn }) }),
                      react_jsx_runtime.jsx("input", {
                        className: "dshfs-input dshfs-ttl",
                        type: "number",
                        min: 0,
                        max: TURN_BUDGET_LIMITS.MAX_CHARS,
                        step: 1000,
                        "aria-label": t.maxCharsPerTurn,
                        value: maxCharsPerTurn,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setMaxCharsPerTurn(Math.min(Math.max(Math.floor(Number(e.target.value) || 0), 0), TURN_BUDGET_LIMITS.MAX_CHARS));
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }, "maxCharsPerTurn"),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-budgetCell",
                    children: [
                      react_jsx_runtime.jsx("div", { className: "dshfs-label", children: react_jsx_runtime.jsx(HintCard, { text: t.multiMaxResultsHint(MULTI_RESULTS_DEFAULT, MULTI_RESULTS_MAX), children: t.multiMaxResults }) }),
                      react_jsx_runtime.jsx("input", {
                        className: "dshfs-input dshfs-ttl",
                        type: "number",
                        min: 1,
                        max: MULTI_RESULTS_MAX,
                        step: 1,
                        "aria-label": t.multiMaxResults,
                        value: multiMaxResults,
                        disabled: !ready || saving,
                        onChange: (e) => {
                          setMultiMaxResults(normalizeMultiMaxResults(e.target.value));
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                      }),
                    ],
                  }, "maxResults"),
                ],
              }),
                ],
              }),
                ],
              }),
                ],
              }) : null,
              // Tab 2: 工具与提示词
              tabMounted("prompt") ? react_jsx_runtime.jsx("div", {
                className: "dshfs-tabPane" + (railActive === "prompt" ? " dshfs-tabPaneActive" : ""),
                role: "tabpanel",
                "data-dsh-tab": "prompt",
                children:
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                id: "dshfs-anchor-prompt",
                "data-dsh-section": "prompt",
                children: [
                  renderScopeLegend(),
                  showScope("sys") ? renderPromptSegment(promptSegments[0]) : null,
                  showScope("sys", "tool") ? renderToolsSegment() : null,
                  showScope("sys") ? renderPromptSegment(promptSegments[1]) : null,
                  showScope("sys") ? renderPromptSegment(promptSegments[2]) : null,
                  researchInstalled.length > 0 && showScope("sys") ? renderPromptSegment(deepResearchPromptSegment) : null,
                  showScope("result") ? renderConfidenceSegment() : null,
                  showScope("result") ? renderFallbackSegment() : null,
                  showScope("result") ? renderShellSegment() : null,
                  showScope("result") ? renderPlaceholderSegment() : null,
                  showScope("result") ? renderWebAccessDeniedSegment() : null,
                  showScope("result") ? renderTurnBudgetDeniedSegment() : null,
                  showScope("switch") ? renderSwitchNoticeSegment() : null,
                ],
              }),
              }) : null,
              // Tab 6: 额度
              tabMounted("quota") ? react_jsx_runtime.jsx("div", {
                className: "dshfs-tabPane" + (railActive === "quota" ? " dshfs-tabPaneActive" : ""),
                role: "tabpanel",
                "data-dsh-tab": "quota",
                children:
              react_jsx_runtime.jsx("div", {
                className: "dshfs-field dshfs-quotaPane",
                id: "dshfs-anchor-quota",
                "data-dsh-section": "quota",
                children: react_jsx_runtime.jsx(QuotaView, { t, className: "dsfs-quotaSettings", locale: activeUiLocale, compact: true }),
              }),
              }) : null,
              // Tab 7: 扩展与诊断
              tabMounted("extensions") ? react_jsx_runtime.jsxs("div", {
                className: "dshfs-tabPane" + (railActive === "extensions" ? " dshfs-tabPaneActive" : ""),
                role: "tabpanel",
                "data-dsh-tab": "extensions",
                children: [
              // 扩展包：装/勾都在这里，默认不勾。
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field",
                id: "dshfs-anchor-extensions",
                "data-dsh-section": "extensions",
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-extHead",
                    children: [
                      react_jsx_runtime.jsx("div", {
                        className: "dshfs-label",
                        children: react_jsx_runtime.jsx(HintCard, {
                          text: t.extHint,
                          // 只有真的读到过才显示计数；读不到时的 0/0 是假的。
                          children:
                            extensions.status === "ready"
                              ? `${engineEnableLabel(
                                  t.extEngineKind,
                                  extensions.installed.length,
                                  extensions.installed.length + installableEngines.length,
                                )} · ${engineEnableLabel(
                                  t.extToolKind,
                                  researchInstalled.length,
                                  researchInstalled.length + installableResearch.length,
                                )}`
                              : t.extLabel,
                        }),
                      }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-extHeadRight",
                        children: [
                          extCheckStatus
                            ? react_jsx_runtime.jsx("span", {
                                className: `dshfs-extCheckStatus ${extCheckStatusTone}`,
                                role: "status",
                                children: extCheckStatus,
                              }, "status")
                            : null,
                          react_jsx_runtime.jsxs("button", {
                            className: "dshfs-updatePill dshfs-extCheckBtn",
                            type: "button",
                            onClick: runCheckUpdate,
                            disabled: checkingUpdate || upgrading || saving || !ready,
                            title: t.checkUpdate,
                            children: [
                              react_jsx_runtime.jsx("svg", {
                                className: "dshfs-updateIcon",
                                viewBox: "0 0 16 16",
                                width: 14,
                                height: 14,
                                "aria-hidden": "true",
                                children: react_jsx_runtime.jsx("path", {
                                  d: "M8 2.2v6.4M5.2 6.4 8 9.2l2.8-2.8M3 10.8v1.4c0 .9.7 1.6 1.6 1.6h6.8c.9 0 1.6-.7 1.6-1.6v-1.4",
                                  fill: "none",
                                  stroke: "currentColor",
                                  strokeWidth: 1.6,
                                  strokeLinecap: "round",
                                  strokeLinejoin: "round",
                                }),
                              }),
                              checkingUpdate ? t.checkingUpdate : t.checkUpdate,
                            ],
                          }, "check-update"),
                        ],
                      }, "right"),
                    ],
                  }),
                  extensions.status === "loading"
                    ? react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: t.extLoading })
                    : null,
                  extensions.status === "failed"
                    ? react_jsx_runtime.jsx("p", {
                        className: "dshfs-failed",
                        children: t.extLoadFailed(extensions.error || "unknown"),
                      })
                    : null,
                  // 已安装：勾选即进白名单，与内置引擎同一套机制。
                  // 只有 status === "ready" 时，「还没有安装」才是事实。
                  extensions.status === "ready" && extensionRows.length === 0
                    ? react_jsx_runtime.jsx("p", {
                        className: "dshfs-hint",
                        children: t.extNone,
                      })
                    : null,
                  // 装进哪个 profile 直接写出来：多 profile 时装错地方会静默无效。
                  extensions.status === "ready" && extensionRows.some((entry) => !entry.installed)
                    ? react_jsx_runtime.jsx("p", {
                        className: "dshfs-hint",
                        children: extensions.canInstall
                          ? t.extInstallInto(extensions.installProfile || "?")
                          : t.extNoProfile,
                      })
                    : null,
                  extensionRows.length > 0
                    ? react_jsx_runtime.jsx("div", {
                        className: "dshfs-extList",
                        children: extensionRows.map((entry) => {
                          const names = Array.isArray(entry.requiresKey) ? entry.requiresKey : [];
                          const installed = entry.installed === true;
                          const job = installJobs[entry.packageName];
                          const running = job && (job.stage === "resolution" || job.stage === "importing");
                          const failedJob = job && job.stage === "failed";
                          const removingJob = job && job.verb === "remove";
                          const updatingJob = job && job.verb === "update" && running;
                          const updateState = extensionUpdates[entry.packageName];
                          const hasUpdate = installed && updateState?.hasUpdate === true && typeof updateState.latest === "string" && updateState.latest.trim() !== "";
                          const updateVersion = hasUpdate ? (updateState.latest.startsWith("v") ? updateState.latest : "v" + updateState.latest) : "";
                          const cooldownText = hasUpdate && updateState?.cooling === true && updateState.cooldownUntil
                            ? t.extCooldownUntil(beijingTimeLabel(updateState.cooldownUntil))
                            : "";
                          const checkDone = !checkingUpdate && extensionCheck?.ok === true && extensionCheck.checked > 0;
                          const latestKnown = typeof updateState?.latest === "string" && updateState.latest.trim() !== "";
                          const cardCheckStatus = installed && checkDone && updateState
                            ? hasUpdate
                              ? { kind: "update", label: t.extCardNewVersion(updateVersion) }
                              : latestKnown
                                ? { kind: "latest", label: t.extCardLatest }
                                : { kind: "failed", label: t.extCardCheckFailed }
                            : null;
                          const missingKey = installed && names.some((name) => extensions.keysConfigured?.[name] !== true);
                          const kindLabel = entry.kind === "research" ? t.extToolKind : t.extEngineKind;
                          const rawVersion = (typeof entry.version === "string" && entry.version.trim())
                            || EXTENSION_VERSIONS[entry.packageName]
                            || "";
                          const extVersion = rawVersion ? (rawVersion.startsWith("v") ? rawVersion : "v" + rawVersion) : "";
                          const detail = [
                            extVersion ? entry.packageName + " · " + extVersion : entry.packageName,
                            kindLabel,
                            t.extKeyHint(names),
                            activeUiLocale === "zh" ? entry.description?.zh : entry.description?.en,
                          ].filter(Boolean).join("\n");
                          const name = entry.label
                            ? activeUiLocale === "zh"
                              ? entry.label.zh ?? entry.label.en
                              : entry.label.en
                            : entry.id;
                          const progressText = !job
                            ? ""
                            : failedJob
                              ? (removingJob ? t.extRemoveFailed(job.message || t.extProgressFailed) : updatingJob || job.verb === "update" ? t.extUpdateFailed(job.message || t.extProgressFailed) : t.extInstallFailed(job.message || t.extProgressFailed))
                              : job.stage === "importing"
                                ? t.extProgressImporting(job.imported ?? 0)
                                : t.extProgressResolution;
                          return react_jsx_runtime.jsxs(
                            "div",
                            {
                              className: "dshfs-extRow",
                              children: [
                                react_jsx_runtime.jsxs("div", {
                                  className: "dshfs-extMain",
                                  children: [
                                    react_jsx_runtime.jsx(HintCard, {
                                      text: detail,
                                      children: entry.link
                                        ? react_jsx_runtime.jsx("a", {
                                            className: "dshfs-priorityName dshfs-extNameLink",
                                            href: entry.link,
                                            target: "_blank",
                                            rel: "noopener noreferrer",
                                            children: name,
                                          }, "name")
                                        : react_jsx_runtime.jsx("span", { className: "dshfs-priorityName", children: name }, "name"),
                                    }, "hint"),
                                    extVersion
                                      ? react_jsx_runtime.jsx("span", { className: "dshfs-extVer", children: extVersion }, "ver")
                                      : null,
                                    cardCheckStatus
                                      ? react_jsx_runtime.jsx("span", {
                                          className: "dshfs-extUpdateState dshfs-extUpdateState-" + cardCheckStatus.kind,
                                          children: cardCheckStatus.label,
                                        }, "check-status")
                                      : null,
                                  ],
                                }),
                                entry.kind === "engine" && names.length > 0
                                  ? react_jsx_runtime.jsx("span", {
                                      className: "dshfs-extKind dshfs-extTagKey",
                                      children: MODEL_SEARCH_ENGINES.includes(entry.id)
                                        ? t.extTagKey
                                        : KEY_FREE_QUOTA_ENGINE_IDS.includes(entry.id)
                                          ? t.extTagKeyFree
                                          : KEY_PAID_ONLY_ENGINE_IDS.includes(entry.id)
                                            ? t.extTagKeyPaid
                                            : t.extTagKey,
                                    }, "tag-key")
                                  : entry.kind === "engine"
                                    ? react_jsx_runtime.jsx("span", { className: "dshfs-extKind dshfs-extTagFree", children: t.extTagFree }, "tag-free")
                                    : null,
                                entry.kind === "engine" && entry.explicitOnly === true
                                  ? react_jsx_runtime.jsx("span", { className: "dshfs-extKind dshfs-extTagExplicit", children: t.extTagExplicit }, "tag-explicit")
                                  : null,
                                react_jsx_runtime.jsx("span", { className: "dshfs-extKind", children: kindLabel }, "kind"),
                                installed && names.length > 0
                                  ? react_jsx_runtime.jsx("span", {
                                      className: "dshfs-keyStatus dshfs-keyStatus-" + (missingKey ? "miss" : "ok"),
                                      title: names.map((name) => name + " · " + (extensions.keysConfigured?.[name] ? t.extKeyConfigured : t.extKeyMissing)).join("\n"),
                                    }, "status")
                                  : null,
                                react_jsx_runtime.jsxs("span", {
                                  className: "dshfs-extAction",
                                  children: [
                                    hasUpdate
                                      ? react_jsx_runtime.jsx("button", {
                                          type: "button",
                                          className: "dshfs-btn dshfs-extUpdateBtn",
                                          disabled: !ready || saving || running,
                                          onClick: () => updateExtension(entry.packageName),
                                          title: t.extUpdateTo(updateVersion),
                                          children: updatingJob ? t.extUpdating : t.extUpdateTo(updateVersion),
                                        }, "update")
                                      : null,
                                    react_jsx_runtime.jsx("button", {
                                      type: "button",
                                      className: installed ? "dshfs-btn dshfs-extRemoveBtn" : "dshfs-btn",
                                      disabled: !ready || saving || running || (!installed && !extensions.canInstall),
                                      onClick: () => (installed ? removeExtension(entry.packageName, entry.kind === "research") : installExtension(entry.packageName)),
                                      title: installed ? t.extRemove : t.extInstall,
                                      children: running && !updatingJob
                                        ? (removingJob ? t.extRemoving : t.extInstalling)
                                        : (installed ? t.extRemove : t.extInstall),
                                    }, "main"),
                                  ],
                                }, "action"),
                                cooldownText
                                  ? react_jsx_runtime.jsx("span", {
                                      className: "dshfs-extCooldown",
                                      children: cooldownText,
                                    }, "cooldown")
                                  : null,
                                progressText
                                  ? react_jsx_runtime.jsx("span", {
                                      className: failedJob ? "dshfs-failed dshfs-extProgressLine" : "dshfs-extProgressLine",
                                      children: progressText,
                                    })
                                  : null,
                              ],
                            },
                            entry.packageName,
                          );
                        }),
                      })
                    : null,
                  researchInstalled.length > 0
                    ? react_jsx_runtime.jsxs("div", {
                        className: "dshfs-extGroup",
                        children: [
                          react_jsx_runtime.jsx("div", {
                            className: "dshfs-extGroupTitle",
                            children: t.extResearchSettings,
                          }),
                          // 三个参数同属一次研究配置，横排一行；报告目录吃掉剩余宽度，窄屏自动折行。
                          react_jsx_runtime.jsxs("div", {
                            className: "dshfs-multiGrid dshfs-researchGrid",
                            children: [
                              react_jsx_runtime.jsxs("div", {
                                className: "dshfs-cell",
                                children: [
                                  react_jsx_runtime.jsx("div", {
                                    className: "dshfs-label",
                                    children: react_jsx_runtime.jsx(HintCard, {
                                      text: t.deepResearchTimeoutHint,
                                      children: t.deepResearchTimeoutLabel,
                                    }),
                                  }),
                                  react_jsx_runtime.jsx("input", {
                                    className: "dshfs-input",
                                    type: "number",
                                    min: 0,
                                    max: 1440,
                                    step: 1,
                                    value: deepResearchTimeoutMin,
                                    disabled: !ready || saving,
                                    onChange: (e) => { setDeepResearchTimeoutMin(e.target.value); setDirty(true); setFailed(false); setSaveError(""); },
                                  }),
                                ],
                              }, "timeout"),
                              react_jsx_runtime.jsxs("div", {
                                className: "dshfs-cell",
                                children: [
                                  react_jsx_runtime.jsx("div", {
                                    className: "dshfs-label",
                                    children: react_jsx_runtime.jsx(HintCard, {
                                      text: t.deepResearchSubagentsHint,
                                      children: t.deepResearchSubagentsLabel,
                                    }),
                                  }),
                                  react_jsx_runtime.jsx("input", {
                                    className: "dshfs-input",
                                    type: "number",
                                    min: 0,
                                    max: 8,
                                    value: deepResearchSubagents,
                                    disabled: !ready || saving,
                                    onChange: (e) => { setDeepResearchSubagents(e.target.value); setDirty(true); setFailed(false); setSaveError(""); },
                                  }),
                                ],
                              }, "subagents"),
                              react_jsx_runtime.jsxs("div", {
                                className: "dshfs-cell dshfs-cellWide",
                                children: [
                                  react_jsx_runtime.jsx("div", {
                                    className: "dshfs-label",
                                    children: react_jsx_runtime.jsx(HintCard, {
                                      text: t.deepResearchReportDirHint,
                                      children: t.deepResearchReportDirLabel,
                                    }),
                                  }),
                                  react_jsx_runtime.jsx("input", {
                                    className: "dshfs-input",
                                    type: "text",
                                    placeholder: "~/.dsh/free-search-reports",
                                    value: deepResearchReportDir,
                                    spellCheck: false,
                                    disabled: !ready || saving,
                                    onChange: (e) => { setDeepResearchReportDir(e.target.value); setDirty(true); setFailed(false); setSaveError(""); },
                                  }),
                                ],
                              }, "reportDir"),
                            ],
                          }),
                        ],
                      })
                    : null,
                ],
              }),
              // 诊断与维护卡片：从底部保存栏挪入 Tab 5，减少保存栏拥挤。
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-field dshfs-diagCard",
                "data-dsh-sep": "above",
                id: "dshfs-anchor-diagnostics",
                "data-dsh-section": "diagnostics",
                children: [
                  react_jsx_runtime.jsx("div", {
                    className: "dshfs-label",
                    children: react_jsx_runtime.jsx(HintCard, { text: t.diagnosticsHint, children: t.diagnosticsTitle }),
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-diagActions",
                    children: [
                      react_jsx_runtime.jsx("button", {
                        className: "dshfs-btn",
                        type: "button",
                        onClick: runDoctor,
                        disabled: doctorRunning || !ready,
                        title: t.diagnoseHint,
                        children: doctorRunning ? t.diagnosing : t.diagnose,
                      }),
                      react_jsx_runtime.jsx("button", {
                        className: "dshfs-btn",
                        type: "button",
                        onClick: exportDiagnostics,
                        disabled: exportingDiagnostics || !ready,
                        title: t.exportDiagnoseHint,
                        children: exportingDiagnostics ? t.exportingDiagnose : t.exportDiagnose,
                      }),
                      react_jsx_runtime.jsx("button", {
                        className: "dshfs-btn",
                        type: "button",
                        onClick: runTest,
                        disabled: testing || saving || !ready,
                        children: testing ? t.testing : t.testEngine,
                      }),
                      react_jsx_runtime.jsx("button", {
                        className: "dshfs-btn",
                        type: "button",
                        onClick: () => {
                          setProvider(effectiveDefault);
                          setDirty(true);
                          setFailed(false);
                          setSaveError("");
                        },
                        disabled: saving || !ready || provider === "bing" || engineDisabled("bing"),
                        children: t.resetDefault,
                      }),
                      updateInfo && updateInfo.ok && updateInfo.hasUpdate && !updateInfo.installable
                        ? react_jsx_runtime.jsxs("a", {
                            className: "dshfs-updatePill",
                            href: updateInfo.updateUrl,
                            target: "_blank",
                            rel: "noopener noreferrer",
                            title: t.updateAvailable(updateInfo.current, updateInfo.latest),
                            children: [
                              react_jsx_runtime.jsx("svg", {
                                className: "dshfs-updateIcon",
                                viewBox: "0 0 16 16",
                                width: 14,
                                height: 14,
                                "aria-hidden": "true",
                                children: react_jsx_runtime.jsx("path", {
                                  d: "M8 2.2v6.4M5.2 6.4 8 9.2l2.8-2.8M3 10.8v1.4c0 .9.7 1.6 1.6 1.6h6.8c.9 0 1.6-.7 1.6-1.6v-1.4",
                                  fill: "none",
                                  stroke: "currentColor",
                                  strokeWidth: 1.6,
                                  strokeLinecap: "round",
                                  strokeLinejoin: "round",
                                }),
                              }),
                              t.hasUpdate,
                            ],
                          })
                        : react_jsx_runtime.jsxs("button", {
                            className: "dshfs-updatePill",
                            type: "button",
                            title: updateInfo && updateInfo.ok && updateInfo.hasUpdate ? t.updateAvailable(updateInfo.current, updateInfo.latest) : undefined,
                            onClick: updateInfo && updateInfo.ok && updateInfo.hasUpdate ? runUpdate : runCheckUpdate,
                            disabled: upgrading || checkingUpdate || saving || !ready,
                            children: [
                              react_jsx_runtime.jsx("svg", {
                                className: "dshfs-updateIcon",
                                viewBox: "0 0 16 16",
                                width: 14,
                                height: 14,
                                "aria-hidden": "true",
                                children: react_jsx_runtime.jsx("path", {
                                  d: "M8 2.2v6.4M5.2 6.4 8 9.2l2.8-2.8M3 10.8v1.4c0 .9.7 1.6 1.6 1.6h6.8c.9 0 1.6-.7 1.6-1.6v-1.4",
                                  fill: "none",
                                  stroke: "currentColor",
                                  strokeWidth: 1.6,
                                  strokeLinecap: "round",
                                  strokeLinejoin: "round",
                                }),
                              }),
                              upgrading
                                ? t.upgrading
                                : checkingUpdate
                                  ? t.checkingUpdate
                                  : updateInfo && updateInfo.ok && updateInfo.hasUpdate
                                    ? t.hasUpdate
                                    : t.checkUpdate,
                            ],
                          }),
                    ],
                  }),
                  react_jsx_runtime.jsx("p", { className: "dshfs-hint", children: t.diagnosticsActionsHint }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-diagRestore",
                    children: [
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-diagRestoreCheck",
                        title: t.restoreCleanLocalHint,
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: cleanLocalOnRestore,
                            disabled: restoreRunning || saving || !ready,
                            onChange: (event) => setCleanLocalOnRestore(event.target.checked),
                          }),
                          react_jsx_runtime.jsx("span", { children: t.restoreCleanLocalLabel }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-diagRestoreCheck",
                        title: t.restoreCleanKeysHint,
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: cleanKeysOnRestore,
                            disabled: restoreRunning || saving || !ready,
                            onChange: (event) => setCleanKeysOnRestore(event.target.checked),
                          }),
                          react_jsx_runtime.jsx("span", { children: t.restoreCleanKeysLabel }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("label", {
                        className: "dshfs-diagRestoreCheck",
                        title: t.restoreCleanReportsHint,
                        children: [
                          react_jsx_runtime.jsx("input", {
                            type: "checkbox",
                            checked: cleanReportsOnRestore,
                            disabled: restoreRunning || saving || !ready,
                            onChange: (event) => setCleanReportsOnRestore(event.target.checked),
                          }),
                          react_jsx_runtime.jsx("span", { children: t.restoreCleanReportsLabel }),
                        ],
                      }),
                      react_jsx_runtime.jsxs("div", {
                        className: "dshfs-diagActions",
                        children: [
                          react_jsx_runtime.jsx("button", {
                            className: "dshfs-btn",
                            type: "button",
                            onClick: runRestoreProvider,
                            disabled: restoreRunning || saving || !ready,
                            children: restoreRunning ? t.restoringOfficial : t.restoreOfficial,
                          }),
                        ],
                      }),
                      react_jsx_runtime.jsx("p", {
                        className: "dshfs-hint",
                        children: restoreMessage || t.restoreOfficialHint,
                      }),
                    ],
                  }),
                  updateInfo && updateInfo.ok
                    ? updateInfo.upgraded
                      ? react_jsx_runtime.jsxs("div", {
                          className: "dshfs-diagStatus",
                          children: [
                            react_jsx_runtime.jsx("span", {
                              className: "dshfs-updateOk",
                              children: t.upgradeDone(updateInfo.installed ?? updateInfo.latest),
                            }),
                            updateInfo.extensions && updateInfo.extensions.installed && updateInfo.extensions.installed.length > 0
                              ? react_jsx_runtime.jsx("span", {
                                  className: "dshfs-updateOk",
                                  children: t.upgradeExtensionsInstalled(updateInfo.extensions.installed.join(", ")),
                                })
                              : null,
                            updateInfo.extensions && updateInfo.extensions.failed && updateInfo.extensions.failed.length > 0
                              ? react_jsx_runtime.jsx("span", {
                                  className: "dshfs-warn",
                                  children: t.upgradeExtensionsFailed(
                                    updateInfo.extensions.failed.map((item) => item.packageName ?? item.engine).join(", ")
                                  ),
                                })
                              : null,
                            updateInfo.extensions && updateInfo.extensions.updated && updateInfo.extensions.updated.length > 0
                              ? react_jsx_runtime.jsx("span", {
                                  className: "dshfs-updateOk",
                                  children: t.upgradeExtensionsUpdated(updateInfo.extensions.updated.join(", ")),
                                })
                              : null,
                            updateInfo.extensions && updateInfo.extensions.updateFailed && updateInfo.extensions.updateFailed.length > 0
                              ? react_jsx_runtime.jsx("span", {
                                  className: "dshfs-warn",
                                  children: t.upgradeExtensionsUpdateFailed(
                                    updateInfo.extensions.updateFailed.map((item) => item.packageName ?? item.engine).join(", ")
                                  ),
                                })
                              : null,
                          ],
                        })
                      : updateInfo.hasUpdate
                        ? updateInfo.installable
                          ? null
                          : react_jsx_runtime.jsx("span", {
                              className: "dshfs-version",
                              children: t.upgradeLinkMode,
                            })
                        : react_jsx_runtime.jsx("span", {
                            className: "dshfs-updateOk",
                            children: t.updateLatest(updateInfo.current),
                          })
                    : updateInfo && !updateInfo.ok
                      ? react_jsx_runtime.jsx("span", {
                          className: updateInfo.blocked ? "dshfs-warn" : "dshfs-failed",
                          children: updateInfo.upgradeFailed
                            ? (updateInfo.blocked ? updateInfo.upgradeFailed : t.upgradeFailed(updateInfo.upgradeFailed))
                            : t.updateCheckFailed,
                        })
                      : null,
                  testResult
                    ? react_jsx_runtime.jsx("span", {
                        className: testResult.ok ? "dshfs-testOk" : "dshfs-failed",
                        children: testResult.ok
                          ? t.testOk(testResult)
                          : t.testFail(testResult.error),
                      })
                    : null,
                  doctorText
                    ? react_jsx_runtime.jsx("pre", { className: "dshfs-doctor", children: doctorText })
                    : null,
                ],
              }),
                ],
              }) : null,
              failed
                ? react_jsx_runtime.jsx("div", {
                    className: "dshfs-resultRow",
                    children: react_jsx_runtime.jsx("span", {
                      className: "dshfs-failed",
                      children: saveError ? t.saveFailedDetail(saveError) : t.saveFailed,
                    }),
                  })
                : null,
              !ready
                ? react_jsx_runtime.jsx("p", {
                    className: "dshfs-hint",
                    children:
                      t.bridgeUnavailable(String(state.reason || "unknown")) +
                      " · " +
                      (typeof document === "undefined" ? "" : String(document.baseURI)),
                  })
                : null,
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-footer",
                ref: footerRef,
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-footerLeft",
                    children: [
                      react_jsx_runtime.jsx("span", { className: "dshfs-version", children: "v" + PLUGIN_VERSION }),
                      dirty ? react_jsx_runtime.jsx("span", { className: "dshfs-pending", children: t.unsaved }) : null,
                    ],
                  }),
                  react_jsx_runtime.jsxs("div", {
                    className: "dshfs-footerRight",
                    children: [
                      react_jsx_runtime.jsx("button", {
                        className: "dshfs-btn dshfs-discard",
                        type: "button",
                        onClick: discard,
                        disabled: saving || !dirty,
                        children: t.discard,
                      }),
                      react_jsx_runtime.jsx("button", {
                        className: "dshfs-btn dshfs-save",
                        type: "button",
                        onClick: save,
                        disabled: saving || !dirty || !ready,
                        children: saving ? t.saving : t.save,
                      }),
                    ],
                  }),
                  react_jsx_runtime.jsxs("a", {
                    className: "dshfs-star",
                    href: PLUGIN_REPO_URL,
                    target: "_blank",
                    rel: "noopener noreferrer",
                    children: [
                      react_jsx_runtime.jsx("span", { className: "dshfs-starPrompt", children: t.starPrompt }),
                      react_jsx_runtime.jsx("span", { className: "dshfs-starCta", children: t.starCta }),
                    ],
                  }),
                ],
              }),
          ],
        })
      : null,
    open && typeof document !== "undefined" && typeof react_dom?.createPortal === "function"
      ? react_dom.createPortal(
          react_jsx_runtime.jsx("button", {
            type: "button",
            className: "dshfs-scrollTop" + (showScrollTop ? " is-visible" : ""),
            "aria-label": t.scrollToTop,
            "aria-hidden": showScrollTop ? undefined : true,
            tabIndex: showScrollTop ? 0 : -1,
            title: t.scrollToTop,
            onClick: scrollToTop,
            children: react_jsx_runtime.jsx("svg", {
              viewBox: "0 0 24 24",
              width: 16,
              height: 16,
              fill: "none",
              stroke: "currentColor",
              strokeWidth: 1.8,
              strokeLinecap: "round",
              strokeLinejoin: "round",
              "aria-hidden": true,
              children: react_jsx_runtime.jsx("path", { d: "m6 15 6-6 6 6" }),
            }),
          }),
          document.body,
        )
      : null,
    confirmDialogNode,
    ],
  });
}


export { FreeSearchPage, FreeSearchSummary, FreeSearchCard };
