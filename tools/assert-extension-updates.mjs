// Extension update checks: npm latest comparison, update job, bridge route and UI wiring.
import assert from "node:assert/strict";
import fs from "node:fs";
import { autoUpdateExtensionPackages, checkExtensionUpdates, collectExtensionUpdateTargets, compareExtensionVersions } from "../lib/extension_updates.js";
import { fetchPackageLatestVersion, npmPackageLatestUrl } from "../lib/npm_version.js";
import { startUpdate } from "../lib/external_install.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("version comparison orders releases and ignores a leading v", () => {
  assert.equal(compareExtensionVersions("0.2.0", "0.1.0"), 1);
  assert.equal(compareExtensionVersions("0.1.0", "0.2.0"), -1);
  assert.equal(compareExtensionVersions("v0.1.0", "0.1.0"), 0);
  assert.equal(compareExtensionVersions("0.10.0", "0.9.9"), 1);
});

await check("update targets dedupe installed and research packages and reject unsafe names", () => {
  const targets = collectExtensionUpdateTargets({
    installed: [
      { packageName: "dsh-free-search-engine-webz", version: "0.1.0" },
      { packageName: "dsh-free-search-engine-webz", version: "0.1.0" },
      { packageName: "../evil", version: "1.0.0" },
      { packageName: "-g", version: "1.0.0" },
    ],
    researchInstalled: [
      { packageName: "dsh-free-search-research-deepresearch", version: "0.2.0" },
    ],
  });
  assert.deepEqual(targets, [
    { packageName: "dsh-free-search-engine-webz", current: "0.1.0" },
    { packageName: "dsh-free-search-research-deepresearch", current: "0.2.0" },
  ]);
});

await check("checkExtensionUpdates queries the registry and reports only newer versions", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes("engine-webz")) return { ok: true, json: async () => ({ version: "0.2.0" }) };
    if (url.includes("research-deepresearch")) return { ok: true, json: async () => ({ version: "0.2.0" }) };
    return { ok: false, json: async () => ({}) };
  };
  const result = await checkExtensionUpdates({
    installed: [{ packageName: "dsh-free-search-engine-webz", version: "0.1.0" }],
    researchInstalled: [{ packageName: "dsh-free-search-research-deepresearch", version: "0.2.0" }],
    fetchImpl,
  });
  assert.equal(calls.filter((url) => url.endsWith("/latest")).length, 2);
  assert.ok(calls.includes("https://registry.npmjs.org/dsh-free-search-engine-webz/latest"));
  assert.ok(calls.includes("https://registry.npmjs.org/dsh-free-search-research-deepresearch/latest"));
  assert.ok(calls.includes("https://registry.npmjs.org/dsh-free-search-engine-webz"));
  const byName = Object.fromEntries(result.map((item) => [item.packageName, item]));
  assert.deepEqual(byName["dsh-free-search-engine-webz"], {
    packageName: "dsh-free-search-engine-webz",
    current: "0.1.0",
    latest: "0.2.0",
    hasUpdate: true,
    publishedAt: null,
    cooldownUntil: null,
    cooling: false,
  });
  assert.equal(byName["dsh-free-search-research-deepresearch"].hasUpdate, false);
  assert.equal(byName["dsh-free-search-research-deepresearch"].cooling, false);
});

await check("registry failures yield null instead of throwing and scoped names are encoded", async () => {
  assert.equal(npmPackageLatestUrl("@scope/pkg"), "https://registry.npmjs.org/%40scope%2Fpkg/latest");
  const seen = [];
  const ok = await fetchPackageLatestVersion("dsh-free-search-engine-brave", {
    fetchImpl: async (url, options) => {
      seen.push({ url, headers: options.headers });
      return { ok: true, json: async () => ({ version: "9.9.9" }) };
    },
  });
  assert.equal(ok, "9.9.9");
  assert.equal(seen[0].url, "https://registry.npmjs.org/dsh-free-search-engine-brave/latest");
  assert.equal(seen[0].headers["user-agent"], "deepseek-harness/free-search");
  const bad = await fetchPackageLatestVersion("pkg", { fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });
  assert.equal(bad, null);
  const thrown = await fetchPackageLatestVersion("pkg", { fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(thrown, null);
});

await check("autoUpdateExtensionPackages updates every installed extension with a newer release", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    if (url.includes("engine-webz")) return { ok: true, json: async () => ({ version: "0.2.0" }) };
    if (url.includes("engine-brave")) return { ok: true, json: async () => ({ version: "0.1.0" }) };
    if (url.includes("research-deepresearch")) return { ok: true, json: async () => ({ version: "0.2.0" }) };
    return { ok: false, json: async () => ({}) };
  };
  const result = await autoUpdateExtensionPackages({
    installed: [
      { packageName: "dsh-free-search-engine-webz", version: "0.1.0" },
      { packageName: "dsh-free-search-engine-brave", version: "0.1.0" },
    ],
    researchInstalled: [{ packageName: "dsh-free-search-research-deepresearch", version: "0.1.0" }],
    fetchImpl,
    update: async (packageName) => { calls.push(packageName); return { ok: true }; },
    readVersion: (packageName) => (packageName.includes("webz") ? "0.2.0" : "0.2.0"),
  });
  assert.deepEqual(calls.sort(), ["dsh-free-search-engine-webz", "dsh-free-search-research-deepresearch"]);
  assert.deepEqual(result.updated.sort(), ["dsh-free-search-engine-webz", "dsh-free-search-research-deepresearch"]);
  assert.deepEqual(result.failed, []);
});

await check("autoUpdateExtensionPackages reports failures and no-op updates instead of claiming success", async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ version: "0.3.0" }) });
  const failedUpdate = await autoUpdateExtensionPackages({
    installed: [{ packageName: "dsh-free-search-engine-webz", version: "0.1.0" }],
    fetchImpl,
    update: async () => ({ ok: false, code: "install-failed", message: "boom" }),
    readVersion: () => "0.1.0",
  });
  assert.deepEqual(failedUpdate.updated, []);
  assert.equal(failedUpdate.failed[0].code, "install-failed");
  const noop = await autoUpdateExtensionPackages({
    installed: [{ packageName: "dsh-free-search-engine-webz", version: "0.1.0" }],
    fetchImpl,
    update: async () => ({ ok: true }),
    readVersion: () => "0.1.0",
  });
  assert.deepEqual(noop.updated, []);
  assert.equal(noop.failed[0].code, "update-noop");
});

await check("update checks calculate a 24h cooldown and its Beijing-time unlock point", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/latest")) return { ok: true, json: async () => ({ version: "0.2.0" }) };
    return {
      ok: true,
      json: async () => ({ time: { "0.2.0": "2027-01-01T04:00:00.000Z" } }),
    };
  };
  const result = await checkExtensionUpdates({
    installed: [{ packageName: "dsh-free-search-engine-webz", version: "0.1.0" }],
    fetchImpl,
    now: Date.parse("2027-01-01T10:00:00.000Z"),
  });
  assert.equal(result[0].publishedAt, "2027-01-01T04:00:00.000Z");
  assert.equal(result[0].cooldownUntil, "2027-01-02T04:00:00.000Z");
  assert.equal(result[0].cooling, true);
  const later = await checkExtensionUpdates({
    installed: [{ packageName: "dsh-free-search-engine-webz", version: "0.1.0" }],
    fetchImpl,
    now: Date.parse("2027-01-02T05:00:00.000Z"),
  });
  assert.equal(later[0].cooling, false);
});

await check("startUpdate validates package names and targets @latest", async () => {
  const bad = await startUpdate({ profileDir: "/tmp/none", packageName: "-g" });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "invalid-package-name");
  const source = fs.readFileSync(new URL("../lib/external_install.js", import.meta.url), "utf8");
  assert.match(source, /export async function startUpdate\(/);
  assert.match(source, /target: `\$\{packageName\}@latest`/);
  assert.equal(source.includes("--config.minimumReleaseAge=0"), false, "update must not pass a CLI cooldown bypass");
  assert.match(source, /pnpmInvocation\(\[verb, target, "--reporter=ndjson"\]/);
  assert.match(source, /ensureMinimumReleaseAgeExclude\(profileDir, packageName\)/);
});

await check("server and client wire extension update checking and one-click update", () => {
  const bridge = fs.readFileSync(new URL("../src/server/bridge.js", import.meta.url), "utf8");
  const clientBridge = fs.readFileSync(new URL("../src/client/bridge.js", import.meta.url), "utf8");
  const settings = fs.readFileSync(new URL("../src/client/settings.js", import.meta.url), "utf8");
  const i18n = fs.readFileSync(new URL("../src/client/i18n.js", import.meta.url), "utf8");
  const styles = fs.readFileSync(new URL("../src/client/styles.js", import.meta.url), "utf8");
  assert.match(bridge, /checkExtensionUpdates\(\{ installed, researchInstalled, withReleaseAge: true \}\)/);
  assert.equal(bridge.includes("--config.minimumReleaseAge=0"), false, "bridge messages must not recommend the old CLI bypass");
  assert.match(bridge, /extensions:\s*extensionUpdates/);
  assert.match(bridge, /autoUpdateExtensionPackages\(\{/);
  assert.match(bridge, /update: \(packageName\) => startUpdate\(/);
  assert.match(bridge, /updated: extensionUpdates\.updated/);
  assert.match(bridge, /updateFailed: extensionUpdates\.failed/);
  assert.match(bridge, /async extensionsUpdate\(request\)/);
  assert.match(bridge, /await startUpdate\(\{ profileDir, packageName, dshHome: dshHomeDir\(\) \}\)/);
  assert.match(bridge, /code: "update-noop"/);
  assert.match(bridge, /code: "not-installed"/);
  assert.match(bridge, /postJsonRoute\("extensions-update"/);
  assert.match(clientBridge, /async function bridgeExtensionsUpdate/);
  assert.match(clientBridge, /bridgeExtensionsUpdate/);
  assert.match(settings, /bridgeExtensionsUpdate\(packageName\)/);
  assert.match(settings, /const updateExtension = async/);
  assert.match(settings, /const \[extensionUpdates, setExtensionUpdates\]/);
  assert.match(settings, /dshfs-extUpdateBtn/);
  assert.match(settings, /dshfs-extCheckBtn/);
  assert.match(settings, /className: "dshfs-extHead"/);
  assert.match(settings, /dshfs-extCheckStatus/);
  assert.match(settings, /role: "status"/);
  assert.match(settings, /t\.extUpdatesFound/);
  assert.match(settings, /t\.extAllLatest/);
  assert.match(settings, /dshfs-extUpdateState/);
  assert.match(settings, /t\.extCardLatest/);
  assert.match(settings, /t\.extCardNewVersion/);
  assert.match(settings, /t\.extCardCheckFailed/);
  assert.match(settings, /t\.extCooldownUntil/);
  assert.match(settings, /beijingTimeLabel/);
  assert.match(settings, /dshfs-extCooldown/);
  assert.match(settings, /updateState\?\.cooling === true/);
  assert.match(styles, /\.dshfs-extUpdateState-latest/);
  assert.match(styles, /\.dshfs-extUpdateState-update/);
  assert.match(styles, /\.dshfs-extCooldown/);
  assert.match(settings, /t\.extCheckNone/);
  assert.match(settings, /extensionCheck/);
  assert.match(settings, /onClick: runCheckUpdate/);
  assert.match(settings, /updateExtension\(entry\.packageName\)/);
  assert.match(settings, /t\.extUpdateTo/);
  assert.match(settings, /t\.extUpdating/);
  assert.match(settings, /t\.extUpdateFailed/);
  assert.match(settings, /t\.upgradeExtensionsUpdated/);
  assert.match(settings, /t\.upgradeExtensionsUpdateFailed/);
  assert.match(styles, /\.dshfs-extUpdateBtn/);
  assert.equal((i18n.match(/extUpdateTo:/g) ?? []).length, 3, "three locales need extension update copy");
  assert.equal((i18n.match(/extUpdating:/g) ?? []).length, 3);
  assert.equal((i18n.match(/extUpdateFailed:/g) ?? []).length, 3);
  assert.equal((i18n.match(/extUpdatesFound:/g) ?? []).length, 3);
  assert.equal((i18n.match(/extAllLatest:/g) ?? []).length, 3);
  assert.equal((i18n.match(/extCardLatest:/g) ?? []).length, 3);
  assert.equal((i18n.match(/extCardNewVersion:/g) ?? []).length, 3);
  assert.equal((i18n.match(/extCardCheckFailed:/g) ?? []).length, 3);
  assert.equal((i18n.match(/extCooldownUntil:/g) ?? []).length, 3);
  assert.match(i18n, /冷却中，北京时间/);
  assert.equal((i18n.match(/extCheckNone:/g) ?? []).length, 3);
  assert.equal((i18n.match(/upgradeExtensionsUpdated:/g) ?? []).length, 3);
  assert.equal((i18n.match(/upgradeExtensionsUpdateFailed:/g) ?? []).length, 3);
});

console.log(`OK: ${checks} extension update checks passed`);
