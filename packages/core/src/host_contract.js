// Host adapter contract for the host-agnostic free-search core (Phase 0).
// Pure JS on purpose: no Node or DSH imports, so every adapter package can
// import it in Node, browsers, workers, or test runners.

export const HOST_CONTRACT_VERSION = 1;
export const EXTENSION_CONTRACT_VERSION = 1;

export const HOST_CAPABILITIES = Object.freeze([
  "search",
  "fetch",
  "academic",
  "imageSearch",
  "quota",
  "extensions",
  "extensionInstall",
  "extensionAutoUpdate",
  "settingsUi",
  "sidebar",
  "sessionPolicy",
  "activityPanel",
  "activityPersistence",
  "systemPrompt",
  "credentials",
  "hostWebSearchTakeover",
  "clientBridge",
  "deepResearch",
  "localCliTool",
  "proxy",
]);

const CAPABILITY_SET = new Set(HOST_CAPABILITIES);

function normalizeCapabilities(input = {}) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("host.capabilities must be an object");
  }
  const out = {};
  for (const key of Object.keys(input)) {
    if (!CAPABILITY_SET.has(key)) throw new TypeError(`unknown host capability "${key}"`);
    if (typeof input[key] !== "boolean") throw new TypeError(`host capability "${key}" must be a boolean`);
    out[key] = input[key];
  }
  return Object.freeze(Object.fromEntries(HOST_CAPABILITIES.map((key) => [key, out[key] === true])));
}

/**
 * Normalize and validate a host adapter.
 *
 * The contract is intentionally small: a host supplies identity, capabilities,
 * credential/storage/logger primitives, and a way to register tool specs. The
 * core keeps all search/fetch/academic logic and calls only through these
 * interfaces.
 */
export function createHostAdapter(spec) {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    throw new TypeError("host adapter must be an object");
  }
  const id = typeof spec.id === "string" ? spec.id.trim().toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new TypeError("host.id must be lowercase letters, digits or hyphens");
  }
  if (typeof spec.displayName !== "string" || spec.displayName.trim() === "") {
    throw new TypeError("host.displayName is required");
  }
  const contractVersion = spec.contractVersion === undefined ? HOST_CONTRACT_VERSION : Number(spec.contractVersion);
  if (contractVersion !== HOST_CONTRACT_VERSION) {
    throw new TypeError(`unsupported host contract version ${contractVersion}`);
  }
  if (!spec.credentials || typeof spec.credentials.resolve !== "function") {
    throw new TypeError("host.credentials.resolve() is required");
  }
  if (!spec.storage || typeof spec.storage.get !== "function" || typeof spec.storage.set !== "function") {
    throw new TypeError("host.storage.get() and host.storage.set() are required");
  }
  if (!spec.logger || typeof spec.logger.info !== "function" || typeof spec.logger.warn !== "function") {
    throw new TypeError("host.logger.info() and host.logger.warn() are required");
  }
  if (typeof spec.registerTools !== "function") {
    throw new TypeError("host.registerTools() is required");
  }
  const capabilities = normalizeCapabilities(spec.capabilities ?? {});
  const locale = spec.locale && typeof spec.locale.get === "function"
    ? spec.locale
    : { get: () => (typeof spec.locale === "string" ? spec.locale : "en") };
  const logger = {
    debug: typeof spec.logger.debug === "function" ? spec.logger.debug.bind(spec.logger) : () => {},
    info: spec.logger.info.bind(spec.logger),
    warn: spec.logger.warn.bind(spec.logger),
    error: typeof spec.logger.error === "function" ? spec.logger.error.bind(spec.logger) : spec.logger.warn.bind(spec.logger),
  };
  return Object.freeze({
    contractVersion,
    id,
    displayName: spec.displayName.trim(),
    capabilities,
    credentials: Object.freeze({
      resolve: spec.credentials.resolve.bind(spec.credentials),
      set: typeof spec.credentials.set === "function" ? spec.credentials.set.bind(spec.credentials) : undefined,
    }),
    storage: Object.freeze({
      get: spec.storage.get.bind(spec.storage),
      set: spec.storage.set.bind(spec.storage),
      delete: typeof spec.storage.delete === "function" ? spec.storage.delete.bind(spec.storage) : undefined,
    }),
    logger: Object.freeze(logger),
    locale: Object.freeze(locale),
    clock: typeof spec.clock === "function" ? spec.clock : Date.now,
    fetch: typeof spec.fetch === "function" ? spec.fetch : globalThis.fetch?.bind(globalThis),
    registerTools: spec.registerTools.bind(spec),
    registerPrompt: typeof spec.registerPrompt === "function" ? spec.registerPrompt.bind(spec) : undefined,
    activitySink: typeof spec.activitySink === "function" ? spec.activitySink : undefined,
    close: typeof spec.close === "function" ? spec.close.bind(spec) : undefined,
  });
}

export function hasHostCapability(host, capability) {
  return Boolean(host?.capabilities?.[capability]);
}

export function normalizeCredentialRequest(descriptor) {
  if (typeof descriptor === "string") {
    const env = descriptor.trim();
    if (env === "") throw new TypeError("credential env name is required");
    return Object.freeze({ env, settings: null, peek: false });
  }
  if (descriptor === null || typeof descriptor !== "object" || Array.isArray(descriptor)) {
    throw new TypeError("credential descriptor must be a string or object");
  }
  const env = typeof descriptor.env === "string" ? descriptor.env.trim() : "";
  const settings = typeof descriptor.settings === "string" && descriptor.settings.trim() !== ""
    ? descriptor.settings.trim()
    : null;
  if (env === "" && settings === null) throw new TypeError("credential descriptor needs env or settings");
  return Object.freeze({ env, settings, peek: descriptor.peek === true });
}

export async function resolveHostCredential(host, descriptor) {
  const request = normalizeCredentialRequest(descriptor);
  const value = await host.credentials.resolve(request);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Parse an extension package's declaration.
 *
 * New host-agnostic packages declare a top-level `freeSearch` object with
 * `{ apiVersion, kind, entry }`. Existing DSH packages use the legacy markers
 * `dsh.freeSearch` (engine) and `dsh.freeResearch` (research); both remain
 * readable so current extension packages keep working.
 */
export function parseExtensionDeclaration(manifest) {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { declared: false };
  }
  const modern = manifest.freeSearch;
  if (modern !== undefined) {
    if (modern === null || typeof modern !== "object" || Array.isArray(modern)) {
      return { declared: true, valid: false, legacy: false, reason: "freeSearch must be an object" };
    }
    const apiVersion = Number(modern.apiVersion);
    if (apiVersion !== EXTENSION_CONTRACT_VERSION) {
      return { declared: true, valid: false, legacy: false, reason: `unsupported extension apiVersion ${modern.apiVersion ?? "?"}` };
    }
    const kind = modern.kind === "research" ? "research" : modern.kind === "engine" ? "engine" : "";
    if (kind === "") return { declared: true, valid: false, legacy: false, reason: "freeSearch.kind must be engine or research" };
    const entry = typeof modern.entry === "string" ? modern.entry.trim() : "";
    if (entry === "") return { declared: true, valid: false, legacy: false, reason: "freeSearch.entry is required" };
    return { declared: true, valid: true, legacy: false, apiVersion, kind, entry };
  }
  const legacyResearch = manifest?.dsh?.freeResearch;
  const legacyEngine = manifest?.dsh?.freeSearch;
  if (typeof legacyResearch === "string" && legacyResearch.trim() !== "") {
    return { declared: true, valid: true, legacy: true, apiVersion: EXTENSION_CONTRACT_VERSION, kind: "research", entry: legacyResearch.trim() };
  }
  if (typeof legacyEngine === "string" && legacyEngine.trim() !== "") {
    return { declared: true, valid: true, legacy: true, apiVersion: EXTENSION_CONTRACT_VERSION, kind: "engine", entry: legacyEngine.trim() };
  }
  return { declared: false };
}

/**
 * Current support matrix for the three real adapters. `true` means the host
 * adapter implements it (or the generic adapter exposes it); `false` means the
 * capability should degrade cleanly instead of being emulated.
 */
export const HOST_STATE = Object.freeze({
  dsh: Object.freeze({
    id: "dsh",
    displayName: "DeepSeek Harness",
    packageName: "dsh-free-search",
    target: "packages/adapters/dsh",
    capabilities: Object.freeze({
      search: true, fetch: true, academic: true, imageSearch: true, quota: true,
      extensions: true, extensionInstall: true, extensionAutoUpdate: true,
      settingsUi: true, sidebar: true, sessionPolicy: true, activityPanel: true,
      activityPersistence: true, systemPrompt: true, credentials: true,
      hostWebSearchTakeover: true, clientBridge: true, deepResearch: true,
      localCliTool: true, proxy: true,
    }),
  }),
  "pi-roam": Object.freeze({
    id: "pi-roam",
    displayName: "Pi Roam",
    packageName: "any-free-search",
    target: "packages/adapters/pi-roam",
    capabilities: Object.freeze({
      search: true, fetch: true, academic: true, imageSearch: true, quota: false,
      extensions: false, extensionInstall: false, extensionAutoUpdate: false,
      settingsUi: true, sidebar: true, sessionPolicy: true, activityPanel: true,
      activityPersistence: true, systemPrompt: false, credentials: true,
      hostWebSearchTakeover: false, clientBridge: false, deepResearch: false,
      localCliTool: false, proxy: true,
    }),
  }),
  mcp: Object.freeze({
    id: "mcp",
    displayName: "MCP (stdio)",
    packageName: "dsh-free-search-mcp",
    target: "packages/adapters/mcp",
    capabilities: Object.freeze({
      search: true, fetch: true, academic: true, imageSearch: true, quota: false,
      extensions: true, extensionInstall: false, extensionAutoUpdate: false,
      settingsUi: false, sidebar: false, sessionPolicy: false, activityPanel: false,
      activityPersistence: false, systemPrompt: false, credentials: true,
      hostWebSearchTakeover: false, clientBridge: false, deepResearch: true,
      localCliTool: true, proxy: true,
    }),
  }),
});

export function validateHostState(state) {
  if (state === null || typeof state !== "object" || Array.isArray(state)) {
    throw new TypeError("host state must be an object");
  }
  if (typeof state.id !== "string" || state.id.trim() === "") throw new TypeError("host state id is required");
  if (typeof state.packageName !== "string" || state.packageName.trim() === "") {
    throw new TypeError(`host state "${state.id}" needs packageName`);
  }
  normalizeCapabilities(state.capabilities ?? {});
  return true;
}

for (const state of Object.values(HOST_STATE)) validateHostState(state);
