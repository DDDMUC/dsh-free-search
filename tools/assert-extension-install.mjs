// 「扩展」分区的安装路径。
//
// 这里唯一危险的动作是把包名交给 pnpm。所以整条链路有一道硬闸：
// 包名必须命中服务端白名单 installableEngine()，客户端传什么都不作数。
// 断言直接从 lib/index.js 里读 handler 源码来钉这一点，而不是只看 UI。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  INSTALLABLE_ENGINES,
  installableEngine,
} from "../lib/external_engines.js";
import { spawn } from "node:child_process";
import {
  pnpmInvocation,
  resolvePnpm,
  applyPnpmEvent,
  installStatus,
  isValidPackageName,
  resetInstallState,
  startInstall,
  ensureMinimumReleaseAgeExclude,
  snapshotProfileState,
  reconcileProfileAfterFailure,
  checkLockfileConsistency,
} from "../lib/external_install.js";

const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// ------------------------------------------------------------------ 白名单
await check("the installable list is a hard-coded allowlist", async () => {
  assert.ok(INSTALLABLE_ENGINES.length >= 1, "the list must not be empty");
  for (const entry of INSTALLABLE_ENGINES) {
    assert.equal(typeof entry.packageName, "string");
    assert.ok(entry.packageName.length > 0);
    assert.ok(entry.label?.en, `${entry.packageName} needs an English label`);
    assert.ok(entry.description?.zh && entry.description?.en, `${entry.packageName} needs both descriptions`);
    assert.equal(Array.isArray(entry.requiresKey), true);
  }
  assert.equal(installableEngine("dsh-free-search-engine-webz")?.id, "webz");
  // Anything else is refused, including a same-prefix lookalike.
  assert.equal(installableEngine("dsh-free-search-engine-evil"), undefined);
  assert.equal(installableEngine("evil"), undefined);
  assert.equal(installableEngine(""), undefined);
  assert.equal(installableEngine(undefined), undefined);
});

await check("the install handler checks the allowlist, not the client input", async () => {
  const at = index.indexOf("async extensionsInstall(request)");
  assert.ok(at > 0, "the install handler is missing");
  const block = index.slice(at, at + 2000);
  assert.match(
    block,
    /const entry = installableEngine\(packageName\) \?\? installableResearch\(packageName\);/,
    "the allowlist must be consulted for both kinds",
  );
  assert.match(block, /if \(entry === undefined\)/, "an unknown package must be refused");
  assert.match(block, /code: "not-installable"/);
  // The name that reaches pnpm is the one from the request, but only after the
  // allowlist lookup — an unlisted name never gets there.
  assert.match(block, /await startInstall\(\{ profileDir, packageName, dshHome: dshHomeDir\(\) \}\)/);
});

await check("link mode no longer blocks extension installs", async () => {
  // 装的是「另一个包」（扩展引擎），不是自己；本插件自己的 link 与它无关。
  // 自升级那条路径仍然拒绝 link 模式 —— 见 assert-extension-target.mjs。
  const at = index.indexOf("async extensionsInstall(request)");
  const block = index.slice(at, at + 2000);
  assert.equal(/code: "local-link-mode"/.test(block), false, "the own-link guard must not live here");
  assert.match(block, /await startInstall\(\{ profileDir, packageName, dshHome: dshHomeDir\(\) \}\)/);
});

await check("a successful install rescans before answering", async () => {
  const at = index.indexOf("async extensionsInstall(request)");
  const block = index.slice(at, at + 2000);
  const installAt = block.indexOf("await startInstall");
  const rescanAt = block.indexOf("await extensions.rescan()");
  assert.ok(installAt > 0 && rescanAt > installAt, "the rescan must follow the install");
});

// ------------------------------------------------------------------ 包名
await check("package names are validated before they become an argument", async () => {
  assert.equal(isValidPackageName("dsh-free-search-engine-webz"), true);
  assert.equal(isValidPackageName("@scope/name"), true);
  assert.equal(isValidPackageName("@scope/name.with-dots"), true);
  // Flag injection: pnpm would read the rest as options.
  assert.equal(isValidPackageName("-g"), false);
  assert.equal(isValidPackageName("--global"), false);
  // Shell metacharacters: spawn runs with shell:false, but refuse them anyway.
  assert.equal(isValidPackageName("a;rm -rf /"), false);
  assert.equal(isValidPackageName("a b"), false);
  assert.equal(isValidPackageName("a/../../b"), false);
  assert.equal(isValidPackageName(""), false);
  assert.equal(isValidPackageName(undefined), false);
  assert.equal(isValidPackageName(42), false);
});

await check("pnpm is started through the working platform invocation", async () => {
  // Windows has no pnpm.exe: spawn("pnpm", shell:false) is ENOENT and
  // spawn("pnpm.cmd", shell:false) is EINVAL, so cmd.exe is the only way in.
  const win = pnpmInvocation(["add", "x", "--reporter=ndjson"], "win32");
  assert.equal(win.shell, false, "Node must not add a shell of its own");
  assert.match(win.command, /cmd\.exe/i, "windows goes through cmd.exe");
  assert.deepEqual(win.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.equal(win.args[3], "pnpm add x --reporter=ndjson");

  // POSIX keeps the direct exec: no shell anywhere in the path.
  const posix = pnpmInvocation(["add", "x", "--reporter=ndjson"], "linux");
  assert.equal(posix.command, "pnpm");
  assert.deepEqual(posix.args, ["add", "x", "--reporter=ndjson"]);
  assert.equal(posix.shell, false);

  // Nothing that survives isValidPackageName may carry shell syntax.
  assert.equal(isValidPackageName("a;rm -rf /"), false);
});

await check("a resolved pnpm script bypasses the shell and PATH entirely", async () => {
  // #188: a DSH desktop install keeps pnpm off PATH. Once resolvePnpm() has a
  // script, the call is `node <script> ...` with an argument array.
  const script = path.join("/opt/dsh", "dsh-runtimes", "rt", "dependencies", "pnpm", "bin", "pnpm.cjs");
  const call = pnpmInvocation(["add", "x"], "win32", { executable: "/usr/bin/node", script });
  assert.equal(call.command, "/usr/bin/node");
  assert.deepEqual(call.args, [script, "add", "x"]);
  assert.equal(call.shell, false);
  // No cmd.exe wrapper, so no string joining and nothing for the shell to read.
  assert.equal(call.args.some((a) => typeof a === "string" && a.includes("/c")), false);
});

await check("the managed runtime pnpm is found without touching PATH", async () => {
  // Build a fake DSH home with the real desktop layout and confirm the scan
  // finds it. The runtime folder name is not fixed, so a second folder with no
  // pnpm sits in front to prove the scan does not just take the first one.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-pnpm-"));
  try {
    const withPnpm = path.join(home, "dsh-runtimes", "rt-a", "dependencies", "pnpm", "bin");
    fs.mkdirSync(withPnpm, { recursive: true });
    fs.writeFileSync(path.join(withPnpm, "pnpm.cjs"), "");
    fs.mkdirSync(path.join(home, "dsh-runtimes", "rt-b", "dependencies"), { recursive: true });

    const found = resolvePnpm({ dshHome: home, env: {} });
    assert.equal(found.script, path.join(withPnpm, "pnpm.cjs"));
    assert.equal(found.executable, process.execPath, "the running node runs the script");

    // PNPM_HOME is the second candidate, and an empty env must not crash.
    const homeBin = path.join(home, "pnpm-home");
    fs.mkdirSync(homeBin, { recursive: true });
    fs.writeFileSync(path.join(homeBin, "pnpm.cjs"), "");
    assert.equal(resolvePnpm({ dshHome: null, env: { PNPM_HOME: homeBin } }).script, path.join(homeBin, "pnpm.cjs"));

    // Nothing found anywhere: null, not a throw. The caller turns this into a
    // "pnpm is not available" message instead of a package install failure.
    assert.deepEqual(resolvePnpm({ dshHome: path.join(home, "missing"), env: { PNPM_HOME: "" } }), {
      executable: null,
      script: null,
    });
    assert.deepEqual(resolvePnpm(), { executable: null, script: null });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

await check("a missing pnpm is reported as a prerequisite, not a failed install", async () => {
  // Reading the source is the only way to pin this without uninstalling pnpm.
  const source = fs.readFileSync(new URL("lib/external_install.js", root), "utf8");
  assert.match(source, /code: "pnpm-missing"/, "a missing pnpm needs its own code");
  assert.match(source, /const resolved = resolvePnpm\(\{ dshHome \}\);/);
  assert.match(source, /pnpmInvocation\(\[verb, target, "--reporter=ndjson"\], process\.platform, resolved\)/, "the verb decides add vs remove and update targets @latest");
  assert.match(source, /export async function startRemove\(/, "removal shares the job runner");
  assert.match(source, /export async function startInstall\(\{ profileDir, packageName, timeoutMs = INSTALL_TIMEOUT_MS, dshHome \}\)/, "dshHome must be threaded through");
  // The cmd.exe fallback reports a missing pnpm as a shell message with exit 1;
  // that has to be translated, or the user sees "not recognized" instead.
  assert.match(source, /is not recognized as an internal or external command/);
});

await check("a real pnpm starts through that invocation", async () => {
  // 真的起一次（只跑 --version）：构造错了这里就会红。
  //
  // 这里必须走 resolvePnpm() 解析出来的那条路径，而不是裸的 pnpmInvocation(["--version"])。
  // 后者只在 PATH 上有 pnpm 的机器上成立——而 DSH 桌面版恰恰把 pnpm 放在自己的运行时目录里、
  // 不放进 PATH，所以这个冒烟测试会在真实的桌面环境里假失败（#188 的后续反馈）。
  // 两条路径都找不到时不能假装成功：明确报「这台机器没有 pnpm，冒烟测试跳过」。
  const dshHome = process.env.DSH_HOME ?? path.join(os.homedir(), ".dsh");
  const resolved = resolvePnpm({ dshHome });
  const onPath = () => {
    // 只有还没解析到脚本时才轮询 PATH：有脚本就不该再依赖 PATH。
    return pnpmInvocation(["--version"]);
  };
  const call = resolved.script === null
    ? onPath()
    : pnpmInvocation(["--version"], process.platform, resolved);

  const result = await new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawn(call.command, call.args, { shell: call.shell, windowsHide: true });
    } catch (error) {
      resolve({ code: -1, error: String(error && error.message) });
      return;
    }
    child.stdout?.on("data", (c) => (out += c));
    child.on("error", (error) => resolve({ code: -1, error: String(error.code) }));
    child.on("close", (code) => resolve({ code, out: out.trim() }));
  });

  if (result.code !== 0) {
    // 没有 pnpm 的机器不是这个断言的失败对象：它要说的是「解析出来的调用能起来」。
    // 只有当 resolvePnpm 找到脚本却仍起不来时，才是真的构造错了。
    if (resolved.script === null) {
      console.log(`  skip  no pnpm on this machine (no managed runtime, not on PATH)`);
      return;
    }
    assert.equal(result.code, 0, "resolved pnpm did not start: " + JSON.stringify(result));
  }
  assert.match(String(result.out), /^\d+\.\d+/, "unexpected pnpm output: " + result.out);
});

// ------------------------------------------------------------------ 进度
await check("ndjson events fold into stage + package count", async () => {
  const state = { stage: "resolution", imported: 0 };
  applyPnpmEvent(state, JSON.stringify({ name: "pnpm:stage", stage: "resolution_started" }));
  assert.equal(state.stage, "resolution");
  applyPnpmEvent(state, JSON.stringify({ name: "pnpm:stage", stage: "importing_started" }));
  assert.equal(state.stage, "importing");
  applyPnpmEvent(state, JSON.stringify({ name: "pnpm:progress", packageId: "a@1.0.0", status: "resolved" }));
  assert.equal(state.imported, 0, "resolved is not an import");
  applyPnpmEvent(state, JSON.stringify({ name: "pnpm:progress", packageId: "a@1.0.0", status: "imported" }));
  assert.equal(state.imported, 1);
  // The same package may report again; the count must not double.
  applyPnpmEvent(state, JSON.stringify({ name: "pnpm:progress", packageId: "a@1.0.0", status: "imported" }));
  assert.equal(state.imported, 1, "the counter is a set, not an event count");
  // A cached package counts as imported too.
  applyPnpmEvent(state, JSON.stringify({ name: "pnpm:progress", packageId: "b@2.0.0", status: "found_in_store" }));
  assert.equal(state.imported, 2);
  applyPnpmEvent(state, JSON.stringify({ name: "pnpm:summary" }));
  assert.equal(state.stage, "done");
});

await check("garbage lines are ignored, not fatal", async () => {
  const state = { stage: "resolution", imported: 0 };
  assert.equal(applyPnpmEvent(state, "not json"), false);
  assert.equal(applyPnpmEvent(state, JSON.stringify({ name: "pnpm:fetching-progress", status: "started" })), false);
  assert.equal(state.stage, "resolution");
});

await check("progress has no percentage field, because none exists", async () => {
  const status = installStatus("anything");
  assert.deepEqual(Object.keys(status).sort(), ["imported", "message", "ok", "packageName", "running", "stage"]);
  assert.equal("percent" in status, false, "there is no completion event per download, so no percentage may be shown");
  assert.equal(status.stage, "idle");
});

// ------------------------------------------------------------------ 安装
await check("a bad package name never reaches pnpm", async () => {
  resetInstallState();
  const result = await startInstall({ profileDir: "/tmp/does-not-exist", packageName: "-g" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid-package-name");
});

await check("a failed pnpm run reports the last meaningful lines", async () => {
  resetInstallState();
  const result = await startInstall({
    profileDir: "/tmp/does-not-exist",
    packageName: "dsh-free-search-engine-webz",
    timeoutMs: 5000,
  });
  // pnpm is either missing or cannot find the dir; either way it must not throw.
  assert.equal(typeof result.ok, "boolean");
  if (!result.ok) {
    assert.ok(
      ["install-failed", "install-timeout", "install-blocked", "pnpm-missing"].includes(result.code),
      `unexpected code ${result.code}`,
    );
    assert.equal(typeof result.message, "string");
  }
  assert.equal(installStatus("dsh-free-search-engine-webz").running, false, "the job must not stay running");
});

await check("the minimum-release-age refusal uses persistent package exemption, never a CLI bypass", async () => {
  const src = fs.readFileSync(new URL("lib/external_install.js", root), "utf8");
  assert.match(src, /ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION/);
  assert.match(src, /code: "install-blocked"/);
  assert.equal(src.includes("--config.minimumReleaseAge=0"), false, "no command-line release-age bypass may remain");
  assert.match(src, /ensureMinimumReleaseAgeExclude\(profileDir, packageName\)/);
  assert.match(src, /minimumReleaseAgeExclude/);
});

await check("minimumReleaseAgeExclude receives a bare package name idempotently", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-age-exempt-"));
  try {
    const file = path.join(dir, "pnpm-workspace.yaml");
    fs.writeFileSync(file, `packages:\n  - .\n\n# keep this comment\nminimumReleaseAgeExclude:\n  - existing-pkg\n  - '@scope/old'\nallowBuilds:\n  ssh2: true\n`);
    const first = ensureMinimumReleaseAgeExclude(dir, "dsh-free-search-engine-webz");
    assert.equal(first.ok, true);
    assert.equal(first.changed, true);
    const updated = fs.readFileSync(file, "utf8");
    assert.match(updated, /- dsh-free-search-engine-webz/);
    assert.match(updated, /- existing-pkg/);
    assert.match(updated, /- '@scope\/old'/);
    assert.match(updated, /# keep this comment/);
    assert.match(updated, /allowBuilds:\n  ssh2: true/);
    const second = ensureMinimumReleaseAgeExclude(dir, "dsh-free-search-engine-webz");
    assert.equal(second.changed, false);
    assert.equal(second.alreadyExempt, true);
    const scoped = ensureMinimumReleaseAgeExclude(dir, "@scope/pkg");
    assert.equal(scoped.changed, true);
    assert.match(fs.readFileSync(file, "utf8"), /- '@scope\/pkg'/);

    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-age-fresh-"));
    const created = ensureMinimumReleaseAgeExclude(freshDir, "dsh-free-search-engine-brave");
    assert.equal(created.changed, true);
    assert.match(fs.readFileSync(path.join(freshDir, "pnpm-workspace.yaml"), "utf8"), /minimumReleaseAgeExclude:\n  - dsh-free-search-engine-brave/);
    fs.rmSync(freshDir, { recursive: true, force: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check("install persists the exemption and runs pnpm without a cooldown-bypass flag", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-install-exempt-"));
  try {
    const profile = path.join(base, "profile");
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, "package.json"), JSON.stringify({ name: "p", dependencies: {} }));
    fs.writeFileSync(path.join(profile, "pnpm-workspace.yaml"), "packages:\n  - .\n");
    const binDir = path.join(base, "dsh-runtimes", "rt", "dependencies", "pnpm", "bin");
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(
      path.join(binDir, "pnpm.cjs"),
      `const fs = require("node:fs");\nfs.writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));\nconsole.log(JSON.stringify({ name: "pnpm:summary" }));\n`,
    );
    resetInstallState();
    const result = await startInstall({
      profileDir: profile,
      packageName: "dsh-free-search-engine-webz",
      dshHome: base,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const workspace = fs.readFileSync(path.join(profile, "pnpm-workspace.yaml"), "utf8");
    assert.match(workspace, /- dsh-free-search-engine-webz/);
    const argv = JSON.parse(fs.readFileSync(path.join(profile, "argv.json"), "utf8"));
    assert.equal(argv[0], "add");
    assert.equal(argv[1], "dsh-free-search-engine-webz");
    assert.equal(argv.includes("--config.minimumReleaseAge=0"), false);
    assert.ok(argv.includes("--reporter=ndjson"));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

await check("a failed extension job restores a poisoned lockfile and preserves dsh-free-search", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-install-recover-"));
  try {
    const profile = path.join(base, "profile");
    const coreDir = path.join(profile, "node_modules", "dsh-free-search");
    fs.mkdirSync(coreDir, { recursive: true });
    const manifest = JSON.stringify({ name: "p", dependencies: { "dsh-free-search": "0.2.0", victim: "1.0.0" } }, null, 2) + "\n";
    const lock = "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      dsh-free-search:\n        specifier: 0.2.0\n      victim:\n        specifier: 1.0.0\n";
    fs.writeFileSync(path.join(profile, "package.json"), manifest);
    fs.writeFileSync(path.join(profile, "pnpm-lock.yaml"), lock);
    fs.writeFileSync(path.join(coreDir, "package.json"), JSON.stringify({ name: "dsh-free-search", version: "0.2.0" }));
    const binDir = path.join(base, "dsh-runtimes", "rt", "dependencies", "pnpm", "bin");
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(
      path.join(binDir, "pnpm.cjs"),
      `const fs = require("node:fs");\nconst path = require("node:path");\nfs.writeFileSync("package.json", "{ broken");\nfs.writeFileSync("pnpm-lock.yaml", "lockfileVersion: '9.0'\\nimporters: {}\\n");\nconst core = path.join(process.cwd(), "node_modules", "dsh-free-search");\nconst ignored = path.join(process.cwd(), "node_modules", ".ignored", "dsh-free-search");\nfs.mkdirSync(path.dirname(ignored), { recursive: true });\nfs.renameSync(core, ignored);\nconsole.error("ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION simulated lockfile failure");\nprocess.exit(1);\n`,
    );
    resetInstallState();
    const result = await startInstall({
      profileDir: profile,
      packageName: "dsh-free-search-engine-webz",
      dshHome: base,
    });
    assert.equal(result.ok, false);
    assert.ok(result.lockfileCheck && result.lockfileCheck.checked === true, "failure must carry lockfileCheck");
    assert.ok(result.lockfileCheck.restored.includes("package.json"));
    assert.ok(result.lockfileCheck.restored.includes("pnpm-lock.yaml"));
    assert.equal(result.lockfileCheck.coreRestored, true);
    assert.equal(result.lockfileCheck.ok, true, JSON.stringify(result.lockfileCheck));
    assert.equal(fs.readFileSync(path.join(profile, "package.json"), "utf8"), manifest);
    assert.equal(fs.readFileSync(path.join(profile, "pnpm-lock.yaml"), "utf8"), lock);
    assert.equal(fs.existsSync(path.join(coreDir, "package.json")), true);
    assert.equal(checkLockfileConsistency(profile).ok, true);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

// 超时会先 finish（用户已看到结果），close 处理器随后才跑。那之后还原的
// 结果必须还能从 installStatus 读到——否则「另一个插件的包没回来」是静默的。
await check("a timeout still reports the restore outcome", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-timeout-"));
  const profile = path.join(base, "profile");
  const modulesDir = path.join(profile, "node_modules");
  fs.mkdirSync(path.join(modulesDir, "victim"), { recursive: true });
  fs.writeFileSync(path.join(profile, "package.json"), JSON.stringify({ name: "p", dependencies: {} }));
  fs.writeFileSync(path.join(modulesDir, "victim", "package.json"), JSON.stringify({ name: "victim" }));

  // 假 pnpm：把 victim 挪进 .ignored（模拟 pnpm 的剪枝），然后挂住不退出，
  // 逼 through 超时分支。
  const binDir = path.join(base, "dsh-runtimes", "rt", "dependencies", "pnpm", "bin");
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(
    path.join(binDir, "pnpm.cjs"),
    `
const fs = require("node:fs");
const path = require("node:path");
const modules = path.join(process.cwd(), "node_modules");
fs.mkdirSync(path.join(modules, ".ignored"), { recursive: true });
fs.renameSync(path.join(modules, "victim"), path.join(modules, ".ignored", "victim"));
setTimeout(() => {}, 60000);
`,
  );

  resetInstallState();
  const result = await startInstall({
    profileDir: profile,
    packageName: "dsh-free-search-engine-timeout-probe",
    dshHome: base,
    timeoutMs: 1200,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "install-timeout", `unexpected code ${result.code}`);

  // 等 close 处理器跑完（killTree → close → restore）。定时轮询而不是死等：
  // 机器忙的时候 2.5 秒不够，测试会假失败（这次发版就撞上一次）。
  const deadline = Date.now() + 15000;
  let status = installStatus("dsh-free-search-engine-timeout-probe");
  while (status.restored === undefined && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    status = installStatus("dsh-free-search-engine-timeout-probe");
  }

  assert.equal(status.running, false, "the job must not stay running");
  assert.ok(Array.isArray(status.restored), "the settle-after-close path must record what was restored");
  assert.deepEqual(status.restoreFailed, [], "nothing should fail to restore here");
  assert.ok(
    fs.existsSync(path.join(modulesDir, "victim", "package.json")),
    "the parked package must be back in place after the timeout",
  );

  fs.rmSync(base, { recursive: true, force: true });
});

// ------------------------------------------------------------------ 客户端
await check("the extensions section lives in the last top-level tab", async () => {
  const start = client.indexOf("const TAB_ITEMS = [");
  const block = client.slice(start, client.indexOf("];", start) + 2);
  const tabs = [...block.matchAll(/id: "([a-z]+)"/g)].map((m) => m[1]);
  assert.equal(tabs[tabs.length - 1], "extensions", `tab order: ${tabs.join(",")}`);
  const sections = [...client.matchAll(/"data-dsh-section": "([a-z]+)"/g)].map((m) => m[1]);
  assert.equal(sections[sections.length - 1], "diagnostics");
  assert.equal(sections[sections.length - 2], "extensions");
});

await check("the client never builds a package name of its own", async () => {
  // The list comes from the server; the client only echoes packageName back.
  assert.match(client, /installableEngines\.forEach\(\(entry\) => addExtensionRow\(entry, "engine", false\)\)/);
  assert.match(client, /installableResearch\.forEach\(\(entry\) => addExtensionRow\(entry, "research", false\)\)/);
  assert.match(client, /installExtension\(entry\.packageName\)/);
  assert.equal(/INSTALLABLE_ENGINES/.test(client), false, "the allowlist must live on the server only");
  assert.equal(/INSTALLABLE_RESEARCH/.test(client), false, "the research allowlist must live on the server only");
});

await check("installing goes through the bridge, never through the registry directly", async () => {
  assert.match(client, /bridgeExtensionsInstall\(packageName\)/);
  assert.match(client, /bridgeUrl\("extensions-install"\)/);
  // Progress is a read: it goes through bridgeRead, which retries once.
  assert.match(client, /bridgeRead\("extensions-progress"/);
  assert.equal(/npmjs\.org\/[a-z-]*engine/.test(client), false, "the page must not fetch packages itself");
});

await check("an installed package disappears from the available list", async () => {
  const at = index.indexOf("async extensions()");
  assert.ok(at > 0, "the list handler is missing");
  const block = index.slice(at, at + 4200);
  assert.match(block, /installable: \[/, "the server builds the combined list");
  assert.match(block, /\.\.\.INSTALLABLE_ENGINES\.map\(\(entry\) => \(\{ \.\.\.entry, kind: "engine" \}\)\)\.filter\(/);
  assert.match(block, /!installed\.some\(\(engine\) => engine\.packageName === entry\.packageName\)/);
  assert.match(block, /\.\.\.INSTALLABLE_RESEARCH\.filter\(/);
  assert.match(block, /!researchInstalled\.some\(\(provider\) => provider\.packageName === entry\.packageName\)/);
});

await check("an installable entry is one bordered line with a hover card", async () => {
  // 详情（包名 / 需要的 key / 描述）不能各占一行：行里只留名称，
  // 其余走 HintCard —— 和工具行、抓取开关同一形态。
  const at = client.indexOf('"data-dsh-section": "extensions"');
  const block = client.slice(at, at + 24000);
  assert.equal(/dshfs-extInfo/.test(block), false, "the stacked info column must be gone");
  assert.match(block, /className: "dshfs-extMain"/, "the name sits in one flex item");
  assert.match(block, /text: detail/, "the installable details go into the hover card");
  assert.match(block, /\.join\("\\n"\)/, "detail lines are joined into one card body");
  // 带框：边框 + 圆角 + 内边距
  const row = client.match(/\.dshfs-extRow\{[^}]*border:1px[^}]*\}/)?.[0] ?? "";
  assert.ok(row.includes("border:1px solid"), "the row needs a frame");
  assert.ok(row.includes("border-radius"), "the frame needs a radius");
  assert.ok(row.includes("padding:"), "the frame needs padding");
  // 动作槽用 margin-left:auto 顶到行尾：行内子元素数量不同（有 key 输入 / 没有），
  // 靠 space-between 会因子元素个数不同而让按钮落点不一致。
  assert.ok(row.includes("min-height:42px"), "both row kinds share one height");
  assert.match(client, /\.dshfs-extAction\{[^}]*margin-left:auto/, "the action slot pins the button to the right edge");
});

await check("progress gets its own line inside that frame", async () => {
  const at = client.indexOf('"data-dsh-section": "extensions"');
  const block = client.slice(at, at + 10000);
  assert.match(block, /dshfs-extProgressLine/);
  const line = client.match(/\.dshfs-extProgressLine\{[^}]*\}/)?.[0] ?? "";
  assert.ok(line.includes("flex:1 1 100%"), "the progress line takes the full width, pushing the row to two lines");
});

await check("an installed engine's name opens its site", async () => {
  // 名称可点：包自己声明了 link 就跳过去（通常正是拿 key 的页面）。
  // 用 <a> + target=_blank + rel=noopener noreferrer，且不能把链接写死成 webz 的地址。
  const at = client.indexOf('"data-dsh-section": "extensions"');
  const section = client.slice(at, at + 14000);
  const installed = section.slice(section.indexOf("extensionRows.map"), section.indexOf("extensions.failures.length"));
  assert.match(installed, /href: entry\.link/, "the link must come from the extension package");
  assert.match(installed, /target: "_blank"/);
  assert.match(installed, /rel: "noopener noreferrer"/);
  assert.equal(/app\.webz\.io/.test(installed), false, "the client must not hard-code an engine's site");
  // 没有 link 的包退回不可点的文本，不能渲染成 href=undefined。
  assert.match(installed, /:\s*react_jsx_runtime\.jsx\("span",\s*\{\s*className: "dshfs-priorityName"/, "no link means a plain span");
});

// The extensions section used to draw its own checkbox, so the same switch
// appeared twice (here and in the whitelist). Enabling lives in the whitelist now.
await check("the extensions section has no enable checkbox of its own", async () => {
  const at = client.lastIndexOf('"data-dsh-section": "extensions"');
  assert.ok(at > 0, "the extensions section is missing");
  const block = client.slice(at);
  assert.equal(/dshfs-check/.test(block), false, "no checkbox chrome in the extensions rows");
  // 扩展区里不能有自己的启用开关：那条路径已经并到白名单了。
  assert.equal(/dshfs-check/.test(block), false, "no enable checkbox chrome in the extension rows");
  assert.equal(/onEnableEngine|setEngineEnabled/.test(block), false, "no row-level enable handler here");
  assert.match(block, /requiresKey/, "the credential rows must still be here");
});

await check("the whitelist merges external engines into the credential groups", async () => {
  // 白名单按凭据档位分组，不再按内置/外部分段；外部引擎也在同一份目录里。
  const fnAt = client.lastIndexOf("const renderEngineWhitelist = () => {");
  assert.ok(fnAt > 0, "the whitelist renderer is missing");
  const fn = client.slice(fnAt, client.indexOf("const renderListFilter", fnAt));

  assert.equal((fn.match(/type: "checkbox"/g) ?? []).length, 1, "one checkbox template for every engine");
  assert.equal(/externalEngines\.map/.test(fn), false, "external engines do not get a separate section");
  assert.match(fn, /engineCatalog\(\)/, "the groups read the full catalog, including external engines");
  assert.match(fn, /allWhitelistIds\.filter\(\(id\) => group\.match\(id\)\)/, "external ids are assigned to a credential group");
  assert.match(fn, /toggleEngineEnabled/, "both built-in and external engines go through the same toggle");
  assert.match(fn, /isExternalEngine\(id\)/, "the EXT badge is decided by the same predicate");
  assert.match(fn, /dshfs-pillExt/, "external engines keep a visible EXT badge");
  assert.match(client, /KEY_FREE_QUOTA_ENGINE_IDS = \[[\s\S]*?"webz"/, "keyed external engines with free quota join the key-free group");
  const settingsSrc = fs.readFileSync(new URL("../src/client/settings.js", import.meta.url), "utf8");
  const i18nSrc = fs.readFileSync(new URL("../src/client/i18n.js", import.meta.url), "utf8");
  assert.match(settingsSrc, /KEY_FREE_QUOTA_ENGINE_IDS\.includes\(entry\.id\)/, "extension cards distinguish free-quota keyed engines");
  assert.match(settingsSrc, /KEY_PAID_ONLY_ENGINE_IDS\.includes\(entry\.id\)/, "extension cards distinguish paid-only keyed engines");
  assert.match(i18nSrc, /extTagKeyFree:/, "extension card free-quota label exists");
  assert.match(i18nSrc, /extTagKeyPaid:/, "extension card paid-only label exists");
  assert.equal((i18nSrc.match(/extTagKeyFree:/g) ?? []).length, 3);
  assert.equal((i18nSrc.match(/extTagKeyPaid:/g) ?? []).length, 3);
  assert.match(i18nSrc, /Hobby 免费：30 次\/分 · 500 次\/小时/);
  assert.match(client, /KEY_PAID_ONLY_ENGINE_IDS = \[[\s\S]*?"kimi"/, "keyed external paid-only engines join the key-paid group");
  assert.match(client, /isExternalEngine\(id\) && !isModelSearchEngine\(id\) && \(catalogEngine\(id\)\?\.requiresKey\?\.length \?\? 0\) > 0 && !KEY_FREE_QUOTA_ENGINE_IDS\.includes\(id\)/, "unknown keyed external engines fall back to the paid-only group");
  assert.match(client, /isExternalEngine\(id\)\) return \(catalogEngine\(id\)\?\.requiresKey\?\.length \?\? 0\) === 0/, "a keyless external engine joins the free group");
});

await check("one extension row toggles between Install and Remove", async () => {
  const at = client.lastIndexOf('"data-dsh-section": "extensions"');
  const block = client.slice(at);
  assert.match(block, /dshfs-extRemoveBtn/, "the remove button must be styled");
  assert.match(block, /removeExtension\(entry\.packageName, entry\.kind === "research"\)/, "it must remove the package");
  assert.match(client, /const packageName = typeof entry\?\.packageName === "string"/, "an entry with no package name is skipped");
  assert.match(block, /extensionRows\.map/, "one list, no installed/available split");
  assert.match(block, /className: "dshfs-extList"/, "the extension rows use the two-column list");
  assert.match(client, /\.dshfs-extList\{[^}]*grid-template-columns:repeat\(2/, "two extensions per row on wide screens");
  assert.match(client, /@media \(max-width:640px\)\{\.dshfs-extList\{grid-template-columns:1fr\}/, "one per row on narrow screens");
  assert.equal(/t\.extInstalled|t\.extInstallable/.test(block), false, "the two-list headings are gone");
});

await check("removing asks for confirmation first", async () => {
  assert.match(
    client,
    /message:\s*research \? t\.extRemoveConfirmResearch\(packageName\) : t\.extRemoveConfirm\(packageName\)/,
    "a destructive action needs a confirm step",
  );
  assert.match(client, /if \(!confirmed\) return;/, "canceling aborts removal");
  assert.equal(/window\.confirm/.test(client), false, "no native window.confirm remains");
  assert.match(client, /removeExtension\(entry\.packageName, entry\.kind === "research"\)/, "research rows use the research wording");
});

await check("the remove route exists and is guarded", async () => {
  const at = index.indexOf("async extensionsRemove(request)");
  assert.ok(at > 0, "the remove handler is missing");
  const block = index.slice(at, at + 1600);
  assert.match(block, /extensions\.installed \? extensions\.installed\(\) : \[\]/, "the installed list is the authority");
  assert.match(block, /code: "not-installed"/, "an unknown package must be refused");
  assert.match(block, /await startRemove\(/, "it must go through the shared job runner");
  assert.match(block, /if \(extensions\.rescan\) await extensions\.rescan\(\)/, "the engines must be rescanned after removal");
  assert.match(index, /extensions-remove/, "the bridge route must be registered");
});

await check("a removed package stops answering: ids, credentials and runner are withdrawn", async () => {
  const at = index.indexOf("function setExternalEngines");
  const block = index.slice(at, at + 2400);
  assert.match(block, /const previousIds = \[\.\.\.externalEngineIds\]/, "the previous set must be remembered");
  assert.match(block, /delete REQUIRED_CREDENTIALS\[id\]/, "its credential slots must go");
  assert.match(block, /delete KEY_REF_MAP\[name\]/, "its credential-center slot must go");
  assert.match(block, /const stillUsed = Object\.values\(REQUIRED_CREDENTIALS\)/, "a name another engine uses must survive");
  assert.match(block, /pruneExternalRunners\(removed\)/, "its runner must be dropped");
  assert.match(index, /let pruneExternalRunners = null;/, "the hook must be declared at module scope");
  assert.match(index, /(?:pruneExternalRunners =|setPruneExternalRunners\()\s*\(?ids\)?\s*=>\s*\{[\s\S]{0,160}delete engineRunners\[id\]/, "apply() must wire the hook");
});

// One Save for the whole form: the bottom button must persist external
// credentials too. The per-row button is gone.
await check("one Save writes both built-in and external credentials", async () => {
  const saveAt = client.indexOf("const save = async () => {");
  assert.ok(saveAt > 0, "the save handler is missing");
  const save = client.slice(saveAt, saveAt + 16000);
  assert.match(save, /for \(const \[field, value\] of keyFields\)/, "built-in credentials must still be written");
  assert.match(save, /extensions\.installed\.flatMap\(\(engine\) =>/, "external credentials come from the installed engines");
  assert.match(save, /Array\.isArray\(engine\.requiresKey\)/, "the names come from the package declaration");
  assert.match(save, /const value = String\(extKeyState\[name\]\?\.value \?\? ""\)\.trim\(\)/, "the draft is what gets written");
  assert.match(save, /written\.push\(name\)/, "successful writes are recorded so their drafts can be cleared");
  assert.match(save, /credentials-set \$\{name\}/, "a failure must name the credential");
  assert.equal(/const saveExternalKey = async \(name\) =>/.test(client), false, "the per-row save path must be removed");
});

await check("a successful Save clears the drafts it wrote and rescans the engines", async () => {
  const saveAt = client.indexOf("const save = async () => {");
  const save = client.slice(saveAt, saveAt + 16000);
  const okAt = save.indexOf("if (errors.length === 0) {");
  assert.ok(okAt > 0, "the success branch is missing");
  const ok = save.slice(okAt, okAt + 1200);
  assert.match(ok, /if \(written\.length > 0\)/, "only the names actually written get cleared");
  assert.match(ok, /setExtKeyState\(\(prev\) =>/, "the draft state must be cleared");
  assert.match(ok, /await loadExtensions\(\)/, "the status dots must be refreshed after writing");
});

await check("discard clears external key drafts too", async () => {
  const at = client.indexOf("const discard = () => {");
  assert.ok(at > 0, "discard is missing");
  const block = client.slice(at, at + 500);
  assert.match(block, /setExtKeyState\(\{\}\)/, "discarding must not leave a key draft behind");
});

await check("the external key field lives in the fallback chain", async () => {
  // key 输入不再放在扩展分区：装好的扩展会出现在回退链清单末尾（fallbackCatalog
  // 会拼上外部引擎），那一行才是填写入口。这里钉的是 renderEngineKeyInput
  // 能识别外部引擎并按它的 requiresKey 渲染多 key textarea。
  const at = client.indexOf("const renderEngineKeyInput = (id) =>");
  assert.ok(at > 0, "renderEngineKeyInput exists");
  const endMatch = /\n\s*\};/.exec(client.slice(at));
  const end = endMatch ? at + endMatch.index : -1;
  const block = client.slice(at, end > at ? end : at + 2000);

  assert.match(block, /externalEngines\.find\(/, "it recognises external engines");
  assert.match(block, /external\.requiresKey/, "and reads the credential names the package declared");
  assert.match(block, /className: "dshfs-priorityKey"/, "reusing the built-in key field");
  assert.match(block, /setExtKeyState/, "writing into the same draft store the save path reads");
  assert.equal(/type: "password"/.test(block), false, "no single-line password field");

  // 扩展分区里不该再出现第二个 key 输入框。
  const extAt = client.lastIndexOf('"data-dsh-section": "extensions"');
  const extBlock = client.slice(extAt, extAt + 16000);
  assert.equal(
    /react_jsx_runtime\.jsx\("textarea", \{\s*\n\s*className: "dshfs-priorityKey"/.test(extBlock),
    false,
    "the extension section must not duplicate the key input",
  );
});


// A missing route answers 404 with a plain-text body. Calling .json() on that
// throws a parser error and hides the only actionable fact - that the running
// process predates the route. Report the status instead.
await check("a bridge route that is missing says so, instead of a JSON parse error", async () => {
  const at = client.indexOf("async function readBridgeJson(response, what) {");
  assert.ok(at > 0, "the tolerant reader is missing");
  const end = client.indexOf("\n    async function bridgeExtensionsRemove", at);
  const src = client.slice(at, end);
  assert.match(src, /await response\.text\(\)/, "read the body as text first");
  assert.match(src, /route-unavailable/, "a non-ok response needs its own code");
  assert.match(src, /restart dsh/, "and it must say how to fix it");

  // Run the real helper against a 404 body in-process: spawning a temporary
  // probe script made this check depend on a child process exiting cleanly.
  const make = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text });
  const fn = new Function(`return (${src.replace(/^async function readBridgeJson/, "async function")})`)();
  const out = await fn(make(404, "not found"), "extensions-remove");
  assert.equal(out.ok, false);
  assert.equal(out.code, "route-unavailable");
  assert.match(out.message, /HTTP 404/);
  assert.match(out.message, /not found/);
  assert.equal(/Unexpected token/.test(out.message), false, "never surface a JSON parse error");
});
// A removal and an install share one job map. The installable row reads that
// map too, so a leftover `done` from a removal used to print
// "Installed - reloading engines..." on the row that had just come back - the
// engine was gone, and the page said it had been installed.
await check("a finished removal does not leave an install-shaped job behind", async () => {
  const at = client.indexOf("const removeExtension = async (packageName, research = false) => {");
  assert.ok(at > 0, "removeExtension is missing");
  const block = client.slice(at, at + 1800);

  // Success drops the job entirely instead of writing stage:"done".
  assert.match(block, /delete next\[packageName\]/, "a successful removal must clear its job");
  assert.equal(/setInstallJobs\(\(prev\) => \(\{ \.\.\.prev, \[packageName\]: \{ stage: "done"/.test(block), false, "no leftover done stage");

  // The row distinguishes a removal from an install by verb.
  const rowAt = client.indexOf("const progressText = !job");
  assert.ok(rowAt > 0, "the extension progress line is missing");
  const row = client.slice(rowAt, rowAt + 900);
  assert.match(row, /removingJob/, "the row must know whether the job was a removal");
  assert.match(row, /t\.extRemoveFailed/, "a failed removal uses the removal wording");
  assert.match(row, /t\.extInstallFailed/, "a failed install uses the install wording");
});
// Both success paths finish a job and both rows read the same job map, so a
// leftover `done` is read by whichever row is visible next. After a reinstall
// the installed row printed "Removed - reloading engines..." because it never
// checked which verb the job belonged to. Neither path may leave one behind.
await check("a finished install or removal clears its job, so the other row cannot misread it", async () => {
  const inst = client.indexOf("const installExtension = async (packageName) => {");
  assert.ok(inst > 0, "installExtension is missing");
  const instBlock = client.slice(inst, inst + 2600);
  assert.match(instBlock, /delete next\[packageName\]/, "a successful install must clear its job");
  assert.equal(/stage: "done", imported: result\.value/.test(instBlock), false, "no leftover done stage on install");

  const rem = client.indexOf("const removeExtension = async (packageName, research = false) => {");
  const remBlock = client.slice(rem, rem + 1800);
  assert.match(remBlock, /delete next\[packageName\]/, "a successful removal must clear its job");

  // The installed row only reports failures now: it is already installed, so a
  // completion line there either repeats that or, on a reinstall, contradicts it.
  const rowAt = client.lastIndexOf("extensionRows.map");
  const row = client.slice(rowAt, rowAt + 9000);
  assert.equal(/job\.stage === "done"/.test(row), false, "a finished job is deleted, not rendered as done");
  assert.match(row, /failedJob/, "the row reports failures");
  assert.match(row, /t\.extRemoveFailed/);
  assert.match(row, /t\.extInstallFailed/);
});
// 扩展分区是「装 / 卸」，不是第二个配置面板。
//
// 两件事一起钉：
//   1. 可安装行不能撑满整行 —— 它只有名字和一个按钮，全宽会显得空荡荡
//   2. key 的填写入口要指向回退链，不能在这里再放一遍
await check("the extension section stays compact and does not duplicate key input", async () => {
  const row = client.match(/\.dshfs-extRow\{[^}]*border:1px[^}]*\}/);
  assert.ok(row, "the row style exists");
  const width = row[0].match(/max-width:(\d+)px/);
  assert.ok(width, "the row is capped, not full width");
  assert.ok(Number(width[1]) <= 400, `the cap is half-ish, got ${width[1]}px`);

  // 扩展分区里不能再出现 key textarea。
  const extAt = client.lastIndexOf('"data-dsh-section": "extensions"');
  const extBlock = client.slice(extAt, extAt + 16000);
  assert.equal(
    /react_jsx_runtime\.jsx\("textarea", \{\s*\n\s*className: "dshfs-priorityKey"/.test(extBlock),
    false,
    "no key input duplicated inside the extension section",
  );
});

console.log(`OK: ${checks} extension install checks passed`);
