// Offline assertions for Zhipu GLM Coding Plan MCP engine (zhipu-coding).
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  ZHIPU_CODING_URLS,
  zhipuCodingEndpoint,
  parseZhipuCodingResult,
  searchZhipuCoding,
} from "../lib/engines/zhipu_coding.js";
import { ALL_ENGINES, TIME_ENGINES, FALLBACK_CATALOG, DEFAULT_ALLOWED_ENGINES } from "../lib/engine_meta.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("registered in catalog and time-filter list, opt-in by default", () => {
  assert.ok(ALL_ENGINES.includes("zhipu-coding"));
  assert.ok(TIME_ENGINES.includes("zhipu-coding"));
  assert.ok(FALLBACK_CATALOG.includes("zhipu-coding"));
  assert.equal(DEFAULT_ALLOWED_ENGINES.includes("zhipu-coding"), false);
});

await check("endpoint helper switches between mainland CN and global Z.ai", () => {
  assert.equal(zhipuCodingEndpoint(), ZHIPU_CODING_URLS.cn);
  assert.equal(zhipuCodingEndpoint("cn"), "https://open.bigmodel.cn/api/mcp/web_search_prime/mcp");
  assert.equal(zhipuCodingEndpoint("global"), "https://api.z.ai/api/mcp/web_search_prime/mcp");
});

await check("parseZhipuCodingResult parses array, search_result wrapper, and double-encoded JSON", () => {
  const arr = parseZhipuCodingResult({
    content: [{ type: "text", text: JSON.stringify([{ title: "Doc", link: "https://example.com/a", content: "Snippet", publish_date: "2026-12-01 10:00" }]) }],
  });
  assert.deepEqual(arr, [{ url: "https://example.com/a", title: "Doc", snippet: "Snippet", publishedAt: "2026-12-01" }]);

  const wrapped = parseZhipuCodingResult({
    content: [{ type: "text", text: JSON.stringify({ search_result: [{ title: "Wrap", link: "https://example.com/b", content: "Body" }] }) }],
  });
  assert.equal(wrapped[0].url, "https://example.com/b");

  const doubleEncoded = parseZhipuCodingResult({
    content: [{ type: "text", text: JSON.stringify(JSON.stringify([{ title: "Nested", url: "https://example.com/c", snippet: "Text" }])) }],
  });
  assert.equal(doubleEncoded[0].url, "https://example.com/c");
});

await check("parseZhipuCodingResult surfaces malformed JSON and upstream errors", () => {
  assert.throws(
    () => parseZhipuCodingResult({ content: [{ type: "text", text: "not-json" }] }),
    /malformed JSON/,
  );
  assert.throws(
    () => parseZhipuCodingResult({ content: [{ type: "text", text: JSON.stringify({ error: { code: "1002", message: "bad key" } }) }] }),
    /1002: bad key/,
  );
});

await check("missing key fails fast", async () => {
  await assert.rejects(
    () => searchZhipuCoding("test", 5, "", null, undefined, "cn"),
    /ZHIPU_CODING_API_KEY/,
  );
});

await check("server and client wire isolated ZHIPU_CODING_API_KEY and region selector", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(index, /zhipuCodingApiKey: z\.string\(\)\.role\("secret"\)\.volatile\(\)/);
  assert.match(index, /zhipuCodingRegion: z\.string\(\)\.default\("cn"\)\.volatile\(\)/);
  assert.match(index, /zhipuCodingApiKey: "ZHIPU_CODING_API_KEY"/);
  assert.match(client, /"zhipu-coding": \[zhipuCodingKey, setZhipuCodingKey\]/);
  assert.match(client, /zhipuCodingRegion/);
  assert.equal((client.match(/zhipuCodingRegionHint:/g) ?? []).length, 3);
});

console.log(`OK: ${checks} zhipu-coding checks passed`);
