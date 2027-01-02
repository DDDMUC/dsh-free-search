// Server module (config); edit here and run `npm run build`.
import z from "@deepseek-ai/schemastery";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { selectEngines, planCandidates, planTopUp, resolveMinSources, describeTarget, credentialRequirement, partitionByCredentials, rankMergedResults, domainOf, REQUIRED_CREDENTIALS , normalizeSearchProfile, profileAppliesTo, profileWantsMulti, effectiveMaxEngines, effectiveSearchBudgetMs } from "../../lib/multi_policy.js";
import { MULTI_RESULTS_DEFAULT, MULTI_RESULTS_MAX, normalizeMultiMaxResults } from "../../lib/search_tiers.js";
import { ALL_ENGINES, KEYLESS_ENGINES, KEY_REQUIRED_ENGINES, OPTIONAL_KEY_ENGINES, SETUP_REQUIRED_ENGINES, ENGINE_CAPABILITIES, TIME_ENGINES, EXPLICIT_ONLY_ENGINES, DEFAULT_FALLBACK_ORDER, FALLBACK_CATALOG, DEFAULT_CHAIN_ENABLED, DEFAULT_ALLOWED_ENGINES, DEFAULT_ZH_POOL, DEFAULT_EN_POOL, fallbackCatalogWith } from "../../lib/engine_meta.js";
import { createCooldownStore, cooldownDelayFor, isRegionLocked, keyCooldownId, DEFAULT_QUOTA_COOLDOWN_MS, SESSION, SHORT_COOLDOWN_MS } from "../../lib/cooldown.js";
import { stripLoneSurrogates, truncateText, sanitizeSource, sanitizeSources, sanitizeSearchResult, sanitizeError } from "../../lib/safe_text.js";
import { classifyIntent, preferForIntent } from "../../lib/intent.js";
import { searchYoucom, resolveYoucomApiKey } from "../../lib/engines/you.js";
import { PACKAGE_VERSION } from "../../lib/package_version.js";
import { fetchPackageLatestVersion } from "../../lib/npm_version.js";
import { normalizeCustomPools, customPoolMatches } from "../../lib/language_pools.js";

// rc.1: settings moved into the profile-owned plugin Config. The namespace is the
// composition entry id (the `web-search-free` row the bundle's cordis.patch.yml
// declares), not the old `$DSH_HOME/settings.yaml` section name.
const FREE_SEARCH_NS = "web-search-free";
const BRIDGE_PREFIX = "/api/dsh-free-search-settings";
// apply() 重入保护：见 apply 顶部的注释。
const appliedContexts = new WeakSet();
// 同一条接管/冲突日志在一个进程里只打一次：rc.2 的启动重入会把同样的 warn 刷到 65ms 一条，
// 日志噪音会盖住真正的问题（#82）。
const loggedOnce = new Set();
const logOnce = (log, level, message) => {
  if (loggedOnce.has(message)) return;
  loggedOnce.add(message);
  const sink = level === "warn" ? log?.warn : log?.info;
  if (typeof sink === "function") sink.call(log, message);
};
// 引擎清单位于 lib/engine_meta.js（添加引擎先改那里）。免凭据能力叫 keyless，
// 与「费用」是两件事：KEYLESS_ENGINES 里有需要自建实例（degoog）和本机 CLI（agy）的。

// #94: one shared id list for every tool schema; per-engine sentences stay in code/docs.
//
// Only the ENABLED engines are listed. The schema is what the model reads, and a
// 46-id list costs tokens on every request whether or not the user enabled them.
// Note this is a discoverability choice, not an access rule: an unchecked engine
// still runs when named explicitly (web_search engine=…, free_search_test
// engines=[…]), so the list must be rebuilt whenever the allowlist changes -
// hence getKey() on the two tools below.
const engineIdsPrompt = (cfg) =>
  enabledEngines(
    cfg.disabledEngines ?? [],
    cfg.fallbackOrder ?? [],
    cfg.allowedEngines ?? [],
    cfg.chainEnabled ?? [],
  ).join(", ");

// ---- Failure-aware fallback (issue #36) ----
// Not every failure means the same thing. quota/auth are terminal for the process (the
// engine cannot succeed again without user action), so they take a session-long cooldown;
// bot-wall backs off for a while; transient is retried once on the same engine before
// advancing; invalid-response is our own/upstream schema change and is surfaced as such.
const COOLDOWN_SESSION_MS = SESSION;
const BOT_WALL_COOLDOWN_MS = SHORT_COOLDOWN_MS;
// Cooldowns live in a store: per engine and per API key, persisted to the DSH
// home so a restart does not retry a spent key, and honouring reset times that
// the upstream message names.
const cooldowns = createCooldownStore({ statePath: path.join(dshHomeDir(), "free-search-cooldowns.json") });
const engineCooldowns = cooldowns; // kept for callers that reset state in tests

// fallbackOn: the set of failure classes that are acceptable reasons to advance to the
// next engine. A class absent from this list aborts the search and surfaces that engine's
// error instead of silently falling back (default: every class, i.e. always fall back).
const FAILURE_CLASSES = ["quota", "auth", "bot-wall", "transient", "invalid-response", "unknown"];
const DEFAULT_FALLBACK_ON = [...FAILURE_CLASSES];
const normalizeFallbackOn = (value) => {
  if (!Array.isArray(value)) return [...DEFAULT_FALLBACK_ON];
  return [...new Set(value.filter((cls) => FAILURE_CLASSES.includes(cls)))];
};

const isCoolingDown = (engine) => cooldowns.isCooling(engine);
const clearCooldown = (engine) => cooldowns.clear(engine);
const setCooldown = (engine, ms, reason = "", cls = "") => cooldowns.set(engine, ms, { reason, cls });
const applyFailureCooldown = (engine, cls, rateLimited = false, message = "") => {
  const delay = cooldownDelayFor(cls, message) ?? (rateLimited ? SHORT_COOLDOWN_MS : null);
  if (delay === null) return null;
  return setCooldown(engine, delay, message, cls);
};

// #96: 取下一把 key 并推进游标；peek=true 只探测存在性，不消耗轮询位置。
// #96: 单 key 触发 429/限流时也允许换下一把（同一池里的 key 通常有独立配额）。
function isKeyRotationCandidate(error) {
  const failure = classifyFailure(error);
  return failure.class === "auth" || failure.class === "quota" || Boolean(failure.rateLimited);
}

// #102: tool ids the user switched off (unknown ids are ignored on purpose).
function normalizeDisabledTools(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((id) => String(id ?? '').trim()).filter(Boolean))];
}

function pickKeyFromRing(ring, peek = false, skip = null) {
  const keys = Array.isArray(ring?.keys) ? ring.keys : [];
  if (keys.length === 0) return "";
  const index = Number(ring.index) || 0;
  for (let i = 0; i < keys.length; i += 1) {
    const at = (index + i) % keys.length;
    const key = keys[at] ?? "";
    if (skip !== null && skip(key)) continue;
    if (!peek && keys.length > 1) ring.index = (at + 1) % keys.length;
    return key;
  }
  return "";
}

const classifyFailure = (error) => {
  const message = error instanceof Error ? error.message : String(error);
  const m = message.toLowerCase();
  const rateLimited = /\b429\b|rate limit|too many requests|overloaded|slow down/.test(m);
  // DSH-FS-YANDEX-RATELIMIT: a per-second rate quota (Yandex 429
  // "webSearchRequestsPerSecond.rate ... allowed 1 requests") is a short retry,
  // not a spent monthly quota; keep it out of the "quota" class below.
  if (/requests?per[_ ]?second|per second|\brps\b|rate quota limit/.test(m)) {
    return { class: "transient", message, rateLimited: true };
  }
  // #96: 配额耗尽优先于 429——部分上游日额度用尽时返回 429 + "quota exceeded"（如百度千帆）
  // Tavily reports a spent plan allowance as HTTP 432 ("This request exceeds your
  // plan's set usage limit"), not 429/quota. Without this it falls into "unknown"
  // and the exhausted key is never cooled. DSH-FS-TAVILY-432.
  if (/no_more_credits|quota\/billing|quota exceeded|out of quota|free quota exhausted|daily free quota|quota[^.\n]{0,64}exceed|insufficient (credits|balance|quota)|\bbudget\b|\b402\b|payment required|\b432\b|exceeds? (?:your |the )?plan(?:'s)?(?:\s+set)?\s+usage limit|plan usage limit|usage limit (?:exceeded|reached)/.test(m)) {
    return { class: "quota", message };
  }
  if (/api key is invalid|invalid api key|key is invalid|invalid.*key.*\(http (401|403)\)|unauthorized|\b401\b|\b403\b|not configured|requires [a-z0-9_]+_api_key/.test(m)) {
    return { class: "auth", message };
  }
  if (/anti-bot|captcha|unusual traffic|robot check|rate-limited right now|bot wall|bot-wall/.test(m)) {
    return { class: "bot-wall", message };
  }
  if (rateLimited || /http 5\d\d|timeout|timed out|aborted|abort|fetch failed|econn|network|socket/.test(m)) {
    return { class: "transient", message, rateLimited };
  }
  if (/invalid json|unexpected|parse|empty response|returned 0 results|schema|missing .*field|malformed/.test(m)) {
    return { class: "invalid-response", message };
  }
  return { class: "unknown", message };
};

const FAILURE_CLASS_LABELS = {
  quota: "is out of quota",
  auth: "is misconfigured (API key rejected)",
  "bot-wall": "is rate-limited (anti-bot)",
  transient: "failed (transient)",
  "invalid-response": "returned an invalid response",
  cooldown: "is cooling down",
  unknown: "unavailable or failed",
};


// 虚拟搜索模式：不是单个引擎，而是 provider.search 内部的路由/并发策略
const SEARCH_MODES = ["auto", "multi"];

// ---------------------------------------------------------------------------
// 外部引擎（可选安装包）的运行时注册表。
//
// 内置 46 个引擎仍然是全部静态常量：ALL_ENGINES / TIME_ENGINES 一个字符都不改。
// 外部引擎只在这两个表之外多出一层，判据从「常量包含」变成「常量或外部表包含」。
// 这样默认集合（effectiveAllowedEngines 的旧配置回填、routeEngines 的默认分支）
// 仍然只含内置引擎——外部包装完就是默认关闭，必须显式勾进白名单才跑。
const externalEngineIds = new Set();
const externalTimeIds = new Set();
const externalExplicitOnlyIds = new Set();
const externalMeta = new Map();
// Discovery failures (import threw, apiVersion mismatch, id collision…). The
// settings page shows these so a package that did not load is not invisible.
const externalFailures = [];
// engineRunners 定义在 apply() 里，这个钩子让 setExternalEngines() 能删掉
// 已消失引擎的 runner：否则卸载后的包还会继续回答 free_search_test，直到进程重启。
let pruneExternalRunners = null;

function setPruneExternalRunners(fn) {
  pruneExternalRunners = fn;
}

const isKnownEngine = (id) => typeof id === "string" && (ALL_ENGINES.includes(id) || externalEngineIds.has(id));
const isTimeEngine = (id) => TIME_ENGINES.includes(id) || externalTimeIds.has(id);
const isExplicitOnlyEngine = (id) =>
  EXPLICIT_ONLY_ENGINES.includes(id) || externalExplicitOnlyIds.has(id);

/**
 * 把发现到的外部引擎登记进来。除了两个 id 集合，还顺手补上两处下游会在意的表：
 *   - REQUIRED_CREDENTIALS：凭据资格过滤、multi 的 preflight、doctor 都读它
 *   - KEY_REF_MAP：凭据中心的可写槽位白名单（credentialsSet 只认这张表）
 * 这两处补完，下游代码不需要知道「某个引擎来自外部包」。
 */
function setExternalEngines(engines = [], failures = []) {
  const previousIds = [...externalEngineIds];
  externalEngineIds.clear();
  externalTimeIds.clear();
  externalExplicitOnlyIds.clear();
  externalMeta.clear();
  externalFailures.length = 0;
  for (const failure of failures) externalFailures.push(failure);
  for (const engine of engines) {
    externalEngineIds.add(engine.id);
    if (engine.time === true) externalTimeIds.add(engine.id);
    if (engine.explicitOnly === true) externalExplicitOnlyIds.add(engine.id);
    externalMeta.set(engine.id, engine);
    const names = Array.isArray(engine.requiresKey) ? engine.requiresKey : [];
    const aliases = [];
    for (const name of names) {
      for (const alias of engine.keyFallbacks?.[name] ?? []) aliases.push(alias);
    }
    // 外部引擎声明的是环境变量名，settings 槽位为空：key 只从凭据中心/环境变量来。
    REQUIRED_CREDENTIALS[engine.id] = [...new Set([...names, ...aliases])].map((env) => ({ env, settings: null }));
    for (const name of [...names, ...aliases]) KEY_REF_MAP[name] = name;
  }
  // 包被移除后不能留下残留：id 集合清了，但 REQUIRED_CREDENTIALS /
  // KEY_REF_MAP / engineRunners 都是按 id 追加的，必须一起撤销。
  const removed = previousIds.filter((id) => !externalEngineIds.has(id));
  for (const id of removed) {
    const names = Array.isArray(REQUIRED_CREDENTIALS[id]) ? REQUIRED_CREDENTIALS[id] : [];
    delete REQUIRED_CREDENTIALS[id];
    for (const entry of names) {
      const name = typeof entry === "string" ? entry : entry?.env;
      // 只删「没有别的引擎还在用」的名字：内置引擎可能声明了同一个环境变量。
      if (typeof name === "string" && KEY_REF_MAP[name] === name) {
        const stillUsed = Object.values(REQUIRED_CREDENTIALS).some((list) =>
          (Array.isArray(list) ? list : []).some((item) => (typeof item === "string" ? item : item?.env) === name)
        );
        if (!stillUsed) delete KEY_REF_MAP[name];
      }
    }
  }
  if (removed.length > 0 && typeof pruneExternalRunners === "function") pruneExternalRunners(removed);
}

/** describe 回给设置页的外部引擎清单（本期只回传，UI 下一期消费）。 */
function externalEngineStatus() {
  return [...externalMeta.values()].map((engine) => ({
    id: engine.id,
    label: engine.label,
    time: engine.time === true,
    explicitOnly: engine.explicitOnly === true,
    requiresKey: Array.isArray(engine.requiresKey) ? engine.requiresKey.slice() : [],
    packageName: engine.packageName ?? null,
    link: engine.link ?? null,
    version: typeof engine.version === "string" && engine.version.trim() !== "" ? engine.version.trim() : null,
    status: "ready",
  }));
}

/** 没装成/装坏了的包，供设置页显示「加载失败：<原因>」。 */
function externalDiscoveryFailures() {
  return externalFailures.map((failure) => ({
    packageName: failure.packageName ?? "",
    id: failure.id ?? null,
    reason: failure.reason ?? "",
  }));
}

function externalEngineIdsForTest() {
  return {
    ids: [...externalEngineIds],
    time: [...externalTimeIds],
    explicitOnly: [...externalExplicitOnlyIds],
  };
}

function normalizeDisabledEngines(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isKnownEngine))];
}

function normalizeAllowedEngines(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isKnownEngine))];
}

// 首次安装的默认白名单来自 lib/engine_meta.js（与设置页、提示词预览同源）。
// #106：白名单。非空时实际禁用集合 = disabledEngines ∪ (ALL_ENGINES - allowedEngines)。
// 下游（提示词、路由、回退链、multi、engine 测试）只认禁用集合，白名单不必被它们理解。
// #106 / allowlist-only: allowedEngines is the single enabled set. Legacy
// configs created before 0.9.71 have an empty allowedEngines and a
// disabledEngines blacklist; derive the whitelist once from that blacklist so
// upgrading does not change which engines are usable. After the next save the
// client writes a concrete allowedEngines list.
//
// 空 allowedEngines 且空 disabledEngines = 这台机器还没配置过（首次安装）。
// 那时候用 DEFAULT_ALLOWED_ENGINES，而不是「全开」：装完就打开 46 个引擎，
// 等于替用户决定要用哪些付费接口。
//
// 判据必须区分三种「看起来是空」的情况：
//   1. 字段真的没有值（undefined / null / 空数组）—— 首次安装，用默认值
//   2. 字段有值但一个都认不出来（全是错拼）—— 不能当成首次安装，
//      那会把别人的白名单换成默认值；也不能当成「全开」，那会让搜索
//      在用户以为配好了的时候突然跑全部引擎。按「没有白名单」处理，
//      和 0.9.71 之前的行为一致（见上面 typo 那段说明）。
//   3. 老配置只写了 disabledEngines —— 用黑名单反推，不给默认值
function effectiveAllowedEngines(config) {
  const raw = config?.allowedEngines;
  const allowed = normalizeAllowedEngines(raw);
  if (allowed.length > 0) return allowed;
  const disabled = new Set(normalizeDisabledEngines(config?.disabledEngines));
  if (disabled.size > 0) return ALL_ENGINES.filter((engine) => !disabled.has(engine));
  // 有值但认不出（错拼）时，raw 是非空数组：不是首次安装。
  if (Array.isArray(raw) && raw.length > 0) return ALL_ENGINES;
  const seeded = DEFAULT_ALLOWED_ENGINES.filter((engine) => isKnownEngine(engine));
  return seeded.length > 0 ? seeded : ALL_ENGINES;
}

function effectiveDisabledEngines(config) {
  const allowed = new Set(effectiveAllowedEngines(config));
  return ALL_ENGINES.filter((engine) => !allowed.has(engine));
}

/**
 * #200：记录要不要落盘。
 *
 * 面板关掉时不写 —— 那个文件唯一的读者就是面板，关掉还写只是负担。
 * 独立开关留着，是因为有人想要历史、但不想要那个标签页。
 */
function effectiveActivityPersist(config) {
  return config?.activityPersist !== false && config?.activityPanel !== false;
}

/**
 * #197：抓取层真正要用的代理。
 *
 * 优先级：显式 fetchProxy > （开关打开时）searchProxy > 空（交给环境变量）。
 * 开关默认关：搜索走代理、抓取直连，是一种合理的部署，不能替用户改掉。
 */
function effectiveFetchProxy(config) {
  const own = String(config?.fetchProxy ?? "").trim();
  if (own !== "") return own;
  if (config?.fetchUsesSearchProxy === true) return String(config?.searchProxy ?? "").trim();
  return "";
}

function normalizeFallbackOrder(value) {
  const configured = Array.isArray(value)
    ? value.filter(isKnownEngine)
    : [];
  const unique = [...new Set(configured)];
  // 清单 = 内置 + 已安装的外部引擎。外部引擎是运行时发现的，不能用静态常量。
  const catalog = fallbackCatalogWith([...externalEngineIds]);
  // 空白 = 还没配置过：用完整清单的默认顺序。
  if (unique.length === 0) return catalog;
  // 已保存的顺序只是顺序：清单是固定的，用户没排到的引擎补在后面，
  // 保持「成员恒全、只有先后不同」。这样从旧版本迁移上来的部分链也能用。
  const seen = new Set(unique);
  return [...unique, ...catalog.filter((id) => !seen.has(id))];
}

/**
 * 开关状态：哪些引擎此刻进入回退链。
 *
 * 和 allowedEngines（白名单）是两件事，不要混：
 *   白名单   = 这个引擎允许被使用吗（许可）
 *   开关     = 这个引擎在自动回退里吗（成员）
 * 关掉开关只是不参与自动回退，显式点名仍然可以跑。
 *
 * 空数组 = 没配置过，返回默认开启集（默认链那 31 个）。按次计费引擎
 * 不在这里面，否则用户升级后第一次搜索就可能被计费。
 */
function normalizeChainEnabled(value) {
  // 外部引擎默认开：装一个扩展引擎的意图就是用它；但按次计费的显式专用扩展
  // 不自动进链，避免用户装完就产生费用。
  const defaultExternal = [...externalEngineIds].filter((id) => !externalExplicitOnlyIds.has(id));
  const defaults = () => [...DEFAULT_CHAIN_ENABLED, ...defaultExternal];
  if (!Array.isArray(value) || value.length === 0) return defaults();
  const unique = [...new Set(value.filter(isKnownEngine))];
  // 已保存的配置里没有新装的外部引擎时补进去——否则装完之后它默认关着，
  // 用户还得再找开关打开一次。内置引擎不受影响（只在为空时回落到默认）。
  for (const id of defaultExternal) {
    if (!unique.includes(id)) unique.push(id);
  }
  return unique;
}

/**
 * 顺序是否被用户改过。
 *
 * 以前这个函数还兼任「链是不是自定义的」判断，用来决定白名单能不能追加到
 * 链尾、按次计费引擎能不能进 Auto 兜底。现在成员由开关决定，顺序是否改过
 * 只剩一个用途：提示词里说明"自定义优先级已生效"。
 */
function hasCustomFallbackOrder(value) {
  if (!Array.isArray(value) || value.length === 0) return false;
  const normalized = normalizeFallbackOrder(value);
  // 基线必须和 normalizeFallbackOrder 用同一个清单：它会把已安装的外部引擎
  // 补到末尾，而 FALLBACK_CATALOG 只有内置。只用内置做基线的话，装过任意外部
  // 引擎后尾部必然不相等，「默认顺序」被误判成「用户自定义」，意图路由因此被跳过。
  const baseline = fallbackCatalogWith([...externalEngineIds]);
  return normalized.some((engine, index) => engine !== baseline[index]);
}

function enabledEngines(disabledEngines, fallbackOrder = [], allowedEngines = [], chainEnabled = []) {
  const disabled = new Set(normalizeDisabledEngines(disabledEngines));
  const allowed = normalizeAllowedEngines(allowedEngines);
  const order = normalizeFallbackOrder(fallbackOrder);
  // 成员来自开关，顺序来自清单。白名单只做减法（许可），不往链里加成员。
  const onChain = new Set(normalizeChainEnabled(chainEnabled));
  return order.filter(
    (engine) => onChain.has(engine) && !disabled.has(engine) && (allowed.length === 0 || allowed.includes(engine)),
  );
}

// 智能路由（provider=auto 时启用）：语言/时间规则决定分组；配置了 fallbackOrder 后，分组内按全局优先级排序。
// 语言分池默认值来自 lib/engine_meta.js（与设置页、提示词预览同源）。
const isCjkQuery = (query) => /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(String(query ?? ""));

// #152：按次计费引擎（EXPLICIT_ONLY_ENGINES，共 10 个）默认永不入池——全池并发会绕过
// 「只在显式选中时运行」的约定，把账单变成自动触发。用户显式开启后可以放行：
//   off   = 现状，任何池都不接受它们
//   auto  = 只对 Auto 路由生效（一次只挑一个引擎，最省钱）
//   multi = Auto + Multi 并发池都接受（每次搜索会产生多份费用）
const POOL_POLICIES = ["off", "auto", "multi"];

function normalizePoolPolicy(value) {
  const id = String(value ?? "").trim().toLowerCase();
  return POOL_POLICIES.includes(id) ? id : "off";
}

function normalizeLanguagePool(value, fallback, poolPolicy = "off") {
  const allowBilled = normalizePoolPolicy(poolPolicy) !== "off";
  const configured = [
    ...new Set(
      (Array.isArray(value) ? value : []).filter(
        (engine) => isKnownEngine(engine) && (allowBilled || !isExplicitOnlyEngine(engine))
      )
    ),
  ];
  return configured.length > 0 ? configured : [...fallback];
}

function normalizeCustomPoolEngines(pool, poolPolicy = "off") {
  const allowBilled = normalizePoolPolicy(poolPolicy) !== "off";
  return [
    ...new Set(
      (Array.isArray(pool?.engines) ? pool.engines : []).filter(
        (engine) => isKnownEngine(engine) && (allowBilled || !isExplicitOnlyEngine(engine))
      )
    ),
  ];
}

function languagePool(query, { zhPool, enPool, poolPolicy, customPools } = {}) {
  const policy = normalizePoolPolicy(poolPolicy);
  // Custom pools take precedence in their listed order; a matching pool with no
  // usable engines is skipped so it can never shadow a later pool or zh/en.
  for (const pool of normalizeCustomPools(customPools)) {
    if (!customPoolMatches(query, pool)) continue;
    const engines = normalizeCustomPoolEngines(pool, policy);
    if (engines.length > 0) return engines;
  }
  return isCjkQuery(query)
    ? normalizeLanguagePool(zhPool, DEFAULT_ZH_POOL, policy)
    : normalizeLanguagePool(enPool, DEFAULT_EN_POOL, policy);
}

function routeEngines(query, { timeRange, disabledEngines = [], fallbackOrder = [], allowedEngines = [], chainEnabled = [], zhPool, enPool, poolPolicy, customPools, engineRotation = false, rotationOffset = 0, keylessFirst = false } = {}) {
  const disabled = new Set(normalizeDisabledEngines(disabledEngines));
  const allowed = normalizeAllowedEngines(allowedEngines);
  const hasCustomOrder = hasCustomFallbackOrder(fallbackOrder);
  // HTML 家族不在默认开启集里，「只跑链上的引擎」已经把它们挡在外面；
  // 用户把某个 HTML 引擎打开，它就会参与——这正是「以链为准」的含义。
  const enabled = enabledEngines(disabledEngines, fallbackOrder, allowed, chainEnabled);
  const enabledSet = new Set(enabled);
  // 池的顺序就是路由头的顺序；再用 enabled 过滤掉关闭/禁用/不在白名单的。
  const routeHead = languagePool(query, { zhPool, enPool, poolPolicy, customPools }).filter((engine) => enabledSet.has(engine));
  const head = routeHead.slice();

  const routerHead = hasCustomOrder ? head : preferForIntent(head, classifyIntent(query));
  // #69：auto 与 multi 共用 planCandidates 做候选排序；开启 engineRotation 时仅在
  // 等价能力层内轮换（保留 timeRange 与 keylessFirst 优先级，不把池外兜底提前）。
  const plannedHead = planCandidates(routerHead, {
    timeRange: Boolean(timeRange),
    isTimeCapable: isTimeEngine,
    keylessFirst: Boolean(keylessFirst),
    isKeyless: (engine) => !credentialRequirement(engine),
    rotate: Boolean(engineRotation),
    rotationOffset,
  }).ordered;
  let ordered;
  if (timeRange) {
    const timeHead = plannedHead.filter((engine) => isTimeEngine(engine));
    const timeOthers = enabled.filter((engine) => isTimeEngine(engine) && !plannedHead.includes(engine));
    const nonTimeHead = plannedHead.filter((engine) => !isTimeEngine(engine));
    ordered = [...timeHead, ...timeOthers, ...nonTimeHead];
  } else {
    ordered = [...plannedHead];
  }

  // 尾部就是链上剩下的引擎，按链的顺序补齐。
  const remaining = enabled.filter((engine) => !ordered.includes(engine));
  return [...ordered, ...remaining];
}



const NPM_REGISTRY_URL = "https://registry.npmjs.org/dsh-free-search/latest";
const PLUGIN_NPM_URL = "https://www.npmjs.com/package/dsh-free-search";
const PLUGIN_REPO_URL = "https://github.com/DDDMUC/dsh-free-search";

// 查询 npm registry 的最新版本；失败返回 null（网络/代理问题不阻塞设置页）
async function fetchLatestVersion(signal) {
  return await fetchPackageLatestVersion("dsh-free-search", { signal });
}

// 读某个 profile 里实际装着的版本（读不到返回 null）。#163：升级要以它为准，
// 而不是 pnpm 的退出码——冷却期会让 pnpm 静默装回旧版本却仍然 exit 0。
function installedVersion(profileDir) {
  try {
    const file = path.join(profileDir, "node_modules", "dsh-free-search", "package.json");
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof parsed?.version === "string" ? parsed.version : null;
  } catch {
    return null;
  }
}

// 简单 semver 比较（只处理 x.y.z，忽略预发布标签）：a>b 返回 1，a<b 返回 -1，相等 0
function compareVersions(a, b) {
  const na = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const nb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((na[i] ?? 0) > (nb[i] ?? 0)) return 1;
    if ((na[i] ?? 0) < (nb[i] ?? 0)) return -1;
  }
  return 0;
}

// 安装模式：profiles/*/node_modules/dsh-free-search 是符号链接（link: 本地开发）还是真实安装。
// 真实安装优先：有一个 profile 是 npm 安装的，就升级那一份；全是 link 才按本地开发处理。
/**
 * 这个插件此刻是从哪个 profile 加载的。
 *
 * 装扩展和扫扩展都必须落在这同一个目录里：装进 A、扫 B 的话，装了等于没装。
 *
 * 判断顺序：
 *   1. 宿主进程的命令行。DSH 启动时把 profile 作为参数传进来，
 *      argv 里那个 ".../profiles/<name>" 就是权威答案——进程跑在哪个 profile，
 *      它自己最清楚。
 *   2. 退回到「哪个 profile 的链接解析后指向这份插件」。
 *      多个 profile 可以指向同一份插件（web 直接链，desktop 再链到 web），
 *      这时 realpath 之后全都相等，只能取扫描顺序里的第一个。它不精确，
 *      所以只在拿不到 argv 时用。
 */
function activeProfileDir(root = path.join(dshHomeDir(), "profiles"), selfDir = null) {
  // 1) 宿主进程自己报上来的 profile
  const profilesRoot = path.resolve(root);
  // Windows 的路径大小写不敏感，命令行里可能是任意大小写，不能靠字符串相等卡。
  const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  for (const raw of process.argv) {
    if (typeof raw !== "string") continue;
    const arg = raw.trim().replace(/^"|"$/g, "");
    if (arg === "") continue;
    const resolved = path.resolve(arg);
    // 必须是 <root>/<name> 这样的一层目录，不能是 profiles 根目录本身
    if (!samePath(path.dirname(resolved), profilesRoot)) continue;
    try {
      // 还要确认这个目录里真的装着插件，避免误命中别的同名目录
      if (!fs.statSync(resolved).isDirectory()) continue;
      if (!fs.existsSync(path.join(resolved, "node_modules", "dsh-free-search"))) continue;
      // 用磁盘上的真实大小写，别把 argv 里的 DESKTOP 当成名字显示出去
      const actual = fs.readdirSync(profilesRoot).find((name) => samePath(path.join(profilesRoot, name), resolved));
      return actual === undefined ? resolved : path.join(profilesRoot, actual);
    } catch {}
  }

  // 2) 退回链接匹配
  let self = selfDir;
  if (self === null) {
    try {
      self = fs.realpathSync(new URL("..", import.meta.url));
    } catch {
      return null;
    }
  }
  try {
    for (const name of fs.readdirSync(root)) {
      const pkgPath = path.join(root, name, "node_modules", "dsh-free-search");
      if (!fs.existsSync(pkgPath)) continue;
      let real = null;
      try {
        real = fs.realpathSync(pkgPath);
      } catch {
        continue;
      }
      if (path.resolve(real) === path.resolve(self)) return path.join(root, name);
    }
  } catch {}
  return null;
}

function detectInstallMode(root = path.join(dshHomeDir(), "profiles")) {
  let linked = null;
  try {
    for (const name of fs.readdirSync(root)) {
      const pkgPath = path.join(root, name, "node_modules", "dsh-free-search");
      if (!fs.existsSync(pkgPath)) continue;
      let isLink = false;
      try {
        isLink = fs.lstatSync(pkgPath).isSymbolicLink();
      } catch {}
      const entry = { profileDir: path.join(root, name), isLink };
      if (!isLink) return entry;
      if (linked === null) linked = entry;
    }
  } catch {}
  return linked;
}

// time_range 支持：固定档 day/week/month/year，或自定义（相对 12h/3d/2mo/1y、绝对 YYYY-MM-DD）

//#region 结果缓存（防限流/省额度，LRU 50 条，TTL 可配置 0-5 分钟）
const CACHE_MAX_ENTRIES = 50;
// #69 §3：整次搜索的总预算（毫秒）。串行回退链与并发 multi 共用同一个数——
// 单引擎各自的超时会累加（8~25s × N），没有这个上限时一次搜索可能拖到分钟级。
const SEARCH_BUDGET_MS = 30000;
// fallback 条目（实际引擎 ≠ 首选引擎时）TTL = 配置 TTL 的 1/5（默认 5 分钟 → 60s）：
// 首选引擎恢复后最多 1 分钟即可拿到新结果，避免回退结果被完整 TTL 钉死；首选成功条目仍用完整 TTL。

function canonicalCacheKeyValue(value) {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map(canonicalCacheKeyValue);
  if (typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalCacheKeyValue(value[key]);
    return out;
  }
  return value;
}

function buildCacheKey(query, maxResults, timeRangeLabel, preferred, disabledEngines = [], fallbackOrder = [], blockedDomains = [], multiMaxEngines = 0, multiMinSources = 1, zhPool = [], enPool = [], poolPolicy = "off", extra = {}) {
  const disabledKey = normalizeDisabledEngines(disabledEngines).slice().sort().join(",");
  const orderKey = normalizeFallbackOrder(fallbackOrder).join(",");
  // #72：黑名单参与 key——改了 blockedDomains 后旧缓存自然失效，不会 5 分钟内仍命中旧结果。
  const blockedKey = (Array.isArray(blockedDomains) ? blockedDomains : []).map((d) => String(d).toLowerCase().trim().replace(/^www\./, "")).slice().sort().join(",");
  // #69：multi 上限/目标成功数直接改变跑哪些引擎、结果长什么样，必须进 key
  // （reporter 验收标准明确列了这一条：缓存 key 要考虑任何改变结果语义的新设置。
  const multiKey = [Number(multiMaxEngines) || 0, Number(multiMinSources) || 1].join(":");
  // #133：Auto/Multi 的首发引擎来自语言池，池顺序变化必须让旧缓存失效。
  // #152：池策略决定按次计费引擎是否入池，进而改变实际跑哪些引擎。
  const policy = normalizePoolPolicy(poolPolicy);
  const poolKey = `${policy}|${normalizeLanguagePool(zhPool, DEFAULT_ZH_POOL, policy).join(",")}|${normalizeLanguagePool(enPool, DEFAULT_EN_POOL, policy).join(",")}`;
  // #69：搜索总预算、multi 结果上限以及其它会改变结果语义的配置也必须进 key，
  // 否则改完设置后 5 分钟内仍会命中旧结果。调用方把新增设置放在这个可选对象里，
  // 保持旧的 12 个位置参数兼容。自定义语言池的规则/引擎顺序同样改变路由。
  const extraObj = extra && typeof extra === "object" && !Array.isArray(extra) ? extra : {};
  const { customPools: rawCustomPools, ...restExtra } = extraObj;
  const customPoolsKey = JSON.stringify(normalizeCustomPools(rawCustomPools));
  const extraKey = JSON.stringify(canonicalCacheKeyValue(restExtra));
  return [query ?? "", maxResults ?? 5, timeRangeLabel ?? "", preferred, disabledKey, orderKey, blockedKey, multiKey, poolKey, customPoolsKey, extraKey].join("\u0000");
}
//#endregion


// #109: multi_search result ceiling. The per-call maxResults still chooses the
// requested count, but it can never exceed the ceiling configured in Settings.
// Constants + normalizeMultiMaxResults live in lib/search_tiers.js (shared).
function multiResultLimit(requested, ceiling) {
  const cap = normalizeMultiMaxResults(ceiling);
  const asked = Math.floor(Number(requested));
  const base = Number.isFinite(asked) && asked > 0 ? asked : 8;
  return Math.min(base, cap);
}

// 提示注入防护：插件自有工具（advanced_search / platform_search / free_search_test）的
// 网页来源文本统一包进显式「不可信数据」边界，配合系统提示词里的同名说明使用。
// 核心 web_search / web_fetch 由 DSH 核心自带 EXTERNAL_WEB_CONTENT_NOTICE，不在此重复；
// 也不给 source.snippet 本体加标记——同一字符串会原样显示在 DSH 前端的结果卡片里。
const UNTRUSTED_BOUNDARY_OPEN = "<untrusted-web-content>";
const UNTRUSTED_BOUNDARY_CLOSE = "</untrusted-web-content>";
const UNTRUSTED_BOUNDARY_TAG = /<\/?untrusted-web-content>/gi;

// 防伪造：剥掉网页文本里自带的同名边界标记，避免提前闭合边界
function stripBoundaryTags(text) {
  return typeof text === "string" ? text.replace(UNTRUSTED_BOUNDARY_TAG, "") : text;
}

function wrapUntrustedBlock(text) {
  // #108: engine text can carry a lone surrogate after UTF-16 truncation; strip it
  // once here so every wrapped tool output is safe to put into session history.
  const safe = stripLoneSurrogates(typeof text === "string" ? text : String(text ?? ""));
  return `${UNTRUSTED_BOUNDARY_OPEN}\n${stripBoundaryTags(safe)}\n${UNTRUSTED_BOUNDARY_CLOSE}`;
}

/** #165：`[primary · score 2.4 · authority 3]`，只有实际存在字段才出现。 */
function qualitySuffix(source) {
  const tier = source && typeof source.source_tier === "string" ? source.source_tier : "";
  if (!source || (source.score === undefined && source.authority === undefined && !tier)) return "";
  const parts = [];
  if (tier) parts.push(tier);
  // 评分是长浮点（2.289104461669922）；标注里只留两位，别把一行结果撑爆。
  if (typeof source.score === "number" && Number.isFinite(source.score)) parts.push(`score ${Math.round(source.score * 100) / 100}`);
  if (typeof source.authority === "number" && Number.isFinite(source.authority)) parts.push(`authority ${source.authority}`);
  return parts.length ? ` [${parts.join(" · ")}]` : "";
}

// 引擎 key 与凭据中心 ref 的映射（白名单：只允许这些 ref 被 UI 读写凭据中心）
const KEY_REF_MAP = {
  anysearchApiKey: "ANYSEARCH_API_KEY",
  exaApiKey: "EXA_API_KEY",
  tavilyApiKey: "TAVILY_API_KEY",
  keenableApiKey: "KEENABLE_API_KEY",
  firecrawlApiKey: "FIRECRAWL_API_KEY",
  parallelApiKey: "PARALLEL_API_KEY",
  zhipuApiKey: "ZHIPU_API_KEY",
  zhipuCodingApiKey: "ZHIPU_CODING_API_KEY",
  kimiGlobalApiKey: "MOONSHOT_AI_API_KEY",
  stepfunApiKey: "STEPFUN_API_KEY",
  stepfunPlanApiKey: "STEPFUN_PLAN_API_KEY",
  minimaxPlanApiKey: "MINIMAX_PLAN_API_KEY",
  perplexityApiKey: "PERPLEXITY_API_KEY",
  serpbaseApiKey: "SERPBASE_API_KEY",
  serperApiKey: "SERPER_API_KEY",
  serplyApiKey: "SERPLY_API_KEY",
  googleCseApiKey: "GOOGLE_CSE_API_KEY",
  metasoApiKey: "METASO_API_KEY",
  yandexApiKey: "YANDEX_API_KEY",
  yuanbaoApiKey: "TENCENTCLOUD_WSA_APIKEY",
  searchapiApiKey: "SEARCHAPI_API_KEY",
  serpapiApiKey: "SERPAPI_API_KEY",
  openalexApiKey: "OPENALEX_API_KEY",
  semanticScholarApiKey: "SEMANTIC_SCHOLAR_API_KEY",
  context7ApiKey: "CONTEXT7_API_KEY",
  deepseekApiKey: "DEEPSEEK_API_KEY",
  deepseekToolsApiKey: "DEEPSEEK_TOOLS_API_KEY",
  saucenaoApiKey: "SAUCENAO_API_KEY",
  googleVisionApiKey: "GOOGLE_VISION_API_KEY",
  deepseekFetchApiKey: "DEEPSEEK_FETCH_API_KEY",
  // 设置页写入的凭据槽位保持旧名，已保存的 key 不受影响；读取时 YDC_API_KEY 优先（见 resolveYoucomApiKey）
  youcomApiKey: "YOUCOM_API_KEY",
  doubaoApiKey: "DOUBAO_SEARCH_API_KEY",
  zhihuApiKey: "ZHIHU_API_KEY",
};

function dshHomeDir() {
  return process.env.DSH_HOME ?? path.join(os.homedir(), ".dsh");
}

export { FREE_SEARCH_NS, BRIDGE_PREFIX, appliedContexts, loggedOnce, logOnce, PACKAGE_VERSION, engineIdsPrompt, COOLDOWN_SESSION_MS, BOT_WALL_COOLDOWN_MS, cooldowns, engineCooldowns, FAILURE_CLASSES, DEFAULT_FALLBACK_ON, normalizeFallbackOn, isCoolingDown, clearCooldown, setCooldown, applyFailureCooldown, isKeyRotationCandidate, normalizeDisabledTools, pickKeyFromRing, classifyFailure, FAILURE_CLASS_LABELS, SEARCH_MODES, externalEngineIds, externalTimeIds, externalExplicitOnlyIds, externalMeta, externalFailures, setPruneExternalRunners, isKnownEngine, isTimeEngine, isExplicitOnlyEngine, setExternalEngines, externalEngineStatus, externalDiscoveryFailures, externalEngineIdsForTest, normalizeDisabledEngines, normalizeAllowedEngines, DEFAULT_ALLOWED_ENGINES, effectiveAllowedEngines, effectiveDisabledEngines, effectiveActivityPersist, effectiveFetchProxy, normalizeFallbackOrder, normalizeChainEnabled, hasCustomFallbackOrder, enabledEngines, DEFAULT_ZH_POOL, DEFAULT_EN_POOL, isCjkQuery, POOL_POLICIES, normalizePoolPolicy, normalizeLanguagePool, languagePool, routeEngines, NPM_REGISTRY_URL, PLUGIN_NPM_URL, PLUGIN_REPO_URL, fetchLatestVersion, installedVersion, compareVersions, activeProfileDir, detectInstallMode, CACHE_MAX_ENTRIES, SEARCH_BUDGET_MS, buildCacheKey, MULTI_RESULTS_MAX, MULTI_RESULTS_DEFAULT, normalizeMultiMaxResults, multiResultLimit, UNTRUSTED_BOUNDARY_OPEN, UNTRUSTED_BOUNDARY_CLOSE, UNTRUSTED_BOUNDARY_TAG, stripBoundaryTags, wrapUntrustedBlock, qualitySuffix, KEY_REF_MAP, dshHomeDir };
