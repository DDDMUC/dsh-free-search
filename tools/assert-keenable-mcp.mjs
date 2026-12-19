// #229: Keenable keyless MCP result lines now carry a `[srh_…N] ` prefix,
// and a 0-result keyless tier must fall back to the keyed REST tier when a key is configured.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const savedHome = process.env.DSH_HOME;
const savedPersist = process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
const savedKey = process.env.KEENABLE_API_KEY;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fs-keenable-"));
process.env.DSH_HOME = tmp;
process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";
delete process.env.KEENABLE_API_KEY;

const originalFetch = globalThis.fetch;
let checks = 0;
const checkAsync = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

try {
  const { apply, ALL_ENGINES, engineCooldowns } = await import("../lib/index.js");
  const { searchKeenableMCP } = await import("../lib/engines/keenable.js");

  const reply = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  });
  const mcpText = [
    "[srh_…1] Title: Brown Bess (1884.27.38)",
    "URL: https://web.prm.ox.ac.uk/weapons/brown-bess",
    "Acquired: 2026-09-21",
    "Snippets:",
    "Brown Bess musket flintlock",
    "",
    "[srh_…2] Title: India Pattern Musket",
    "URL: https://web.prm.ox.ac.uk/weapons/india-pattern",
    "Published: 2026-09-20",
    "Snippets:",
    "India Pattern musket Brown Bess",
  ].join("\n");
  const mcpBody = { result: { content: [{ type: "text", text: mcpText }] } };
  const unrelatedMcpBody = {
    result: {
      content: [
        {
          type: "text",
          text: "[srh_…9] Title: Easy pasta recipe\nURL: https://cooking.test/pasta\nSnippets:\nboil water",
        },
      ],
    },
  };
  const restBody = {
    results: [
      {
        url: "https://example.com/rest",
        title: "Rest Brown Bess",
        snippet: "Brown Bess musket from REST",
        published_at: "2026-09-19",
      },
    ],
  };

  const calls = [];
  const stub = (handlers) => {
    calls.length = 0;
    globalThis.fetch = async (url, options = {}) => {
      const parsed = new URL(String(url));
      // apply() starts a background region lookup; it is not a search request.
      if (parsed.hostname !== "api.keenable.ai") return reply(500, "");
      const headers = options.headers ?? {};
      const tier = headers["x-api-key"] || headers.authorization ? "key" : "keyless";
      calls.push(`${tier} ${parsed.hostname}${parsed.pathname}`);
      const handler = handlers[tier];
      if (typeof handler === "function") return handler(url, options);
      return handler ?? reply(500, "");
    };
  };

  const makeProvider = (config = {}) => {
    engineCooldowns.clear();
    let provider = null;
    const warnings = [];
    apply(
      {
        logger: { info() {}, warn: (message) => warnings.push(String(message)) },
        get() { return undefined; },
        inject() {},
        web: {
          searchProviderId: "custom-search",
          fetchProviderId: "custom-fetch",
          registerSearchProvider(value) { provider = value; },
          registerFetchProvider() {},
        },
      },
      {
        cache: false,
        fallbackOn: [],
        ...config,
      },
    );
    provider.warnings = warnings;
    return provider;
  };
  const onlyKeenable = (config = {}) =>
    makeProvider({
      provider: "keenable",
      disabledEngines: ALL_ENGINES.filter((id) => id !== "keenable"),
      ...config,
    });

  await checkAsync("prefixed [srh_…N] Title blocks are parsed (legacy unprefixed still works)", async () => {
    stub({ keyless: reply(200, mcpBody), key: reply(200, restBody) });
    const prefixed = await searchKeenableMCP("Brown Bess musket", 10);
    assert.equal(prefixed.sources.length, 2);
    assert.equal(prefixed.sources[0].title, "Brown Bess (1884.27.38)");
    assert.equal(prefixed.sources[0].url, "https://web.prm.ox.ac.uk/weapons/brown-bess");
    assert.equal(prefixed.sources[0].publishedAt, "2026-09-21");
    assert.match(prefixed.sources[0].snippet, /Brown Bess musket/);
    assert.equal(prefixed.sources[1].title, "India Pattern Musket");
    assert.equal(prefixed.sources[1].publishedAt, "2026-09-20");
    assert.deepEqual(calls, ["keyless api.keenable.ai/mcp"]);

    const legacy = mcpText.replace(/\[srh_…\d+\] /g, "");
    stub({ keyless: reply(200, { result: { content: [{ type: "text", text: legacy }] } }) });
    const old = await searchKeenableMCP("Brown Bess musket", 10);
    assert.equal(old.sources.length, 2);
    assert.equal(old.sources[0].title, "Brown Bess (1884.27.38)");

    // CRLF line endings from MCP servers must not break the regexes.
    stub({ keyless: reply(200, { result: { content: [{ type: "text", text: mcpText.replace(/\n/g, "\r\n") }] } }) });
    const crlf = await searchKeenableMCP("Brown Bess musket", 10);
    assert.equal(crlf.sources.length, 2);
    assert.equal(crlf.sources[0].title, "Brown Bess (1884.27.38)");
  });

  await checkAsync("keylessFirst uses the prefixed keyless result and leaves the key unused", async () => {
    stub({ keyless: reply(200, mcpBody), key: reply(200, restBody) });
    const provider = onlyKeenable({ keenableApiKey: "kk-test", keylessFirst: true });
    const result = await provider.search({ query: "Brown Bess musket", maxResults: 3 });
    assert.deepEqual(calls, ["keyless api.keenable.ai/mcp"]);
    assert.equal(result.sources.length, 2);
    assert.equal(result.sources[0].title, "Brown Bess (1884.27.38)");
    assert.equal(result.accessMode, "anonymous");
  });

  await checkAsync("a 0-result keyless tier falls back to the configured keyed tier", async () => {
    stub({ keyless: reply(200, unrelatedMcpBody), key: reply(200, restBody) });
    const provider = onlyKeenable({ keenableApiKey: "kk-test", keylessFirst: true });
    const result = await provider.search({ query: "Brown Bess musket", maxResults: 3 });
    assert.deepEqual(calls, ["keyless api.keenable.ai/mcp", "key api.keenable.ai/v1/search"]);
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].url, "https://example.com/rest");
    assert.equal(result.sources[0].title, "Rest Brown Bess");
    assert.equal(result.accessMode, "authenticated");
    assert.ok(
      provider.warnings.some((line) => /keenable keyless tier returned 0 results/.test(line)),
      `warnings must mention the fallback: ${JSON.stringify(provider.warnings)}`,
    );
  });

  await checkAsync("without a key, a 0-result keyless tier does not call the keyed tier", async () => {
    stub({ keyless: reply(200, unrelatedMcpBody), key: reply(200, restBody) });
    const provider = onlyKeenable({ keylessFirst: true });
    await assert.rejects(provider.search({ query: "Brown Bess musket", maxResults: 3 }), /0 results|search stopped/);
    assert.deepEqual(calls, ["keyless api.keenable.ai/mcp"]);
  });

  console.log(`OK: ${checks} keenable MCP checks passed`);
} finally {
  globalThis.fetch = originalFetch;
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  if (savedPersist === undefined) delete process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST;
  else process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = savedPersist;
  if (savedKey === undefined) delete process.env.KEENABLE_API_KEY;
  else process.env.KEENABLE_API_KEY = savedKey;
  fs.rmSync(tmp, { recursive: true, force: true });
}
