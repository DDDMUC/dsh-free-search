// Deep research tool shell: report persistence, bounded output, provider choice,
// and the "tool exists only while an extension is installed" rule.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_REPORT_DIR,
  clampSubagents,
  clampTimeoutSec,
  normalizeSources,
  pickProvider,
  registerDeepResearchTool,
  reportPath,
  resolveReportDir,
  runDeepResearch,
  slugify,
  summarizeReport,
} from "../lib/deep_research.js";
import { createResearchHost } from "../lib/research_host.js";
import { loadResearchProvider } from "../lib/external_research.js";
import { fileURLToPath } from "node:url";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-deep-"));
const cleanup = () => fs.rmSync(tmpRoot, { recursive: true, force: true });
process.on("exit", cleanup);

await check("slugs keep CJK and replace filesystem punctuation", () => {
  assert.equal(slugify("DeepSeek Harness 是什么？"), "DeepSeek Harness 是什么");
  assert.equal(slugify('a/b:c*?d"e<f>g|h'), "a b c d e f g h");
  assert.equal(slugify("   "), "report");
  assert.equal(slugify("..."), "report");
  assert.equal(slugify("CON"), "report-CON");
});

await check("report directory expands ~ and defaults to the DSH folder", () => {
  assert.equal(resolveReportDir({ deepResearchReportDir: "" }), DEFAULT_REPORT_DIR);
  assert.equal(resolveReportDir({ deepResearchReportDir: "~" }), os.homedir());
  assert.equal(resolveReportDir({ deepResearchReportDir: "~/reports" }), path.join(os.homedir(), "reports"));
  assert.equal(resolveReportDir({ deepResearchReportDir: path.join(tmpRoot, "r") }), path.join(tmpRoot, "r"));
  const saved = process.env.DSH_HOME;
  try {
    process.env.DSH_HOME = path.join(tmpRoot, "custom-home");
    assert.equal(resolveReportDir({}), path.join(tmpRoot, "custom-home", "free-search-reports"));
  } finally {
    if (saved === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved;
  }
});

await check("timeout and subagent values are clamped", () => {
  assert.equal(clampTimeoutSec(undefined), 3600);
  assert.equal(clampTimeoutSec(0), 0);
  assert.equal(clampTimeoutSec(1), 60);
  assert.equal(clampTimeoutSec(999999), 86400);
  assert.equal(clampSubagents(undefined), 4);
  assert.equal(clampSubagents(-3), 0);
  assert.equal(clampSubagents(99), 8);
});

await check("the report filename avoids clobbering a same-second run", () => {
  const dir = path.join(tmpRoot, "names");
  fs.mkdirSync(dir, { recursive: true });
  const date = new Date("2026-12-13T10:11:12");
  const first = reportPath(dir, "topic", date);
  fs.writeFileSync(first, "x");
  const second = reportPath(dir, "topic", date);
  assert.notEqual(first, second);
  assert.match(second, /-2\.md$/);
});

await check("summarize strips the leading H1 and bounds the text", () => {
  const short = summarizeReport("# Title\n\nThe answer.");
  assert.equal(short.text, "The answer.");
  assert.equal(short.truncated, false);
  const long = summarizeReport(`# Title\n\n${"a".repeat(5000)}`, 100);
  assert.equal(long.truncated, true);
  assert.ok(long.text.length <= 101);
});

await check("sources keep http(s) URLs, deduplicate and cap at 50", () => {
  const sources = normalizeSources([
    { url: "https://a.example", title: "A" },
    { url: "https://a.example", title: "again" },
    { url: "ftp://b.example" },
    { url: "http://c.example" },
    ...Array.from({ length: 60 }, (_, i) => ({ url: `https://x${i}.example` })),
  ]);
  assert.equal(sources[0].url, "https://a.example");
  assert.equal(sources[0].title, "A");
  assert.equal(sources.length, 50);
});

await check("pickProvider honours an explicit id and falls back to the first", () => {
  const providers = [{ id: "a" }, { id: "b" }];
  assert.equal(pickProvider(providers, "b").id, "b");
  assert.equal(pickProvider(providers, "").id, "a");
  assert.equal(pickProvider([], "a"), null);
});

await check("runDeepResearch writes the report and returns a bounded summary", async () => {
  let closed = 0;
  const dir = path.join(tmpRoot, "reports");
  const result = await runDeepResearch({
    providers: [
      {
        id: "fake",
        async research({ query, rounds, host }) {
          assert.equal(query, "topic");
          assert.equal(rounds, 2);
          assert.equal(typeof host.close, "function");
          return {
            report: "# Report\n\nAnswer with [source](https://example.com/page).\n\n## Sources\n- https://example.com/page",
            sources: [{ url: "https://example.com/page", title: "Example" }],
            sessionId: "s-1",
          };
        },
      },
    ],
    query: "topic",
    rounds: 2,
    config: { deepResearchReportDir: dir },
    hostFactory: () => ({
      close() {
        closed += 1;
      },
    }),
    now: new Date("2026-12-13T10:11:12"),
  });
  assert.equal(result.provider, "fake");
  assert.equal(result.sessionId, "s-1");
  assert.equal(result.truncated, false);
  assert.match(result.summary, /Answer with/);
  assert.equal(result.sources.length, 1);
  assert.ok(fs.existsSync(result.reportPath));
  const file = fs.readFileSync(result.reportPath, "utf8");
  assert.match(file, /^---\nquery: "topic"/);
  assert.match(file, /provider: "fake"/);
  assert.match(file, /Answer with/);
  assert.equal(closed, 1);
});

await check("runDeepResearch refuses a missing extension and an empty report", async () => {
  await assert.rejects(
    () => runDeepResearch({ providers: [], query: "x", hostFactory: () => ({}) }),
    /install a research extension/,
  );
  await assert.rejects(
    () => runDeepResearch({ providers: [], providerId: "nope", query: "x", hostFactory: () => ({}) }),
    /"nope" is not installed/,
  );
  await assert.rejects(
    () =>
      runDeepResearch({
        providers: [{ id: "empty", async research() { return { report: "  " }; } }],
        query: "x",
        config: { deepResearchReportDir: path.join(tmpRoot, "empty") },
        hostFactory: () => ({}),
      }),
    /without a report/,
  );
});

await check("the bundled provider runs through the host bridge and writes a report", async () => {
  const handlers = new Set();
  const emit = (type, data) => {
    for (const handler of handlers) {
      handler({ session: { header: { id: "s-int" } } }, { type, data });
    }
  };
  const ctx = {
    get(name) {
      if (name === "workspaceRegistry") {
        return {
          async create() {
            return { workspace: { workspaceId: "ws-int", title: "free-search-research" } };
          },
          async rename() {},
          async archiveSession() {},
        };
      }
      if (name === "sessionController") {
        return {
          async create() {
            return { sessionId: "s-int" };
          },
          async rename() {},
          async prompt() {
            setTimeout(() => {
              emit("turn/start");
              emit("assistant/message", {
                message: { content: [{ type: "text", text: "# Report\n\nAnswer [source](https://example.com/page)." }] },
              });
              emit("turn/end");
            }, 5);
          },
        };
      }
      if (name === "subagents") {
        return { async listChildren() { return []; } };
      }
      return null;
    },
    on(_event, handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const realDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "packages", "deepresearch");
  const loaded = await loadResearchProvider("dsh-free-search-research-deepresearch", realDir);
  const result = await runDeepResearch({
    providers: [loaded.provider],
    query: "integration task",
    rounds: 2,
    config: { deepResearchReportDir: path.join(tmpRoot, "integration") },
    hostFactory: ({ config }) =>
      createResearchHost({
        ctx,
        config,
        workspacePath: path.join(tmpRoot, "ws-int"),
        timeoutMs: 5000,
        quietMs: 5,
        serviceWaitMs: 10,
        sleep: async () => {},
      }),
  });
  assert.match(result.summary, /Answer/);
  assert.equal(result.sources[0].url, "https://example.com/page");
  assert.ok(fs.existsSync(result.reportPath));
  assert.match(fs.readFileSync(result.reportPath, "utf8"), /provider: "deepresearch"/);
});

await check("runDeepResearch carries a timed-out partial report", async () => {
  const result = await runDeepResearch({
    providers: [{
      id: "slow",
      async research() {
        return { report: "# Partial\n\nWhat we have so far.", timedOut: true };
      },
    }],
    query: "partial",
    config: { deepResearchReportDir: path.join(tmpRoot, "partial") },
    hostFactory: () => ({}),
  });
  assert.equal(result.timedOut, true);
  assert.match(result.summary, /What we have/);
  assert.match(fs.readFileSync(result.reportPath, "utf8"), /timedOut: true/);
});

await check("the tool is registered only while a provider exists", async () => {
  const registered = new Map();
  const sctx = {
    tools: {
      register(definition) {
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
    },
    effect(fn) {
      const dispose = fn();
      return typeof dispose === "function" ? dispose : () => {};
    },
    on() {},
  };
  const ctx = {
    inject(_services, callback) {
      callback(sctx);
    },
  };
  let providers = [];
  const handle = registerDeepResearchTool(ctx, {
    getProviders: () => providers,
    getConfig: () => ({ promptToolsLang: "en" }),
    ns: "free-search",
    isToolDisabled: () => false,
    wrapUntrustedBlock: (text) => text,
  });
  handle.refresh();
  assert.equal(registered.has("deep_research"), false, "no extension means no tool");

  providers = [{ id: "fake" }];
  handle.refresh();
  assert.equal(registered.has("deep_research"), true);
  const tool = registered.get("deep_research");
  assert.match(tool.description, /deep research/i);
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ["provider", "query", "rounds"]);

  providers = [];
  handle.refresh();
  assert.equal(registered.has("deep_research"), false, "removing the extension removes the tool");
});

await check("the tool description follows promptToolsLang", async () => {
  const registered = [];
  const sctx = {
    tools: {
      register(definition) {
        registered.push(definition);
        return () => {};
      },
    },
    effect(fn) {
      fn();
      return () => {};
    },
    on() {},
  };
  const ctx = { inject(_services, callback) { callback(sctx); } };
  registerDeepResearchTool(ctx, {
    getProviders: () => [{ id: "fake" }],
    getConfig: () => ({ promptToolsLang: "zh" }),
    ns: "free-search",
    isToolDisabled: () => false,
    wrapUntrustedBlock: (text) => text,
  });
  assert.match(registered[0].description, /深度研究/);
});

console.log(`OK: ${checks} deep research checks passed`);
