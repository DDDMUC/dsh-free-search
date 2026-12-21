// Unified outbound network policy: URL guard, safe lookup, proxy preflight and
// redirect-hop checks live in lib/net_guard.js; every user-URL fetch path must
// go through it (web_fetch direct/browser, scholar PDF, research, parallel_fetch).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createNetGuard } from "../lib/net_guard.js";
import { httpsGetFollow } from "../lib/fetch_provider.js";

const root = new URL("..", import.meta.url);
let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const publicResolve = async () => [{ address: "93.184.216.34", family: 4 }];

await check("createNetGuard centralizes URL validation, fake-ip allow-list and host checks", async () => {
  const guard = createNetGuard({ allowedCidrs: [], resolve: publicResolve });
  assert.equal((await guard.assertUrl("https://example.com/a?b=1")).hostname, "example.com");
  await assert.rejects(() => guard.assertUrl("http://127.0.0.1/"), /private address|SSRF blocked/);
  await assert.rejects(() => guard.assertUrl("ftp://example.com/"), /only http/);
  await assert.rejects(() => guard.assertUrl("https://user:pass@example.com/"), /credentials/);
  await assert.rejects(() => guard.checkHost("127.0.0.1"), /private address|SSRF blocked/);
  const addresses = await guard.checkHost("93.184.216.34");
  assert.equal(addresses[0].address, "93.184.216.34");

  const fakeLookup = async () => [{ address: "198.18.0.44", family: 4 }];
  const blocked = createNetGuard({ allowedCidrs: [], resolve: fakeLookup });
  await assert.rejects(() => blocked.assertUrl("https://docs.example.test/"), /SSRF blocked/);
  const allowed = createNetGuard({ allowedCidrs: ["198.18.0.0/15"], resolve: fakeLookup });
  assert.equal((await allowed.assertUrl("https://docs.example.test/")).hostname, "docs.example.test");
});

await check("proxy routes validate the host before opening a tunnel", async () => {
  const fakeAgent = { kind: "fake-proxy-agent" };
  const guard = createNetGuard({ allowedCidrs: [], proxyFor: () => fakeAgent });
  const routed = await guard.route("https://93.184.216.34/paper.pdf");
  assert.equal(routed.agent, fakeAgent);
  assert.equal(routed.host, "93.184.216.34");
  assert.equal(typeof routed.lookup, "function");
  await assert.rejects(() => guard.route("https://127.0.0.1/secret"), /private address|SSRF blocked/);
  await assert.rejects(() => guard.route("file:///etc/passwd"), /only http/);
});

await check("httpsGetFollow re-validates every redirect hop through the guard", async () => {
  const guard = createNetGuard({ allowedCidrs: [] });
  const requests = [];
  const fakeTransport = {
    request(options, callback) {
      requests.push(options);
      const req = new EventEmitter();
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = 302;
        res.headers = { location: "http://127.0.0.1/secret" };
        res.resume = () => {};
        res.complete = true;
        callback(res);
      };
      req.destroy = () => {};
      return req;
    },
  };
  await assert.rejects(
    () => httpsGetFollow("http://93.184.216.34/start", { guard, timeoutMs: 500 }, fakeTransport),
    /private address|SSRF blocked/
  );
  assert.equal(requests.length, 1, "the redirect target must be rejected before a second request");

  const fileRequests = [];
  const fileTransport = {
    request(options, callback) {
      fileRequests.push(options);
      const req = new EventEmitter();
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = 302;
        res.headers = { location: "file:///etc/passwd" };
        res.resume = () => {};
        res.complete = true;
        callback(res);
      };
      req.destroy = () => {};
      return req;
    },
  };
  await assert.rejects(
    () => httpsGetFollow("http://93.184.216.34/start", { guard, timeoutMs: 500 }, fileTransport),
    /only http/
  );
  assert.equal(fileRequests.length, 1);
});

await check("all user-URL fetch paths use the shared guard", async () => {
  const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");
  const netGuard = read("lib/net_guard.js");
  assert.match(netGuard, /assertPublicUrl/);
  assert.match(netGuard, /makeSafeLookup/);
  assert.match(netGuard, /isPublicAddress/);
  assert.match(netGuard, /agentForUrl/);

  const provider = read("lib/fetch_provider.js");
  assert.match(provider, /createNetGuard/);
  assert.match(provider, /guard: netGuard/);

  const browser = read("lib/browser_guard.js");
  assert.match(browser, /createNetGuard/);
  assert.equal(/makeSafeLookup\s*\(/.test(browser), false, "browser_guard must not roll its own lookup");

  const scholar = read("lib/scholar_fulltext.js");
  assert.match(scholar, /createNetGuard/);
  assert.match(scholar, /guard\.route\(/);
  assert.equal(/makeSafeLookup\s*\(/.test(scholar), false, "scholar_fulltext must not roll its own lookup");

  const research = read("lib/research.js");
  assert.match(research, /createNetGuard/);
  assert.match(research, /guard\.assertUrl\(/);

  const parallel = read("lib/parallel_fetch_tool.js");
  assert.match(parallel, /createNetGuard/);
  assert.match(parallel, /guard\.assertUrl\(/);

  const index = read("lib/index.js");
  assert.match(index, /registerResearchTool\(ctx, \{[\s\S]{0,600}allowedCidrs: \(\) => current\(\)\.allowFakeIpCidrs/);

  for (const rel of ["lib/fetch_provider.js", "lib/browser_guard.js", "lib/scholar_fulltext.js", "lib/research.js", "lib/parallel_fetch_tool.js"]) {
    const source = read(rel);
    assert.equal(/from "\.\/ssrf\.js"/.test(source), false, `${rel} must import the policy from net_guard.js, not ssrf.js directly`);
  }
});

await check("security matrix documentation covers paths and trust boundaries", async () => {
  const doc = fs.readFileSync(new URL("docs/security.md", root), "utf8");
  for (const term of ["net_guard.js", "web_fetch", "browser", "scholar_fulltext", "research", "parallel_fetch", "extension"]) {
    assert.match(doc, new RegExp(term, "i"), `security matrix must mention ${term}`);
  }
  assert.match(doc, /DNS rebinding|rebinding/i);
});

console.log(`OK: ${checks} security matrix checks passed`);
