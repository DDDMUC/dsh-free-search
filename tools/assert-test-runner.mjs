// Regression checks for the parallel assertion runner (tools/assertions_runner.mjs).
// The runner must keep each script isolated, bound concurrency, print output in
// file order, and keep the existing summary / exit-code contract.
import assert from "node:assert/strict";
import { defaultJobs, runPool, parseChecks, runAssertions } from "./assertions_runner.mjs";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

await check("defaultJobs respects DSH_TEST_JOBS and clamps invalid values", () => {
  assert.equal(defaultJobs({ DSH_TEST_JOBS: "1" }, 8), 1);
  assert.equal(defaultJobs({ DSH_TEST_JOBS: "6" }, 8), 6);
  assert.equal(defaultJobs({ DSH_TEST_JOBS: "2.9" }, 8), 2);
  assert.equal(defaultJobs({ DSH_TEST_JOBS: "abc" }, 8), 7);
  assert.equal(defaultJobs({ DSH_TEST_JOBS: "0" }, 8), 7);
  assert.equal(defaultJobs({}, 8), 7);
  assert.equal(defaultJobs({}, 10), 8);
  assert.equal(defaultJobs({}, 16), 8);
  assert.equal(defaultJobs({}, 1), 1);
  assert.equal(defaultJobs({}, 2), 1);
});

await check("runPool never exceeds the concurrency limit and preserves input order", async () => {
  let active = 0;
  let peak = 0;
  const tasks = [30, 5, 20, 1, 15].map((delay, index) => async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, delay));
    active--;
    return index;
  });
  const results = await runPool(tasks, 2);
  assert.equal(peak, 2);
  assert.deepEqual(results, [0, 1, 2, 3, 4]);
});

await check("runPool handles an empty task list", async () => {
  assert.deepEqual(await runPool([], 4), []);
});

await check("parseChecks uses the last OK line", () => {
  assert.equal(parseChecks("OK: 3 checks\nnoise\nOK: 7 checks\n"), 7);
  assert.equal(parseChecks("no summary here"), 0);
  assert.equal(parseChecks(""), 0);
});

await check("runAssertions prints buffered output in file order despite out-of-order completion", async () => {
  const chunks = [];
  const delays = { "a.mjs": 30, "b.mjs": 1, "c.mjs": 15 };
  const result = await runAssertions({
    names: ["a.mjs", "b.mjs", "c.mjs"],
    jobs: 3,
    runScript: async (name) => {
      await new Promise((resolve) => setTimeout(resolve, delays[name]));
      return { status: 0, stdout: `out ${name}\nOK: 2 checks\n`, stderr: "" };
    },
    write: (chunk) => chunks.push(chunk),
  });
  assert.equal(result.checks, 6);
  assert.deepEqual(result.failed, []);
  const text = chunks.join("");
  assert.ok(text.indexOf("=== a.mjs") < text.indexOf("=== b.mjs"));
  assert.ok(text.indexOf("=== b.mjs") < text.indexOf("=== c.mjs"));
  assert.match(text, /3 scripts, 6 checks, all passed/);
});

await check("runAssertions aggregates failures, stderr and timeout-style errors", async () => {
  const chunks = [];
  const result = await runAssertions({
    names: ["ok.mjs", "bad.mjs", "crash.mjs"],
    jobs: 2,
    runScript: async (name) => {
      if (name === "ok.mjs") return { status: 0, stdout: "OK: 4 checks\n", stderr: "" };
      if (name === "bad.mjs") return { status: 1, stdout: "OK: 1 checks\n", stderr: "boom\n" };
      return { status: null, stdout: "", stderr: "", error: new Error("timed out") };
    },
    write: (chunk) => chunks.push(chunk),
  });
  assert.equal(result.checks, 5);
  assert.deepEqual(result.failed, ["bad.mjs", "crash.mjs"]);
  const text = chunks.join("");
  assert.match(text, /boom/);
  assert.match(text, /timed out/);
  assert.match(text, /3 scripts, 5 checks, failed: bad\.mjs, crash\.mjs/);
});

await check("runner pins the offline auto default and disables activity persistence", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("./run-assertions.mjs", import.meta.url), "utf8");
  assert.match(src, /DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST: "1"/);
  assert.match(src, /DSH_FREE_SEARCH_DEFAULT: process\.env\.DSH_FREE_SEARCH_DEFAULT \?\? "bing"/);
});

console.log(`OK: ${checks} test runner checks passed`);
