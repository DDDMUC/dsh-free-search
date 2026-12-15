// DSH 0.3.0 turn boundary: prefer agents.turnBoundaryOf, keep the deprecated
// sessionProjections.stateOf path for hosts that do not expose the agent service.
// Source-level guard: the plugin has no runtime fixture for a real session here.
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

check("the agent service is an optional inject", () => {
  assert.match(source, /ctx\.inject\(\["agents"\]/);
  assert.match(source, /agentsFace = sctx\.get\("agents"\)/);
});

check("agents.turnBoundaryOf is preferred over the deprecated projection", () => {
  const fn = source.slice(source.indexOf("const activityTurnBoundary"), source.indexOf("ctx.inject([\"tools\"]"));
  const agentsAt = fn.indexOf("agentsFace.turnBoundaryOf(session)");
  const projectionsAt = fn.indexOf("projectionsFace.stateOf(session, \"turnBoundary\")");
  assert.ok(agentsAt > 0, "agents.turnBoundaryOf is not called");
  assert.ok(projectionsAt > agentsAt, "the projection fallback must come after the agent service");
});

check("the deprecated fallback is guarded by a function check", () => {
  assert.match(source, /typeof projectionsFace\.stateOf !== "function"/);
});

check("a missing session or service still returns null", () => {
  const fn = source.slice(source.indexOf("const activityTurnBoundary"), source.indexOf("ctx.inject([\"tools\"]"));
  assert.match(fn, /session === undefined \|\| session === null/);
  assert.match(fn, /return null/);
});

console.log(`\nOK: ${checks} turn-boundary checks passed`);
