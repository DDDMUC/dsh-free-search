// #208 P1: optional credentials for OpenAlex and Semantic Scholar.
// Anonymous stays the default; a configured key is sent only to its provider,
// and OpenAlex uses Bearer so the key never lands in a URL.
import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import http from "node:http";
import { EventEmitter } from "node:events";
import { ENGINES, DOMAIN_CREDENTIALS } from "../lib/domain_engines.js";

const realHttps = https.request;
const realHttp = http.request;
let calls = [];
let fixture = "{}";

https.request = (options, callback) => {
  calls.push(options);
  const req = new EventEmitter();
  req.write = () => {};
  req.destroy = (error) => req.emit("error", error);
  req.end = () => queueMicrotask(() => {
    const res = new EventEmitter();
    res.statusCode = 200;
    res.headers = {};
    callback(res);
    res.emit("data", Buffer.from(fixture));
    res.emit("end");
  });
  return req;
};
http.request = () => { throw new Error("unexpected http request"); };

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

try {
  await check("OpenAlex sends a configured key as Bearer, never in the URL", async () => {
    calls = [];
    fixture = JSON.stringify({ results: [] });
    await ENGINES.openalex.run("papers", { apiKey: "oa-secret" });
    assert.equal(calls[0].headers.Authorization, "Bearer oa-secret");
    assert.equal(String(calls[0].path).includes("oa-secret"), false, "the key must stay out of the path");
  });

  await check("OpenAlex stays anonymous without a key", async () => {
    calls = [];
    fixture = JSON.stringify({ results: [] });
    await ENGINES.openalex.run("papers");
    assert.equal(calls[0].headers.Authorization, undefined);
  });

  await check("Semantic Scholar sends x-api-key and stays anonymous without one", async () => {
    calls = [];
    fixture = JSON.stringify({ data: [] });
    await ENGINES.s2.run("papers", { apiKey: "s2-secret" });
    assert.equal(calls[0].headers["x-api-key"], "s2-secret");
    assert.equal(String(calls[0].path).includes("s2-secret"), false);

    calls = [];
    await ENGINES.s2.run("papers");
    assert.equal(calls[0].headers["x-api-key"], undefined);
  });

  await check("Context7 sends Bearer key when configured, stays anonymous without one, and parses v3 snippets", async () => {
    calls = [];
    fixture = JSON.stringify({
      codeSnippets: [
        {
          codeTitle: "String Validation Methods",
          codeDescription: "Zod provides built-in string validation methods.",
          codeId: "https://zod.dev/api",
          libraryId: "/colinhacks/zod",
          generationDate: "2026-12-01T00:00:00Z",
          codeList: [{ language: "ts", code: "z.string().min(5)" }],
        },
        {
          pageTitle: "Fallback library URL",
          codeId: "not-a-url",
          libraryId: "/vercel/next.js",
          codeList: [{ language: "ts", code: "export async function GET() {}" }],
        },
      ],
      infoSnippets: [
        {
          pageId: "https://zod.dev/llms-full.txt",
          breadcrumb: "Strings",
          content: "Built-in string validation and transform APIs.",
        },
      ],
    });
    const keyed = await ENGINES.context7.run("zod string validation", { apiKey: "c7-secret" });
    assert.equal(calls[0].headers.Authorization, "Bearer c7-secret");
    assert.equal(String(calls[0].path).includes("c7-secret"), false, "the key must stay out of the path");
    assert.equal(keyed.length, 3);
    assert.equal(keyed[0].url, "https://zod.dev/api");
    assert.equal(keyed[0].title, "String Validation Methods");
    assert.match(keyed[0].snippet, /\[\/colinhacks\/zod\] Zod provides built-in string validation/);
    assert.equal(keyed[0].publishedAt, "2026-12-01");
    assert.equal(keyed[1].url, "https://context7.com/vercel/next.js");
    assert.equal(keyed[2].url, "https://zod.dev/llms-full.txt");
    assert.equal(keyed[2].title, "Strings");

    calls = [];
    await ENGINES.context7.run("zod string validation");
    assert.equal(calls[0].headers.Authorization, undefined);
  });

  await check("the credential names match the documented env vars", () => {
    assert.deepEqual(DOMAIN_CREDENTIALS.openalex, { env: "OPENALEX_API_KEY", settings: "openalexApiKey" });
    assert.deepEqual(DOMAIN_CREDENTIALS.s2, { env: "SEMANTIC_SCHOLAR_API_KEY", settings: "semanticScholarApiKey" });
    assert.deepEqual(DOMAIN_CREDENTIALS.context7, { env: "CONTEXT7_API_KEY", settings: "context7ApiKey" });
  });

  await check("the plugin, the settings page and the MCP server resolve the key per request", () => {
    const root = new URL("..", import.meta.url);
    const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
    const vertical = fs.readFileSync(new URL("lib/vertical.js", root), "utf8");
    const mcp = fs.readFileSync(new URL("lib/mcp_server.js", root), "utf8");
    const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
    assert.match(index, /openalexApiKey: "OPENALEX_API_KEY"/);
    assert.match(index, /semanticScholarApiKey: "SEMANTIC_SCHOLAR_API_KEY"/);
    assert.match(index, /context7ApiKey: "CONTEXT7_API_KEY"/);
    assert.match(index, /DOMAIN_CREDENTIALS\[engine\]/);
    assert.match(vertical, /resolveCredential/);
    assert.match(vertical, /engine\.run\(args\.query/);
    assert.match(mcp, /DOMAIN_CREDENTIALS\[engine\]/);
    assert.match(client, /\["openalexApiKey", openalexKey\]/);
    assert.match(client, /\["semanticScholarApiKey", semanticScholarKey\]/);
    assert.match(client, /\["context7ApiKey", context7Key\]/);
    assert.match(client, /setOpenalexKey\(v\.openalexApiKey/);
    assert.match(client, /setSemanticScholarKey\(v\.semanticScholarApiKey/);
    assert.match(client, /setContext7Key\(v\.context7ApiKey/);
    assert.match(client, /domainKeyPlaceholder/);
    assert.match(client, /"data-dsh-section": "data"/, "the domain sources have their own section");
    assert.match(client, /"data-dsh-section": "data",[\s\S]{0,500}t\.dataTitle/, "the section is titled Data sources");
    assert.match(client, /navData: "Data sources"/, "the nav names the section");
    assert.match(client, /className: "dshfs-dataGrid"/, "the domain keys use the shared grid");
    assert.match(client, /\.dshfs-dataGrid\{[^}]*grid-template-columns:repeat\(auto-fit,minmax\(240px,1fr\)\)/, "domain keys adapt cleanly to available width");
    assert.match(client, /@media \(max-width:640px\)\{\.dshfs-dataGrid\{grid-template-columns:1fr\}\}/, "one domain key per row on narrow screens");
    assert.equal(
      /className: "dshfs-priorityKey",\s*rows: 2,\s*spellCheck: false,\s*placeholder: credConfigured\.(?:openalex|semanticScholar)/.test(client),
      false,
      "domain API keys must be single-line inputs, not stretched textareas",
    );
    assert.equal((client.match(/type: "password"/g) ?? []).length >= 3, true, "all domain keys are secret inputs");
  });
} finally {
  https.request = realHttps;
  http.request = realHttp;
}

console.log(`OK: ${checks} domain credential checks passed`);
