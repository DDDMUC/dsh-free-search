/**
 * Engine catalog: the one place that defines which engines exist, their order,
 * and their static capabilities. Routing, prompts, the settings client and the
 * fallback chain all derive from these lists instead of keeping parallel copies
 * (add an engine here first; the client has its own copy in the web bundle).
 *
 * Two things that used to be conflated are now separate fields:
 *
 *   keyless  - a CAPABILITY: the engine runs without any credential. A missing
 *              key never makes it fail; at worst it falls back to the provider's
 *              anonymous tier.
 *   optionalKey - a SUBSET of keyless: this engine does accept a credential, and
 *              supplying one raises its quota or quality. ddg and bing do not
 *              accept a key at all, so they are keyless without it.
 *   setup    - a PREREQUISITE that is not a credential: a self-hosted instance
 *              ("instance") or a local CLI ("cli"). Keyless does not imply
 *              zero-configuration.
 *
 * The old `free` flag claimed to mean "free of charge" but was actually read as
 * "needs no credential", and it disagreed with the wired code: it listed six
 * engines while twelve really run without a key (exa, tavily, keenable,
 * firecrawl, parallel, searxng, degoog and anysearch all have an anonymous or
 * instance path). `free` is gone; cost is a quota question and belongs in
 * docs/engine-quota-tiers.md, not here.
 */
import { SERP_ENGINE_IDS, SERP_TIME_ENGINES } from "./serp_engines.js";

// Base order is the order the settings page and prompts have always used.
const BASE_ENGINES = [
  { id: "ddg", keyless: true, time: true },
  { id: "ddg-lite", keyless: true, time: true },
  { id: "bing", keyless: true, time: false },
  { id: "searxng", keyless: true, time: true, optionalKey: true },
  { id: "degoog", keyless: true, time: true, optionalKey: true, setup: "instance" },
  { id: "anysearch", keyless: true, time: false, optionalKey: true },
  { id: "exa", keyless: true, time: true, optionalKey: true },
  { id: "tavily", keyless: true, time: true, optionalKey: true },
  { id: "keenable", keyless: true, time: true, optionalKey: true },
  { id: "firecrawl", keyless: true, time: true, optionalKey: true },
  { id: "parallel", keyless: true, time: true, optionalKey: true },
  { id: "brave", keyless: false, time: true },
  { id: "zhipu", keyless: false, time: true },
  { id: "perplexity", keyless: false, time: false },
  { id: "serpbase", keyless: false, time: false },
  { id: "serply", keyless: false, time: false },
  { id: "serper", keyless: false, time: true },
  { id: "outcrawl", keyless: false, time: false },
  { id: "google", keyless: false, time: true },
  { id: "metaso", keyless: false, time: false, explicitOnly: true },
  { id: "yandex", keyless: false, time: false, explicitOnly: true },
  { id: "yuanbao", keyless: false, time: true, explicitOnly: true },
  { id: "specstream", keyless: false, time: false, explicitOnly: true },
  { id: "tapline", keyless: false, time: true, explicitOnly: true },
  { id: "deepseek-official", keyless: false, time: false },
  { id: "deepseek-tools", keyless: false, time: true },
  { id: "you", keyless: true, time: false, optionalKey: true },
  { id: "baidu", keyless: false, time: true },
  { id: "kimi", keyless: false, time: false },
  { id: "aliyun", keyless: false, time: false },
  { id: "doubao", keyless: false, time: true },
  { id: "tinyfish", keyless: false, time: true },
  { id: "jina", keyless: false, time: false },
  { id: "zhihu_global", keyless: false, time: true },
  { id: "zhihu_site", keyless: false, time: false },
  { id: "agy", keyless: true, time: false, setup: "cli" },
  { id: "openai", keyless: false, time: false, explicitOnly: true },
  { id: "gemini", keyless: false, time: false, explicitOnly: true },
  { id: "claude", keyless: false, time: false, explicitOnly: true },
];

/** Every engine id, base engines first and the HTML SERP family last. */
export const ALL_ENGINES = [...BASE_ENGINES.map((engine) => engine.id), ...SERP_ENGINE_IDS];

/**
 * Engines that run without any credential.
 *
 * The HTML SERP family (baidu-html, so360, sogou, wechat, toutiao) is keyless
 * too and is included, because it is genuinely one of the things a user with no
 * keys can search with. That is a capability statement, not a recommendation:
 * they scrape pages and trip bot walls, which is why the default chain keeps
 * them out.
 */
export const KEYLESS_ENGINES = [
  ...BASE_ENGINES.filter((engine) => engine.keyless).map((engine) => engine.id),
  ...SERP_ENGINE_IDS,
];

/** Engines that hard-fail when no credential is configured. */
export const KEY_REQUIRED_ENGINES = BASE_ENGINES.filter((engine) => !engine.keyless).map((engine) => engine.id);

/**
 * Keyless engines that also accept a credential. The settings page shows the
 * three-state key indicator from this: "configured" / "optional" / "missing"
 * was a hand-written list on the client (NO_KEY_ENGINES / OPTIONAL_KEY_ENGINES)
 * that had to be kept in sync with the server by hand.
 */
export const OPTIONAL_KEY_ENGINES = BASE_ENGINES.filter((engine) => engine.optionalKey === true).map((engine) => engine.id);

/**
 * Keyless engines that still need something installed or self-hosted: degoog
 * needs its own instance list, agy needs the Antigravity CLI. They are usable
 * without spending anything, but not without doing something first.
 */
export const SETUP_REQUIRED_ENGINES = BASE_ENGINES.filter((engine) => engine.setup !== undefined).map((engine) => engine.id);

/** Per-call billed model searches: never auto-routed, only explicit picks. */
export const EXPLICIT_ONLY_ENGINES = BASE_ENGINES.filter((engine) => engine.explicitOnly).map((engine) => engine.id);

/** Per-engine capability view, so other modules never re-derive it by hand. */
export const ENGINE_CAPABILITIES = BASE_ENGINES.map((engine) => ({
  id: engine.id,
  keyless: engine.keyless === true,
  setup: engine.setup,
}));

// Time-filter support. The order is deliberate (tavily before exa) and differs
// from the base order, so it stays explicit instead of being filtered from BASE.
export const TIME_ENGINES = [
  "tavily",
  "exa",
  "keenable",
  "firecrawl",
  "google",
  "parallel",
  "brave",
  "serper",
  "zhipu",
  "searxng",
  "degoog",
  "ddg",
  "ddg-lite",
  "baidu",
  "yuanbao",
  "tapline",
  "doubao",
  "tinyfish",
  "deepseek-tools",
  "zhihu_global",
  ...SERP_TIME_ENGINES,
];

/** Default fallback chain order (the settings UI exposes it as a sort list). */
export const DEFAULT_FALLBACK_ORDER = [
  "exa",
  "tavily",
  "keenable",
  "firecrawl",
  "parallel",
  "brave",
  "zhipu",
  "perplexity",
  "serpbase",
  "serper",
  "serply",
  "outcrawl",
  "google",
  "agy",
  "deepseek-tools",
  "deepseek-official",
  "you",
  "baidu",
  "kimi",
  "aliyun",
  "doubao",
  "tinyfish",
  "jina",
  "bing",
  "anysearch",
  "ddg",
  "ddg-lite",
  "searxng",
  "degoog",
  "zhihu_global",
  "zhihu_site",
];
