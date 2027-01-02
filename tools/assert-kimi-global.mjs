// Offline assertions for Kimi Global (Moonshot AI International) engine (kimi-global).
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  KIMI_GLOBAL_URL,
  parseKimiSearchResponse,
  searchKimiGlobal,
} from "../lib/engines/kimi_global.js";
import { ALL_ENGINES, FALLBACK_CATALOG, DEFAULT_ALLOWED_ENGINES } from "../lib/engine_meta.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("registered in catalog, opt-in by default, uses .ai endpoint", () => {
  assert.equal(KIMI_GLOBAL_URL, "https://api.moonshot.ai/v1/tools/search");
  assert.ok(ALL_ENGINES.includes("kimi-global"));
  assert.ok(FALLBACK_CATALOG.includes("kimi-global"));
  assert.equal(DEFAULT_ALLOWED_ENGINES.includes("kimi-global"), false);
});

await check("parseKimiSearchResponse maps chunks, snippet fallback, and errors", () => {
  const parsed = parseKimiSearchResponse(JSON.stringify({
    search_results: [
      { url: "https://example.com/1", title: "One", chunks: [{ text: "Alpha" }, "Beta"], publish_date: "2026-12-20" },
      { url: "https://example.com/2", title: "Two", snippet: "Fallback snippet" },
      { title: "Missing URL" },
    ],
  }));
  assert.deepEqual(parsed, [
    { url: "https://example.com/1", title: "One", snippet: "Alpha Beta", publishedAt: "2026-12-20" },
    { url: "https://example.com/2", title: "Two", snippet: "Fallback snippet" },
  ]);
  assert.throws(() => parseKimiSearchResponse("{"), /malformed JSON/);
  assert.throws(
    () => parseKimiSearchResponse(JSON.stringify({ error: { type: "auth_error", message: "invalid key" } })),
    /auth_error: invalid key/,
  );
});

await check("missing key fails fast with MOONSHOT_AI_API_KEY", async () => {
  await assert.rejects(
    () => searchKimiGlobal("hello", 5, "", null, undefined),
    /MOONSHOT_AI_API_KEY/,
  );
});

await check("server and client isolate MOONSHOT_AI_API_KEY from CN MOONSHOT_API_KEY", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  const mcpServer = fs.readFileSync(new URL("../lib/mcp_server.js", import.meta.url), "utf8");
  assert.match(index, /kimiGlobalApiKey: z\.string\(\)\.role\("secret"\)\.volatile\(\)/);
  assert.match(index, /kimiGlobalApiKey: "MOONSHOT_AI_API_KEY"/);
  assert.match(mcpServer, /"kimi-global": \["MOONSHOT_AI_API_KEY"\]/);
  assert.match(client, /"kimi-global": \[kimiGlobalKey, setKimiGlobalKey\]/);
});

console.log(`OK: ${checks} kimi-global checks passed`);
