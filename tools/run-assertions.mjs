#!/usr/bin/env node
// Run every offline assertion script in tools/ and print one summary.
// Used by `npm test` and CI; individual scripts remain runnable on their own.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultJobs, formatSpawnResult, runAssertions } from "./assertions_runner.mjs";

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

const jobs = defaultJobs();
if (process.env.DSH_TEST_JOBS !== undefined) {
  console.log(`[runner] jobs=${jobs}`);
}
const result = await runAssertions({
  names,
  jobs,
  runScript,
  write: (chunk) => process.stdout.write(chunk),
});
process.exit(result.failed.length > 0 ? 1 : 0);
