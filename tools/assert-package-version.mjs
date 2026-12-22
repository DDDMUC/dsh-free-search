// 版本可观测性：插件版本只有一个来源，激活日志与活动记录都带着它。
//
// 判据：
//   1. lib/package_version.js 是唯一读 package.json 版本的地方，index/activity/mcp_server 都 import 它；
//   2. 导出的值与 package.json 一致；
//   3. apply() 激活日志与重入跳过日志都带 v${PACKAGE_VERSION}；
//   4. begin() 的 run、finish() 的内存记录、落盘 NDJSON 都带 version。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = new URL("..", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");
const pkg = JSON.parse(read("package.json"));

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("the version has a single source and every surface imports it", () => {
  const mod = read("lib/package_version.js");
  assert.match(mod, /export const PACKAGE_VERSION/);
  for (const name of ["index.js", "activity.js", "mcp_server.js"]) {
    const src = read(`lib/${name}`);
    assert.match(src, /import \{ PACKAGE_VERSION \} from ["']\.\/package_version\.js["']/, `${name} imports the shared version`);
    assert.doesNotMatch(src, /readFileSync\(new URL\("\.\.\/package\.json"/, `${name} must not read package.json itself`);
  }
});

const { PACKAGE_VERSION } = await import(new URL("lib/package_version.js", root));

await check("the exported version is package.json's version", () => {
  assert.equal(PACKAGE_VERSION, pkg.version);
  assert.match(PACKAGE_VERSION, /^\d+\.\d+\.\d+/);
});

await check("apply() logs the version on activation and on re-entry", () => {
  const src = read("lib/index.js");
  assert.match(src, /free-search: v\$\{PACKAGE_VERSION\} activated/);
  assert.match(src, /free-search: v\$\{PACKAGE_VERSION\} apply\(\) already ran/);
});

// 活动记录的真实读写：临时 DSH_HOME，别碰用户的历史文件。
const savedHome = process.env.DSH_HOME;
const savedNoPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-version-"));
process.env.DSH_HOME = tmp;
delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
try {
  const activity = await import(new URL(`lib/activity.js?t=${Math.random()}`, root));

  await check("a run and its record carry the version", async () => {
    const run = activity.begin({ query: "version probe" });
    assert.equal(run.version, PACKAGE_VERSION, "the live run knows its version");
    activity.finish(run, { result: { sources: [] } });
    assert.equal(activity.snapshot("").latest.version, PACKAGE_VERSION, "the in-memory record too");
    await activity.flush();
  });

  await check("the persisted line carries the version", async () => {
    const file = path.join(tmp, "free-search-activity.json");
    const first = JSON.parse(fs.readFileSync(file, "utf8").split("\n").filter(Boolean)[0]);
    assert.equal(first.op, "put");
    assert.equal(first.version, PACKAGE_VERSION);
    const again = await import(new URL(`lib/activity.js?t=${Math.random()}`, root));
    assert.equal(again.snapshot("").history[0].version, PACKAGE_VERSION, "and survives a reload");
  });
} finally {
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  if (savedNoPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedNoPersist;
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`OK: ${checks} package version checks passed`);
