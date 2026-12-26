// P0 regression: short-TTL DNS cache, in-flight singleflight deduplication,
// and per-caller allowedCidrs isolation inside lib/ssrf.js & lib/net_guard.js.
import assert from "node:assert/strict";
import dns from "node:dns";
import { assertPublicUrl, clearDnsCache, makeSafeLookup } from "../lib/ssrf.js";
import { createNetGuard } from "../lib/net_guard.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const origLookup = dns.promises.lookup;

try {
  await check("assertPublicUrl caches DNS results and deduplicates concurrent lookups", async () => {
    clearDnsCache();
    let calls = 0;
    dns.promises.lookup = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 25));
      return [{ address: "93.184.216.34", family: 4 }];
    };

    const [a, b] = await Promise.all([
      assertPublicUrl("https://cache-test.example/1"),
      assertPublicUrl("https://cache-test.example/2"),
    ]);
    assert.equal(a.hostname, "cache-test.example");
    assert.equal(b.hostname, "cache-test.example");
    assert.equal(calls, 1, "concurrent calls must coalesce via singleflight");

    await assertPublicUrl("https://cache-test.example/3");
    assert.equal(calls, 1, "subsequent call within TTL must hit DNS cache");
  });

  await check("DNS cache stores raw addresses only so allowedCidrs stay isolated", async () => {
    clearDnsCache();
    let calls = 0;
    dns.promises.lookup = async () => {
      calls++;
      return [{ address: "198.18.0.44", family: 4 }];
    };

    await assertPublicUrl("https://fakeip.example/", { allowedCidrs: ["198.18.0.0/15"] });
    await assert.rejects(() => assertPublicUrl("https://fakeip.example/"), /SSRF blocked/);
    assert.equal(calls, 1, "policy verdict must be recomputed from cached address list");
  });

  await check("makeSafeLookup shares cache and honors cacheTtlMs=0 bypass", async () => {
    clearDnsCache();
    let calls = 0;
    dns.promises.lookup = async () => {
      calls++;
      return [{ address: "93.184.216.34", family: 4 }];
    };

    const lookup = makeSafeLookup();
    await new Promise((resolve, reject) => lookup("safe.example", { all: true }, (e, list) => (e ? reject(e) : resolve(list))));
    await new Promise((resolve, reject) => lookup("safe.example", { all: true }, (e, list) => (e ? reject(e) : resolve(list))));
    assert.equal(calls, 1, "makeSafeLookup must reuse cached addresses");

    const uncached = makeSafeLookup([], { cacheTtlMs: 0 });
    await new Promise((resolve, reject) => uncached("safe.example", { all: true }, (e, list) => (e ? reject(e) : resolve(list))));
    assert.equal(calls, 2, "cacheTtlMs=0 must bypass DNS cache");
  });

  await check("transient DNS errors are never cached", async () => {
    clearDnsCache();
    let calls = 0;
    dns.promises.lookup = async () => {
      calls++;
      if (calls === 1) throw new Error("EAI_AGAIN");
      return [{ address: "93.184.216.34", family: 4 }];
    };

    await assert.rejects(() => assertPublicUrl("https://flaky.example/"), /cannot resolve/);
    const ok = await assertPublicUrl("https://flaky.example/");
    assert.equal(ok.hostname, "flaky.example");
    assert.equal(calls, 2);
  });

  await check("createNetGuard does not issue a duplicate DNS lookup when proxied with default resolver", async () => {
    clearDnsCache();
    let calls = 0;
    dns.promises.lookup = async () => {
      calls++;
      return [{ address: "93.184.216.34", family: 4 }];
    };
    const guard = createNetGuard({
      proxyFor: () => ({ fakeAgent: true }),
      dnsCacheTtlMs: 0,
    });
    const routed = await guard.route("https://proxied.example/path");
    assert.ok(routed.agent);
    assert.equal(calls, 1, "route() must not call real DNS twice when default resolver is used");
  });
} finally {
  dns.promises.lookup = origLookup;
  clearDnsCache();
}

console.log(`OK: ${checks} DNS cache checks passed`);
