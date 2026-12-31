#!/usr/bin/env node
// Run every offline assertion script in tools/ and print one summary.
// Used by `npm test` and CI; individual scripts remain runnable on their own.
// `--changed` selects only scripts affected by the current git working tree
// (see tools/changed_tests.mjs); add `--list` to print that selection without running.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultJobs, formatSpawnResult, runAssertions } from "./assertions_runner.mjs";
import { CLIENT_SOURCE_COUNT_FILES, computeBuildInputs, selectAffectedAssertions, toPosix } from "./changed_tests.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const names = fs
  .readdirSync(path.join(root, "tools"))
  .filter((name) => /^assert-.*\.mjs$/.test(name))
  .sort();

const TIMEOUT_MS = 300000;

function runScript(name) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let spawnError = null;
    const child = spawn(process.execPath, [path.join("tools", name)], {
      cwd: root,
      // Tests must stay offline and deterministic: pin the auto default so an
      // apply() in a test never starts the startup region probe (which can keep
      // sockets/handles open and make the whole script hang after its checks).
      env: {
        ...process.env,
        DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST: "1",
        DSH_FREE_SEARCH_DEFAULT: process.env.DSH_FREE_SEARCH_DEFAULT ?? "bing",
      },
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGKILL"); } catch {}
    }, TIMEOUT_MS);
    child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    child.on("error", (error) => { spawnError = error; });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      resolve(formatSpawnResult({ status, signal, stdout, stderr, error: spawnError, timedOut, timeout: TIMEOUT_MS }));
    });
  });
}

function parseZList(text) {
  return String(text ?? "").split("\0").map((item) => item.trim()).filter(Boolean);
}

function collectGitChangedFiles() {
  const options = { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] };
  const tracked = parseZList(execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", "HEAD"], options));
  const untracked = parseZList(execFileSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], options));
  return [...new Set([...tracked, ...untracked].map(toPosix))].sort();
}

function collectRepoFiles() {
  const text = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return parseZList(text);
}

const rawArgs = process.argv.slice(2);
const changedMode = rawArgs.includes("--changed");
const listOnly = rawArgs.includes("--list");
const jobs = defaultJobs();
if (process.env.DSH_TEST_JOBS !== undefined) console.log(`[runner] jobs=${jobs}`);

if (changedMode) {
  let runNames = names;
  try {
    const changed = collectGitChangedFiles();
    const repoFiles = collectRepoFiles();
    const scripts = names.map((name) => ({
      name,
      source: fs.readFileSync(path.join(root, "tools", name), "utf8"),
    }));
    const fileCache = new Map();
    const readFile = (rel) => {
      if (!fileCache.has(rel)) {
        const abs = path.join(root, rel);
        fileCache.set(rel, fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "");
      }
      return fileCache.get(rel);
    };
    const { clientInputs, serverInputs } = computeBuildInputs({
      repoFiles,
      readFile,
      extraClientFiles: CLIENT_SOURCE_COUNT_FILES,
    });
    const needsBuild = changed.some(
      (file) => clientInputs.has(file) || serverInputs.has(file) || file === "tools/build.mjs" || file === "package.json",
    );
    if (needsBuild && !listOnly) {
      process.stdout.write("[changed] rebuilding generated artifacts...\n");
      const build = spawnSync(process.execPath, [path.join("tools", "build.mjs")], {
        cwd: root,
        stdio: "inherit",
        windowsHide: true,
      });
      if (build.error) throw build.error;
      if (build.status !== 0) {
        process.stdout.write(`[changed] build failed (exit ${build.status ?? "unknown"})\n`);
        process.exit(build.status || 1);
      }
    }
    const currentChanged = needsBuild && !listOnly ? collectGitChangedFiles() : changed;
    const plan = selectAffectedAssertions({
      changedFiles: currentChanged,
      scripts,
      repoFiles,
      clientInputs,
      serverInputs,
      readFile,
    });
    runNames = plan.selected;
    const preview =
      currentChanged.length === 0
        ? "(none)"
        : currentChanged.slice(0, 10).join(", ") +
          (currentChanged.length > 10 ? `, +${currentChanged.length - 10} more` : "");
    process.stdout.write(`[changed] ${currentChanged.length} changed file(s): ${preview}\n`);
    process.stdout.write(
      `[changed] ${plan.full ? `full run (${plan.reason}); ` : ""}selected ${runNames.length}/${names.length} assertion script(s)\n`,
    );
    if (listOnly) {
      for (const name of runNames) process.stdout.write(`  ${name}\n`);
      process.exit(0);
    }
    if (runNames.length === 0) {
      process.stdout.write('[changed] no affected assertions; run "npm test" for the full suite.\n');
      process.exit(0);
    }
  } catch (error) {
    process.stdout.write(
      `[changed] incremental selection unavailable (${error?.message ?? error}); running all ${names.length} scripts.\n`,
    );
    runNames = names;
  }
  const result = await runAssertions({
    names: runNames,
    jobs,
    runScript,
    write: (chunk) => process.stdout.write(chunk),
  });
  process.exit(result.failed.length > 0 ? 1 : 0);
}

const result = await runAssertions({
  names,
  jobs,
  runScript,
  write: (chunk) => process.stdout.write(chunk),
});
process.exit(result.failed.length > 0 ? 1 : 0);
