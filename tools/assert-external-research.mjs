// Research extension discovery: a package declares `dsh.freeResearch` and
// exports a `freeResearchProvider`. Everything here is offline; fixture packages
// live in a temp profile and `importModule` is injected.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  INSTALLABLE_RESEARCH,
  discoverResearchProviders,
  installableResearch,
  loadResearchProvider,
} from "../lib/external_research.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-research-"));
const cleanup = () => fs.rmSync(tmpRoot, { recursive: true, force: true });
process.on("exit", cleanup);

function writePackage(nodeModules, name, { marker = true, manifest = {}, entry = "export const freeResearchProvider = {};\n" } = {}) {
  const dir = path.join(nodeModules, ...name.split("/"));
  fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
  const pkg = { name, version: "0.1.0", ...manifest };
  if (marker) pkg.dsh = { freeResearch: "./lib/provider.js" };
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  if (entry !== null) fs.writeFileSync(path.join(dir, "lib", "provider.js"), entry);
  return dir;
}

const profile = path.join(tmpRoot, "profile");
const nodeModules = path.join(profile, "node_modules");
fs.mkdirSync(nodeModules, { recursive: true });

await check("a package with the research marker is discovered", async () => {
  writePackage(nodeModules, "dsh-free-search-research-fake");
  const dir = path.join(nodeModules, "dsh-free-search-research-fake");
  const { providers, failures } = await discoverResearchProviders({
    profileDir: profile,
    importModule: async () => ({
      freeResearchProvider: {
        apiVersion: 1,
        id: "fake",
        label: { zh: "假研究", en: "Fake research" },
        async research() {
          return { report: "# ok", sources: [] };
        },
      },
    }),
  });
  assert.equal(failures.length, 0, JSON.stringify(failures));
  assert.equal(providers.length, 1);
  assert.equal(providers[0].id, "fake");
  assert.equal(providers[0].kind, "research");
  assert.equal(providers[0].label.zh, "假研究");
  assert.equal(providers[0].packageName, "dsh-free-search-research-fake");
  assert.equal(typeof providers[0].research, "function");
  void dir;
});

await check("a package without the marker is skipped, not failed", async () => {
  writePackage(nodeModules, "plain-package", { marker: false });
  const { failures } = await discoverResearchProviders({ profileDir: profile, importModule: async () => ({}) });
  assert.equal(failures.some((item) => item.packageName === "plain-package"), false);
});

await check("a node_modules directory without a manifest is skipped", async () => {
  const bare = path.join(nodeModules, "electron");
  fs.mkdirSync(bare, { recursive: true });
  const { failures } = await discoverResearchProviders({ profileDir: profile, importModule: async () => ({}) });
  assert.equal(failures.some((item) => item.packageName === "electron"), false);
});

await check("apiVersion must be 1", async () => {
  const dir = writePackage(nodeModules, "bad-version");
  const result = await loadResearchProvider("bad-version", dir, async () => ({
    freeResearchProvider: { apiVersion: 2, id: "bad", label: { en: "Bad" }, async research() {} },
  }));
  assert.match(result.failure.reason, /apiVersion must be 1/);
});

await check("id and research are required", async () => {
  const dir = writePackage(nodeModules, "bad-shape");
  const noId = await loadResearchProvider("bad-shape", dir, async () => ({
    freeResearchProvider: { apiVersion: 1, label: { en: "X" }, async research() {} },
  }));
  assert.match(noId.failure.reason, /id is required/);
  const noResearch = await loadResearchProvider("bad-shape", dir, async () => ({
    freeResearchProvider: { apiVersion: 1, id: "x", label: { en: "X" } },
  }));
  assert.match(noResearch.failure.reason, /research is not a function/);
});

await check("an English label is required", async () => {
  const dir = writePackage(nodeModules, "bad-label");
  const result = await loadResearchProvider("bad-label", dir, async () => ({
    freeResearchProvider: { apiVersion: 1, id: "x", label: {}, async research() {} },
  }));
  assert.match(result.failure.reason, /label\.en is required/);
});

await check("a duplicate provider id is reported as a failure", async () => {
  writePackage(nodeModules, "dsh-free-search-research-fake2");
  const { providers, failures } = await discoverResearchProviders({
    profileDir: profile,
    importModule: async () => ({
      freeResearchProvider: { apiVersion: 1, id: "fake", label: { en: "Duplicate" }, async research() {} },
    }),
  });
  assert.equal(providers.length, 1, "only the first provider with that id survives");
  assert.ok(failures.some((item) => /duplicate research provider id/.test(item.reason)));
});

await check("an entry pointing outside the package is refused", async () => {
  const dir = path.join(nodeModules, "escape");
  fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "escape", version: "0.1.0", dsh: { freeResearch: "../../evil.js" } }),
  );
  const result = await loadResearchProvider("escape", dir, async () => ({}));
  assert.match(result.failure.reason, /points outside the package/);
});

await check("a broken import is a failure, not a crash", async () => {
  const dir = writePackage(nodeModules, "broken-import");
  const result = await loadResearchProvider("broken-import", dir, async () => {
    throw new Error("boom");
  });
  assert.match(result.failure.reason, /import failed: boom/);
});

await check("the installable research allowlist is hard-coded", async () => {
  assert.ok(INSTALLABLE_RESEARCH.length >= 1);
  for (const entry of INSTALLABLE_RESEARCH) {
    assert.equal(entry.kind, "research");
    assert.equal(typeof entry.packageName, "string");
    assert.ok(entry.label?.en);
    assert.ok(entry.description?.zh && entry.description?.en);
    assert.equal(Array.isArray(entry.requiresKey), true);
  }
  assert.equal(installableResearch("dsh-free-search-research-deepresearch")?.id, "deepresearch");
  assert.equal(installableResearch("dsh-free-search-research-evil"), undefined);
});

await check("the bundled deepresearch package satisfies the contract", async () => {
  const realDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "packages", "deepresearch");
  const result = await loadResearchProvider("dsh-free-search-research-deepresearch", realDir);
  assert.equal(result.failure, undefined, JSON.stringify(result.failure));
  assert.equal(result.provider.id, "deepresearch");
  assert.equal(result.provider.kind, "research");
  assert.equal(typeof result.provider.research, "function");
  const output = await result.provider.research({
    query: "bundled package",
    rounds: 2,
    host: {
      subagents: 0,
      async run({ prompt, waitChildren, signal }) {
        assert.match(prompt, /deep research task/i);
        assert.equal(waitChildren, true);
        assert.equal(signal, undefined);
        return {
          text: "# Report\n\nAnswer [source](https://example.com/page).",
          sessionId: "s-bundled",
        };
      },
    },
  });
  assert.equal(output.sessionId, "s-bundled");
  assert.equal(output.sources[0].url, "https://example.com/page");
});

console.log(`OK: ${checks} external research checks passed`);
