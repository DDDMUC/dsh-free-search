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

await check("DSH and MCP fetch providers pass the shared cache writer", () => {
  const index = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  const mcp = fs.readFileSync(new URL("../lib/mcp_server.js", import.meta.url), "utf8");
  assert.match(index, /import\s*\{\s*put as cachePagePut\s*\}\s*from\s*"\.\.\/\.\.\/lib\/cache\.js"/);
  assert.match(index, /cachePut:\s*cachePagePut/);
  assert.match(mcp, /cachePut:\s*cachePagePut/);
});

console.log(`OK: ${checks} fetch cache checks passed`);
