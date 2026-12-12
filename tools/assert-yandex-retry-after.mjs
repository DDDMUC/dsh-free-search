// Yandex 429: the Retry-After hint must come from the response, never be
// invented, and a per-second rate quota must not be charged as a spent quota.
import assert from "node:assert/strict";
import { classifyFailure } from "../lib/index.js";
import { cooldownDelayFor, DEFAULT_QUOTA_COOLDOWN_MS, SHORT_COOLDOWN_MS } from "../lib/cooldown.js";
import { searchYandex } from "../lib/engines/yandex.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const realFetch = globalThis.fetch;
const PER_SECOND = JSON.stringify({
  message: "search-api.webSearchRequestsPerSecond.rate rate quota limit exceed: allowed 1 requests",
});
const MONTHLY = JSON.stringify({ message: "quota exceeded" });

/** Run the engine against one fake response and return the error message it throws. */
async function messageFor(status, headers, detail) {
  const response = { ok: false, status, text: async () => detail };
  if (headers !== undefined) response.headers = new Headers(headers);
  globalThis.fetch = async () => response;
  try {
    await searchYandex("q", 3, "y-key", "folder");
  } catch (error) {
    return error.message;
  } finally {
    globalThis.fetch = realFetch;
  }
  throw new Error("searchYandex resolved on a non-OK response");
}

await check("a per-second 429 with Retry-After: 1 is a transient 5 s retry", async () => {
  const message = await messageFor(429, { "retry-after": "1" }, PER_SECOND);
  assert.match(message, /retry-after: 1s/);
  const failure = classifyFailure(new Error(message));
  assert.equal(failure.class, "transient");
  assert.equal(failure.rateLimited, true);
  assert.equal(cooldownDelayFor("transient", message), 5_000);
});

await check("a per-second 429 without the header invents no hint", async () => {
  const message = await messageFor(429, undefined, PER_SECOND);
  assert.doesNotMatch(message, /retry[- ]?after/i);
  assert.equal(classifyFailure(new Error(message)).class, "transient");
  // No reset to honour: the callers fall back to the 60 s short cooldown.
  assert.equal(cooldownDelayFor("transient", message), null);
  assert.equal(SHORT_COOLDOWN_MS, 60_000);
});

await check("a plain quota 429 keeps the 45-minute cooldown", async () => {
  const message = await messageFor(429, undefined, MONTHLY);
  assert.doesNotMatch(message, /retry[- ]?after/i);
  assert.equal(classifyFailure(new Error(message)).class, "quota");
  assert.equal(cooldownDelayFor("quota", message), DEFAULT_QUOTA_COOLDOWN_MS);
  assert.equal(DEFAULT_QUOTA_COOLDOWN_MS, 45 * 60_000);
});

await check("only a 429 carries the hint", async () => {
  const message = await messageFor(500, { "retry-after": "1" }, "upstream boom");
  assert.doesNotMatch(message, /retry[- ]?after/i);
  assert.match(message, /HTTP 500/);
  assert.equal(classifyFailure(new Error(message)).class, "transient");
});

await check("an HTTP-date Retry-After is forwarded but not parsed as seconds", async () => {
  const message = await messageFor(429, { "retry-after": "Wed, 21 Oct 2015 07:28:00 GMT" }, PER_SECOND);
  assert.match(message, /retry-after: Wed, 21 Oct 2015 07:28:00 GMT/);
  assert.equal(classifyFailure(new Error(message)).class, "transient");
  // parseResetDelay() only reads integer seconds, so the caller uses 60 s.
  assert.equal(cooldownDelayFor("transient", message), null);
});

console.log(`OK: ${checks} yandex retry-after checks passed`);
