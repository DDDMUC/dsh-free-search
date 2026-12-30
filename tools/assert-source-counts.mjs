// Verify that build-time SOURCE_COUNTS matches live registries and is wired
// into the settings overview card with zero hardcoded drift.
import assert from "node:assert/strict";
import fs from "node:fs";
import { ALL_ENGINES } from "../lib/engine_meta.js";
import { SERP_ENGINE_IDS } from "../lib/serp_meta.js";
import { INSTALLABLE_ENGINES } from "../lib/external_engines.js";
import { PLATFORMS } from "../lib/platform_engines.js";
import { IMAGE_ENGINE_IDS } from "../lib/image_engines.js";
import { ENGINES as DOMAIN_ENGINES } from "../lib/domain_engines.js";

const root = new URL("..", import.meta.url);
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("client bundle embeds SOURCE_COUNTS matching the live registries", () => {
  const m = /const SOURCE_COUNTS = (\{[\s\S]*?\});/.exec(client);
  assert.ok(m, "SOURCE_COUNTS constant must be emitted into lib/client.js");
  const counts = JSON.parse(m[1]);

  const builtinSet = new Set(ALL_ENGINES);
  const expectedDomain = Object.keys(DOMAIN_ENGINES).filter(
    (id) => !builtinSet.has(id) && id !== "scholar" && id !== "registries",
  ).length;

  assert.equal(counts.builtin, ALL_ENGINES.length);
  assert.equal(counts.builtinSerp, SERP_ENGINE_IDS.length);
  assert.equal(counts.builtinBase, ALL_ENGINES.length - SERP_ENGINE_IDS.length);
  assert.equal(counts.extensions, INSTALLABLE_ENGINES.length);
  assert.deepEqual(counts.extensionIds, INSTALLABLE_ENGINES.map((entry) => entry.id));
  assert.equal(counts.platforms, Object.keys(PLATFORMS).length);
  assert.equal(counts.image, IMAGE_ENGINE_IDS.length);
  assert.equal(counts.domain, expectedDomain);
  assert.equal(counts.videoOnly, 2);
  assert.equal(counts.registries, 7);
  assert.equal(counts.fetchOnly, 1);
  assert.equal(counts.scholarOnly, 1);
  assert.equal(
    counts.total,
    counts.builtin + counts.extensions + counts.platforms + counts.videoOnly + counts.image + counts.domain + counts.registries + counts.fetchOnly + counts.scholarOnly,
  );
  assert.ok(counts.total >= 127, `expected at least 127 sources, got ${counts.total}`);
});

check("overview card keeps enabled web-engine counter separate and adds third-party extensions dynamically", () => {
  assert.match(client, /overviewAllSources:\s*\(total\)/);
  assert.match(client, /const total = SOURCE_COUNTS\.total \+ extraExtensions;/);
  assert.match(client, /className:\s*"dshfs-statNote"/);
});

console.log(`OK: ${checks} source-count checks passed`);
