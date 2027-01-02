// Top-level tab buttons and sub-tab buttons must render with stable keys so React
// never warns across re-renders or live locale switches.
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const tabsBlock = () => {
  const start = source.indexOf('className: "dshfs-tabs"');
  if (start < 0) return "";
  const end = source.indexOf("}),", start);
  return end < 0 ? "" : source.slice(start, end);
};

check("the 7 top-level tabs render from TAB_ITEMS with item.id keys", () => {
  const block = tabsBlock();
  assert.ok(block.length > 0, "tabs block not found");
  assert.match(block, /TAB_ITEMS\.map\(\(item\) =>/);
  assert.match(block, /className: "dshfs-tabItem"/);
  assert.match(block, /children: tabLabels\[item\.id\],?\s*\}, item\.id\)/);
});

check("the engines sub-tabs render with stable subId keys", () => {
  const start = source.indexOf('className: "dshfs-subtabs"');
  assert.ok(start > 0, "subtabs block not found");
  const block = source.slice(start, source.indexOf("}),", start));
  assert.match(block, /\["web", t\.subWeb\]/);
  assert.match(block, /\["image", t\.subImage\]/);
  assert.match(block, /\["data", t\.subData\]/);
  assert.match(block, /children: label,?\s*\}, subId\)/);
});

check("image engine cards carry stable spec.id keys", () => {
  assert.match(source, /className: `dshfs-imageCard dshfs-imageTone-/);
  assert.match(source, /IMAGE_ENGINE_SPECS\.map\(\(spec\) =>/);
  assert.match(source, /\}, spec\.id\)/);
});

check("every internal sub-tab group persists and validates its active tab", () => {
  assert.match(source, /const SUBTAB_KEYS = \{[\s\S]*?engines: "dsh-free-search:subtab:engines"[\s\S]*?routing: "dsh-free-search:subtab:routing"[\s\S]*?fetch: "dsh-free-search:subtab:fetch"/);
  assert.match(source, /const \[enginesSubTab, setEnginesSubTab\] = react\.useState\(\(\) => readPersistedSubTab\("engines", "web"\)\);/);
  assert.match(source, /const \[routingSubTab, setRoutingSubTab\] = react\.useState\(\(\) => readPersistedSubTab\("routing", "fallback"\)\);/);
  assert.match(source, /const \[fetchSubTab, setFetchSubTab\] = react\.useState\(\(\) => readPersistedSubTab\("fetch", "chain"\)\);/);
  assert.match(source, /writePersistedSubTab\("engines", enginesSubTab\)/);
  assert.match(source, /writePersistedSubTab\("routing", routingSubTab\)/);
  assert.match(source, /writePersistedSubTab\("fetch", fetchSubTab\)/);
});

console.log(`OK: ${checks} tab key checks passed`);
