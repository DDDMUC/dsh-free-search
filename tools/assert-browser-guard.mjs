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
import { readFileSync } from "node:fs";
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

console.log(`OK: ${checks} browser-guard checks passed`);
