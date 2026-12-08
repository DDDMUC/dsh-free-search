// 外部扫描报告（18 条）的回归断言。
//
// 每一条都对应 lib/ 下的一个具体缺陷。断言分两类：
//   1) 行为类：直接调用函数验证结果（ssrf / millisOf / rerank / research）
//   2) 结构类：验证源码不再退回旧写法（无法离线跑的行为）
//
// 报告来源见 docs/scan-report-2026-12.md。
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, root), "utf8");
const index = read("lib/index.js");
const ssrf = read("lib/ssrf.js");
const research = read("lib/research.js");
const proxyFetch = read("lib/proxy_fetch.js");
const rerank = read("lib/rerank.js");
const serp = read("lib/serp_engines.js");
const platform = read("lib/platform_engines.js");
const domain = read("lib/domain_engines.js");
const mcp = read("lib/mcp_server.js");
const install = read("lib/external_install.js");
const client = read("lib/client.js");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// [1] SSRF：IPv6 过渡/嵌入前缀
const { isPublicAddress } = await import(new URL("lib/ssrf.js", root));
check("[1] IPv6 transition prefixes are blocked", () => {
  const blocked = [
    "64:ff9b::a9fe:a9fe",   // NAT64 -> 169.254.169.254
    "64:ff9b::7f00:1",      // NAT64 -> 127.0.0.1
    "64:ff9b:1::a9fe:a9fe", // 本地 NAT64
    "2002:a9fe:a9fe::",     // 6to4
    "2002:7f00:1::",        // 6to4 -> 127.0.0.1
    "2001::1",              // Teredo
    "2001:db8::1",          // 文档示例段
  ];
  for (const addr of blocked) {
    assert.equal(isPublicAddress(addr), false, `${addr} must not be treated as public`);
  }
  // 真实公网地址不能被误伤
  for (const addr of ["2606:4700:4700::1111", "2a00:1450:4001::1", "2001:4860:4860::8888"]) {
    assert.equal(isPublicAddress(addr), true, `${addr} must stay public`);
  }
});

// [2] 日志脱敏
check("[2] the key-rotation warning redacts secrets", () => {
  assert.match(index, /retrying with the next API key \(\$\{redactSecrets\(/, "the warning must redact");
  assert.equal(
    /retrying with the next API key \(\$\{error\?\.message \?\? error\}\)/.test(index),
    false,
    "the raw message must not reach the log",
  );
});

// [3] research 单行表格
check("[3] a single pipe line is kept as a paragraph, not dropped", () => {
  // 旧的悬空分支：rows.length < 2 时既不 continue，也不把 rows 放进 paraBuf
  assert.match(research, /for \(const row of rows\) if \(row\.trim\(\) !== ""\) paraBuf\.push\(row\.trim\(\)\)/, "single rows fall back into the paragraph buffer");
  assert.match(research, /flushPara\(\);\s*\n\s*for \(const row of rows\)/, "the pending paragraph is flushed first");
});

// [4] socks5 ATYP 越界
check("[4] socks5 waits for the domain length byte", () => {
  assert.match(proxyFetch, /if \(atyp === 0x03 && buffer\.length < 5\) return;/, "it must not read buffer[4] before it exists");
  assert.equal(
    /atyp === 0x03 \? 1 \+ buffer\[4\] : atyp === 0x04/.test(proxyFetch),
    false,
    "the bare read is gone",
  );
});

// [5] rerank 位置对应
check("[5] embed keeps positions aligned with its input", () => {
  const body = rerank.slice(rerank.indexOf("export async function embed"), rerank.indexOf("function dot("));
  assert.equal(/\.filter\(Boolean\)/.test(body), false, "filter(Boolean) shifts positions");
  assert.match(body, /return texts\.map\(\(_, i\) => data\.find\(\(d\) => d\.index === i\)\?\.embedding\);/, "the array stays the same length");
  // cosineMatrix 仍然要能识别无效向量（那里 filter 是正当的）
  assert.match(rerank, /const n = vectors\.filter\(Boolean\)\.length;/, "cosineMatrix still rejects undefined vectors");
});

// [6][7] 正文读取必须在超时保护内
check("[6] the serp body read stays inside the timeout window", () => {
  const body = serp.slice(serp.indexOf("let response;"), serp.indexOf("if (!response.ok)"));
  assert.match(body, /html = await response\.text\(\);/, "the body is read inside try");
  const afterFinally = serp.slice(serp.indexOf("finally {"));
  assert.equal(
    /^\s*\}\s*\n\s*const html = await response\.text\(\);/m.test(serp),
    false,
    "the body must not be read after finally",
  );
});

check("[7] the platform body read stays inside the timeout window", () => {
  const body = platform.slice(platform.indexOf("async function fetchVideoHtml"), platform.indexOf("// 递归收集对象图"));
  assert.match(body, /body = await response\.text\(\);/, "the body is read inside try");
  assert.match(body, /return body;/, "and returned after the guards");
});

// [8] activityCurrentRun 判空
check("[8] the multi entry point uses a nullish check", () => {
  assert.match(index, /if \(existing != null\) return runMultiSearchOnce\(args\);/, "undefined must also count as absent");
  assert.equal(
    /if \(existing !== null\) return runMultiSearchOnce/.test(index),
    false,
    "a strict null check would skip begin() on the tool path",
  );
});

// [9] 巨潮时间戳
check("[9] cninfo timestamps are normalised before Date()", () => {
  assert.match(domain, /new Date\(millisOf\(a\.announcementTime\)/, "the raw value must not be divided blindly");
  assert.equal(/new Date\(a\.announcementTime \/ 1000/.test(domain), false, "the /1000 conversion is gone");
  assert.match(domain, /const millisOf = \(value\) => \{/, "the helper exists");
});

// [10] holidays 捕获组
check("[10] the country code comes from the whole match", () => {
  assert.match(domain, /q\.toUpperCase\(\)\.match\(\/\\b\[A-Z\]\{2\}\\b\/\) \|\| \[\]\)\[0\]/, "the regex has no capture group, so [0] is the token");
});

// [11] MCP 凭据表
check("[11] the MCP credential table covers every engine that needs one", () => {
  assert.match(mcp, /serper: \["SERPER_API_KEY"\]/, "serper requires a key");
  assert.match(mcp, /degoog: \["MCP_DEGOOG_INSTANCES"\]/, "degoog requires instances");
});

// [12] state.imported 是数字
check("[12] the install failure message counts imported packages correctly", () => {
  assert.match(install, /state\.imported > 0 \? ` after importing \$\{state\.imported\} package\(s\)`/, "it compares a number");
  assert.equal(/state\.imported\.length/.test(install), false, "a number has no .length");
});

// [13] ndjson 跨块
check("[13] ndjson lines spanning chunks are not lost", () => {
  assert.match(install, /let carry = "";/, "a carry buffer exists");
  assert.match(install, /carry = parts\.pop\(\) \?\? "";/, "the trailing partial line is kept");
  assert.match(install, /if \(carry\.trim\(\) !== ""\) \{/, "and flushed on close");
});

// [14] hasCustomFallbackOrder 基线
check("[14] the fallback baseline includes external engines", () => {
  const block = index.slice(index.indexOf("function hasCustomFallbackOrder"), index.indexOf("function enabledEngines"));
  assert.match(block, /const baseline = fallbackCatalogWith\(\[\.\.\.externalEngineIds\]\);/, "the baseline must match normalizeFallbackOrder's catalog");
  assert.equal(/const baseline = FALLBACK_CATALOG;/.test(block), false, "the built-in-only baseline mis-detects defaults");
});

// [15] platforms 空数组
check("[15] an empty platform list is kept as an empty list", () => {
  assert.match(client, /setPlatforms\(Array\.isArray\(v\.platforms\) \? v\.platforms :/, "only a non-array falls back to defaults");
  assert.equal(
    /setPlatforms\(Array\.isArray\(v\.platforms\) && v\.platforms\.length > 0/.test(client),
    false,
    "an empty array must not be treated as unset",
  );
});

// [16] 升级路径的 pnpm
check("[16] the upgrade resolves pnpm instead of relying on PATH", () => {
  assert.match(index, /resolvePnpm\(\{ dshHome: dshHomeDir\(\) \}\)/, "it resolves like the installer");
  assert.match(index, /pnpmInvocation\(\s*\n?\s*\["add", "dsh-free-search@latest"\]/, "and runs through pnpmInvocation");
  assert.equal(/exec\("pnpm add dsh-free-search@latest"/.test(index), false, "no bare exec(\"pnpm ...\")");
});

// [18] restore 失败不再静默
check("[18] restore failures are reported, not swallowed", () => {
  assert.match(install, /failed\.push\(\{ name, error: String\(error\?\.message \?\? error\) \}\);/, "failures are collected");
  assert.match(install, /return \{ restored, failed \};/, "and returned to the caller");
  assert.match(install, /restoreFailed,/, "the job result carries them");
});

console.log(`OK: ${checks} scan-report regression checks passed`);
