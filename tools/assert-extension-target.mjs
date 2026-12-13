// 断言修正：link 模式不再拦扩展安装；安装目标必须是"这一份插件所在的 profile"。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const handlerBlock = () => {
  const at = index.indexOf("async extensionsInstall(request)");
  assert.ok(at > 0, "the install handler is missing");
  return index.slice(at, at + 2000);
};

check("a successful extension install no longer refuses link mode", () => {
  const block = handlerBlock();
  assert.equal(/code: "local-link-mode"/.test(block), false, "extension installs must not be blocked by the plugin's own link");
});

check("the self-upgrade path still refuses link mode", () => {
  const at = index.indexOf("async updatePlugin()");
  assert.ok(at > 0, "updatePlugin is missing");
  const block = index.slice(at, at + 600);
  assert.match(block, /if \(mode\.isLink\)/, "self-upgrade must keep refusing a symlinked install");
  assert.match(block, /code: "local-link-mode"/);
});

check("installs go to the profile that holds this very copy of the plugin", () => {
  const block = handlerBlock();
  void block;
  assert.match(index, /function activeProfileDir\(root = path\.join\(dshHomeDir\(\), "profiles"\), selfDir = null\) \{/);
  assert.match(index, /profileDir: \(\) => activeProfileDir\(\) \?\? detectInstallMode\(\)\?\.profileDir \?\? null/);
});

check("activeProfileDir matches by realpath, not by scan order", () => {
  const at = index.indexOf("function activeProfileDir(");
  assert.ok(at > 0, "activeProfileDir is missing");
  const block = index.slice(at, index.indexOf("function detectInstallMode(", at));

  // 插件自己所在的真实路径是基准……
  assert.match(block, /fs\.realpathSync\(new URL\("\.\.", import\.meta\.url\)\)/, "the plugin's own directory anchors the match");
  // ……每个候选也要解析软链后比对。
  assert.match(block, /real = fs\.realpathSync\(pkgPath\)/, "each candidate is resolved through its symlink");
  assert.match(block, /path\.resolve\(real\) === path\.resolve\(self\)/);
});

check("the list response says where it would install", () => {
  const at = index.indexOf("async extensions()");
  const block = index.slice(at, at + 2600);
  assert.match(block, /canInstall: profileDir !== null/);
  assert.match(block, /installProfile:/);
  assert.match(block, /path\.basename\(profileDir\)/);
  assert.equal(/installableInLinkMode/.test(block), false, "the misleading field is gone");
});

check("the install button is gated on canInstall, not on link mode", () => {
  assert.match(client, /disabled: !ready \|\| saving \|\| running \|\| \(!installed && !extensions\.canInstall\)/);
  assert.equal(/extensions\.linkMode/.test(client), false, "the old flag must not gate anything");
});

check("the page shows which profile it will install into", () => {
  assert.match(client, /extInstallInto: \(p\) =>/);
  assert.match(client, /t\.extInstallInto\(extensions\.installProfile/);
  assert.match(client, /t\.extNoProfile/);
});

// 装和扫必须看同一个 profile。曾经装走 activeProfileDir（认直接链接），
// 扫走 detectInstallMode（认扫描顺序的第一个）；多个 profile 指向同一份插件时
// 两者不一致，于是扩展装进 web、却去 desktop 里扫描，装了等于没装。
check("discovery scans the same profile that installs go to", () => {
  const at = index.indexOf("const discover = async () =>");
  assert.ok(at > 0, "the discovery function is missing");
  const block = index.slice(at, at + 900);
  // 赋值必须真的读 activeProfileDir()：`const profileDir = activeProfileDir() ?? ...`
  assert.match(
    block,
    /const profileDir = activeProfileDir\(\)/,
    "discovery must resolve the directory through activeProfileDir, like the installer",
  );
  // 并且那个变量要传给发现函数，而不是 mode.profileDir。
  assert.match(block, /discoverExternalEngines\(\{ profileDir/);
  assert.equal(
    /discoverExternalEngines\(\{ profileDir: mode\.profileDir/.test(block),
    false,
    "the raw detectInstallMode directory must not be used for discovery",
  );
});
// 装扩展走 activeProfileDir()，扫扩展走 detectInstallMode()。两个函数在
// 「多个 profile 指向同一份插件」时可能选出不同目录，于是装进 A、扫 B，
// 扩展装了却永远看不见。这两处必须同一条判断。
check("discovery resolves the profile the same way the installer does", () => {
  const at = index.indexOf("const discover = async () =>");
  assert.ok(at > 0, "the discovery function is missing");
  const block = index.slice(at, at + 800);

  // 必须真的把 activeProfileDir() 的结果赋给一个变量……
  assert.match(block, /const profileDir = activeProfileDir\(\) \?\?/, "discovery must prefer activeProfileDir, like the installer");
  // ……并且把那个变量传给发现函数，而不是 mode.profileDir。
  assert.match(block, /discoverExternalEngines\(\{ profileDir,/, "and pass that variable through");
  assert.equal(
    /discoverExternalEngines\(\{ profileDir: mode\.profileDir/.test(block),
    false,
    "the raw detectInstallMode directory must not reach discovery",
  );
});

check("the installer itself prefers activeProfileDir", () => {
  // 3021 行附近：profileDir 优先 activeProfileDir()，取不到才用 detectInstallMode()。
  assert.match(index, /profileDir: \(\) => activeProfileDir\(\) \?\? detectInstallMode\(\)\?\.profileDir \?\? null/);
});
// 插件必须知道自己跑在哪个 profile，而不是靠扫描顺序猜。多个 profile 可以
// 指向同一份插件（web 直接链，desktop 再链到 web），realpath 之后全都相等，
// 猜出来的可能是错的。宿主的命令行里有权威答案。
check("the active profile comes from the host command line first", () => {
  const at = index.indexOf("function activeProfileDir(");
  assert.ok(at > 0, "activeProfileDir is missing");
  const block = index.slice(at, index.indexOf("function detectInstallMode(", at));

  // 先读 argv，再退回链接匹配。
  assert.match(block, /for \(const \w+ of process\.argv\)/, "process.argv is consulted");
  assert.match(block, /path\.dirname\(resolved\)/, "only a direct child of profiles/ counts");

  // argv 的结果必须在 realpath 扫描之前返回。
  const argvAt = block.indexOf("process.argv");
  const scanAt = block.indexOf("fs.realpathSync(pkgPath)");
  assert.ok(argvAt > 0 && scanAt > 0, "both paths exist");
  assert.ok(argvAt < scanAt, "the host command line is tried before the symlink scan");
});

check("a profile passed on the command line wins over the scan", () => {
  // 用真实文件系统跑一遍：给 argv 塞 desktop，就必须返回 desktop。
  const at = index.indexOf("function activeProfileDir(");
  let depth = 0;
  let end = at;
  for (let k = at; k < index.length; k += 1) {
    if (index[k] === "{") depth += 1;
    else if (index[k] === "}") { depth -= 1; if (depth === 0) { end = k + 1; break; } }
  }
  const fnSrc = index.slice(at, end).replace(/fs\.realpathSync\(new URL\("\.\.", import\.meta\.url\)\)/, "selfDir");

  const base = fs.mkdtempSync(path.join(os.tmpdir(), "apd-argv-"));
  const plugin = path.join(base, "plugin");
  fs.mkdirSync(plugin, { recursive: true });
  const profiles = path.join(base, "profiles");
  // desktop 排在前面，按扫描顺序会选中它
  for (const name of ["desktop", "web"]) {
    fs.mkdirSync(path.join(profiles, name, "node_modules"), { recursive: true });
    fs.symlinkSync(plugin, path.join(profiles, name, "node_modules", "dsh-free-search"), "junction");
  }

  // new Function 的返回体是 `(function activeProfileDir(){...})`，所以调用一次
  // 得到那个函数，再调用一次才真正取到 profile。
  const makeFn = new Function("fs", "path", "dshHomeDir", "process", `return (${fnSrc})`);

  // 命令行说是 web，就不能选 desktop。第二个参数把插件自身的真实目录传进去
  // （源码里那行 realpathSync(import.meta.url) 已被替换成 selfDir 占位）。
  const fakeProcess = { ...process, argv: ["node", "dsh", path.join(profiles, "web")] };
  const pickWeb = makeFn(fs, path, () => base, fakeProcess)(undefined, plugin);
  assert.equal(path.basename(pickWeb), "web", "the command line wins over scan order");

  // 没有命令行信息时，退回扫描顺序（desktop 在前）。
  const bare = { ...process, argv: ["node", "dsh"] };
  const pickBare = makeFn(fs, path, () => base, bare)(undefined, plugin);
  assert.equal(path.basename(pickBare), "desktop", "the scan is only the fallback");

  // 大小写只在不区分大小写的文件系统上有意义：Windows / macOS（默认）。
  // Linux 上 `/home/runner/.../WEB` 这个目录根本不存在，断言必然失败——
  // 那不是代码的问题，是这条用例的前提在该平台不成立。
  const caseInsensitiveFs = process.platform === "win32";
  if (caseInsensitiveFs) {
    // 命令行写成 DESKTOP 也得命中，且显示名要用磁盘上的真实大小写，
    // 不能把 DESKTOP 当成 profile 名。
    const upper = makeFn(fs, path, () => base, {
      ...process,
      argv: ["node", "dsh", path.join(profiles, "WEB").toUpperCase()],
    })(undefined, plugin);
    assert.equal(path.basename(upper), "web", "a path in the wrong case still matches, reported as on disk");
  }

  // argv 指向一个存在、但没有插件的 profile 时必须跳过，否则会装进一个
  // 根本不加载这份插件的地方。
  const empty = path.join(profiles, "empty");
  fs.mkdirSync(path.join(empty, "node_modules"), { recursive: true });
  const skipped = makeFn(fs, path, () => base, { ...process, argv: ["node", "dsh", empty] })(undefined, plugin);
  assert.equal(path.basename(skipped), "desktop", "a profile without the plugin is not the active one");

  fs.rmSync(base, { recursive: true, force: true });
});
// 扩展分区的四个请求必须都容忍「路由不存在」这种情况。
//
// 路由是插件注册到宿主的；进程还在跑旧代码时，请求会落到宿主的兜底 404，
// 回的是纯文本 "not found"。直接 response.json() 会抛
// "Unexpected token 'o', \"not found\" is not valid JSON"，用户看不出是没重启。
// 曾经只有 extensions-remove 走了 readBridgeJson，另外三个漏了 —— 于是读取
// 扩展列表失败时，报的就是这个 JSON 解析错误。
check("every extension request tolerates a missing route", () => {
  const requests = ["extensions", "extensions-install", "extensions-remove", "extensions-progress"];
  for (const name of requests) {
    const at = client.indexOf(`readBridgeJson(response, "${name}")`);
    assert.ok(at > 0, `${name} reads the body through readBridgeJson`);
  }

  // 反向确认：扩展的这几个函数里不能再直接 json()。
  const fnBody = (name) => {
    const at = client.indexOf(`async function bridge${name}`);
    if (at < 0) return "";
    const end = client.indexOf("\n    }", at);
    return client.slice(at, end > at ? end : at + 600);
  };
  for (const name of ["Extensions", "ExtensionsInstall", "ExtensionsProgress"]) {
    const body = fnBody(name);
    assert.ok(body.length > 0, `bridge${name} exists`);
    assert.equal(
      /return response\.json\(\)/.test(body),
      false,
      `bridge${name} must not parse the body blind`,
    );
  }
});

console.log(`OK: ${checks} install-target checks passed`);
