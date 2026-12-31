// The global toggles (sidebar entry / slash commands / keyless-first /
// activity panel / activity persistence) and the per-engine access policy
// belong at the end of the Search behaviour section, not between prompt
// management and extensions.
import assert from "node:assert/strict";
import fs from "node:fs";

const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const indexOf = (needle) => client.indexOf(needle);

check("the toggles sit at the end of the behaviour section, before fetch", () => {
  const behavior = indexOf('"data-dsh-section": "behavior"');
  const bingMarket = indexOf("children: t.bingMarketHint");
  const sidebar = indexOf("children: t.sidebarEntryLabel");
  const fetchAnchor = indexOf('"data-dsh-section": "fetch"');
  assert.ok(behavior > 0 && bingMarket > 0 && sidebar > 0 && fetchAnchor > 0, "section markers missing");
  assert.ok(behavior < bingMarket && bingMarket < sidebar, "toggles must render after the behaviour fields");
  assert.ok(sidebar < fetchAnchor, "toggles must stay inside the behaviour section");
});

check("the global UI toggles sit together and keylessFirst lives in the access policy card", () => {
  const sidebar = indexOf("children: t.sidebarEntryLabel");
  const slash = indexOf("children: t.slashCommandsLabel");
  const keyless = indexOf("children: t.keylessFirstLabel");
  const policyAt = indexOf('className: "dshfs-accessPolicy"');
  assert.ok(sidebar < slash, "toggle order changed");
  assert.ok(policyAt > slash && keyless > policyAt, "keylessFirst must sit inside the access policy card");
  // They must be adjacent: no other section sits between the toggles.
  const between = client.slice(sidebar, slash);
  assert.equal(/data-dsh-section/.test(between), false, "another section sits between the toggles");
});

check("extensions and diagnostics live in the last top-level tab", () => {
  const sections = [...client.matchAll(/"data-dsh-section": "([a-z]+)"/g)].map((m) => m[1]);
  const extIdx = sections.indexOf("extensions");
  const diagIdx = sections.indexOf("diagnostics");
  const promptIdx = sections.indexOf("prompt");
  assert.ok(promptIdx >= 0, "prompt section missing");
  assert.ok(extIdx >= 0, "extensions section missing");
  assert.ok(diagIdx > extIdx, "diagnostics card must sit inside/after extensions");
  assert.ok(extIdx > promptIdx, "extensions must come after prompt management");
  assert.equal(diagIdx, sections.length - 1, `diagnostics must be the last labelled section, got ${sections.join(",")}`);
  const ext = client.indexOf('"data-dsh-section": "extensions"');
  const toggles = client.indexOf('className: "dshfs-toggles"');
  assert.ok(toggles < ext, "the extensions section must come after behavior toggles");
});

check("the 7 top-level tabs match the agreed order", () => {
  const start = client.indexOf("const TAB_ITEMS = [");
  const block = client.slice(start, client.indexOf("];", start) + 2);
  const tabs = [...block.matchAll(/id: "([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs, ["engines", "prompt", "routing", "behavior", "fetch", "quota", "extensions"]);
});

check("the UI entry toggles share one row and keylessFirst heads the access policy card", () => {
  // They are one visual group at the bottom of the page, so they must sit in a
  // single flex row rather than stacked fields; keylessFirst governs the
  // per-engine access policy card right below, so it lives in that card header.
  assert.match(client, /className: "dshfs-toggles"/);
  const row = client.match(/\.dshfs-toggles\{[^}]*\}/)?.[0] ?? "";
  assert.ok(row.includes("display:flex"), "the toggle row must be a flex container");
  assert.ok(row.includes("flex-wrap:wrap"), "the toggle row must wrap on narrow screens");
  const at = client.indexOf("className: \"dshfs-toggles\"");
  const toggles = client.slice(at, client.indexOf("dshfs-accessPolicy", at));
  for (const label of ["t.sidebarEntryLabel", "t.slashCommandsLabel"]) {
    assert.ok(toggles.includes("children: " + label), label + " is not inside the toggle row");
  }
  assert.equal(toggles.includes("children: t.keylessFirstLabel"), false, "keylessFirst should not live inside the UI toggles row");
});

check("the per-engine access policy sits in its own card below the toggle row", () => {
  const togglesAt = client.indexOf('className: "dshfs-toggles"');
  const policyAt = client.indexOf('className: "dshfs-accessPolicy"');
  const titleAt = client.indexOf("t.engineAccessTitle");
  const keylessAt = client.indexOf("children: t.keylessFirstLabel");
  assert.ok(togglesAt > 0 && policyAt > 0 && titleAt > policyAt && keylessAt > policyAt, "policy card must come after the toggles and host keylessFirst");
  const between = client.slice(togglesAt, policyAt);
  assert.equal(between.includes("t.engineAccessTitle"), false, "policy must not be nested inside the toggle row");
  assert.ok(policyAt < client.indexOf('"data-dsh-section": "fetch"'), "policy card must stay inside the behaviour section");
  assert.match(client, /\.dshfs-accessPolicyGrid\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:8px\}/);
  assert.match(client, /@media \(max-width:640px\)\{\.dshfs-accessPolicyGrid\{grid-template-columns:1fr\}\}/);
  assert.match(client, /\.dshfs-accessPolicySelect\{width:148px;flex:none\}/);
});

console.log(`OK: ${checks} settings order checks passed`);
