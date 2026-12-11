// tools/assert-browser-guard.mjs — the T1.5 browser tier's redirect/subresource guard.
//
// The direct tier has a per-hop SSRF lookup (assert-fetch-proxy.mjs covers the proxy
// side), but a headless browser resolves URLs itself: a public page can redirect to,
// or <img src> at, a private address. lib/browser_proxy.js puts a loopback-only HTTP
// proxy in front of the browser and lib/browser_dump.js rejects every request through
// CDP Fetch, so these checks pin the parts that make that path safe.
//
// Run: node tools/assert-browser-guard.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { PassThrough } from "node:stream";
import { browserDumpDom, createCdpPipe } from "../lib/browser_dump.js";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSafeBrowserProxy } from "../lib/browser_proxy.js";
import { isAddressAllowed, isPublicAddress } from "../lib/ssrf.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, "..", "lib", name), "utf8");
let checks = 0;

// 1. The browser is never launched unguarded: the dump driver must go through the proxy.
const dump = read("browser_dump.js");
assert.match(dump, /--proxy-server=\$\{proxy\.url\}/, "browser is started with the local proxy");
assert.match(dump, /--proxy-bypass-list=<-loopback>/, "Chrome cannot bypass the proxy for loopback");
assert.match(dump, /Fetch\.requestPaused/, "every browser request is inspected");
assert.match(dump, /Fetch\.failRequest/, "rejected requests are failed closed");
assert.match(dump, /resourceType === "Document"/, "document navigations are tracked separately");
checks += 5;

// 2. A rejected document means no result at all — a blocked redirect must not yield a page.
assert.match(dump, /blocked\.document/, "a blocked document is remembered");
assert.match(dump, /!blocked\.document/, "a blocked document suppresses the returned DOM");
assert.match(dump, /!blocked\.failed/, "an inspection failure also suppresses the DOM");
checks += 3;

// 3. The proxied hop pins the address it validated instead of re-resolving the hostname.
const proxy = read("browser_proxy.js");
assert.match(proxy, /resolvePinnedAddress/, "targets are resolved once, before connecting");
assert.match(proxy, /connectDirect\(address, port/, "the socket goes to the checked address");
assert.match(proxy, /proxyMode === "direct" \? "" : proxyForTarget/, "direct mode never uses an upstream proxy");
checks += 3;

// 4. Only http(s) may be proxied, and CONNECT must carry a bare authority.
assert.match(proxy, /only http\(s\) proxy targets are allowed/, "non-http(s) targets are refused");
assert.match(proxy, /invalid CONNECT authority/, "CONNECT accepts an authority, not a path");
checks += 2;

// 5. Fake-IP ranges are honoured only when configured; private ranges stay blocked.
assert.equal(isPublicAddress("198.18.0.1", { allowedCidrs: ["198.18.0.0/15"] }), true, "configured Fake-IP IPv4 is allowed");
assert.equal(isPublicAddress("198.18.0.1", { allowedCidrs: [] }), false, "unconfigured Fake-IP IPv4 is blocked");
assert.equal(isAddressAllowed("2001:2::1", ["2001:2::/64"]), true, "configured Fake-IP IPv6 is allowed");
for (const address of ["127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "::1", "fe80::1"]) {
  assert.equal(isPublicAddress(address, { allowedCidrs: ["0.0.0.0/0", "::/0"] }), false, `${address} stays hard-blocked`);
}
checks += 8;

// 6. The proxy refuses a loopback target even when the caller would allow that range.
const server = http.createServer((_req, res) => res.end("should not be reachable"));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
let guarded;
try {
  guarded = await createSafeBrowserProxy({ allowedCidrs: ["127.0.0.0/8"], settings: {}, proxyMode: "direct" });
  const reached = await new Promise((resolve) => {
    const request = http.request({
      host: "127.0.0.1", port: guarded.url ? Number(guarded.url.split(":").pop()) : 0,
      path: `http://127.0.0.1:${port}/`, method: "GET",
    }, (response) => { response.resume(); resolve(response.statusCode); });
    request.on("error", () => resolve(null));
    request.end();
  });
  assert.equal(reached, 403, "loopback target is refused with 403");
  checks += 1;
} finally {
  await guarded?.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
}

// Exercise the real pipe transport without network access or a real browser.
assert.match(dump, /--remote-debugging-pipe/);
assert.doesNotMatch(dump, /--remote-debugging-port|--remote-allow-origins|--no-sandbox/);
checks += 2;
{
  const input = new PassThrough();
  const output = new PassThrough();
  const controller = new AbortController();
  const cdp = createCdpPipe(input, output, controller.signal);
  const sent = [];
  const events = [];
  input.on("data", (chunk) => sent.push(JSON.parse(chunk.toString().slice(0, -1))));
  cdp.on("Page.loadEventFired", (params, sessionId) => events.push({ params, sessionId }));
  const first = cdp.send("Runtime.evaluate", { expression: "1" }, "tab");
  const second = cdp.send("Page.enable");
  assert.deepEqual(sent.map(({ method, sessionId }) => [method, sessionId]), [
    ["Runtime.evaluate", "tab"], ["Page.enable", undefined],
  ]);
  const reply = Buffer.from(JSON.stringify({ id: sent[1].id, result: { text: "页面" } }) + "\0"
    + JSON.stringify({ method: "Page.loadEventFired", sessionId: "tab", params: { ready: true } }) + "\0"
    + JSON.stringify({ id: sent[0].id, result: { value: 1 } }) + "\0");
  const split = reply.indexOf(Buffer.from("页")) + 1; // UTF-8 may cross stream chunks.
  output.write(reply.subarray(0, split));
  output.write(reply.subarray(split));
  assert.deepEqual(await second, { text: "页面" });
  assert.deepEqual(await first, { value: 1 });
  assert.deepEqual(events, [{ params: { ready: true }, sessionId: "tab" }]);
  const pending = cdp.send("Page.enable");
  controller.abort(new Error("fixture canceled"));
  await assert.rejects(pending, /fixture canceled/);
  await assert.rejects(cdp.send("Page.enable"), /fixture canceled/);
  assert.equal(cdp.closed, true);
  assert.equal(input.destroyed && output.destroyed, true);
  cdp.close();
  checks += 8;
}
{
  const input = new PassThrough();
  const output = new PassThrough();
  const cdp = createCdpPipe(input, output);
  const pending = cdp.send("Page.enable");
  output.write("not valid JSON\0");
  await assert.rejects(pending, SyntaxError);
  assert.equal(cdp.closed, true);
  checks += 2;
}

// Exercise launch, a successful snapshot, failure and cleanup over real stdio.
if (process.platform !== "win32" && !/\s/u.test(process.execPath)) {
  const dir = mkdtempSync(join(tmpdir(), "dsh-browser-fixture-"));
  try {
    for (const mode of ["ok", "navigation-error"]) {
      const browser = join(dir, mode);
      const launched = join(dir, `${mode}.profile`);
      writeFileSync(browser, `#!${process.execPath}
const fs = require("node:fs");
const stdout = fs.createWriteStream(null, { fd: 4 });
const stdin = fs.createReadStream(null, { fd: 3 });
const args = process.argv.slice(2);
if (!args.includes("--remote-debugging-pipe") || args.includes("--no-sandbox")) process.exit(1);
fs.writeFileSync(${JSON.stringify(launched)}, args.find(a => a.startsWith("--user-data-dir=")).slice(16));
let buffer = "";
const send = (m) => stdout.write(JSON.stringify(m) + String.fromCharCode(0));
stdin.setEncoding("utf8");
stdin.on("data", (chunk) => {
  buffer += chunk;
  while (buffer.includes(String.fromCharCode(0))) {
    const end = buffer.indexOf(String.fromCharCode(0));
    const { id, method } = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    let result = {};
    if (method === "Target.createTarget") {
      result = { targetId: "tab" };
      send({ method: "Target.attachedToTarget", params: { sessionId: "session", targetInfo: { targetId: "tab" } } });
    } else if (method === "Page.navigate" && ${JSON.stringify(mode)} === "navigation-error") {
      result = { errorText: "synthetic navigation failure" };
    } else if (method === "Runtime.evaluate") {
      result = { result: { value: { html: "<html>fixture</html>" } } };
    }
    send({ id, result });
  }
});
`, { mode: 0o700 });
      const rendered = await browserDumpDom(browser, "https://example.test/", { timeoutMs: 5000, proxyMode: "direct" });
      assert.equal(rendered, mode === "ok" ? "<html>fixture</html>" : null);
      assert.equal(existsSync(readFileSync(launched, "utf8")), false, "profile removed after browser exit");
      checks += 2;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`OK: ${checks} browser-guard checks passed`);
