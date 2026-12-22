// Right-side section rail and mobile tab bar styling: glass panel, gradient
// active pill, hover/dark-theme states, no !important.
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

check("the rail is a floating glass panel instead of bare links", () => {
  const rail = rule(".dshfs-rail");
  assert.ok(rail.length > 0, ".dshfs-rail rule missing");
  assert.match(rail, /border-radius:16px/);
  assert.match(rail, /background:rgba\(255,255,255,\.78\)/);
  assert.match(rail, /backdrop-filter:blur\(18px\)/);
  assert.match(rail, /box-shadow:0 10px 30px/);
});

check("rail items have a comfortable pill hit area and hover state", () => {
  const item = rule(".dshfs-railItem");
  assert.match(item, /gap:8px/);
  assert.match(item, /padding:7px 10px/);
  assert.match(item, /border-radius:10px/);
  assert.match(item, /white-space:nowrap/);
  assert.match(rule(".dshfs-railItem:hover"), /background:rgba\(47,107,255,\.07\)/);
});

check("the active rail item uses a gradient pill with white text and dot", () => {
  const active = rule(".dshfs-railItemActive");
  assert.match(active, /color:#fff/);
  assert.match(active, /background:linear-gradient\(135deg,#1f4ed1,#0c6ebd\)/);
  assert.match(active, /box-shadow:0 6px 14px rgba\(47,107,255,\.24\)/);
  assert.match(rule(".dshfs-railItemActive .dshfs-railDot"), /background:#fff/);
});

check("dark theme and reduced motion are covered", () => {
  assert.match(client, /@media \(prefers-color-scheme: dark\)\{[^@]*\.dshfs-rail\{background:rgba\(27,30,41,\.86\)/);
  assert.match(client, /@media \(prefers-color-scheme: dark\)\{[^@]*\.dshfs-railItemActive\{color:#0d1626;background:linear-gradient\(135deg,#8bbcff,#61d4c9\)/);
  assert.match(client, /@media \(prefers-reduced-motion: reduce\)\{[^@]*\.dshfs-railItem\{transition:none\}/);
});

check("the mobile tab bar matches the same pill style without fixed positioning", () => {
  const mobile = [...client.matchAll(/\.dshfs-mobileNav\{([^}]*)\}/g)]
    .map((match) => match[1])
    .find((body) => body.includes("display:flex")) ?? "";
  assert.match(mobile, /border-radius:14px/);
  assert.match(mobile, /background:rgba\(255,255,255,\.78\)/);
  assert.equal(/position:/.test(mobile), false);
  assert.match(rule(".dshfs-mobileNavItemActive"), /background:linear-gradient\(135deg,#1f4ed1,#0c6ebd\)/);
  assert.match(rule(".dshfs-mobileNavItemActive"), /color:#fff/);
  assert.equal(/!important/.test(client), false);
});

console.log(`OK: ${checks} rail style checks passed`);
