// #200：搜索记录落盘的三个边界。
//
// 报告的现场：几千条记录 → 文件 8MB，每次搜索同步重写一遍，卡 30ms。
// 这里钉住的是「不会长到那个地步」：字节上限、时间上限、以及关掉就不写。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url);
const activityUrl = new URL("lib/activity.js", root).href;

const savedHome = process.env.DSH_HOME;
const savedNoPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

// 每个用例一个新模块实例：上限是模块级状态，共用会互相干扰。
const freshActivity = async () => await import(`${activityUrl}?t=${Math.random()}`);

const withTempHome = async (fn) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-store-"));
  process.env.DSH_HOME = tmp;
  delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  try {
    await fn(tmp, path.join(tmp, "free-search-activity.json"));
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    if (savedNoPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
    else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedNoPersist;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

const entry = (index, { sessionId = "s", startedAt = Date.now(), snippet = "" } = {}) => ({
  id: `e${index}`,
  sessionId,
  callId: `c${index}`,
  query: `q${index}`,
  mode: "",
  timeRange: "",
  turn: 1,
  startedAt,
  endedAt: startedAt,
  ms: 1,
  ok: true,
  engines: [{ id: "bing", status: "ok", count: 1, ms: 1 }],
  sources: snippet === "" ? [] : [{ url: `https://e.test/${index}`, title: "t", host: "e.test", engines: ["bing"], snippet }],
  totalResults: snippet === "" ? 0 : 1,
  cache: "miss",
});

await check("an oversized file is trimmed on load, not on the next search", async () => {
  await withTempHome(async (_tmp, file) => {
    // 1200 条 × 约 2KB ≈ 2.4MB，超过 2MB 上限。
    const big = "字".repeat(2000);
    const entries = Array.from({ length: 1200 }, (_, i) => entry(i, { sessionId: `s${i % 40}`, snippet: big }));
    fs.writeFileSync(file, JSON.stringify({ version: 1, entries }));
    assert.ok(fs.statSync(file).size > 2 * 1024 * 1024, "the fixture is over the cap");

    const a = await freshActivity();
    await a.flush();

    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.ok(after.entries.length < 1200, `loaded file was trimmed (${after.entries.length} left)`);
    assert.ok(fs.statSync(file).size < 2.1 * 1024 * 1024, "and the file itself is back under the cap");
  });
});

await check("records older than the retention window are dropped", async () => {
  await withTempHome(async (_tmp, file) => {
    const now = Date.now();
    const old = now - 40 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        entries: [entry(1, { startedAt: old }), entry(2, { startedAt: now })],
      }),
    );
    const a = await freshActivity();
    const history = a.snapshot("s").history;
    assert.equal(history.length, 1, "only the recent record survives");
    assert.equal(history[0].query, "q2");
    // 加载时的裁剪会排一次重写；在这里落完，免得它飘到下一个临时目录里。
    await a.flush();
  });
});

await check("turning persistence off stops the write entirely", async () => {
  await withTempHome(async (_tmp, file) => {
    const a = await freshActivity();
    a.setPersistEnabled(false);
    const run = a.begin({ query: "不该落盘" });
    a.finish(run, { result: { sources: [] } });
    await new Promise((resolve) => setTimeout(resolve, 350));
    await a.flush();
    assert.equal(fs.existsSync(file), false, "no file should appear");
    // 内存里仍然有，面板照常能看。
    assert.equal(a.snapshot("").history.length, 1, "the record still lives in memory");
  });
});

await check("turning it back on writes again", async () => {
  await withTempHome(async (_tmp, file) => {
    const a = await freshActivity();
    a.setPersistEnabled(false);
    a.setPersistEnabled(true);
    const run = a.begin({ query: "写回来" });
    a.finish(run, { result: { sources: [] } });
    await a.flush();
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).entries.length, 1);
  });
});

await check("closing the panel turns persistence off by itself", () => {
  // 落盘唯一的读者就是面板：面板关了还写，只是把查询留在磁盘上。
  return import(new URL("lib/index.js", root)).then((mod) => {
    assert.equal(mod.effectiveActivityPersist({ activityPanel: true, activityPersist: true }), true);
    assert.equal(mod.effectiveActivityPersist({ activityPanel: false, activityPersist: true }), false, "panel off wins");
    assert.equal(mod.effectiveActivityPersist({ activityPanel: true, activityPersist: false }), false, "the switch alone works");
    assert.equal(mod.effectiveActivityPersist({}), true, "both default on");
  });
});

await check("the settings card exposes the switch and says where the file is", () => {
  const client = fs.readFileSync(new URL("lib/client.js", root), "utf8").replace(/\r\n/g, "\n");
  assert.match(client, /const \[activityPersist, setActivityPersist\] = react\.useState\(true\)/);
  assert.match(client, /path: \["activityPersist"\]/);
  assert.match(client, /checked: activityPersist && activityPanel/, "the checkbox reflects the panel gate");
  assert.match(client, /disabled: !ready \|\| saving \|\| !activityPanel/, "and is disabled while the panel is off");
  // 旧文案说「只存在于内存」，落盘之后就是错的。
  assert.doesNotMatch(client, /数据只存在于内存/);
  assert.doesNotMatch(client, /Records live in memory only/);
  assert.match(client, /free-search-activity\.json/);
});

console.log(`OK: ${checks} activity storage checks passed`);
