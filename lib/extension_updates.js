// Check installed extension packages against the npm registry.
import { isValidPackageName, MINIMUM_RELEASE_AGE_MS } from "./external_install.js";
import { fetchPackageLatestVersion, fetchPackagePublishedAt } from "./npm_version.js";

export function compareExtensionVersions(a, b) {
  const na = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const nb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((na[i] ?? 0) > (nb[i] ?? 0)) return 1;
    if ((na[i] ?? 0) < (nb[i] ?? 0)) return -1;
  }
  return 0;
}

export function collectExtensionUpdateTargets({ installed = [], researchInstalled = [] } = {}) {
  const targets = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(installed) ? installed : []), ...(Array.isArray(researchInstalled) ? researchInstalled : [])]) {
    const packageName = typeof item?.packageName === "string" ? item.packageName.trim() : "";
    if (!isValidPackageName(packageName) || seen.has(packageName)) continue;
    seen.add(packageName);
    targets.push({
      packageName,
      current: typeof item?.version === "string" ? item.version.trim() : "",
    });
  }
  return targets;
}

export async function checkExtensionUpdates({
  installed = [],
  researchInstalled = [],
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = 10000,
  withReleaseAge = true,
  now = Date.now(),
} = {}) {
  const targets = collectExtensionUpdateTargets({ installed, researchInstalled });
  return await Promise.all(targets.map(async (target) => {
    const latest = await fetchPackageLatestVersion(target.packageName, { fetchImpl, signal, timeoutMs });
    const current = target.current;
    const hasUpdate = Boolean(latest && current && compareExtensionVersions(latest, current) > 0);
    let publishedAt = null;
    let cooldownUntil = null;
    let cooling = false;
    if (withReleaseAge && latest && hasUpdate) {
      publishedAt = await fetchPackagePublishedAt(target.packageName, latest, { fetchImpl, signal, timeoutMs });
      const publishedMs = publishedAt === null ? NaN : Date.parse(publishedAt);
      if (Number.isFinite(publishedMs)) {
        cooldownUntil = new Date(publishedMs + MINIMUM_RELEASE_AGE_MS).toISOString();
        cooling = now < publishedMs + MINIMUM_RELEASE_AGE_MS;
      }
    }
    return {
      packageName: target.packageName,
      current,
      latest,
      hasUpdate,
      publishedAt,
      cooldownUntil,
      cooling,
    };
  }));
}

export async function autoUpdateExtensionPackages({
  installed = [],
  researchInstalled = [],
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = 10000,
  update = async () => ({ ok: false, code: "update-failed", message: "extension updater is not wired" }),
  readVersion = () => "",
} = {}) {
  const updates = await checkExtensionUpdates({
    installed,
    researchInstalled,
    fetchImpl,
    signal,
    timeoutMs,
    withReleaseAge: false,
  });
  const updated = [];
  const failed = [];
  for (const item of updates) {
    if (!item.hasUpdate) continue;
    let result;
    try {
      result = await update(item.packageName);
    } catch (error) {
      result = { ok: false, code: "update-failed", message: error instanceof Error ? error.message : String(error) };
    }
    if (result?.ok !== true) {
      failed.push({
        packageName: item.packageName,
        current: item.current,
        latest: item.latest,
        code: result?.code ?? "update-failed",
        message: result?.message ?? "extension update failed",
      });
      continue;
    }
    let after = "";
    try {
      after = String(readVersion(item.packageName) ?? "");
    } catch {
      after = "";
    }
    if (item.current && after && compareExtensionVersions(after, item.current) <= 0) {
      failed.push({
        packageName: item.packageName,
        current: item.current,
        latest: item.latest,
        code: "update-noop",
        message: `package manager finished but ${item.packageName} is still ${after}`,
      });
      continue;
    }
    updated.push(item.packageName);
  }
  return { updated, failed };
}
