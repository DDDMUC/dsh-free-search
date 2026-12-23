// MCP adapter proxy support: Zhihu MCP (and any other streamable-http MCP engine)
// must follow the same search proxy / environment proxy rules as normal engines,
// while keeping the original node:https direct path when no proxy applies.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";

import { mcpCall, parseMcpResponseText } from "../lib/mcp_adapter.js";
import { setActiveSearchProxy } from "../lib/proxy_fetch.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const envelope = (id, text) => JSON.stringify({
  jsonrpc: "2.0",
  id,
  result: { content: [{ type: "text", text }] },
});

function parseHttpRequest(raw) {
  const split = raw.indexOf("\r\n\r\n");
  if (split < 0) return null;
  const head = raw.slice(0, split);
  const body = raw.slice(split + 4);
  const lines = head.split("\r\n");
  const [method, path] = lines[0].split(" ");
  const headers = {};
  for (const line of lines.slice(1)) {
    const at = line.indexOf(":");
    if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  const length = Number(headers["content-length"] || 0);
  if (Buffer.byteLength(body) < length) return null;
  return { method, path, headers, body: body.slice(0, length) };
}

/** Local CONNECT proxy that answers the tunnelled HTTP request itself. */
async function startFakeProxy(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    res.writeHead(405);
    res.end();
  });
  server.on("connect", (req, clientSocket, head) => {
    seen.push({ connect: req.url });
    const state = { chunks: [], answered: false };
    const consume = () => {
      const raw = Buffer.concat(state.chunks).toString("utf8");
      const parsed = parseHttpRequest(raw);
      if (!parsed || state.answered) return;
      state.answered = true;
      seen.push({ request: parsed });
      const result = handler(parsed, seen);
      const body = result.body;
      const status = result.status ?? 200;
      clientSocket.write(
        `HTTP/1.1 ${status} ${status === 200 ? "OK" : "Error"}\r\n` +
        `Content-Type: application/json\r\n` +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        `Connection: close\r\n\r\n${body}`
      );
      clientSocket.end();
    };
    if (head && head.length > 0) state.chunks.push(head);
    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    clientSocket.on("data", (chunk) => {
      state.chunks.push(chunk);
      consume();
    });
    clientSocket.on("error", () => {});
    if (state.chunks.length > 0) consume();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function startDirectServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString("utf8") });
      const body = envelope(1, "direct-ok");
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
      res.end(body);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const ENV_KEYS = ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const clearProxyEnv = () => {
  for (const key of ENV_KEYS) delete process.env[key];
};
const restoreEnv = () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
};

try {
  await check("direct mcpCall still works without any proxy", async () => {
    setActiveSearchProxy("");
    clearProxyEnv();
    const direct = await startDirectServer();
    try {
      const result = await mcpCall(
        `http://127.0.0.1:${direct.port}/mcp`,
        { "x-test": "1" },
        "tools/call",
        { name: "global_search", arguments: { query: "test", search_db: "all" } },
        { timeoutMs: 3000, label: "Direct" },
      );
      assert.equal(result.content[0].text, "direct-ok");
      assert.equal(direct.seen.length, 1);
      assert.equal(direct.seen[0].method, "POST");
      assert.match(direct.seen[0].body, /"method":"tools\/call"/);
    } finally {
      await direct.close();
    }
  });

  await check("searchProxy routes MCP calls through the proxy", async () => {
    setActiveSearchProxy("");
    clearProxyEnv();
    const proxy = await startFakeProxy(() => ({ body: envelope(1, "via-search-proxy") }));
    try {
      setActiveSearchProxy(`http://127.0.0.1:${proxy.port}`);
      const result = await mcpCall(
        "http://mcp.example.test/api/mcp/v1",
        { authorization: "Bearer test" },
        "tools/call",
        { name: "zhihu_search", arguments: { query: "test" } },
        { timeoutMs: 3000, label: "Zhihu" },
      );
      assert.equal(result.content[0].text, "via-search-proxy");
      assert.ok(proxy.seen.some((entry) => entry.connect === "mcp.example.test:80"), "proxy saw CONNECT");
      const req = proxy.seen.find((entry) => entry.request)?.request;
      assert.ok(req, "proxy saw the tunnelled HTTP request");
      assert.equal(req.path, "/api/mcp/v1");
      assert.equal(req.headers.authorization, "Bearer test");
      assert.match(req.body, /"name":"zhihu_search"/);
    } finally {
      setActiveSearchProxy("");
      await proxy.close();
    }
  });

  await check("environment HTTP_PROXY routes MCP calls when searchProxy is unset", async () => {
    setActiveSearchProxy("");
    clearProxyEnv();
    const proxy = await startFakeProxy(() => ({ body: envelope(1, "via-env-proxy") }));
    try {
      process.env.HTTP_PROXY = `http://127.0.0.1:${proxy.port}`;
      const result = await mcpCall(
        "http://env-mcp.example.test/api/mcp/v1",
        {},
        "tools/call",
        { name: "global_search", arguments: { query: "test" } },
        { timeoutMs: 3000, label: "Zhihu" },
      );
      assert.equal(result.content[0].text, "via-env-proxy");
      assert.ok(proxy.seen.some((entry) => entry.connect === "env-mcp.example.test:80"));
    } finally {
      setActiveSearchProxy("");
      restoreEnv();
      clearProxyEnv();
      await proxy.close();
    }
  });

  await check("proxied MCP calls keep auth and timeout classification", async () => {
    setActiveSearchProxy("");
    clearProxyEnv();
    const authProxy = await startFakeProxy(() => ({ status: 401, body: "unauthorized" }));
    try {
      setActiveSearchProxy(`http://127.0.0.1:${authProxy.port}`);
      await assert.rejects(
        () => mcpCall("http://auth.example.test/api/mcp/v1", {}, "tools/call", {}, { timeoutMs: 3000, label: "Zhihu" }),
        /Zhihu MCP authentication failed \(HTTP 401\) - check the API key/,
      );
    } finally {
      setActiveSearchProxy("");
      await authProxy.close();
    }

    // A proxy that accepts CONNECT but never answers the tunnelled request.
    const stallSockets = new Set();
    const stall = net.createServer((socket) => {
      stallSockets.add(socket);
      socket.on("close", () => stallSockets.delete(socket));
      socket.on("data", () => {});
      socket.on("error", () => {});
    });
    await new Promise((resolve) => stall.listen(0, "127.0.0.1", resolve));
    try {
      setActiveSearchProxy(`http://127.0.0.1:${stall.address().port}`);
      const started = Date.now();
      await assert.rejects(
        () => mcpCall("http://stall.example.test/api/mcp/v1", {}, "tools/call", {}, { timeoutMs: 200, label: "Zhihu" }),
        /Zhihu MCP request timed out after 200ms \(timeout\)/,
      );
      assert.ok(Date.now() - started < 2000, "timeout should abort quickly");
    } finally {
      setActiveSearchProxy("");
      for (const socket of stallSockets) socket.destroy();
      await new Promise((resolve) => stall.close(resolve));
    }
  });
} finally {
  setActiveSearchProxy("");
  restoreEnv();
}

await check("parseMcpResponseText keeps SSE support", async () => {
  const sse = `event: message\ndata: ${envelope(1, "sse-ok")}\n\n`;
  assert.equal(parseMcpResponseText(sse).result.content[0].text, "sse-ok");
});

console.log(`OK: ${checks} MCP proxy checks passed`);
