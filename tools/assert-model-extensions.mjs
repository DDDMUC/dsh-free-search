// openai / gemini / claude moved out of core into official extension packages.
// Covers package contracts, request/response behavior, options/key fallback
// metadata, explicit-only routing and MCP extension loading.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_ENGINES,
  KEY_REQUIRED_ENGINES,
  DEFAULT_FALLBACK_ORDER,
  EXPLICIT_ONLY_ENGINES,
} from "../lib/engine_meta.js";
import { REQUIRED_CREDENTIALS } from "../lib/multi_policy.js";
import { INSTALLABLE_ENGINES, LEGACY_EXTERNAL_KEY_FIELDS, validateEngine, searchContext } from "../lib/external_engines.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const specs = [
  {
    id: "openai",
    dir: "openai-engine",
    env: "OPENAI_API_KEY",
    link: "https://platform.openai.com/api-keys",
    options: ["openaiModel", "openaiBaseUrl"],
    keyFallbacks: undefined,
  },
  {
    id: "gemini",
    dir: "gemini-engine",
    env: "GEMINI_API_KEY",
    link: "https://aistudio.google.com/apikey",
    options: ["geminiModel", "geminiBaseUrl"],
    keyFallbacks: { GEMINI_API_KEY: ["GOOGLE_API_KEY"] },
  },
  {
    id: "claude",
    dir: "claude-engine",
    env: "ANTHROPIC_API_KEY",
    link: "https://console.anthropic.com/settings/keys",
    options: ["claudeModel", "claudeBaseUrl"],
    keyFallbacks: undefined,
  },
];

for (const spec of specs) {
  await check(`${spec.id}: package, metadata, installer and legacy key agree`, async () => {
    const dir = path.join(root, "packages", spec.dir);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(manifest.name, `dsh-free-search-engine-${spec.id}`);
    assert.equal(manifest.dsh.freeSearch, `./lib/${spec.id}.js`);
    assert.ok(fs.existsSync(path.join(dir, "README.md")));
    const mod = await import(new URL(`../packages/${spec.dir}/lib/${spec.id}.js`, import.meta.url));
    const engine = mod.freeSearchEngine ?? mod.default;
    assert.equal(engine.apiVersion, 1);
    assert.equal(engine.id, spec.id);
    assert.equal(engine.time, false);
    assert.equal(engine.explicitOnly, true);
    assert.deepEqual(engine.requiresKey, [spec.env]);
    assert.equal(engine.link, spec.link);
    assert.equal(engine.label.en.length > 0 && engine.label.zh.length > 0, true);
    assert.equal(Object.values(engine.options).map((item) => item.config).join(","), spec.options.join(","));
    assert.deepEqual(engine.keyFallbacks, spec.keyFallbacks);
    assert.equal(ALL_ENGINES.includes(spec.id), false);
    assert.equal(KEY_REQUIRED_ENGINES.includes(spec.id), false);
    assert.equal(DEFAULT_FALLBACK_ORDER.includes(spec.id), false);
    assert.equal(EXPLICIT_ONLY_ENGINES.includes(spec.id), false);
    assert.equal(REQUIRED_CREDENTIALS[spec.id], undefined);
    assert.equal(fs.existsSync(path.join(root, "lib", "engines", `${spec.id}.js`)), false);
    assert.equal(LEGACY_EXTERNAL_KEY_FIELDS[spec.env], `${spec.id}ApiKey`);
    const installable = INSTALLABLE_ENGINES.find((entry) => entry.packageName === manifest.name);
    assert.ok(installable, "settings installer lists the package");
    assert.equal(installable.id, spec.id);
    assert.equal(installable.explicitOnly, true);
    assert.deepEqual(installable.requiresKey, [spec.env]);
    await assert.rejects(
      () => engine.search({ query: "q", maxResults: 2, keys: {}, fetch: async () => { throw new Error("must not fetch"); } }),
      new RegExp(spec.env),
    );
  });
}

await check("OpenAI extension sends options and parses url citations with tracking stripped", async () => {
  const { searchOpenai } = await import("../packages/openai-engine/lib/openai.js");
  const call = {};
  const result = await searchOpenai(
    "probe",
    5,
    "openai-key",
    { model: "gpt-custom", baseUrl: "https://gw.example/v1" },
    undefined,
    async (url, init) => {
      call.url = String(url);
      call.init = init;
      return jsonResponse({
        output: [
          {
            type: "message",
            content: [
              {
                type: "text",
                text: "<b>answer</b>",
                annotations: [
                  { type: "url_citation", url: "https://a.example/x?utm_source=openai&id=1", title: "A" },
                  { type: "url_citation", url: "https://b.example/y", title: "B" },
                ],
              },
            ],
          },
        ],
      });
    },
  );
  assert.equal(call.url, "https://gw.example/v1/responses");
  assert.equal(call.init.headers.authorization, "Bearer openai-key");
  const body = JSON.parse(call.init.body);
  assert.equal(body.model, "gpt-custom");
  assert.deepEqual(body.tools, [{ type: "web_search" }]);
  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].url, "https://a.example/x?id=1");
  assert.equal(result.sources[0].snippet, "answer");
});

await check("Gemini extension uses custom model/base URL and parses Interactions citations", async () => {
  const { searchGemini } = await import("../packages/gemini-engine/lib/gemini.js");
  let call;
  const result = await searchGemini(
    "probe",
    3,
    "gem-key",
    { model: "gemini-custom", baseUrl: "https://gm.example/v1beta/interactions" },
    undefined,
    async (url, init) => {
      call = { url: String(url), init };
      return jsonResponse({
        steps: [
          {
            type: "model_output",
            content: [
              {
                type: "text",
                text: "<i>Gemini answer</i>",
                annotations: [{ type: "url_citation", url: "https://g.example/1", title: "G" }],
              },
            ],
          },
        ],
      });
    },
  );
  assert.equal(call.url, "https://gm.example/v1beta/interactions");
  assert.equal(call.init.headers["x-goog-api-key"], "gem-key");
  assert.equal(JSON.parse(call.init.body).model, "gemini-custom");
  assert.equal(result.sources[0].url, "https://g.example/1");
  assert.equal(result.sources[0].snippet, "Gemini answer");
});

await check("Claude extension uses custom model/base URL and parses search blocks + citations", async () => {
  const { searchClaude } = await import("../packages/claude-engine/lib/claude.js");
  let call;
  const result = await searchClaude(
    "probe",
    5,
    "claude-key",
    { model: "claude-custom", baseUrl: "https://cl.example/v1" },
    undefined,
    async (url, init) => {
      call = { url: String(url), init };
      return jsonResponse({
        content: [
          { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://c.example/1", title: "C", page_age: "2 days ago" }] },
          { type: "text", citations: [{ type: "web_search_result_location", url: "https://c.example/2", title: "D" }] },
        ],
      });
    },
  );
  assert.equal(call.url, "https://cl.example/v1/messages");
  assert.equal(call.init.headers["x-api-key"], "claude-key");
  assert.equal(call.init.headers["anthropic-version"], "2023-06-01");
  assert.equal(JSON.parse(call.init.body).model, "claude-custom");
  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].publishedAt, "2 days ago");
});

await check("external engine metadata validates explicitOnly, allowlisted options and keyFallbacks", () => {
  const base = { apiVersion: 1, id: "probe", label: { en: "Probe" }, time: false, search() {} };
  assert.equal(
    validateEngine(
      {
        ...base,
        explicitOnly: true,
        options: { model: { config: "openaiModel", mcpEnv: "MCP_OPENAI_MODEL" } },
        keyFallbacks: { PROBE_KEY: ["PROBE_ALT"] },
      },
      [],
      new Set(),
    ),
    null,
  );
  assert.match(validateEngine({ ...base, explicitOnly: "yes" }, [], new Set()), /explicitOnly/);
  assert.match(
    validateEngine({ ...base, options: { key: { config: "openaiApiKey", mcpEnv: "MCP_OPENAI_MODEL" } } }, [], new Set()),
    /not an allowed option field/,
  );
  assert.match(
    validateEngine({ ...base, options: { model: { config: "openaiModel", mcpEnv: "MCP_WRONG" } } }, [], new Set()),
    /mcpEnv/,
  );
  assert.match(validateEngine({ ...base, keyFallbacks: { PROBE_KEY: [] } }, [], new Set()), /keyFallbacks/);
  assert.deepEqual(searchContext({ query: "q", keys: {}, options: { model: "m" } }).options, { model: "m" });
});

await check("plugin discovery loads metadata and explicit-only engines stay out of automatic routes", async () => {
  const {
    setExternalEngines,
    externalEngineStatus,
    externalEngineIdsForTest,
    enabledEngines,
    normalizeLanguagePool,
  } = await import("../lib/index.js");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-model-ext-"));
  try {
    const profileDir = path.join(tmp, "profile");
    const nodeModules = path.join(profileDir, "node_modules");
    fs.mkdirSync(nodeModules, { recursive: true });
    for (const spec of specs) {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "packages", spec.dir, "package.json"), "utf8"));
      fs.cpSync(path.join(root, "packages", spec.dir), path.join(nodeModules, pkg.name), { recursive: true });
    }
    const { discoverExternalEngines } = await import("../lib/external_engines.js");
    const { engines, failures } = await discoverExternalEngines({ profileDir, builtinIds: ALL_ENGINES });
    assert.equal(failures.length, 0);
    assert.deepEqual(engines.map((engine) => engine.id).sort(), ["claude", "gemini", "openai"]);
    for (const engine of engines) {
      assert.equal(engine.explicitOnly, true);
      assert.ok(engine.options.model);
      assert.ok(engine.options.baseUrl);
    }
    const gemini = engines.find((engine) => engine.id === "gemini");
    assert.deepEqual(gemini.keyFallbacks, { GEMINI_API_KEY: ["GOOGLE_API_KEY"] });
    setExternalEngines(engines);
    assert.deepEqual(externalEngineIdsForTest().explicitOnly.sort(), ["claude", "gemini", "openai"]);
    assert.equal(externalEngineStatus().every((engine) => engine.explicitOnly === true), true);
    assert.equal(enabledEngines([], [], []).some((id) => ["openai", "gemini", "claude"].includes(id)), false);
    assert.deepEqual(normalizeLanguagePool(["openai", "bing"], ["bing"], "off"), ["bing"]);
    assert.deepEqual(normalizeLanguagePool(["openai", "bing"], ["bing"], "auto"), ["openai", "bing"]);
    assert.equal(REQUIRED_CREDENTIALS.gemini.some((entry) => entry.env === "GOOGLE_API_KEY"), true);
    setExternalEngines([]);
    assert.equal(REQUIRED_CREDENTIALS.gemini, undefined);
  } finally {
    setExternalEngines([]);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("MCP discovers the model extensions, supports Gemini key fallback/options and doctor metadata", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-model-mcp-"));
  const realFetch = globalThis.fetch;
  const saved = {};
  for (const name of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "MCP_GEMINI_MODEL", "MCP_GEMINI_BASE_URL", "MCP_OPENAI_API_KEY"]) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  try {
    const nodeModules = path.join(tmp, "node_modules");
    fs.mkdirSync(nodeModules, { recursive: true });
    for (const spec of specs) {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "packages", spec.dir, "package.json"), "utf8"));
      fs.cpSync(path.join(root, "packages", spec.dir), path.join(nodeModules, pkg.name), { recursive: true });
    }
    const { discoverMcpExtensions, mcpExternalEngines, runMcpEngine } = await import("../lib/mcp_engines.js");
    const { doctorReport } = await import("../lib/mcp_server.js");
    const discovered = await discoverMcpExtensions({ dirs: [nodeModules] });
    assert.equal(discovered.failures.length, 0);
    assert.deepEqual(discovered.engines.map((engine) => engine.id).sort(), ["claude", "gemini", "openai"]);
    assert.equal(mcpExternalEngines().every((engine) => engine.explicitOnly === true), true);
    process.env.GOOGLE_API_KEY = "google-key";
    process.env.MCP_GEMINI_MODEL = "gemini-mcp-custom";
    let call;
    globalThis.fetch = async (url, init) => {
      call = { url: String(url), init };
      return jsonResponse({
        steps: [{ type: "model_output", content: [{ type: "text", text: "mcp gemini", annotations: [{ type: "url_citation", url: "https://m.example/1", title: "M" }] }] }],
      });
    };
    const result = await runMcpEngine("gemini", "probe", { maxResults: 2 });
    assert.equal(result.sources[0].url, "https://m.example/1");
    assert.equal(JSON.parse(call.init.body).model, "gemini-mcp-custom");
    assert.equal(call.init.headers["x-goog-api-key"], "google-key");
    const report = await doctorReport({ engines: ["gemini"] });
    assert.match(report, /gemini/i);
    assert.match(report, /GOOGLE_API_KEY/);
    await discoverMcpExtensions({ dirs: [] });
  } finally {
    globalThis.fetch = realFetch;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

console.log(`OK: ${checks} model extension checks passed`);
