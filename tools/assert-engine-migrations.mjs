// Engine extension migration manifest + in-plugin upgrade auto-install logic.
// Pure/offline: no pnpm spawn, no network, no real profile.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  MIGRATION_MANIFEST_VERSION,
  autoInstallMigrations,
  compareSemver,
  isPackageInstalled,
  parseMigrationManifest,
  readMigrationManifest,
  selectMigrations,
  validateMigrationEntry,
} from "../lib/engine_migrations.js";

const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const validEntry = (overrides = {}) => ({
  engine: "zhipu",
  packageName: "dsh-free-search-engine-zhipu",
  movedIn: "1.5.0",
  requiresKey: ["ZHIPU_API_KEY"],
  legacyConfigFields: { ZHIPU_API_KEY: "zhipuApiKey" },
  ...overrides,
});

await check("the shipped manifest declares the moved extension migrations", () => {
  const raw = fs.readFileSync(new URL("lib/engine_migrations.json", root), "utf8");
  const parsed = parseMigrationManifest(raw);
  assert.deepEqual(parsed.problems, []);
  assert.equal(JSON.parse(raw).version, MIGRATION_MANIFEST_VERSION);
  assert.deepEqual(parsed.entries.map((entry) => entry.engine), ["openai", "gemini", "claude", "specstream", "tapline"]);
  for (const entry of parsed.entries) {
    assert.equal(entry.packageName, `dsh-free-search-engine-${entry.engine}`);
    assert.equal(entry.movedIn, ["specstream", "tapline"].includes(entry.engine) ? "1.7.10" : "1.3.3");
  }
  assert.deepEqual(parsed.entries[1].requiresKey, ["GEMINI_API_KEY", "GOOGLE_API_KEY"]);
});

await check("upgrading 1.3.2 selects the three model extensions when keys are configured", async () => {
  const raw = fs.readFileSync(new URL("lib/engine_migrations.json", root), "utf8");
  const { entries } = parseMigrationManifest(raw);
  const result = await selectMigrations({
    entries,
    previousVersion: "1.3.2",
    installedVersion: "1.3.3",
    isInstalled: () => false,
    hasCredential: async (env) => env === "OPENAI_API_KEY" || env === "GOOGLE_API_KEY",
  });
  assert.deepEqual(result.selected.map((entry) => entry.engine), ["openai", "gemini"]);
  assert.equal(result.skipped.find((entry) => entry.engine === "claude")?.reason, "not-configured");
});

await check("missing or malformed manifests yield no entries and never throw", () => {
  assert.deepEqual(readMigrationManifest(null), { entries: [], problems: [] });
  assert.deepEqual(readMigrationManifest(""), { entries: [], problems: [] });
  assert.deepEqual(parseMigrationManifest("{not json"), { entries: [], problems: parseMigrationManifest("{not json").problems });
  assert.equal(parseMigrationManifest("{not json").problems.length > 0, true);
  assert.deepEqual(parseMigrationManifest("[]").entries, []);
  assert.deepEqual(parseMigrationManifest(JSON.stringify({ version: 2, migrations: [validEntry()] })).entries, []);
  assert.deepEqual(parseMigrationManifest(JSON.stringify({ version: 1, migrations: {} })).entries, []);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-mig-missing-"));
  try {
    assert.deepEqual(readMigrationManifest(tmp), { entries: [], problems: [] });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("a manifest in a package directory is read and valid entries survive bad ones", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-mig-read-"));
  try {
    fs.mkdirSync(path.join(tmp, "lib"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "lib", "engine_migrations.json"),
      JSON.stringify({
        version: 1,
        migrations: [
          validEntry(),
          validEntry({ engine: "bad-prefix", packageName: "other-package" }),
          validEntry({ engine: "bad-name", packageName: "dsh-free-search-engine-BAD NAME" }),
        ],
      }),
    );
    const result = readMigrationManifest(tmp);
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].engine, "zhipu");
    assert.equal(result.problems.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("entry validation enforces official package prefix, semver, credentials and legacy fields", () => {
  const good = validateMigrationEntry(validEntry({ movedIn: "v1.5.0" }));
  assert.equal(good.ok, true);
  assert.equal(good.entry.movedIn, "1.5.0");
  assert.deepEqual(good.entry.requiresKey, ["ZHIPU_API_KEY"]);
  for (const bad of [
    null,
    [],
    validEntry({ engine: "" }),
    validEntry({ packageName: "dsh-free-search" }),
    validEntry({ packageName: "dsh-free-search-engine-" }),
    validEntry({ packageName: "dsh-free-search-engine-bad name" }),
    validEntry({ movedIn: "1.5" }),
    validEntry({ requiresKey: [] }),
    validEntry({ requiresKey: [""] }),
    validEntry({ legacyConfigFields: [] }),
    validEntry({ legacyConfigFields: { ZHIPU_API_KEY: "" } }),
  ]) {
    assert.equal(validateMigrationEntry(bad).ok, false, `should reject ${JSON.stringify(bad)}`);
  }
});

await check("compareSemver matches the updater's version ordering", () => {
  assert.equal(compareSemver("1.5.0", "1.4.9"), 1);
  assert.equal(compareSemver("1.5.0", "1.5.0"), 0);
  assert.equal(compareSemver("v1.4.0", "1.5.0"), -1);
  assert.equal(compareSemver("garbage", "0.0.0"), 0);
});

await check("isPackageInstalled only accepts a real package.json in the target profile", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-mig-installed-"));
  try {
    assert.equal(isPackageInstalled(tmp, "dsh-free-search-engine-zhipu"), false);
    const pkgDir = path.join(tmp, "node_modules", "dsh-free-search-engine-zhipu");
    fs.mkdirSync(pkgDir, { recursive: true });
    assert.equal(isPackageInstalled(tmp, "dsh-free-search-engine-zhipu"), false);
    fs.writeFileSync(path.join(pkgDir, "package.json"), "{}");
    assert.equal(isPackageInstalled(tmp, "dsh-free-search-engine-zhipu"), true);
    assert.equal(isPackageInstalled(tmp, "../evil"), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("selection installs only across the movedIn boundary when the key is configured", async () => {
  const probes = [];
  const result = await selectMigrations({
    entries: [validEntry()],
    previousVersion: "1.4.0",
    installedVersion: "1.5.0",
    isInstalled: () => false,
    hasCredential: async (env, legacyField) => {
      probes.push([env, legacyField]);
      return true;
    },
  });
  assert.equal(result.selected.length, 1);
  assert.equal(result.selected[0].packageName, "dsh-free-search-engine-zhipu");
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(probes, [["ZHIPU_API_KEY", "zhipuApiKey"]]);
});

await check("selection skips outside the version boundary, already installed, or not configured", async () => {
  const alreadyPast = await selectMigrations({
    entries: [validEntry()],
    previousVersion: "1.5.0",
    installedVersion: "1.5.1",
    isInstalled: () => false,
    hasCredential: async () => true,
  });
  assert.equal(alreadyPast.selected.length, 0);
  assert.equal(alreadyPast.skipped[0].reason, "outside-version");

  const beforeMove = await selectMigrations({
    entries: [validEntry()],
    previousVersion: "1.3.0",
    installedVersion: "1.4.0",
    isInstalled: () => false,
    hasCredential: async () => true,
  });
  assert.equal(beforeMove.selected.length, 0);
  assert.equal(beforeMove.skipped[0].reason, "outside-version");

  const alreadyInstalled = await selectMigrations({
    entries: [validEntry()],
    previousVersion: "1.4.0",
    installedVersion: "1.5.0",
    isInstalled: () => true,
    hasCredential: async () => true,
  });
  assert.equal(alreadyInstalled.selected.length, 0);
  assert.equal(alreadyInstalled.skipped[0].reason, "already-installed");

  const notConfigured = await selectMigrations({
    entries: [validEntry()],
    previousVersion: "1.4.0",
    installedVersion: "1.5.0",
    isInstalled: () => false,
    hasCredential: async () => false,
  });
  assert.equal(notConfigured.selected.length, 0);
  assert.equal(notConfigured.skipped[0].reason, "not-configured");
});

await check("selection handles missing previous version, multi-key any-match and duplicate packages", async () => {
  const multiEntry = validEntry({
    engine: "multi",
    packageName: "dsh-free-search-engine-multi",
    requiresKey: ["FIRST_KEY", "SECOND_KEY"],
    legacyConfigFields: { SECOND_KEY: "secondKey" },
  });
  const seen = [];
  const result = await selectMigrations({
    entries: [validEntry(), validEntry(), multiEntry],
    previousVersion: null,
    installedVersion: "1.5.0",
    isInstalled: () => false,
    hasCredential: async (env, legacyField) => {
      seen.push([env, legacyField]);
      return env === "ZHIPU_API_KEY" || env === "SECOND_KEY";
    },
  });
  assert.deepEqual(result.selected.map((entry) => entry.packageName), [
    "dsh-free-search-engine-zhipu",
    "dsh-free-search-engine-multi",
  ]);
  assert.equal(result.skipped.some((entry) => entry.reason === "duplicate"), true);
  assert.deepEqual(seen.find(([env]) => env === "SECOND_KEY"), ["SECOND_KEY", "secondKey"]);
});

await check("credential probe failures and install failures do not break the upgrade", async () => {
  const entries = [
    validEntry({ engine: "a", packageName: "dsh-free-search-engine-a" }),
    validEntry({ engine: "b", packageName: "dsh-free-search-engine-b" }),
    validEntry({ engine: "c", packageName: "dsh-free-search-engine-c" }),
  ];
  const result = await autoInstallMigrations({
    entries,
    previousVersion: "1.4.0",
    installedVersion: "1.5.0",
    isInstalled: () => false,
    hasCredential: async () => true,
    install: async (entry) => {
      if (entry.engine === "a") return { ok: true };
      if (entry.engine === "b") return { ok: false, code: "pnpm-failed", message: "network down" };
      throw new Error("boom");
    },
  });
  assert.deepEqual(result.installed, ["dsh-free-search-engine-a"]);
  assert.equal(result.failed.length, 2);
  assert.deepEqual(result.failed[0], {
    engine: "b",
    packageName: "dsh-free-search-engine-b",
    code: "pnpm-failed",
    message: "network down",
  });
  assert.equal(result.failed[1].engine, "c");
  assert.equal(result.failed[1].code, "install-failed");
  assert.match(result.failed[1].message, /boom/);
});

await check("selection treats a throwing credential probe as not configured", async () => {
  const result = await selectMigrations({
    entries: [validEntry()],
    previousVersion: "1.4.0",
    installedVersion: "1.5.0",
    isInstalled: () => false,
    hasCredential: async () => {
      throw new Error("credentials service down");
    },
  });
  assert.equal(result.selected.length, 0);
  assert.equal(result.skipped[0].reason, "not-configured");
});

await check("updatePlugin reads the new package manifest and installs in the same profile", () => {
  const at = index.indexOf("async updatePlugin()");
  const end = index.indexOf("async rawSearch(request)", at);
  const block = index.slice(at, end);
  assert.match(block, /readMigrationManifest\(path\.join\(mode\.profileDir, "node_modules", "dsh-free-search"\)\)/);
  assert.match(block, /autoInstallMigrations\(\{/);
  assert.match(block, /previousVersion: before/);
  assert.match(block, /installedVersion: after/);
  assert.match(block, /isPackageInstalled\(mode\.profileDir, packageName\)/);
  assert.match(block, /startInstall\(\{ profileDir: mode\.profileDir, packageName: entry\.packageName, dshHome: dshHomeDir\(\) \}\)/);
  assert.match(block, /extensions:\s*\{\s*\.\.\.migratedExtensions/);
  assert.match(block, /updated: extensionUpdates\.updated/);
  assert.match(block, /updateFailed: extensionUpdates\.failed/);
  assert.equal(/extensions\.rescan\s*\(/.test(block), false, "the old process must not call the extension rescan before restart");
  assert.match(index, /import \{(?=[^}]*\bautoInstallMigrations\b)(?=[^}]*\bisPackageInstalled\b)(?=[^}]*\breadMigrationManifest\b)[^}]*\} from ["']\.\/engine_migrations\.js["']/);
  assert.match(index, /hasCredential: async \(envName, legacyField\) => Boolean\(await resolveApiKey\(envName, legacyField, true\)\)/);
});

await check("the client shows migrated extension results", () => {
  assert.match(client, /extensions: result\.value\.extensions \?\? null/);
  assert.match(client, /t\.upgradeExtensionsInstalled\(updateInfo\.extensions\.installed\.join\(", "\)\)/);
  assert.match(client, /t\.upgradeExtensionsFailed\(/);
  for (const key of ["upgradeExtensionsInstalled", "upgradeExtensionsFailed"]) {
    const count = (client.match(new RegExp(`${key}:`, "g")) ?? []).length;
    assert.equal(count, 3, `${key} must exist in zh/en/ru`);
  }
});

console.log(`OK: ${checks} engine migration checks passed`);
