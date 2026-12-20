// Security regressions for I#231 and I#232:
//   - scholar_fulltext must pin DNS via makeSafeLookup when downloading PDFs
//   - the headless browser tier must go through a guard proxy that blocks private targets
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";

const root = new URL("..", import.meta.url);
const { downloadBinary } = await import(new URL("lib/scholar_fulltext.js", root));
const { createBrowserGuardProxy, browserGuardProxyArgs } = await import(new URL("lib/browser_guard.js", root));
const { looksLikeBrowserErrorPage } = await import(new URL("lib/fetch_provider.js", root));

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const provider = fs.readFileSync(new URL("lib/fetch_provider.js", root), "utf8");
const scholar = fs.readFileSync(new URL("lib/scholar_fulltext.js", root), "utf8");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

// ---------- I#231 ----------
await check("scholar_fulltext downloadBinary passes the safe lookup to the connection", async () => {
  assert.match(scholar, /import \{ assertPublicUrl, makeSafeLookup \} from "\.\/ssrf\.js"/);
  assert.match(scholar, /const lookup = makeSafeLookup\(\[\]\)/);
  assert.match(scholar, /\.\.\.\(agent \? \{ agent \} : \{ lookup \}\)/);

  const originalGet = http.get;
  const proxyEnv = {};
  for (const key of ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]) {
    proxyEnv[key] = process.env[key];
    delete process.env[key];
  }
  let captured = null;
  try {
    http.get = (options, callback) => {
      captured = options;
      const req = new EventEmitter();
      req.setTimeout = () => {};
      req.destroy = () => {};
      process.nextTick(() => {
        const res = new EventEmitter();
        res.statusCode = 200;
        res.headers = {};
        callback(res);
        res.emit("data", Buffer.from("%PDF-1.4\n"));
        res.emit("end");
      });
      return req;
    };
    const buf = await downloadBinary("http://93.184.216.34/paper.pdf");
    assert.equal(buf.toString(), "%PDF-1.4\n");
    assert.ok(captured, "http.get must be called");
    assert.equal(typeof captured.lookup, "function", "the guarded lookup must be given to transport.get");
    const lookupError = await new Promise((resolve) => {
      captured.lookup("127.0.0.1", { all: true }, (error) => resolve(error));
    });
    assert.match(String(lookupError?.message ?? ""), /SSRF blocked|private address/, "the lookup rejects private addresses");
  } finally {
    http.get = originalGet;
    for (const [key, value] of Object.entries(proxyEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

// ---------- I#232 ----------
await check("browser tier wires the guard proxy and rejects browser error pages", async () => {
  assert.match(provider, /import \{ createBrowserGuardProxy, browserGuardProxyArgs \} from "\.\/browser_guard\.js"/);
  const start = provider.indexOf("async function browserDumpDom");
  const end = provider.indexOf("// #88：", start);
  const block = provider.slice(start, end > start ? end : start + 5000);
  assert.match(block, /createBrowserGuardProxy\(\{ allowedCidrs, proxyMode \}\)/);
  assert.match(block, /\.\.\.browserGuardProxyArgs\(guard\.url\)/);
  assert.match(block, /closeGuard\(\)/);
  assert.ok(!/--no-proxy-server/.test(block), "browser args must not bypass the guard proxy");
  assert.match(provider, /allowedCidrs: allowed/);
  assert.match(provider, /!looksLikeBrowserErrorPage\(html\)/);

  const args = browserGuardProxyArgs("http://127.0.0.1:9999");
  assert.deepEqual(args, [
    "--proxy-server=http://127.0.0.1:9999",
    "--proxy-bypass-list=<-loopback>",
  ]);
  assert.equal(
    looksLikeBrowserErrorPage('<html><body id="main-frame-error"><span>ERR_TUNNEL_CONNECTION_FAILED</span></body></html>'),
    true
  );
  assert.equal(looksLikeBrowserErrorPage("<html><body>ERR_CONNECTION_REFUSED is mentioned in a blog post</body></html>"), false);
  assert.equal(looksLikeBrowserErrorPage("<html><body><p>normal article about errors</p></body></html>"), false);
});

await check("the guard proxy blocks loopback, private literals and CONNECT to them", async () => {
  let canaryHits = 0;
  const canary = http.createServer((req, res) => {
    canaryHits += 1;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("CANARY-SECRET");
  });
  await new Promise((resolve) => canary.listen(0, "127.0.0.1", resolve));
  const canaryPort = canary.address().port;
  const guard = await createBrowserGuardProxy({ allowedCidrs: [], proxyMode: "direct" });
  try {
    const proxyGet = (targetUrl) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: guard.port,
            path: targetUrl,
            method: "GET",
            headers: { host: new URL(targetUrl).host },
            agent: false,
          },
          (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode));
          }
        );
        req.on("error", reject);
        req.end();
      });

    for (const target of [
      `http://127.0.0.1:${canaryPort}/secret`,
      `http://localhost:${canaryPort}/secret`,
      `http://[::1]:${canaryPort}/secret`,
      "http://10.0.0.1/secret",
      "http://169.254.169.254/latest/meta-data/",
    ]) {
      assert.equal(await proxyGet(target), 403, `must block ${target}`);
    }
    assert.equal(canaryHits, 0, "the canary must never be reached");

    const connectReply = (authority) =>
      new Promise((resolve, reject) => {
        const socket = net.connect(guard.port, "127.0.0.1");
        let data = "";
        socket.on("connect", () => {
          socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
        });
        socket.on("data", (chunk) => {
          data += chunk.toString("utf8");
          if (data.includes("\r\n\r\n")) socket.destroy();
        });
        socket.on("close", () => resolve(data.split("\r\n")[0]));
        socket.on("error", reject);
        socket.setTimeout(5000, () => {
          socket.destroy();
          reject(new Error("connect test timeout"));
        });
      });
    assert.match(await connectReply(`127.0.0.1:${canaryPort}`), /^HTTP\/1\.1 403/);
    assert.match(await connectReply(`localhost:${canaryPort}`), /^HTTP\/1\.1 403/);
    assert.equal(canaryHits, 0, "CONNECT to loopback must be rejected before any socket is opened");

    const relative = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port: guard.port, path: "/not-a-proxy-url", method: "GET", agent: false },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        }
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(relative, 400, "origin-form proxy requests are rejected");
  } finally {
    guard.close();
    await new Promise((resolve) => canary.close(resolve));
  }
});

// ---------- I#230 ----------
await check("external engine key status uses declared requiresKey names", async () => {
  const at = client.indexOf("const hasConfiguredKey = (id) => {");
  assert.ok(at > 0, "hasConfiguredKey is missing");
  const block = client.slice(at, at + 1100);
  assert.match(block, /externalEngines\.find\(\(engine\) => engine\.id === id\)/);
  assert.match(block, /RequiredNames|requiredNames/);
  assert.match(block, /requiredNames\.every\(\(name\) => extensions\.keysConfigured\?\.\[name\] === true\)/);
  assert.match(block, /CONFIGURED_KEY_ID\[id\] \?\? id/, "built-in mapping stays as fallback");
});

console.log(`OK: ${checks} SSRF hardening checks passed`);
