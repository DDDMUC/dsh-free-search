// MCP can discover optional extension engine packages from its own sibling
// node_modules or MCP_EXTENSIONS_DIR, expose them in the schemas and run them.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-mcp-ext-"));
const nodeModules = path.join(tmp, "node_modules");
fs.mkdirSync(nodeModules, { recursive: true });
for (const dir of ["brave-engine", "baidu-engine", "kimi-engine", "aliyun-engine", "outcrawl-engine", "tinyfish-engine", "jina-engine", "bocha-engine", "linkup-engine", "specstream-engine", "tapline-engine"]) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "packages", dir, "package.json"), "utf8"));
  fs.cpSync(path.join(root, "packages", dir), path.join(nodeModules, pkg.name), { recursive: true });
}

const {
  MCP_ENGINE_IDS,
  MCP_KEYED_ENGINES,
  discoverMcpExtensions,
  mcpExtensionsDirs,
  mcpExternalEngines,
  runMcpEngine,
} = await import("../lib/mcp_engines.js");
const { createMcpHandler, searchWeb, testEngines, multiSearchWeb, doctorReport } = await import("../lib/mcp_server.js");

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log("  ok  " + name);
};

const realFetch = globalThis.fetch;
const saved = {};
for (const name of ["BRAVE_API_KEY", "BAIDU_API_KEY", "MCP_EXTENSIONS_DIR"]) {
  saved[name] = process.env[name];
  delete process.env[name];
}
let discovered;
try {
  discovered = await discoverMcpExtensions({ dirs: [nodeModules] });

  await check("all eleven extension packages are discovered by MCP", async () => {
    const ids = discovered.engines.map((engine) => engine.id).sort();
    assert.deepEqual(ids, ["aliyun", "baidu", "bocha", "brave", "jina", "kimi", "linkup", "outcrawl", "specstream", "tapline", "tinyfish"]);
    assert.equal(discovered.failures.length, 0);
    for (const id of ids) {
      assert.ok(MCP_ENGINE_IDS.includes(id), `${id} is in MCP_ENGINE_IDS`);
      assert.ok(MCP_KEYED_ENGINES.includes(id), `${id} is keyed in MCP`);
      assert.equal(mcpExternalEngines().some((engine) => engine.id === id), true);
    }
  });

  await check("MCP tool schemas include discovered extensions", async () => {
    const handler = createMcpHandler();
    const response = await handler({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const web = response.result.tools.find((tool) => tool.name === "web_search");
    const multi = response.result.tools.find((tool) => tool.name === "multi_search");
    const test = response.result.tools.find((tool) => tool.name === "free_search_test");
    for (const id of ["brave", "baidu", "kimi", "aliyun", "outcrawl", "tinyfish", "jina", "bocha", "linkup", "specstream", "tapline"]) {
      assert.ok(web.inputSchema.properties.engine.enum.includes(id), `web_search enum has ${id}`);
      assert.ok(multi.inputSchema.properties.engines.items.enum.includes(id), `multi_search enum has ${id}`);
      assert.ok(test.inputSchema.properties.engines.items.enum.includes(id), `free_search_test enum has ${id}`);
    }
  });

  await check("MCP runs an extension engine through the normal dispatch path", async () => {
    process.env.BRAVE_API_KEY = "mcp-brave-key";
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({
        web: { results: [{ title: "Brave hit", url: "https://example.test/brave", description: "snippet" }] },
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const result = await searchWeb({ query: "mcp extension", engine: "brave", max_results: 3, time_range: "week" });
    assert.equal(result.engine, "brave");
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].url, "https://example.test/brave");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /api\.search\.brave\.com\/res\/v1\/web\/search/);
    assert.equal(calls[0].init.headers["x-subscription-token"], "mcp-brave-key");

    const tested = await testEngines({ engines: ["brave"], query: "q" });
    assert.equal(tested.results[0].ok, true);
    assert.equal(tested.results[0].sources, 1);

    const multi = await multiSearchWeb({ query: "q", engines: ["brave"], max_results: 2 });
    assert.equal(multi.sources.length, 1);
    assert.deepEqual(multi.errors, []);
  });

  await check("MCP refuses an extension engine when its key is missing", async () => {
    delete process.env.BAIDU_API_KEY;
    globalThis.fetch = async () => { throw new Error("must not fetch without key"); };
    await assert.rejects(() => runMcpEngine("baidu", "q", { maxResults: 2 }), /BAIDU_API_KEY/);
  });

  await check("MCP doctor reports extension credentials and extension metadata", async () => {
    process.env.BRAVE_API_KEY = "mcp-brave-key";
    const report = await doctorReport({ engines: ["brave", "baidu"] });
    assert.match(report, /brave/i);
    assert.match(report, /baidu/i);
  });

  await check("MCP_EXTENSIONS_DIR resolves both node_modules and profile-style directories", async () => {
    const profileDir = path.join(tmp, "profile");
    const previous = process.env.MCP_EXTENSIONS_DIR;
    process.env.MCP_EXTENSIONS_DIR = `${profileDir}${path.delimiter}${nodeModules}`;
    try {
      const dirs = mcpExtensionsDirs();
      assert.equal(dirs.includes(nodeModules), true);
      assert.equal(dirs.includes(path.join(profileDir, "node_modules")) || dirs.includes(profileDir), true);
    } finally {
      if (previous === undefined) delete process.env.MCP_EXTENSIONS_DIR;
      else process.env.MCP_EXTENSIONS_DIR = previous;
    }
  });
} finally {
  globalThis.fetch = realFetch;
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await discoverMcpExtensions({ dirs: [] });
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`OK: ${checks} MCP extension checks passed`);
