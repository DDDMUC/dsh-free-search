// Discussion #226:
//   1. T1 got HTML >= 300 raw chars but visible text < 300 chars must still try
//      local T1.5 even when Parallel is off. If T1.5 fails or is still short,
//      return the original shortHtml instead of handing the URL to cloud tiers.
//   2. Native Moli backend: launch args, guard proxy, profile/TMP isolation,
//      timeout/abort kill and temp cleanup, plus browserBackend setting wiring.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createFetchProvider,
  browserDumpDom,
  BROWSER_BACKENDS,
  resolveBrowserBackend,
  moliBrowserArgs,
  slimHtml,
  resetBrowserCache,
} from "../lib/fetch_provider.js";
import { htmlToText } from "../lib/fetch_upstream.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const providerSource = fs.readFileSync(path.join(root, "lib/fetch_provider.js"), "utf8");
const indexSource = fs.readFileSync(path.join(root, "lib/index.js"), "utf8");
const clientSource = fs.readFileSync(path.join(root, "lib/client.js"), "utf8");

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const exists = (target) => fs.existsSync(target);

// Exact raw length, tiny visible text ("Loading" = 7 chars). Comments pad raw HTML
// without adding visible text, matching the reporter's 299 / 300 / 706 repro.
const makeShellHtml = (targetLength) => {
  const head = '<!doctype html><html><head><title>Report</title></head><body><div id="app">Loading</div>';
  const tail = "</body></html>";
  const padLength = targetLength - head.length - tail.length - 7;
  assert.ok(padLength >= 0, "target length must fit the shell markup");
  const html = `${head}<!--${"x".repeat(padLength)}-->${tail}`;
  assert.equal(html.length, targetLength);
  return html;
};

const LONG_RENDERED = `<!doctype html><html><body><article><h1>Dynamic report</h1><p>${"Rendered shipment figure from JavaScript. ".repeat(20)}</p></article></body></html>`;
const SHORT_SHELL = makeShellHtml(300);
const NOISE_KEY = "free-search-test-no-key";

// Build a provider with an instrumented fetch chain. Exa/firecrawl/crawl4ai key
// lookups are recorded so tests can prove cloud tiers were never reached.
const makeChainProvider = ({ rawHtml, parallelMode = "off", browserResult, browserPath = fixtureChrome, browserBackend = "auto", browserImpl } = {}) => {
  const calls = { browser: [], cloudKeys: [], browserPath: browserPath };
  const provider = createFetchProvider({
    resolveApiKey: async (envName) => {
      calls.cloudKeys.push(envName);
      return undefined;
    },
    browserEnabled: () => true,
    browserPath: () => browserPath,
    browserBackend: () => browserBackend,
    parallelFetch: () => parallelMode,
    extract: () => "off",
    allowedCidrs: () => [],
    validateUrl: async (url) => new URL(url),
    directFetch: async (url) => ({
      url,
      status: 200,
      contentType: "text/html; charset=utf-8",
      text: rawHtml,
    }),
    browserDump: browserImpl ?? (async (pathArg, urlArg, opts) => {
      calls.browser.push({ path: pathArg, url: urlArg, opts });
      return browserResult;
    }),
  });
  return { provider, calls };
};

const FETCH_URL = "https://example.test/report";
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-moli-fixtures-"));
const fixtureChrome = path.join(fixtureDir, "chrome.exe");
const fixtureMoli = path.join(fixtureDir, "moli.exe");
const fixtureOther = path.join(fixtureDir, "custom-browser-bin");
fs.writeFileSync(fixtureChrome, "");
fs.writeFileSync(fixtureMoli, "");
fs.writeFileSync(fixtureOther, "");
process.on("exit", () => {
  try { fs.rmSync(fixtureDir, { recursive: true, force: true }); } catch {}
});

await check("boundary shells really are 299/300/706 raw chars with short visible text", () => {
  for (const len of [299, 300, 706]) {
    const html = makeShellHtml(len);
    assert.equal(html.length, len);
    assert.ok(htmlToText(slimHtml(html)).length < 300, `visible text at ${len} is under 300`);
  }
});

for (const len of [299, 300, 706]) {
  await check(`Parallel off, ${len}B shell with Loading only tries T1.5 and returns rendered content`, async () => {
    const { provider, calls } = makeChainProvider({
      rawHtml: makeShellHtml(len),
      parallelMode: "off",
      browserResult: LONG_RENDERED,
    });
    const result = await provider.fetch({ url: FETCH_URL });
    assert.equal(calls.browser.length, 1, "local browser tier must run");
    assert.equal(result.statusCode, 200);
    assert.ok(String(result.body.content).includes("Rendered shipment figure"), "returns rendered content");
  });
}

await check("Parallel on: 300B short-visible shell still tries T1.5 first", async () => {
  const { provider, calls } = makeChainProvider({
    rawHtml: makeShellHtml(300),
    parallelMode: "keyless",
    browserResult: LONG_RENDERED,
  });
  const result = await provider.fetch({ url: FETCH_URL });
  assert.equal(calls.browser.length, 1);
  assert.ok(String(result.body.content).includes("Rendered shipment figure"));
});

for (const parallelMode of ["off", "keyless"]) {
  await check(`browser failure (Parallel=${parallelMode}) returns original shortHtml, never cloud tiers`, async () => {
    const { provider, calls } = makeChainProvider({
      rawHtml: SHORT_SHELL,
      parallelMode,
      browserResult: null,
    });
    const result = await provider.fetch({ url: FETCH_URL });
    assert.equal(calls.browser.length, 1);
    assert.equal(result.statusCode, 200);
    assert.ok(String(result.body.content).includes("Loading"), "original short HTML is returned");
    assert.deepEqual(calls.cloudKeys, [], "no exa/firecrawl/crawl4ai/parallel keys looked up or called");
  });
}

await check("browser output still short falls back to original shortHtml without cloud tiers", async () => {
  const { provider, calls } = makeChainProvider({
    rawHtml: SHORT_SHELL,
    parallelMode: "off",
    browserResult: `<html><body><p>${"still tiny".repeat(5)}</p></body></html>`,
  });
  const result = await provider.fetch({ url: FETCH_URL });
  assert.equal(calls.browser.length, 1);
  assert.ok(String(result.body.content).includes("Loading"), "falls back to shortHtml when rendered text is also short");
  assert.deepEqual(calls.cloudKeys, []);
});

await check("long visible T1 content returns directly without launching a browser", async () => {
  const full = `<!doctype html><html><body><article>${"Full article text in direct response. ".repeat(20)}</article></body></html>`;
  const { provider, calls } = makeChainProvider({ rawHtml: full, browserResult: LONG_RENDERED });
  const result = await provider.fetch({ url: FETCH_URL });
  assert.equal(calls.browser.length, 0, "T1 success must not launch the browser");
  assert.ok(String(result.body.content).includes("Full article text"));
});

await check("backend resolution: auto by file name, explicit override, safe fallback", () => {
  assert.equal(resolveBrowserBackend("C:\\Tools\\moli.exe", ""), "moli");
  assert.equal(resolveBrowserBackend("C:\\Tools\\moli.exe", "auto"), "moli", "string 'auto' alias also accepted");
  assert.equal(resolveBrowserBackend("C:\\Tools\\Moli.exe", ""), "moli");
  assert.equal(resolveBrowserBackend("/usr/local/bin/moli", ""), "moli");
  assert.equal(resolveBrowserBackend("/opt/chrome/chrome", ""), "chromium");
  assert.equal(resolveBrowserBackend("/home/u/bin/moli-wrapper.sh", ""), "chromium", "wrapper scripts are not assumed to be Moli by name");
  assert.equal(resolveBrowserBackend("", ""), "chromium");
  assert.equal(resolveBrowserBackend("/opt/chrome/chrome", "moli"), "moli", "explicit moli overrides non-moli file name");
  assert.equal(resolveBrowserBackend("C:\\Tools\\moli.exe", "chromium"), "chromium", "explicit chromium overrides moli name");
  assert.equal(resolveBrowserBackend("C:\\Tools\\moli.exe", "bogus"), "moli", "unknown backend setting behaves as auto");
  assert.deepEqual(BROWSER_BACKENDS, ["", "chromium", "moli"]);
});

await check("moliBrowserArgs uses Moli CLI, guard proxy, no bypass list, inner timeout, and profile in tmpDir", () => {
  const tmpDir = path.join(os.tmpdir(), "dshfs-browser-unit");
  const url = "https://example.test/page?a=1";
  const args = moliBrowserArgs({ guardUrl: "http://127.0.0.1:32123", tmpDir, url, timeoutMs: 25000 });
  assert.deepEqual(args.slice(0, 7), ["fetch", "--dump", "html", "--wait", "idle", "--timeout-ms", "20000"]);
  assert.equal(args[7], "--http-proxy");
  assert.equal(args[8], "http://127.0.0.1:32123");
  assert.equal(args[9], "--http-no-proxy");
  assert.equal(args[10], "", "empty bypass list prevents loopback bypass");
  assert.equal(args[11], "--profile-dir");
  assert.equal(args[12], path.join(tmpDir, "profile"));
  assert.equal(args[13], url);
  assert.equal(args.length, 14);
  assert.ok(!args.includes("--headless=new") && !args.includes("--dump-dom") && !args.includes("--user-data-dir="));
  assert.equal(moliBrowserArgs({ guardUrl: "u", tmpDir, url, timeoutMs: 8000 })[6], "3000", "inner timeout stays below short outer budgets");
});

// Real child-process driver for browserDumpDom: intercepts the browser executable
// launch with `node stub.cjs` while running all real spawn/stdout/kill/cleanup logic.
const STUB_SOURCE = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const mode = process.env.STUB_MODE;
const reportFile = process.env.STUB_REPORT;
const args = process.argv.slice(2);
const tmp = process.env.TMP;
if (tmp && tmp.indexOf("dshfs-browser-") !== -1) {
  try {
    fs.mkdirSync(path.join(tmp, "moli-storage-test"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "moli-storage-test", "cookies.sqlite"), "fake-cookie-data");
  } catch (e) {}
}
fs.writeFileSync(reportFile, JSON.stringify({ pid: process.pid, args, tmp, tmpdir: process.env.TMPDIR, temp: process.env.TEMP, noProxy: process.env.NO_PROXY, noProxyLower: process.env.no_proxy }));
if (mode === "hang") {
  setInterval(() => {}, 1000);
} else {
  const body = mode === "ok-moli" ? "Moli rendered body " : "Chromium rendered body ";
  process.stdout.write("<!doctype html><html><body><article><p>" + body.repeat(30) + "</p></article></body></html>");
  process.exit(0);
}
`;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-moli-test-"));
try {
  const stubPath = path.join(tmpRoot, "stub.cjs");
  fs.writeFileSync(stubPath, STUB_SOURCE, "utf8");
  const fakeMoliPath = path.join(tmpRoot, "moli.exe");
  const fakeChromePath = path.join(tmpRoot, "chrome.exe");
  fs.writeFileSync(fakeMoliPath, "");
  fs.writeFileSync(fakeChromePath, "");
  resetBrowserCache();

  const makeSpawnChild = (mode, reportFile) => (cmd, args, opts) =>
    spawn(process.execPath, [stubPath, ...args], {
      ...opts,
      env: { ...opts.env, STUB_MODE: mode, STUB_REPORT: reportFile },
    });

  await check("browserDumpDom runs Moli with guard proxy + TMP/profile inside task dir and cleans up", async () => {
    const reportFile = path.join(tmpRoot, "report-moli-ok.json");
    const html = await browserDumpDom(fakeMoliPath, FETCH_URL, {
      timeoutMs: 8000,
      backend: "",
      spawnChild: makeSpawnChild("ok-moli", reportFile),
    });
    assert.ok(html && html.includes("Moli rendered body"), "Moli HTML output is returned");
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    const a = report.args;
    assert.equal(a[0], "fetch");
    assert.deepEqual(a.slice(1, 5), ["--dump", "html", "--wait", "idle"]);
    assert.equal(a[5], "--timeout-ms");
    assert.equal(a[6], "3000", "outer 8s budget gives inner Moli timeout 3s");
    assert.equal(a[7], "--http-proxy");
    assert.match(a[8], /^http:\/\/127\.0\.0\.1:\d+$/, "proxy points at local guard proxy");
    assert.equal(a[9], "--http-no-proxy");
    assert.equal(a[10], "", "proxy bypass list is explicitly empty");
    assert.equal(report.noProxy, "", "NO_PROXY is cleared for Moli child");
    assert.equal(report.noProxyLower, "", "lowercase no_proxy is cleared for Moli child");
    assert.equal(a[11], "--profile-dir");
    assert.equal(report.tmp, report.tmpdir, "TMP == TMPDIR");
    assert.equal(report.tmp, report.temp, "TMP == TEMP");
    assert.equal(a[12], path.join(report.tmp, "profile"), "profile dir lives inside tmpDir");
    assert.equal(a[13], FETCH_URL);

    const taskDir = report.tmp;
    const deadline = Date.now() + 5000;
    while (exists(taskDir) && Date.now() < deadline) await sleep(100);
    assert.equal(exists(taskDir), false, "task dir (including profile and moli-storage files) is removed");

    // Guard proxy must also be closed after the browser run finishes.
    let guardClosed = false;
    try {
      const probe = await fetch(a[8], { signal: AbortSignal.timeout(1500) });
      void probe;
    } catch {
      guardClosed = true;
    }
    assert.equal(guardClosed, true, "guard proxy port is closed after run");
  });

  await check("browserDumpDom keeps Chromium flags unchanged for non-Moli browsers", async () => {
    const reportFile = path.join(tmpRoot, "report-chrome.json");
    const html = await browserDumpDom(fakeChromePath, FETCH_URL, {
      timeoutMs: 8000,
      backend: "auto",
      spawnChild: makeSpawnChild("ok-chrome", reportFile),
    });
    assert.ok(html && html.includes("Chromium rendered body"));
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    assert.ok(report.args.includes("--headless=new"));
    assert.ok(report.args.includes("--dump-dom"));
    assert.ok(report.args.some((v) => v.startsWith("--user-data-dir=")));
    assert.ok(report.args.some((v) => v.startsWith("--proxy-server=")), "Chromium uses guard proxy args");
    assert.ok(!report.args.includes("fetch"), "no Moli subcommand for Chromium");
  });

  await check("explicit chromium backend overrides moli file name", async () => {
    const reportFile = path.join(tmpRoot, "report-forced-chrome.json");
    const html = await browserDumpDom(fakeMoliPath, FETCH_URL, {
      timeoutMs: 8000,
      backend: "chromium",
      spawnChild: makeSpawnChild("ok-chrome", reportFile),
    });
    assert.ok(html && html.includes("Chromium rendered body"));
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    assert.ok(report.args.includes("--dump-dom"));
  });

  await check("Moli timeout kills process tree and cleans task temp directory", async () => {
    const reportFile = path.join(tmpRoot, "report-timeout.json");
    const started = Date.now();
    const html = await browserDumpDom(fakeMoliPath, FETCH_URL, {
      // 10s 留出本地 Node 子进程冷启动（可能 4s+）时间，确保子进程写入 report 后再触发超时杀树。
      timeoutMs: 10000,
      backend: "auto",
      spawnChild: makeSpawnChild("hang", reportFile),
    });
    assert.equal(html, null, "timed-out run returns null");
    assert.ok(Date.now() - started < 20000, "returns promptly after timeout");
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    // taskkill 本身也是异步子进程，慢机器上创建它要几秒；给足死亡确认窗口。
    assert.equal(await waitPidDead(report.pid, 15000), true, "hanging Moli child is killed");
    const taskDir = report.tmp;
    const deadline = Date.now() + 5000;
    while (exists(taskDir) && Date.now() < deadline) await sleep(100);
    assert.equal(exists(taskDir), false, "task temp dir cleaned even after forced kill");
  });

  await check("aborting signal terminates Moli and resolves null", async () => {
    const reportFile = path.join(tmpRoot, "report-abort.json");
    const controller = new AbortController();
    const started = Date.now();
    const pending = browserDumpDom(fakeMoliPath, FETCH_URL, {
      timeoutMs: 30000,
      signal: controller.signal,
      backend: "",
      spawnChild: makeSpawnChild("hang", reportFile),
    });
    // Wait until the child has actually started and written its report before aborting,
    // instead of a fixed timer that can fire early under parallel CI load.
    const deadline = Date.now() + 10000;
    while (!exists(reportFile) && Date.now() < deadline) await sleep(25);
    assert.ok(exists(reportFile), "child wrote report before abort");
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    controller.abort();
    const html = await pending;
    assert.equal(html, null);
    assert.ok(Date.now() - started < 10000, "abort resolves quickly without waiting for outer timeout");
    assert.equal(await waitPidDead(report.pid, 15000), true, "aborted Moli child is killed");
  });
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

await check("createFetchProvider auto-picks Moli for moli path and passes backend to browserDump", async () => {
  const seen = [];
  const browserImpl = async (browserPath, url, opts) => {
    seen.push({ browserPath, opts });
    return LONG_RENDERED;
  };
  const autoRun = makeChainProvider({ rawHtml: SHORT_SHELL, browserPath: fixtureMoli, browserBackend: "", browserImpl });
  await autoRun.provider.fetch({ url: FETCH_URL });
  assert.equal(seen[0]?.opts.backend, "moli");

  const explicitMoli = makeChainProvider({ rawHtml: SHORT_SHELL, browserPath: fixtureOther, browserBackend: "moli", browserImpl });
  await explicitMoli.provider.fetch({ url: FETCH_URL });
  assert.equal(seen[1]?.opts.backend, "moli");

  const explicitChrome = makeChainProvider({ rawHtml: SHORT_SHELL, browserPath: fixtureMoli, browserBackend: "chromium", browserImpl });
  await explicitChrome.provider.fetch({ url: FETCH_URL });
  assert.equal(seen[2]?.opts.backend, "chromium");
});

await check("moli backend without explicit browserPath skips T1.5 instead of running system Edge with Moli flags", async () => {
  const { provider, calls } = makeChainProvider({
    rawHtml: SHORT_SHELL,
    browserPath: "",
    browserBackend: "moli",
    browserResult: LONG_RENDERED,
  });
  const result = await provider.fetch({ url: FETCH_URL });
  assert.equal(calls.browser.length, 0, "must not launch system default browser with Moli args");
  assert.ok(String(result.body.content).includes("Loading"), "returns original shortHtml");
});

await check("config schema, server wiring, client state/save/Dropdown, and three locales include browserBackend", () => {
  assert.match(indexSource, /browserBackend: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(indexSource, /browserBackend: \(\) => current\(\)\.browserBackend \?\? ""/);
  assert.match(clientSource, /const \[browserBackend, setBrowserBackend\] = react\.useState\(""\)/);
  assert.match(clientSource, /setBrowserBackend\(v\.browserBackend === "chromium" \|\| v\.browserBackend === "moli"/);
  assert.match(clientSource, /path: \["browserBackend"\], value:/);
  assert.ok(clientSource.includes("text: t.browserBackendHint"));
  assert.ok(clientSource.includes("children: t.browserBackendLabel"));
  assert.match(clientSource, /jsx\("option", \{\s*value: "", children: t\.browserBackendAuto \}/);
  const hints = clientSource.match(/browserBackendHint: "([^"]+)"/g) ?? [];
  assert.equal(hints.length, 3, "zh, en, ru hints all exist");
  for (const localeKey of ["browserBackendAuto", "browserBackendChromium", "browserBackendMoli"]) {
    assert.equal((clientSource.match(new RegExp(`${localeKey}:`, "g")) ?? []).length, 3, `${localeKey} in three locales`);
  }
});

// keep reference to source import check (guard against accidental dead import)
assert.ok(providerSource.includes("export function resolveBrowserBackend"));

console.log(`OK: ${checks} Moli browser and short-text fallback checks passed`);

async function waitPidDead(pid, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) return true;
    await sleep(50);
  }
  return !pidAlive(pid);
}
