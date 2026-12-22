// Server module (prompt); edit here and run `npm run build`.
import { EXTRA_SEARCH, TOOLBOX_TOOLS, createToolbox, defineExtraSearch, toolboxModes } from "../../lib/toolbox.js";
import { promptLanguageOf, toolLanguageOf, systemCopy, toolDescription, toolParam, localizedEffect, effectivePromptText, normalizePromptPages, PROMPT_SEGMENTS, PROMPT_BUILTIN_LANGS } from "../../lib/prompt_i18n.js";
import { normalizeDisabledTools, isExplicitOnlyEngine, effectiveAllowedEngines, effectiveDisabledEngines, hasCustomFallbackOrder, enabledEngines, DEFAULT_ZH_POOL, DEFAULT_EN_POOL, normalizePoolPolicy, normalizeLanguagePool, normalizeMultiMaxResults } from "./config.js";
import { autoDefaultProvider } from "./uncertainty.js";
import { normalizeSearchProfile, profileAppliesTo, profileWantsMulti } from "../../lib/multi_policy.js";

// #102：内置生成页（页 0）。按当前配置插值，跟插件更新走，不入盘。
// 工具的固定顺序，提示词与设置页都用它。
const TOOL_IDS = ["free_search_test", "platform_search", "video_search", "weather", "advanced_search", "multi_search", "research", "cache_search", "domain_search", "scholar_fulltext", "scholar_citations", "parallel_fetch"];

// #102：三段拼起来就是注入给模型的提示词。空字符串表示整段不注入。
function composeInjectedPrompt(cfg) {
  const blocks = buildBuiltinPromptBlocks(cfg);
  const toolsLang = toolLanguageOf(cfg);
  return [
    effectivePromptText({ builtins: blocks.state, pages: cfg.promptStatePages, index: cfg.promptStateIndex }),
    blocks.tools[toolsLang],
    effectivePromptText({ builtins: blocks.constraints, pages: cfg.promptConstraintsPages, index: cfg.promptConstraintsIndex }),
    effectivePromptText({ builtins: blocks.display, pages: cfg.promptDisplayPages, index: cfg.promptDisplayIndex }),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// #102：三段内置内容，按当前配置插值。都不入盘，跟插件更新走。
function buildBlocksForLang(cfg, lang) {
  const copy = systemCopy(lang);
  const profile = normalizeSearchProfile(cfg.searchProfile);
  const preferred = profileAppliesTo(profile, cfg.provider)
    ? (profileWantsMulti(profile) ? "multi" : "auto")
    : (cfg.provider || autoDefaultProvider);
  const disabled = effectiveDisabledEngines(cfg);
  const disabledSet = new Set(disabled);
  const enabledAll = enabledEngines(disabled, cfg.fallbackOrder, cfg.allowedEngines, cfg.chainEnabled);
  const enabled = enabledAll.filter((engine) => !isExplicitOnlyEngine(engine));
  const explicitOnlyEnabled = enabledAll.filter((engine) => isExplicitOnlyEngine(engine));
  const customOrder = hasCustomFallbackOrder(cfg.fallbackOrder);

  const state = [copy.mode({ mode: preferred, engines: enabled.join(", ") || "none" })];
  if (preferred === "multi") {
    // #152：Auto 档只放行 Auto，Multi 的并发池照旧过滤；multi 档才一起放行。
    const multiPolicy = normalizePoolPolicy(cfg.poolPolicy) === "multi" ? "multi" : "off";
    const zhPoolEngines = normalizeLanguagePool(cfg.zhPool, DEFAULT_ZH_POOL, multiPolicy).filter((engine) => !disabledSet.has(engine));
    const enPoolEngines = normalizeLanguagePool(cfg.enPool, DEFAULT_EN_POOL, multiPolicy).filter((engine) => !disabledSet.has(engine));
    state.push(
    copy.multi({
      zh: zhPoolEngines.join(", ") || "none",
      en: enPoolEngines.join(", ") || "none",
      limit: normalizeMultiMaxResults(cfg.multiMaxResults),
    })
  );
  } else if (preferred === "auto") state.push(copy.auto({ custom: customOrder }));
  else if (disabledSet.has(preferred)) state.push(copy.preferredDisabled({ chain: enabled.join(" -> ") || "none" }));
  else { const fallback = enabled.filter((engine) => engine !== preferred); state.push(copy.preferredFailed({ chain: fallback.join(" -> ") || "none" })); }
  // #152：开了放行策略后，这些引擎不再「只在显式选择时」运行，旧句子必须收回。
  if (explicitOnlyEnabled.length > 0 && normalizePoolPolicy(cfg.poolPolicy) === "off") {
    state.push(copy.explicitOnly({ engines: explicitOnlyEnabled.join(", ") }));
  } else if (explicitOnlyEnabled.length > 0) {
    state.push(copy.explicitOnlyAllowed({ engines: explicitOnlyEnabled.join(", "), scope: normalizePoolPolicy(cfg.poolPolicy) }));
  }
  if (enabled.some((engine) => engine === "bing" || engine === "ddg" || engine === "ddg-lite")) state.push(copy.safeSearch({ value: cfg.safeSearch ?? "off" }));
  if (enabled.includes("bing")) {
    const market = String(cfg.bingMarket ?? "").trim();
    state.push(copy.bingMarket({ market }));
  }

  // 每个工具一句话，只列还开着的。parallel_fetch 仅在 ask 模式且 Parallel 可用时存在。
  const offTools = normalizeDisabledTools(cfg.disabledTools);
  const parallelAskAvailable =
    cfg.parallelFetch === "ask" &&
    effectiveAllowedEngines(cfg).includes("parallel") &&
    cfg.engineAccessPolicy?.parallel !== "authOnly";
  const boxed = cfg.toolbox === true;
  const toolIds = TOOL_IDS.filter((id) => {
    if (offTools.includes(id)) return false;
    if (id === "parallel_fetch") return parallelAskAvailable;
    if (boxed && TOOLBOX_TOOLS.includes(id)) return false;
    return true;
  });
  const tools = toolIds.map((id) => `- ${id} ${copy.toolLines[id]}`);
  if (boxed && toolboxModes(offTools).length > 0) tools.push(`- ${EXTRA_SEARCH} ${copy.toolLines[EXTRA_SEARCH]}`);
  const searchVsFetch = boxed && toolboxModes(offTools).includes("research") ? copy.searchVsFetch.replace("call research ", "call extra_search mode research ").replace("调用 research", "调用 extra_search 的 research 模式") : copy.searchVsFetch;

  const constraints = [copy.safety, cfg.slashCommands === false ? copy.engineControlSettings : copy.engineControl, searchVsFetch];

  return {
    state: state.join("\n"),
    tools: tools.join("\n"),
    constraints: constraints.join("\n"),
    display: copy.display,
  };
}

// 每段一份内置，语言来自 PROMPT_BUILTIN_LANGS。都不入盘，跟插件更新走。
function buildBuiltinPromptBlocks(cfg) {
  const built = {};
  for (const lang of PROMPT_BUILTIN_LANGS) built[lang] = buildBlocksForLang(cfg, lang);
  const pick = (segment) => Object.fromEntries(PROMPT_BUILTIN_LANGS.map((lang) => [lang, built[lang][segment]]));
  return {
    state: pick("state"),
    tools: pick("tools"),
    constraints: pick("constraints"),
    display: pick("display"),
  };
}

export { TOOL_IDS, composeInjectedPrompt, buildBlocksForLang, buildBuiltinPromptBlocks };
