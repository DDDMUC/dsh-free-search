// The seven keyed engines moved out of core are real extension packages, are
// listed by the settings installer, and still expose the same engine contract.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_ENGINES,
  TIME_ENGINES,
  DEFAULT_FALLBACK_ORDER,
  KEY_REQUIRED_ENGINES,
} from "../lib/engine_meta.js";
import { REQUIRED_CREDENTIALS } from "../lib/multi_policy.js";
import { INSTALLABLE_ENGINES, LEGACY_EXTERNAL_KEY_FIELDS, discoverExternalEngines } from "../lib/external_engines.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log("  ok  " + name);
};

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const textResponse = (text, status = 200) =>
  new Response(text, { status, headers: { "content-type": "text/plain" } });

const specs = [
  {
    id: "brave",
    dir: "brave-engine",
    env: "BRAVE_API_KEY",
    time: true,
    label: "Brave Search",
    fixture: (url) => ({ body: { web: { results: [{ title: "Brave <b>hit</b>", url: "https://example.test/b", description: "snip" }] } } }),
    verify: (call) => {
      const url = new URL(call.url);
      assert.equal(url.origin + url.pathname, "https://api.search.brave.com/res/v1/web/search");
      assert.equal(url.searchParams.get("q"), "q");
      assert.equal(url.searchParams.get("freshness"), "pw");
      assert.equal(call.init.headers["x-subscription-token"], "key");
    },
  },
  {
    id: "outcrawl",
    dir: "outcrawl-engine",
    env: "OUTCRAWL_API_KEY",
    time: false,
    label: "Outcrawl",
    fixture: () => ({ body: { hits: [{ title: "Outcrawl", url: "https://example.test/o", snippet: "snip" }] } }),
    verify: (call) => {
      assert.equal(call.url, "https://api.outcrawl.ai/v1/search");
      assert.equal(call.init.headers.authorization, "Bearer key");
      assert.equal(JSON.parse(call.init.body).query, "q");
    },
  },
  {
    id: "tinyfish",
    dir: "tinyfish-engine",
    env: "TINYFISH_API_KEY",
    time: true,
    label: "TinyFish",
    fixture: () => ({ body: { results: [{ title: "TinyFish", url: "https://example.test/t", snippet: "snip" }] } }),
    verify: (call) => {
      const url = new URL(call.url);
      assert.equal(url.origin + url.pathname, "https://api.search.tinyfish.ai/");
      assert.equal(url.searchParams.get("after_date")?.length, 10);
      assert.equal(call.init.headers["X-API-Key"], "key");
    },
  },
  {
    id: "jina",
    dir: "jina-engine",
    env: "JINA_API_KEY",
    time: false,
    label: "Jina · Search",
    fixture: () => ({ body: { data: [{ title: "Jina", url: "https://example.test/j", description: "snip" }] } }),
    verify: (call) => {
      const url = new URL(call.url);
      assert.equal(url.origin + url.pathname, "https://s.jina.ai/");
      assert.equal(call.init.headers.authorization, "Bearer key");
    },
  },
  {
    id: "baidu",
    dir: "baidu-engine",
    env: "BAIDU_API_KEY",
    time: true,
    label: "Baidu · 百度千帆",
    fixture: () => ({ body: { references: [{ title: "Baidu", url: "https://example.test/d", content: "snip" }] } }),
    verify: (call) => {
      assert.equal(call.url, "https://qianfan.baidubce.com/v2/ai_search/web_search");
      const body = JSON.parse(call.init.body);
      assert.ok(body.search_filter.range?.page_time?.gte, "baidu time filter is sent");
      assert.equal(body.messages[0].content, "q");
    },
  },
  {
    id: "kimi",
    dir: "kimi-engine",
    env: "MOONSHOT_API_KEY",
    time: false,
    label: "Kimi · Moonshot",
    fixture: () => ({ body: { search_results: [{ title: "Kimi", url: "https://example.test/k", chunks: [{ text: "snip" }] }] } }),
    verify: (call) => {
      assert.equal(call.url, "https://api.moonshot.cn/v1/tools/search");
      assert.equal(JSON.parse(call.init.body).text_query, "q");
    },
  },
  {
    id: "aliyun",
    dir: "aliyun-engine",
    env: "DASHSCOPE_API_KEY",
    time: false,
    label: "Aliyun · 百炼",
    fixture: () => ({
      body: {
        result: {
          content: [{ type: "text", text: JSON.stringify({ pages: [{ title: "Aliyun", url: "https://example.test/a", snippet: "snip" }] }) }],
        },
      },
    }),
    verify: (call) => {
      assert.equal(call.url, "https://dashscope.aliyuncs.com/api/v1/mcps/EnhancedSearch/mcp");
      assert.equal(JSON.parse(call.init.body).params.name, "search_pro");
    },
  },
  {
    id: "bocha",
    dir: "bocha-engine",
    env: "BOCHA_API_KEY",
    time: true,
    label: "Bocha · 博查搜索",
    fixture: () => ({
      body: {
        code: 200,
        data: {
          webPages: {
            value: [{ name: "Bocha", url: "https://example.test/bocha", summary: "snip", datePublished: "2026-12-01T00:00:00Z" }],
          },
        },
      },
    }),
    verify: (call) => {
      assert.equal(call.url, "https://api.bochaai.com/v1/web-search");
      assert.equal(call.init.headers.authorization, "Bearer key");
      const body = JSON.parse(call.init.body);
      assert.equal(body.query, "q");
      assert.equal(body.freshness, "oneWeek");
      assert.equal(body.summary, true);
    },
  },
  {
    id: "linkup",
    dir: "linkup-engine",
    env: "LINKUP_API_KEY",
    time: true,
    label: "Linkup",
    fixture: () => ({
      body: {
        results: [{ name: "Linkup", url: "https://example.test/linkup", content: "snip", date: "2026-12-02" }],
      },
    }),
    verify: (call) => {
      assert.equal(call.url, "https://api.linkup.so/v1/search");
      assert.equal(call.init.headers.authorization, "Bearer key");
      const body = JSON.parse(call.init.body);
      assert.equal(body.q, "q");
      assert.equal(body.depth, "standard");
      assert.equal(body.outputType, "searchResults");
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(body.fromDate), "linkup sends fromDate");
    },
  },
  {
    id: "specstream",
    dir: "specstream-engine",
    env: "SPECSTREAM_API_KEY",
    time: false,
    label: "SpecStream",
    fixture: () => ({
      body: {
        data: {
          sources: [{ title: "SpecStream", url: "https://example.test/specstream", snippet: "snip", published: "2026-12-01T00:00:00Z" }],
        },
      },
    }),
    verify: (call) => {
      const url = new URL(call.url);
      assert.equal(url.origin + url.pathname, "https://api.specstream.ai/v1/web-search");
      assert.equal(call.init.headers.authorization, "Bearer key");
      assert.equal(url.searchParams.get("q"), "q");
    },
  },
  {
    id: "tapline",
    dir: "tapline-engine",
    env: "TAPLINE_API_KEY",
    time: true,
    label: "Tapline",
    fixture: () => ({
      body: {
        results: [{ title: "Tapline", url: "https://example.test/tapline", description: "snip", published_at: "2026-12-02T00:00:00Z" }],
      },
    }),
    verify: (call) => {
      const url = new URL(call.url);
      assert.equal(url.origin + url.pathname, "https://api.tapline.sh/v1/brave-search/search");
      assert.equal(call.init.headers["x-api-key"], "key");
      assert.equal(url.searchParams.get("query"), "q");
      assert.equal(url.searchParams.get("freshness"), "past_week");
    },
  },
];

try {
  for (const spec of specs) {
    await check(`${spec.id}: package, manifest, catalog and installer agree`, async () => {
      const dir = path.join(root, "packages", spec.dir);
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
      assert.equal(manifest.name, `dsh-free-search-engine-${spec.id}`);
      assert.equal(manifest.dsh.freeSearch, `./lib/${spec.id}.js`);
      assert.ok(fs.existsSync(path.join(dir, "README.md")));
      const mod = await import(new URL(`../packages/${spec.dir}/lib/${spec.id}.js`, import.meta.url));
      const engine = mod.freeSearchEngine ?? mod.default;
      assert.equal(engine.apiVersion, 1);
      assert.equal(engine.id, spec.id);
      assert.equal(engine.time, spec.time);
      assert.deepEqual(engine.requiresKey, [spec.env]);
      assert.equal(engine.label.zh.length > 0, true);
      assert.equal(engine.label.en.length > 0, true);
      assert.equal(ALL_ENGINES.includes(spec.id), false);
      assert.equal(KEY_REQUIRED_ENGINES.includes(spec.id), false);
      assert.equal(DEFAULT_FALLBACK_ORDER.includes(spec.id), false);
      assert.equal(TIME_ENGINES.includes(spec.id), false);
      assert.equal(REQUIRED_CREDENTIALS[spec.id], undefined);
      const installable = INSTALLABLE_ENGINES.find((entry) => entry.packageName === manifest.name);
      assert.ok(installable, "settings installer lists the package");
      assert.equal(installable.id, spec.id);
      assert.deepEqual(installable.requiresKey, [spec.env]);
    });

    await check(`${spec.id}: missing key fails before fetch; valid search maps results`, async () => {
      const mod = await import(new URL(`../packages/${spec.dir}/lib/${spec.id}.js`, import.meta.url));
      const engine = mod.freeSearchEngine;
      await assert.rejects(
        () => engine.search({ query: "q", maxResults: 3, keys: {}, fetch: async () => { throw new Error("must not fetch"); } }),
        new RegExp(spec.env),
      );
      const call = {};
      const fetch = async (url, init) => {
        call.url = String(url);
        call.init = init;
        const fixture = spec.fixture(call);
        return fixture.text === undefined ? jsonResponse(fixture.body) : textResponse(fixture.text, fixture.status);
      };
      const result = await engine.search({
        query: "q",
        maxResults: 3,
        timeRange: spec.time ? { days: 3 } : undefined,
        keys: { [spec.env]: "key" },
        fetch,
      });
      spec.verify(call);
      assert.equal(result.sources.length, 1);
      assert.equal(result.sources[0].url.startsWith("https://example.test/"), true);
    });
  }

  await check("DSH external discovery finds all seven extension packages in a profile", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-keyed-ext-"));
    try {
      const profileDir = path.join(tmp, "profile");
      const nodeModules = path.join(profileDir, "node_modules");
      fs.mkdirSync(nodeModules, { recursive: true });
      for (const spec of specs) {
        const pkg = JSON.parse(fs.readFileSync(path.join(root, "packages", spec.dir, "package.json"), "utf8"));
        fs.cpSync(path.join(root, "packages", spec.dir), path.join(nodeModules, pkg.name), { recursive: true });
      }
      const { engines, failures } = await discoverExternalEngines({ profileDir, builtinIds: ALL_ENGINES });
      assert.equal(failures.length, 0);
      assert.deepEqual(engines.map((engine) => engine.id).sort(), specs.map((spec) => spec.id).sort());
      for (const engine of engines) {
        const spec = specs.find((item) => item.id === engine.id);
        assert.deepEqual(engine.requiresKey, [spec.env]);
        assert.equal(engine.time, spec.time);
      }
      for (const spec of specs) fs.rmSync(path.join(nodeModules, `dsh-free-search-engine-${spec.id}`), { recursive: true, force: true });
      const afterRemove = await discoverExternalEngines({ profileDir, builtinIds: ALL_ENGINES });
      assert.equal(afterRemove.engines.length, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await check("legacy config fields remain mapped for all moved engines", async () => {
    assert.deepEqual(LEGACY_EXTERNAL_KEY_FIELDS, {
      BRAVE_API_KEY: "braveApiKey",
      OUTCRAWL_API_KEY: "outcrawlApiKey",
      TINYFISH_API_KEY: "tinyfishApiKey",
      JINA_API_KEY: "jinaApiKey",
      BAIDU_API_KEY: "baiduApiKey",
      MOONSHOT_API_KEY: "kimiApiKey",
      DASHSCOPE_API_KEY: "aliyunApiKey",
      OPENAI_API_KEY: "openaiApiKey",
      GEMINI_API_KEY: "geminiApiKey",
      ANTHROPIC_API_KEY: "claudeApiKey",
      SPECSTREAM_API_KEY: "specstreamApiKey",
      TAPLINE_API_KEY: "taplineApiKey",
    });
    const indexSrc = fs.readFileSync(path.join(root, "lib", "index.js"), "utf8");
    assert.match(indexSrc, /resolveApiKey\(name, LEGACY_EXTERNAL_KEY_FIELDS\[name\] \?\? null\)/);
  });
} finally {
  // no files or env touched
}
console.log(`OK: ${checks} keyed extension checks passed`);
