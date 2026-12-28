// Unit tests for Reddit platform search OAuth support and site:reddit.com fallback (#255).
import assert from "node:assert/strict";
import fs from "node:fs";
import { searchReddit, searchPlatform } from "../lib/platform_engines.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const realFetch = globalThis.fetch;

await check("falls back to site:reddit.com on HTTP 403 and keeps only reddit.com URLs", async () => {
  let fallbackQuery = "";
  globalThis.fetch = async () => ({ ok: false, status: 403 });
  try {
    const res = await searchReddit("deepseek harness", 2, undefined, {
      env: {},
      fallbackSearch: async (q) => {
        fallbackQuery = q;
        return {
          sources: [
            { url: "https://www.reddit.com/r/LocalLLaMA/comments/1/test", title: "Match 1" },
            { url: "https://example.com/not-reddit", title: "Filtered out" },
            { url: "https://old.reddit.com/r/MachineLearning/comments/2/test", title: "Match 2" },
            { url: "https://www.reddit.com/r/test/comments/3/extra", title: "Trimmed" },
          ],
        };
      },
    });
    assert.equal(fallbackQuery, "site:reddit.com deepseek harness");
    assert.equal(res.degraded, true);
    assert.equal(res.requestedSource, "reddit");
    assert.equal(res.actualSource, "web");
    assert.match(res.warning, /HTTP 403/);
    assert.equal(res.sources.length, 2);
    assert.equal(res.sources[0].url, "https://www.reddit.com/r/LocalLLaMA/comments/1/test");
    assert.equal(res.sources[1].url, "https://old.reddit.com/r/MachineLearning/comments/2/test");
  } finally {
    globalThis.fetch = realFetch;
  }
});

await check("rethrows HTTP 403 when no fallbackSearch is provided", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 403 });
  try {
    await assert.rejects(() => searchReddit("test", 5, undefined, { env: {} }), /HTTP 403/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await check("uses OAuth client_credentials token and caches it when credentials are set", async () => {
  let tokenCalls = 0;
  let searchAuth = "";
  let searchUrl = "";
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/api/v1/access_token")) {
      tokenCalls += 1;
      assert.match(init.headers.authorization, /^Basic /);
      return {
        ok: true,
        json: async () => ({ access_token: "tok-123", expires_in: 3600 }),
      };
    }
    searchUrl = u;
    searchAuth = init.headers.authorization;
    return {
      ok: true,
      json: async () => ({
        data: {
          children: [
            { data: { url: "https://www.reddit.com/r/test/1", title: "OAuth Hit", selftext: "hello" } },
          ],
        },
      }),
    };
  };
  try {
    const env = { REDDIT_CLIENT_ID: "cid", REDDIT_CLIENT_SECRET: "csecret" };
    const r1 = await searchPlatform("reddit", "dsh", 3, undefined, "en", { env });
    const r2 = await searchPlatform("reddit", "dsh", 3, undefined, "en", { env });
    assert.equal(tokenCalls, 1, "token should be cached across consecutive calls");
    assert.equal(searchAuth, "Bearer tok-123");
    assert.match(searchUrl, /^https:\/\/oauth\.reddit\.com\/search\?/);
    assert.equal(r1.sources[0].title, "OAuth Hit");
    assert.equal(r2.degraded, undefined);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await check("server and MCP wire fallbackSearch for reddit alongside x", () => {
  const server = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  const mcp = fs.readFileSync(new URL("../lib/mcp_server.js", import.meta.url), "utf8");
  assert.match(server, /platform === "x" \|\| platform === "reddit"/);
  assert.match(mcp, /platform === "x" \|\| platform === "reddit"/);
});

console.log(`OK: ${checks} reddit platform checks passed`);
