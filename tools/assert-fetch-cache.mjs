// web_fetch body cache: successful fetches write to the shared cache hook; failures/short pages don't.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createFetchProvider } from "../lib/fetch_provider.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const resolveApiKey = async () => undefined;
const goodHtml = `<html><head><title>Doc</title></head><body>${"<p>useful body text for the shared cache</p>".repeat(12)}</body></html>`;
const makeProvider = (overrides = {}) =>
  createFetchProvider({
    resolveApiKey,
    validateUrl: async () => {},
    browserEnabled: () => false,
    ...overrides,
  });

await check("a successful web_fetch writes requested and final URLs to the cache hook", async () => {
  const writes = [];
  const provider = makeProvider({
    directFetch: async () => ({ url: "https://example.test/final", status: 200, contentType: "text/html", text: goodHtml }),
    cachePut: (url, title, content) => writes.push({ url, title, content }),
  });
  const result = await provider.fetch({ url: "https://example.test/start" });
  assert.ok(result.body.content.includes("useful body text"));
  assert.deepEqual(writes.map((w) => w.url).sort(), ["https://example.test/final", "https://example.test/start"]);
  for (const write of writes) {
    assert.equal(write.title, "");
    assert.equal(write.content, result.body.content);
  }
});

await check("a failed fetch does not write the cache", async () => {
  const writes = [];
  const provider = makeProvider({
    directFetch: async () => {
      throw new Error("upstream down");
    },
    cachePut: (...args) => writes.push(args),
  });
  await assert.rejects(() => provider.fetch({ url: "https://example.test/fail" }), /could not fetch/);
  assert.equal(writes.length, 0);
});

await check("short pages below the useful-text threshold are not cached", async () => {
  const writes = [];
  const provider = makeProvider({
    directFetch: async () => ({
      url: "https://example.test/tiny",
      status: 200,
      contentType: "text/html",
      text: `<html><body><!-- ${"x".repeat(400)} -->tiny</body></html>`,
    }),
    cachePut: (...args) => writes.push(args),
  });
  const result = await provider.fetch({ url: "https://example.test/tiny" });
  assert.ok(result);
  assert.equal(writes.length, 0);
});

await check("a failing cache writer is swallowed (best effort)", async () => {
  const provider = makeProvider({
    directFetch: async () => ({ url: "https://example.test/ok", status: 200, contentType: "text/html", text: goodHtml }),
    cachePut: () => {
      throw new Error("cache unavailable");
    },
  });
  const result = await provider.fetch({ url: "https://example.test/ok" });
  assert.ok(result.body.content.length > 300);
});

await check("short TTL read cache reuses plain pages and bypasses query-string or credentialed URLs", async () => {
  const store = new Map();
  let fetches = 0;
  const provider = makeProvider({
    directFetch: async (url) => {
      fetches += 1;
      return { url, status: 200, contentType: "text/html", text: goodHtml };
    },
    cachePut: (url, title, content) => store.set(url, { title, content, fetched_at: Date.now() }),
    cacheGet: (url, maxAgeMs) => {
      const hit = store.get(url);
      return hit && Date.now() - hit.fetched_at <= maxAgeMs ? hit : null;
    },
    cacheReadMaxAgeMs: () => 5 * 60 * 1000,
  });
  const first = await provider.fetch({ url: "https://example.test/page" });
  assert.equal(first.cached, undefined);
  const second = await provider.fetch({ url: "https://example.test/page" });
  assert.equal(second.cached, true);
  assert.equal(fetches, 1);
  assert.equal(second.body.content, first.body.content);
  const query = await provider.fetch({ url: "https://example.test/page?x=1" });
  assert.equal(query.cached, undefined);
  assert.equal(fetches, 2);
  const credentialed = await provider.fetch({ url: "https://user:pass@example.test/page" });
  assert.equal(credentialed.cached, undefined);
  assert.equal(fetches, 3);
});

await check("TTL 0 disables read cache and large TTLs clamp to five minutes", async () => {
  const seenTtls = [];
  let fetches = 0;
  const providerOff = makeProvider({
    directFetch: async (url) => {
      fetches += 1;
      return { url, status: 200, contentType: "text/html", text: goodHtml };
    },
    cacheGet: (url, ttl) => {
      seenTtls.push(ttl);
      return { content: goodHtml, title: "" };
    },
    cacheReadMaxAgeMs: () => 0,
  });
  const offResult = await providerOff.fetch({ url: "https://example.test/off" });
  assert.equal(offResult.cached, undefined);
  assert.equal(fetches, 1);
  assert.deepEqual(seenTtls, []);

  const providerClamp = makeProvider({
    directFetch: async () => {
      throw new Error("should not fetch");
    },
    cacheGet: (url, ttl) => {
      seenTtls.push(ttl);
      return { content: goodHtml, title: "Cached" };
    },
    cacheReadMaxAgeMs: () => 60 * 60 * 1000,
  });
  const hit = await providerClamp.fetch({ url: "https://example.test/cached" });
  assert.equal(hit.cached, true);
  assert.equal(hit.statusCode, 200);
  assert.equal(hit.body.kind, "html");
  assert.equal(seenTtls[0], 5 * 60 * 1000);
});

await check("DSH and MCP fetch providers wire the shared cache writer and short-TTL reader", () => {
  const index = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  const mcp = fs.readFileSync(new URL("../lib/mcp_server.js", import.meta.url), "utf8");
  const settings = fs.readFileSync(new URL("../src/client/settings.js", import.meta.url), "utf8");
  assert.match(index, /import\s*\{\s*put as cachePagePut,\s*getFresh as cachePageGetFresh\s*\}\s*from\s*"\.\.\/\.\.\/lib\/cache\.js"/);
  assert.match(index, /cachePut:\s*cachePagePut/);
  assert.match(index, /cacheGet:\s*cachePageGetFresh/);
  assert.match(index, /cacheReadMaxAgeMs:/);
  assert.match(index, /fetchCacheTtl:\s*z\.number\(\)\.default\(0\)\.volatile\(\)/);
  assert.match(mcp, /cachePut:\s*cachePagePut/);
  assert.match(mcp, /cacheGet:\s*cachePageGetFresh/);
  assert.match(mcp, /MCP_FETCH_CACHE_TTL_MIN/);
  assert.match(settings, /fetchCacheTtl/);
  assert.match(settings, /dshfs-fetch-cache-ttl-input/);
});

console.log(`OK: ${checks} fetch cache checks passed`);
