// Top 5-tab bar and secondary sub-tab styling: clean segmented container, high-contrast
// active pill in light & dark themes, reduced motion, no !important.
import assert from "node:assert/strict";
import fs from "node:fs";

const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}\\{([^}]*)\\}`).exec(client);
  return match ? match[1] : "";
};

check("the top tab bar is a segmented bar in normal document flow", () => {
  const tabs = rule(".dshfs-tabs");
  assert.ok(tabs.length > 0, ".dshfs-tabs rule missing");
  assert.match(tabs, /display:flex/);
  assert.match(tabs, /border-radius:12px/);
  assert.equal(/position:/.test(tabs), false, "tabs stay in document flow");
});

check("tab items have comfortable hit area and hover state", () => {
  const item = rule(".dshfs-tabItem");
  assert.match(item, /padding:8px 14px/);
  assert.match(item, /border-radius:9px/);
  assert.match(item, /white-space:nowrap/);
  assert.match(item, /user-select:text/);
  assert.match(rule(".dshfs-subtabItem"), /user-select:text/);
  assert.match(rule(".dshfs-tabItem:hover"), /background:rgba\(47,107,255,\.07\)/);
});

check("the active tab uses a high-contrast gradient pill", () => {
  const active = rule(".dshfs-tabItemActive,.dshfs-tabItemActive:hover");
  assert.match(active, /font-weight:650/);
  assert.match(active, /color:#fff/);
  assert.match(active, /background:linear-gradient\(135deg,#1f4ed1,#0c6ebd\)/);
});

check("secondary sub-tabs use a clean underline style", () => {
  assert.match(rule(".dshfs-subtabs"), /border-bottom:1px solid/);
  assert.match(rule(".dshfs-subtabItemActive"), /color:#1f4ed1/);
  assert.match(rule(".dshfs-tabPane"), /display:none/);
  assert.match(rule(".dshfs-tabPaneActive"), /display:flex/);
});

check("dark theme, reduced motion, and no !important are covered", () => {
  assert.match(client, /@media \(prefers-color-scheme: dark\)\{[^@]*\.dshfs-tabItemActive,\.dshfs-tabItemActive:hover\{color:#0d1626;background:linear-gradient\(135deg,#8bbcff,#61d4c9\)/);
  assert.match(client, /@media \(prefers-reduced-motion: reduce\)\{\.dshfs-tabItem\{transition:none\}\.dshfs-subtabItem\{transition:none\}/);
  assert.equal(/!important/.test(client), false);
});

console.log(`OK: ${checks} tab style checks passed`);
