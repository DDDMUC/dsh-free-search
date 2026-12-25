// #250: extract: "cli" — optional external extractor with safe fallback.
//
// Offline only: a Node stub script stands in for any extractor CLI. Every CLI
// call goes through process.execPath + the stub, so the test is cross-platform
// and never needs trafilatura or network access.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EXTRACT_CLI_MAX_BUFFER,
  EXTRACT_CLI_TIMEOUT_MS,
  createFetchProvider,
  minimalExtractEnv,
  revealWeChatContent,
  runExtractCli,
  slimHtml,
} from "../lib/fetch_provider.js";
import { extractMainHtml } from "../lib/html_extract.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexSource = fs.readFileSync(path.join(root, "lib/index.js"), "utf8");
const clientSource = fs.readFileSync(path.join(root, "lib/client.js"), "utf8");
const node = process.execPath;

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log("  ok  " + name);
};

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-extract-cli-"));
process.on("exit", () => {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});
let seq = 0;
const tmpFile = (name) => path.join(tmpDir, ++seq + "-" + name);

const STUB_SOURCE = [
  "const fs = require('node:fs');",
  "(async () => {",
  "  const args = process.argv.slice(2);",
  "  const mode = args[0] || 'ok';",
  "  const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : ''; };",
  "  const record = (flag, text) => { const p = value(flag); if (p) fs.writeFileSync(p, text); };",
  "  process.stdin.setEncoding('utf8');",
  "  let input = '';",
  "  for await (const chunk of process.stdin) input += chunk;",
  "  record('--stdin', input);",
  "  record('--env', JSON.stringify(process.env));",
  "  record('--argv', JSON.stringify(args));",
  "  if (value('--pid')) fs.writeFileSync(value('--pid'), String(process.pid));",
  "  if (value('--stderr')) process.stderr.write(value('--stderr'));",
  "  if (mode === 'sleep') {",
  "    setTimeout(() => { process.stdout.write('late '.repeat(100)); process.exit(0); }, Number(value('--ms') || '10000'));",
  "    return;",
  "  }",
  "  if (mode === 'exit') { process.stdout.write('must-not-be-used '.repeat(30)); process.exit(Number(value('--code') || '2')); }",
  "  if (mode === 'short') { process.stdout.write(value('--text') || 'tiny'); process.exit(0); }",
  "  if (mode === 'large') { process.stdout.write('x'.repeat(Number(value('--size') || '9000000'))); process.exit(0); }",
  "  process.stdout.write(value('--text') || ('CLI ' + '正文 '.repeat(120)));",
  "  process.exit(0);",
  "})();",
].join("\n");
const stubPath = path.join(tmpDir, "stub.cjs");
fs.writeFileSync(stubPath, STUB_SOURCE);

const URL_BASE = "https://example.test/extract-cli";
const ARTICLE_HTML = "<!doctype html><html><head><style>.noise{display:none}</style><script>var secretScriptPayload = 1;</script></head><body><nav>NAVBAR</nav><aside>SIDEBAR</aside><article><h1>Article heading</h1><p>" + "fallback body ".repeat(40) + "</p><p>END-STDIN-MARKER</p></article><footer>FOOTER</footer></body></html>";
const SLIM = revealWeChatContent(slimHtml(ARTICLE_HTML), URL_BASE);
const SIMPLE = extractMainHtml(SLIM) ?? SLIM;
const ALLOWED_ENV = new Set(["PATH", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "LANG", "LC_ALL", "LC_CTYPE"]);

const makeLogger = () => {
  const logs = [];
  const push = (kind) => (...args) => logs.push({ kind, text: args.map(String).join(" ") });
  return { logs, info: push("info"), warn: push("warn"), error: push("error"), debug: push("debug") };
};
const extractLogs = (logger) =>
  logger.logs.filter((entry) => entry.text.startsWith("free-search: extract ")).map((entry) => entry.text);

const makeProvider = (config = {}) => {
  const logger = config.logger ?? makeLogger();
  const provider = createFetchProvider({
    resolveApiKey: async () => undefined,
    logger,
    validateUrl: async () => {},
    browserEnabled: () => Boolean(config.browserEnabled),
    browserPath: () => config.browserPath ?? "",
    extract: () => (config.extract === undefined ? "cli" : config.extract),
    extractCommand: () => (config.command === undefined ? node : config.command),
    extractArgs: () => (config.args === undefined ? [stubPath, "ok"] : config.args),
    extractCliTimeoutMs: config.timeoutMs ?? EXTRACT_CLI_TIMEOUT_MS,
    extractCliMaxBuffer: config.maxBuffer ?? EXTRACT_CLI_MAX_BUFFER,
    directFetch: config.directFetch ?? (async () => ({
      url: URL_BASE,
      status: 200,
      contentType: "text/html; charset=utf-8",
      text: config.html ?? ARTICLE_HTML,
    })),
    ...(config.browserDump ? { browserDump: config.browserDump } : {}),
  });
  return { provider, logger };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const waitForPidFile = async (file, timeoutMs = 10000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const pid = Number(fs.readFileSync(file, "utf8"));
      if (pid > 0) return pid;
    } catch {}
    await sleep(25);
  }
  return 0;
};
const waitForDead = async (pid, timeoutMs = 2000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!pidAlive(pid)) return true;
    await sleep(25);
  }
  return !pidAlive(pid);
};

await check("default limit constants are 15s and 8MB", () => {
  assert.equal(EXTRACT_CLI_TIMEOUT_MS, 15000);
  assert.equal(EXTRACT_CLI_MAX_BUFFER, 8 * 1024 * 1024);
});

await check("schema exposes volatile extractCommand / extractArgs and wires them", () => {
  assert.match(indexSource, /extract: z\.string\(\)\.default\("off"\)\.volatile\(\)/);
  assert.match(indexSource, /extractCommand: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(indexSource, /extractArgs: z\.array\(z\.string\(\)\)\.default\(\[\]\)\.volatile\(\)/);
  assert.match(indexSource, /extractCommand: \(\) => current\(\)\.extractCommand \?\? ""/);
  assert.match(indexSource, /extractArgs: \(\) => current\(\)\.extractArgs \?\? \[\]/);
});

await check("minimalExtractEnv drops credentials and proxy variables", () => {
  const env = minimalExtractEnv({
    PATH: "/usr/bin",
    HOME: "/home/u",
    TEMP: "/tmp",
    SystemRoot: "C:\\Windows",
    OPENAI_API_KEY: "sk-secret",
    HTTP_PROXY: "http://user:pass@127.0.0.1:7890",
  });
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.HOME, "/home/u");
  assert.equal(env.TEMP, "/tmp");
  assert.equal(env.SystemRoot, "C:\\Windows");
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.HTTP_PROXY, undefined);
  const onlyWhitelisted = minimalExtractEnv({
    ...Object.fromEntries([...ALLOWED_ENV].map((name) => [name, "value"])),
    OPENAI_API_KEY: "sk-secret",
    HTTPS_PROXY: "http://user:pass@127.0.0.1:7890",
  });
  for (const key of Object.keys(onlyWhitelisted)) {
    assert.ok(ALLOWED_ENV.has(key.toUpperCase()), "minimalExtractEnv returned non-whitelisted key: " + key);
  }
});

await check("runExtractCli refuses an empty command without spawning", async () => {
  const outcome = await runExtractCli({ command: "  ", args: [], html: "<p>x</p>" });
  assert.deepEqual(outcome, { ok: false, reason: "empty-command" });
});

await check("T1 runs the CLI, returns kind=text, and passes stdin/args/env verbatim", async () => {
  const stdinFile = tmpFile("stdin.txt");
  const envFile = tmpFile("env.json");
  const argvFile = tmpFile("argv.json");
  const trickyArgs = ["arg with spaces", "\"double quoted\"", "'single quoted'", "a&b", "$HOME", "semi;colon"];
  const args = [stubPath, "ok", "--stdin", stdinFile, "--env", envFile, "--argv", argvFile, "--stderr", "STDERR-NOISE", ...trickyArgs];
  const { provider, logger } = makeProvider({ args });
  const injected = {
    DSH_TEST_API_KEY: "sk-fake-api-key-" + Date.now(),
    OPENAI_API_KEY: "sk-fake-openai-" + Date.now(),
    HTTP_PROXY: "http://user:proxy-secret@127.0.0.1:9",
    HTTPS_PROXY: "http://user:proxy-secret@127.0.0.1:9",
    ALL_PROXY: "socks5://user:proxy-secret@127.0.0.1:9",
    DSH_TEST_PROXY_CREDENTIALS: "proxy-secret-" + Date.now(),
  };
  const previous = {};
  for (const [key, value] of Object.entries(injected)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  let result;
  try {
    result = await provider.fetch({ url: URL_BASE }, undefined);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.equal(result.statusCode, 200);
  assert.equal(result.truncated, false);
  assert.equal(result.body.kind, "text");
  assert.match(result.body.content, /^CLI /);
  assert.ok(!result.body.content.includes("STDERR-NOISE"), "stderr must not enter the body");
  const stdin = fs.readFileSync(stdinFile, "utf8");
  assert.equal(stdin, SLIM);
  assert.ok(stdin.includes("END-STDIN-MARKER"), "stdin must contain the complete HTML");
  assert.ok(!stdin.includes("secretScriptPayload"), "slimHtml must run before the CLI");
  const argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
  assert.deepEqual(argv, args.slice(1), "arguments are passed verbatim");
  for (const tricky of trickyArgs) assert.ok(argv.includes(tricky), "literal argument survived: " + tricky);
  assert.ok(!JSON.stringify(argv).includes(URL_BASE), "URL is not passed to the CLI");
  const childEnv = JSON.parse(fs.readFileSync(envFile, "utf8"));
  for (const key of Object.keys(injected)) assert.equal(childEnv[key], undefined, "env leak: " + key);
  // Windows (libuv) and sandbox wrappers add their own OS variables (e.g. HOMEDRIVE);
  // minimalExtractEnv itself is checked above, here verify credentials never reach the child.
  assert.ok(Object.keys(childEnv).some((key) => key.toUpperCase() === "PATH"), "child still receives PATH");
  const logs = extractLogs(logger);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /source=cli/);
  assert.match(logs[0], /mode=cli/);
  assert.ok(!/\bcli=/.test(logs[0]), "successful extraction has no cli failure reason");
});

await check("T1.5 browser HTML also runs the CLI and returns kind=text", async () => {
  const html = "<!doctype html><html><body><article><h1>Browser tier</h1><p>" + "browser tier body ".repeat(40) + "</p><p>T15-MARKER</p></article></body></html>";
  const url = URL_BASE + "/t15";
  const stdinFile = tmpFile("stdin15.txt");
  const { provider, logger } = makeProvider({
    browserEnabled: true,
    browserPath: node,
    browserDump: async () => html,
    directFetch: async () => { throw new Error("direct unavailable"); },
    args: [stubPath, "ok", "--stdin", stdinFile],
  });
  const result = await provider.fetch({ url }, undefined);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.kind, "text");
  assert.match(result.body.content, /^CLI /);
  const stdin = fs.readFileSync(stdinFile, "utf8");
  assert.equal(stdin, revealWeChatContent(slimHtml(html), url));
  assert.ok(stdin.includes("T15-MARKER"));
  const logs = extractLogs(logger);
  assert.ok(logs.some((line) => /source=cli/.test(line) && /mode=cli/.test(line)), "T1.5 logs source=cli");
});

const assertFallback = async (label, config, logPattern, expected = { source: "simple", content: SIMPLE }) => {
  const { provider, logger } = makeProvider(config);
  const result = await provider.fetch({ url: URL_BASE }, undefined);
  assert.equal(result.statusCode, 200, label);
  assert.equal(result.body.kind, "html", label + ": falls back to HTML");
  assert.equal(result.body.content, expected.content, label + ": fallback body");
  const logs = extractLogs(logger);
  assert.ok(logs.length >= 1, label + ": extraction logged");
  assert.match(logs[0], new RegExp("source=" + expected.source), label + ": source " + expected.source);
  assert.match(logs[0], logPattern, label + ": failure reason " + logPattern);
  return result;
};

await check("empty command / missing command / nonzero / short / oversize all fall back to simple", async () => {
  await assertFallback("empty command", { command: "", args: [] }, /cli=empty-command/);
  await assertFallback("missing command", { command: "dshfs-no-such-extract-command-" + process.pid, args: [] }, /cli=not-found/);
  await assertFallback("nonzero exit", { args: [stubPath, "exit", "--code", "3"] }, /cli=nonzero exit=3/);
  await assertFallback("short output", { args: [stubPath, "short", "--text", "tiny"] }, /cli=too-short len=4/);
  await assertFallback("output over limit", { maxBuffer: 2048, args: [stubPath, "large", "--size", "5000"] }, /cli=output-too-large/);
});

await check("when the CLI fails and simple also finds nothing, the slim HTML is returned", async () => {
  const html = "<html><head><style>" + ".a{color:red}".repeat(60) + "</style></head><body><p>tiny text</p></body></html>";
  const slim = revealWeChatContent(slimHtml(html), URL_BASE);
  assert.equal(extractMainHtml(slim), null, "built-in extractor finds nothing on this page");
  await assertFallback(
    "simple fallback fails",
    { html, args: [stubPath, "short", "--text", "tiny"] },
    /cli=too-short len=4/,
    { source: "slim", content: slim },
  );
});

await check("timeout kills the child, falls back to simple and leaves no process behind", async () => {
  const pidFile = tmpFile("timeout.pid");
  // 给冷启动 node 子进程留足启动与写 pid 文件的余量，避免并行全量测试高负载下 800ms 内就被 SIGKILL 而读不到 pid 文件
  // 10s 窗口大于本地沙箱/安全软件导致的子进程冷启动开销（实测 1.5–4.5s），避免子进程还没写好 pid 就被杀。
  const { provider, logger } = makeProvider({ timeoutMs: 10000, args: [stubPath, "sleep", "--ms", "30000", "--pid", pidFile] });
  const started = Date.now();
  const result = await provider.fetch({ url: URL_BASE }, undefined);
  assert.ok(Date.now() - started < 22000, "timeout should fire near 10000ms");
  assert.equal(result.body.kind, "html");
  assert.equal(result.body.content, SIMPLE);
  assert.match(extractLogs(logger)[0], /source=simple/);
  assert.match(extractLogs(logger)[0], /cli=timeout/);
  const pid = await waitForPidFile(pidFile, 3000);
  assert.ok(pid > 0, "child pid was recorded");
  assert.ok(await waitForDead(pid), "child is gone after timeout");
});

await check("abort cancels extraction, kills the child and rejects without residue", async () => {
  const pidFile = tmpFile("abort.pid");
  // 外层超时必须明显大于 waitForPidFile 的默认等待（10s），避免冷启动慢时被测试自身超时先杀。
  const { provider } = makeProvider({ timeoutMs: 25000, args: [stubPath, "sleep", "--ms", "25000", "--pid", pidFile] });
  const controller = new AbortController();
  const pending = provider.fetch({ url: URL_BASE }, controller.signal).then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error }),
  );
  const pid = await waitForPidFile(pidFile);
  assert.ok(pid > 0, "CLI child started before abort");
  controller.abort(new Error("test extraction cancel"));
  const outcome = await pending;
  assert.equal(outcome.ok, false);
  assert.match(String(outcome.error && outcome.error.message ? outcome.error.message : outcome.error), /test extraction cancel/);
  assert.ok(await waitForDead(pid), "aborted child is gone");
});

await check("non-HTML responses never invoke the external extractor", async () => {
  const plain = "plain text response ".repeat(30);
  const url = URL_BASE + "/plain";
  const stdinFile = tmpFile("stdin-plain.txt");
  const { provider, logger } = makeProvider({
    directFetch: async () => ({ url, status: 200, contentType: "text/plain; charset=utf-8", text: plain }),
    args: [stubPath, "ok", "--stdin", stdinFile],
  });
  const result = await provider.fetch({ url }, undefined);
  assert.equal(result.body.kind, "html");
  const slim = revealWeChatContent(slimHtml(plain), url);
  assert.equal(result.body.content, extractMainHtml(slim) ?? slim);
  assert.equal(fs.existsSync(stdinFile), false, "the CLI must not run for non-HTML");
  const logs = extractLogs(logger);
  assert.match(logs[0], /cli=not-html/);
});

await check("extract off and simple keep their previous behavior and never spawn the CLI", async () => {
  const offStdin = tmpFile("off-stdin.txt");
  const off = makeProvider({ extract: "off", args: [stubPath, "ok", "--stdin", offStdin] });
  const offResult = await off.provider.fetch({ url: URL_BASE }, undefined);
  assert.equal(offResult.body.kind, "html");
  assert.equal(offResult.body.content, SLIM);
  assert.equal(fs.existsSync(offStdin), false);
  assert.equal(extractLogs(off.logger).length, 0, "off mode writes no extraction log");

  const simpleStdin = tmpFile("simple-stdin.txt");
  const simple = makeProvider({ extract: "simple", args: [stubPath, "ok", "--stdin", simpleStdin] });
  const simpleResult = await simple.provider.fetch({ url: URL_BASE }, undefined);
  assert.equal(simpleResult.body.kind, "html");
  assert.equal(simpleResult.body.content, SIMPLE);
  assert.equal(fs.existsSync(simpleStdin), false);
  assert.match(extractLogs(simple.logger)[0], /source=simple/);
  assert.match(extractLogs(simple.logger)[0], /mode=simple/);
});

await check("settings card round-trips the three modes and CLI fields", () => {
  assert.match(clientSource, /const \[extract, setExtract\] = react\.useState\("off"\)/);
  assert.match(clientSource, /const \[extractCommand, setExtractCommand\] = react\.useState\(""\)/);
  assert.match(clientSource, /const \[extractArgs, setExtractArgs\] = react\.useState\(""\)/);
  assert.match(clientSource, /setExtract\(\["off", "simple", "cli"\]\.includes\(v\.extract\) \? v\.extract : "off"\)/);
  assert.match(clientSource, /setExtractCommand\(String\(v\.extractCommand \?\? ""\)\)/);
  assert.match(clientSource, /setExtractArgs\(\(Array\.isArray\(v\.extractArgs\)/);
  assert.match(clientSource, /path: \["extract"\], value: \["off", "simple", "cli"\]\.includes\(extract\) \? extract : "off"/);
  assert.match(clientSource, /path: \["extractCommand"\], value: String\(extractCommand \?\? ""\)\.trim\(\)/);
  assert.match(clientSource, /path: \["extractArgs"\]/);
  assert.match(clientSource, /value: String\(extractArgs \?\? ""\)\.split\(\/\\r\?\\n\/\)/);
  assert.match(clientSource, /value: "off", children: t\.extractModeOff/);
  assert.match(clientSource, /value: "simple", children: t\.extractModeSimple/);
  assert.match(clientSource, /value: "cli", children: t\.extractModeCli/);
  assert.match(clientSource, /extract === "cli"/);
  for (const copy of ["抓取时提取正文", "Extract the main content when fetching", "Извлекать основное содержимое при fetch"]) {
    assert.ok(clientSource.includes(copy), "copy: " + copy);
  }
  for (const key of ["extractModeOff", "extractModeSimple", "extractModeCli", "extractCommandLabel", "extractCommandHint", "extractArgsLabel", "extractArgsHint", "extractArgsPlaceholder"]) {
    assert.equal(clientSource.split(key + ":").length - 1, 3, "three locale copies for " + key);
  }
});

console.log("");
console.log("OK: " + checks + " extract CLI checks passed");
