// Guard: the committed lib/client.js and lib/index.js must match src/.
// Without this, editing src/ without rebuilding would publish stale bundles.
import assert from "node:assert/strict";
import { buildAll } from "./build.mjs";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

await check("lib/client.js and lib/index.js are generated from the current sources", async () => {
  const result = await buildAll({ check: true });
  assert.deepEqual(result.stale, [], "run `npm run build` to refresh generated artifacts");
  assert.deepEqual(result.outputs.map((item) => item.name), ["lib/client.js", "lib/index.js"]);
});

console.log(`OK: ${checks} build freshness checks passed`);
