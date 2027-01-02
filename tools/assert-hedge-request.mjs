// Delayed hedging ("hedged requests") for the single-engine fallback branch.
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  HEDGE_DELAY_DEFAULT_MS,
  HEDGE_DELAY_MIN_MS,
  HEDGE_DELAY_MAX_MS,
  HEDGE_MIN_REMAINING_MS,
  normalizeHedgeDelayMs,
} from "../lib/search_tiers.js";
import { runHedgedAttempt, HedgeCancelledError } from "../lib/engine_runtime.js";

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  const onAbort = () => {
    clearTimeout(timer);
    reject(signal?.reason instanceof Error ? signal.reason : new Error("aborted"));
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }
});

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("normalizeHedgeDelayMs maps 0/invalid to off and clamps positive values to 0.5s..10s", () => {
  assert.equal(HEDGE_DELAY_DEFAULT_MS, 2500);
  assert.equal(HEDGE_DELAY_MIN_MS, 500);
  assert.equal(HEDGE_DELAY_MAX_MS, 10000);
  assert.equal(HEDGE_MIN_REMAINING_MS, 1000);
  assert.equal(normalizeHedgeDelayMs(0), 0);
  assert.equal(normalizeHedgeDelayMs(-50), 0);
  assert.equal(normalizeHedgeDelayMs("bad"), 0);
  assert.equal(normalizeHedgeDelayMs(undefined), 0);
  assert.equal(normalizeHedgeDelayMs(100), 500);
  assert.equal(normalizeHedgeDelayMs(2000), 2000);
  assert.equal(normalizeHedgeDelayMs(99999), 10000);
});

await check("fast primary finishes before hedge delay with zero secondary calls", async () => {
  const calls = [];
  const res = await runHedgedAttempt({
    primary: "bing",
    secondary: "ddg",
    hedgeDelayMs: 80,
    runAttempt: async (engine, sig) => {
      calls.push(engine);
      await sleep(10, sig);
      return { engine, ok: true };
    },
  });
  assert.deepEqual(calls, ["bing"]);
  assert.equal(res.winner, "primary");
  assert.equal(res.engine, "bing");
  assert.equal(res.hedged, false);
  assert.deepEqual(res.cancelled, []);
});

await check("slow primary triggers secondary after delay; fast secondary wins and aborts primary", async () => {
  const calls = [];
  let primaryAbortErr = null;
  let hedgeStarted = "";
  const t0 = Date.now();
  const res = await runHedgedAttempt({
    primary: "bing",
    secondary: "ddg",
    hedgeDelayMs: 40,
    onHedgeStart: (sec) => { hedgeStarted = sec; },
    runAttempt: async (engine, sig) => {
      calls.push(engine);
      if (engine === "bing") {
        try {
          await sleep(500, sig);
        } catch (err) {
          primaryAbortErr = err;
          throw err;
        }
        return { engine, ok: true };
      }
      await sleep(15, sig);
      return { engine, ok: true };
    },
  });
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 250, `expected fast hedged finish, took ${elapsed}ms`);
  assert.deepEqual(calls, ["bing", "ddg"]);
  assert.equal(hedgeStarted, "ddg");
  assert.equal(res.winner, "secondary");
  assert.equal(res.engine, "ddg");
  assert.equal(res.hedged, true);
  assert.deepEqual(res.cancelled, ["primary"]);
  assert.ok(primaryAbortErr instanceof HedgeCancelledError, "primary should receive HedgeCancelledError");
  assert.equal(res.errors.primary, undefined, "cancelled loser must not be recorded as a failure");
});

await check("slow primary can still beat a slower secondary after hedge starts", async () => {
  let secondaryAbortErr = null;
  const res = await runHedgedAttempt({
    primary: "bing",
    secondary: "ddg",
    hedgeDelayMs: 30,
    runAttempt: async (engine, sig) => {
      if (engine === "bing") {
        await sleep(60, sig);
        return { engine, ok: true };
      }
      try {
        await sleep(500, sig);
      } catch (err) {
        secondaryAbortErr = err;
        throw err;
      }
      return { engine, ok: true };
    },
  });
  assert.equal(res.winner, "primary");
  assert.equal(res.engine, "bing");
  assert.equal(res.hedged, true);
  assert.deepEqual(res.cancelled, ["secondary"]);
  assert.ok(secondaryAbortErr instanceof HedgeCancelledError, "secondary should receive HedgeCancelledError");
  assert.equal(res.errors.secondary, undefined);
});

await check("primary failing before hedge delay rejects immediately without calling secondary", async () => {
  const calls = [];
  const t0 = Date.now();
  await assert.rejects(
    runHedgedAttempt({
      primary: "bing",
      secondary: "ddg",
      hedgeDelayMs: 120,
      runAttempt: async (engine) => {
        calls.push(engine);
        await sleep(10);
        throw new Error("primary boom");
      },
    }),
    /primary boom/,
  );
  assert.ok(Date.now() - t0 < 90, "should not wait for hedge delay on fast failure");
  assert.deepEqual(calls, ["bing"]);
});

await check("non-accepted primary after hedge starts lets secondary win", async () => {
  const res = await runHedgedAttempt({
    primary: "bing",
    secondary: "ddg",
    hedgeDelayMs: 25,
    accept: (v) => v.good === true,
    runAttempt: async (engine, sig) => {
      if (engine === "bing") {
        await sleep(45, sig);
        return { engine, good: false };
      }
      await sleep(55, sig);
      return { engine, good: true };
    },
  });
  assert.equal(res.winner, "secondary");
  assert.equal(res.engine, "ddg");
  assert.equal(res.hedged, true);
});

await check("outer abort signal cancels both primary and secondary immediately", async () => {
  const outer = new AbortController();
  let primaryAborted = false;
  let secondaryAborted = false;
  const promise = runHedgedAttempt({
    primary: "bing",
    secondary: "ddg",
    hedgeDelayMs: 20,
    signal: outer.signal,
    runAttempt: async (engine, sig) => {
      try {
        await sleep(500, sig);
      } catch (err) {
        if (engine === "bing") primaryAborted = true;
        if (engine === "ddg") secondaryAborted = true;
        throw err;
      }
      return { engine };
    },
  });
  setTimeout(() => outer.abort(new Error("user cancelled")), 45);
  await assert.rejects(promise, /user cancelled/);
  await sleep(15);
  assert.equal(primaryAborted, true);
  assert.equal(secondaryAborted, true);
});

await check("server schema, billing guard, trace flag, and Single engine UI card wire hedgeDelayMs", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(index, /hedgeDelayMs: z\.number\(\)\.default\(0\)\.volatile\(\)/);
  assert.match(index, /runHedgedAttempt\(/);
  assert.match(index, /!isExplicitOnlyEngine\(candidate\)/, "hedging must skip explicit-only billed engines");
  assert.match(index, /remaining >= hedgeDelayMs \+ HEDGE_MIN_REMAINING_MS/, "hedging requires remaining budget");
  assert.match(index, /\.\.\.\(usedHedge \? \{ hedged: true \} : \{\}\)/);
  assert.match(client, /path: \["hedgeDelayMs"\]/);
  assert.match(client, /dshfs-hedgePill/);
  assert.match(client, /children: t\.hedgeLabel/);
  assert.equal((client.match(/hedgeHint:/g) ?? []).length, 3, "zh, en, ru hints present");
});

console.log(`OK: ${checks} hedge request checks passed`);
