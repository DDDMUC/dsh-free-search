// Exercise both entry points and the real MCP parser, without a key or network.
import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { mock } from "node:test";
import { createFetchProvider } from "../lib/fetch_provider.js";
import { CONTROLLED_STUBS, fetchViaParallel } from "../lib/fetch_upstream.js";
import { setActiveBlockedDomains } from "../lib/domain_filter.js";

for (const k of ["EXA_API_KEY", "FIRECRAWL_API_KEY", "CRAWL4AI_API_KEY", "PARALLEL_API_KEY", "MCP_DEEPSEEK_FETCH_URL", "MCP_PARALLEL_FETCH"]) delete process.env[k];
process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";
process.env.DSH_FREE_SEARCH_DEFAULT = "parallel"; // Skip the startup region probe.
const { apply } = await import("../lib/index.js");
const { fetchWeb } = await import("../lib/mcp_server.js");
let checks = 0;
const check = async (name, fn) => {
  await fn();
  console.log("  ok  " + name);
  checks++;
};

const url = "https://93.184.216.34/file.pdf";
const text = "Extracted page. ".repeat(24);
const payload = { results: [{ url, full_content: text }] };
const response = (data) => JSON.stringify({ result: { structuredContent: data } });
let raw = response(payload), status = 200;
let html = "", directStatus = 200;
const calls = [];
mock.method(https, "request", (opts, cb) => {
  const req = new EventEmitter();
  const remote = opts.hostname === "mcp.parallel.ai";
  req.write = (body) => calls.push({ opts, body: JSON.parse(body) });
  req.end = () => {
    const stalled = remote && raw === null;
    const res = stalled ? new Readable({ read() {} }) : Readable.from([Buffer.from(remote ? raw : html || "%PDF")]);
    res.statusCode = remote ? status : directStatus;
    res.headers = remote ? { "retry-after": "60" } : { "content-type": html ? "text/html" : "application/pdf" };
    res.complete = true;
    res.on("close", () => req.emit("close"));
    cb(res);
    if (stalled) res.push(Buffer.from("data: "));
  };
  req.destroy = (error) => req.emit("error", error);
  return req;
});

const provider = (mode, options = {}) => createFetchProvider({
  resolveApiKey: async () => undefined, parallelFetch: () => mode, ...options,
});
try {
  await check("the plugin defaults to off and keyless never spends a saved search key", async () => {
    let registered;
    const config = { provider: "parallel", parallelApiKey: "saved", cache: false };
    apply({
      logger: { info() {}, warn() {} }, get() {}, inject() {},
      web: { searchProviderId: "custom", fetchProviderId: "custom",
        registerSearchProvider() {}, registerFetchProvider(value) { registered = value; } },
    }, config);
    await assert.rejects(registered.fetch({ url: url + "#page=1" }), /could not fetch/);
    assert.equal(calls.length, 0, "the default must not send any URL to Parallel");
    config.parallelFetch = "ask";
    await assert.rejects(registered.fetch({ url: url + "#page=1" }), /could not fetch/);
    assert.equal(calls.length, 0, "ask mode must never send automatically");
    config.parallelFetch = "keyless";
    const result = await registered.fetch({ url: url + "#page=1" });
    assert.deepEqual(result.body, { kind: "text", content: text });
    assert.equal(result.url, url + "#page=1");
    assert.equal(calls.length, 1);
    const { opts, body } = calls[0];
    assert.equal(opts.path, "/mcp");
    assert.equal(opts.headers["x-api-key"], undefined);
    assert.match(opts.headers["User-Agent"], /^dsh-free-search /);
    assert.deepEqual(body.params, { name: "web_fetch", arguments: { urls: [url], full_content: true } });
    for (const override of [
      { parallelFetch: "off" },
      { parallelFetch: "unknown" },
      { allowedEngines: ["bing"] },
      { disabledEngines: ["parallel"] },
      { blockedDomains: ["https://93.184.216.34/file.pdf"] },
      { engineAccessPolicy: { parallel: "authOnly" } },
      { parallelFetch: "keyed", engineAccessPolicy: { parallel: "keylessOnly" } },
    ]) {
      Object.assign(config, override);
      await assert.rejects(registered.fetch({ url }), /could not fetch/);
      for (const name of Object.keys(override)) delete config[name];
    }
    assert.equal(calls.length, 1);
  });

  await check("stdio also defaults to off and respects keyless", async () => {
    const n = calls.length;
    process.env.PARALLEL_API_KEY = "search-only";
    await assert.rejects(fetchWeb({ url }), /could not fetch/);
    assert.equal(calls.length, n, "stdio must not send a URL without MCP_PARALLEL_FETCH");
    process.env.MCP_PARALLEL_FETCH = "keyless";
    assert.ok((await fetchWeb({ url })).includes(text));
    assert.equal(calls.at(-1).opts.headers["x-api-key"], undefined);
    process.env.MCP_PARALLEL_FETCH = "off";
    await assert.rejects(fetchWeb({ url }), /could not fetch/);
    assert.equal(calls.length, n + 1);
    delete process.env.PARALLEL_API_KEY;
  });

  await check("explicit keyed mode, stdio wiring and SSE text payload", async () => {
    raw = "data: " + JSON.stringify({ result: { content: [{ type: "text", text: JSON.stringify(payload) }] } }) + "\n\n";
    process.env.MCP_PARALLEL_FETCH = "keyed";
    await assert.rejects(fetchWeb({ url }), /no available API key/);
    process.env.PARALLEL_API_KEY = "test-key";
    assert.ok((await fetchWeb({ url })).includes(text));
    assert.equal(calls.at(-1).opts.headers["x-api-key"], "test-key");
  });

  await check("no forwarding of blocked, signed, private or cancelled requests", async () => {
    const n = calls.length;
    const p = createFetchProvider({ resolveApiKey: async () => undefined, parallelFetch: () => "keyless" });
    await assert.rejects(p.fetch({ url: "https://127.0.0.1/" }), /SSRF/);
    await assert.rejects(p.fetch({ url: url + "?token=private" }), /could not fetch/);
    await assert.rejects(p.fetch({ url }, AbortSignal.abort()), /aborted/);
    for (directStatus of [401, 407]) await assert.rejects(p.fetch({ url }), /could not fetch/);
    directStatus = 200;
    setActiveBlockedDomains(["93.184.216.34"]);
    await assert.rejects(p.fetch({ url }), /could not fetch/);
    setActiveBlockedDomains([]);
    assert.equal(calls.length, n);
  });

  await check("accepted HTML stays local even if only the title survives", async () => {
    const n = calls.length;
    const page = { url: "https://93.184.216.34/" };
    const p = provider("keyless", { browserEnabled: () => false });
    html = "<article>" + text + "</article>";
    assert.equal((await p.fetch(page)).body.content, html);
    html = "<title>Article</title><script>" + "x".repeat(400) + "</script>";
    assert.equal((await provider("off", { browserEnabled: () => false }).fetch(page)).body.content, "<title>Article</title>");
    assert.equal(calls.length, n);
    assert.equal((await p.fetch(page)).body.content, "<title>Article</title>");
    assert.equal(calls.length, n);
    html = "";
    raw = response(payload);
  });

  await check("a configured last tier still wins", async () => {
    const n = calls.length;
    CONTROLLED_STUBS.crawl4ai = async () => text;
    const p = createFetchProvider({ resolveApiKey: async (env) => env === "CRAWL4AI_API_KEY" ? "k" : "" });
    assert.equal((await p.fetch({ url })).body.content, text);
    assert.equal(calls.length, n);
    CONTROLLED_STUBS.crawl4ai = null;
  });

  await check("keyed fetch rotates failed keys and sanitizes the resulting text", async () => {
    const keys = ["bad", "good"];
    const used = [];
    CONTROLLED_STUBS.parallel = async (_, key) => {
      used.push(key);
      if (key === "bad") throw new Error("HTTP 402");
      return text + "\ud800";
    };
    const p = provider("keyed", {
      resolveApiKey: async (env) => env === "PARALLEL_API_KEY" ? keys.shift() : "",
      onKeyFailure: async ({ engine, key }) => engine === "parallel" && key === "bad",
    });
    assert.equal((await p.fetch({ url })).body.content, text + "\ufffd");
    assert.deepEqual(used, ["bad", "good"]);
    CONTROLLED_STUBS.parallel = null;
  });

  await check("a 429 cools down keyless fetch without spending a key", async () => {
    const n = calls.length;
    status = 429;
    const p = createFetchProvider({ resolveApiKey: async (env) => env === "PARALLEL_API_KEY" ? "k" : "", parallelFetch: () => "keyless" });
    await assert.rejects(p.fetch({ url }), /HTTP 429 retry-after: 60s/);
    await assert.rejects(p.fetch({ url }), /keyless rate limit/);
    assert.equal(calls.length, n + 1);
    assert.equal(calls.at(-1).opts.headers["x-api-key"], undefined);
    status = 200;
  });

  await check("the deadline cancels a stalled response and reports a timeout", async () => {
    const controller = new AbortController();
    const timer = mock.method(AbortSignal, "timeout", () => controller.signal);
    raw = null;
    try {
      const pending = fetchViaParallel(url);
      controller.abort(new DOMException("timeout", "TimeoutError"));
      await assert.rejects(pending, /timed out/);
    } finally {
      timer.mock.restore();
      raw = response(payload);
    }
  });

  await check("errors and excerpts never become page text", async () => {
    for (raw of ["invalid", '{"error":{"code":-1}}', '{"result":{"isError":true}}',
      response({ results: [{ excerpts: [text] }] }), response({ results: [], errors: [{}] })]) {
      await assert.rejects(fetchViaParallel(url), /web_fetch|no full content/);
    }
    raw = response({ results: [{ full_content: "short" }] });
    await assert.rejects(provider("keyless").fetch({ url }), /short content/);
    raw = "x".repeat(8 * 1024 * 1024 + 1);
    await assert.rejects(fetchViaParallel(url), /response too large/);
  });

  await check("the settings switch defaults to ask", async () => {
    const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
    assert.match(client, /const \[parallelFetch, setParallelFetch\] = react\.useState\("ask"\)/);
    assert.match(client, /const fetchMode = v\.parallelFetch \?\? "ask"/);
    assert.match(client, /parallelFetchAsk: "每次询问（免 key）"/);
    assert.match(client, /parallelFetchKeyless: "免 key 自动兜底（有额度限制）"/);
    assert.match(client, /parallelFetchHint: "默认“每次询问（免 key）”。/);
    assert.match(client, /children: t\.parallelFetchAsk/);
  });
} finally {
  mock.restoreAll();
}
console.log(`OK: ${checks} Parallel fetch checks passed`);
