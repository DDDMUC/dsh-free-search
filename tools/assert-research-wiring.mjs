// Wiring checks for the optional research extension point. The discovery and
// provider contract are asserted elsewhere; this pins the part that lives in
// index.js (discover, register, rescan, extensions bridge) and the settings UI.
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

check("research discovery runs alongside engine discovery", () => {
  assert.match(index, /import \{(?=[^}]*\bINSTALLABLE_RESEARCH\b)(?=[^}]*\bdiscoverResearchProviders\b)(?=[^}]*\binstallableResearch\b)[^}]*\}/);
  assert.match(index, /const researchState = \{ providers: \[\], failures: \[\] \}/);
  assert.match(index, /discoverResearchProviders\(\{ profileDir, logger \}\)/);
  assert.match(index, /(?:void|const initialResearchDiscover =) discoverResearchExtensions\(\);/);
  assert.match(index, /refreshDeepResearchPreset\(\);/);
});

check("the deep_research tool implementation stays kept while not registered in the server bundle", () => {
  assert.equal(index.includes("registerDeepResearchTool("), false, "deep_research tool must not be registered right now");
  assert.match(index, /registerDeepResearchPreset\(ctx, \{/);
  assert.match(index, /getProviders: \(\) => researchState\.providers/);
  assert.match(index, /refreshDeepResearchPreset = deepResearchPreset\.refresh;/);
});

check("install/remove accept both engine and research packages", () => {
  assert.match(index, /installableEngine\(packageName\) \?\? installableResearch\(packageName\)/);
  assert.match(index, /researchInstalled\.some\(\(provider\) => provider\.packageName === packageName\)/);
  assert.match(index, /researchInstalled: \(\) => researchState\.providers/);
});

check("a rescan refreshes engines and research extensions", () => {
  const at = index.indexOf("rescan: async () => {");
  assert.ok(at > 0, "the rescan hook is missing");
  const block = index.slice(at, at + 300);
  assert.match(block, /await discover\(\)/);
  assert.match(block, /await discoverResearchExtensions\(\)/);
});

check("the extensions payload separates engines from research", () => {
  assert.match(index, /researchInstalled,/);
  assert.match(index, /researchFailures,/);
  assert.match(index, /kind: "engine"/);
  assert.match(index, /\.\.\.INSTALLABLE_RESEARCH\.filter\(/);
});

check("the settings client renders research rows and their three settings", () => {
  assert.match(client, /const researchInstalled = Array\.isArray\(extensions\.researchInstalled\)/);
  assert.match(client, /researchInstalled\.forEach\(\(entry\) => addExtensionRow\(entry, "research", true\)\)/);
  assert.match(client, /installableResearch\.forEach\(\(entry\) => addExtensionRow\(entry, "research", false\)\)/);
  assert.match(client, /deepResearchTimeoutSec/);
  assert.match(client, /deepResearchSubagents/);
  assert.match(client, /deepResearchReportDir/);
  assert.match(client, /removeExtension\(entry\.packageName, entry\.kind === "research"\)/);
});

check("research timeout is edited in minutes and stored in seconds", () => {
  assert.match(client, /const timeoutSecToMinutes = \(value\) => \{/);
  assert.match(client, /setDeepResearchTimeoutMin\(timeoutSecToMinutes\(v\.deepResearchTimeoutSec \?\? 3600\)\)/);
  assert.match(client, /Math\.round\(n \* 60\), 60\), 86400\)/);
  assert.match(client, /max: 1440/);
  assert.match(client, /单次研究超时（分钟）/);
  assert.match(client, /并行子代理上限/);
  assert.equal(client.includes("单次研究超时（秒）"), false, "seconds label should be gone");
  assert.equal(client.includes("并行子代理数"), false, "ambiguous subagent label should be gone");
});

console.log(`OK: ${checks} research wiring checks passed`);
