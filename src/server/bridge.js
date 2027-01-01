// Server module (bridge); edit here and run `npm run build`.
import { SettingsConflictError } from "@deepseek-ai/dsh-settings";
import fs from "node:fs";
import { begin as activityBegin, runWith as activityRunWith, withToolScope as activityWithToolScope, noteCacheHit as activityNoteCacheHit, currentRun as activityCurrentRun, engineStart as activityEngineStart, engineEnd as activityEngineEnd, finish as activityFinish, snapshot as activitySnapshot, clear as activityClear, noteHook as activityNoteHook, noteMiss as activityNoteMiss, stats as activityStats, scoped as activityScoped, attachResult as activityAttachResult, payload as activityPayload, setPersistEnabled as activitySetPersistEnabled } from "../../lib/activity.js";
import path from "node:path";
import { exec, execFile } from "node:child_process";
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
import { installStatus, isValidPackageName, startInstall, startUpdate, startRemove, resolvePnpm, pnpmInvocation } from "../../lib/external_install.js";
import { autoUpdateExtensionPackages, checkExtensionUpdates } from "../../lib/extension_updates.js";
import { autoInstallMigrations, isPackageInstalled, readMigrationManifest } from "../../lib/engine_migrations.js";
import { ALL_ENGINES, KEYLESS_ENGINES, KEY_REQUIRED_ENGINES, OPTIONAL_KEY_ENGINES, SETUP_REQUIRED_ENGINES, ENGINE_CAPABILITIES, TIME_ENGINES, EXPLICIT_ONLY_ENGINES, DEFAULT_FALLBACK_ORDER, FALLBACK_CATALOG, DEFAULT_CHAIN_ENABLED, fallbackCatalogWith } from "../../lib/engine_meta.js";
import { rememberSecret, redactSecrets, environmentSecrets } from "../../lib/redact.js";
import { DDG_HTML_URL, DDG_LITE_URL, BING_URL, TAVILY_URL, FIRECRAWL_URL, FIRECRAWL_KEYLESS_COOLDOWN_MS, firecrawlKeylessBlock, proxyFingerprint, PARALLEL_URL, PARALLEL_MCP_URL, PARALLEL_USER_AGENT, KEENABLE_URL, KEENABLE_MCP_URL, SERPBASE_URL, SERPLY_URL, YOUCOM_URL, YOUCOM_FREE_URL, YOUCOM_KEYS_LINK, DOUBAO_SEARCH_URL, ZHIHU_MCP_URL, USER_AGENT, ACCEPT_LANG, activeAcceptLanguage, LANG_PROFILES, MARKET_TO_LANG, TIME_RANGES, DAYS_BY_RANGE, KEENABLE_REL, SEARXNG_TIME, isoDaysAgo, parseTimeRange, approximateTimeRange, decodeEntities, SNIPPET_NOISE, cleanSnippet, SNIPPET_MAX_BY_ENGINE, snippetCap, stripTags, extractDdgUrl, uniqueSources, fetchHtml, fetchHtmlWithRetry, SEARXNG_INSTANCES, ANYSEARCH_URL, EXA_MCP_URL, activeOutputLanguage, isFirecrawlKeylessRefusal, isFirecrawlKeylessBlocked, splitApiKeys, markFirecrawlKeylessBlocked, acceptLanguageFor, setActiveAcceptLanguage, searchLanguage, configLanguage, outputLanguage, setActiveOutputLanguage, getActiveOutputLanguage, stripZhihuTracking } from "../../lib/engines/shared.js";
import { searchAnysearch, resetIgnoredAnysearchKey } from "../../lib/engines/anysearch.js";
import { FREE_SEARCH_NS, BRIDGE_PREFIX, PACKAGE_VERSION, SEARCH_MODES, externalFailures, setExternalEngines, externalEngineStatus, externalDiscoveryFailures, PLUGIN_NPM_URL, PLUGIN_REPO_URL, fetchLatestVersion, installedVersion, compareVersions, detectInstallMode, KEY_REF_MAP, dshHomeDir } from "./config.js";
import { removeLocalPluginData, removeDeepResearchReports } from "../../lib/restore.js";
import { resolveReportDir } from "../../lib/deep_research.js";
import { QUOTA_CREDENTIAL_REFS } from "../../lib/quota_status.js";
import { autoDefaultProvider } from "./uncertainty.js";

function parseAuthority(authority) {
  try {
    return new URL("http://" + authority);
  } catch {
    return null;
  }
}

function isLoopbackAddress(address) {
  const value = String(address ?? "");
  return value === "127.0.0.1" || value === "::1" || value === "::ffff:127.0.0.1" || /^127\./.test(value);
}

function isLoopbackHostname(hostname) {
  if (hostname === "localhost" || hostname === "[::1]" || hostname === "::1") return true;
  const parts = hostname.split(".");
  return parts.length === 4 && parts[0] === "127" && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

// 与宿主的 isTrustedAuthority 同规则：无端口条目匹配任意端口，带端口条目精确匹配。
function matchesTrustedAuthority(hostUrl, entry) {
  const entryUrl = parseAuthority(entry);
  if (entryUrl === null) return false;
  return entryUrl.port === "" ? entryUrl.hostname === hostUrl.hostname : entryUrl.host === hostUrl.host;
}

const MAX_JSON_BODY_BYTES = 64 * 1024;

// #84：桥接接口的 Host 围栏。DSH 宿主对 /api 已做同样的 Browser-trust 围栏并完成
// 鉴权：放行 loopback、监听绑定的 IP 字面量，以及 --trusted-host / --public-url
// 声明的 authority。插件此前只认 loopback，VPS / 反向代理下配置页会整体 403。
const bridgeTrust = { hosts: [], publicHost: "" };

/**
 * Merge a host-provided authority list into the bridge trust set. The host has
 * already validated these entries; keep the bridge's copy de-duplicated.
 */
function rememberTrustedHosts(value, trust = bridgeTrust) {
  if (!Array.isArray(value)) return;
  const entries = value
    .filter((entry) => typeof entry === "string" && entry.trim() !== "")
    .map((entry) => entry.trim());
  if (entries.length === 0) return;
  trust.hosts = [...new Set([...trust.hosts, ...entries])];
}

/**
 * The authority a Web runtime advertises. `webApp` is present in both the
 * `dsh web` and DSH Desktop compositions; `webStartup` is only present in the
 * former, so Desktop needs this fallback to trust its configured public URL.
 */
function advertisedHostOf(webApp) {
  try {
    const url = webApp?.getAdvertisedUrl?.();
    return typeof url === "string" && url.trim() !== "" ? new URL(url).host : "";
  } catch {
    return "";
  }
}

function isBridgeRequestAllowed(request, trust = bridgeTrust) {
  const host = request.headers.host;
  if (typeof host !== "string") return false;
  const hostUrl = parseAuthority(host);
  if (hostUrl === null) return false;
  // 跨站发起的请求一律拒绝（防 confused deputy）；同源请求才继续看 Host。
  if (request.headers["sec-fetch-site"] === "cross-site") return false;
  const origin = request.headers.origin;
  if (origin !== undefined) {
    try {
      if (new URL(origin).host !== hostUrl.host) return false;
    } catch {
      return false;
    }
  }
  if (isLoopbackHostname(hostUrl.hostname)) return isLoopbackAddress(request.socket.remoteAddress);
  if (trust.hosts.some((entry) => matchesTrustedAuthority(hostUrl, entry))) return true;
  if (trust.publicHost && matchesTrustedAuthority(hostUrl, trust.publicHost)) return true;
  // 直接绑定非 loopback 地址（--host 192.168.x.x / 公网 IP）时，Host 就是绑定地址。
  const localAddress = request.socket.localAddress;
  if (typeof localAddress === "string" && localAddress !== "0.0.0.0" && localAddress !== "::") {
    const local = parseAuthority(localAddress.includes(":") ? `[${localAddress}]` : localAddress);
    if (local !== null && local.hostname === hostUrl.hostname) return true;
  }
  return false;
}

function writeJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "referrer-policy": "no-referrer" });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk;
    size += buffer.length;
    if (size > MAX_JSON_BODY_BYTES) return undefined;
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function toView(descriptor) {
  // 只回设置页真正读的字段。宿主的 describe() 会给每个 profile entry 附一整份
  // schema（我们这个是 8.9KB），而设置页从不读它——它按固定字段列表渲染。
  // base / user / revision 同理，一并省掉。
  return {
    ns: String(descriptor.ns),
    value: descriptor.value,
    // 「这份配置是用户自己写的，还是从默认值来的」。宿主的 user 层就是用户显式
    // 保存过的字段；第一版的白名单默认值要靠它判断，否则更新到新版本会覆盖掉
    // 用户已经选过的引擎。只回一个布尔，`user` 本身仍然不出这个函数。
    userSet: userFields(descriptor.user),
    ...(descriptor.secrets === undefined
      ? {}
      : { secrets: descriptor.secrets.map((secret) => ({ path: [...secret.path], set: secret.set })) }),
  };
}

/** Which top-level fields the user has explicitly saved, as a lookup. */
function userFields(user) {
  const fields = new Set();
  if (user !== null && typeof user === "object") {
    for (const key of Object.keys(user)) fields.add(key);
  }
  return [...fields];
}

/**
 * The plugin's exact routes are longer than DSH's `/api` prefix, so they run
 * before the host's admission check. Ask the connection service for the same
 * decision; if it is unavailable, fail closed instead of exposing the bridge.
 */
function bridgeAuthRejection(request, connection) {
  if (connection === undefined || connection === null) return 503;
  // Newer DSH exposes admit(); older DSH exposes requestRejection.
  const admit = connection.admit;
  if (typeof admit === "function") {
    try {
      const admission = admit.call(connection, request);
      if (admission && typeof admission === "object" && "rejection" in admission) {
        return admission.rejection;
      }
      if (admission && typeof admission === "object" && "peer" in admission) {
        return undefined;
      }
      return 503;
    } catch {
      return 503;
    }
  }
  const reject = connection.requestRejection;
  if (typeof reject !== "function") return 503;
  try {
    return reject.call(connection, request) ?? undefined;
  } catch {
    return 503;
  }
}

function makeBridgeRoutes(settings, search, testEngine, getCredentials, getConfig = () => ({}), doctor = async () => "", connection = () => undefined, extensions = {}, sessionPolicy = {}, deepResearch = {}, webAccess = {}, quota = {}) {
  const allowlisted = () =>
    settings
      .describe({ redactSecrets: true })
      .filter((descriptor) => String(descriptor.ns) === FREE_SEARCH_NS)
      .map((descriptor) => String(descriptor.ns));

  const handlers = {
    // #107 follow-up: undoing the provider takeover is an explicit action. Doing
    // it in a dispose hook would mutate web settings during reloads and rebuild
    // the web service twice, so the settings page offers this instead.
    async restoreOfficialProvider() {
      let value = {};
      try {
        const descriptor = settings.describe({ redactSecrets: true }).find((entry) => String(entry.ns) === "web");
        value = descriptor?.value ?? {};
      } catch {}
      const ops = [];
      if (value.searchProvider === "ddg") ops.push({ op: "set", path: ["searchProvider"], value: "deepseek-official" });
      if (value.fetchProvider === "fs-quality-fetch") ops.push({ op: "set", path: ["fetchProvider"], value: "http" });
      if (ops.length === 0) return { ok: true, value: { changed: false, fields: [] } };
      try {
        await settings.mutate("web", ops);
        return { ok: true, value: { changed: true, fields: ops.map((op) => op.path[0]) } };
      } catch (error) {
        return {
          ok: false,
          code: "restore-failed",
          message: error instanceof Error ? error.message : String(error),
        };
      }
    },
    async checkUpdate() {
      if (typeof extensions.ready === "function") {
        try { await extensions.ready(); } catch {}
      }
      const installed = extensions.installed ? extensions.installed() : [];
      const researchInstalled = extensions.researchInstalled ? extensions.researchInstalled() : [];
      const [latest, extensionUpdates] = await Promise.all([
        fetchLatestVersion(),
        checkExtensionUpdates({ installed, researchInstalled, withReleaseAge: true }),
      ]);
      if (latest === null) {
        return {
          ok: false,
          code: "update-check-failed",
          message: "could not reach the npm registry (network/proxy) - check your connection",
          extensions: extensionUpdates,
        };
      }
      const cmp = compareVersions(latest, PACKAGE_VERSION);
      const mode = detectInstallMode();
      return {
        ok: true,
        value: {
          current: PACKAGE_VERSION,
          latest,
          hasUpdate: cmp > 0,
          updateUrl: PLUGIN_NPM_URL,
          repoUrl: PLUGIN_REPO_URL,
          // 可一键升级：npm 真安装时 true；本地 link 开发模式 false（升级请 git pull 源码）
          installable: mode !== null && !mode.isLink,
          installMode: mode?.isLink ? "link" : mode !== null ? "registry" : "unknown",
          extensions: extensionUpdates,
        },
      };
    },
    // 一键升级：仅在 npm 真安装模式下执行 pnpm 升级；link 模式拒绝，避免破坏本地开发链路。
    //
    // #163：pnpm 11 默认 minimumReleaseAge = 1440 分钟（24 小时）。刚发布的版本会被
    // 解析阶段过滤掉，pnpm 回退到「够老的」最新版并以 exit 0 结束——于是升级"成功"了
    // 却还是旧版本。这里不再相信退出码，改为读安装结果里真正落下的版本。
    async updatePlugin() {
      const mode = detectInstallMode();
      if (mode === null) {
        return { ok: false, code: "install-not-found", message: "could not locate dsh-free-search in any profile" };
      }
      if (mode.isLink) {
        return {
          ok: false,
          code: "local-link-mode",
          message: "local development install (symlink) - update the source repo instead (git pull), then restart dsh",
        };
      }

      const before = installedVersion(mode.profileDir);
      let stdout = "";
      let stderr = "";
      try {
        // 不能直接 exec("pnpm ...")：桌面版把 pnpm 放在 dsh-runtimes 下，不在 PATH 上
        // （扩展安装路径已经为此改用 resolvePnpm）。这里同样先解析，找不到受管副本
        // 时 pnpmInvocation 会回落到 PATH 上的 pnpm，行为与改动前一致。
        const call = pnpmInvocation(
          ["add", "dsh-free-search@latest"],
          process.platform,
          resolvePnpm({ dshHome: dshHomeDir() }),
        );
        ({ stdout, stderr } = await new Promise((resolve, reject) => {
          execFile(call.command, call.args, { cwd: mode.profileDir, timeout: 120000 }, (error, out, err) => {
            stdout = String(out ?? "");
            stderr = String(err ?? "");
            if (error) {
              const detail = (stderr || stdout || error.message).trim().slice(0, 500);
              reject(Object.assign(new Error(detail), { pnpmOutput: `${stdout}\n${stderr}` }));
            } else {
              resolve({ stdout, stderr });
            }
          });
        }));
      } catch (error) {
        const output = String(error?.pnpmOutput ?? error?.message ?? error);
        // pnpm 的冷却拦截有自己的错误码，单独报出来，别混成一句 "upgrade failed"。
        if (/ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION|minimumReleaseAge/i.test(output)) {
          return {
            ok: false,
            code: "upgrade-blocked",
            message:
              "pnpm refused the requested version: it was published less than 24 hours ago " +
              "(pnpm 11 minimumReleaseAge). Wait for the cooldown to end; the profile's " +
              "minimumReleaseAgeExclude list is used for extension updates instead of a CLI bypass.",
            detail: output.trim().slice(0, 300),
          };
        }
        return {
          ok: false,
          code: "upgrade-failed",
          message: error instanceof Error ? error.message : String(error),
          detail: output.trim().slice(0, 300),
        };
      }

      // 关键：以安装结果为准。pnpm 的退出码 0 只说明命令跑完了，不说明装到了哪个版本。
      const after = installedVersion(mode.profileDir);
      const latest = await fetchLatestVersion();

      if (after === null) {
        return {
          ok: false,
          code: "upgrade-unknown",
          message: "pnpm reported success but the installed version could not be read back; check the profile's node_modules",
          detail: `${stdout}\n${stderr}`.trim().slice(0, 300),
        };
      }

      const stillOld = latest !== null && compareVersions(after, latest) < 0;
      if (stillOld) {
        return {
          ok: false,
          code: "upgrade-blocked",
          message: `the registry has ${latest}, but pnpm installed ${after}. ` +
            "This is usually pnpm 11's 24-hour minimumReleaseAge cooldown refusing a just-published version; " +
            "wait for the cooldown to end before updating.",
          installed: after,
          latest,
          previous: before,
          detail: `${stdout}\n${stderr}`.trim().slice(0, 300),
        };
      }

      // 核心装好后读取「新包」里的迁移清单：旧进程不知道未来版本会搬走哪些引擎，
      // 但新包自带清单；对升级跨越版本边界且用户已配 key 的引擎自动装扩展。
      // 扩展安装失败不影响核心升级成功；旧进程不 rescan（新引擎要重启后才生效）。
      const manifest = readMigrationManifest(path.join(mode.profileDir, "node_modules", "dsh-free-search"));
      const migratedExtensions = await autoInstallMigrations({
        entries: manifest.entries,
        previousVersion: before,
        installedVersion: after,
        isInstalled: (packageName) => isPackageInstalled(mode.profileDir, packageName),
        hasCredential:
          typeof extensions?.hasCredential === "function"
            ? extensions.hasCredential
            : async () => false,
        install: (entry) =>
          startInstall({ profileDir: mode.profileDir, packageName: entry.packageName, dshHome: dshHomeDir() }),
      });

      // 核心升级成功后，顺带检查并自动更新所有已安装扩展（引擎扩展 + 深度研究扩展）。
      // 单个扩展失败不影响核心升级，失败项会带回设置页提示。
      let extensionUpdates = { updated: [], failed: [] };
      try {
        extensionUpdates = await autoUpdateExtensionPackages({
          installed: extensions.installed ? extensions.installed() : [],
          researchInstalled: extensions.researchInstalled ? extensions.researchInstalled() : [],
          update: (packageName) => startUpdate({ profileDir: mode.profileDir, packageName, dshHome: dshHomeDir() }),
          readVersion: (packageName) => {
            try {
              const manifest = JSON.parse(
                fs.readFileSync(path.join(mode.profileDir, "node_modules", ...packageName.split("/"), "package.json"), "utf8"),
              );
              return typeof manifest?.version === "string" ? manifest.version : "";
            } catch {
              return "";
            }
          },
        });
      } catch {
        extensionUpdates = { updated: [], failed: [] };
      }

      return {
        ok: true,
        value: {
          updated: before !== after,
          // 报告的是真正落下的版本，不是 registry 的 latest（两者冷却期内会不同）。
          installed: after,
          latest: latest ?? after,
          previous: before,
          message: before === after
            ? `already on ${after} - restart dsh to apply`
            : `upgraded ${before ?? "?"} → ${after} - restart dsh to apply`,
          output: stdout.trim().slice(0, 200),
          extensions: {
            ...migratedExtensions,
            updated: extensionUpdates.updated,
            updateFailed: extensionUpdates.failed,
          },
        },
      };
    },
    async rawSearch(request) {
      if (request === null || typeof request !== "object" || typeof request.query !== "string" || request.query.length === 0) {
        return { ok: false, code: "search-rejected", message: "malformed bridge search request (query is required)" };
      }
      const maxResults = Math.min(Math.max(Number(request.maxResults) || 5, 1), 10);
      const timeRange = parseTimeRange(request.timeRange);
      // 指定 engine：直测该引擎本身（不走回退链），报告它自己的可用性。
      // auto / multi 是虚拟模式，没有"单引擎本身"可测 → 交给下面的 provider.search，
      // 真实跑一遍路由/并发链路（否则设置页「测试引擎」会对它们报 unknown engine）。
      const engineIsMode = typeof request.engine === "string" && SEARCH_MODES.includes(request.engine);
      if (typeof request.engine === "string" && request.engine.length > 0 && !engineIsMode) {
        if (typeof testEngine !== "function") {
          return { ok: false, code: "search-unavailable", message: "engine test is not wired" };
        }
        try {
          const result = await testEngine(request.engine, request.query, timeRange);
          if (result.ok === false) {
            return { ok: false, code: "engine-failed", message: result.error ?? `${request.engine} failed` };
          }
          return {
            ok: true,
            value: {
              provider: request.engine,
              sources: result.sources ?? [],
              content: result.content ?? "",
            },
          };
        } catch (error) {
          return { ok: false, code: "engine-failed", message: error instanceof Error ? error.message : String(error) };
        }
      }
      if (typeof search !== "function") {
        return { ok: false, code: "search-unavailable", message: "search provider is not wired" };
      }
      try {
        const result = await search({ ...request, maxResults, timeRange });
        return {
          ok: true,
          value: {
            // 实际使用的引擎：provider.search 在成功时返回 provider 字段
            provider: result.provider || request.engine || request.provider || autoDefaultProvider,
            sources: result.sources ?? [],
            content: result.content ?? "",
            // 缓存命中标记：provider.search 成功路径标记 _cache（hit=命中缓存，miss=真实搜索）
            cache: result._cache === "hit" ? "hit" : "miss",
          },
        };
      } catch (error) {
        return { ok: false, code: "search-failed", message: error instanceof Error ? error.message : String(error) };
      }
    },
    // 诊断文本：设置页的「诊断」按钮直接显示这一段。
    async doctorReport() {
      try {
        return { ok: true, value: { text: await doctor() } };
      } catch (error) {
        return { ok: false, code: "doctor-failed", message: String(error?.message ?? error) };
      }
    },
    // 导出用诊断文本：与 doctorReport 同源，但隐藏本机路径并再次脱敏。
    async diagnosticsReport() {
      try {
        return { ok: true, value: { text: await doctor({ redact: true }) } };
      } catch (error) {
        return { ok: false, code: "diagnostics-failed", message: String(error?.message ?? error) };
      }
    },
    async describe() {
      const descriptors = settings.describe({ redactSecrets: true });
      return {
        ok: true,
        value: {
          namespaces: allowlisted()
            .map((ns) => descriptors.find((descriptor) => String(descriptor.ns) === ns))
            .filter((descriptor) => descriptor !== undefined)
            .map(toView),
          writable: settings.writable !== false,
          // provider 为空时实际会用的引擎（设置页用它显示"自动"）
          effectiveProvider: getConfig().provider || autoDefaultProvider,
          // 引擎能力（keyless / optionalKey / setup）只在服务端定义一次，设置页直接用，
          // 不再自己在客户端抄一份 NO_KEY_ENGINES / OPTIONAL_KEY_ENGINES。
          engineCapabilities: ENGINE_CAPABILITIES,
          optionalKeyEngines: OPTIONAL_KEY_ENGINES,
          keylessEngines: KEYLESS_ENGINES,
          // 装了哪些外部引擎、各自需要什么凭据。设置页下一期用它渲染分段，
          // 现在先回传，让「已安装但未勾选」这件事在数据面就成立。
          externalEngines: externalEngineStatus(),
          externalFailures: externalDiscoveryFailures(),
          // 本地首次运行标记（{ firstRun, firstRunAt, firstVersion, ... }），不上报任何地方。
          install: extensions.installState?.() ?? null,
        },
      };
    },
    async mutate(request) {
      const body = request;
      if (body === null || typeof body !== "object" || typeof body.ns !== "string" || !Array.isArray(body.ops)) {
        return { ok: false, code: "settings-rejected", message: "malformed bridge settings request" };
      }
      const { ns } = body;
      if (!allowlisted().includes(ns)) {
        return { ok: false, code: "settings-not-exposed", message: `settings namespace "${ns}" is not exposed` };
      }
      const expectedRevision = typeof body.expectedRevision === "number" ? body.expectedRevision : undefined;
      try {
        await settings.mutate(ns, body.ops, expectedRevision);
        // 设置页保存了 AnySearch key：允许下次再试（不删除存储，仅解除本进程忽略）
        if (body.ops.some((op) => op && op.op === "set" && Array.isArray(op.path) && op.path[0] === "anysearchApiKey")) {
          resetIgnoredAnysearchKey();
        }
      } catch (error) {
        if (error instanceof SettingsConflictError) {
          return { ok: false, code: "settings-conflict", message: error.message };
        }
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, code: "internal", message };
      }
      const descriptor = settings.describe({ redactSecrets: true }).find((candidate) => String(candidate.ns) === ns);
      if (descriptor === undefined) {
        return { ok: false, code: "internal", message: `settings namespace "${ns}" was disposed after the mutate` };
      }
      return { ok: true, value: toView(descriptor) };
    },
    // 凭据中心：查询各引擎 key 的配置状态（value 不返回，只返回是否已配置）
    async credentialsStatus() {
      const credentials = getCredentials();
      if (!credentials) return { ok: false, code: "credentials-unavailable", message: "credentials service is not available" };
      const configured = {};
      // 一次并发，而不是 32 次串行往返。凭证中心是本地服务，并发是安全的。
      const entries = Object.entries(KEY_REF_MAP);
      const results = await Promise.all(
        entries.map(([, ref]) =>
          Promise.resolve()
            .then(() => credentials.describe(ref))
            .then((info) => info !== undefined && info.configured === true)
            .catch(() => false)
        )
      );
      for (let i = 0; i < entries.length; i += 1) configured[entries[i][0]] = results[i];
      return { ok: true, value: { configured, available: true } };
    },
    // 凭据中心：写入一个引擎 key（ref 白名单限定）
    async credentialsSet(request) {
      const credentials = getCredentials();
      if (!credentials) return { ok: false, code: "credentials-unavailable", message: "credentials service is not available" };
      const { key, value } = request ?? {};
      const ref = KEY_REF_MAP[key] ?? QUOTA_CREDENTIAL_REFS[key];
      if (!ref) return { ok: false, code: "credentials-rejected", message: `unknown credential key "${key}"` };
      if (typeof value !== "string" || value.trim().length === 0) {
        return { ok: false, code: "credentials-rejected", message: "value is required" };
      }
      try {
        await credentials.set(ref, value.trim());
        // 用户写入新 AnySearch key：允许下次请求再试（仅忽略同值坏 key，不删除存储）
        if (key === "anysearchApiKey") resetIgnoredAnysearchKey();
        return { ok: true, value: { ref, set: true } };
      } catch (error) {
        return { ok: false, code: "credentials-write-failed", message: error instanceof Error ? error.message : String(error) };
      }
    },
    // 凭据中心：删除一个引擎 key
    async credentialsUnset(request) {
      const credentials = getCredentials();
      if (!credentials) return { ok: false, code: "credentials-unavailable", message: "credentials service is not available" };
      const { key } = request ?? {};
      const ref = KEY_REF_MAP[key] ?? QUOTA_CREDENTIAL_REFS[key];
      if (!ref) return { ok: false, code: "credentials-rejected", message: `unknown credential key "${key}"` };
      try {
        await credentials.unset(ref);
        return { ok: true, value: { ref, set: false } };
      } catch (error) {
        return { ok: false, code: "credentials-write-failed", message: error instanceof Error ? error.message : String(error) };
      }
    },
    // 设置页「扩展」区：装了哪些、还能装哪些。
    async extensions() {
      // Wait for startup discovery before reading installed extension state (#261).
      if (typeof extensions.ready === "function") {
        try { await extensions.ready(); } catch {}
      }
      const installed = extensions.installed ? extensions.installed() : [];
      const failures = extensions.failures ? extensions.failures() : [];
      const researchInstalled = extensions.researchInstalled ? extensions.researchInstalled() : [];
      const researchFailures = extensions.researchFailures ? extensions.researchFailures() : [];
      const profileDir = extensions.profileDir ? extensions.profileDir() : null;
      // 每个外部引擎声明了哪些凭据、其中哪些已经配好。
      // 设置页照着这个列表直接渲染输入框——引擎包换一份 requiresKey，
      // 界面跟着变，不用改客户端。
      const credentialsSvc = getCredentials();
      const keysConfigured = {};
      if (credentialsSvc) {
        const names = [...new Set(installed.flatMap((engine) => (Array.isArray(engine.requiresKey) ? engine.requiresKey : [])))];
        const probes = await Promise.all(
          names.map((name) =>
            Promise.resolve()
              .then(() => credentialsSvc.resolve(name))
              .then((resolved) => (resolved?.value ? true : false))
              .catch(() => false)
          )
        );
        names.forEach((name, i) => { keysConfigured[name] = probes[i]; });
      }
      return {
        ok: true,
        value: {
          installed,
          failures,
          researchInstalled,
          researchFailures,
          // 「可安装」只列还没装上的；已装的不重复出现。kind 让设置页把
          // 搜索引擎和 research 扩展分两组渲染，安装/卸载却共用同一条流程。
          installable: [
            ...INSTALLABLE_ENGINES.map((entry) => ({ ...entry, kind: "engine" })).filter(
              (entry) => !installed.some((engine) => engine.packageName === entry.packageName),
            ),
            ...INSTALLABLE_RESEARCH.filter(
              (entry) => !researchInstalled.some((provider) => provider.packageName === entry.packageName),
            ),
          ],
          // 能不能装只看「找不找得到一个可写的 profile」。
          // 本地 link 模式不影响：装的是另一个包，不碰自己那条链接。
          canInstall: profileDir !== null,
          installProfile: profileDir === null ? null : path.basename(profileDir),
          installIsLink: profileDir !== null && extensions.isLink ? extensions.isLink() === true : false,
          // 名字 → 是否已配置。外部引擎的 key 走凭据中心（KEY_REF_MAP 由
          // setExternalEngines 动态补上，credentialsSet 因此能接收它们）。
          keysConfigured,
          credentialsAvailable: credentialsSvc !== undefined && credentialsSvc !== null,
        },
      };
    },
    // 装一个扩展包。包名必须在服务端白名单里：客户端传什么都不作数。
    async extensionsInstall(request) {
      const packageName = typeof request?.packageName === "string" ? request.packageName.trim() : "";
      const entry = installableEngine(packageName) ?? installableResearch(packageName);
      if (entry === undefined) {
        return {
          ok: false,
          code: "not-installable",
          message: `"${packageName}" is not on the installable list — install it with pnpm add instead`,
        };
      }
      const profileDir = extensions.profileDir ? extensions.profileDir() : null;
      if (profileDir === null) {
        return { ok: false, code: "install-not-found", message: "could not locate a dsh profile to install into" };
      }
      // 这里装的是「另一个包」（扩展引擎），不是自己。本地 link 模式指的是本插件
      // 自己那条链接，跟装扩展无关，所以不拦。自升级那条路径仍然拒绝 link 模式。
      const result = await startInstall({ profileDir, packageName, dshHome: dshHomeDir() });
      if (!result.ok) return result;
      // 装完立刻重扫：新引擎进 runner、进 describe，不用重启 dsh。
      if (extensions.rescan) await extensions.rescan();
      return { ok: true, value: { packageName, ...result, engines: extensions.installed ? extensions.installed() : [] } };
    },
    // 更新一个已安装的扩展包到 npm 最新版。
    // 只认「当前确实装着的包名」：不从客户端接受新包安装，第三方扩展也能更新。
    async extensionsUpdate(request) {
      const packageName = typeof request?.packageName === "string" ? request.packageName.trim() : "";
      const installed = extensions.installed ? extensions.installed() : [];
      const researchInstalled = extensions.researchInstalled ? extensions.researchInstalled() : [];
      const known =
        installed.some((engine) => engine.packageName === packageName) ||
        researchInstalled.some((provider) => provider.packageName === packageName);
      if (!known) {
        return {
          ok: false,
          code: "not-installed",
          message: `"${packageName}" is not an installed extension package`,
        };
      }
      const profileDir = extensions.profileDir ? extensions.profileDir() : null;
      if (profileDir === null) {
        return { ok: false, code: "install-not-found", message: "could not locate a dsh profile to update in" };
      }
      const beforeVersion =
        installed.find((engine) => engine.packageName === packageName)?.version ??
        researchInstalled.find((provider) => provider.packageName === packageName)?.version ??
        "";
      const result = await startUpdate({ profileDir, packageName, dshHome: dshHomeDir() });
      if (!result.ok) return result;
      if (extensions.rescan) await extensions.rescan();
      const afterEngines = extensions.installed ? extensions.installed() : [];
      const afterResearch = extensions.researchInstalled ? extensions.researchInstalled() : [];
      const afterVersion =
        afterEngines.find((engine) => engine.packageName === packageName)?.version ??
        afterResearch.find((provider) => provider.packageName === packageName)?.version ??
        "";
      if (beforeVersion && afterVersion && compareVersions(afterVersion, beforeVersion) <= 0) {
        return {
          ok: false,
          code: "update-noop",
          message: `package manager finished but ${packageName} is still ${afterVersion} (expected a newer version)`,
        };
      }
      return { ok: true, value: { packageName, ...result, engines: afterEngines } };
    },
    // 卸载一个扩展包。
    //
    // 只认「当前确实装着的包名」：客户端传什么都不作数。装着的定义是
    // extensions.installed() 里出现过的 packageName —— 安装白名单不是依据，
    // 因为第三方引擎可以不经本插件安装。
    async extensionsRemove(request) {
      const packageName = typeof request?.packageName === "string" ? request.packageName.trim() : "";
      const installed = extensions.installed ? extensions.installed() : [];
      const researchInstalled = extensions.researchInstalled ? extensions.researchInstalled() : [];
      const known =
        installed.some((engine) => engine.packageName === packageName) ||
        researchInstalled.some((provider) => provider.packageName === packageName);
      if (!known) {
        return {
          ok: false,
          code: "not-installed",
          message: `"${packageName}" is not an installed extension package`,
        };
      }
      const profileDir = extensions.profileDir ? extensions.profileDir() : null;
      if (profileDir === null) {
        return { ok: false, code: "install-not-found", message: "could not locate a dsh profile to remove from" };
      }
      const result = await startRemove({ profileDir, packageName, dshHome: dshHomeDir() });
      if (!result.ok) return result;
      // 卸完立刻重扫：runner、凭据槽位、describe 清单都要跟着消失。
      if (extensions.rescan) await extensions.rescan();
      return { ok: true, value: { packageName, ...result, engines: extensions.installed ? extensions.installed() : [] } };
    },
    // 安装进度：阶段 + 真实包计数，没有百分比（详见 docs/engine-extension-plan.md §6.3）。
    async extensionsProgress(request) {
      const packageName = typeof request?.packageName === "string" ? request.packageName.trim() : "";
      if (!isValidPackageName(packageName)) {
        return { ok: false, code: "invalid-package-name", message: `"${packageName}" is not a valid package name` };
      }
      return { ok: true, value: installStatus(packageName) };
    },
  };

  const guard = (req, res) => {
    const rejection = bridgeAuthRejection(req, connection());
    if (rejection !== undefined) {
      const error = rejection === 401 || rejection === 403
        ? "host authentication required"
        : "bridge admission unavailable";
      writeJson(res, rejection, { error });
      return false;
    }
    if (!isBridgeRequestAllowed(req)) {
      writeJson(res, 403, { error: "requests must come from the local host or a configured trusted host" });
      return false;
    }
    if (req.method !== "POST") {
      writeJson(res, 405, { error: "method not allowed: " + (req.method ?? "") });
      return false;
    }
    return true;
  };

  const postJsonRoute = (subpath, rejectCode, handler) => ({
    kind: "exact",
    path: `${BRIDGE_PREFIX}/${subpath}`,
    handler: async (req, res) => {
      if (!guard(req, res)) return;
      const body = await readJsonBody(req);
      if (body === undefined) {
        writeJson(res, 400, { ok: false, code: rejectCode, message: "malformed JSON body" });
        return;
      }
      writeJson(res, 200, await handler(body));
    },
  });

  const wiredCall = (target, method, code, message) => (body) =>
    typeof target?.[method] === "function" ? target[method](body) : { ok: false, code, message };

  return [
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/describe`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, await handlers.describe());
      },
    },
    postJsonRoute("mutate", "settings-rejected", (body) => handlers.mutate(body)),
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/credentials-status`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, await handlers.credentialsStatus());
      },
    },
    postJsonRoute("credentials-set", "credentials-rejected", (body) => handlers.credentialsSet(body)),
    postJsonRoute("credentials-unset", "credentials-rejected", (body) => handlers.credentialsUnset(body)),
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/doctor`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, await handlers.doctorReport());
      },
    },
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/diagnostics`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, await handlers.diagnosticsReport());
      },
    },
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/restore-provider`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = (await readJsonBody(req)) ?? {};
        const result = await handlers.restoreOfficialProvider();
        if (!result.ok) {
          writeJson(res, 200, result);
          return;
        }
        const value = { ...(result.value ?? {}) };
        if (body?.cleanLocalData === true) {
          value.localData = removeLocalPluginData();
        }
        if (body?.cleanReports === true) {
          value.reports = removeDeepResearchReports({ reportDir: resolveReportDir(getConfig()) });
        }
        if (body?.cleanApiKeys === true) {
          const removed = [];
          const failed = [];
          const credentialsSvc = getCredentials();
          const refs = [...new Set([...Object.values(KEY_REF_MAP), ...Object.keys(LEGACY_EXTERNAL_KEY_FIELDS ?? {})])];
          if (credentialsSvc) {
            for (const ref of refs) {
              try {
                const existing = await credentialsSvc.resolve(ref);
                if (typeof existing === "string" && existing.length > 0) {
                  await credentialsSvc.unset(ref);
                  removed.push(ref);
                }
              } catch (error) {
                failed.push({ target: ref, error: String(error?.message ?? error) });
              }
            }
          }
          try {
            const cfg = getConfig() ?? {};
            const keyFields = [...new Set([...Object.keys(KEY_REF_MAP), ...Object.values(LEGACY_EXTERNAL_KEY_FIELDS ?? {})])];
            const ops = [];
            for (const field of keyFields) {
              if (typeof cfg[field] === "string" && cfg[field].length > 0) {
                ops.push({ op: "set", path: [field], value: "" });
              }
            }
            if (ops.length > 0) {
              await settings.mutate(FREE_SEARCH_NS, ops);
              for (const op of ops) removed.push(String(op.path[0]));
            }
          } catch (error) {
            failed.push({ target: "plugin-config", error: String(error?.message ?? error) });
          }
          value.apiKeys = { removed, failed };
        }
        writeJson(res, 200, { ...result, value });
      },
    },
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/check-update`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, await handlers.checkUpdate());
      },
    },
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/update`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, await handlers.updatePlugin());
      },
    },
    postJsonRoute("raw-search", "search-rejected", (body) => handlers.rawSearch(body)),
    // #144：右侧栏「搜索动态」面板的数据面。
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/activity`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = await readJsonBody(req);
        writeJson(res, 200, { ok: true, value: { ...activitySnapshot(body?.sessionId ?? ""), stats: activityStats(body?.sessionId ?? "") } });
      },
    },
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/activity-payload`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = await readJsonBody(req);
        // 正文按需取：快照里只带摘要，避免每 2 秒拖几 MB。
        writeJson(res, 200, { ok: true, value: activityPayload(body?.callId ?? "") });
      },
    },
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/activity-clear`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = await readJsonBody(req);
        activityClear(body?.sessionId ?? "");
        writeJson(res, 200, { ok: true, value: { cleared: true } });
      },
    },
    // #248：右栏「本会话」页查询会话来源/命中规则与读写内存级临时排除。
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/session-policy`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = (await readJsonBody(req)) ?? {};
        writeJson(res, 200, wiredCall(sessionPolicy, "query", "session-policy-unavailable", "session policy is not wired")(body));
      },
    },
    postJsonRoute("session-policy-set", "session-policy-rejected", wiredCall(sessionPolicy, "set", "session-policy-unavailable", "session policy is not wired")),
    // 输入栏联网控制：读取/设置按会话生效的「仅本轮禁搜 / 本会话禁搜 / 恢复」。
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/web-access`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = (await readJsonBody(req)) ?? {};
        writeJson(res, 200, wiredCall(webAccess, "query", "web-access-unavailable", "web access guard is not wired")(body));
      },
    },
    postJsonRoute("web-access-set", "web-access-rejected", wiredCall(webAccess, "set", "web-access-unavailable", "web access guard is not wired")),
    // 右栏「额度」页：只读查询已配置引擎的账户/用量接口，不写入任何状态。
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/quota`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = (await readJsonBody(req)) ?? {};
        writeJson(res, 200, await wiredCall(quota, "query", "quota-unavailable", "quota lookup is not wired")(body));
      },
    },
    // 右栏「深度研究」页：状态/报告列表、后台启动、取消、读取、删除、本地打开报告。
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/deep-research-status`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, wiredCall(deepResearch, "status", "deep-research-unavailable", "deep research is not wired")());
      },
    },
    postJsonRoute("deep-research-start", "deep-research-rejected", wiredCall(deepResearch, "start", "deep-research-unavailable", "deep research is not wired")),
    postJsonRoute("deep-research-cancel", "deep-research-rejected", wiredCall(deepResearch, "cancel", "deep-research-unavailable", "deep research is not wired")),
    postJsonRoute("deep-research-read", "deep-research-rejected", wiredCall(deepResearch, "read", "deep-research-unavailable", "deep research is not wired")),
    postJsonRoute("deep-research-delete", "deep-research-rejected", wiredCall(deepResearch, "delete", "deep-research-unavailable", "deep research is not wired")),
    postJsonRoute("deep-research-reveal", "deep-research-rejected", wiredCall(deepResearch, "reveal", "deep-research-unavailable", "deep research is not wired")),
    // 扩展包：列表 / 安装 / 进度。安装会执行 pnpm，所以包名只认服务端白名单。
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/extensions`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        writeJson(res, 200, await handlers.extensions());
      },
    },
    postJsonRoute("extensions-install", "install-rejected", (body) => handlers.extensionsInstall(body)),
    postJsonRoute("extensions-update", "update-rejected", (body) => handlers.extensionsUpdate(body)),
    postJsonRoute("extensions-remove", "remove-rejected", (body) => handlers.extensionsRemove(body)),
    {
      kind: "exact",
      path: `${BRIDGE_PREFIX}/extensions-progress`,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        const body = await readJsonBody(req);
        writeJson(res, 200, await handlers.extensionsProgress(body ?? {}));
      },
    },
  ];
}
//#endregion

export { parseAuthority, isLoopbackAddress, isLoopbackHostname, matchesTrustedAuthority, MAX_JSON_BODY_BYTES, bridgeTrust, rememberTrustedHosts, advertisedHostOf, isBridgeRequestAllowed, writeJson, readJsonBody, toView, userFields, bridgeAuthRejection, makeBridgeRoutes };
