// Tavily HTTP 432 ("exceeds your plan's set usage limit") must count as quota,
// cool only the key that failed, and retry the same engine with the next key
// before falling back to another engine. Also guards the per-engine retry count.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dshHome = mkdtempSync(join(tmpdir(), "dsh-free-search-key-failover-"));
process.env.DSH_HOME = dshHome;
for (const name of ["TAVILY_API_KEY", "EXA_API_KEY"]) delete process.env[name];
process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";
const originalFetch = globalThis.fetch;

try {
  const { apply, ALL_ENGINES, classifyFailure, engineCooldowns } = await import("../lib/index.js");
  const { keyCooldownId } = await import("../lib/cooldown.js");
  const { cooldownDelayFor } = await import("../lib/cooldown.js");
  const { snapshot: activitySnapshot } = await import("../lib/activity.js");
  let checks = 0;
  const check = (name, fn) => {
    fn();
    checks++;
    console.log(`  ok  ${name}`);
  };
  const reply = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  });
  const body432 = {
    detail: {
      error: "This request exceeds your plan's set usage limit. Please upgrade your plan or contact support@tavily.com",
    },
  };
  const tavilyBody = { results: [{ url: "https://example.com/a", title: "Example A", content: "alpha" }] };
  const keys = ["tvly-dead-key", "tvly-fresh-one", "tvly-fresh-two"];
  const deadId = keyCooldownId("TAVILY_API_KEY", keys[0]);
  const calls = [];

  // Stub fetch for every Tavily request and record which bearer key was sent.
  const stubTavily = (handler) => {
    globalThis.fetch = async (url, options = {}) => {
      const host = new URL(String(url)).hostname;
      // apply() starts a background region lookup; it is not a search request.
      if (/cloudflare\.com|ip\.sb|ipinfo\.io/.test(host)) return reply(500, "");
      assert.equal(host, "api.tavily.com", `unexpected host ${host}`);
      assert.match(String(url), /\/search$/, "only the keyed search endpoint is expected (authOnly)");
      const auth = String(options.headers?.authorization ?? "");
      const key = auth.replace(/^Bearer\s+/i, "");
      calls.push(key);
      return handler(key);
    };
  };

  const makeProvider = (config = {}) => {
    engineCooldowns.clear();
    let provider;
    const warnings = [];
    apply(
      {
        logger: { info() {}, warn: (message) => warnings.push(String(message)) },
        get() {
          return undefined;
        },
        inject() {},
        web: {
          searchProviderId: "custom-search",
          fetchProviderId: "custom-fetch",
          registerSearchProvider(value) {
            provider = value;
          },
          registerFetchProvider() {},
        },
      },
      { cache: false, fallbackOn: [], ...config },
    );
    provider.warnings = warnings;
    return provider;
  };
  const onlyTavily = (keyText, config = {}) =>
    makeProvider({
      provider: "tavily",
      tavilyApiKey: keyText,
      engineAccessPolicy: { tavily: "authOnly" },
      disabledEngines: ALL_ENGINES.filter((id) => id !== "tavily"),
      ...config,
    });

  check("HTTP 432 plan usage limit classifies as quota (not unknown)", () => {
    const failure = classifyFailure(
      new Error('Tavily API error (HTTP 432): {"detail":{"error":"This request exceeds your plan\'s set usage limit."}}')
    );
    assert.equal(failure.class, "quota");
    assert.ok(cooldownDelayFor(failure.class, failure.message) > 0, "quota must get a real cooldown");
  });

  // 1) The first key is exhausted. The same request must try the second key and
  // return Tavily results — not fall through to another engine.
  calls.length = 0;
  stubTavily((key) => (key === keys[0] ? reply(432, body432) : reply(200, tavilyBody)));
  let provider = onlyTavily(keys.join("\n"));
  let result = await provider.search({ query: "first query" });
  check("432 cools key #1 and retries Tavily with key #2 in the same request", () => {
    assert.deepEqual(calls, [keys[0], keys[1]]);
    assert.equal(result.provider, "tavily");
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].url, "https://example.com/a");
    assert.match(provider.warnings.join("\n"), /tavily retrying with the next API key/);
    const latest = activitySnapshot("").latest;
    assert.equal(latest.engines[0].id, "tavily");
    assert.equal(latest.engines[0].status, "failed");
    assert.equal(latest.engines[0].failureClass, "quota", "the activity panel must label 432 as quota");
    assert.equal(latest.engines[1].status, "ok");
  });
  check("only the spent key is cooled, as quota, and the cooldown is persisted", () => {
    assert.equal(engineCooldowns.isCooling(deadId), true);
    assert.ok(engineCooldowns.remaining(deadId) > 0);
    const entry = engineCooldowns.snapshot().find((item) => item.id === deadId);
    assert.equal(entry?.cls, "quota");
    assert.equal(engineCooldowns.isCooling("tavily"), false, "the engine must stay usable while keys remain");
    const state = JSON.parse(readFileSync(join(dshHome, "free-search-cooldowns.json"), "utf8"));
    assert.ok(state.entries.some((item) => item.id === deadId && item.cls === "quota"));
  });

  // 2) Subsequent requests keep cycling the usable keys and never revisit the
  // cooling key (ring was at key #3 after the first request).
  stubTavily(() => reply(200, tavilyBody));
  result = await provider.search({ query: "second query" });
  check("the next request uses key #3", () => {
    assert.deepEqual(calls.slice(2), [keys[2]]);
    assert.equal(result.provider, "tavily");
  });
  await provider.search({ query: "third query" });
  check("the following request skips the cooled key #1 and uses key #2 again", () => {
    assert.deepEqual(calls.slice(3), [keys[1]]);
  });

  // 3) When every key is spent, all three are cooled, the engine cools, and a
  // later request does not send another request to the provider.
  calls.length = 0;
  stubTavily(() => reply(432, body432));
  provider = onlyTavily(keys.join("\n"));
  await assert.rejects(provider.search({ query: "all keys spent" }), /HTTP 432/);
  const callsAfterAllSpent = calls.length;
  check("all keys are tried once each and then cooled", () => {
    assert.deepEqual(calls, keys);
    for (const key of keys) assert.equal(engineCooldowns.isCooling(keyCooldownId("TAVILY_API_KEY", key)), true);
    assert.equal(engineCooldowns.isCooling("tavily"), true);
  });
  await assert.rejects(provider.search({ query: "after all keys spent" }), /all search engines are unavailable/);
  check("a cooling engine is not called again while its keys are remembered as spent", () => {
    assert.equal(calls.length, callsAfterAllSpent);
  });

  // 4) The multi/free_search_test path (attemptWithKeyRotation) gets the same
  // per-key behaviour: fail over to key #2 and cool key #1 rather than retrying
  // the first key three times.
  calls.length = 0;
  stubTavily((key) => (key === keys[0] ? reply(432, body432) : reply(200, tavilyBody)));
  provider = makeProvider({
    provider: "multi",
    tavilyApiKey: keys.join("\n"),
    engineAccessPolicy: { tavily: "authOnly" },
    disabledEngines: ALL_ENGINES.filter((id) => id !== "tavily"),
    enPool: ["tavily"],
  });
  result = await provider.search({ query: "multi mode query" });
  check("multi mode rotates to key #2 after 432 and cools key #1", () => {
    assert.deepEqual(calls, [keys[0], keys[1]]);
    assert.equal(result.sources.length, 1);
    assert.equal(engineCooldowns.isCooling(deadId), true);
  });

  // 5) Turning the switch off restores the legacy path for quota failures: one
  // key is attempted, no per-key cooldown is recorded, and the engine itself
  // takes the normal quota rest before the fallback chain moves on.
  calls.length = 0;
  stubTavily(() => reply(432, body432));
  provider = onlyTavily(keys.join("\n"), { quotaKeyFailover: false });
  await assert.rejects(provider.search({ query: "failover switch off" }), /HTTP 432/);
  check("quotaKeyFailover:false disables same-request key rotation", () => {
    assert.deepEqual(calls, [keys[0]]);
    assert.equal(engineCooldowns.isCooling(deadId), false, "no per-key cooldown when the switch is off");
    assert.equal(engineCooldowns.isCooling("tavily"), true, "the engine takes the normal quota rest");
  });

  const client = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  const server = readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  check("the server config exposes quotaKeyFailover (default on)", () => {
    assert.match(server, /quotaKeyFailover: z\.boolean\(\)\.default\(true\)\.volatile\(\)/);
    assert.match(server, /quotaKeyFailoverEnabled = \(\) => current\(\)\.quotaKeyFailover !== false/);
  });
  check("the settings page exposes and persists the failover switch", () => {
    assert.match(client, /const \[quotaKeyFailover, setQuotaKeyFailover\] = react\.useState\(true\)/);
    assert.match(client, /setQuotaKeyFailover\(v\.quotaKeyFailover !== false\)/);
    assert.match(client, /path: \["quotaKeyFailover"\], value: quotaKeyFailover !== false/);
    assert.match(client, /className: "dshfs-switch dshfs-switchLg"/);
    assert.match(client, /children: sx\.keyFailoverTitle/);
    assert.match(client, /children: \(quotaKeyFailover \? sx\.keyFailoverStateOn : sx\.keyFailoverStateOff\) \+ \(\(quotaKeyFailover !== false\) !== failoverSaved \? " · " \+ t\.unsaved : ""\)/);
    assert.match(client, /id: "dshfs-keyfailover-switch"/);
    assert.match(client, /"aria-controls": "dshfs-anchor-keyfailover"/);
    assert.match(client, /children: sx\.overviewJumpLabel \+ " →"/);
  });

  check("retry count comes from the engine's own key ring, not the global longest ring", () => {
    const source = readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
    assert.equal(source.includes("maxKeyRingLength"), false);
    assert.match(source, /const keyRingLengthFor = \(engine\) => \{/);
    assert.match(source, /const keys = keyRingLengthFor\(engine\);/);
    assert.match(
      source,
      /if \(keyStillUsable && isKeyRotationCandidate\(error\)\) \{[\s\S]{0,500}chain\.splice\(qi \+ 1, 0, engine\);[\s\S]{0,80}continue;/,
      "the main search loop must retry the same engine while its key ring has usable keys",
    );
  });

  console.log(`OK: ${checks} Tavily quota failover checks passed`);
} finally {
  globalThis.fetch = originalFetch;
}
