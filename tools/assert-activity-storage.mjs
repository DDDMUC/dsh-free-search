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

    const after = a.peekStore();
    assert.ok(after.entries.length < 1200, `loaded file was trimmed (${after.entries.length} left)`);
    assert.equal(after.legacy, false, "the old whole-file JSON is rewritten as NDJSON");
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
    assert.equal(a.peekStore().entries.length, 1);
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

await check("records are appended one line at a time, not rewritten", async () => {
  await withTempHome(async (_tmp, file) => {
    const a = await freshActivity();
    const lines = () => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);

    for (const query of ["one", "two"]) {
      const run = a.begin({ query });
      a.finish(run, { result: { sources: [] } });
    }
    await a.flush();
    assert.equal(lines().length, 2, "two records, two lines");
    assert.ok(lines().every((line) => JSON.parse(line).op === "put"));

    const run = a.begin({ query: "three" });
    a.finish(run, { result: { sources: [] } });
    await a.flush();
    assert.equal(lines().length, 3, "a new record appends instead of replacing the file");
    assert.deepEqual(a.peekStore().entries.map((e) => e.query).reverse(), ["one", "two", "three"]);
  });
});

await check("a late payload summary is appended as a patch and merged on load", async () => {
  await withTempHome(async (_tmp, file) => {
    const a = await freshActivity();
    a.withToolScope({ sessionId: "s", turn: 1, callId: "call-p" }, () => {
      const run = a.begin({ query: "p" });
      a.finish(run, { result: { sources: [{ url: "https://a.test/1", title: "A" }] } });
    });
    await a.flush();
    // 摘要在 finish 之后才到：只能追加一条补丁行。
    a.attachResult("call-p", "- [A](https://a.test/1) — x");
    await a.flush();

    const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(lines.length, 2);
    assert.equal(lines[1].op, "patch");
    assert.equal(lines[1].id, lines[0].id);

    const b = await freshActivity();
    const record = b.snapshot("s").history[0];
    assert.equal(record.text.matched, 1, "the patch was replayed on load");
    assert.equal(record.text.total, 1);
  });
});

await check("a torn final line is skipped instead of losing the history", async () => {
  await withTempHome(async (_tmp, file) => {
    const a = await freshActivity();
    const run = a.begin({ query: "keep me" });
    a.finish(run, { result: { sources: [] } });
    await a.flush();
    // 模拟写一半崩掉：末尾多一截没有换行的 JSON。
    fs.appendFileSync(file, '{"op":"put","id":"bad","query":"trunc');

    const b = await freshActivity();
    assert.equal(b.snapshot("").history.length, 1, "the complete line survives");
    assert.equal(b.snapshot("").history[0].query, "keep me");
  });
});

await check("a legacy whole-file JSON is converted to NDJSON on load", async () => {
  await withTempHome(async (_tmp, file) => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, entries: [entry(1), entry(2)] }));
    const a = await freshActivity();
    await a.flush();

    const first = fs.readFileSync(file, "utf8").split("\n").filter(Boolean)[0];
    assert.equal(JSON.parse(first).op, "put", "the file is rewritten line by line");
    assert.equal(a.peekStore().entries.length, 2, "and nothing was lost");
  });
});

await check("compaction rewrites the file when dead lines pile up", async () => {
  await withTempHome(async (_tmp, file) => {
    // 1 条记录 + 10 条补丁 = 11 行，远多于记录的 2 倍。
    const base = entry(1);
    const lines = [JSON.stringify({ op: "put", ...base })];
    for (let i = 0; i < 10; i += 1) {
      lines.push(JSON.stringify({ op: "patch", id: base.id, text: { chars: i, bytes: i, truncated: false, matched: i, total: 1 } }));
    }
    fs.writeFileSync(file, lines.join("\n") + "\n");

    const a = await freshActivity();
    await a.flush();
    const after = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
    assert.equal(after.length, 1, "one line per live record after compaction");
    assert.equal(JSON.parse(after[0]).op, "put");
    assert.equal(a.peekStore().entries[0].text.matched, 9, "the last patch wins");
  });
});

await check("an assertion process may only write under the temp dir", async () => {
  // 真实历史被测试覆盖过两次，这道栅栏是兜底：不依赖任何用例写对路径。
  const guard = await import(new URL("lib/write_guard.js", root));
  assert.equal(guard.isAssertionProcess(), true, "this file runs as tools/assert-*.mjs");
  assert.equal(
    guard.writesAllowedPath(path.join(os.homedir(), ".dsh", "free-search-activity.json")),
    false,
    "the real history file is off limits",
  );
  assert.equal(
    guard.writesAllowedPath(path.join(os.tmpdir(), "probe", "free-search-activity.json")),
    true,
    "a temp home is fine",
  );
  // 三条落盘路径都过了栅栏：追加、压缩、退出时的同步 flush。
  const src = fs.readFileSync(new URL("lib/activity.js", root), "utf8");
  assert.equal((src.match(/writesAllowedPath\(file\)\) return;/g) ?? []).length, 3, "append, compact and exit flush");
  const payload = fs.readFileSync(new URL("lib/payload_store.js", root), "utf8");
  assert.match(payload, /writesAllowedPath\(storeFile\(\)\)/, "the payload store too");
});

await check("loading a file never writes by itself", async () => {
  // 踩过一次：加载旧格式时排了压缩写，测试没等它落地就还原了 DSH_HOME，
  // 定时器随后把 fixture 写进了真实目录，覆盖了用户的历史。
  await withTempHome(async (_tmp, file) => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, entries: [entry(1)] }));
    const a = await freshActivity();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const after = fs.readFileSync(file, "utf8");
    assert.ok(after.trimStart().startsWith('{"version"'), "the file is untouched until something is actually recorded");
    assert.equal(a.peekStore().legacy, true);

    // 真的写一条时才转换格式。
    const run = a.begin({ query: "later" });
    a.finish(run, { result: { sources: [] } });
    await a.flush();
    const first = fs.readFileSync(file, "utf8").split("\n")[0];
    assert.equal(JSON.parse(first).op, "put", "the first real write converts it");
  });
});

await check("payloads obey the same switch, but stay in memory", async () => {
  // #202：activityPersist: false 之后正文还在写。两个文件必须共用同一个开关。
  await withTempHome(async (tmp) => {
    const a = await freshActivity();
    const payloads = await import(new URL("lib/payload_store.js", root).href);
    payloads.reset();

    a.setPersistEnabled(false);
    assert.ok(payloads.remember("call-x", "模型收到的正文"), "still kept in memory for the open panel");
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(fs.existsSync(path.join(tmp, "free-search-payloads.json")), false, "nothing written while off");

    a.setPersistEnabled(true);
    payloads.remember("call-x", "再来一次");
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(fs.existsSync(path.join(tmp, "free-search-payloads.json")), true, "writes again when on");
    payloads.reset();
  });
});

await check("the switch is applied when the plugin loads, not on the first search", () => {
  // 以前只在搜索入口里设。启动后第一次是 domain_search 时，标志还是默认的 true，
  // 记录会先落盘一次（#202）。
  const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  assert.match(index, /(?:activitySetPersistEnabled|setPersistEnabled)\(effectiveActivityPersist\(config\)\)/, "applied in apply()");
  assert.match(index, /sctx\.on\("settings\/document-updated"[\s\S]{0,1500}(?:activitySetPersistEnabled|setPersistEnabled)\(effectiveActivityPersist\(current\(\)\)\)/, "and again on settings changes");

  const store = fs.readFileSync(new URL("lib/payload_store.js", root), "utf8");
  assert.match(store, /import \{ isPersistEnabled \} from "\.\/persist_flag\.js"/);
  assert.doesNotMatch(store, /DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST/, "the env check lives in one place now");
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

await check("engineEnd keeps the access tier in the finished record", async () => {
  await withTempHome(async () => {
    const a = await freshActivity();
    const run = a.begin({ query: "tier-anon", engine: "exa" });
    a.engineStart(run, "exa");
    a.engineEnd(run, "exa", { count: 2, accessMode: "anonymous" });
    a.finish(run, { result: { sources: [] } });
    assert.equal(a.snapshot("").latest.engines[0].accessMode, "anonymous", "an anonymous run is tagged");

    const run2 = a.begin({ query: "tier-key", engine: "exa" });
    a.engineStart(run2, "exa");
    a.engineEnd(run2, "exa", { count: 1, accessMode: "authenticated" });
    a.finish(run2, { result: { sources: [] } });
    assert.equal(a.snapshot("").latest.engines[0].accessMode, "authenticated", "a keyed run is tagged");

    const run3 = a.begin({ query: "tier-fail", engine: "exa" });
    a.engineStart(run3, "exa");
    a.engineEnd(run3, "exa", { error: Object.assign(new Error("HTTP 429"), { accessMode: "anonymous" }) });
    a.finish(run3, { error: new Error("HTTP 429") });
    assert.equal(a.snapshot("").latest.engines[0].accessMode, "anonymous", "the tier survives a failed attempt");

    const run4 = a.begin({ query: "untagged", engine: "bing" });
    a.engineStart(run4, "bing");
    a.engineEnd(run4, "bing", { count: 3 });
    a.finish(run4, { result: { sources: [] } });
    assert.equal(a.snapshot("").latest.engines[0].accessMode, undefined, "an engine without tiers stays untagged");
  });
});

console.log(`OK: ${checks} activity storage checks passed`);
