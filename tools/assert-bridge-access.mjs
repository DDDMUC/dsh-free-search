// Bridge Host fence (#84): loopback, trusted hosts, public URL, bind address. No network.
// Node >= 20: node tools/assert-bridge-access.mjs
import assert from "node:assert/strict";
import fs from "node:fs";

const { isBridgeRequestAllowed, advertisedHostOf, bridgeAuthRejection } = await import("../lib/index.js");
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log(`  ok  ${name}`); };

const request = ({ host, remote = "127.0.0.1", local = "127.0.0.1", origin, site }) => ({
  headers: {
    host,
    ...(origin === undefined ? {} : { origin }),
    ...(site === undefined ? {} : { "sec-fetch-site": site }),
  },
  socket: { remoteAddress: remote, localAddress: local },
});
const trust = (hosts = [], publicHost = "") => ({ hosts, publicHost });

check("loopback peer + loopback Host is allowed", () => {
  assert.equal(isBridgeRequestAllowed(request({ host: "127.0.0.1:3080" }), trust()), true);
  assert.equal(isBridgeRequestAllowed(request({ host: "localhost:3080" }), trust()), true);
  assert.equal(isBridgeRequestAllowed(request({ host: "[::1]:3080", remote: "::1", local: "::1" }), trust()), true);
});

check("any 127/8 address counts as loopback", () => {
  assert.equal(isBridgeRequestAllowed(request({ host: "127.0.0.2:3080", remote: "127.0.0.2" }), trust()), true);
});

check("a loopback Host reached from a remote peer is refused", () => {
  assert.equal(isBridgeRequestAllowed(request({ host: "127.0.0.1:3080", remote: "203.0.113.9" }), trust()), false);
});

check("a declared trusted host is allowed without a port", () => {
  assert.equal(
    isBridgeRequestAllowed(request({ host: "harness.example.com", remote: "203.0.113.9" }), trust(["harness.example.com"])),
    true
  );
  assert.equal(
    isBridgeRequestAllowed(request({ host: "harness.example.com:443", remote: "203.0.113.9" }), trust(["harness.example.com"])),
    true
  );
});

check("a trusted host with an explicit port matches that port only", () => {
  const rule = trust(["harness.example.com:8443"]);
  assert.equal(isBridgeRequestAllowed(request({ host: "harness.example.com:8443", remote: "203.0.113.9" }), rule), true);
  assert.equal(isBridgeRequestAllowed(request({ host: "harness.example.com", remote: "203.0.113.9" }), rule), false);
  assert.equal(isBridgeRequestAllowed(request({ host: "harness.example.com:443", remote: "203.0.113.9" }), rule), false);
});

check("a configured public URL is allowed", () => {
  assert.equal(
    isBridgeRequestAllowed(request({ host: "dsh.example.com", remote: "203.0.113.9" }), trust([], "dsh.example.com")),
    true
  );
});

check("the advertised Web runtime URL supplies the Desktop public host", () => {
  // #214: DSH Desktop has no webStartup; webApp.getAdvertisedUrl() is publicUrl.
  const host = advertisedHostOf({ getAdvertisedUrl: () => "https://dsh.example.com/ui/" });
  assert.equal(host, "dsh.example.com");
  assert.equal(
    isBridgeRequestAllowed(request({ host: "dsh.example.com", remote: "203.0.113.9" }), trust([], host)),
    true,
  );
  assert.equal(advertisedHostOf({ getAdvertisedUrl: () => "" }), "");
  assert.equal(advertisedHostOf({ getAdvertisedUrl: () => "not a url" }), "");
  assert.equal(advertisedHostOf(undefined), "");
});

check("Desktop host trust falls back to webApp, not webStartup only", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /ctx\.inject\(\["webApp"\]/);
  assert.match(index, /advertisedHostOf\(sctx\.get\("webApp"\)\)/);
  assert.match(index, /if \(bridgeTrust\.publicHost\) return;/);
});

check("Desktop host trust also takes the connection service's trusted hosts", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /ctx\.inject\(\["connection"\]/);
  assert.match(index, /rememberTrustedHosts\(sctx\.get\("connection"\)\?\.trustedHosts\)/);
  assert.match(index, /trust\.hosts = \[\.\.\.new Set\(\[\.\.\.trust\.hosts, \.\.\.entries\]\)\]/);
});

check("a Host equal to the bind address is allowed", () => {
  assert.equal(
    isBridgeRequestAllowed(request({ host: "192.168.1.5:3080", local: "192.168.1.5", remote: "192.168.1.20" }), trust()),
    true
  );
});

check("an unknown Host is refused", () => {
  assert.equal(isBridgeRequestAllowed(request({ host: "evil.example.com", remote: "203.0.113.9" }), trust()), false);
});

check("cross-site requests are refused even on loopback", () => {
  assert.equal(isBridgeRequestAllowed(request({ host: "127.0.0.1:3080", site: "cross-site" }), trust()), false);
});

check("a foreign Origin is refused", () => {
  assert.equal(
    isBridgeRequestAllowed(request({ host: "127.0.0.1:3080", origin: "https://evil.example.com" }), trust()),
    false
  );
  assert.equal(
    isBridgeRequestAllowed(request({ host: "127.0.0.1:3080", origin: "http://127.0.0.1:3080" }), trust()),
    true
  );
});

check("hostnames compare case-insensitively", () => {
  assert.equal(
    isBridgeRequestAllowed(request({ host: "HARNESS.example.com", remote: "203.0.113.9" }), trust(["harness.example.com"])),
    true
  );
});

check("the bridge delegates authentication to the host connection service", () => {
  const req = request({ host: "172.25.0.3:3080", remote: "172.25.0.1", local: "172.25.0.3" });
  assert.equal(bridgeAuthRejection(req, undefined), 503);
  assert.equal(bridgeAuthRejection(req, {}), 503);
  assert.equal(bridgeAuthRejection(req, { requestRejection: () => 401 }), 401);
  assert.equal(bridgeAuthRejection(req, { requestRejection: () => 403 }), 403);
  assert.equal(bridgeAuthRejection(req, { requestRejection: () => undefined }), undefined);
  assert.equal(bridgeAuthRejection(req, { requestRejection: () => { throw new Error("boom"); } }), 503);
  assert.equal(bridgeAuthRejection(req, { admit: () => ({ peer: { id: "p" } }) }), undefined);
  assert.equal(bridgeAuthRejection(req, { admit: () => ({ rejection: 401 }) }), 401);
  assert.equal(bridgeAuthRejection(req, { admit: () => ({ rejection: 403 }) }), 403);
  assert.equal(bridgeAuthRejection(req, { admit: () => ({ unexpected: true }) }), 503);
  assert.equal(bridgeAuthRejection(req, { admit: () => { throw new Error("boom"); } }), 503);
});

check("every bridge handler runs the host-auth guard first", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /bridgeAuthRejection\(req, connection\(\)\)/);
  assert.match(index, /connectionContext\.get\("connection"\)/);
  assert.match(index, /ctx\.inject\(\["connection:authentication"\]/);
  assert.match(index, /ctx\.inject\(\["connection\.authentication"\]/);
  assert.match(index, /const rejection = bridgeAuthRejection/);
  assert.equal((index.match(/if \(!guard\(req, res\)\) return;/g) ?? []).length >= 10, true);
});

check("the settings client resolves bridge URLs against document.baseURI", () => {
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(client, /new URL\(`\$\{BRIDGE_PATH\}\/\$\{endpoint\}`, document\.baseURI\)/);
  assert.doesNotMatch(client, /fetch\(`\/api\/dsh-free-search-settings/);
  assert.doesNotMatch(client, /BRIDGE_PREFIX/);
  assert.equal((client.match(/fetch\(bridgeUrl\(/g) ?? []).length >= 8, true);
  assert.match(client, /async function bridgeRead/);
});

console.log(`OK: ${checks} bridge access checks passed`);
