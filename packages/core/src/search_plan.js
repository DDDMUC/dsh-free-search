// Pure search-mode, fallback-chain and cooldown filtering rules.
// Extracted from src/server/index.js so every host adapter plans searches the
// same way without importing DSH or engine implementations.

export const CORE_SEARCH_PLAN_VERSION = 1;

/**
 * Pick the search mode for one request.
 * Session override wins over an explicit tool engine, which wins over the
 * configured profile/provider fallback.
 */
export function resolveSearchMode({
  requestEngine = "",
  sessionEngine = "",
  provider = "",
  searchProfile = "",
  defaultProvider = "bing",
  isKnownEngine = () => false,
  profileAppliesTo = () => false,
  profileWantsMulti = () => false,
} = {}) {
  const isSelectable = (id) => id === "auto" || id === "multi" || (typeof id === "string" && isKnownEngine(id));
  const explicitEngine = typeof requestEngine === "string" && isSelectable(requestEngine) ? requestEngine : "";
  const chosenSession = typeof sessionEngine === "string" && sessionEngine !== "" && isSelectable(sessionEngine) ? sessionEngine : "";
  const profileDrives = chosenSession === "" && explicitEngine === "" && profileAppliesTo(searchProfile, provider);
  const preferred = chosenSession !== ""
    ? chosenSession
    : explicitEngine !== ""
      ? explicitEngine
      : profileDrives
        ? (profileWantsMulti(searchProfile) ? "multi" : "auto")
        : (provider || defaultProvider);
  return Object.freeze({ explicitEngine, sessionEngine: chosenSession, profileDrives, preferred });
}

/**
 * Build the single-engine fallback chain for a request.
 * `routeEngines` / `enabledEngines` / `isTimeEngine` / `isExplicitOnlyEngine`
 * are passed in by the host/config layer so this module stays dependency-free.
 */
export function planSearchChain({
  query = "",
  preferred = "auto",
  timeRange = null,
  disabledEngines = [],
  fallbackOrder = [],
  customFallbackOrder = false,
  allowedEngines = [],
  chainEnabled = [],
  zhPool,
  enPool,
  poolPolicy = "off",
  customPools = [],
  engineRotation = false,
  rotationOffset = 0,
  keylessFirst = false,
  degoogInstances = [],
  routeEngines,
  enabledEngines,
  isTimeEngine = () => false,
  isExplicitOnlyEngine = () => false,
} = {}) {
  if (typeof routeEngines !== "function" || typeof enabledEngines !== "function") {
    throw new TypeError("routeEngines and enabledEngines are required");
  }
  const disabledSet = new Set(Array.isArray(disabledEngines) ? disabledEngines : []);
  let preferredSkippedReason = null;
  let chain;
  if (preferred === "auto") {
    chain = routeEngines(query, {
      timeRange: Boolean(timeRange),
      disabledEngines,
      allowedEngines,
      fallbackOrder,
      chainEnabled,
      zhPool: Array.isArray(zhPool) ? zhPool : undefined,
      poolPolicy,
      enPool: Array.isArray(enPool) ? enPool : undefined,
      customPools,
      engineRotation: engineRotation === true,
      rotationOffset,
      keylessFirst: keylessFirst === true,
    });
  } else {
    const enabledOrder = enabledEngines(disabledEngines, fallbackOrder, allowedEngines, chainEnabled);
    if (disabledSet.has(preferred)) preferredSkippedReason = "disabled";
    if (timeRange) {
      const timeEngines = enabledOrder.filter((engine) => isTimeEngine(engine));
      const preferredFirst = [preferred].filter((engine) => !disabledSet.has(engine) && isTimeEngine(engine));
      const otherTime = timeEngines.filter((engine) => engine !== preferred);
      const noTime = enabledOrder.filter((engine) => !isTimeEngine(engine) && engine !== preferred);
      chain = [...preferredFirst, ...otherTime, ...noTime];
      if (!disabledSet.has(preferred) && !isTimeEngine(preferred)) preferredSkippedReason = "time-filter";
    } else {
      const preferredFirst = disabledSet.has(preferred) ? [] : [preferred];
      const others = enabledOrder.filter(
        (engine) => engine !== preferred && (customFallbackOrder || !isExplicitOnlyEngine(engine))
      );
      chain = [...preferredFirst, ...others];
    }
  }
  const degoogReady = Array.isArray(degoogInstances) && degoogInstances.some((entry) => String(entry ?? "").trim() !== "");
  chain = [...new Set(chain)].filter((engine) => !disabledSet.has(engine) && (engine !== "degoog" || degoogReady || engine === preferred));
  if (chain.length === 0) throw new Error("all search engines are disabled");
  return Object.freeze({ chain, preferredSkippedReason });
}

/**
 * Remove engines that are cooling down from the chain.
 * Returns preferred failure metadata separately so the caller can keep an
 * upstream multi-search failure as the preferred failure when applicable.
 */
export function filterCoolingChain({
  chain = [],
  preferred = "",
  now = Date.now(),
  isCoolingDown = () => false,
  isSessionCooldown = () => false,
} = {}) {
  const cooling = chain.filter((engine) => isCoolingDown(engine, now));
  const filtered = cooling.length > 0 ? chain.filter((engine) => !cooling.includes(engine)) : chain.slice();
  let preferredFailure = null;
  let preferredFailureClass = null;
  if (cooling.length > 0 && cooling.includes(preferred)) {
    preferredFailure = typeof isSessionCooldown === "function" && isSessionCooldown(preferred)
      ? "after a terminal quota/auth failure"
      : "after an anti-bot block";
    preferredFailureClass = "cooldown";
  }
  if (filtered.length === 0) throw new Error("all search engines are unavailable (disabled or cooling down)");
  return Object.freeze({ chain: filtered, cooling, preferredFailure, preferredFailureClass });
}
