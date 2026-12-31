// Client module (bridge); edit here and run `npm run build`.
const BRIDGE_PATH = "api/dsh-free-search-settings";
const bridgeUrl = (endpoint) => {
  try {
    return new URL(`${BRIDGE_PATH}/${endpoint}`, document.baseURI).toString();
  } catch {
    return `/${BRIDGE_PATH}/${endpoint}`;
  }
};
// rc.1: the settings namespace is the profile composition entry id (the
// `web-search-free` row declared by cordis.patch.yml), not the old `free-search`
// section name. Keep in sync with FREE_SEARCH_NS in lib/index.js.
const NS = "web-search-free";

async function bridgeRead(endpoint, body = "{}") {
  const request = () =>
    fetch(bridgeUrl(endpoint), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(15000),
    });
  try {
    return await request();
  } catch (error) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    return request();
  }
}

async function bridgeRestoreProvider(options = {}) {
  const response = await fetch(bridgeUrl("restore-provider"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      cleanLocalData: options?.cleanLocalData === true,
      cleanApiKeys: options?.cleanApiKeys === true,
      cleanReports: options?.cleanReports === true,
    }),
  });
  return response.json();
}

async function bridgeCheckUpdate() {
  const response = await fetch(bridgeUrl("check-update"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return response.json();
}

// 诊断文本由服务端拼好，客户端只负责显示。
async function bridgeDoctor() {
  const response = await fetch(bridgeUrl("doctor"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return response.json();
}

// 导出用诊断文本：服务端已隐藏本机路径并脱敏，可直接贴进 issue。
async function bridgeDiagnostics() {
  const response = await fetch(bridgeUrl("diagnostics"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return response.json();
}

// 打开设置页要读一次配置。卡片（FreeSearchCard）与 apply() 不在同一作用域，
// 又都需要这份数据，所以把 promise 缓存在工厂作用域里：
//   * 只发一次 describe（宿主那次要遍历 profile 里所有插件并序列化 schema）
//   * 写操作之后各调用点自己重新读，不走这个缓存
let sharedDescribePromise = null;
const readSettingsOnce = () => (sharedDescribePromise ??= bridgeDescribe());
// 内容写进设置之后，缓存的那一份就过期了；下一次读要重新发。
const invalidateSettingsCache = () => {
  sharedDescribePromise = null;
};

async function bridgeDescribe() {
  const response = await bridgeRead("describe");
  return response.json();
}

async function bridgeMutate(payload) {
  const response = await fetch(bridgeUrl("mutate"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return response.json();
}

async function bridgeRawSearch(payload) {
  const response = await fetch(bridgeUrl("raw-search"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return response.json();
}

async function bridgeCredentialsStatus() {
  const response = await bridgeRead("credentials-status");
  return response.json();
}

async function bridgeCredentialsSet(key, value) {
  const response = await fetch(bridgeUrl("credentials-set"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, value }),
  });
  return response.json();
}

async function bridgeCredentialsUnset(key) {
  const response = await fetch(bridgeUrl("credentials-unset"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  return response.json();
}

// #144：搜索动态快照。sessionId 为空时服务端返回全局视图。
async function bridgeActivity(sessionId = "") {
  const response = await fetch(bridgeUrl("activity"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId }),
    signal: AbortSignal.timeout(8000),
  });
  return response.json();
}

// 某次调用最终交给模型的正文。按需取：快照里只带摘要。
async function bridgeActivityPayload(callId = "") {
  const response = await fetch(bridgeUrl("activity-payload"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ callId }),
    signal: AbortSignal.timeout(8000),
  });
  return response.json();
}

async function bridgeActivityClear(sessionId = "") {      const response = await fetch(bridgeUrl("activity-clear"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId }),
  });
  return response.json();
}

// 右栏「额度」页：只读查询已配置引擎的账户/用量接口；force=true 绕过服务端短缓存。
async function bridgeQuota(options = {}) {
  const body = { force: options?.force === true };
  const provider = typeof options?.provider === "string" ? options.provider.trim().toLowerCase() : "";
  if (provider) body.provider = provider;
  const response = await bridgeRead("quota", JSON.stringify(body));
  return readBridgeJson(response, "quota");
}

// #248：右栏「本会话」页：当前会话来源、命中规则、排除引擎与本会话手动覆盖。
async function bridgeSessionPolicy(sessionId = "") {
  const response = await bridgeRead("session-policy", JSON.stringify({ sessionId }));
  return readBridgeJson(response, "session-policy");
}

async function bridgeSessionPolicySet(sessionId = "", disabledEngines = []) {
  const response = await bridgeRead("session-policy-set", JSON.stringify({ sessionId, disabledEngines }));
  return readBridgeJson(response, "session-policy-set");
}

// 输入栏联网控制：按会话读取/切换「off | turn | session」。
async function bridgeWebAccess(sessionId = "") {
  const response = await bridgeRead("web-access", JSON.stringify({ sessionId }));
  return readBridgeJson(response, "web-access");
}

async function bridgeWebAccessSet(sessionId = "", mode = "off", options = {}) {
  const payload = { sessionId, mode };
  if (typeof options?.kind === "string" && options.kind) payload.kind = options.kind;
  if (typeof options?.engine === "string" && options.engine) payload.engine = options.engine;
  if (typeof options?.scope === "string" && options.scope) payload.scope = options.scope;
  if (typeof options?.omitTools === "boolean") payload.omitTools = options.omitTools;
  const response = await bridgeRead("web-access-set", JSON.stringify(payload));
  return readBridgeJson(response, "web-access-set");
}

// 右栏「深度研究」页：状态/报告列表、启动、取消、读取正文。
async function bridgeDeepResearchStatus() {
  const response = await bridgeRead("deep-research-status", "{}");
  return readBridgeJson(response, "deep-research-status");
}

async function bridgeDeepResearchStart(query = "", rounds = 2, provider = "") {
  const response = await bridgeRead("deep-research-start", JSON.stringify({ query, rounds, provider }));
  return readBridgeJson(response, "deep-research-start");
}

async function bridgeDeepResearchCancel(jobId = "") {
  const response = await bridgeRead("deep-research-cancel", JSON.stringify({ jobId }));
  return readBridgeJson(response, "deep-research-cancel");
}

async function bridgeDeepResearchRead(name = "") {
  const response = await bridgeRead("deep-research-read", JSON.stringify({ name }));
  return readBridgeJson(response, "deep-research-read");
}

async function bridgeDeepResearchDelete(name = "") {
  const response = await bridgeRead("deep-research-delete", JSON.stringify({ name }));
  return readBridgeJson(response, "deep-research-delete");
}

async function bridgeDeepResearchReveal(name = "") {
  const response = await bridgeRead("deep-research-reveal", JSON.stringify({ name }));
  return readBridgeJson(response, "deep-research-reveal");
}

// 扩展包：列表 / 安装 / 进度。安装可能跑一两分钟，所以请求本身不带超时，
// 由进度轮询告诉用户走到哪一步了。
//
// 四个请求都必须走 readBridgeJson：路由缺失时宿主回的是纯文本 404，
// 直接 response.json() 只会抛 "Unexpected token 'o'"，用户看不出是没重启。
async function bridgeExtensions() {
  const response = await bridgeRead("extensions");
  return readBridgeJson(response, "extensions");
}

async function bridgeExtensionsInstall(packageName) {
  const response = await fetch(bridgeUrl("extensions-install"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ packageName }),
  });
  return readBridgeJson(response, "extensions-install");
}

async function bridgeExtensionsUpdate(packageName) {
  const response = await fetch(bridgeUrl("extensions-update"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ packageName }),
  });
  return readBridgeJson(response, "extensions-update");
}

/**
 * Read a bridge response, tolerating a non-JSON body.
 *
 * A route that is missing from the running process answers 404 with plain
 * text, and JSON.parse on that produces "Unexpected token 'o', ...", which
 * tells the user nothing and hides the actual reason. Report the status and
 * the first bytes instead - that is what makes "restart dsh" obvious.
 */
async function readBridgeJson(response, what) {
  const raw = await response.text();
  try {
    return JSON.parse(raw);
  } catch {
    const snippet = String(raw ?? "").trim().slice(0, 120);
    return {
      ok: false,
      code: response.ok ? "invalid-response" : "route-unavailable",
      message: response.ok
        ? `${what}: the server answered with a non-JSON body (${snippet || "empty"})`
        : `${what} is not available on this dsh process (HTTP ${response.status}${snippet ? ": " + snippet : ""}) - restart dsh so the plugin re-registers its routes`,
    };
  }
}

async function bridgeExtensionsRemove(packageName) {
  const response = await fetch(bridgeUrl("extensions-remove"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ packageName }),
  });
  return readBridgeJson(response, "extensions-remove");
}

async function bridgeExtensionsProgress(packageName) {
  const response = await bridgeRead("extensions-progress", JSON.stringify({ packageName }));
  return readBridgeJson(response, "extensions-progress");
}


export { BRIDGE_PATH, bridgeUrl, NS, bridgeRead, bridgeRestoreProvider, bridgeCheckUpdate, bridgeDoctor, bridgeDiagnostics, sharedDescribePromise, readSettingsOnce, invalidateSettingsCache, bridgeDescribe, bridgeMutate, bridgeRawSearch, bridgeCredentialsStatus, bridgeCredentialsSet, bridgeCredentialsUnset, bridgeActivity, bridgeActivityPayload, bridgeActivityClear, bridgeSessionPolicy, bridgeSessionPolicySet, bridgeWebAccess, bridgeWebAccessSet, bridgeQuota, bridgeDeepResearchStatus, bridgeDeepResearchStart, bridgeDeepResearchCancel, bridgeDeepResearchRead, bridgeDeepResearchDelete, bridgeDeepResearchReveal, bridgeExtensions, bridgeExtensionsInstall, bridgeExtensionsUpdate, readBridgeJson, bridgeExtensionsRemove, bridgeExtensionsProgress };
