import { SettingsConflictError } from "@deepseek-ai/dsh-settings";
import { defineTool } from "@deepseek-ai/dsh-tools";
import z from "@deepseek-ai/schemastery";
import fs from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { begin as activityBegin, runWith as activityRunWith, withToolScope as activityWithToolScope, noteCacheHit as activityNoteCacheHit, currentRun as activityCurrentRun, engineStart as activityEngineStart, engineEnd as activityEngineEnd, finish as activityFinish, snapshot as activitySnapshot, clear as activityClear, noteHook as activityNoteHook, noteMiss as activityNoteMiss, stats as activityStats, scoped as activityScoped, attachResult as activityAttachResult, payload as activityPayload, setPersistEnabled as activitySetPersistEnabled, flushSync as activityFlushSync } from "../../lib/activity.js";
import os from "node:os";
import path from "node:path";
import { exec, execFile } from "node:child_process";
import { mcpCall, mcpContentText, parseMcpResponseText } from "../../lib/mcp_adapter.js";
import { registerResearchTool } from "../../lib/research.js";
import { registerDomainSearchTool } from "../../lib/vertical.js";
import { EXTRA_SEARCH, TOOLBOX_TOOLS, createToolbox, defineExtraSearch, toolboxModes } from "../../lib/toolbox.js";
import { registerScholarFulltextTool } from "../../lib/scholar_fulltext_tool.js";
import { registerScholarCitationsTool } from "../../lib/scholar_citations_tool.js";
import { registerParallelFetchTool } from "../../lib/parallel_fetch_tool.js";
import { DOMAIN_CREDENTIALS } from "../../lib/domain_engines.js";
import { PLATFORMS, searchPlatform, searchBingVideos, searchDdgVideos, searchYoutube, searchVimeo, xSearchPrompt, grokItemsFromStdout, parseGrokResponse, isInProgressPlaceholder, resolveGrokCommand, probeGrokStatus, xSourcesFromItems, searchGithub, searchV2ex, searchBilibili, searchReddit, searchHackerNews, searchStackOverflow, searchWikipedia, searchNpm } from "../../lib/platform_engines.js";
import { createFetchProvider } from "../../lib/fetch_provider.js";
import { put as cachePagePut, getFresh as cachePageGetFresh } from "../../lib/cache.js";
import { queryQuotaStatus } from "../../lib/quota_status.js";
import { setActiveSearchProxy, setSearchProxyResolver, proxyFetch } from "../../lib/proxy_fetch.js";
import { setConfiguredFetchProxy } from "../../lib/proxy.js";
import { fetchWeather, formatWeather, sanitizeWeatherResult, WEATHER_OUTPUT_SCHEMA } from "../../lib/weather.js";
import { searchLocalFiles, formatLocalFileResults, LOCAL_FILE_SEARCH_OUTPUT_SCHEMA } from "../../lib/local_file_search.js";
import { setActiveBlockedDomains, getActiveBlockedDomains, isDomainBlocked, normalizeDomainList, applyBlockedFilterToResult } from "../../lib/domain_filter.js";
import {
  INSTALLABLE_ENGINES,
  discoverExternalEngines,
  externalCredentialNames,
  installableEngine,
  normalizeEngineResult,
  searchContext,
  LEGACY_EXTERNAL_KEY_FIELDS,
} from "../../lib/external_engines.js";
import { INSTALLABLE_RESEARCH, discoverResearchProviders, installableResearch } from "../../lib/external_research.js";
import { clampSubagents, clampTimeoutSec, listReports, readReportFile, deleteReportFile, revealReportFile, resolveReportDir, runDeepResearch } from "../../lib/deep_research.js";
import { registerDeepResearchPreset } from "../../lib/deep_research_preset.js";
import { createResearchHost } from "../../lib/research_host.js";
import { installStatus, isValidPackageName, startInstall, startRemove, resolvePnpm, pnpmInvocation } from "../../lib/external_install.js";
import { autoInstallMigrations, isPackageInstalled, readMigrationManifest } from "../../lib/engine_migrations.js";
import { stripTrackingParams, normalizeUrlForDedupe } from "../../lib/url_norm.js";
import { selectEngines, planCandidates, planTopUp, resolveMinSources, describeTarget, credentialRequirement, partitionByCredentials, rankMergedResults, consensusOf, domainOf, REQUIRED_CREDENTIALS , normalizeSearchProfile, profileAppliesTo, profileWantsMulti, effectiveMaxEngines, effectiveMinSources, effectiveSearchBudgetMs } from "../../lib/multi_policy.js";
import { assessResultQuality } from "../../lib/result_quality.js";
import { summarizeEvidence, formatEvidenceSummary, appendEvidenceSummary, stripEvidenceSummary } from "../../lib/evidence_summary.js";
import { attachSearchTrace, getSearchTrace, observabilityMeta } from "../../lib/search_trace.js";
import { promptLanguageOf, toolLanguageOf, systemCopy, toolDescription, toolParam, localizedEffect, effectivePromptText, normalizePromptPages, PROMPT_SEGMENTS, PROMPT_BUILTIN_LANGS } from "../../lib/prompt_i18n.js";
export { PROMPT_SEGMENTS } from "../../lib/prompt_i18n.js";
import { SERP_FAMILY, searchSerpEngine } from "../../lib/serp_engines.js";
import { ALL_ENGINES, KEYLESS_ENGINES, KEY_REQUIRED_ENGINES, OPTIONAL_KEY_ENGINES, SETUP_REQUIRED_ENGINES, ENGINE_CAPABILITIES, TIME_ENGINES, EXPLICIT_ONLY_ENGINES, DEFAULT_FALLBACK_ORDER, FALLBACK_CATALOG, DEFAULT_CHAIN_ENABLED, fallbackCatalogWith } from "../../lib/engine_meta.js";
import { createCooldownStore, cooldownDelayFor, isRegionLocked, keyCooldownId, DEFAULT_QUOTA_COOLDOWN_MS, SESSION, SHORT_COOLDOWN_MS } from "../../lib/cooldown.js";
import { stripLoneSurrogates, truncateText, sanitizeSource, sanitizeSources, sanitizeSearchResult, sanitizeError } from "../../lib/safe_text.js";
import { rememberSecret, redactSecrets, environmentSecrets } from "../../lib/redact.js";
import { buildDoctorReport, detectDshVersion } from "../../lib/doctor.js";
import { recordInstallState } from "../../lib/install_state.js";
import { fileURLToPath } from "node:url";
import { searchAgy, agyAvailable } from "../../lib/agy.js";
import { DDG_HTML_URL, DDG_LITE_URL, BING_URL, TAVILY_URL, FIRECRAWL_URL, FIRECRAWL_KEYLESS_COOLDOWN_MS, firecrawlKeylessBlock, proxyFingerprint, PARALLEL_URL, PARALLEL_MCP_URL, PARALLEL_USER_AGENT, KEENABLE_URL, KEENABLE_MCP_URL, SERPBASE_URL, SERPLY_URL, YOUCOM_URL, YOUCOM_FREE_URL, YOUCOM_KEYS_LINK, DOUBAO_SEARCH_URL, ZHIHU_MCP_URL, USER_AGENT, ACCEPT_LANG, activeAcceptLanguage, LANG_PROFILES, MARKET_TO_LANG, TIME_RANGES, DAYS_BY_RANGE, KEENABLE_REL, SEARXNG_TIME, isoDaysAgo, parseTimeRange, approximateTimeRange, decodeEntities, SNIPPET_NOISE, cleanSnippet, SNIPPET_MAX_BY_ENGINE, snippetCap, stripTags, extractDdgUrl, uniqueSources, fetchHtml, fetchHtmlWithRetry, SEARXNG_INSTANCES, ANYSEARCH_URL, EXA_MCP_URL, activeOutputLanguage, isFirecrawlKeylessRefusal, isFirecrawlKeylessBlocked, splitApiKeys, markFirecrawlKeylessBlocked, acceptLanguageFor, setActiveAcceptLanguage, searchLanguage, configLanguage, outputLanguage, setActiveOutputLanguage, getActiveOutputLanguage, stripZhihuTracking } from "../../lib/engines/shared.js";
import { searchDdgHtml } from "../../lib/engines/ddg.js";
import { searchDdgLite } from "../../lib/engines/ddg-lite.js";
import { searchBing } from "../../lib/engines/bing.js";
import { searchSearxng } from "../../lib/engines/searxng.js";
import { searchDegoog } from "../../lib/engines/degoog.js";
import { searchAnysearch, resetIgnoredAnysearchKey } from "../../lib/engines/anysearch.js";
import { searchExa, searchExaMCP } from "../../lib/engines/exa.js";
import { searchTavily } from "../../lib/engines/tavily.js";
import { searchFirecrawl } from "../../lib/engines/firecrawl.js";
import { searchParallel, searchParallelMCP } from "../../lib/engines/parallel.js";
import { searchZhipu, ZHIPU_URL } from "../../lib/engines/zhipu.js";
import { searchZhipuCoding, ZHIPU_CODING_URLS } from "../../lib/engines/zhipu_coding.js";
import { searchKimiGlobal, KIMI_GLOBAL_URL } from "../../lib/engines/kimi_global.js";
import { searchStepfun, STEPFUN_URL, normalizeStepfunCategory } from "../../lib/engines/stepfun.js";
import { searchStepfunPlan, STEPFUN_PLAN_URL } from "../../lib/engines/stepfun_plan.js";
import { searchMinimaxPlan, MINIMAX_PLAN_URLS } from "../../lib/engines/minimax_plan.js";
import { searchKeenable, searchKeenableREST, searchKeenableMCP, formatKeenableRelative } from "../../lib/engines/keenable.js";
import { searchPerplexity } from "../../lib/engines/perplexity.js";
import { searchDeepSeekOfficial } from "../../lib/engines/deepseek-official.js";
import { searchDeepSeekTools } from "../../lib/engines/deepseek-tools.js";
import { formatImageSearchBody, runImageSearch } from "../../lib/image_search.js";
import { toImageSearchArgs, mapWebImageSearchResult } from "../../lib/web_image_search.js";
import { searchSerpbase } from "../../lib/engines/serpbase.js";
import { searchSerper } from "../../lib/engines/serper.js";
import { searchSerply } from "../../lib/engines/serply.js";
import { searchGoogle } from "../../lib/engines/google.js";
import { searchMetaso } from "../../lib/engines/metaso.js";
import { searchYandex } from "../../lib/engines/yandex.js";
import { searchYuanbao } from "../../lib/engines/yuanbao.js";
import { searchSearchApi } from "../../lib/engines/searchapi.js";
import { searchSerpApi } from "../../lib/engines/serpapi.js";
import { createEngineRuntime, runWithSignalAbort, runHedgedAttempt, HedgeCancelledError, ENGINE_CONCURRENCY_LIMIT, SERP_CONCURRENCY_LIMIT } from "../../lib/engine_runtime.js";
import { effectiveAttemptTimeoutMs, ATTEMPT_TIMEOUT_COOLDOWN_MS, normalizeHedgeDelayMs, HEDGE_MIN_REMAINING_MS } from "../../lib/search_tiers.js";
import { classifyIntent, preferForIntent } from "../../lib/intent.js";
import { dedupeNearDuplicates } from "../../lib/dedupe.js";
import { searchYoucom, resolveYoucomApiKey } from "../../lib/engines/you.js";
import { searchDoubao } from "../../lib/engines/doubao.js";
import { searchZhihuGlobal } from "../../lib/engines/zhihu_global.js";
import { searchZhihuSite } from "../../lib/engines/zhihu_site.js";
import { assessUncertainty, UNCERTAINTY_SCHEMA, autoDefaultProvider, resolveAutoDefaultProvider } from "./uncertainty.js";
import { FREE_SEARCH_NS, appliedContexts, logOnce, PACKAGE_VERSION, engineIdsPrompt, COOLDOWN_SESSION_MS, cooldowns, engineCooldowns, FAILURE_CLASSES, DEFAULT_FALLBACK_ON, normalizeFallbackOn, isCoolingDown, clearCooldown, setCooldown, applyFailureCooldown, isKeyRotationCandidate, normalizeDisabledTools, pickKeyFromRing, classifyFailure, FAILURE_CLASS_LABELS, SEARCH_MODES, externalEngineIds, setPruneExternalRunners, isKnownEngine, isTimeEngine, isExplicitOnlyEngine, setExternalEngines, externalEngineStatus, externalDiscoveryFailures, normalizeDisabledEngines, normalizeAllowedEngines, effectiveAllowedEngines, effectiveDisabledEngines, effectiveActivityPersist, effectiveFetchProxy, normalizeFallbackOrder, hasCustomFallbackOrder, enabledEngines, POOL_POLICIES, normalizePoolPolicy, normalizeLanguagePool, languagePool, routeEngines, fetchLatestVersion, compareVersions, activeProfileDir, detectInstallMode, CACHE_MAX_ENTRIES, buildCacheKey, MULTI_RESULTS_MAX, normalizeMultiMaxResults, multiResultLimit, stripBoundaryTags, wrapUntrustedBlock, qualitySuffix, dshHomeDir } from "./config.js";
import { hasSplitTierFields, resolveTierSettings } from "../../lib/search_tiers.js";
import { TOOL_IDS, composeInjectedPrompt } from "./prompt.js";
import { LEGACY_MIGRATABLE_KEYS, readLegacyFreeSearchSection, resolveConfig, changedConfigPaths } from "./legacy-config.js";
import { bridgeTrust, rememberTrustedHosts, advertisedHostOf, isBridgeRequestAllowed, makeBridgeRoutes } from "./bridge.js";
import { runWithSessionPolicy, getSessionPolicyContext, isPromptSourceKind, detectTurnSourceKind, evaluateSessionPolicy, normalizeSessionEnginePolicy, matchSessionRule, rememberSessionContext, getRememberedSessionContext, getSessionManualDisabled, setSessionManualDisabled } from "../../lib/session_policy.js";
import { pickExecSessionId, normalizeWebAccessMode, OMIT_TOOL_NAMES } from "../../lib/web_access_guard.js";
import { createSessionSwitchController, formatSwitchNotice } from "../../lib/session_switch.js";
import { createTurnBudgetGuard } from "../../lib/turn_budget_guard.js";
import { resolveSearchMode, planSearchChain, filterCoolingChain } from "../../packages/core/src/search_plan.js";
import { annotateSourceTiers, classifySourceTier } from "../../lib/source_tier.js";

// 兼容 guard（#55）：Node 会优先解析插件目录下的嵌套依赖，若那里残留旧的
// @deepseek-ai/schemastery（如 node_modules/dsh-free-search/node_modules/... -> 3.18.1），
// 它会遮蔽顶层正确的 3.18.4，而旧版没有 .volatile()，导致 import 时报
// "z.string(...).volatile is not a function" 且完全不知道原因。这里提前检测并给出可操作的修复提示。
function assertSchemasterySupportsVolatile(schemaLib) {
  let ok = false;
  try {
    ok = typeof schemaLib.string().default("x").volatile === "function";
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new Error(
      "[dsh-free-search] the resolved @deepseek-ai/schemastery has no `.volatile()` (needs >= 3.18.2; this plugin declares ^3.18.4). " +
        "This usually means a stale nested copy shadows the top-level install - check " +
        "`node_modules/dsh-free-search/node_modules/@deepseek-ai/schemastery` (often a symlink to an old 3.18.x); " +
        "delete that stale directory (or reinstall) so the top-level 3.18.4 is used, then fully restart DSH. See issue #55."
    );
  }
}
assertSchemasterySupportsVolatile(z);



const name = "web-search-free";
// settings / tools / systemPrompt are core DSH services and are touched inside
// inject() callbacks; older Cordis builds (DSH 0.2.1-rc.2) refuse undeclared
// property access, so declare them here as well (#107).
const inject = ["web", "settings", "tools", "systemPrompt"];


// rc.1 declares editable fields `.volatile()`: the Loader hands `apply` live
// references and commits profile edits in place without remounting. `resolveConfig`
// unwraps those references so every read sees the latest accepted value.
// `.volatile()` requires the scoped `@deepseek-ai/schemastery` (>= 3.18.2).
const Config = z.object({
  // 空字符串 = 自动：按出口地区在 bing / parallel 之间选（见 resolveAutoDefaultProvider）。
  provider: z.string().default("").volatile(),
  // #129：默认保留侧栏入口；关闭后由 /free-search 或插件页打开。
  sidebarEntry: z.boolean().default(true).volatile(),
  // 关闭后不注册 /free-search-engine 与 /free-search；设置仍在插件页。
  slashCommands: z.boolean().default(true).volatile(),
  // 默认打开：在输入栏模型切换器左侧显示搜索引擎热切换下拉按钮；关闭后持久化。
  composerSwitcher: z.boolean().default(true).volatile(),
  // 默认 false：配了 key 的引擎一律用 key。开启后先走免 key 档，免 key 档限流/额度/鉴权/网络失败时才改用 key，省 key 的额度。
  // 默认 true：配了 key 的引擎先走免 key 档，限流/额度/鉴权失败时才改用 key。
  // 默认方案既然叫「免 key」，就不该让用户一补 key 就静默改走账号档扣费。
  keylessFirst: z.boolean().default(true).volatile(),
  // #210: per-engine override for the dual-tier engines. Absent = inherit the
  // global keylessFirst. Modes: keylessOnly / keylessFirst / authFirst / authOnly.
  engineAccessPolicy: z.dict(z.string()).default({}).volatile(),
  // 智能 Key 池（PR #224 的开关）：配额耗尽（含 Tavily HTTP 432）时冷却这把 key，
  // 并在同一请求内换同一引擎的下一把 key；关掉后配额失败直接冷却引擎并交给回退链。
  quotaKeyFailover: z.boolean().default(true).volatile(),
  // #144：右侧栏「搜索动态」面板。默认开启；关掉后侧栏「更多工具」里的入口消失。
  activityPanel: z.boolean().default(true).volatile(),
  // #200: 把搜索记录写到 ~/.dsh/free-search-activity.json。默认开；面板关掉时
  // 也自动停 —— 落盘唯一的读者就是那个面板。
  activityPersist: z.boolean().default(true).volatile(),
  disabledEngines: z.array(z.string()).default([]).volatile(),
  // #106：白名单。非空时只有这些引擎可用（等于把其余引擎全部禁用），默认空 = 不限制。
  allowedEngines: z.array(z.string()).default([]).volatile(),
  fallbackOrder: z.array(z.string()).default([]).volatile(),
  // 开关：哪些引擎此刻进入回退链。与 allowedEngines（白名单/许可）是两件事。
  chainEnabled: z.array(z.string()).default([]).volatile(),
  fallbackOn: z.array(z.string()).default(DEFAULT_FALLBACK_ON).volatile(),
  // #72 域名黑名单（默认空=不过滤；子域匹配；provider.search 入口置活动值，uniqueSources 收敛前过滤）
  blockedDomains: z.array(z.string()).default([]).volatile(),
  cache: z.boolean().default(true).volatile(), // 单 query 结果缓存开关（防限流/省额度）
  cacheTtl: z.number().default(5).volatile(), // 缓存时长（分钟），0-5 可配置（使用处再 clamp）
  // web_fetch 短 TTL 读缓存（分钟）：默认 0 关闭；1-5 开启，只对无查询串的普通 http(s) 页面生效。
  fetchCacheTtl: z.number().default(0).volatile(),
  // #69 §1：multi 并发引擎上限。0 = 不限制（默认，保持现况：跑整个语言池）。
  // 这是「天花板」不是配额——候选不够就少跑，不会凑数。
  // #69：搜索强度档位。off = 跟随 provider 设置（默认，升级行为不变）；
  // fast / balanced = 单引擎；deep = 多引擎。只在 provider 是 auto/multi/空时生效。
  searchProfile: z.string().default("off").volatile(),
  // Independent tier settings: singleTier applies when the default search mode
  // is Auto / a pinned engine; multiTier applies to Multi Search. Empty = legacy.
  singleTier: z.string().default("").volatile(),
  multiTier: z.string().default("").volatile(),
  // UI-level flag: true = the numeric budget / concurrency / target fields are
  // hand-edited custom values; false = they are locked to the selected preset.
  searchProfileCustom: z.boolean().default(false).volatile(),
  // 搜索总预算（毫秒）：0 = 跟随 searchProfile（fast 8s / balanced 15s / deep 30s / off 30s），
  // 显式正数夹在 1000..120000。串行回退链与 multi 并发共用同一个总预算。
  searchBudgetMs: z.number().default(0).volatile(),
  // 单引擎单次尝试超时（毫秒）：0 = 自动（总预算一半、上限 10 秒），正数夹在 1000..60000。
  // 预算内单源超时会换下一个候选并短冷却，不再把剩余总预算一次吃光。
  engineTimeoutMs: z.number().default(0).volatile(),
  // 单引擎延迟对冲（毫秒）：0 = 关闭；开启后（500..10000ms）首源未在阈值内返回时并行补发下一免额外费用候选，
  // 谁先通过质量门控用谁，被取消的一方不记入冷却。仅作用于单引擎分支。
  hedgeDelayMs: z.number().default(0).volatile(),
  // #69 Phase 2.2: per-turn cumulative hard-stop budgets (0 = unlimited; resets on turn/end).
  maxSearchesPerTurn: z.number().default(0).volatile(),
  maxFetchesPerTurn: z.number().default(4).volatile(),
  maxCharsPerTurn: z.number().default(24000).volatile(),
  // #69：是否启用同优先级引擎轮换（默认关闭，保持用户配置的池内固定顺序）。
  engineRotation: z.boolean().default(false).volatile(),
  multiMaxEngines: z.number().default(0).volatile(),
  // #69 §3：multi 目标成功源数。0 = 跟随搜索档位（deep 为 2，其余为 1）；
  // 未达标时用链路里未试过的引擎补跑，补跑也达不到时只附提示——不丢弃结果、不让搜索失败（目标 ≠ 硬下限）。
  multiMinSources: z.number().default(0).volatile(),
  // #109: ceiling for the number of unique results a multi_search call returns.
  multiMaxResults: z.number().default(20).volatile(),
  keyStorage: z.string().default("credentials").volatile(), // key 存储位置：credentials（凭据中心）| settings（设置页）
  lang: z.string().default("zh").volatile(),
  // UI 语言（zh/en）；为空或 auto 时跟随 DSH 界面语言，与搜索 lang 和提示词语言独立。
  uiLang: z.string().default("").volatile(),
  // 注入给模型的提示词/工具描述语言（en/zh）。默认 en；与 uiLang、搜索结果语言互相独立。
  promptLanguage: z.string().default("zh").volatile(),
  // #102：提示词分三段（状态 / 工具 / 约束），每段第 1 页是内置页、第 2 页起是用户页；当前页即注入内容。
  promptStatePages: z.array(z.string()).default([]).volatile(),
  promptStateIndex: z.number().default(0).volatile(),
  // 工具段只有语言开关：空表示跟随 promptLanguage；一次切换全部工具那句话。
  promptToolsLang: z.string().default("").volatile(),
  promptConstraintsPages: z.array(z.string()).default([]).volatile(),
  promptConstraintsIndex: z.number().default(0).volatile(),
  // #148：第四段「结果展示」。第 1/2/3 页内置英/中/俄，第 4 页起用户自己写。
  promptDisplayPages: z.array(z.string()).default([]).volatile(),
  promptDisplayIndex: z.number().default(0).volatile(),
  // #102：按工具开关，关掉就不注册（工具 schema 一并从上下文消失）。
  disabledTools: z.array(z.string()).default([]).volatile(),
  // Hide the long-tail tools behind one extra_search tool. Volatile: the
  // toolbox flag is part of each localizedEffect key, so saving it re-registers
  // the long-tail tools and extra_search without restarting the plugin.
  toolbox: z.boolean().default(true).volatile(),
  // Engine-list system-prompt size (#267): full | compact | off. Compact keeps a
  // short routing line without dumping all engine IDs into every turn.
  enginePromptMode: z.string().default("compact").volatile(),
  // #248：按定时/自动来源或 sessionId / cwd / agentPreset 硬排除引擎。
  // 整个字段 .volatile() 使改动即时生效；内层字段不可再标 volatile（Schemastery 禁止嵌套 volatile）。
  sessionEnginePolicy: z.object({
    scheduled: z.object({
      disabledEngines: z.array(z.string()).default([]),
    }).default({}),
    rules: z.array(z.object({
      enabled: z.boolean().default(true),
      sessionId: z.string().default(""),
      cwd: z.string().default(""),
      agentPreset: z.string().default(""),
      disabledEngines: z.array(z.string()).default([]),
    })).default([]),
  }).default({}).volatile(),
  // Optional deep research extension (installed from the Extensions area).
  // 3600s is the ceiling for one `deep_research` call; 0 = no timeout.
  deepResearchTimeoutSec: z.number().default(3600).volatile(),
  deepResearchSubagents: z.number().default(4).volatile(),
  // Paged `deep-research` preset prompt (same contract as promptState/Constraints/Display):
  // pages 1–3 are built-in read-only en/zh/ru; page 4+ are editable user pages.
  deepResearchPromptPages: z.array(z.string()).default([]).volatile(),
  deepResearchPromptIndex: z.number().default(0).volatile(),
  // Empty = ~/.dsh/free-search-reports.
  deepResearchReportDir: z.string().default("").volatile(),
  region: z.string().volatile(),
  bingMarket: z.string().default("zh-CN").volatile(),
  // 是否在 web.fetchProvider 为空/出厂默认 http 时接管 fetch（#83：显式 pin http 的用户可关掉）。
  fetchProviderTakeover: z.boolean().default(true).volatile(),
  // #142：DSH 的「DeepSeek 搜索 API」开关会把 web.fetchProvider 写成
  // deepseek-fetch-api（这是搜索开关的副作用，不是抓取选择）。默认让路；
  // 打开此项时忽略上一项的判据，把抓取无条件改回 fs-quality-fetch。
  fetchProviderForce: z.boolean().default(false).volatile(),
  // T1.5 headless browser rendering (default on, matching 0.9.x behaviour).
  browserFetch: z.boolean().default(true).volatile(),
  // #155: proxy for search-engine requests. Empty = leave the transport to the
  // platform fetch, which follows the proxy env vars. Accepts http://, https://
  // and socks5:// (optionally with user:pass).
  searchProxy: z.string().default("").volatile(),
  // #197: the fetch tiers use node:http(s), so they never saw searchProxy —
  // only the proxy env vars. This is their own switch. Empty = fall through to
  // fetchUsesSearchProxy, then to the env vars. http/https only: the tunnel has
  // no SOCKS client, and a socks value is reported instead of silently ignored.
  fetchProxy: z.string().default("").volatile(),
  // Opt-in inheritance. Deliberately off: someone may keep the search proxy for
  // scraping-heavy engines while fetching everything else direct.
  fetchUsesSearchProxy: z.boolean().default(false).volatile(),
  // #249: optional URL-prefix proxy for GitHub hosts only (api.github.com,
  // raw.githubusercontent.com, github.com). Default empty = off. Must be https;
  // only the web_fetch T1 direct tier uses it (the browser tier does not).
  githubPrefix: z.string().default("").volatile(),
  // #160: custom browser executable. Empty = probe the built-in candidate list;
  // set = use exactly this path, and skip T1.5 entirely when it is missing
  // (falling back to another browser would hide a bad path).
  browserPath: z.string().default("").volatile(),
  // Discussion #226：T1.5 浏览器后端 ""（自动，默认）/ chromium / moli。自动模式在 browserPath
  // 文件名为 moli / moli.exe 时用 Moli 参数；显式 moli 时必须有 browserPath（不拿系统 Edge 套 Moli 参数）。
  browserBackend: z.string().default("").volatile(),
  // #201：无头浏览器从哪找代理。system = 不传参数，交给 Chromium 读桌面 / 系统代理
  // （默认，保持原行为）；direct = 强制直连；follow = 跟随抓取代理，没有就直连。
  browserProxy: z.string().default("system").volatile(),
  // #204 / #250：抓取到的 HTML 是否先抽正文再交给宿主。默认 off，行为与之前完全一致；
  // simple = 零依赖启发式，抽不出来就回退原 HTML；cli = 外部命令（stdin HTML -> stdout 文本），
  // 失败回退 simple。
  extract: z.string().default("off").volatile(),
  // #250: external extractor (extract: "cli"). Empty command = not enabled.
  // extractArgs is passed to execFile verbatim (no shell).
  extractCommand: z.string().default("").volatile(),
  extractArgs: z.array(z.string()).default([]).volatile(),
  // Opt-in reserved ranges for transparent-proxy fake-ip DNS (Clash/mihomo
  // commonly use 198.18.0.0/15). Loopback / RFC1918 / link-local stay blocked.
  allowFakeIpCidrs: z.array(z.string()).default([]).volatile(),
  // Which keyed tier runs first after direct/browser: "exa" (default) or "firecrawl".
  fetchPrefer: z.string().default("exa").volatile(),
  // Optional Tencent Yuanbao FetchPro tier in web_fetch quality chain (reuses TENCENTCLOUD_WSA_APIKEY):
  // "off" (default) | "afterBrowser" | "beforeExa".
  fetchProTier: z.string().default("off").volatile(),
  // Parallel fallback: "ask" by default (prompts per failed URL via ask_user_question,
  // never auto-sends); "off" disables it; "keyless"/"keyed" auto-fallback only after
  // earlier fetch tiers fail. (MCP/stdio still defaults to "off".)
  parallelFetch: z.string().default("ask").volatile(),
  safeSearch: z.string().default("off").volatile(),
  searxngInstances: z.array(z.string()).volatile(),
  // degoog（自建搜索聚合器，见 https://github.com/degoog-org/degoog）：需要自己的实例，默认不启用。
  degoogInstances: z.array(z.string()).volatile(),
  googleCseId: z.string().default("").volatile(),
  metasoApiKey: z.string().role("secret").volatile(),
  metasoScope: z.string().default("webpage").volatile(),
  yandexApiKey: z.string().role("secret").volatile(),
  yandexFolderId: z.string().default("").volatile(),
  yandexSearchType: z.string().default("auto").volatile(),
  yuanbaoApiKey: z.string().role("secret").volatile(),
  yuanbaoMode: z.number().default(0).volatile(),
  yuanbaoSite: z.string().default("").volatile(),
  searxngBearerToken: z.string().role("secret").volatile(),
  degoogApiKey: z.string().role("secret").volatile(),
  platforms: z.array(z.string()).default(["github", "v2ex", "bilibili", "reddit", "hn", "stackoverflow", "wikipedia", "npm", "youtube", "vimeo", "juejin", "douban", "qiita", "x"]).volatile(),
  anysearchApiKey: z.string().role("secret").volatile(),
  exaApiKey: z.string().role("secret").volatile(),
  tavilyApiKey: z.string().role("secret").volatile(),
  // #153：Tavily 兼容端点（留空 = 官方 https://api.tavily.com/search）。
  tavilyBaseUrl: z.string().default("").volatile(),
  keenableApiKey: z.string().role("secret").volatile(),
  firecrawlApiKey: z.string().role("secret").volatile(),
  parallelApiKey: z.string().role("secret").volatile(),
  braveApiKey: z.string().role("secret").volatile(),
  zhipuApiKey: z.string().role("secret").volatile(),
  zhipuSearchEngine: z.string().default("search_std").volatile(),
  zhipuCodingApiKey: z.string().role("secret").volatile(),
  zhipuCodingRegion: z.string().default("cn").volatile(),
  kimiGlobalApiKey: z.string().role("secret").volatile(),
  stepfunApiKey: z.string().role("secret").volatile(),
  stepfunCategory: z.string().default("").volatile(),
  stepfunPlanApiKey: z.string().role("secret").volatile(),
  minimaxPlanApiKey: z.string().role("secret").volatile(),
  minimaxPlanRegion: z.string().default("cn").volatile(),
  perplexityApiKey: z.string().role("secret").volatile(),
  // Optional OpenAI-compatible gateway URL and model name (e.g. http://127.0.0.1:8787/v1 + sonar-pro).
  perplexityBaseUrl: z.string().default("").volatile(),
  perplexityModel: z.string().default("").volatile(),
  serpbaseApiKey: z.string().role("secret").volatile(),
  serperApiKey: z.string().role("secret").volatile(),
  serplyApiKey: z.string().role("secret").volatile(),
  outcrawlApiKey: z.string().role("secret").volatile(),
  specstreamApiKey: z.string().role("secret").volatile(),
  taplineApiKey: z.string().role("secret").volatile(),
  searchapiApiKey: z.string().role("secret").volatile(),
  serpapiApiKey: z.string().role("secret").volatile(),
  openalexApiKey: z.string().role("secret").volatile(),
  semanticScholarApiKey: z.string().role("secret").volatile(),
  context7ApiKey: z.string().role("secret").volatile(),
  googleCseApiKey: z.string().role("secret").volatile(),
  deepseekApiKey: z.string().role("secret").volatile(),
  deepseekToolsApiKey: z.string().role("secret").volatile(),
  saucenaoApiKey: z.string().role("secret").volatile(),
  googleVisionApiKey: z.string().role("secret").volatile(),
  deepseekToolsBaseUrl: z.string().default("").volatile(),
  // #124：自定义 DeepSeek 兼容抓取端点（可选）。留空 = 不启用该层。
  deepseekFetchApiKey: z.string().role("secret").volatile(),
  deepseekFetchBaseUrl: z.string().default("").volatile(),
  // deepseek-tools 单条摘要上限（0 = 不截断）与总预算（0 = 关闭）。
  snippetMaxChars: z.number().default(600).volatile(),
  snippetBudgetChars: z.number().default(6000).volatile(),
  // #165：按官方 rerank_score 过滤（0 = 不过滤；1.5 是官方"高质量"线）。
  deepseekToolsMinScore: z.number().default(0).volatile(),
  youcomApiKey: z.string().role("secret").volatile(),
  baiduApiKey: z.string().role("secret").volatile(),
  kimiApiKey: z.string().role("secret").volatile(),
  aliyunApiKey: z.string().role("secret").volatile(),
  doubaoApiKey: z.string().role("secret").volatile(),
  tinyfishApiKey: z.string().role("secret").volatile(),
  jinaApiKey: z.string().role("secret").volatile(),
  zhihuApiKey: z.string().role("secret").volatile(),
  // 语言分池（评审意见 B）：auto 的 routeHead 与 multi 的并发池按查询语言二选一；未配置用默认两组
  zhPool: z.array(z.string()).volatile(),
  enPool: z.array(z.string()).volatile(),
  customPools: z.array(z.object({
    id: z.string().default(""),
    name: z.string().default(""),
    matchType: z.string().default("keyword"),
    rule: z.string().default(""),
    engines: z.array(z.string()).default([]),
  })).default([]).volatile(),
  // #152：按次计费引擎入池策略。off = 现状（永不入池）；auto = 只允许 Auto 路由使用；
  // multi = Auto 与 Multi 并发池都允许（Multi 会并发整池，每次搜索产生多份费用）。
  poolPolicy: z.string().default("off").volatile(),
  // 质量升级池：research 证据闸门判 insufficient 的补搜轮引擎；未配置用默认池（#59 自带）
  escalationEngines: z.array(z.string()).volatile(),
  // 模型内置搜索：key + 模型名 + Base URL（后两者留空用默认，便于走兼容网关）
  openaiApiKey: z.string().role("secret").volatile(),
  geminiApiKey: z.string().role("secret").volatile(),
  claudeApiKey: z.string().role("secret").volatile(),
  openaiModel: z.string().volatile(),
  openaiBaseUrl: z.string().volatile(),
  geminiModel: z.string().volatile(),
  geminiBaseUrl: z.string().volatile(),
  claudeModel: z.string().volatile(),
  claudeBaseUrl: z.string().volatile(),
  // 旧版 settings.yaml `free-search:` 段的一次性迁移标记（见 readLegacyFreeSearchSection）
  legacyYamlMigrated: z.boolean().default(false).volatile(),
});

// 每次搜索请求生效的活动上下文：域名黑名单、搜索代理、抓取代理、活动落盘开关。
// searchOnce / runEngineTest / runMultiSearchOnce 三个入口共用这一处，只改这里就能同时覆盖。
// 历史原因：#72 黑名单；#155（回归）代理（runEngineTest 也被 multi_search 工具 / 设置页
// bridge 直接调用，不经 searchOnce；漏设会让冷进程下的测试走直连，受限网络全红、
// 能直连的则假阳性）；#197 抓取层走 node:http(s)，看不到搜索链的 undici dispatcher，
// 需要单独的活动值。
function applyActiveSearchContext(cfg) {
  setActiveBlockedDomains(cfg.blockedDomains);
  setActiveSearchProxy(cfg.searchProxy);
  setConfiguredFetchProxy(effectiveFetchProxy(cfg));
  activitySetPersistEnabled(effectiveActivityPersist(cfg));
}

// 搜索结果的证据摘要行。缓存命中、单引擎成功/低置信回退、多引擎合并、工具渲染
// 都走同一套「质量评估结果 + summarizeEvidence + formatEvidenceSummary」组合。
function evidenceSummaryFor({ query, sources, quality } = {}) {
  return formatEvidenceSummary(
    summarizeEvidence({ query, sources: sources ?? [], quality })
  );
}

// 把证据摘要追加到结果内容上（已有同类摘要时由 appendEvidenceSummary 去重）。
function appendEvidenceToResult(result, { query, quality }) {
  const line = evidenceSummaryFor({ query, sources: result.sources, quality });
  if (line) result.content = appendEvidenceSummary(result.content, line);
  return result;
}


function apply(ctx, config) {
  // 重入保护：同一个 ctx 上 apply 只跑一次。rc.2 的 boot 里出现过未 dispose 的重入，
  // 会撞上下面的重复注册（provider / route），导致 entry 反复失败把 boot 拖死。
  if (appliedContexts.has(ctx)) {
    ctx.logger?.warn?.(`free-search: v${PACKAGE_VERSION} apply() already ran on this context — skipping the re-entry`);
    return;
  }
  appliedContexts.add(ctx);
  // #173：把「已跑过」的标记随 fiber 一起撤销。
  //
  // Cordis 在注入的服务重新提供时会撤销本 fiber 的全部效应，然后在**同一个
  // ctx 上**再调一次 apply —— 那是正常重跑，不是异常重入。只加不减会把正常
  // 重跑也挡掉，结果是插件只剩一个空 fiber：工具、设置页、桥路由全部消失，
  // 直到手动重启插件。只在「没撤销就重入」时才该拦住。
  if (typeof ctx.effect === "function") {
    ctx.effect(() => () => appliedContexts.delete(ctx), "free-search: apply re-entry guard");
  }
  // 版本可观测性：激活时打一行，内存里跑的到底是哪个版本一眼可见。
  // 走 logOnce：同一进程里重复 apply（含 Cordis 撤销后的正常重跑）只打一次，
  // 与下面的接管日志同一套去重，别把日志刷成噪音。
  logOnce(ctx.logger, "info", `free-search: v${PACKAGE_VERSION} activated`);
  // #202：开关要在加载配置时就生效。只在搜索入口里设的话，启动后第一次是
  // domain_search / platform_search 时，落盘标志还停在默认的 true。
  activitySetPersistEnabled(effectiveActivityPersist(config));
  // 活动记录有 250ms 的合批写窗口。插件卸载（reload）时进程还在，定时器会被
  // 撤销但内存里攒着的行不会自己落地，所以 dispose 时同步写一次（t-231）。
  // 进程退出由 activity.js 的 exit 钩子负责，那里不能 await，同样走同步写。
  if (typeof ctx.effect === "function") {
    ctx.effect(() => () => activityFlushSync(), "free-search: flush activity writes on dispose");
  }
  // 注册类调用统一做幂等：已存在 / 重复就跳过并记日志，而不是抛错中断 apply。
  //
  // #194：这条「复用」只对 bridge 路由有用，而 bridge 现在走逐条 effect 了。
  // 剩下用它的两个地方（search / fetch provider）撞名时「复用」是错的：
  // dsh 的 provider 登记挂在调用者 fiber 上，正常重跑时上一轮早已撤销，不会
  // 撞名；能撞上的只有另一个插件登记了同名 id。这时复用别人的 provider 会让
  // 接管照做但搜索实际走对方，设置页和引擎配置全部失效，用户只看到一条警告。
  // 所以撞名就抛，和 bridge 一致，让 apply 失败并在插件列表里可见。
  const registerOnce = (call, provider, label) => {
    try {
      return call();
    } catch (error) {
      const message = String(error?.message ?? error);
      if (error?.code === "WEB_DUPLICATE_PROVIDER" || /already registered|duplicate/i.test(message)) {
        throw new Error(
          `free-search: ${label} "${provider.id}" is already registered by another plugin; ` +
            `refusing to reuse it (that would silently route searches elsewhere)`,
          { cause: error },
        );
      }
      throw error;
    }
  };
  const current = () => resolveConfig(config);
  // #248：当前工具调用所在会话被策略/手动覆盖额外排除的引擎。
  // 不在会话上下文里（如设置页「测试引擎」按钮、doctor）时为空集合，不影响全局诊断与显式测试。
  const sessionSearchDisabledSet = (cfg = current()) => {
    const scope = getSessionPolicyContext();
    if (scope === null) return new Set();
    const manual = typeof scope.sessionId === "string" && scope.sessionId !== ""
      ? getSessionManualDisabled(scope.sessionId)
      : [];
    const evaluated = evaluateSessionPolicy(
      { policy: cfg.sessionEnginePolicy, context: scope, manualDisabled: manual },
      { isKnown: isKnownEngine },
    );
    return new Set(evaluated.disabledEngines);
  };
  const effectiveSessionAwareDisabled = (cfg = current()) => {
    const merged = new Set(effectiveDisabledEngines(cfg));
    for (const id of sessionSearchDisabledSet(cfg)) merged.add(id);
    return [...merged];
  };
  const querySessionPolicy = (body = {}) => {
    const sid = String(body?.sessionId ?? "").trim();
    let context = sid ? getRememberedSessionContext(sid) : { sessionId: "", sourceKind: "", cwd: "", agentPreset: "", origin: "" };
    // 右栏查询时直接读活会话的 header 与当前轮来源：不用等本会话先跑过一次搜索工具才显示 cwd/preset/source。
    let title = "";
    if (sid !== "") {
      try {
        const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : null;
        const sessionsSvc = typeof ctx.get === "function" ? ctx.get("sessions") : null;
        const agent = agentsSvc && typeof agentsSvc.get === "function" ? agentsSvc.get(sid) : null;
        let session = agent?.session;
        if (!session && sessionsSvc && typeof sessionsSvc.get === "function") {
          try { session = sessionsSvc.get(sid); } catch {}
        }
        if (session) {
          let boundary = null;
          try {
            boundary = agentsSvc && typeof agentsSvc.turnBoundaryOf === "function" ? agentsSvc.turnBoundaryOf(session) : null;
          } catch {}
          const header = session.header ?? {};
          const detected = detectTurnSourceKind(session, boundary);
          context = {
            sessionId: sid,
            sourceKind: detected || context.sourceKind || "",
            cwd: typeof header.cwd === "string" && header.cwd !== "" ? header.cwd : (context.cwd ?? ""),
            agentPreset: typeof header.agentPreset === "string" && header.agentPreset !== "" ? header.agentPreset : (context.agentPreset ?? ""),
            origin: typeof header.origin === "string" && header.origin !== "" ? header.origin : (context.origin ?? ""),
          };
          rememberSessionContext(context);
          try {
            const titleSvc = typeof ctx.get === "function" ? ctx.get("sessionTitle") : null;
            const snap = titleSvc && typeof titleSvc.get === "function" ? titleSvc.get(session) : null;
            if (typeof snap?.title === "string") title = snap.title;
          } catch {}
          if (!title && typeof header.title === "string") title = header.title;
        }
      } catch {}
    }
    const manual = getSessionManualDisabled(sid);
    const cfg = current();
    const evaluated = evaluateSessionPolicy(
      { policy: cfg.sessionEnginePolicy, context, manualDisabled: manual },
      { isKnown: isKnownEngine },
    );
    // 逐规则/定时/手动归属（原始 engine id 与规则 index，文案由客户端按语言拼接，避免多规则重叠时只有并集看不出归属）。
    const normPolicy = normalizeSessionEnginePolicy(cfg.sessionEnginePolicy, isKnownEngine);
    const provenanceRules = [];
    normPolicy.rules.forEach((rule, index) => {
      if (matchSessionRule(rule, context) && rule.disabledEngines.length > 0) {
        provenanceRules.push({ index, engines: rule.disabledEngines.slice() });
      }
    });
    const provenance = {
      scheduled: context.sourceKind === "schedule" ? normPolicy.scheduledDisabled.slice() : [],
      rules: provenanceRules,
      manual: manual.filter((id) => isKnownEngine(id)),
    };
    return {
      ok: true,
      value: {
        ...evaluated,
        provenance,
        title,
        origin: context.origin ?? "",
        candidateEngines: effectiveAllowedEngines(cfg).filter((id) => isKnownEngine(id)),
      },
    };
  };
  const setSessionPolicyOverride = (body = {}) => {
    const sid = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
    if (sid === "" || !Array.isArray(body?.disabledEngines)) {
      return { ok: false, code: "session-policy-rejected", message: "sessionId and disabledEngines array are required" };
    }
    setSessionManualDisabled(sid, body.disabledEngines, isKnownEngine);
    return querySessionPolicy({ sessionId: sid });
  };

  // 右栏「深度研究」页桥接：后台执行、实时进度、取消与历史报告浏览。
  const deepResearchJobs = new Map();
  let deepResearchJobSeq = 0;
  const trimDeepResearchJobs = () => {
    const finished = [...deepResearchJobs.values()].filter((job) => job.status !== "running");
    if (finished.length <= 10) return;
    finished.sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    for (const old of finished.slice(0, finished.length - 10)) deepResearchJobs.delete(old.id);
  };
  const publicJobView = (job) => ({
    id: job.id,
    query: job.query,
    rounds: job.rounds,
    provider: job.provider,
    status: job.status,
    stage: job.stage,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    error: job.error,
    reportPath: job.reportPath,
    runDir: job.runDir,
    citationPassRate: job.citationPassRate,
  });
  const deepResearchBridge = {
    status() {
      const cfg = current();
      const providers = (researchState.providers ?? []).map((p) => ({
        id: String(p.id),
        label: p.label ?? { en: String(p.id), zh: String(p.id) },
      }));
      const jobs = [...deepResearchJobs.values()]
        .sort((a, b) => b.startedAt - a.startedAt)
        .map(publicJobView);
      return {
        ok: true,
        value: {
          installed: providers.length > 0,
          providers,
          reportDir: resolveReportDir(cfg),
          jobs,
          reports: listReports(resolveReportDir(cfg), 20),
        },
      };
    },
    start(body = {}) {
      const query = String(body?.query ?? "").trim();
      if (!query) return { ok: false, code: "invalid-query", message: "query is required" };
      const providers = researchState.providers ?? [];
      if (providers.length === 0) {
        return { ok: false, code: "not-installed", message: "deep research extension is not installed" };
      }
      const roundsRaw = Number(body?.rounds);
      const rounds = Number.isFinite(roundsRaw) ? Math.min(10, Math.max(1, Math.round(roundsRaw))) : 2;
      const providerId = typeof body?.provider === "string" ? body.provider.trim() : "";
      const controller = new AbortController();
      deepResearchJobSeq += 1;
      const jobId = `dr-${Date.now().toString(36)}-${deepResearchJobSeq}`;
      const job = {
        id: jobId,
        query,
        rounds,
        provider: providerId || String(providers[0]?.id ?? ""),
        status: "running",
        stage: "starting",
        startedAt: Date.now(),
        finishedAt: 0,
        error: "",
        reportPath: "",
        runDir: "",
        citationPassRate: null,
        controller,
      };
      deepResearchJobs.set(jobId, job);
      trimDeepResearchJobs();
      const cfg = current();
      const timeoutSec = clampTimeoutSec(cfg.deepResearchTimeoutSec);
      const timeoutMs = timeoutSec === 0 ? 0 : timeoutSec * 1000;
      void runDeepResearch({
        providers,
        providerId,
        query,
        rounds,
        config: cfg,
        signal: controller.signal,
        logger,
        onProgress: (ev) => {
          if (ev?.stage) job.stage = String(ev.stage);
          if (ev?.runDir) job.runDir = String(ev.runDir);
        },
        hostFactory: ({ config: liveConfig, onProgress }) =>
          createResearchHost({
            ctx,
            logger,
            config: liveConfig,
            signal: controller.signal,
            subagents: clampSubagents(liveConfig.deepResearchSubagents),
            timeoutMs,
            onProgress,
          }),
      })
        .then((res) => {
          job.status = res.timedOut ? "timed-out" : "done";
          job.stage = "done";
          job.finishedAt = Date.now();
          job.reportPath = String(res.reportPath ?? "");
        })
        .catch((err) => {
          job.status = controller.signal.aborted ? "cancelled" : "failed";
          job.finishedAt = Date.now();
          job.error = String(err?.message ?? err);
        });
      return { ok: true, value: { jobId, job: publicJobView(job) } };
    },
    cancel(body = {}) {
      const jobId = String(body?.jobId ?? "").trim();
      const job = deepResearchJobs.get(jobId);
      if (!job) return { ok: false, code: "not-found", message: "job not found" };
      if (job.status === "running") {
        job.controller.abort();
        job.status = "cancelled";
        job.finishedAt = Date.now();
      }
      return { ok: true, value: { job: publicJobView(job) } };
    },
    read(body = {}) {
      const name = String(body?.name ?? "").trim();
      try {
        const value = readReportFile(resolveReportDir(current()), name);
        return { ok: true, value };
      } catch (err) {
        return { ok: false, code: "read-failed", message: String(err?.message ?? err) };
      }
    },
    delete(body = {}) {
      const name = String(body?.name ?? "").trim();
      try {
        const value = deleteReportFile(resolveReportDir(current()), name);
        return { ok: true, value };
      } catch (err) {
        return { ok: false, code: "delete-failed", message: String(err?.message ?? err) };
      }
    },
    reveal(body = {}) {
      const name = String(body?.name ?? "").trim();
      try {
        const value = revealReportFile(resolveReportDir(current()), name);
        return { ok: true, value };
      } catch (err) {
        return { ok: false, code: "reveal-failed", message: String(err?.message ?? err) };
      }
    },
  };
  // #155：给统一出口挂一个「现读配置」的兜底解析器。模块级活动值仍由各入口写入，
  // 但只要有任何一个入口漏写（runEngineTest 就漏过），这里也不会退回直连。
  setSearchProxyResolver(() => current().searchProxy);
  // 测试替身里的 ctx 可能没有 effect；宿主一定有。
  if (typeof ctx.effect === "function") ctx.effect(() => () => setSearchProxyResolver(null));
  const engineRuntime = createEngineRuntime();
  const quotaKeyFailoverEnabled = () => current().quotaKeyFailover !== false;
  const engineConcurrency = (engine) =>
    SERP_FAMILY.has(engine) ? SERP_CONCURRENCY_LIMIT : ENGINE_CONCURRENCY_LIMIT;
  // #102：工具开关查询（每次调用都读最新配置，保存后即时生效）。
  const toolEnabled = (id) => !normalizeDisabledTools(current().disabledTools).includes(id);
  const toolbox = createToolbox({ isOn: () => current().toolbox === true });
  const toolboxKey = () => (current().toolbox === true ? "tb:1" : "tb:0");
  const logger = ctx.logger;
  // 本地首次安装/首次运行标记（只写 DSH_HOME，不上报任何地方）。
  // 老版本升级上来的用户没有这个标记，用已有状态/迁移标记兜底判为老用户。
  const installState = recordInstallState({
    version: PACKAGE_VERSION,
    legacyEvidence: () => Boolean(current().legacyYamlMigrated),
  });
  // 诊断：每个引擎为什么不可用、冷却还剩多久。全部是本地事实，不发网络请求。
  const doctorReport = async ({ redact = false } = {}) => {
    const cfg = current();
    const disabled = new Set(effectiveDisabledEngines(cfg));
    const cooling = new Map(cooldowns.snapshot().map((entry) => [entry.id, entry]));
    const engines = [];
    // 诊断只列「实际会跑的」：开关打开 + 在白名单里 + 没被禁用。
    //
    // 原来用 fallbackOrder ∪ allowedEngines，而 fallbackOrder 是固定全量清单
    // （成员不可增删，只决定顺序）。于是无论用户怎么配，诊断都列出全部 46 个，
    // 免 key 用户首装就看到二十几行「缺凭据」——那些引擎的开关是关的，一次
    // 请求都不会发。诊断要回答「哪些引擎现在是活的」，不是「插件认识哪些引擎」。
    // HTML 家族和按次计费引擎只要用户把开关打开，就已在 enabledEngines 里。
    for (const id of enabledEngines(
      cfg.disabledEngines,
      cfg.fallbackOrder,
      cfg.allowedEngines,
      cfg.chainEnabled,
    )) {
      const descs = credentialRequirement(id) ?? [];
      let configured = true;
      if (descs.length > 0) {
        configured = id === "perplexity" && String(cfg.perplexityBaseUrl ?? "").trim() !== "";
        if (!configured) {
          for (const desc of descs) {
            const key = await resolveApiKey(desc.env, desc.settings, true);
            if (key) {
              configured = true;
              break;
            }
          }
        }
      }
      const entry = cooling.get(id);
      engines.push({
        id,
        stats: engineRuntime.snapshot()[id] ?? null,
        disabled: disabled.has(id),
        credential: { required: descs.length > 0, configured, envs: descs.map((desc) => desc.env) },
        cooling:
          entry === undefined
            ? null
            : {
                remainingMs: entry.remainingMs,
                cls: entry.cls,
                reason: entry.reason ? redactSecrets(String(entry.reason)) : entry.reason,
              },
      });
    }
    const injected = composeInjectedPrompt(cfg);
    const migrationManifest = readMigrationManifest(fileURLToPath(new URL("..", import.meta.url)));
    const migrations = migrationManifest.entries.map((entry) => entry.engine);
    const webProvider = (key) => {
      try {
        return String(providerSelection(ctx.web, key).current ?? "");
      } catch {
        return "";
      }
    };
    const rawGrok = probeGrokStatus();
    const grokStatus = redact
      ? {
          status: rawGrok.status,
          note: rawGrok.status === "ready"
            ? "cli + auth ok"
            : String(rawGrok.note ?? "").replaceAll(os.homedir(), "~"),
        }
      : rawGrok;
    return buildDoctorReport({
      version: PACKAGE_VERSION,
      dshVersion: detectDshVersion(),
      nodeVersion: process.versions.node,
      dshHome: dshHomeDir(),
      redactPaths: redact,
      migrations,
      provider: cfg.provider,
      effectiveProvider: cfg.provider || autoDefaultProvider,
      searchProvider: webProvider("searchProvider"),
      fetchProvider: webProvider("fetchProvider"),
      promptLanguage: promptLanguageOf({ promptLanguage: cfg.promptLanguage }),
      promptChars: injected.length,
      promptInjected: Boolean(injected),
      poolsConfigured:
        (Array.isArray(cfg.zhPool) && cfg.zhPool.length > 0) ||
        (Array.isArray(cfg.enPool) && cfg.enPool.length > 0),
      tools: { enabled: [], disabled: normalizeDisabledTools(cfg.disabledTools) },
      toolsKnown: TOOL_IDS,
      grokStatus,
      engines,
    });
  };

  // 自动默认：探测一次出口地区；DSH_FREE_SEARCH_DEFAULT 可直接覆盖。
  void resolveAutoDefaultProvider().then((provider) => {
    logger.info(`free-search: default engine resolves to ${provider}`);
    try {
      refreshPrompt?.();
    } catch {}
  });
  // credentials 服务可能晚于本插件挂载（跨 bundle 顺序），运行期动态获取而不是 apply 时缓存
  const getCredentials = () => ctx.get("credentials");

  // #84：读取宿主的远程访问信任集合（--trusted-host / --public-url），供桥接 Host 围栏使用。
  // webStartup 只在 dsh web 下提供；拿不到就维持 loopback-only 的老行为。
  ctx.inject(["webStartup"], (sctx) => {
    try {
      const startup = sctx.get("webStartup");
      if (!startup) return;
      if (Array.isArray(startup.trustedHosts)) {
        rememberTrustedHosts(startup.trustedHosts);
      }
      if (typeof startup.publicUrl === "string" && startup.publicUrl) {
        try {
          bridgeTrust.publicHost = new URL(startup.publicUrl).host;
        } catch {}
      }
    } catch {}
  });

  // #214：Desktop 的 connection 服务直接带着宿主已经验证过的 trustedHosts。
  // 这比只读 webApp 的 publicUrl 更完整：只配 trustedHosts、没有 publicUrl 时也能放行。
  ctx.inject(["connection"], (sctx) => {
    try {
      rememberTrustedHosts(sctx.get("connection")?.trustedHosts);
    } catch {}
  });

  // #214：DSH Desktop 不组合 webStartup，但一定会提供 webApp。
  // 它对外宣告的地址就是宿主的 publicUrl，桥接围栏必须和宿主 /api 用同一个 authority。
  // webStartup 已经给出 publicUrl 时不覆盖；只有为空时才用 webApp 兜底。
  ctx.inject(["webApp"], (sctx) => {
    try {
      if (bridgeTrust.publicHost) return;
      const host = advertisedHostOf(sctx.get("webApp"));
      if (host) bridgeTrust.publicHost = host;
    } catch {}
  });

  // 系统提示词动态刷新：设置变更时重新生成，避免显示旧引擎
  let refreshPrompt = null;
  // Multi Search 执行器在 runEngineTest 定义后初始化；provider.search 运行时再调用。
  let runMultiSearch = null;

  // 单 query 结果缓存（provider.search 内闭包持有）：LRU 50 条 / TTL 可配置
  const searchCache = new Map(); // key -> { value, expiresAt }
  // #69：等价能力层内引擎轮换游标（仅在 engineRotation 开启且未命中缓存时递增）。
  let engineRotationCursor = 0;
  const nextEngineRotationOffset = () => {
    const offset = engineRotationCursor;
    engineRotationCursor = (engineRotationCursor + 1) % 1_000_000;
    return offset;
  };

  // 旧版 settings.yaml `free-search:` 段的一次性补种：核心不会导入它（只映射 3 个特例），
  // 这里在首次启动时把可识别的字段写进本条目 config，之后靠 legacyYamlMigrated 去重。
  const migrateLegacySettingsFile = async (settings) => {
    if (current().legacyYamlMigrated) return;
    const legacy = readLegacyFreeSearchSection();
    if (legacy === null) return;
    const cfg = current();
    const ops = [];
    for (const [key, value] of Object.entries(legacy.section)) {
      if (!LEGACY_MIGRATABLE_KEYS.includes(key)) continue;
      if (JSON.stringify(cfg[key]) === JSON.stringify(value)) continue;
      ops.push({ op: "set", path: [key], value });
    }
    if (ops.length === 0) return;
    ops.push({ op: "set", path: ["legacyYamlMigrated"], value: true });
    await settings.mutate(FREE_SEARCH_NS, ops);
    logger.info(
      `free-search: migrated ${ops.length - 1} field(s) from legacy ${legacy.file} "free-search:" section into this entry's config`
    );
  };

  // key 优先级：credentials（.credentials.yaml 凭据中心，官方推荐）> settings 的 free-search.<x>ApiKey（遗留兼容）> 环境变量
  // 多 key：同一个字段/环境变量里用逗号（或分号/换行）分隔多个 key。
  // 命中 auth/quota 失败时整条链重试一次并轮换到下一把，而不是直接判死。
  const keyRings = new Map();
  const ringFor = (envName, raw) => {
    const keys = splitApiKeys(raw);
    const signature = keys.join("\u0000");
    const previous = keyRings.get(envName);
    if (!previous || previous.signature !== signature) {
      keyRings.set(envName, { keys, index: 0, signature });
    }
    return keyRings.get(envName);
  };
  // Optional-key engines (Tavily/Exa/...) are deliberately absent from
  // REQUIRED_CREDENTIALS because they also work without a key. Once a key is
  // configured they still need per-key cooling, so list their env names here.
  const OPTIONAL_ENGINE_KEY_ENVS = {
    anysearch: "ANYSEARCH_API_KEY",
    exa: "EXA_API_KEY",
    tavily: "TAVILY_API_KEY",
    keenable: "KEENABLE_API_KEY",
    firecrawl: "FIRECRAWL_API_KEY",
    parallel: "PARALLEL_API_KEY",
  };
  const keyRingEnvsForEngine = (engine) => {
    const envs = new Set((credentialRequirement(engine) ?? []).map((desc) => desc.env));
    if (OPTIONAL_ENGINE_KEY_ENVS[engine]) envs.add(OPTIONAL_ENGINE_KEY_ENVS[engine]);
    return [...envs];
  };
  const keyRingLengthFor = (engine) => {
    let max = 1;
    for (const envName of keyRingEnvsForEngine(engine)) {
      const ring = keyRings.get(envName);
      if (ring) max = Math.max(max, ring.keys.length);
    }
    return max;
  };
  // keylessFirst: while an engine runs its keyless tier, key lookups come back empty so
  // the engine's own "key ? keyed API : keyless endpoint" branch takes the keyless side.
  const keylessTier = new AsyncLocalStorage();
  const resolveApiKey = async (envName, settingsKey, peek = false) => {
    if (keylessTier.getStore() === true) {
      const ring = keyRings.get(envName);
      if (ring) ring.lastUsed = undefined;
      return "";
    }
    let raw = "";
    const credentials = getCredentials();
    if (credentials) {
      try {
        const resolved = await credentials.resolve(envName);
        if (resolved?.value) raw = resolved.value;
      } catch {}
    }
    if (!raw) {
      const cfg = current();
      if (settingsKey && cfg[settingsKey]) raw = cfg[settingsKey];
      else raw = process.env[envName] ?? "";
    }
    if (!raw) return "";
    const ring = ringFor(envName, raw);
    const picked = pickKeyFromRing(ring, peek, (key) => cooldowns.isCooling(keyCooldownId(envName, key)));
    if (picked) {
      rememberSecret(picked);
      if (!peek) ring.lastUsed = { key: picked, at: Date.now() };
    }
    return picked;
  };
  // 失败时先按 key 冻结：一把 key 额度用尽不该冻住还有额度的引擎。
  // 返回 true 表示引擎还有可用 key，调用方不要再冻结整个引擎。
  const coolKeysForEngine = (engine, cls, message, rateLimited = false) => {
    const delay = cooldownDelayFor(cls, message) ?? (rateLimited ? SHORT_COOLDOWN_MS : null);
    if (delay === null) return false;
    const envNames = keyRingEnvsForEngine(engine);
    if (envNames.length === 0) return false;
    let cooled = 0;
    let usable = 0;
    for (const envName of envNames) {
      const ring = keyRings.get(envName);
      if (!ring || !ring.lastUsed) continue;
      cooldowns.set(keyCooldownId(envName, ring.lastUsed.key), delay, { reason: message, cls });
      cooled += 1;
      usable += ring.keys.filter((key) => !cooldowns.isCooling(keyCooldownId(envName, key))).length;
    }
    if (cooled === 0) return false;
    if (usable > 0) {
      logger.warn(`free-search: ${engine} key rested for ${Math.round(delay / 1000)}s, ${usable} key(s) still usable`);
      return true;
    }
    return false;
  };

  // web_fetch 的云端抓取层不是搜索引擎，但同样可能配置多把 key；按 env 冻结刚失败的那把。
  const coolKeyForEnv = (env, key, cls, message, rateLimited = false) => {
    const delay = cooldownDelayFor(cls, message) ?? (rateLimited ? SHORT_COOLDOWN_MS : null);
    if (delay === null) return false;
    const ring = keyRings.get(env);
    if (!ring || !key) return false;
    cooldowns.set(keyCooldownId(env, key), delay, { reason: message, cls });
    return ring.keys.some((candidate) => !cooldowns.isCooling(keyCooldownId(env, candidate)));
  };
  // 豆包搜索：主 key 名 DOUBAO_SEARCH_API_KEY；官方示例也用 WEB_SEARCH_API_KEY，作为回退
  const resolveDoubaoKey = async () => {
    const primary = await resolveApiKey("DOUBAO_SEARCH_API_KEY", "doubaoApiKey");
    if (primary) return primary;
    return resolveApiKey("WEB_SEARCH_API_KEY", undefined);
  };
  // 知乎：凭据中心 ZHIHU_API_KEY → 本条目 config zhihuApiKey → 环境变量（三级解析；无 key 时引擎跳过）
  const resolveZhihuKey = (peek = false) => resolveApiKey("ZHIHU_API_KEY", "zhihuApiKey", peek);
  // You.com：标准名 YDC_API_KEY，旧名 YOUCOM_API_KEY 作为别名继续生效（不配 key 走免 key 档）
  const resolveYoucomKey = async () =>
    keylessTier.getStore() === true ? "" : resolveYoucomApiKey({
      resolveCredential: async (ref) => {
        const credentials = getCredentials();
        if (!credentials) return "";
        try {
          return (await credentials.resolve(ref))?.value ?? "";
        } catch {
          return "";
        }
      },
      settingsValue: current().youcomApiKey,
      env: process.env,
    });

  // 总控 provider：按 settings 的 provider 字段路由到任意引擎。
  // 任何引擎失败（缺 key / 401 / 限流 / 网络）都会自动轮流尝试下一个引擎，
  // 直到成功或全部失败。并在结果里附带回退提示，避免 agent 搜索直接失败。
  // Engine implementation registry. Routing, fallback and caching stay in this
  // file; each entry only adapts the per-engine arguments and key requirement.
  class EngineSkip extends Error {
    constructor(message, preferredMessage = message) {
      super(message);
      this.preferredMessage = preferredMessage;
    }
  }

  const requireEngineKey = async (env, settingsKey, label, hint = "") => {
    const key = await resolveApiKey(env, settingsKey);
    if (!key) throw new EngineSkip(`${label} requires ${env}${hint}`, `${env} is not configured`);
    return key;
  };

  const engineRunners = {
    ddg: ({ query, maxResults, cfg, timeRange, signal }) =>
      searchDdgHtml(query, maxResults, { ...cfg, timeRange }, signal),
    "ddg-lite": ({ query, maxResults, cfg, timeRange, signal }) =>
      searchDdgLite(query, maxResults, { ...cfg, timeRange }, signal),
    bing: ({ query, maxResults, cfg, signal }) => searchBing(query, maxResults, cfg, signal),
    searxng: async ({ query, maxResults, cfg, timeRange, signal }) =>
      searchSearxng(query, maxResults, {
        ...cfg,
        timeRange,
        searxngBearerToken: await resolveApiKey("SEARXNG_BEARER_TOKEN", "searxngBearerToken"),
      }, signal),
    degoog: async ({ query, maxResults, cfg, timeRange, signal }) =>
      searchDegoog(query, maxResults, {
        ...cfg,
        timeRange,
        lang: searchLanguage(configLanguage(cfg)),
        degoogApiKey: await resolveApiKey("DEGOOG_API_KEY", "degoogApiKey"),
      }, signal),
    anysearch: async ({ query, maxResults, signal }) =>
      searchAnysearch(query, maxResults, signal, await resolveApiKey("ANYSEARCH_API_KEY", "anysearchApiKey")),
    exa: async ({ query, maxResults, timeRange, signal }) => {
      const key = await resolveApiKey("EXA_API_KEY", "exaApiKey");
      return key
        ? searchExa(query, maxResults, key, timeRange, signal)
        : searchExaMCP(query, maxResults, timeRange, signal);
    },
    tavily: async ({ query, maxResults, timeRange, signal }) =>
      searchTavily(
        query,
        maxResults,
        await resolveApiKey("TAVILY_API_KEY", "tavilyApiKey"),
        timeRange,
        signal,
        current().tavilyBaseUrl
      ),
    keenable: async ({ query, maxResults, timeRange, signal }) =>
      searchKeenable(query, maxResults, await resolveApiKey("KEENABLE_API_KEY", "keenableApiKey"), timeRange, signal),
    firecrawl: async ({ query, maxResults, timeRange, signal }) => {
      const key = await resolveApiKey("FIRECRAWL_API_KEY", "firecrawlApiKey");
      if (!key && isFirecrawlKeylessBlocked()) {
        throw new Error(
          "Firecrawl keyless tier is blocked from this network (VPN/proxy egress, remembered for 6h; switch proxy to retry) — configure FIRECRAWL_API_KEY or use another engine"
        );
      }
      return searchFirecrawl(query, maxResults, key, timeRange, signal);
    },
    parallel: async ({ query, maxResults, timeRange, signal }) => {
      const key = await resolveApiKey("PARALLEL_API_KEY", "parallelApiKey");
      return key
        ? searchParallel(query, maxResults, key, timeRange, signal)
        : searchParallelMCP(query, maxResults, timeRange, signal);
    },
    zhipu: async ({ query, maxResults, timeRange, signal }) =>
      searchZhipu(query, maxResults, await requireEngineKey("ZHIPU_API_KEY", "zhipuApiKey", "Zhipu"), timeRange, signal, current().zhipuSearchEngine),
    "zhipu-coding": async ({ query, maxResults, timeRange, signal }) =>
      searchZhipuCoding(query, maxResults, await requireEngineKey("ZHIPU_CODING_API_KEY", "zhipuCodingApiKey", "Zhipu Coding"), timeRange, signal, current().zhipuCodingRegion),
    "kimi-global": async ({ query, maxResults, timeRange, signal }) =>
      searchKimiGlobal(query, maxResults, await requireEngineKey("MOONSHOT_AI_API_KEY", "kimiGlobalApiKey", "Kimi Global"), timeRange, signal),
    stepfun: async ({ query, maxResults, timeRange, signal }) =>
      searchStepfun(query, maxResults, await requireEngineKey("STEPFUN_API_KEY", "stepfunApiKey", "StepFun"), timeRange, signal, current().stepfunCategory),
    "stepfun-plan": async ({ query, maxResults, timeRange, signal }) =>
      searchStepfunPlan(query, maxResults, await requireEngineKey("STEPFUN_PLAN_API_KEY", "stepfunPlanApiKey", "StepFun Step Plan"), timeRange, signal),
    "minimax-plan": async ({ query, maxResults, timeRange, signal }) =>
      searchMinimaxPlan(query, maxResults, await requireEngineKey("MINIMAX_PLAN_API_KEY", "minimaxPlanApiKey", "MiniMax Plan"), timeRange, signal, current().minimaxPlanRegion),
    perplexity: async ({ query, maxResults, cfg, signal }) => {
      const baseUrl = String(cfg?.perplexityBaseUrl ?? "").trim();
      const key = baseUrl
        ? await resolveApiKey("PERPLEXITY_API_KEY", "perplexityApiKey")
        : await requireEngineKey("PERPLEXITY_API_KEY", "perplexityApiKey", "Perplexity");
      return searchPerplexity(query, maxResults, key, { baseUrl, model: cfg?.perplexityModel }, signal);
    },
    "deepseek-official": async ({ query, maxResults, signal }) =>
      searchDeepSeekOfficial(query, maxResults, await requireEngineKey("DEEPSEEK_API_KEY", "deepseekApiKey", "DeepSeek"), signal),
    "deepseek-tools": async ({ query, maxResults, rawTimeRange, signal }) => {
      const key =
        (await resolveApiKey("DEEPSEEK_TOOLS_API_KEY", "deepseekToolsApiKey")) ||
        (await requireEngineKey("DEEPSEEK_API_KEY", "deepseekApiKey", "DeepSeek"));
      return searchDeepSeekTools(query, maxResults, key, rawTimeRange, signal, current().deepseekToolsBaseUrl, current().snippetMaxChars, current().snippetBudgetChars, current().deepseekToolsMinScore);
    },
    serpbase: async ({ query, maxResults, cfg, signal }) =>
      searchSerpbase(query, maxResults, await requireEngineKey("SERPBASE_API_KEY", "serpbaseApiKey", "SerpBase"), cfg, signal),
    serper: async ({ query, maxResults, cfg, signal }) =>
      searchSerper(
        query,
        maxResults,
        await requireEngineKey("SERPER_API_KEY", "serperApiKey", "Serper", " (get one at serper.dev)"),
        { ...cfg, timeRange: cfg?.timeRange },
        signal
      ),
    serply: async ({ query, maxResults, cfg, signal }) =>
      searchSerply(query, maxResults, await requireEngineKey("SERPLY_API_KEY", "serplyApiKey", "Serply", " (get one at serply.io)"), cfg, signal),
    google: async ({ query, maxResults, timeRange, signal }) => {
      const key = await requireEngineKey("GOOGLE_CSE_API_KEY", "googleCseApiKey", "Google");
      const cfg = current();
      if (!cfg.googleCseId) {
        throw new EngineSkip(
          "Google Custom Search requires a Programmable Search Engine ID (googleCseId)",
          "googleCseId is not configured"
        );
      }
      return searchGoogle(query, maxResults, key, cfg.googleCseId, timeRange, {
        lang: searchLanguage(configLanguage(cfg)),
        safeSearch: cfg.safeSearch,
      }, signal);
    },
    metaso: async ({ query, maxResults, timeRange, signal }) => {
      const key = await requireEngineKey("METASO_API_KEY", "metasoApiKey", "Metaso", " (get one at metaso.cn/api)");
      return searchMetaso(query, maxResults, key, current().metasoScope, timeRange, signal);
    },
    yandex: async ({ query, maxResults, timeRange, signal }) => {
      const key = await requireEngineKey("YANDEX_API_KEY", "yandexApiKey", "Yandex", " (create one at aistudio.yandex.cloud)");
      const cfg = current();
      if (!cfg.yandexFolderId) {
        throw new EngineSkip("Yandex requires a folder ID (yandexFolderId)", "yandexFolderId is not configured");
      }
      return searchYandex(query, maxResults, key, cfg.yandexFolderId, {
        searchType: cfg.yandexSearchType,
        lang: searchLanguage(configLanguage(cfg)),
        safeSearch: cfg.safeSearch,
      }, timeRange, signal);
    },
    yuanbao: async ({ query, maxResults, timeRange, signal }) => {
      const key = await requireEngineKey(
        "TENCENTCLOUD_WSA_APIKEY",
        "yuanbaoApiKey",
        "Yuanbao",
        " (create one at console.cloud.tencent.com/wsapi)"
      );
      const cfg = current();
      return searchYuanbao(query, maxResults, key, {
        mode: cfg.yuanbaoMode,
        site: cfg.yuanbaoSite,
      }, timeRange, signal);
    },
    searchapi: async ({ query, maxResults, cfg, timeRange, signal }) =>
      searchSearchApi(query, maxResults, await requireEngineKey("SEARCHAPI_API_KEY", "searchapiApiKey", "SearchApi", " (get one at https://www.searchapi.io)"), cfg, timeRange, signal),
    serpapi: async ({ query, maxResults, cfg, timeRange, signal }) =>
      searchSerpApi(query, maxResults, await requireEngineKey("SERPAPI_API_KEY", "serpapiApiKey", "SerpApi", " (get one at https://serpapi.com)"), cfg, timeRange, signal),
    you: async ({ query, maxResults, signal }) =>
      searchYoucom(query, maxResults, await resolveYoucomKey(), signal),
    doubao: async ({ query, maxResults, timeRange, signal }) => {
      const key = await resolveDoubaoKey();
      if (!key) throw new EngineSkip("Doubao requires DOUBAO_SEARCH_API_KEY", "DOUBAO_SEARCH_API_KEY is not configured");
      return searchDoubao(query, maxResults, key, timeRange, signal);
    },
    zhihu_global: async ({ query, maxResults, timeRange, signal }) => {
      const key = await resolveZhihuKey();
      if (!key) throw new EngineSkip("Zhihu requires ZHIHU_API_KEY", "ZHIHU_API_KEY is not configured");
      return searchZhihuGlobal(query, maxResults, key, timeRange, signal);
    },
    zhihu_site: async ({ query, maxResults, signal }) => {
      const key = await resolveZhihuKey();
      if (!key) throw new EngineSkip("Zhihu requires ZHIHU_API_KEY", "ZHIHU_API_KEY is not configured");
      return searchZhihuSite(query, maxResults, key, signal);
    },
    agy: async ({ query, maxResults, signal }) => {
      if (!agyAvailable()) {
        throw new EngineSkip(
          "Antigravity CLI is not installed (install Antigravity or set AGY_BIN)",
          "Antigravity CLI is not installed"
        );
      }
      return searchAgy(query, maxResults, { signal });
    },
  };

  for (const id of SERP_FAMILY) {
    engineRunners[id] = ({ query, maxResults, timeRange, signal }) =>
      searchSerpEngine(id, query, { maxResults, timeRange, signal });
  }

  // keylessFirst: engines that have both a keyless tier and a keyed tier. Probes say
  // whether a key is configured (peek only, no ring position is consumed).
  const keyedTierProbes = {
    exa: () => resolveApiKey("EXA_API_KEY", "exaApiKey", true),
    tavily: () => resolveApiKey("TAVILY_API_KEY", "tavilyApiKey", true),
    keenable: () => resolveApiKey("KEENABLE_API_KEY", "keenableApiKey", true),
    firecrawl: () => resolveApiKey("FIRECRAWL_API_KEY", "firecrawlApiKey", true),
    parallel: () => resolveApiKey("PARALLEL_API_KEY", "parallelApiKey", true),
    anysearch: () => resolveApiKey("ANYSEARCH_API_KEY", "anysearchApiKey", true),
    you: () => resolveYoucomKey(),
  };
  const KEYLESS_RETRY_WITH_KEY = new Set(["quota", "auth", "bot-wall", "transient"]);
  const keylessRestUntil = new Map();
  // #210: tag the result/error with the tier that served it. Engines with only one
  // route (bing, brave, …) are not wrapped and stay untagged.
  const markAccessMode = (value, mode) => {
    if (value === null || typeof value !== "object") return value;
    try {
      value.accessMode = mode;
      return value;
    } catch {
      return { ...value, accessMode: mode };
    }
  };
  const runTagged = async (run, mode) => {
    try {
      return markAccessMode(await run(), mode);
    } catch (error) {
      markAccessMode(error, mode);
      throw error;
    }
  };
  const accessModeOf = (value) => {
    const mode = value?.accessMode;
    return mode === "anonymous" || mode === "authenticated" ? mode : undefined;
  };
  const ACCESS_MODES = new Set(["keylessOnly", "keylessFirst", "authFirst", "authOnly"]);
  const DUAL_TIER_ENGINES = Object.keys(keyedTierProbes);
  // A keyed tier that failed on auth, a bot wall or the network may fall back to
  // the anonymous tier. Quota/rate-limit failures must not switch identity to
  // dodge the provider's limit.
  const KEYED_RETRY_WITH_KEYLESS = new Set(["auth", "bot-wall", "transient"]);
  const normalizeAccessPolicy = (value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
    const out = {};
    for (const [engine, mode] of Object.entries(value)) {
      if (DUAL_TIER_ENGINES.includes(engine) && ACCESS_MODES.has(mode)) out[engine] = mode;
    }
    return out;
  };
  const accessPolicyFor = (engine) => {
    const configured = normalizeAccessPolicy(current().engineAccessPolicy)[engine];
    if (configured) return configured;
    // Preserve the pre-#210 global behavior exactly: true = keyless-first,
    // false = keyed when a key exists (no cross-tier fallback), keyless otherwise.
    return current().keylessFirst === true ? "keylessFirst" : "keyedNoFallback";
  };
  // Run the keyless tier first when a key is configured and keylessFirst is on; if that
  // tier is out of quota, rate limited, needs auth or is unreachable, run again with the key.
  // A failed keyless tier rests for a while so the next searches go straight to the key.
  const withKeylessFirst = async (engine, run, signal) => {
    const probe = keyedTierProbes[engine];
    if (!probe) return run();
    const mode = accessPolicyFor(engine);
    const hasKey = await probe();
    const keylessRun = async () => {
      try {
        return markAccessMode(await keylessTier.run(true, run), "anonymous");
      } catch (error) {
        markAccessMode(error, "anonymous");
        throw error;
      }
    };

    if (mode === "keylessOnly") return keylessRun();
    if (mode === "authOnly") {
      if (!hasKey) throw new EngineSkip(`${engine} requires a key under the authOnly policy`, `${engine} has no key configured`);
      return runTagged(run, "authenticated");
    }
    if (mode === "authFirst") {
      if (!hasKey) return keylessRun();
      try {
        return await runTagged(run, "authenticated");
      } catch (error) {
        if (signal?.aborted) throw error;
        const failure = classifyFailure(error);
        if (failure.rateLimited || !KEYED_RETRY_WITH_KEYLESS.has(failure.class)) throw error;
        logger.warn(`free-search: ${engine} keyed tier failed [${failure.class}] (${redactSecrets(failure.message, environmentSecrets())}), retrying with the keyless tier`);
        return keylessRun();
      }
    }
    if (mode === "keyedNoFallback") {
      return hasKey ? runTagged(run, "authenticated") : keylessRun();
    }
    // keylessFirst (explicit, or inherited from the default true).
    if (!hasKey) return keylessRun();
    if ((keylessRestUntil.get(engine) ?? 0) > Date.now()) return runTagged(run, "authenticated");
    try {
      const result = await keylessRun();
      // #229：keyless 档正常返回但 0 条结果（解析格式变化、结果被相关性过滤掉等）时，
      // 若用户配置了 key，再试一次 keyed 档，避免静默返回 OK (0 results)。
      if (hasKey && Array.isArray(result?.sources) && result.sources.length === 0) {
        logger.warn(`free-search: ${engine} keyless tier returned 0 results, retrying with the configured key`);
        return runTagged(run, "authenticated");
      }
      return result;
    } catch (error) {
      if (signal?.aborted) throw error;
      const failure = classifyFailure(error);
      const keylessBlocked = engine === "firecrawl" && isFirecrawlKeylessBlocked();
      if (!keylessBlocked && !KEYLESS_RETRY_WITH_KEY.has(failure.class)) throw error;
      const rest = Math.min(cooldownDelayFor(failure.class, failure.message) ?? SHORT_COOLDOWN_MS, DEFAULT_QUOTA_COOLDOWN_MS);
      keylessRestUntil.set(engine, Date.now() + rest);
      logger.warn(`free-search: ${engine} keyless tier failed [${failure.class}] (${redactSecrets(failure.message, environmentSecrets())}), retrying with the configured key`);
      return runTagged(run, "authenticated");
    }
  };
  for (const id of Object.keys(keyedTierProbes)) {
    const keyFirstRunner = engineRunners[id];
    engineRunners[id] = (args) => withKeylessFirst(id, () => keyFirstRunner(args), args?.signal);
  }

  // -------------------------------------------------------------------------
  // 外部引擎（可选安装包）。发现是异步的（入口模块走 import()），所以这里
  // 不阻塞 apply：登记完成前，外部 id 还不在表里，搜索链自然跳过它——
  // 表现与「该引擎未启用」一致，不会让任何一次搜索失败。
  //
  // 每次调用 runner 都现解析凭据（保存设置后下一轮立即生效），并且只解析这个
  // 引擎自己声明的名字：不传 cfg，所以拿不到别人的 key。
  const registerExternalEngine = (engine) => {
    const names = externalCredentialNames(engine);
    engineRunners[engine.id] = async ({ query, maxResults, timeRange, signal }) => {
      const keys = {};
      for (const name of names) {
        let value = await resolveApiKey(name, LEGACY_EXTERNAL_KEY_FIELDS[name] ?? null);
        if (!value) {
          for (const alias of engine.keyFallbacks?.[name] ?? []) {
            value = await resolveApiKey(alias, LEGACY_EXTERNAL_KEY_FIELDS[alias] ?? null);
            if (value) break;
          }
        }
        if (value) keys[name] = value;
      }
      for (const name of names) {
        if (!keys[name]) throw new EngineSkip(`${engine.id} requires ${name}`, `${name} is not configured`);
      }
      const options = {};
      for (const [optionName, descriptor] of Object.entries(engine.options ?? {})) {
        const value = current()?.[descriptor.config];
        if (value !== undefined && value !== null && String(value).trim() !== "") options[optionName] = String(value).trim();
      }
      const result = await engine.search(
        searchContext({ query, maxResults, timeRange, keys, fetch: proxyFetch, signal, options }),
      );
      const normalized = normalizeEngineResult(result, Math.max(1, Number(maxResults) || 20));
      // 坏形状当引擎失败处理：进冷却、回退链继续，绝不把垃圾往下游传。
      if (normalized === null) throw new Error(`${engine.id} returned an invalid result shape`);
      return normalized;
    };
  };

  // 卸载后的清理钩子：setExternalEngines 在模块顶层，看不到这里的 engineRunners，
  // 所以由 apply() 把「删 runner」注册进去。
  setPruneExternalRunners((ids) => {
    for (const id of ids) delete engineRunners[id];
  });

  const discover = async () => {
    // 与装扩展同一条判断：activeProfileDir() 优先，取不到才用 detectInstallMode()。
    // 两处必须一致，否则装进一个 profile、扫另一个 profile，扩展装了也看不见。
    const profileDir = activeProfileDir() ?? detectInstallMode()?.profileDir ?? null;
    if (profileDir === null) return;
    try {
      const { engines, failures } = await discoverExternalEngines({ profileDir, builtinIds: ALL_ENGINES });
      setExternalEngines(engines, failures);
      for (const engine of engines) registerExternalEngine(engine);
      if (engines.length > 0) {
        logger?.info?.(`free-search: ${engines.length} external engine(s) registered: ${engines.map((e) => e.id).join(", ")}`);
      }
    } catch (error) {
      // 发现过程本身出问题也不能拖垮插件启动。
      logger?.warn?.(`free-search: external engine discovery failed — ${String(error?.message ?? error)}`);
    }
  };
  const initialDiscover = discover();
  if (typeof ctx.effect === "function") ctx.effect(() => () => setExternalEngines([]));

  // Optional research extensions are discovered separately: they are packages
  // in the same profile, but they register a tool, not an engine.
  const researchState = { providers: [], failures: [] };
  let refreshDeepResearchPreset = () => {};
  const discoverResearchExtensions = async () => {
    const profileDir = activeProfileDir() ?? detectInstallMode()?.profileDir ?? null;
    if (profileDir === null) return;
    try {
      const { providers, failures } = await discoverResearchProviders({ profileDir, logger });
      researchState.providers = providers;
      researchState.failures = failures;
      refreshDeepResearchPreset();
      if (providers.length > 0) {
        logger?.info?.(`free-search: research extension(s) registered: ${providers.map((provider) => provider.id).join(", ")}`);
      }
    } catch (error) {
      logger?.warn?.(`free-search: research extension discovery failed — ${String(error?.message ?? error)}`);
    }
  };
  const initialResearchDiscover = discoverResearchExtensions();

  const provider = {
    id: "ddg",
    available() {
      return true;
    },
    // 单 query 结果缓存：key=query+maxResults+timeRangeLabel+preferred，Map 天然 LRU
    async search(request, signal) {
      // #108: every result and error leaving the provider must be valid Unicode —
      // a lone surrogate in the history rejects every later request upstream.
      //
      // 已经被外层包住时（platform_search 的 vimeo 回退会走进来）复用那条记录，
      // 不再开第二条 —— 一次工具调用只该在面板里出现一次。
      const outerRun = activityCurrentRun();
      const activity = outerRun ?? activityBegin({
        query: request?.query,
        engine: request?.engine,
        timeRange: request?.timeRange,
        sessionId: undefined,
      });
      try {
        // Key rotation happens per engine inside searchOnce, before the fallback
        // chain moves on to another engine. Do not retry the whole chain here: the
        // old attempt count came from the globally longest key ring, which made
        // unrelated engines retry when one engine had several keys.
        const result = await activityRunWith(activity, async () => {
          const safe = sanitizeSearchResult(await provider.searchOnce(request, signal));
          if (Array.isArray(safe.sources)) safe.sources = dedupeNearDuplicates(safe.sources);
          // 宿主把 provider 结果原样搬进工具输出（`truncated: result.truncated`），
          // 而 lossless JSON 不许有 undefined 值。任何一个引擎忘了写 truncated，
          // 整个 web_search 就会以 INVALID_TOOL_OUTPUT 失败（#169）。出口统一补齐。
          return { ...safe, truncated: safe?.truncated === true };
        });
        if (outerRun === undefined) activityFinish(activity, { result });
        return result;
      } catch (error) {
        if (outerRun === undefined) activityFinish(activity, { error });
        throw sanitizeError(error);
      }
    },
    async searchOnce(request, signal) {
      // 公共咽喉校验：web_search / advanced_search / raw-search 三条路径都经过这里
      if (request === null || typeof request !== "object" || typeof request.query !== "string" || request.query.trim().length === 0) {
        throw new Error("query is required");
      }
      const cfg = current();
      const searchStartedAt = Date.now();
      applyActiveSearchContext(cfg);
      // #92：Accept-Language 跟随 lang（显式 bingMarket 优先），不再固定中文
      setActiveAcceptLanguage(acceptLanguageFor(cfg));
      setActiveOutputLanguage(outputLanguage(configLanguage(cfg)));
      // #248：会话级排除在这里并入 disabledEngines，后续链构建、白名单/黑名单过滤、
      // 回退与缓存 key（disabledEngines 参与 buildCacheKey）自动隔离，不改全局配置。
      const disabledEngines = effectiveSessionAwareDisabled(cfg);
      const fallbackOnSet = new Set(normalizeFallbackOn(cfg.fallbackOn));
      const disabledSet = new Set(disabledEngines);
      const configuredFallbackOrder = Array.isArray(cfg.fallbackOrder) ? cfg.fallbackOrder : [];
      const customFallbackOrder = hasCustomFallbackOrder(configuredFallbackOrder);
      const fallbackOrder = normalizeFallbackOrder(configuredFallbackOrder);
      // 首选引擎：free_search 工具显式指定（request.engine）优先于设置（cfg.provider）。
      const activeSid = String(getSessionPolicyContext()?.sessionId ?? "").trim();
      const rawSessionEngine = activeSid ? sessionSwitch.getEngineOverride(activeSid) : "";
      let searchProfile = normalizeSearchProfile(cfg.searchProfile);
      let tierBudgetMs = cfg.searchBudgetMs;
      let tierMaxEngines = cfg.multiMaxEngines;
      let tierMinSources = cfg.multiMinSources;
      if (hasSplitTierFields(cfg)) {
        // Independent tier settings: the default search mode decides single vs multi;
        // each tier only configures its own budget / concurrency values.
        const probe = resolveSearchMode({
          requestEngine: request.engine,
          sessionEngine: rawSessionEngine,
          provider: cfg.provider,
          searchProfile: "off",
          defaultProvider: autoDefaultProvider,
          isKnownEngine,
          profileAppliesTo,
          profileWantsMulti,
        });
        const split = resolveTierSettings(cfg, { multi: probe.preferred === "multi" });
        searchProfile = split.profile;
        tierBudgetMs = split.budgetMs;
        tierMaxEngines = split.maxEngines;
        tierMinSources = split.minSources;
      }
      const budgetMs = effectiveSearchBudgetMs({ searchBudgetMs: tierBudgetMs, searchProfile });
      const mode = resolveSearchMode({
        requestEngine: request.engine,
        sessionEngine: rawSessionEngine,
        provider: cfg.provider,
        searchProfile,
        defaultProvider: autoDefaultProvider,
        isKnownEngine,
        profileAppliesTo,
        profileWantsMulti,
      });
      const preferred = mode.preferred;
      // time_range 过滤（仅 advanced_search 工具透传；标准 web_search 无此参数）
      // 保留原始字符串用于 Note 展示；raw-search 桥可能已把 timeRange 解析成对象
      const timeRange = parseTimeRange(request.timeRange);
      const timeRangeLabel = typeof request.timeRange === "string" ? request.timeRange : String(timeRange?.days ?? timeRange?.after ?? "");

      // 缓存 TTL（分钟，0-5 可配置）；cache=false 或 ttl<=0 时完全禁用
      const cacheTtlMs = (Math.min(Math.max(Number(cfg.cacheTtl ?? 5), 0), 5)) * 60 * 1000;
      const cacheEnabled = cfg.cache !== false && cacheTtlMs > 0;
      const cacheKey = cacheEnabled
        ? buildCacheKey(
            request.query,
            request.maxResults,
            timeRangeLabel,
            preferred,
            disabledEngines,
            fallbackOrder,
            cfg.blockedDomains,
            effectiveMaxEngines(tierMaxEngines, searchProfile),
            effectiveMinSources(tierMinSources, searchProfile),
            cfg.zhPool,
            cfg.enPool,
            cfg.poolPolicy,
            {
              searchProfile,
              customPools: cfg.customPools ?? [],
              searchBudgetMs: budgetMs,
              multiMaxResults: normalizeMultiMaxResults(cfg.multiMaxResults),
              fallbackOn: normalizeFallbackOn(cfg.fallbackOn),
              chainEnabled: Array.isArray(cfg.chainEnabled) ? cfg.chainEnabled.slice() : [],
              engineRotation: cfg.engineRotation === true,
              keylessFirst: cfg.keylessFirst === true,
              engineAccessPolicy: cfg.engineAccessPolicy ?? {},
              quotaKeyFailover: cfg.quotaKeyFailover !== false,
              lang: String(cfg.lang ?? "zh").trim().toLowerCase() || "zh",
              bingMarket: cfg.bingMarket ?? "",
              safeSearch: cfg.safeSearch ?? "off",
              snippetMaxChars: cfg.snippetMaxChars ?? 600,
              snippetBudgetChars: cfg.snippetBudgetChars ?? 0,
              deepseekToolsMinScore: cfg.deepseekToolsMinScore ?? 0,
              zhipuSearchEngine: cfg.zhipuSearchEngine ?? "",
        zhipuCodingRegion: cfg.zhipuCodingRegion ?? "cn",
        stepfunCategory: cfg.stepfunCategory ?? "",
        minimaxPlanRegion: cfg.minimaxPlanRegion ?? "cn",
              metasoScope: cfg.metasoScope ?? "",
              yandexSearchType: cfg.yandexSearchType ?? "",
              yuanbaoMode: cfg.yuanbaoMode ?? 0,
              yuanbaoSite: cfg.yuanbaoSite ?? "",
              googleCseId: cfg.googleCseId ?? "",
              perplexityModel: cfg.perplexityModel ?? "",
              perplexityBaseUrl: cfg.perplexityBaseUrl ?? "",
              deepseekToolsBaseUrl: cfg.deepseekToolsBaseUrl ?? "",
              tavilyBaseUrl: cfg.tavilyBaseUrl ?? "",
              searxngInstances: Array.isArray(cfg.searxngInstances) ? cfg.searxngInstances.slice() : [],
              degoogInstances: Array.isArray(cfg.degoogInstances) ? cfg.degoogInstances.slice() : [],
            },
          )
        : null;
      if (cacheKey !== null) {
        const hit = searchCache.get(cacheKey);
        if (hit && hit.expiresAt > Date.now()) {
          if (signal?.aborted) throw new Error("search aborted");
          searchCache.delete(cacheKey);
          searchCache.set(cacheKey, hit);
          // #144：缓存命中不进引擎循环，用缓存里保存的 provider 补一条引擎记录，
          // 否则面板只能显示「引擎 暂无」。
          // #199：这里必须取当前的 run，不能引用 search() 里的局部变量 ——
          // searchOnce() 看不到它，缓存命中时会直接 ReferenceError。
          activityNoteCacheHit(activityCurrentRun(), hit.value?.provider ?? hit.value?.engine, hit.value?.sources?.length ?? 0);
          // #72：缓存命中同样过一遍黑名单——首版修复前写入的缓存里可能残留屏蔽域名
          const cachedResult = applyBlockedFilterToResult({ ...hit.value, sources: hit.value.sources?.slice() });
          const cachedQuality = assessResultQuality({ query: request.query, sources: cachedResult.sources ?? [] });
          appendEvidenceToResult(cachedResult, { query: request.query, quality: cachedQuality });
          attachSearchTrace(cachedResult, {
            engineUsed: hit.value?.provider ?? hit.value?.engine ?? "",
            latencyMs: 0,
            degraded: false,
            fallbackChain: [hit.value?.provider ?? hit.value?.engine].filter(Boolean).map(String),
            failureReason: "",
            resultCount: cachedResult.sources?.length ?? 0,
            quality: { level: cachedQuality.level, reasons: cachedQuality.reasons },
          });
          return { ...cachedResult, _cache: "hit" };
        }
        if (hit) searchCache.delete(cacheKey);
      }

      const currentRotationOffset = cfg.engineRotation === true && (preferred === "auto" || preferred === "multi")
        ? nextEngineRotationOffset()
        : 0;
      let multiFailure = null;
      if (preferred === "multi") {
        if (typeof runMultiSearch !== "function") throw new Error("multi search is not initialized");
        try {
          const multi = await runMultiSearch({ query: request.query, maxResults: request.maxResults, timeRange: request.timeRange, signal, rotationOffset: currentRotationOffset });
          // seenIn 是 multi 的内部溯源信息，不该原样写进对话历史；但面板要用它
          // 标出「这条来源是哪个引擎找到的」。改名成 engines 再交给下游。
          const providerSources = (multi.sources ?? []).map(({ seenIn, ...source }) =>
            Array.isArray(seenIn) && seenIn.length > 0 ? { ...source, engines: seenIn } : source,
          );
          const cached = { ...multi, sources: providerSources, provider: "multi_search", engine: "multi" };
          const multiTrace = getSearchTrace(multi);
          const multiQuality = multiTrace?.quality ?? assessResultQuality({ query: request.query, sources: providerSources });
          attachSearchTrace(cached, {
            ...(multiTrace ?? {}),
            engineUsed: multiTrace?.engineUsed ?? "multi_search",
            resultCount: providerSources.length,
            quality: { level: multiQuality.level, reasons: multiQuality.reasons },
          });
          if (cacheKey !== null && multiQuality.level !== "low") {
            searchCache.set(cacheKey, { value: cached, expiresAt: Date.now() + cacheTtlMs });
            if (searchCache.size > CACHE_MAX_ENTRIES) {
              const oldest = searchCache.keys().next().value;
              if (oldest !== undefined) searchCache.delete(oldest);
            }
          }
          return { ...cached, _cache: "miss" };
        } catch (error) {
          // 调用方主动取消时不得把取消伪装成 multi 失败再回退到单引擎链。
          if (signal?.aborted) throw error;
          // Multi 失败不直接让搜索失败：记录原因后回退到普通单引擎链（Note 里会说明）。
          multiFailure = error instanceof Error ? error.message : String(error);
          logger.warn(`free-search: multi search failed (${multiFailure}), falling back to the single-engine chain`);
        }
      }

      const plan = planSearchChain({
        query: request.query,
        preferred,
        timeRange,
        disabledEngines,
        fallbackOrder,
        customFallbackOrder,
        allowedEngines: cfg.allowedEngines,
        chainEnabled: cfg.chainEnabled,
        zhPool: cfg.zhPool,
        enPool: cfg.enPool,
        poolPolicy: cfg.poolPolicy,
        customPools: cfg.customPools ?? [],
        engineRotation: cfg.engineRotation === true,
        rotationOffset: currentRotationOffset,
        keylessFirst: cfg.keylessFirst === true,
        degoogInstances: cfg.degoogInstances,
        routeEngines,
        enabledEngines,
        isTimeEngine,
        isExplicitOnlyEngine,
      });
      let chain = plan.chain;
      let preferredSkippedReason = plan.preferredSkippedReason;

      let lastError = null;
      let usedEngine = null;
      let blockedFailure = null;
      // 首选引擎若被尝试后失败，记录失败详情（用于 Note）；multi 失败回退时沿用同一条通道
      let preferredFailure = multiFailure;
      let preferredFailureClass = null;
      // 失败感知回退（#36）：quota/auth/bot-wall 冷却中的引擎本轮直接跳过
      const cooled = filterCoolingChain({
        chain,
        preferred,
        now: Date.now(),
        isCoolingDown,
        isSessionCooldown: (engine) => cooldowns.isSession(engine),
      });
      chain = cooled.chain;
      if (cooled.preferredFailure) {
        preferredFailure = cooled.preferredFailure;
        preferredFailureClass = cooled.preferredFailureClass;
      }
      // 总超时预算：从请求开始计时，multi 失败回退到单引擎链时也只使用剩余预算，
      // 防止「multi 用完预算 + 回退链再来一份」让一次搜索拖到双倍时长。
      const BUDGET_MS = budgetMs;
      const deadline = searchStartedAt + BUDGET_MS;
      const attempts = [];
      const failureDetails = [];
      let lowQualityFallback = null;
      let usedHedge = false;
      const hedgedAttempted = new Set();
      const hedgeDelayMs = normalizeHedgeDelayMs(cfg.hedgeDelayMs);
      const noteAttempt = (engine, ok, detail = "") => {
        attempts.push({ engine, ok });
        if (!ok && detail) failureDetails.push(detail);
      };
      const appendContentNote = (result, note) => {
        const existing = typeof result.content === "string" ? result.content.trim() : "";
        result.content = existing ? `${existing} ${note}` : note;
      };
      const buildTrace = (engineUsed, result, quality) => ({
        engineUsed,
        latencyMs: Date.now() - searchStartedAt,
        ...(usedHedge ? { hedged: true } : {}),
        degraded: Boolean(
          quality?.lowConfidence ||
            failureDetails.length > 0 ||
            (engineUsed && preferred !== "auto" && engineUsed !== preferred)
        ),
        fallbackChain: [...new Set(attempts.map((entry) => entry.engine))],
        failureReason: failureDetails.slice(0, 3).join("; ").slice(0, 260),
        resultCount: Array.isArray(result?.sources) ? result.sources.length : 0,
        quality: quality ? { level: quality.level, reasons: quality.reasons } : undefined,
      });
      const finishLowQuality = ({ engine, result, quality }) => {
        clearCooldown(engine);
        result.sources = result.sources.map((s) =>
          s.snippet ? { ...s, snippet: cleanSnippet(s.snippet, snippetCap(engine)) } : s
        );
        appendContentNote(result, "Note: low-confidence results (" + quality.reasons.join(", ") + ").");
        appendEvidenceToResult(result, { query: request.query, quality });
        const cached = { ...result, provider: engine, engine };
        attachSearchTrace(cached, buildTrace(engine, cached, quality));
        return { ...cached, _cache: "miss" };
      };
      // 可变队列：transient 失败时把同一引擎插回一次再前进（#36）
      const retriedEngines = new Set();
      for (let qi = 0; qi < chain.length; qi++) {
        let engine = chain[qi];
        if (hedgedAttempted.has(engine)) continue;
        const primaryEngine = engine;
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          if (lowQualityFallback) return finishLowQuality(lowQualityFallback);
          throw new Error(`search timed out after ${BUDGET_MS / 1000}s`);
        }
        // 拆成三个信号：用户外部取消 signal、总预算 budgetSignal、单源尝试 attemptSignal。
        // 只有总预算耗尽或用户取消才算整次搜索超时；单源超时要走正常回退链换下一个引擎。
        const attemptBudgetMs = Math.min(remaining, effectiveAttemptTimeoutMs({ engineTimeoutMs: cfg.engineTimeoutMs, budgetMs: BUDGET_MS }));
        const budgetSignal = AbortSignal.timeout(remaining);
        const attemptSignal = AbortSignal.timeout(attemptBudgetMs);
        const effSignal = AbortSignal.any([...(signal !== undefined ? [signal] : []), budgetSignal, attemptSignal]);
        const act = activityCurrentRun();
        if (act) activityEngineStart(act, engine);
        try {
          let result;
          const runner = engineRunners[engine];
          if (runner === undefined) continue;
          let hedgeEngine;
          if (hedgeDelayMs > 0 && remaining >= hedgeDelayMs + HEDGE_MIN_REMAINING_MS) {
            for (let hj = qi + 1; hj < chain.length; hj++) {
              const candidate = chain[hj];
              if (
                candidate &&
                candidate !== engine &&
                engineRunners[candidate] !== undefined &&
                !isExplicitOnlyEngine(candidate) &&
                !hedgedAttempted.has(candidate)
              ) {
                hedgeEngine = candidate;
                break;
              }
            }
          }
          const runOne = async (target, targetSignal) => {
            const targetRunner = engineRunners[target];
            const startedAt = Date.now();
            try {
              const res = await runWithSignalAbort(
                () => engineRuntime.run(
                  target,
                  engineConcurrency(target),
                  () => targetRunner({
                    query: request.query,
                    maxResults: request.maxResults,
                    cfg,
                    timeRange,
                    rawTimeRange: request.timeRange,
                    signal: targetSignal,
                  }),
                  { signal: targetSignal }
                ),
                targetSignal,
              );
              engineRuntime.record(target, { ms: Date.now() - startedAt, sources: res.sources?.length ?? 0 });
              return res;
            } catch (error) {
              if (error instanceof HedgeCancelledError) throw error;
              if (error instanceof EngineSkip) throw error;
              engineRuntime.record(target, { ms: Date.now() - startedAt, error: classifyFailure(error) });
              throw error;
            }
          };
          try {
            const hedgeOutcome = await runHedgedAttempt({
              runAttempt: runOne,
              primary: engine,
              secondary: hedgeEngine,
              hedgeDelayMs,
              signal: effSignal,
              accept: (candidateResult) => {
                const filtered = candidateResult?.sources?.length > 0
                  ? applyBlockedFilterToResult(candidateResult)
                  : candidateResult;
                if (!filtered || !Array.isArray(filtered.sources) || filtered.sources.length === 0) return false;
                return !assessResultQuality({ query: request.query, sources: filtered.sources }).lowConfidence;
              },
              onHedgeStart: (secondary) => {
                hedgedAttempted.add(secondary);
                usedHedge = true;
                if (act) activityEngineStart(act, secondary);
              },
            });
            if (hedgeOutcome.hedged) {
              for (const side of hedgeOutcome.cancelled) {
                const loser = side === "primary" ? primaryEngine : hedgeEngine;
                if (act && loser) activityEngineEnd(act, loser, { skipped: true });
              }
              if (hedgeOutcome.winner === "secondary") {
                if (hedgeOutcome.errors?.primary && !(hedgeOutcome.errors.primary instanceof EngineSkip)) {
                  const pErr = hedgeOutcome.errors.primary;
                  const pFail = classifyFailure(pErr);
                  noteAttempt(primaryEngine, false, `${primaryEngine} [${pFail.class}] (${redactSecrets(pFail.message, environmentSecrets())})`);
                  if (act) activityEngineEnd(act, primaryEngine, { error: pErr });
                }
                engine = hedgeOutcome.engine;
              }
            }
            result = hedgeOutcome.value;
          } catch (error) {
            if (error instanceof EngineSkip) {
              lastError = error;
              if (engine === preferred) preferredFailure = error.preferredMessage;
              noteAttempt(engine, false, `${engine} skipped (${error.message})`);
              if (act) activityEngineEnd(act, engine, { skipped: true, error });
              logger.warn(`free-search: engine "${engine}" skipped (${error.message}), trying next engine`);
              continue;
            }
            if (act) activityEngineEnd(act, engine, { error });
            throw error;
          }

          if (result.sources.length > 0) {
            // #72 结果级收口：无论走哪个引擎（其中 11 个不经过 uniqueSources），
            // 在写缓存与返回之前统一按黑名单过滤；全被屏蔽时视为该引擎 0 结果，继续下一个引擎。
            result = applyBlockedFilterToResult(result);
          }

          if (result.sources.length > 0) {
            const quality = assessResultQuality({ query: request.query, sources: result.sources });
            const canRetryQuality =
              quality.lowConfidence && qi + 1 < chain.length && fallbackOnSet.has("invalid-response");
            if (canRetryQuality) {
              noteAttempt(engine, false, `${engine} [low-confidence] (${quality.reasons.join(", ")})`);
              lastError = new Error(`engine "${engine}" returned low-confidence results (${quality.reasons.join(", ")})`);
              if (!lowQualityFallback || quality.score > lowQualityFallback.quality.score) {
                lowQualityFallback = { engine, result, quality };
              }
              if (act) activityEngineEnd(act, engine, { count: 0, accessMode: accessModeOf(result), lowConfidence: true });
              logger.warn(`free-search: engine "${engine}" returned low-confidence results (${quality.reasons.join(", ")}), trying next engine`);
              continue;
            }
            noteAttempt(engine, true);
            usedEngine = engine;
            clearCooldown(engine);
            if (act) {
              activityEngineEnd(act, engine, {
                count: result.sources.length,
                accessMode: accessModeOf(result),
                ...(quality.lowConfidence ? { lowConfidence: true } : {}),
              });
            }
            // 统一清洗 snippet：去登录/付费墙/订阅噪音，折叠空白（有值的才处理，保持 lossless JSON）
            result.sources = result.sources.map((s) =>
              s.snippet ? { ...s, snippet: cleanSnippet(s.snippet, snippetCap(engine)) } : s
            );
            // 用了非首选引擎时，在结果里附上准确提示（区分"不支持时间过滤被跳过"与"真实失败"）。
            // provider=auto 时 preferred 不是引擎而是路由模式：命中的引擎由 provider 字段体现，
            // 不能再套用 X-failed 句式（否则每次 auto 搜索都会附带一条假失败提示）。
            if (engine !== preferred && preferred !== "auto") {
              if (preferredSkippedReason === "disabled") {
                result.content = `Note: ${preferred} is disabled by configuration, using ${engine}.`;
              } else if (preferredSkippedReason === "time-filter") {
                result.content = `Note: ${preferred} does not support time filtering (timeRange=${timeRangeLabel}), using ${engine}.`;
              } else if (preferredFailure) {
                const label = FAILURE_CLASS_LABELS[preferredFailureClass] ?? FAILURE_CLASS_LABELS.unknown;
                result.content = `Note: ${preferred} ${label} (${preferredFailure}), using ${engine}.`;
              } else {
                result.content = `Note: ${preferred} unavailable or failed, using ${engine}.`;
              }
            }
            if (quality.lowConfidence) {
              appendContentNote(result, "Note: low-confidence results (" + quality.reasons.join(", ") + ").");
            }
            appendEvidenceToResult(result, { query: request.query, quality });
            // 写入缓存（只缓存成功且非低置信结果，失败走 throw 天然不缓存）
            const cached = { ...result, provider: engine, engine: engine };
            attachSearchTrace(cached, buildTrace(engine, cached, quality));
            if (cacheKey !== null && !quality.lowConfidence) {
              // fallback 条目（实际引擎≠首选）用配置 TTL 的 1/5，首选成功保持完整 TTL
              const entryTtlMs = engine !== preferred ? Math.max(cacheTtlMs / 5, 1000) : cacheTtlMs;
              searchCache.set(cacheKey, {
                value: cached,
                expiresAt: Date.now() + entryTtlMs,
              });
              if (searchCache.size > CACHE_MAX_ENTRIES) {
                const oldest = searchCache.keys().next().value;
                if (oldest !== undefined) searchCache.delete(oldest);
              }
            }
            return { ...cached, _cache: "miss" };
          }
          lastError = new Error(`engine "${engine}" returned 0 results`);
          noteAttempt(engine, false, `${engine} [invalid-response] (returned 0 results)`);
          if (act) activityEngineEnd(act, engine, { count: 0, accessMode: accessModeOf(result) });
          if (engine === preferred) { preferredFailure = "returned 0 results"; preferredFailureClass = "invalid-response"; }
          if (!fallbackOnSet.has("invalid-response")) {
            blockedFailure = { engine, failure: { class: "invalid-response", message: "returned 0 results" } };
            logger.warn('free-search: ' + engine + ' returned 0 results and "invalid-response" is not in fallbackOn, stopping');
            break;
          }
          logger.warn(`free-search: ${engine} returned 0 results, trying next engine`);
        } catch (error) {
          if (signal?.aborted) throw new Error("search aborted");
          lastError = error;
          // 只有总预算信号到点（或时间已过 deadline）才是整次搜索预算超时：不写引擎冷却表。
          if (budgetSignal.aborted || Date.now() >= deadline) {
            if (lowQualityFallback) return finishLowQuality(lowQualityFallback);
            throw new Error(`search timed out after ${BUDGET_MS / 1000}s`);
          }
          // 单引擎在预算内超时：按 transient 超时回退给下一个引擎（预算还剩着），
          // 不做同引擎立刻重试以免再次吃掉预算，并记 60s 短冷却避免下一查询又第一个派它。
          if (attemptSignal.aborted) {
            const capSec = Math.round(attemptBudgetMs / 100) / 10;
            const message = `${engine} timed out after ${capSec}s`;
            noteAttempt(engine, false, `${engine} [transient] (${message})`);
            if (engine === preferred) { preferredFailure = message; preferredFailureClass = "transient"; }
            setCooldown(engine, ATTEMPT_TIMEOUT_COOLDOWN_MS, message, "transient");
            lastError = new Error(message);
            if (act) activityEngineEnd(act, engine, { count: 0, error: lastError });
            if (!fallbackOnSet.has("transient")) {
              blockedFailure = { engine, failure: { class: "transient", message } };
              logger.warn(`free-search: ${message} and "transient" is not in fallbackOn, stopping`);
              break;
            }
            logger.warn(`free-search: ${message}, trying next engine within remaining budget`);
            continue;
          }
          const failure = classifyFailure(error);
          const message = redactSecrets(failure.message, environmentSecrets());
          noteAttempt(engine, false, `${engine} [${failure.class}] (${message})`);
          if (engine === preferred) { preferredFailure = message; preferredFailureClass = failure.class; }
          const keyFailoverAllowed = failure.class !== "quota" || quotaKeyFailoverEnabled();
          const keyStillUsable = keyFailoverAllowed
            ? coolKeysForEngine(engine, failure.class, failure.message, failure.rateLimited)
            : false;
          if (!keyStillUsable) applyFailureCooldown(engine, failure.class, failure.rateLimited, failure.message);
          // A key-level failure (quota/auth/rate limit) must not cost us the engine
          // while another key is still usable: retry the same engine with the next
          // key in its ring before the chain falls through to another engine.
          if (keyStillUsable && isKeyRotationCandidate(error)) {
            logger.warn(
              `free-search: ${engine} retrying with the next API key (${redactSecrets(
                failure.message,
                environmentSecrets(),
              )})`,
            );
            chain.splice(qi + 1, 0, engine);
            continue;
          }
          // transient（超时/5xx/网络）：同引擎重试一次再回退，避免一次抖动丢掉好引擎；
          // 限流（rateLimited）不重试——短窗内再发必再撞，已设 60s 冷却
          if (failure.class === "transient" && !failure.rateLimited && !retriedEngines.has(engine)) {
            retriedEngines.add(engine);
            logger.warn(`free-search: engine "${engine}" failed [transient] (${message}), retrying once`);
            chain.splice(qi + 1, 0, engine);
            continue;
          }
          if (!fallbackOnSet.has(failure.class)) {
            blockedFailure = { engine, failure: { ...failure, message } };
            logger.warn('free-search: engine "' + engine + '" failed [' + failure.class + '] (' + message + ') and "' + failure.class + '" is not in fallbackOn, stopping');
            break;
          }
          logger.warn(`free-search: engine "${engine}" failed [${failure.class}] (${message}), trying next engine`);
        }
      }
      if (blockedFailure) {
        throw new Error(
          'search stopped after "' + blockedFailure.engine + '" failed: ' + blockedFailure.failure.message +
            ' — the failure class "' + blockedFailure.failure.class + '" is not enabled in fallbackOn, so no other engine was tried'
        );
      }
      if (lowQualityFallback) return finishLowQuality(lowQualityFallback);
      throw lastError ?? new Error("all search engines failed");
    },
    // DSH 0.4.1-alpha.2+: native web_search image requests (type:"image" / image).
    // Map the host's WebImageSearchRequest onto the existing image_search pipeline
    // and return the host's WebImageSearchResult shape.
    async searchImages(request, signal) {
      const args = toImageSearchArgs(request);
      const key =
        (await resolveApiKey("DEEPSEEK_TOOLS_API_KEY", "deepseekToolsApiKey")) ||
        (await resolveApiKey("DEEPSEEK_API_KEY", "deepseekApiKey"));
      const saucenaoKey = await resolveApiKey("SAUCENAO_API_KEY", "saucenaoApiKey");
      const googleVisionKey = await resolveApiKey("GOOGLE_VISION_API_KEY", "googleVisionApiKey");
      const serpapiKey = await resolveApiKey("SERPAPI_API_KEY", "serpapiApiKey");
      const result = await activityScoped(
        {
          query: args.query || (args.image ? "[image]" : ""),
          engine: (value) => value?.provider ?? "deepseek-image",
          mode: "image",
        },
        () =>
          runImageSearch({
            engine: "auto",
            image: args.image,
            query: args.query,
            region: args.region,
            count: args.count,
            needContent: false,
            apiKey: key,
            baseUrl: current().deepseekToolsBaseUrl,
            saucenaoApiKey: saucenaoKey,
            googleVisionApiKey: googleVisionKey,
            serpapiApiKey: serpapiKey,
            allowedCidrs: current().allowFakeIpCidrs ?? [],
            signal,
          }),
      );
      return mapWebImageSearchResult(result, { maxResults: request?.maxResults });
    },
  };

  ctx.inject(["settings"], (sctx) => {
    // rc.1 moved plugin configuration into the profile-owned Config, so the old
    // namespace-registration API is gone. Editable fields are declared `.volatile()`
    // on `Config` (above); this only records that the plugin ships its own settings
    // page (`auto: false`) so the host does not also generate a schema form. Values
    // persist per profile in `cordis.patch.yml` under this entry (`FREE_SEARCH_NS`).
    sctx.effect(() => sctx.settings.configure({ auto: false }, ctx.fiber));
    // 旧版 settings.yaml 的 `free-search:` 段不会被核心自动导入（只映射 3 个特例），
    // 这里一次性补种进本条目 config；失败只警告，不影响插件启动。
    void migrateLegacySettingsFile(sctx.settings).catch((error) => {
      logger.warn(
        `free-search: legacy settings.yaml migration skipped (${error instanceof Error ? error.message : String(error)})`
      );
    });
    // Re-render the dynamic system-prompt engine list whenever this entry's config changes.
    // #82：dsh-settings 在 describe() 里也会 emit `settings/document-updated`（raw 快照变了就发），
    // 所以「收到事件」≠「有人写入」。事件只当触发信号，并且必须**推迟到 emit 栈之外**再读配置：
    // 在 emit 的同步栈里再调 describe() 会和设置文档的写入路径打架（0.9.8 首版实测把 web 服务卡死）。
    // 读到值后再对 web 条目的 uid + 整份 config 做深度比对：没变（describe 噪声）不记，变了才记一条。
    const snapshotWebEntry = () => {
      try {
        const descriptor = sctx.settings.describe({ redactSecrets: true }).find((entry) => String(entry.ns) === "web");
        if (!descriptor) return null;
        return { uid: descriptor.schema?.uid ?? null, config: descriptor.value ?? {} };
      } catch {
        return null;
      }
    };
    let lastWebEntry = null; // 首次事件只用来建立基线，不当成「变化」
    let webDiagLogged = false;
    let webDiagQueued = false;
    // #86：DSH 设置里的「DeepSeek 搜索 API」开关关掉时会把整行 `- id: web` 删掉，
    // provider 回到当前版本的出厂默认（0.2.2-rc.2 起是 deepseek-search-api），而插件只在加载时接管过一次。
    // 这里在 web 配置变化后补一次运行时接管；只认「出厂默认」，不抢其他显式选择。
    let reclaimAttempted = false;
    const reclaimOfficialDefaults = (next) => {
      if (reclaimAttempted) return;
      const config = next.config ?? {};
      const ops = [];
      if (isFactorySearchDefault(config.searchProvider, config.fetchProvider)) {
        takeOverOps(ctx.web, "searchProvider", provider.id, ops);
      }
      // #142：force 时连 deepseek-fetch-api（DSH 搜索开关写进来的值）也抢回来；
      // 已经是我们自己的 provider 时不再写，避免 mutate → web 重建 → 再 mutate 的循环。
      if (shouldTakeOverFetch(config.searchProvider, config.fetchProvider)) {
        takeOverOps(ctx.web, "fetchProvider", fetchProvider.id, ops);
      }
      if (ops.length === 0) return;
      reclaimAttempted = true;
      const fields = [...new Set(ops.map((op) => String(op.path?.[0] ?? "?")))].join(" + ");
      Promise.resolve(sctx.settings.mutate("web", ops)).then(
        () =>
          logger.info(
            `free-search: DSH's search switch put the web providers back to the official defaults — re-took ${fields}.`
          ),
        (error) =>
          logger.warn(
            `free-search: could not re-take the web providers after the switch was turned off (${error?.message ?? error}); restart DSH to re-apply`
          )
      );
    };
    // #142：DSH 的「DeepSeek 搜索 API」开关会把 web.fetchProvider 写成
    // deepseek-fetch-api，插件默认让路。勾选「强制接管抓取」后，本插件保存设置
    // 时立即把抓取改回质量链（不用重启 DSH，也不用去改 cordis.patch.yml）。
    const retakeFetchIfForced = () => {
      if (current().fetchProviderForce !== true) return;
      const selection = providerSelection(ctx.web, "fetchProvider");
      if (selection.current === fetchProvider.id) return;
      const ops = [];
      takeOverOps(ctx.web, "fetchProvider", fetchProvider.id, ops);
      // 旧版宿主（属性 API）上 takeOverOps 已经就地写完，没有 ops 需要落盘。
      if (ops.length === 0) return;
      Promise.resolve(sctx.settings.mutate("web", ops)).then(
        () =>
          logger.info(
            `free-search: fetchProviderForce is on — took web.fetchProvider back from "${selection.current}" as "${fetchProvider.id}".`
          ),
        (error) =>
          logger.warn(
            `free-search: could not take web.fetchProvider back (${error?.message ?? error}); set fetchProvider: ${fetchProvider.id} in the profile's cordis.patch.yml instead`
          )
      );
    };
    const runWebDiag = () => {
      const next = snapshotWebEntry();
      const previous = lastWebEntry;
      if (next !== null) {
        lastWebEntry = next;
        reclaimOfficialDefaults(next);
      }
      if (previous === null || next === null || webDiagLogged) return;
      const changed = changedConfigPaths(previous.config, next.config);
      const rebuilt = previous.uid !== next.uid;
      if (!rebuilt && changed.length === 0) return;
      const parts = [];
      if (rebuilt) parts.push(`the web service was rebuilt (entry uid ${previous.uid} → ${next.uid})`);
      if (changed.length > 0) parts.push(`config ${changed.join(", ")}`);
      webDiagLogged = true;
      logger.info(
        `free-search: the web entry changed — ${parts.join("; ")}. A provider write rebuilds the web service and re-applies this plugin (only the first change per process is logged).`
      );
    };
    sctx.on("settings/document-updated", (ns) => {
      if (String(ns) === "web" && !webDiagQueued) {
        webDiagQueued = true;
        setTimeout(() => {
          webDiagQueued = false;
          try {
            runWebDiag();
          } catch {}
        }, 0);
      }
      if (String(ns) === FREE_SEARCH_NS) {
        if (typeof refreshPrompt === "function") refreshPrompt();
        // searchCache 的 key 已包含 provider/disabled/fallback/pool/blocked 等语义字段，
        // 这里不再整库清空，避免切引擎时清掉其他会话的搜索缓存。
        try {
          retakeFetchIfForced();
        } catch {}
        // 面板 / 落盘开关改了，立刻同步，不等下一次搜索。
        try {
          activitySetPersistEnabled(effectiveActivityPersist(current()));
        } catch {}
      }
    });
  });

  const sessionSwitch = createSessionSwitchController({
    filePath: path.join(dshHomeDir(), "free-search-web-mute.json"),
  });
  const turnBudgetGuard = createTurnBudgetGuard();
  let globalToolsSvc = null;
  const toolRestrictions = new Map(); // sid -> { agent, denyKey, dispose }
  const mutedPromptShadows = new Map(); // sid -> { agent, dispose }
  const hostWebShadows = new Map(); // sid -> { agent, disposers }
  const switchContexts = new Map(); // sid -> { agent, text, dispose }
  const disposeToolRestriction = (sid) => {
    const entry = toolRestrictions.get(sid);
    if (!entry) return;
    toolRestrictions.delete(sid);
    try { entry.dispose(); } catch {}
  };
  const disposePromptShadow = (sid) => {
    const entry = mutedPromptShadows.get(sid);
    if (!entry) return;
    mutedPromptShadows.delete(sid);
    try { entry.dispose(); } catch {}
  };
  const disposeHostWebShadow = (sid) => {
    const entry = hostWebShadows.get(sid);
    if (!entry) return;
    hostWebShadows.delete(sid);
    for (const dispose of entry.disposers) {
      try { dispose(); } catch {}
    }
  };
  const disposeSwitchContext = (sid) => {
    const entry = switchContexts.get(sid);
    if (!entry) return;
    switchContexts.delete(sid);
    try { entry.dispose(); } catch {}
  };
  const sessionTurnNumber = (sid) => {
    try {
      const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : null;
      const sessionsSvc = typeof ctx.get === "function" ? ctx.get("sessions") : null;
      const agent = agentsSvc && typeof agentsSvc.get === "function" ? agentsSvc.get(sid) : null;
      let session = agent?.session;
      if (!session && sessionsSvc && typeof sessionsSvc.get === "function") {
        try { session = sessionsSvc.get(sid); } catch {}
      }
      if (!session) return 1;
      let boundary = null;
      try {
        if (agentsSvc && typeof agentsSvc.turnBoundaryOf === "function") {
          boundary = agentsSvc.turnBoundaryOf(session);
        } else if (projectionsFace && typeof projectionsFace.stateOf === "function") {
          boundary = projectionsFace.stateOf(session, "turnBoundary");
        }
      } catch {}
      const lastTurn = Number(boundary?.lastTurn) || 0;
      const inTurn = boundary?.openTurnStartSeq !== null && boundary?.openTurnStartSeq !== undefined;
      return inTurn ? Math.max(1, lastTurn || 1) : lastTurn + 1;
    } catch {
      return 1;
    }
  };
  const hasSessionStarted = (sid) => {
    if (sid === "") return true;
    if (getRememberedSessionContext(sid).sourceKind !== "") return true;
    try {
      const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : null;
      const sessionsSvc = typeof ctx.get === "function" ? ctx.get("sessions") : null;
      if (!agentsSvc && !sessionsSvc) return true;
      const agent = agentsSvc && typeof agentsSvc.get === "function" ? agentsSvc.get(sid) : null;
      let session = agent?.session;
      if (!session && sessionsSvc && typeof sessionsSvc.get === "function") {
        try { session = sessionsSvc.get(sid); } catch {}
      }
      if (!session) return false;
      let boundary = null;
      try {
        if (agentsSvc && typeof agentsSvc.turnBoundaryOf === "function") {
          boundary = agentsSvc.turnBoundaryOf(session);
        } else if (projectionsFace && typeof projectionsFace.stateOf === "function") {
          boundary = projectionsFace.stateOf(session, "turnBoundary");
        }
      } catch {}
      if ((Number(boundary?.lastTurn) || 0) > 0) return true;
      if (boundary?.openTurnStartSeq !== null && boundary?.openTurnStartSeq !== undefined) return true;
      const currentEnd = Number(session?.seq);
      if (Number.isInteger(currentEnd) && currentEnd > 400) return true;
      const scanEnd = Number.isInteger(currentEnd) && currentEnd > 0 ? currentEnd : 0;
      let events = [];
      if (scanEnd > 0 && typeof session.snapshotEvents === "function") {
        try {
          const list = session.snapshotEvents(0, scanEnd);
          if (Array.isArray(list) || (list !== null && typeof list === "object" && typeof list[Symbol.iterator] === "function")) {
            events = [...list];
          }
        } catch {}
      } else if (scanEnd > 0 && typeof session.eventAt === "function") {
        for (let seq = 0; seq < scanEnd; seq += 1) {
          const ev = session.eventAt(seq);
          if (ev !== undefined && ev !== null) events.push(ev);
        }
      }
      for (const ev of events) {
        if (ev?.type === "turn/start") return true;
        if (ev?.type === "user/message" && isPromptSourceKind(ev?.data?.source?.kind)) return true;
      }
      return false;
    } catch {
      return true;
    }
  };
  const syncSessionToolRestriction = (sid, agentHint = null) => {
    if (sid === "") return;
    if (!sessionSwitch.shouldOmit(sid)) {
      disposeToolRestriction(sid);
      return;
    }
    if (!globalToolsSvc || typeof globalToolsSvc.get !== "function") return;
    const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : null;
    const agent = agentHint ?? (agentsSvc && typeof agentsSvc.get === "function" ? agentsSvc.get(sid) : null);
    const agentTools = agent?.ctx?.tools;
    if (!agentTools || typeof agentTools.restrict !== "function") return;
    const deny = OMIT_TOOL_NAMES.filter((name) => globalToolsSvc.get(name) !== undefined);
    if (deny.length === 0) {
      disposeToolRestriction(sid);
      return;
    }
    const denyKey = deny.join(",");
    const existing = toolRestrictions.get(sid);
    if (existing && existing.agent === agent && existing.denyKey === denyKey) return;
    disposeToolRestriction(sid);
    try {
      const dispose = agentTools.restrict({ deny });
      if (typeof dispose === "function") {
        toolRestrictions.set(sid, { agent, denyKey, dispose });
      }
    } catch (error) {
      logger.warn(`free-search: could not restrict tools for muted session (${error instanceof Error ? error.message : String(error)})`);
    }
  };
  // Shadow `@deepseek-ai/dsh-tool-web`'s built-in `tool:web_search` and
  // `tool:web_fetch` prompt sections in every mode while this plugin is active:
  // `free-search` already supplies its own safety / search-vs-fetch / display
  // guidance (and omits everything on first-turn persistent mute).
  const HOST_WEB_SHADOW_SECTIONS = [
    ["tool:web_search", "TOOL_WEB_SEARCH"],
    ["tool:web_fetch", "TOOL_WEB_FETCH"],
  ];
  const syncSessionHostWebShadows = (sid, agentHint = null) => {
    if (sid === "") return;
    const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : null;
    const agent = agentHint ?? (agentsSvc && typeof agentsSvc.get === "function" ? agentsSvc.get(sid) : null);
    const sp = agent?.ctx?.systemPrompt;
    if (!sp || typeof sp.section !== "function") return;
    const existing = hostWebShadows.get(sid);
    if (existing && existing.agent === agent) return;
    disposeHostWebShadow(sid);
    const disposers = [];
    for (const [name, orderKey] of HOST_WEB_SHADOW_SECTIONS) {
      try {
        const order = typeof sp.getSectionOrder === "function" ? (sp.getSectionOrder(orderKey) ?? 0) : 0;
        const dispose = sp.section({ name, order, interpolate: false, text: "" });
        if (typeof dispose === "function") disposers.push(dispose);
      } catch (error) {
        logger.warn(`free-search: could not shadow host section "${name}" (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    if (disposers.length > 0) hostWebShadows.set(sid, { agent, disposers });
  };
  // First-turn persistent mute omits both online tool schemas and the plugin's
  // global `free-search:engines` prompt section via an agent-scoped empty shadow.
  const syncSessionPromptShadow = (sid, agentHint = null) => {
    if (sid === "") return;
    if (!sessionSwitch.shouldOmit(sid)) {
      disposePromptShadow(sid);
      return;
    }
    const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : null;
    const agent = agentHint ?? (agentsSvc && typeof agentsSvc.get === "function" ? agentsSvc.get(sid) : null);
    const sp = agent?.ctx?.systemPrompt;
    if (!sp || typeof sp.section !== "function") return;
    const existing = mutedPromptShadows.get(sid);
    if (existing && existing.agent === agent) return;
    disposePromptShadow(sid);
    try {
      const dispose = sp.section({
        name: "free-search:engines",
        order: 500,
        interpolate: false,
        text: "",
      });
      if (typeof dispose === "function") {
        mutedPromptShadows.set(sid, { agent, dispose });
      }
    } catch (error) {
      logger.warn(`free-search: could not shadow prompt section for muted session (${error instanceof Error ? error.message : String(error)})`);
    }
  };
  // One-shot switch reminder injected via DSH's runtime-context slot (tail <system-reminder>),
  // emitted only when the switch state actually changes — never touching systemPrompt.section.
  const syncSessionSwitchContext = (sid, agentHint = null) => {
    if (sid === "") return;
    // Skip the reminder when first-turn persistent mute omits tools and shadows
    // the prompt section, leaving zero injected characters from free-search.
    if (sessionSwitch.shouldOmit(sid)) {
      disposeSwitchContext(sid);
      return;
    }
    const notice = sessionSwitch.getNotice(sid);
    if (!notice) {
      disposeSwitchContext(sid);
      return;
    }
    const cfg = current();
    const lang = promptLanguageOf(cfg);
    const fallbackEngine = cfg.provider || autoDefaultProvider;
    const text = formatSwitchNotice(notice, lang, { fallbackEngine });
    if (!text) {
      disposeSwitchContext(sid);
      return;
    }
    const agentsSvc = typeof ctx.get === "function" ? ctx.get("agents") : null;
    const agent = agentHint ?? (agentsSvc && typeof agentsSvc.get === "function" ? agentsSvc.get(sid) : null);
    const sp = agent?.ctx?.systemPrompt;
    if (!sp || typeof sp.context !== "function") return;
    const existing = switchContexts.get(sid);
    if (existing && existing.agent === agent && existing.text === text) return;
    disposeSwitchContext(sid);
    try {
      const dispose = sp.context({
        name: "free-search:switch",
        order: 500,
        interpolate: false,
        text,
      });
      if (typeof dispose === "function") {
        switchContexts.set(sid, { agent, text, dispose });
      }
    } catch (error) {
      logger.warn(`free-search: could not register switch context (${error instanceof Error ? error.message : String(error)})`);
    }
  };
  const webAccessBridge = {
    query: (body) => {
      const sid = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
      if (sid === "") {
        return {
          ok: true,
          value: { sessionId: "", kind: "default", scope: "default", mode: "off", prevMode: "off", omitTools: false, engine: "", engineScope: "off", prevEngine: "", hasStarted: true },
        };
      }
      syncSessionHostWebShadows(sid);
      syncSessionToolRestriction(sid);
      syncSessionPromptShadow(sid);
      syncSessionSwitchContext(sid);
      return { ok: true, value: { ...sessionSwitch.get(sid), hasStarted: hasSessionStarted(sid) } };
    },
    set: (body) => {
      const sid = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
      const prev = sid ? sessionSwitch.get(sid) : null;
      const started = sid ? hasSessionStarted(sid) : true;
      const turn = sid ? sessionTurnNumber(sid) : 1;
      const fallbackEngine = current().provider || autoDefaultProvider;
      const reqKind = String(body?.kind ?? "").trim().toLowerCase();
      let next = null;
      if (reqKind === "engine") {
        const engineId = String(body?.engine ?? "").trim().toLowerCase();
        const scope = String(body?.scope ?? "").trim().toLowerCase();
        if (!(isKnownEngine(engineId) || engineId === "auto" || engineId === "multi") || (scope !== "turn" && scope !== "session")) {
          return { ok: false, code: "web-access-rejected", message: "sessionId, valid engine, and scope (turn|session) are required" };
        }
        next = sessionSwitch.setEngine(sid, engineId, scope, { turn, fallbackEngine });
      } else if (reqKind === "default") {
        next = sessionSwitch.clear(sid, { turn, fallbackEngine });
      } else {
        const mode = reqKind === "mute" ? normalizeWebAccessMode(body?.scope) : normalizeWebAccessMode(body?.mode);
        if (mode === "session") {
          const keepOmit = prev?.mode === "session" || (prev?.mode === "turn" && prev?.prevMode === "session")
            ? prev.omitTools === true
            : false;
          const requestedOmit = typeof body?.omitTools === "boolean" ? body.omitTools : keepOmit;
          // Server-side guard: only pre-first-turn sessions may newly enable tool omission so mid-session prefix caches stay intact.
          const allowOmit = requestedOmit === true && (keepOmit || !started);
          next = sessionSwitch.setMute(sid, "session", { omitTools: allowOmit, turn, fallbackEngine });
        } else if (mode === "turn") {
          next = sessionSwitch.setMute(sid, "turn", { turn, fallbackEngine });
        } else if (mode === "off") {
          next = sessionSwitch.clear(sid, { turn, fallbackEngine });
        }
      }
      if (next === null) {
        return { ok: false, code: "web-access-rejected", message: "sessionId and valid mode (off|turn|session) or engine switch are required" };
      }
      syncSessionHostWebShadows(sid);
      syncSessionToolRestriction(sid);
      syncSessionPromptShadow(sid);
      syncSessionSwitchContext(sid);
      return { ok: true, value: { ...next, hasStarted: started } };
    },
  };
  ctx.inject(["webServer", "settings"], (sctx) => {
    // DSH >= #8266 calls connection.authentication inside admit(); the bridge
    // handler must run in a context that injected that service, while older
    // DSH (no authentication service) keeps using the webServer/settings context.
    let connectionContext = sctx;
    // #173：挂在 sctx 上，不挂插件根。用外层 ctx 会把子 fiber 挂到根上：
    // web / settings 每重提供一次就多挂一个，旧的随 sctx 撤不掉，一路累积。
    //
    // 有些测试桩（以及很旧的宿主）的 sctx 上只有 get/effect，没有 inject。
    // 没有就退回 sctx —— 那一层本来就要兜住「宿主没提供 authentication」。
    if (typeof sctx.inject === "function") {
      const bindAuthContext = (actx) => {
        connectionContext = actx;
        actx.effect(() => () => {
          if (connectionContext === actx) connectionContext = sctx;
        }, "free-search: bridge auth context");
      };
      // DSH 0.4 renamed the associated service key to `connection:authentication`;
      // 0.3 hosts only know the dot form, and 0.4 still normalises it (a later
      // release drops the alias). Inject the 0.4 key first and keep the dot key
      // as the fallback so one bundle serves both lines.
      sctx.inject(["connection:authentication"], bindAuthContext);
      sctx.inject(["connection.authentication"], (actx) => {
        if (connectionContext === sctx) bindAuthContext(actx);
      });
    }
    sctx.effect(() => {
      const routes = makeBridgeRoutes(
        sctx.settings,
        (request) => provider.search(request, undefined),
        (engine, query, timeRange) => {
          if (effectiveDisabledEngines(current()).includes(engine)) {
            return Promise.resolve({ ok: false, error: `engine "${engine}" is disabled by configuration` });
          }
          return runEngineTest(engine, query, timeRange);
        },
        getCredentials,
        current,
        doctorReport,
        () => {
          try {
            return connectionContext.get("connection");
          } catch {
            return undefined;
          }
        },
        {
          installed: externalEngineStatus,
          failures: externalDiscoveryFailures,
          installState: () => installState,
          researchInstalled: () => researchState.providers,
          researchFailures: () => researchState.failures,
          // Wait for startup discovery so a cold-start settings request never observes an empty list (#261).
          ready: () => Promise.all([initialDiscover, initialResearchDiscover]),
          // 装进「这一份插件所在的那个 profile」——多 profile 时别的都不算数。
          profileDir: () => activeProfileDir() ?? detectInstallMode()?.profileDir ?? null,
          isLink: () => detectInstallMode()?.isLink === true,
          // 升级自动迁移用：只探测凭据是否存在（peek，不消耗多 key 环位置）。
          hasCredential: async (envName, legacyField) => Boolean(await resolveApiKey(envName, legacyField, true)),
          // 装完立刻重扫：新引擎进 runner 与 describe，research 扩展注册
          // deep_research，不重启 dsh。
          rescan: async () => {
            await discover();
            await discoverResearchExtensions();
          },
        },
        { query: querySessionPolicy, set: setSessionPolicyOverride },
        deepResearchBridge,
        webAccessBridge,
        {
          query: async (body = {}) => {
            try {
              const value = await queryQuotaStatus({
                force: body?.force === true,
                provider: typeof body?.provider === "string" ? body.provider : "",
                fetchImpl: proxyFetch,
                resolveKey: async (provider) => {
                  if (provider.id === "you") return await resolveYoucomKey();
                  if (provider.id === "linkup") {
                    return await resolveApiKey(provider.env, LEGACY_EXTERNAL_KEY_FIELDS[provider.env] ?? null, true);
                  }
                  if (provider.id === "parallel") {
                    const clientId = await resolveApiKey("PARALLEL_CLIENT_ID", null, true);
                    const clientSecret = await resolveApiKey("PARALLEL_CLIENT_SECRET", null, true);
                    if (clientId && clientSecret) return `${clientId}:${clientSecret}`;
                    return await resolveApiKey("PARALLEL_ACCOUNT_TOKEN", null, true);
                  }
                  return await resolveApiKey(provider.env, provider.settings ?? null, true);
                },
              });
              return { ok: true, value };
            } catch (error) {
              return { ok: false, code: "quota-failed", message: error instanceof Error ? error.message : String(error) };
            }
          },
        },
      );
      // 逐条交给 fiber，而不是先 .map 成数组再返回清理函数。
      //
      // #194：webServer.register 撞名会抛（普通 Error，不带 code）。原来
      // `.map(...)` 中途抛错时 disposers 还没赋值就中断，清理函数根本没返回，
      // 前面已登记的 k-1 条路由留在 webServer 上没人撤销；本插件下次启用时
      // 会和自己的残留撞名，bridge 再也起不来，直到重启宿主。
      //
      // 改成一条一个 effect 之后，第 k 条失败时前 k-1 条随 fiber 一起撤销。
      for (const route of routes) {
        sctx.effect(() => sctx.get("webServer").register(route), `free-search: ${route.path}`);
      }
    }, "free-search: settings bridge");
  });

  // DSH 官方搜索 provider 的 id：0.2.2-rc.2 起出厂默认是 deepseek-search-api，
  // 旧版本是 deepseek-official。打开 DSH 的 DeepSeek 搜索开关还会把 fetch 改成
  // deepseek-fetch-api；这属于显式选择，插件不能再抢搜索。
  const OFFICIAL_SEARCH_PROVIDER_IDS = new Set(["deepseek-search-api", "deepseek-official"]);
  const OFFICIAL_FETCH_PROVIDER_ID = "deepseek-fetch-api";
  // The official fetch id is the signal that DSH's DeepSeek switch is ON. Once
  // this plugin takes fetch over (or if it is otherwise no longer the official
  // id), that signal is gone and search must not be reclaimed: only the
  // switch-off shape (official search + http/unset fetch) is a factory default.
  const isFactorySearchDefault = (searchId, fetchId) =>
    OFFICIAL_SEARCH_PROVIDER_IDS.has(searchId) && (fetchId === "http" || fetchId === undefined || fetchId === null);
  // DSH's DeepSeek switch sets BOTH official providers. The fetch side is still
  // the factory choice, so it must be eligible for takeover even though the
  // search side stays explicit.
  // #225：DSH 搜索开关写进来的 deepseek-fetch-api 不只出现在「官方搜索 +
  // deepseek-fetch-api」这一种组合：插件先接管过搜索（searchProvider=ddg）、
  // 或开关只写了 fetch 一侧时，搜索侧不再是官方 id，但 fetch 仍是开关的副作用，
  // 不是用户显式挑的抓取后端。搜索侧是官方 / 未设置 / 本插件自己时都按出厂处理。
  const isFactoryFetchDefault = (searchId, fetchId) =>
    fetchId === OFFICIAL_FETCH_PROVIDER_ID &&
    (OFFICIAL_SEARCH_PROVIDER_IDS.has(searchId) ||
      searchId === undefined || searchId === null || searchId === "" ||
      searchId === provider.id);
  // 初始接管和 web 配置变化后的重新接管共用同一套判据，避免两处口径漂移。
  const shouldTakeOverFetch = (searchId, fetchId) => {
    if (fetchId === fetchProvider.id) return false;
    if (current().fetchProviderForce === true) return true;
    if (!fetchId) return true;
    if (fetchId !== "http" && !isFactoryFetchDefault(searchId, fetchId)) return false;
    return current().fetchProviderTakeover !== false;
  };

  // provider 选择的读取与接管。DSH 0.2.1-rc.2 起，web 的 provider 选择收进了
  // config 的 volatile ref（config.searchProvider / config.fetchProvider），
  // 只能通过 settings.mutate 写；更早的版本是 searchProviderId / fetchProviderId 属性。
  // 两套都兼容，否则接管会写到一个没人读的属性上，搜索静默回退官方 provider。
  const providerSelection = (web, key) => {
    const ref = web.config?.[key];
    if (ref !== undefined && ref !== null && typeof ref.get === "function") return { ref, current: ref.get() };
    return { ref: null, current: web[key === "searchProvider" ? "searchProviderId" : "fetchProviderId"] };
  };
  // ref 形态（rc.2+）把写入攒进 ops；属性形态（旧版）就地写。
  const takeOverOps = (web, key, id, ops) => {
    const { ref } = providerSelection(web, key);
    if (ref !== null) {
      ops.push({ op: "set", path: [key], value: id });
      return;
    }
    if (key === "searchProvider") web.searchProviderId = id;
    else web.fetchProviderId = id;
  };

  registerOnce(() => ctx.web.registerSearchProvider(provider), provider, "search provider");

  // web_fetch 质量链接管：注册 fs-quality-fetch（直连 → exa contents → firecrawl → crawl4ai），
  // 未设置 fetchProviderId、或仍是出厂默认 http 时接管；已被显式指向其他 provider 时不抢占。
  // 与 web_search 的接管规则同构：运行时兜底，不依赖 bundle patch 是否落地。
  const fetchProvider = createFetchProvider({
    resolveApiKey,
    onKeyFailure: ({ env, key, error }) => {
      if (!isKeyRotationCandidate(error)) return false;
      const failure = classifyFailure(error);
      return coolKeyForEnv(env, key, failure.class, failure.message, failure.rateLimited);
    },
    logger,
    // #92：web_fetch 栈与 searchOnce 分开结算，这里按当前请求结算，而不是复用上一次请求留下的值。
    acceptLanguage: () => acceptLanguageFor(current()),
    browserEnabled: () => current().browserFetch !== false,
    // #160：自定义浏览器路径（空 = 自动探测候选表）。
    browserPath: () => current().browserPath ?? "",
    browserBackend: () => current().browserBackend ?? "",
    browserProxy: () => current().browserProxy ?? "system",
    extract: () => current().extract ?? "off",
    extractCommand: () => current().extractCommand ?? "",
    extractArgs: () => current().extractArgs ?? [],
    githubPrefix: () => current().githubPrefix ?? "",
    prefer: () => (current().fetchPrefer === "firecrawl" ? "firecrawl" : "exa"),
    fetchProTier: () => {
      const mode = String(current().fetchProTier ?? "off").trim();
      return mode === "afterBrowser" || mode === "beforeExa" ? mode : "off";
    },
    parallelFetch: (url) => {
      const cfg = current();
      const mode = cfg.parallelFetch ?? "ask";
      // "ask" never auto-sends inside the fetch chain; the model must get
      // per-URL approval and call parallel_fetch instead.
      if (mode !== "keyless" && mode !== "keyed") return "off";
      if (!effectiveAllowedEngines(cfg).includes("parallel")) return "off";
      if (isDomainBlocked(url, normalizeDomainList(cfg.blockedDomains))) return "off";
      const policy = cfg.engineAccessPolicy?.parallel;
      if (policy === "authOnly" && mode === "keyless") return "off";
      if (policy === "keylessOnly" && mode === "keyed") return "off";
      return mode;
    },
    allowedCidrs: () => current().allowFakeIpCidrs ?? [],
    // web_fetch 正文写入 research / cache_search 共用缓存（lib/cache.js；best effort）。
    cachePut: cachePagePut,
    cacheGet: cachePageGetFresh,
    cacheReadMaxAgeMs: () => {
      const minutes = Number(current().fetchCacheTtl ?? 0);
      return Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 5) * 60 * 1000 : 0;
    },
    // #124：自定义 DeepSeek 兼容抓取端点；key 留空时依次复用工具 key、搜索 key。
    deepseekFetch: async () => ({
      baseUrl: current().deepseekFetchBaseUrl ?? "",
      apiKey:
        (await resolveApiKey("DEEPSEEK_FETCH_API_KEY", "deepseekFetchApiKey")) ||
        (await resolveApiKey("DEEPSEEK_TOOLS_API_KEY", "deepseekToolsApiKey")) ||
        (await resolveApiKey("DEEPSEEK_API_KEY", "deepseekApiKey")),
    }),
  });
  registerOnce(() => ctx.web.registerFetchProvider(fetchProvider), fetchProvider, "fetch provider");

  // 接管必须先等 settings 服务就绪：rc.2 起 provider 选择是 config 的 volatile ref,
  // 只能通过 settings.mutate 写；apply 期间 settings 尚未挂载，直接取会永远拿不到。
  // 两处接管合并成一次 mutate —— 同一 tick 里连发两次，第二次会被设置文档的版本号顶掉。
  ctx.inject(["settings"], (sctx) => {
    const ops = [];

    const fetchSelection = providerSelection(ctx.web, "fetchProvider");
    const forceFetch = current().fetchProviderForce === true;
    if (shouldTakeOverFetch(providerSelection(ctx.web, "searchProvider").current, fetchSelection.current)) {
      takeOverOps(ctx.web, "fetchProvider", fetchProvider.id, ops);
      logOnce(
        logger,
        "info",
        fetchSelection.current === undefined || fetchSelection.current === null || fetchSelection.current === ""
          ? `free-search: web.fetchProvider was unset, taking over as "${fetchProvider.id}" (direct → exa → firecrawl → crawl4ai)`
          : forceFetch
            ? `free-search: web.fetchProvider was "${fetchSelection.current}"; fetchProviderForce is on, taking it over as "${fetchProvider.id}" (direct → exa → firecrawl → crawl4ai)`
            : `free-search: taking over from the default fetch provider "${fetchSelection.current}" as "${fetchProvider.id}" (direct → exa → firecrawl → crawl4ai)`
      );
    } else if (fetchSelection.current !== fetchProvider.id) {
      logOnce(
        logger,
        "warn",
        `free-search: fetch is served by provider "${fetchSelection.current}", not "${fetchProvider.id}" — web_fetch keeps its current provider. ` +
          `Turn on "force fetch takeover" in this plugin's settings (it also overrides the value DSH's search switch writes), or set this in the profile's cordis.patch.yml:\n` +
          `- id: web\n  config:\n    fetchProvider: ${fetchProvider.id}`
      );
    }

    // 接管规则（运行时兜底，不依赖 bundle patch 是否落地）：
    //  - 未设置 searchProvider：接管；
    //  - 未设置 searchProvider、或仍是出厂默认（官方搜索 + 默认 fetch）：接管；
    //  - 打开 DSH 的 DeepSeek 搜索开关（fetch 变成 deepseek-fetch-api）：显式选择，让路；
    //  - 已被显式指向其他 provider：不抢占，只警告并给出切换用的 YAML。
    // 这样即使用户把插件当普通依赖手工安装（bundle patch 未生效）、或 profile patch
    // 整体覆盖 config 抹掉了 searchProvider，搜索也不会静默退回官方导致"余额不足"。
    const searchSelection = providerSelection(ctx.web, "searchProvider");
    if (!searchSelection.current || isFactorySearchDefault(searchSelection.current, fetchSelection.current)) {
      takeOverOps(ctx.web, "searchProvider", provider.id, ops);
      logOnce(
        logger,
        "info",
        searchSelection.current === undefined || searchSelection.current === null
          ? `free-search: web.searchProvider was unset, taking over as "${provider.id}"`
          : `free-search: taking over from the default provider "${searchSelection.current}" as "${provider.id}"`
      );
    } else if (searchSelection.current !== provider.id) {
      logOnce(
        logger,
        "warn",
        `free-search: search is served by provider "${searchSelection.current}", not "${provider.id}" — web_search will NOT use this plugin. ` +
          `Add this to the profile's cordis.patch.yml (patch replaces the whole entry config, so keep any other web.* fields):\n` +
          `- id: web\n  config:\n    searchProvider: ${provider.id}\n    fetchProvider: http`
      );
    }

    if (ops.length === 0) return;
    if (typeof sctx.settings?.mutate !== "function") {
      logger.warn("free-search: cannot take over the web providers — the settings service is unavailable");
      return;
    }
    void Promise.resolve(sctx.settings.mutate("web", ops)).catch((error) => {
      const message = error?.message ?? String(error);
      // #82：profile 的 package.json 原子写锁超时是另一类失败——不是 provider 冲突，
      // 而是同一 profile 被并发写入，写不进配置 → 运行态和配置态对不上 → 下一轮 apply 再来一次。
      if (/timed out waiting for the writer lock/i.test(message)) {
        logOnce(
          logger,
          "warn",
          "free-search: could not write the web provider selection — the profile's package.json writer lock timed out " +
            `(${message}). Another writer is holding the same profile; this plugin retries on the next apply.`
        );
        return;
      }
      logger.warn(`free-search: failed to take over the web providers (${message})`);
    });
  });

  // 测试工具：让 agent 逐个测试所有搜索引擎，报告可用性
  const runEngineTest = async (engine, query, timeRange, maxResults = 2, signal) => {
    // #248 兜底：即使某个未来入口绕过 searchOnce / runMultiSearchOnce，也不会发出请求。
    // 设置页「测试引擎」不在会话 ALS 上下文里，不受这条拦截。
    if (sessionSearchDisabledSet().has(engine)) {
      return { ok: false, error: `engine "${engine}" is disabled by session policy`, failureClass: "disabled" };
    }
    const cfg = current();
    // runEngineTest 也被 multi_search 工具 / 设置页 bridge 直接调用，绕过 searchOnce，
    // 所以这里必须自行设置活动上下文（#72 / #155 / #197）。
    applyActiveSearchContext(cfg);
    const q = query || "DeepSeek Harness";
    const n = Math.min(Math.max(Number(maxResults) || 2, 1), 20);
    const tr = parseTimeRange(timeRange);
    const abortError = () => (signal?.reason instanceof Error ? signal.reason : new Error("search aborted"));
    const throwIfAborted = () => {
      if (signal?.aborted) throw abortError();
    };
    const abortableDelay = (ms) =>
      new Promise((resolve) => {
        if (signal?.aborted) return resolve();
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    throwIfAborted();
    const attempt = async () => {
      throwIfAborted();
      switch (engine) {
        case "ddg":
          return await searchDdgHtml(q, n, { ...cfg, timeRange: tr }, signal);
        case "ddg-lite":
          return await searchDdgLite(q, n, { ...cfg, timeRange: tr }, signal);
        case "bing":
          return await searchBing(q, n, cfg, signal);
        case "searxng":
          return await searchSearxng(q, n, { ...cfg, timeRange: tr, searxngBearerToken: await resolveApiKey("SEARXNG_BEARER_TOKEN", "searxngBearerToken") }, signal);
        case "degoog":
          return await searchDegoog(q, n, {
            ...cfg,
            timeRange: tr,
            lang: searchLanguage(configLanguage(cfg)),
            degoogApiKey: await resolveApiKey("DEGOOG_API_KEY", "degoogApiKey"),
          }, signal);
        case "anysearch": {
          const key = await resolveApiKey("ANYSEARCH_API_KEY", "anysearchApiKey");
          return await searchAnysearch(q, n, signal, key);
        }
        case "exa": {
          const key = await resolveApiKey("EXA_API_KEY", "exaApiKey");
          if (key) return await searchExa(q, n, key, tr, signal);
          return await searchExaMCP(q, 2, tr, signal);
        }
        case "tavily": {
          const key = await resolveApiKey("TAVILY_API_KEY", "tavilyApiKey");
          return await searchTavily(q, n, key, tr, signal, cfg.tavilyBaseUrl);
        }
        case "keenable": {
          const key = await resolveApiKey("KEENABLE_API_KEY", "keenableApiKey");
          return await searchKeenable(q, n, key, tr, signal);
        }
        case "firecrawl": {
          const key = await resolveApiKey("FIRECRAWL_API_KEY", "firecrawlApiKey");
          if (!key && isFirecrawlKeylessBlocked()) {
            throw new Error("Firecrawl keyless tier is blocked from this network (VPN/proxy egress, remembered for 6h) — configure FIRECRAWL_API_KEY or use another engine");
          }
          return await searchFirecrawl(q, n, key, tr, signal);
        }
        case "parallel": {
          const key = await resolveApiKey("PARALLEL_API_KEY", "parallelApiKey");
          if (key) return await searchParallel(q, n, key, tr, signal);
          return await searchParallelMCP(q, n, tr, signal);
        }
        case "zhipu": {
          const key = await resolveApiKey("ZHIPU_API_KEY", "zhipuApiKey");
          if (!key) return { ok: false, error: "ZHIPU_API_KEY not configured" };
          return await searchZhipu(q, n, key, tr, signal, cfg.zhipuSearchEngine);
        }
        case "zhipu-coding": {
          const key = await resolveApiKey("ZHIPU_CODING_API_KEY", "zhipuCodingApiKey");
          if (!key) return { ok: false, error: "ZHIPU_CODING_API_KEY not configured" };
          return await searchZhipuCoding(q, n, key, tr, signal, cfg.zhipuCodingRegion);
        }
        case "kimi-global": {
          const key = await resolveApiKey("MOONSHOT_AI_API_KEY", "kimiGlobalApiKey");
          if (!key) return { ok: false, error: "MOONSHOT_AI_API_KEY not configured" };
          return await searchKimiGlobal(q, n, key, tr, signal);
        }
        case "stepfun": {
          const key = await resolveApiKey("STEPFUN_API_KEY", "stepfunApiKey");
          if (!key) return { ok: false, error: "STEPFUN_API_KEY not configured" };
          return await searchStepfun(q, n, key, tr, signal, cfg.stepfunCategory);
        }
        case "stepfun-plan": {
          const key = await resolveApiKey("STEPFUN_PLAN_API_KEY", "stepfunPlanApiKey");
          if (!key) return { ok: false, error: "STEPFUN_PLAN_API_KEY not configured" };
          return await searchStepfunPlan(q, n, key, tr, signal);
        }
        case "minimax-plan": {
          const key = await resolveApiKey("MINIMAX_PLAN_API_KEY", "minimaxPlanApiKey");
          if (!key) return { ok: false, error: "MINIMAX_PLAN_API_KEY not configured" };
          return await searchMinimaxPlan(q, n, key, tr, signal, cfg.minimaxPlanRegion);
        }
        case "perplexity": {
          const key = await resolveApiKey("PERPLEXITY_API_KEY", "perplexityApiKey");
          const baseUrl = String(cfg.perplexityBaseUrl ?? "").trim();
          if (!key && !baseUrl) return { ok: false, error: "PERPLEXITY_API_KEY not configured" };
          return await searchPerplexity(q, n, key, { baseUrl, model: cfg.perplexityModel }, signal);
        }
        case "deepseek-official": {
          const key = await resolveApiKey("DEEPSEEK_API_KEY", "deepseekApiKey");
          if (!key) return { ok: false, error: "DEEPSEEK_API_KEY not configured" };
          return await searchDeepSeekOfficial(q, n, key, signal);
        }
        case "deepseek-tools": {
          const key =
            (await resolveApiKey("DEEPSEEK_TOOLS_API_KEY", "deepseekToolsApiKey")) ||
            (await resolveApiKey("DEEPSEEK_API_KEY", "deepseekApiKey"));
          if (!key) return { ok: false, error: "DEEPSEEK_TOOLS_API_KEY / DEEPSEEK_API_KEY not configured" };
          return await searchDeepSeekTools(q, n, key, tr, signal, cfg.deepseekToolsBaseUrl, cfg.snippetMaxChars, cfg.snippetBudgetChars, cfg.deepseekToolsMinScore);
        }
        case "serper": {
          const key = await resolveApiKey("SERPER_API_KEY", "serperApiKey");
          if (!key) return { ok: false, error: "SERPER_API_KEY not configured" };
          return await searchSerper(q, n, key, { lang: cfg.lang, timeRange: tr }, signal);
        }
        case "serpbase": {
          const key = await resolveApiKey("SERPBASE_API_KEY", "serpbaseApiKey");
          if (!key) return { ok: false, error: "SERPBASE_API_KEY not configured" };
          return await searchSerpbase(q, n, key, cfg, signal);
        }
        case "serply": {
          const key = await resolveApiKey("SERPLY_API_KEY", "serplyApiKey");
          if (!key) return { ok: false, error: "SERPLY_API_KEY not configured" };
          return await searchSerply(q, n, key, cfg, signal);
        }
        case "google": {
          const key = await resolveApiKey("GOOGLE_CSE_API_KEY", "googleCseApiKey");
          if (!key) return { ok: false, error: "GOOGLE_CSE_API_KEY not configured" };
          if (!cfg.googleCseId) return { ok: false, error: "googleCseId not configured" };
          return await searchGoogle(q, n, key, cfg.googleCseId, tr, {
            lang: searchLanguage(configLanguage(cfg)),
            safeSearch: cfg.safeSearch,
          }, signal);
        }
        case "metaso": {
          const key = await resolveApiKey("METASO_API_KEY", "metasoApiKey");
          if (!key) return { ok: false, error: "METASO_API_KEY not configured" };
          return await searchMetaso(q, n, key, cfg.metasoScope, tr, signal);
        }
        case "yandex": {
          const key = await resolveApiKey("YANDEX_API_KEY", "yandexApiKey");
          if (!key) return { ok: false, error: "YANDEX_API_KEY not configured" };
          if (!cfg.yandexFolderId) return { ok: false, error: "yandexFolderId not configured" };
          return await searchYandex(q, n, key, cfg.yandexFolderId, {
            searchType: cfg.yandexSearchType,
            lang: searchLanguage(configLanguage(cfg)),
            safeSearch: cfg.safeSearch,
          }, tr, signal);
        }
        case "yuanbao": {
          const key = await resolveApiKey("TENCENTCLOUD_WSA_APIKEY", "yuanbaoApiKey");
          if (!key) return { ok: false, error: "TENCENTCLOUD_WSA_APIKEY not configured" };
          return await searchYuanbao(q, n, key, { mode: cfg.yuanbaoMode, site: cfg.yuanbaoSite }, tr, signal);
        }
        case "searchapi": {
          const key = await resolveApiKey("SEARCHAPI_API_KEY", "searchapiApiKey");
          if (!key) return { ok: false, error: "SEARCHAPI_API_KEY not configured" };
          return await searchSearchApi(q, n, key, cfg, tr, signal);
        }
        case "serpapi": {
          const key = await resolveApiKey("SERPAPI_API_KEY", "serpapiApiKey");
          if (!key) return { ok: false, error: "SERPAPI_API_KEY not configured" };
          return await searchSerpApi(q, n, key, cfg, tr, signal);
        }
        case "agy": {
          if (!agyAvailable()) return { ok: false, error: "Antigravity CLI not installed (install Antigravity or set AGY_BIN)" };
          return await searchAgy(q, n, { signal });
        }
        case "doubao": {
          const key = await resolveDoubaoKey();
          if (!key) return { ok: false, error: "DOUBAO_SEARCH_API_KEY not configured" };
          return await searchDoubao(q, n, key, tr, signal);
        }
        case "zhihu_global": {
          const key = await resolveZhihuKey();
          if (!key) return { ok: false, error: "ZHIHU_API_KEY not configured" };
          return await searchZhihuGlobal(q, n, key, tr, signal);
        }
        case "zhihu_site": {
          const key = await resolveZhihuKey();
          if (!key) return { ok: false, error: "ZHIHU_API_KEY not configured" };
          return await searchZhihuSite(q, n, key, signal);
        }
        case "you": {
          const key = await resolveYoucomKey();
          return await searchYoucom(q, n, key, signal);
        }
        default: {
          if (SERP_FAMILY.has(engine)) {
            return await searchSerpEngine(engine, q, { maxResults: n, timeRange: tr, signal });
          }
          // #222：外部引擎（扩展包）没有 case 分支，runner 由 registerExternalEngine
          // 写进 engineRunners。multi_search / free_search_test / 设置页「测试引擎」
          // 都走 runEngineTest，这里必须复用同一个 runner，否则已安装扩展会被报成
          // unknown engine。只认已登记的外部 id，内置引擎仍只走上面的显式分支。
          const runner = externalEngineIds.has(engine) ? engineRunners[engine] : undefined;
          if (typeof runner === "function") {
            return await runner({ query: q, maxResults: n, timeRange: tr, signal });
          }
          return { ok: false, error: `unknown engine: ${engine}` };
        }
      }
    };
    // 收尾统一走这里：过滤黑名单 + 清洗 snippet + 补齐 ok/truncated/content。
    // 必须有单一收尾点：曾经的重试分支直接 `return await attempt()`，而大多数引擎的
    // attempt() 返回的是 `{ sources, truncated }`（没有 ok 字段）——调用方 `if (res.ok)`
    // 遇到 undefined 即当失败，于是「首次空、重试成功」的引擎结果被静默丢弃，并报成
    // `[unknown] (unknown error)`（错误信息也是空的）。实测 exa/bing 都踩过。
    // #96：multi 模式经 runEngineTest 执行，异常不会被 provider.search 的重试循环看到，
    // 这里自行按 key 环长度重试，否则第 2、3 把 key 永远不会被调用。
    const attemptWithKeyRotation = async () => {
      for (let i = 0; ; i += 1) {
        throwIfAborted();
        const startedAt = Date.now();
        try {
          const result = await engineRuntime.run(engine, engineConcurrency(engine), () => withKeylessFirst(engine, attempt, signal), { signal });
          if (signal?.aborted) throw abortError();
          engineRuntime.record(engine, { ms: Date.now() - startedAt, sources: result.sources?.length ?? 0 });
          return result;
        } catch (error) {
          // 取消/超时中止不是引擎故障：不要冷却 key 或引擎，也不要触发 key 轮换重试。
          if (signal?.aborted) throw error;
          const failure = classifyFailure(error);
          engineRuntime.record(engine, { ms: Date.now() - startedAt, error: failure });
          const keys = keyRingLengthFor(engine);
          const keyFailoverAllowed = failure.class !== "quota" || quotaKeyFailoverEnabled();
          const keyStillUsable = keyFailoverAllowed
            ? coolKeysForEngine(engine, failure.class, failure.message, failure.rateLimited)
            : false;
          if (!keyStillUsable) applyFailureCooldown(engine, failure.class, failure.rateLimited, failure.message);
          if (keys <= 1 || i >= keys - 1 || !isKeyRotationCandidate(error) || !keyFailoverAllowed) throw error;
          logger.warn(
            `free-search: ${engine} retrying with the next API key (${redactSecrets(
              failure.message,
              environmentSecrets(),
            )})`,
          );
        }
      }
    };
    const finalize = (r) => ({
      ok: true,
      ...(accessModeOf(r) ? { accessMode: accessModeOf(r) } : {}),
      // #72：成功结果出引擎前统一过滤，覆盖不经过 uniqueSources 的 11 个引擎
      sources: applyBlockedFilterToResult({ sources: r.sources ?? [] }).sources.map((s) =>
        s.snippet ? { ...s, snippet: cleanSnippet(s.snippet, snippetCap(engine)) } : s
      ),
      truncated: r.truncated ?? false,
      ...(typeof r.content === "string" && r.content ? { content: r.content } : {}),
    });
    try {
      const result = await attemptWithKeyRotation();
      // 付费引擎无 key：直接透传失败结果
      if (result.ok === false) return result;
      // 免费引擎偶发反爬/空结果时重试一次；已取消/到预算时不得再等 1.5s 重试。
      if (result.sources && result.sources.length === 0) {
        throwIfAborted();
        await abortableDelay(1500);
        throwIfAborted();
        const retried = await attemptWithKeyRotation();
        if (retried.ok === false) return retried;
        return finalize(retried);
      }
      return finalize(result);
    } catch (error) {
      if (signal?.aborted) {
        const aborted = abortError();
        return {
          ok: false,
          error: redactSecrets(aborted.message, environmentSecrets()),
          failureClass: "transient",
          ...(accessModeOf(aborted) ? { accessMode: accessModeOf(aborted) } : {}),
        };
      }
      const failure = classifyFailure(error);
      return {
        ok: false,
        error: redactSecrets(failure.message, environmentSecrets()),
        failureClass: failure.class,
        ...(accessModeOf(error) ? { accessMode: accessModeOf(error) } : {}),
      };
    }
  };

  // 插件自有工具（advanced_search / multi_search）的统一 meta：
  // 现有 uncertainty + 结果质量 + 引擎/耗时/降级/回退链/失败原因/结果数。
  const buildToolSearchMeta = (result, { query = "", startedAt = Date.now(), timeRange = false, promptLanguage = current().promptLanguage } = {}) => {
    const trace = getSearchTrace(result) ?? {};
    const sources = Array.isArray(result?.sources) ? result.sources : [];
    const quality = trace.quality ?? assessResultQuality({ query, sources });
    const engineUsed = trace.engineUsed ?? result?.provider ?? result?.engine ?? autoDefaultProvider;
    const meta = {
      uncertainty: assessUncertainty({
        promptLanguage,
        promptToolsLang: current().promptToolsLang,
        sources,
        timeRange: Boolean(timeRange),
        note: typeof result?.content === "string" ? result.content : "",
        lang: configLanguage(current()),
      }),
      ...observabilityMeta({
        ...trace,
        engineUsed,
        latencyMs: typeof trace.latencyMs === "number" ? trace.latencyMs : Date.now() - startedAt,
        fallbackChain: Array.isArray(trace.fallbackChain) && trace.fallbackChain.length > 0
          ? trace.fallbackChain
          : [engineUsed].filter(Boolean),
        resultCount: typeof trace.resultCount === "number" ? trace.resultCount : sources.length,
        quality: { level: quality.level, reasons: Array.isArray(quality.reasons) ? quality.reasons : [] },
      }),
    };
    if (meta.quality === undefined) {
      meta.quality = { level: quality.level, reasons: Array.isArray(quality.reasons) ? quality.reasons : [] };
    }
    return meta;
  };

  // #144：multi_search 工具直连本函数，不经过 provider.search，所以面板记录不到。
  // 这里补一层活动记录；从 provider.search（multi 模式）进来时已经有 run，不能重复记。
  const runMultiSearchOnce = async ({ query, maxResults, engines, timeRange, signal, rotationOffset } = {}) => {
    if (!query || !String(query).trim()) throw new Error("query is required");
    const abortError = () => (signal?.reason instanceof Error ? signal.reason : new Error("search aborted"));
    if (signal?.aborted) throw abortError();
    const multiStartedAt = Date.now();
    // #72 / #155 / #197：multi_search 工具直连本函数、不经过 provider.search，
    // 自行设置活动上下文。
    applyActiveSearchContext(current());
    const q = String(query).trim();
    const limit = multiResultLimit(maxResults, current().multiMaxResults);
    // #248：显式 engines、语言池与池外兜底链都在下面复用这个 disabled 集合（闭包变量，不受排队切换影响）。
    const disabled = new Set(effectiveSessionAwareDisabled(current()));
    const parsedTimeRange = parseTimeRange(timeRange);
    const targetEngines = Array.isArray(engines) && engines.length > 0
      ? [...new Set(engines.filter((engine) => isKnownEngine(engine) && !disabled.has(engine)))]
      : await (async () => {
          // 语言分池（评审意见 B）：并发对应语言池的全部引擎（不再截前 3）；
          // 禁用/冷却/无 key（zhihu 预探测；其余引擎在 runEngineTest 层以 "not configured" 优雅跳过）自动跳过，剩余照跑
          const cfgNow = current();
          // #152：Multi 会并发整池，只有 "multi" 档才放行按次计费引擎；
          // "auto" 档严格限定在 Auto 路由，不让 Multi 顺带产生多份费用。
          const multiPoolPolicy = normalizePoolPolicy(cfgNow.poolPolicy) === "multi" ? "multi" : "off";
          const pool = languagePool(q, {
            zhPool: Array.isArray(cfgNow.zhPool) ? cfgNow.zhPool : undefined,
            poolPolicy: multiPoolPolicy,
            enPool: Array.isArray(cfgNow.enPool) ? cfgNow.enPool : undefined,
            customPools: cfgNow.customPools ?? [],
          });
          const zhihuUsable = pool.some((engine) => engine.startsWith("zhihu"))
            ? Boolean(await resolveZhihuKey(true)) && !isCoolingDown("zhihu_global") && !isCoolingDown("zhihu_site")
            : false;
          const usable = pool.filter((engine) =>
            !disabled.has(engine)
            && !isCoolingDown(engine)
            && !(engine.startsWith("zhihu") && !zhihuUsable)
          );
          if (usable.length > 0) return usable;
          // 语言池全不可用：回退池外的兜底链（时间路由仍生效），保证至少有引擎照跑
          const poolSet = new Set(pool);
          return routeEngines(q, {
            timeRange: Boolean(parsedTimeRange),
            disabledEngines: [...disabled],
            allowedEngines: cfgNow.allowedEngines,
            fallbackOrder: cfgNow.fallbackOrder,
            zhPool: Array.isArray(cfgNow.zhPool) ? cfgNow.zhPool : undefined,
            enPool: Array.isArray(cfgNow.enPool) ? cfgNow.enPool : undefined,
            customPools: cfgNow.customPools ?? [],
          }).filter((engine) => !poolSet.has(engine) && !isCoolingDown(engine));
        })();

    if (signal?.aborted) throw abortError();
    if (targetEngines.length === 0) throw new Error("No enabled engines selected");

    // 调用方显式点名引擎时，资格过滤与并发上限都不再二次干预——尊重原意
    const explicitEngines = Array.isArray(engines) && engines.length > 0;

    // #69 §2：凭据资格必须在并发上限【之前】过滤。
    // 原状缺 key 的引擎要到 runEngineTest 才发现 not configured，而那时它已经占掉了
    // 上限名额——本机默认池 [bing, baidu, aliyun, anysearch] 里 baidu/aliyun 都没 key，
    // 上限设 3 时取走的正是这三个不可用的，唯一能跑的 anysearch 被切掉，整次 multi 失败。
    // 这里按 credentialRequirement 的 {env, settings} 描述符**复用同一条 resolveApiKey**
    // 做存在性探测（不打印、不外泄），因此只在设置页填了 key 的用户同样算合格。
    const availability = new Map();
    for (const engine of targetEngines) {
      const descs = credentialRequirement(engine);
      if (!descs) { availability.set(engine, true); continue; }
      let ok = engine === "perplexity" && String(current()?.perplexityBaseUrl ?? "").trim() !== "";
      for (const d of descs) {
        try {
          if (await resolveApiKey(d.env, d.settings ?? undefined, true)) { ok = true; break; }
        } catch { /* 探测失败按未配置处理 */ }
      }
      availability.set(engine, ok);
    }
    if (signal?.aborted) throw abortError();
    const { eligible, missing: missingKeys } = explicitEngines
      ? { eligible: targetEngines, missing: [] }
      : partitionByCredentials(targetEngines, (engine) => availability.get(engine) !== false);

    // #69 §1：并发上限（天花板，不是配额）。仅在未显式指定 engines 时对语言池生效——
    // 调用方点名要哪几个引擎时尊重原意，不再用配置上限二次裁剪。
    const cfgMulti = current();
    const multiTier = resolveTierSettings(cfgMulti, { multi: true });
    const effectiveRotationOffset = typeof rotationOffset === "number"
      ? rotationOffset
      : (cfgMulti.engineRotation === true ? nextEngineRotationOffset() : 0);
    const selectedEngines = explicitEngines
      ? targetEngines
      : planCandidates(eligible, {
          timeRange: Boolean(parsedTimeRange),
          isTimeCapable: isTimeEngine,
          keylessFirst: cfgMulti.keylessFirst === true,
          isKeyless: (engine) => !credentialRequirement(engine),
          rotate: cfgMulti.engineRotation === true,
          rotationOffset: effectiveRotationOffset,
          maxEngines: effectiveMaxEngines(multiTier.maxEngines, multiTier.profile),
        }).selected;
    const minSources = explicitEngines
      ? 1
      : resolveMinSources(effectiveMinSources(multiTier.minSources, multiTier.profile), selectedEngines.length);

    const enginesUsed = [];
    const enginesEmpty = []; // 没报错但一条结果都没返回（与 failed 区分：它是"成功地什么都没给"）
    const failedEngines = [];
    // 缺凭据的引擎不再占用一次请求，但仍要出现在备注里，让用户看得见它为什么没跑
    const skipped = missingKeys.slice();
    const attemptedEngines = [];
    // #69 §3：整次 multi 也有总预算——并发扇出与后面的串行补跑都不允许无限拖长。
    // 到点时**已返回的引擎照常入账**（部分结果优先），未返回的记为 timeout。
    const multiBudgetMs = effectiveSearchBudgetMs({
      searchBudgetMs: multiTier.budgetMs,
      searchProfile: multiTier.profile,
    });
    const multiDeadlineAt = Date.now() + multiBudgetMs;
    const budgetTimeoutError = () => new Error(`search budget ${multiBudgetMs / 1000}s exceeded (timed out)`);
    const outcomes = [];
    if (signal?.aborted) throw abortError();
    // 并发轮次的取消控制：到总预算时 abort 所有在飞引擎；调用方取消则直接合入每个
    // 引擎的信号并在 race 里立刻结束，不等任何适配器自己慢慢返回。
    const roundAbort = new AbortController();
    let budgetTimedOut = false;
    const roundSignal = signal ? AbortSignal.any([signal, roundAbort.signal]) : roundAbort.signal;
    // #144：面板要看到每个引擎的起止，否则 multi 那条记录只剩「引擎 暂无」。
    const runEngine = async (engine) => {
      attemptedEngines.push(engine);
      const act = activityCurrentRun();
      if (act) activityEngineStart(act, engine);
      try {
        const res = await runEngineTest(engine, q, timeRange, limit, roundSignal);
        // 到点/取消后返回的迟到结果不再入账；超时引擎由下面的 race 收口并写活动记录。
        if (budgetTimedOut || signal?.aborted) return;
        outcomes.push({ engine, res });
        if (act) {
          if (res?.ok === false) activityEngineEnd(act, engine, { error: res.error, accessMode: accessModeOf(res) });
          else activityEngineEnd(act, engine, { count: res?.sources?.length ?? 0, accessMode: accessModeOf(res) });
        }
      } catch (error) {
        if (budgetTimedOut || signal?.aborted) return;
        outcomes.push({ engine, res: { ok: false, error: error instanceof Error ? error.message : String(error) } });
        if (act) activityEngineEnd(act, engine, { error });
      }
    };
    let roundTimer = null;
    let onCallerAbort = null;
    const timeoutRace = new Promise((resolve) => {
      roundTimer = setTimeout(() => {
        budgetTimedOut = true;
        roundAbort.abort(budgetTimeoutError());
        resolve("timeout");
      }, Math.max(0, multiDeadlineAt - Date.now()));
    });
    const callerRace = signal
      ? new Promise((resolve) => {
          onCallerAbort = () => {
            roundAbort.abort(abortError());
            resolve("aborted");
          };
          if (signal.aborted) onCallerAbort();
          else signal.addEventListener("abort", onCallerAbort, { once: true });
        })
      : null;
    let roundWinner;
    try {
      roundWinner = await Promise.race([
        Promise.all(selectedEngines.map(runEngine)),
        timeoutRace,
        ...(callerRace ? [callerRace] : []),
      ]);
    } finally {
      if (roundTimer !== null) clearTimeout(roundTimer);
      if (onCallerAbort && signal) signal.removeEventListener("abort", onCallerAbort);
    }
    if (signal?.aborted || roundWinner === "aborted") throw abortError();
    const settledEngines = new Set(outcomes.map((o) => o.engine));
    for (const engine of selectedEngines) {
      if (!settledEngines.has(engine)) {
        failedEngines.push(`${engine} [timeout] (search budget exceeded)`);
        const actTimeout = activityCurrentRun();
        if (actTimeout) activityEngineEnd(actTimeout, engine, { error: budgetTimeoutError() });
      }
    }
    const rawResults = [];

      for (const { engine, res } of outcomes) {
          if (res.ok) {
            // #69 §3：目标成功源数统计的是「真返回了结果的引擎」。原状只要 res.ok 就记进
            // enginesUsed，于是空手而归的引擎也被算作已用——备注会写成 enginesUsed: [a, b]
            // 而实际只有 a 有结果；更糟的是当所有引擎都返回空时 enginesUsed 仍非空，
            // 于是既不抛错也不提示，搜索"成功"地返回零结果。
            if ((res.sources ?? []).length > 0) {
              enginesUsed.push(engine);
              rawResults.push({ engine, sources: res.sources });
            } else {
              enginesEmpty.push(engine);
            }
          } else if (typeof res.error === "string" && (res.error.includes("not configured") || res.error.includes("requires"))) {
            skipped.push(engine);
          } else {
          failedEngines.push(`${engine} [${res.failureClass ?? classifyFailure(res.error).class}] (${res.error ?? "unknown error"})`);
        }
    }

    // #69 §3：目标成功源数——主轮成功数不够时，用池外兜底链里**还没试过**的引擎补跑，
    // 达到目标即停。注意这是「尽量达到」而非硬下限：补跑也达不到时绝不移除已有结果、
    // 绝不因此抛错，只在 notes 里说明（调用方拿到的仍是主轮的有效证据）。
    if (!explicitEngines && enginesUsed.length < minSources) {
      const poolSet = new Set(attemptedEngines);
      const topUpChain = routeEngines(q, {
        timeRange: Boolean(parsedTimeRange),
        disabledEngines: cfgMulti.disabledEngines,
        fallbackOrder: cfgMulti.fallbackOrder,
        poolPolicy: normalizePoolPolicy(cfgMulti.poolPolicy) === "multi" ? "multi" : "off",
        zhPool: Array.isArray(cfgMulti.zhPool) ? cfgMulti.zhPool : undefined,
        enPool: Array.isArray(cfgMulti.enPool) ? cfgMulti.enPool : undefined,
        customPools: cfgMulti.customPools ?? [],
      }).filter((engine) => !poolSet.has(engine) && !disabled.has(engine) && !isCoolingDown(engine));
      for (const engine of planTopUp({
        attempted: attemptedEngines,
        succeeded: enginesUsed.length,
        minSources,
        chain: topUpChain,
      })) {
        if (signal?.aborted) throw abortError();
        if (enginesUsed.length >= minSources) break; // 边跑边查，达标即止
        const remainingTopUpMs = multiDeadlineAt - Date.now();
        if (remainingTopUpMs <= 0) {
          // 补跑是串行的（每个引擎都有自己的超时），不设总预算时可能累加到分钟级
          failedEngines.push(`top-up [timeout] (search budget ${multiBudgetMs / 1000}s exceeded)`);
          break;
        }
        const topUpTimeout = AbortSignal.timeout(remainingTopUpMs);
        const topUpSignal = signal ? AbortSignal.any([signal, topUpTimeout]) : topUpTimeout;
        try {
          const actTopUp = activityCurrentRun();
          if (actTopUp) activityEngineStart(actTopUp, engine);
          const res = await runEngineTest(engine, q, timeRange, limit, topUpSignal);
          attemptedEngines.push(engine);
          if (signal?.aborted) throw abortError();
          if (topUpTimeout.aborted) {
            const timeoutError = budgetTimeoutError();
            if (actTopUp) activityEngineEnd(actTopUp, engine, { error: timeoutError });
            failedEngines.push(`${engine} [timeout] (search budget ${multiBudgetMs / 1000}s exceeded)`);
            break;
          }
          if (actTopUp) {
            if (res?.ok === false) activityEngineEnd(actTopUp, engine, { error: res.error, accessMode: accessModeOf(res) });
            else activityEngineEnd(actTopUp, engine, { count: res?.sources?.length ?? 0, accessMode: accessModeOf(res) });
          }
          if (res.ok && (res.sources ?? []).length > 0) {
            enginesUsed.push(engine);
            rawResults.push({ engine, sources: res.sources });
          } else if (res.ok) {
            enginesEmpty.push(engine);
          } else if (typeof res.error === "string" && (res.error.includes("not configured") || res.error.includes("requires"))) {
            skipped.push(engine);
          } else {
            failedEngines.push(`${engine} [${res.failureClass ?? classifyFailure(res.error).class}] (${res.error ?? "unknown error"})`);
          }
        } catch (error) {
          if (signal?.aborted) {
            const actCatchAbort = activityCurrentRun();
            if (actCatchAbort) activityEngineEnd(actCatchAbort, engine, { error });
            throw abortError();
          }
          const failure = classifyFailure(error);
          failedEngines.push(`${engine} [${failure.class}] (${failure.message})`);
          const actCatch = activityCurrentRun();
          if (actCatch) activityEngineEnd(actCatch, engine, { error });
        }
      }
    }

    const urlMap = new Map();
    let itemSeq = 0;
    // #72：合并前过滤——引擎里未被 uniqueSources 覆盖的结果（如 anysearch）也在这里被挡住
    const blockedRaw = getActiveBlockedDomains();
    for (const { engine, sources } of rawResults) {
      const keptSources = blockedRaw.length
        ? sources.filter((s) => !isDomainBlocked(s?.url, blockedRaw))
        : sources;
      for (const source of keptSources) {
        if (!source || !source.url) continue;
        // #69 §4：合并归一化统一走 lib/url_norm.js。原状这里原样保留 u.search，
        // 导致同一页面「带 utm_*」与「不带」被当成两条、seenIn 分裂。
        const normUrl = normalizeUrlForDedupe(source.url);

        if (urlMap.has(normUrl)) {
          const entry = urlMap.get(normUrl);
          entry.seenInSet.add(engine);
          if (!entry.source.snippet && source.snippet) entry.source.snippet = source.snippet;
          if (!entry.source.title && source.title) entry.source.title = source.title;
          if (!entry.source.publishedAt && source.publishedAt) entry.source.publishedAt = source.publishedAt;
        } else {
          urlMap.set(normUrl, {
            source: { ...source },
            seenInSet: new Set([engine]),
            order: itemSeq++,
          });
        }
      }
    }

    // #69 §4：排序信号重构。原状按 seenInSet.size 降序当第一排序键，等于把"多个引擎
    // 同时返回"当作可信度证明——但引擎可能共享索引与排序偏见，六条同域结果并不等于
    // 六个独立来源。现改为：域名多样性为主（轮转交错）、原始顺序次之、时效性仅在本次
    // 搜索带时间过滤时参与，seenIn 降为末位 tiebreak（保留为溯源/佐证元数据）。
    // 只重排、不剔除——过滤是 blockedDomains 的职责。
    const mergedEntries = Array.from(urlMap.values());
    const rankedOrder = rankMergedResults(
      mergedEntries.map((entry, index) => ({
        index,
        domain: domainOf(entry.source?.url),
        url: entry.source?.url,
        source_tier: classifySourceTier(entry.source?.url, entry.source?.source_tier),
        order: entry.order,
        corroboration: entry.seenInSet.size,
        publishedAt: entry.source?.publishedAt,
      })),
      { appliesFreshness: Boolean(parsedTimeRange) }
    );
    const mergedList = rankedOrder.map((x) => mergedEntries[x.index]).slice(0, limit);

    const finalSources = mergedList.map(({ source, seenInSet }) => {
      const out = {};
      if (source.url !== undefined && source.url !== null && source.url !== "") out.url = source.url;
      if (source.title !== undefined && source.title !== null && source.title !== "") out.title = String(source.title);
      if (source.snippet !== undefined && source.snippet !== null && source.snippet !== "") out.snippet = String(source.snippet);
      if (source.publishedAt !== undefined && source.publishedAt !== null && source.publishedAt !== "") out.publishedAt = String(source.publishedAt);
      // #165：质量信号透传（目前由 deepseek-tools 提供）。
      if (typeof source.score === "number" && Number.isFinite(source.score)) out.score = source.score;
      if (typeof source.authority === "number" && Number.isFinite(source.authority)) out.authority = source.authority;
      out.source_tier = classifySourceTier(source.url, source.source_tier);
      out.seenIn = Array.from(seenInSet);
      out.corroboration = seenInSet.size;
      out.consensus = consensusOf({ seenIn: out.seenIn });
      return out;
    });

    if (enginesUsed.length === 0) {
      // 现在 enginesUsed 只含「真返回了结果」的引擎，所以这里能真正捕获"全部空手而归"，
      // 而不是被 ok-but-empty 的引擎骗过去、静默返回零结果。
      const details = [
        ...failedEngines,
        ...enginesEmpty.map((engine) => `${engine} (returned 0 results)`),
        ...skipped.map((engine) => `${engine} (no key)`),
      ].join(", ");
      throw new Error(`multi search failed: ${details || "no engine returned results"}`);
    }

    const notes = [];
    notes.push(`enginesUsed: [${enginesUsed.join(", ")}]`);
    if (enginesEmpty.length > 0) notes.push(`noResults: [${enginesEmpty.join(", ")}]`);
    if (failedEngines.length > 0) notes.push(`failed: [${failedEngines.join(", ")}]`);
    if (skipped.length > 0) notes.push(`skipped (no key): [${skipped.join(", ")}]`);
    // #69 §3：未达标只说明、不失败。达标时不产生这条噪音。
    const targetNote = describeTarget({ minSources, achieved: enginesUsed.length });
    if (targetNote) notes.push(targetNote);

    const finalSourceList = dedupeNearDuplicates(sanitizeSources(finalSources));
    const quality = assessResultQuality({ query: q, sources: finalSourceList });
    if (quality.lowConfidence) notes.push(`lowConfidence: [${quality.reasons.join(", ")}]`);
    const multiEvidence = evidenceSummaryFor({ query: q, sources: finalSourceList, quality });
    const result = {
      provider: "multi_search",
      // #108: the multi tool bypasses provider.search, so sanitize here as well
      content: stripLoneSurrogates(appendEvidenceSummary(`Note: ${notes.join("; ")}`, multiEvidence) ?? ""),
      sources: dedupeNearDuplicates(sanitizeSources(finalSources)),
      truncated: false,
    };
    attachSearchTrace(result, {
      engineUsed: "multi_search",
      latencyMs: Date.now() - multiStartedAt,
      degraded: Boolean(quality.lowConfidence || failedEngines.length > 0 || enginesEmpty.length > 0 || skipped.length > 0),
      fallbackChain: enginesUsed.slice(),
      failureReason: failedEngines.join("; ").slice(0, 260),
      resultCount: finalSourceList.length,
      quality: { level: quality.level, reasons: quality.reasons },
    });
    return result;
  };

  /**
   * #144：给 multi 路径补活动记录。
   *
   * 从 provider.search 的 multi 模式进来时，外层已经 begin 过一次，这里直接用现有
   * run 记录引擎，不再开第二条；从 multi_search 工具直接进来时没有 run，在这里补。
   */
  runMultiSearch = async (args = {}) => {
    const existing = activityCurrentRun();
    // 注意是 != null（宽松比较）：无 run 时 ActivityLocalStorage.getStore() 返回
    // undefined，不是 null。写成 `!== null` 会让「没有 run」也走复用分支，
    // 下面的 begin 永远不执行——multi_search 工具因此完全没有活动记录。
    if (existing != null) return runMultiSearchOnce(args);
    const run = activityBegin({
      query: args?.query,
      mode: "multi",
      timeRange: args?.timeRange,
      sessionId: undefined,
    });
    const scoped = () => activityRunWith(run, () => runMultiSearchOnce(args));
    try {
      const result = await scoped();
      activityFinish(run, { result });
      return result;
    } catch (error) {
      activityFinish(run, { error });
      throw error;
    }
  };

  /**
   * 读当前会话的轮次。
   *
   * 宿主把投影放在 `ctx.sessionProjections` 服务上（stateOf(session, key)），
   * turnBoundary 投影的 lastTurn 就是当前对话轮次。
   * 这个服务由 dsh-agent 注入并注册 turnBoundary，所以插件这里只能可选访问：
   * 取不到就返回 0，面板据此不显示轮次，而不是崩掉。
   */
  let projectionsFace = null;
  ctx.inject(["sessionProjections"], (sctx) => {
    sctx.effect(() => {
      try {
        projectionsFace = sctx.get("sessionProjections");
      } catch {
        projectionsFace = null;
      }
      return () => {
        projectionsFace = null;
      };
    }, "free-search: turn boundary projection");
  });

  // DSH 0.3.0 起，sessionProjections.stateOf 已弃用；agent 服务直接暴露
  // turnBoundaryOf(session)。旧宿主没有 agents 服务，保留投影路径兜底。
  let agentsFace = null;
  ctx.inject(["agents"], (sctx) => {
    sctx.effect(() => {
      try {
        agentsFace = sctx.get("agents");
      } catch {
        agentsFace = null;
      }
      return () => {
        agentsFace = null;
      };
    }, "free-search: turn boundary agent service");
  });

  const activityTurnBoundary = (agent) => {
    try {
      const session = agent?.session;
      if (session === undefined || session === null) return null;
      if (agentsFace !== null && typeof agentsFace.turnBoundaryOf === "function") {
        const boundary = agentsFace.turnBoundaryOf(session);
        if (boundary !== undefined && boundary !== null) return boundary;
      }
    } catch {}
    try {
      const session = agent?.session;
      if (session === undefined || session === null || projectionsFace === null) return null;
      if (typeof projectionsFace.stateOf !== "function") return null;
      const state = projectionsFace.stateOf(session, "turnBoundary");
      return state === undefined ? null : state;
    } catch {
      return null;
    }
  };

  // #248：给会话算来源时跳过 runtime-context / agent-instructions 等内部通知，
  // 只认 user / schedule / retry。观测到的上下文同时缓存给右栏「本会话」页查询。
  const captureToolSessionPolicy = (agent, sessionId, boundary) => {
    const session = agent?.session;
    const header = session?.header;
    const detected = session ? detectTurnSourceKind(session, boundary) : "";
    const remembered = sessionId ? getRememberedSessionContext(sessionId) : null;
    const ctx = {
      sessionId: String(sessionId ?? ""),
      sourceKind: detected || remembered?.sourceKind || "",
      cwd: typeof header?.cwd === "string" ? header.cwd : (remembered?.cwd ?? ""),
      agentPreset: typeof header?.agentPreset === "string" ? header.agentPreset : (remembered?.agentPreset ?? ""),
      origin: typeof header?.origin === "string" ? header.origin : (remembered?.origin ?? ""),
    };
    if (ctx.sessionId !== "") rememberSessionContext(ctx);
    return ctx;
  };
  // 插件中途加载/热重载时，轮次之间新到的发起消息也能更新右栏显示的来源。
  // 部分测试桩只提供 on/inject 没有根 effect：没有根 effect 时跳过，tools/execute 仍会记录来源。
  if (typeof ctx.effect === "function") ctx.effect(() => {
    try {
      const dispose = ctx.on("session/event", (session, event) => {
        try {
          const sid = String(session?.id ?? session?.header?.id ?? "");
          if (sid !== "" && event?.type === "turn/end") {
            const endedTurn = Number(event?.data?.turn) || sessionTurnNumber(sid);
            sessionSwitch.onTurnEnd(sid, { nextTurn: endedTurn + 1, fallbackEngine: current().provider || autoDefaultProvider });
            turnBudgetGuard.onTurnEnd(sid);
            syncSessionHostWebShadows(sid);
            syncSessionToolRestriction(sid);
            syncSessionPromptShadow(sid);
            syncSessionSwitchContext(sid);
            return;
          }
          if (sid !== "" && event?.type === "turn/start") {
            syncSessionHostWebShadows(sid);
            syncSessionToolRestriction(sid);
            syncSessionPromptShadow(sid);
            syncSessionSwitchContext(sid);
            return;
          }
          const kind = event?.type === "user/message" ? String(event?.data?.source?.kind ?? "") : "";
          if (!isPromptSourceKind(kind)) return;
          if (sid === "") return;
          syncSessionHostWebShadows(sid);
          syncSessionToolRestriction(sid);
          syncSessionPromptShadow(sid);
          syncSessionSwitchContext(sid);
          rememberSessionContext({
            sessionId: sid,
            sourceKind: kind,
            cwd: typeof session?.header?.cwd === "string" ? session.header.cwd : "",
            agentPreset: typeof session?.header?.agentPreset === "string" ? session.header.agentPreset : "",
            origin: typeof session?.header?.origin === "string" ? session.header.origin : "",
          });
        } catch {}
      });
      return typeof dispose === "function" ? dispose : () => {};
    } catch {
      return () => {};
    }
  }, "free-search: session source tracking");

  ctx.inject(["tools"], (sctx) => {
    // 持有全局 tools 视图以在首轮禁搜（omitTools）时安全过滤 global deny 列表，并在卸载时解除所有会话级限制。
    sctx.effect(() => {
      globalToolsSvc = sctx.tools;
      return () => {
        if (globalToolsSvc === sctx.tools) globalToolsSvc = null;
        for (const sid of [...toolRestrictions.keys()]) disposeToolRestriction(sid);
        for (const sid of [...mutedPromptShadows.keys()]) disposePromptShadow(sid);
        for (const sid of [...hostWebShadows.keys()]) disposeHostWebShadow(sid);
        for (const sid of [...switchContexts.keys()]) disposeSwitchContext(sid);
      };
    }, "free-search: web access tool restrictions");
    // 输入栏「仅本轮禁搜 / 本会话禁搜」与每轮硬停预算守卫：
    // 在工具分发前拦截超限或禁搜调用，纯本地 cache_search / file_search 放行。
    sctx.effect(
      () =>
        sctx.on("tools/pre-execute", (exec, next) => {
          const sid = pickExecSessionId(exec);
          if (sid !== "") {
            const lang = promptLanguageOf(current());
            const denial = sessionSwitch.checkTool(sid, exec?.name, exec?.arguments, lang);
            if (denial !== null) return denial;
            const budgetDenial = turnBudgetGuard.check(sid, exec?.name, exec?.arguments, current(), lang);
            if (budgetDenial !== null) return budgetDenial;
          }
          return next();
        }),
      "free-search: web access guard"
    );
    // #144：给每次工具分发套一层会话归属，搜索链内部任何 await 之后都还知道
    // 「这次是哪个会话触发的搜索」。宿主的 web_search 也走 ctx.web.search，
    // 一样会落进这个上下文，所以面板能按会话取到自己的记录。
    sctx.effect(
      () =>
        sctx.on("tools/execute", (exec, next) => {
          activityNoteHook();
          // 宿主的 Agent 只公开 `id`（就是 SessionId），没有 `sessionId` 字段。
          // 这里两个都认，避免某一版宿主改了字段名之后记录全部变成无归属。
          const agent = exec?.agent;
          // 取值优先级：sessionId > id > session.id。宿主不同版本把会话身份放在不同位置，
          // 早期只读 sessionId 时永远取不到，记录全部无归属，面板因此跨会话显示。
          const pick = () => {
            if (typeof agent?.sessionId === "string" && agent.sessionId !== "") return agent.sessionId;
            if (typeof agent?.id === "string" && agent.id !== "") return agent.id;
            const inner = agent?.session;
            if (typeof inner?.id === "string" && inner.id !== "") return inner.id;
            return "";
          };
          const sessionId = pick();
          // 轮次：宿主的 turnBoundary 投影给出 lastTurn。取不到就是 0，
          // 面板据此决定要不要显示「第 N 轮」。
          const turn = (() => {
            try {
              const boundary = activityTurnBoundary(agent);
              return Number(boundary?.lastTurn) || 0;
            } catch {
              return 0;
            }
          })();
          if (sessionId === "") {
            // 只在第一次取不到时记一条，避免每个工具调用都刷日志。
            activityNoteMiss(exec);
          } else {
            turnBudgetGuard.recordStart(sessionId, exec?.name, exec?.arguments);
          }
          // 即使取不到会话，也要把 callId 带下去：面板靠它把记录和
          // 「这次调用交给模型的文本」对上（#197 后续）。
          // #248：会话来源/规则上下文走独立 ALS，外层不被 activityRunWith 顶掉。
          return runWithSessionPolicy(captureToolSessionPolicy(agent, sessionId, activityTurnBoundary(agent)), () =>
            activityWithToolScope({ sessionId, turn, callId: exec?.callId }, () => next())
          );
        }),
      "free-search: activity session scope"
    );

    // 工具执行完之后，宿主会带着最终 content 再派发一次。这里存下模型能看到的
    // 全部内容：content 里的文本块，加上 additionalContexts（随结果一并注入上下文
    // 的 user 消息，模型同样会读到）。面板的「模型收到的」一页就是它。
    // 宿主的 web_search 也在内 —— 它的文本由宿主编排，插件只有这个口子能看见。
    sctx.effect(
      () =>
        sctx.on("tools/result", (exec, result) => {
          try {
            const textOf = (content) => {
              if (typeof content === "string") return content;
              const blocks = Array.isArray(content) ? content : [];
              return blocks
                .filter((block) => block?.type === "text" && typeof block.text === "string")
                .map((block) => block.text)
                .join("\n");
            };
            const text = textOf(result?.content);
            const contexts = (Array.isArray(result?.additionalContexts) ? result.additionalContexts : [])
              .map((message) => ({ text: textOf(message?.content), source: String(message?.source?.kind ?? "") }))
              .filter((item) => item.text.trim() !== "");
            if (text.trim() !== "" || contexts.length > 0) {
              activityAttachResult(exec?.callId, text, contexts.length > 0 ? { contexts } : undefined);
            }
            const sid = pickExecSessionId(exec);
            if (sid !== "") {
              const totalChars = text.length + contexts.reduce((sum, item) => sum + item.text.length, 0);
              turnBudgetGuard.recordResultChars(sid, exec?.name, exec?.arguments, totalChars);
            }
          } catch {
            // 观测面：拿不到正文不影响工具本身。
          }
        }),
      "free-search: activity payload capture"
    );
    localizedEffect(sctx, {
      label: "free-search: test engines tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("free_search_test"),
      // The id list is part of the schema, so a change to the allowlist must
      // re-register the tool or the description goes stale.
      getKey: () => engineIdsPrompt(current()),
      getStateKey: toolboxKey,
      register: (lang) => {
      const dispose = toolbox.register(sctx,
        defineTool({
          name: "free_search_test",
          description: toolDescription(lang, "free_search_test"),
          parameters: {
            engines: {
              type: "array",
              description: toolParam(lang, "free_search_test", "engines", { ids: engineIdsPrompt(current()) }),
              items: { type: "string" },
            },
            query: {
              type: "string",
              description: toolParam(lang, "free_search_test", "query"),
            },
          },
          output: {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                results: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      engine: { type: "string" },
                      status: { type: "string" },
                      results: { type: "number" },
                      // 虚拟模式（auto/multi）分支会额外产出实际生效的引擎与说明，必须在此声明
                      engineUsed: { type: "string" },
                      note: { type: "string" },
                      error: { type: "string" },
                      failureClass: { type: "string" },
                      sampleTitle: { type: "string" },
                      sampleUrl: { type: "string" },
                    },
                  },
                },
              },
            },
            render(args, value) {
              const lines = value.results.map((r) => {
                if (r.status === "ok") {
                  const via = r.engineUsed && r.engineUsed !== r.engine ? ` via ${r.engineUsed}` : "";
                  return `- ${r.engine}: OK (${r.results} results${via}${r.sampleTitle ? `, e.g. "${r.sampleTitle.slice(0, 40)}"` : ""})`;
                }
                if (r.status === "disabled") return `- ${r.engine}: DISABLED`;
                const cls = r.failureClass && r.failureClass !== "unknown" ? ` [${r.failureClass}]` : "";
                return `- ${r.engine}: FAIL${cls} - ${r.error}`;
              });
              // 契约要求直接返回 ContentBlock[]：finalizeContent 在 tools/post-execute 之后才执行，
              // 只返回字符串会让该阶段的消费者（如 dsh-hooks-codex）拿到裸字符串崩溃。
              return [{ type: "text", text: `Search engine test:\n${wrapUntrustedBlock(lines.join("\n"))}` }];
            },
          },
          async execute(args, exec) {
            const disabled = new Set(effectiveSessionAwareDisabled(current()));
            const explicit = Array.isArray(args.engines) && args.engines.length > 0;
            const engines = explicit
              ? args.engines.filter((engine) => isKnownEngine(engine) || SEARCH_MODES.includes(engine))
: enabledEngines([...disabled], current().fallbackOrder, current().allowedEngines, current().chainEnabled).filter(
                  (engine) => hasCustomFallbackOrder(current().fallbackOrder) || !isExplicitOnlyEngine(engine)
                );
            const results = [];
            for (const engine of engines) {
              if (disabled.has(engine)) {
                results.push({ engine, status: "disabled" });
                continue;
              }
              // 虚拟模式（auto/multi）：走 provider.search 真实路由/并发，报告实际生效的引擎
              if (SEARCH_MODES.includes(engine)) {
                try {
                  const r = await provider.search({ query: args.query, maxResults: 2, engine }, exec?.signal);
                  const sources = r.sources ?? [];
                  if (sources.length === 0) {
                    results.push({ engine, status: "fail", error: "0 results" });
                  } else {
                    const item = { engine, status: "ok", results: sources.length, engineUsed: r.provider ?? r.engine ?? engine };
                    if (sources[0]?.title) item.sampleTitle = String(sources[0].title);
                    if (sources[0]?.url) item.sampleUrl = String(sources[0].url);
                    if (r.content) item.note = String(r.content);
                    results.push(item);
                  }
                } catch (error) {
                  results.push({ engine, status: "fail", error: error instanceof Error ? error.message : String(error) });
                }
                continue;
              }
              const r = await runEngineTest(engine, args.query, undefined, 2, exec?.signal);
              if (r.ok) {
                const item = {
                  engine,
                  status: "ok",
                  results: r.sources.length,
                };
                if (r.sources[0]?.title) item.sampleTitle = String(r.sources[0].title);
                if (r.sources[0]?.url) item.sampleUrl = String(r.sources[0].url);
                results.push(item);
              } else {
                results.push({ engine, status: "fail", error: r.error ?? "unknown error", failureClass: r.failureClass ?? classifyFailure(r.error).class });
              }
            }
            return { results };
          },
          finalizeContent(exec, result) {
            // render 已直接返回 block 数组；这里仅作旧路径兼容兜底（幂等）
            const text = result.content;
            if (typeof text === "string" && text.length > 0) {
              return [{ type: "text", text }];
            }
            return undefined;
          },
        })
      );
      return () => {
        dispose();
      };
    } });
  });

  // 平台搜索工具：GitHub / V2EX / Bilibili / Reddit（公开 API，零依赖）
  ctx.inject(["tools"], (sctx) => {
    localizedEffect(sctx, {
      label: "free-search: platform search tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("platform_search"),
      getStateKey: toolboxKey,
      register: (lang) => {
      const dispose = toolbox.register(sctx,
        defineTool({
          name: "platform_search",
          description: toolDescription(lang, "platform_search"),
          parameters: {
            platform: {
              type: "string",
              description: toolParam(lang, "platform_search", "platform"),
            },
            query: {
              type: "string",
              description: toolParam(lang, "platform_search", "query"),
            },
            maxResults: {
              type: "number",
              description: toolParam(lang, "platform_search", "maxResults"),
            },
          },
          output: {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                platform: { type: "string" },
                summary: { type: "string" },
                uncertainty: { type: "array", items: { type: "string" } },
                degraded: { type: "boolean" },
                requestedSource: { type: "string" },
                actualSource: { type: "string" },
                warning: { type: "string" },
                sources: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      url: { type: "string" },
                      title: { type: "string" },
                      snippet: { type: "string" },
                    },
                  },
                },
              },
            },
            render(args, value) {
              const parts = [];
              if (value.summary) parts.push(`Summary: ${value.summary}`);
              const lines = value.sources.map((s) => `- [${s.title ?? s.url}](${s.url})${s.snippet ? ` - ${s.snippet}` : ""}`);
              parts.push(lines.join("\n") || "No results found.");
              if (Array.isArray(value.uncertainty) && value.uncertainty.length > 0) {
                parts.push(`Uncertainty:\n${value.uncertainty.map((entry) => `- ${entry}`).join("\n")}`);
              }
              const warning = value.degraded && value.warning
                ? `Warning (degraded to ${value.actualSource ?? "web"}): ${value.warning}\n`
                : "";
              return [{ type: "text", text: `Platform search (${value.platform}):\n${warning}${wrapUntrustedBlock(parts.join("\n\n"))}` }];
            },
          },
          async execute(args) {
            return activityScoped({ query: args?.query, engine: args?.platform, mode: "platform" }, async () => {
              const platform = args.platform;
              if (!PLATFORMS[platform]) {
                throw new Error(`unknown platform "${platform}" - use one of: ${Object.keys(PLATFORMS).join(", ")}`);
              }
              // 平台开关：settings 里禁用某平台时，工具明确告知
              const enabled = current().platforms ?? ["github", "v2ex", "bilibili", "reddit", "hn", "stackoverflow", "wikipedia", "npm", "youtube", "vimeo", "juejin", "douban", "qiita", "x"];
              if (!enabled.includes(platform)) {
                throw new Error(
                  `platform "${platform}" is disabled in Free Search settings - enable it in Settings > Plugins > Free Search to use it`
                );
              }
              const limit = Math.min(args.maxResults ?? 5, 10);
              const fallbackSearch = platform === "x" || platform === "reddit"
                ? async (siteQuery, maxResults, signal) => provider.search({ query: siteQuery, maxResults }, signal)
                : undefined;
              let result = await searchPlatform(platform, args.query, limit, undefined, configLanguage(current()), {
                githubPrefix: current().githubPrefix ?? "",
                fallbackSearch,
              });
              if (platform === "vimeo" && (result.sources ?? []).length === 0) {
                // Vimeo 搜索页有时不返回结果：退回网页搜索（site: 过滤）
                try {
                  const fb = await provider.search({ query: `site:vimeo.com ${args.query}`, maxResults: limit });
                  result = {
                    sources: (fb.sources ?? []).filter((s) => {
                      try {
                        return /(^|\.)vimeo\.com$/i.test(new URL(s.url).hostname);
                      } catch {
                        return false;
                      }
                    }),
                  };
                } catch {
                  // 忽略：返回主路径的空结果
                }
              }
              // lossless JSON 不允许 undefined 字段：剔除缺失字段
              // #72：platform_search 直连 searchPlatform（不经 provider.search/runEngineTest），在此收口过滤
              const sources = applyBlockedFilterToResult({ sources: result.sources ?? [] }).sources.map((s) => {
                const source = {};
                if (s.url !== undefined && s.url !== null && s.url !== "") source.url = s.url;
                if (s.title !== undefined && s.title !== null && s.title !== "") source.title = String(s.title);
                if (s.snippet !== undefined && s.snippet !== null && s.snippet !== "") source.snippet = String(s.snippet);
                return source;
              });
              const out = { platform, sources };
              if (typeof result.summary === "string" && result.summary.trim()) out.summary = result.summary.trim();
              if (Array.isArray(result.uncertainty) && result.uncertainty.length > 0) out.uncertainty = result.uncertainty;
              if (result.degraded) {
                out.degraded = true;
                if (result.requestedSource) out.requestedSource = String(result.requestedSource);
                if (result.actualSource) out.actualSource = String(result.actualSource);
                if (result.warning) out.warning = String(result.warning);
              }
              return out;
            });
          },
          finalizeContent(exec, result) {
            // render 已直接返回 block 数组；这里保留为幂等兜底
            const text = result.content;
            return typeof text === "string" && text.length > 0 ? [{ type: "text", text }] : undefined;
          },
        })
      );
      return () => {
        dispose();
      };
    } });
  });

  // 视频搜索工具：Bing Videos / DuckDuckGo Videos（免 key 抓取，失败互相回退）
  ctx.inject(["tools"], (sctx) => {
    localizedEffect(sctx, {
      label: "free-search: video search tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("video_search"),
      getStateKey: toolboxKey,
      register: (lang) => {
      const dispose = toolbox.register(sctx,
        defineTool({
          name: "video_search",
          description: toolDescription(lang, "video_search"),
          parameters: {
            query: { type: "string", description: toolParam(lang, "video_search", "query") },
            source: {
              type: "string",
              description: toolParam(lang, "video_search", "source"),
            },
            maxResults: { type: "number", description: toolParam(lang, "video_search", "maxResults") },
          },
          output: {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                provider: { type: "string" },
                sources: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      url: { type: "string" },
                      title: { type: "string" },
                      snippet: { type: "string" },
                    },
                  },
                },
              },
            },
            render(args, value) {
              const lines = value.sources.map((s) => `- [${s.title ?? s.url}](${s.url})${s.snippet ? ` - ${s.snippet}` : ""}`);
              return [{ type: "text", text: `Video search (${value.provider}):\n${wrapUntrustedBlock(lines.join("\n") || "No results found.")}` }];
            },
          },
          async execute(args) {
            return activityScoped({ query: args?.query, engine: (res) => res?.provider, mode: "video" }, async () => {
              const limit = Math.min(args.maxResults ?? 5, 10);
              const requested = typeof args.source === "string" ? args.source.toLowerCase() : "";
              const order = requested === "bing" ? ["bing"] : requested === "ddg" ? ["ddg"] : ["bing", "ddg"];
              const cfg = current();
              const collected = [];
              const used = [];
              let firstError = null;
              for (const source of order) {
                try {
                  const r =
                    source === "bing"
                      ? await searchBingVideos(args.query, limit, cfg, undefined)
                      : await searchDdgVideos(args.query, limit, undefined);
                  if ((r.sources ?? []).length > 0) used.push(source);
                  for (const s of r.sources ?? []) collected.push(s);
                  if (collected.length >= limit) break;
                } catch (error) {
                  firstError = firstError ?? error;
                }
              }
              const out = [];
              const seen = new Set();
              for (const s of collected) {
                if (!s.url || seen.has(s.url)) continue;
                seen.add(s.url);
                const item = { url: String(s.url) };
                if (s.title) item.title = String(s.title);
                if (s.snippet) item.snippet = String(s.snippet);
                out.push(item);
                if (out.length >= limit) break;
              }
              if (out.length === 0) throw new Error(`video search failed: ${firstError?.message ?? "no results"}`);
              return { provider: used.join("+") || "video", sources: out };
            });
          },
          finalizeContent(exec, result) {
            const text = result.content;
            return typeof text === "string" && text.length > 0 ? [{ type: "text", text }] : undefined;
          },
        })
      );
      return () => {
        dispose();
      };
    } });
  });

  // 天气工具：Open-Meteo（geocoding + forecast，免 key）；天气走专用工具而不是搜索引擎，避免偶发空结果。
  ctx.inject(["tools"], (sctx) => {
    localizedEffect(sctx, {
      label: "free-search: weather tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("weather"),
      getStateKey: toolboxKey,
      register: (lang) => {
      const dispose = toolbox.register(sctx,
        defineTool({
          name: "weather",
          description: toolDescription(lang, "weather"),
          parameters: {
            location: { type: "string", description: toolParam(lang, "weather", "location") },
            days: { type: "number", description: toolParam(lang, "weather", "days") },
          },
          output: {
            schema: WEATHER_OUTPUT_SCHEMA,
            render(args, value) {
              // 正文 zh / en / ja 三套（其它语言回退 en），与 fetchWeather 生成的天气描述同一语言
              return [{ type: "text", text: wrapUntrustedBlock(formatWeather(value, configLanguage(current()))) }];
            },
          },
          async execute(args) {
            // 天气正文 zh/en/ja（其它回退 en，见 textLanguage），地理编码用真实搜索语言（ja 就查日文地名）。
            const lang = searchLanguage(configLanguage(current()));
            const location = String(args.location ?? "").trim();
            if (!location) throw new Error("weather: location is required");
            return sanitizeWeatherResult(await fetchWeather(location, args.days, lang, undefined));
          },
          finalizeContent(exec, result) {
            const text = result.content;
            return typeof text === "string" && text.length > 0 ? [{ type: "text", text }] : undefined;
          },
        })
      );
      return () => {
        dispose();
      };
    } });
  });

  // 本地文件搜索工具：只读、不联网，按关键词或正则搜索指定目录下的文本文件。
  // 自动跳过隐藏/依赖/敏感/二进制/超大文件，结果留在本机。
  ctx.inject(["tools"], (sctx) => {
    localizedEffect(sctx, {
      label: "free-search: local file search tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("file_search"),
      getStateKey: toolboxKey,
      register: (lang) => {
        const dispose = toolbox.register(sctx,
          defineTool({
            name: "file_search",
            description: toolDescription(lang, "file_search"),
            parameters: {
              query: { type: "string", description: toolParam(lang, "file_search", "query") },
              path: { type: "string", description: toolParam(lang, "file_search", "path") },
              glob: { type: "string", description: toolParam(lang, "file_search", "glob") },
              regex: { type: "boolean", description: toolParam(lang, "file_search", "regex") },
              caseSensitive: { type: "boolean", description: toolParam(lang, "file_search", "caseSensitive") },
              maxResults: { type: "number", description: toolParam(lang, "file_search", "maxResults") },
              contextLines: { type: "number", description: toolParam(lang, "file_search", "contextLines") },
            },
            output: {
              schema: LOCAL_FILE_SEARCH_OUTPUT_SCHEMA,
              render(_args, value) {
                return [{ type: "text", text: wrapUntrustedBlock(formatLocalFileResults(value)) }];
              },
            },
            async execute(args, exec) {
              return await searchLocalFiles({ ...args, signal: exec?.signal });
            },
            finalizeContent(exec, result) {
              const text = result.content;
              return typeof text === "string" && text.length > 0 ? [{ type: "text", text }] : undefined;
            },
          })
        );
        return () => {
          if (typeof dispose === "function") dispose();
        };
      },
    });
  });

  // 高级搜索工具：支持时间过滤（time_range）和指定引擎（engine）。
  // 走与 web_search 相同的统一回退链，但允许 agent 显式请求"最近 N 天"的结果。
  ctx.inject(["tools"], (sctx) => {
    localizedEffect(sctx, {
      label: "free-search: advanced search tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("advanced_search"),
      getKey: () => engineIdsPrompt(current()),
      register: (lang) => {
      const dispose = sctx.tools.register(
        defineTool({
          name: "advanced_search",
          description: toolDescription(lang, "advanced_search"),
          parameters: {
            query: {
              type: "string",
              description: toolParam(lang, "advanced_search", "query"),
            },
            maxResults: {
              type: "number",
              description: toolParam(lang, "advanced_search", "maxResults"),
            },
            timeRange: {
              type: "string",
              description: toolParam(lang, "advanced_search", "timeRange"),
            },
            engine: {
              type: "string",
              description: toolParam(lang, "advanced_search", "engine", { ids: engineIdsPrompt(current()) }),
            },
          },
          output: {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                provider: { type: "string" },
                content: { type: "string" },
                sources: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      url: { type: "string" },
                      title: { type: "string" },
                      snippet: { type: "string" },
                      publishedAt: { type: "string" },
                      // #165：deepseek-tools 的官方质量信号（未提供时省略）。
                      score: { type: "number" },
                      authority: { type: "number" },
                      source_tier: { type: "string" },
                    },
                  },
                },
                meta: UNCERTAINTY_SCHEMA,
              },
            },
            render(args, value) {
              const lines = value.sources.map((s, i) => `- [${s.title ?? s.url}](${s.url})${qualitySuffix(s)}${s.snippet ? ` - ${s.snippet}` : ""}${s.publishedAt ? ` (${s.publishedAt})` : ""}`);
              const note = stripEvidenceSummary(value.content);
              // 空结果时区分「真的没搜到」与「引擎出错」：有 note（失败原因等）就展示，而不是谎报 No results
              const body = lines.length > 0 ? `${lines.join("\n")}${note ? `\n\n${note}` : ""}` : note || "No results found.";
              const uncertainty = value.meta?.uncertainty;
              const confidence =
                uncertainty && uncertainty.level !== "high"
                  ? `\n\nConfidence: ${uncertainty.level}${Array.isArray(uncertainty.notes) && uncertainty.notes.length > 0 ? ` — ${uncertainty.notes.join("; ")}` : ""}`
                  : "";
              const quality = value.meta?.quality;
              const qualityNote =
                quality && quality.level === "low"
                  ? `\n\nResult quality: low${Array.isArray(quality.reasons) && quality.reasons.length > 0 ? ` — ${quality.reasons.join("; ")}` : ""}`
                  : "";
              const evidenceSummary = evidenceSummaryFor({ query: args.query, sources: value.sources, quality: value.meta?.quality });
              const evidenceNote = evidenceSummary ? `\n\n${evidenceSummary}` : "";
              return [{ type: "text", text: `Search (${value.provider}${args.timeRange ? `, timeRange=${args.timeRange}` : ""}):\n${wrapUntrustedBlock(body)}${confidence}${qualityNote}${evidenceNote}` }];
            },
          },
          async execute(args, exec) {
            if (!args.query || !String(args.query).trim()) throw new Error("query is required");
            const request = {
              query: args.query,
              maxResults: Math.min(args.maxResults ?? 5, 10),
            };
            if (parseTimeRange(args.timeRange) !== undefined) request.timeRange = args.timeRange;
            // engine 指定时：仅当该引擎可用才优先（仍走回退链，失败自动换引擎）
            if (args.engine && (isKnownEngine(args.engine) || args.engine === "auto" || args.engine === "multi")) request.engine = args.engine;
            const startedAt = Date.now();
            const result = await provider.search(request, exec?.signal);
            // lossless JSON 不允许 undefined 字段：按存在的值构造对象，缺字段直接省略
            return {
              provider: result.provider || result._provider || autoDefaultProvider,
              content: typeof result.content === "string" ? result.content : "",
              sources: (result.sources ?? []).map((s) => {
                const source = {};
                if (s.url !== undefined && s.url !== null && s.url !== "") source.url = s.url;
                if (s.title !== undefined && s.title !== null && s.title !== "") source.title = String(s.title);
                if (s.snippet !== undefined && s.snippet !== null && s.snippet !== "") source.snippet = String(s.snippet);
                if (s.publishedAt !== undefined && s.publishedAt !== null && s.publishedAt !== "") {
                  source.publishedAt = String(s.publishedAt);
                }
                if (typeof s.score === "number" && Number.isFinite(s.score)) source.score = s.score;
                if (typeof s.authority === "number" && Number.isFinite(s.authority)) source.authority = s.authority;
                source.source_tier = classifySourceTier(s.url, s.source_tier);
                return source;
              }),
              meta: buildToolSearchMeta(result, {
                query: args.query,
                startedAt,
                timeRange: request.timeRange,
                promptLanguage: current().promptLanguage,
              }),
            };
          },
          finalizeContent(exec, result) {
            // render 已直接返回 block 数组；这里保留为幂等兜底
            const text = result.content;
            return typeof text === "string" && text.length > 0 ? [{ type: "text", text }] : undefined;
          },
        })
      );
      return () => {
        dispose();
      };
    } });
  });

  // 多源并发合并搜索工具：并发请求多个引擎并交叉合并去重
  ctx.inject(["tools"], (sctx) => {
    localizedEffect(sctx, {
      label: "free-search: multi search tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("multi_search"),
      getKey: () => String(normalizeMultiMaxResults(current().multiMaxResults)),
      getStateKey: toolboxKey,
      register: (lang) => {
      const dispose = toolbox.register(sctx,
        defineTool({
          name: "multi_search",
          description: toolDescription(lang, "multi_search"),
          parameters: {
            query: {
              type: "string",
              description: toolParam(lang, "multi_search", "query"),
            },
            maxResults: {
              type: "number",
              description: toolParam(lang, "multi_search", "maxResults", {
                limit: normalizeMultiMaxResults(current().multiMaxResults),
              }),
            },
            engines: {
              type: "array",
              description: toolParam(lang, "multi_search", "engines"),
              items: { type: "string" },
            },
          },
          output: {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                provider: { type: "string" },
                content: { type: "string" },
                sources: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      url: { type: "string" },
                      title: { type: "string" },
                      snippet: { type: "string" },
                      publishedAt: { type: "string" },
                      score: { type: "number" },
                      authority: { type: "number" },
                      source_tier: { type: "string" },
                      consensus: { type: "string" },
                      corroboration: { type: "number" },
                      seenIn: {
                        type: "array",
                        items: { type: "string" },
                      },
                    },
                  },
                },
                meta: UNCERTAINTY_SCHEMA,
              },
            },
            render(args, value) {
              const lines = value.sources.map((s) => {
                const seenStr = Array.isArray(s.seenIn) && s.seenIn.length > 0 ? ` [seen in: ${s.seenIn.join(", ")}]` : "";
                const consensusStr = s.consensus === "consensus"
                  ? ` [consensus ×${s.corroboration ?? s.seenIn?.length ?? 2}]`
                  : s.consensus === "single" ? " [single-source]" : "";
                return `- [${s.title ?? s.url}](${s.url})${seenStr}${consensusStr}${qualitySuffix(s)}${s.snippet ? ` - ${s.snippet}` : ""}${s.publishedAt ? ` (${s.publishedAt})` : ""}`;
              });
              const note = stripEvidenceSummary(value.content);
              // 空结果时区分「真的没搜到」与「引擎出错」：有 note（失败原因等）就展示，而不是谎报 No results
              const body = lines.length > 0 ? `${lines.join("\n")}${note ? `\n\n${note}` : ""}` : note || "No results found.";
              const uncertainty = value.meta?.uncertainty;
              const confidence =
                uncertainty && uncertainty.level !== "high"
                  ? `\n\nConfidence: ${uncertainty.level}${Array.isArray(uncertainty.notes) && uncertainty.notes.length > 0 ? ` — ${uncertainty.notes.join("; ")}` : ""}`
                  : "";
              const quality = value.meta?.quality;
              const qualityNote =
                quality && quality.level === "low"
                  ? `\n\nResult quality: low${Array.isArray(quality.reasons) && quality.reasons.length > 0 ? ` — ${quality.reasons.join("; ")}` : ""}`
                  : "";
              const evidenceSummary = evidenceSummaryFor({ query: args.query, sources: value.sources, quality: value.meta?.quality });
              const evidenceNote = evidenceSummary ? `\n\n${evidenceSummary}` : "";
              return [{ type: "text", text: `Multi-Search (${value.provider}):\n${wrapUntrustedBlock(body)}${confidence}${qualityNote}${evidenceNote}` }];
            },
          },
          async execute(args, exec) {
            const startedAt = Date.now();
            const result = await runMultiSearch({
              query: args.query,
              maxResults: args.maxResults,
              engines: args.engines,
              signal: exec?.signal,
            });
            // runMultiSearch is shared with the default Multi Search web_search mode,
            // where SearchProvider may use `truncated`. The tool schema is strict
            // (additionalProperties: false), so expose only declared tool fields here.
            // 不能展开 `result`：它通过可枚举 Symbol 携带内部搜索追踪，
            // 对象展开会把该 Symbol 复制进工具输出，宿主会以非无损 JSON 拒绝（#235）。
            return {
              provider: result.provider,
              content: result.content,
              sources: annotateSourceTiers(result.sources),
              meta: buildToolSearchMeta(result, { query: args.query, startedAt, promptLanguage: current().promptLanguage }),
            };
          },
          finalizeContent(exec, result) {
            const text = result.content;
            return typeof text === "string" && text.length > 0 ? [{ type: "text", text }] : undefined;
          },
        })
      );
      return () => {
        dispose();
      };
    } });
  });

  // 图片搜索工具（DeepSeek Search API）：以图搜图 / 局部框选 / 以文搜图。
  // 与 deepseek-tools 引擎共用端点 /v1/tools/search 和同一把 key；请求体靠 type
  // 区分（有 image → image_to_image，只有 query → text_to_image）。按成功请求计费。
  ctx.inject(["tools"], (sctx) => {
    localizedEffect(sctx, {
      label: "free-search: image search tool",
      ns: FREE_SEARCH_NS,
      getLang: () => toolLanguageOf(current()),
      getEnabled: () => toolEnabled("image_search"),
      getStateKey: toolboxKey,
      register: (lang) => {
      const dispose = toolbox.register(sctx,
        defineTool({
          name: "image_search",
          description: toolDescription(lang, "image_search"),
          parameters: {
            engine: {
              type: "string",
              enum: ["auto", "deepseek-image", "google-vision", "google-lens", "saucenao", "iqdb", "baidu-shitu", "tracemoe"],
              description: toolParam(lang, "image_search", "engine"),
            },
            image: { type: "string", description: toolParam(lang, "image_search", "image") },
            query: { type: "string", description: toolParam(lang, "image_search", "query") },
            region: {
              type: "object",
              description: toolParam(lang, "image_search", "region"),
              properties: {
                x_min: { type: "number" },
                y_min: { type: "number" },
                x_max: { type: "number" },
                y_max: { type: "number" },
              },
              additionalProperties: false,
            },
            count: { type: "number", description: toolParam(lang, "image_search", "count") },
            need_content: { type: "boolean", description: toolParam(lang, "image_search", "need_content") },
          },
          output: {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                provider: { type: "string" },
                type: { type: "string" },
                content: { type: "string" },
                sources: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      url: { type: "string" },
                      title: { type: "string" },
                      snippet: { type: "string" },
                      site: { type: "string" },
                      publishedAt: { type: "string" },
                      score: { type: "number" },
                      authority: { type: "number" },
                      imageUrl: { type: "string" },
                      thumbnailUrl: { type: "string" },
                      imageOriginUrl: { type: "string" },
                      imageAlt: { type: "string" },
                      content: {
                        type: "array",
                        items: {
                          type: "object",
                          additionalProperties: false,
                          properties: {
                            type: { type: "string" },
                            text: { type: "string" },
                            imageUrl: { type: "string" },
                            imageAlt: { type: "string" },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            render(args, value) {
              const bodyText = formatImageSearchBody(value);
              const note = value.content ? String(value.content).trim() : "";
              const body = bodyText.length > 0 ? `${bodyText}${note ? `\n\n${note}` : ""}` : note || "No results found.";
              return [{ type: "text", text: `Image search (${value.provider}):\n${wrapUntrustedBlock(body)}` }];
            },
          },
          async execute(args, exec) {
            const key =
              (await resolveApiKey("DEEPSEEK_TOOLS_API_KEY", "deepseekToolsApiKey")) ||
              (await resolveApiKey("DEEPSEEK_API_KEY", "deepseekApiKey"));
            const saucenaoKey = await resolveApiKey("SAUCENAO_API_KEY", "saucenaoApiKey");
            const googleVisionKey = await resolveApiKey("GOOGLE_VISION_API_KEY", "googleVisionApiKey");
            const serpapiKey = await resolveApiKey("SERPAPI_API_KEY", "serpapiApiKey");
            // 没有 key 不在这里抛：auto 模式下纯以图搜图会走 IQDB / 百度识图免 key 兜底，
            // 需要 key 的情况由 runImageSearch 给出明确报错（含计费说明）。
            return activityScoped(
              {
                query: args?.query ?? (args?.image ? "[image]" : ""),
                engine: (result) => result?.provider ?? "deepseek-image",
                mode: "image",
              },
              () =>
                runImageSearch({
                  engine: args?.engine,
                  image: args?.image,
                  query: args?.query,
                  region: args?.region,
                  count: args?.count,
                  needContent: args?.need_content,
                  apiKey: key,
                  baseUrl: current().deepseekToolsBaseUrl,
                  saucenaoApiKey: saucenaoKey,
                  googleVisionApiKey: googleVisionKey,
                  serpapiApiKey: serpapiKey,
                  allowedCidrs: current().allowFakeIpCidrs ?? [],
                  signal: exec?.signal,
                }),
            );
          },
          finalizeContent(exec, result) {
            const text = result.content;
            return typeof text === "string" && text.length > 0 ? [{ type: "text", text }] : undefined;
          },
        })
      );
      return () => {
        dispose();
      };
    } });
  });

  // 一次性研究工具（#59）：多引擎路由搜索 + 分层抓取正文 + 重排选窗 + Markdown 证据包。
  // escalationEngines：质量升级池配置 getter（volatile 配置运行期可变，逐次解析）。
  registerResearchTool(ctx, { provider, resolveApiKey, wrapUntrustedBlock, escalationEngines: () => current().escalationEngines, getConfig: current, allowedCidrs: () => current().allowFakeIpCidrs ?? [], ns: FREE_SEARCH_NS, isToolDisabled: (id) => !toolEnabled(id), registerTool: toolbox.register });

  // Optional deep research: keep `lib/deep_research.js` intact for future use,
  // but do not register the `deep_research` tool for now so research runs
  // visibly inside the `deep-research` preset instead of outsourcing to a
  // hidden background session.
  const deepResearchPreset = registerDeepResearchPreset(ctx, {
    getProviders: () => researchState.providers,
    getConfig: current,
    ns: FREE_SEARCH_NS,
    logger,
  });
  refreshDeepResearchPreset = deepResearchPreset.refresh;

  // 垂直领域源直查：domain_search 工具 + 免 key 领域引擎注册表。
  registerDomainSearchTool(ctx, {
    wrapUntrustedBlock,
    getConfig: current,
    ns: FREE_SEARCH_NS,
    isToolDisabled: (id) => !toolEnabled(id),
    registerTool: toolbox.register,
    // #208: credential center > settings/config > env, resolved per request.
    resolveCredential: async (engine) => {
      const ref = DOMAIN_CREDENTIALS[engine];
      return ref ? await resolveApiKey(ref.env, ref.settings) : "";
    },
  });

  // 开放获取全文：解析 DOI/URL/query，抓 HTML/XML 正文；PDF 只回链接。
  registerScholarFulltextTool(ctx, {
    wrapUntrustedBlock,
    getConfig: current,
    ns: FREE_SEARCH_NS,
    isToolDisabled: (id) => !toolEnabled(id),
    registerTool: toolbox.register,
    allowedCidrs: () => current().allowFakeIpCidrs ?? [],
    resolveOpenAlexKey: () => resolveApiKey("OPENALEX_API_KEY", "openalexApiKey"),
    fetchText: async (url, signal) => {
      const result = await fetchProvider.fetch({ url }, signal);
      return {
        text: result?.body?.kind === "text" ? result.body.content : "",
        url: result?.url ?? url,
        statusCode: result?.statusCode ?? 0,
      };
    },
  });

  // 引用关系：DOI/query → references + citations，OpenAlex 优先。
  registerScholarCitationsTool(ctx, {
    wrapUntrustedBlock,
    getConfig: current,
    ns: FREE_SEARCH_NS,
    isToolDisabled: (id) => !toolEnabled(id),
    registerTool: toolbox.register,
    resolveS2Key: () => resolveApiKey("SEMANTIC_SCHOLAR_API_KEY", "semanticScholarApiKey"),
  });

  // 失败后的 Parallel 兜底：ask 模式下绝不自动发送，由模型先调用
  // ask_user_question 取得用户同意，再调用 parallel_fetch。
  registerParallelFetchTool(ctx, {
    wrapUntrustedBlock,
    getConfig: current,
    ns: FREE_SEARCH_NS,
    isToolDisabled: (id) => !toolEnabled(id),
    allowedCidrs: () => current().allowFakeIpCidrs ?? [],
    blockedDomains: () => current().blockedDomains ?? [],
    isParallelEnabled: () => effectiveAllowedEngines(current()).includes("parallel"),
    engineAccessPolicy: () => current().engineAccessPolicy?.parallel ?? "",
  });

  // The toolbox tool: one extra_search reaches every boxed tool. Its schema
  // depends only on the enabled modes.
  ctx.inject(["tools"], (sctx) => {
    const modes = () => toolboxModes(normalizeDisabledTools(current().disabledTools));
    localizedEffect(sctx, {
      label: "free-search: extra_search toolbox tool",
      ns: FREE_SEARCH_NS,
      getLang: () => "en",
      getEnabled: () => current().toolbox === true && modes().length > 0,
      getKey: () => modes().join(","),
      register: () => sctx.tools.register(defineExtraSearch({ modes: modes(), lookup: toolbox.get })),
    });
  });

  // 给 agent 注入精简、动态的搜索能力说明。禁用引擎不会出现在提示词中。
  ctx.inject(["systemPrompt"], (sctx) => {
    let disposeSection = null;
    let lastInjected = "";
    refreshPrompt = () => {
      const cfg = current();
      // #102：三段拼起来就是注入内容；拼装出错要报出来，不能静默少一段。
      let injected = "";
      try {
        injected = composeInjectedPrompt(cfg);
      } catch (error) {
        logger.warn(`free-search: could not build the prompt section (${error instanceof Error ? error.message : String(error)})`);
        return;
      }
      // 内容未变时不注销重挂，避免非提示词设置变更引发无意义的提示段抖动。
      if (injected === lastInjected && (disposeSection !== null || injected === "")) return;
      if (disposeSection) { disposeSection(); disposeSection = null; }
      lastInjected = injected;
      if (!injected) return;
      disposeSection = sctx.systemPrompt.section({ name: "free-search:engines", order: 500, text: injected });
    };
    sctx.effect(() => {
      refreshPrompt();
      return () => {
        lastInjected = "";
        if (disposeSection) disposeSection();
        disposeSection = null;
      };
    }, "free-search: dynamic compact engine prompt");
  });
}

export { degoogSearchUrl } from "../../lib/engines/degoog.js";

export {
  isFirecrawlKeylessRefusal,
  isFirecrawlKeylessBlocked,
  splitApiKeys,
  markFirecrawlKeylessBlocked,
  acceptLanguageFor,
  setActiveAcceptLanguage,
  searchLanguage,
  configLanguage,
  outputLanguage,
  setActiveOutputLanguage,
  getActiveOutputLanguage,
} from "../../lib/engines/shared.js";

export {
  ALL_ENGINES,
  isBridgeRequestAllowed,
  isKnownEngine,
  activeProfileDir,
  externalEngineStatus,
  EXPLICIT_ONLY_ENGINES,
  assertSchemasterySupportsVolatile,
  COOLDOWN_SESSION_MS,
  engineCooldowns,
  classifyFailure,
  FAILURE_CLASSES,
  DEFAULT_FALLBACK_ON,
  normalizeFallbackOn,
  DEFAULT_FALLBACK_ORDER,
  enabledEngines,
  hasCustomFallbackOrder,
  normalizeDisabledEngines,
  normalizeAllowedEngines,
  normalizeLanguagePool,
  languagePool,
  normalizePoolPolicy,
  POOL_POLICIES,
  normalizeMultiMaxResults,
  multiResultLimit,
  MULTI_RESULTS_MAX,
  cleanSnippet,
  compareVersions,
  detectInstallMode,
  fetchLatestVersion,
  effectiveDisabledEngines,
  normalizeFallbackOrder,
  buildCacheKey,
  ANYSEARCH_URL,
  BING_URL,
  ZHIPU_URL,
  Config,
  DDG_HTML_URL,
  DDG_LITE_URL,
  EXA_MCP_URL,
  FIRECRAWL_URL,
  KEYLESS_ENGINES,
  KEY_REQUIRED_ENGINES,
  OPTIONAL_KEY_ENGINES,
  SETUP_REQUIRED_ENGINES,
  ENGINE_CAPABILITIES,
  FREE_SEARCH_NS,
  KEENABLE_MCP_URL,
  KEENABLE_URL,
  PARALLEL_URL,
  PLATFORMS,
  SEARXNG_INSTANCES,
  TAVILY_URL,
  TIME_ENGINES,
  TIME_RANGES,
  apply,
  approximateTimeRange,
  formatKeenableRelative,
  inject,
  name,
  parseTimeRange,
  routeEngines,
  searchAnysearch,
  searchDoubao,
  searchBing,
  searchZhipu,
  searchZhipuCoding,
  searchKimiGlobal,
  searchStepfun,
  searchStepfunPlan,
  searchMinimaxPlan,
  searchBilibili,
  searchDeepSeekOfficial,
  searchDeepSeekTools,
  searchDdgHtml,
  searchDdgLite,
  searchExa,
  searchExaMCP,
  searchFirecrawl,
  searchGithub,
  searchHackerNews,
  searchKeenable,
  searchKeenableMCP,
  searchKeenableREST,
  searchNpm,
  searchParallel,
  searchPerplexity,
  searchPlatform,
  searchReddit,
  searchSearxng,
  searchSerpbase,
  searchSerply,
  searchSearchApi,
  searchGoogle,
  searchYoucom,
  resolveYoucomApiKey,
  YOUCOM_FREE_URL,
  YOUCOM_URL,
  searchZhihuGlobal,
  searchZhihuSite,
  ZHIHU_MCP_URL,
  searchStackOverflow,
  searchTavily,
  searchV2ex,
  searchWikipedia,
  searchBingVideos,
  searchDdgVideos,
  searchYoutube,
  searchVimeo,
  xSearchPrompt,
  grokItemsFromStdout,
  parseGrokResponse,
  isInProgressPlaceholder,
  resolveGrokCommand,
  probeGrokStatus,
  xSourcesFromItems,
  stripBoundaryTags,
  stripZhihuTracking,
  wrapUntrustedBlock,
};

export { assessUncertainty, currentAutoDefaultProvider, resolveAutoDefaultProvider } from "./uncertainty.js";
export { isKeyRotationCandidate, normalizeDisabledTools, pickKeyFromRing, setExternalEngines, externalEngineIdsForTest, DEFAULT_ALLOWED_ENGINES, effectiveActivityPersist, effectiveFetchProxy } from "./config.js";
export { advertisedHostOf, bridgeAuthRejection } from "./bridge.js";
export { TOOL_IDS, composeInjectedPrompt, buildBuiltinPromptBlocks } from "./prompt.js";
