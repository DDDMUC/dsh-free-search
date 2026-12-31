// Top-level 5-tab navigation preserves the panel-sections contract:
//   data-dsh-panel-section = <tabId>  exactly one element (the page root)
//   data-dsh-section       = <id>     on every tab button and section container
//   hash routing is read-only (never mutates location.hash or history)
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
const pkg = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));

const TAB_IDS = ["engines", "prompt", "routing", "behavior", "fetch", "quota", "extensions"];
const SECTION_IDS = ["engines", "image", "data", "fallback", "pools", "behavior", "fetch", "performance", "prompt", "quota", "extensions", "diagnostics"];

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("the card root publishes exactly one current-section attribute", () => {
  assert.equal((client.match(/"data-dsh-panel-section": railActive,/g) || []).length, 1);
  assert.match(client, /"data-dsh-panel-section": railActive,/);
});

check("the 5 top-level tabs match the agreed order", () => {
  const start = client.indexOf("const TAB_ITEMS = [");
  assert.ok(start > 0, "TAB_ITEMS missing");
  const block = client.slice(start, client.indexOf("];", start) + 2);
  const ids = [...block.matchAll(/id: "([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, TAB_IDS);
});

check("every section container carries its own data-dsh-section", () => {
  for (const id of SECTION_IDS.filter((value) => value !== "pools")) {
    const pattern = new RegExp(`"data-dsh-section": "${id}",`);
    assert.match(client, pattern, `section container missing for ${id}`);
  }
  assert.match(client, /"data-dsh-section": poolKey === "zh" \? "pools" : undefined,/);
});

check("top tabs use accessible tablist/tab semantics and package identity", () => {
  assert.match(client, /className: "dshfs-tabs",\s*role: "tablist"/);
  assert.match(client, /role: "tab",\s*"aria-selected": railActive === item\.id/);
  assert.match(client, /"data-dsh-section": item\.id,/);
  assert.equal(pkg.name, "dsh-free-search");
});

check("a pasted section URL activates the matching tab without writing the URL", () => {
  assert.match(client, /parts\[0\] === "panel" && parts\[1\] === "dsh-free-search"\) return parts\[2\]/);
  assert.match(client, /window\.addEventListener\("hashchange", apply\)/);
  assert.match(client, /tabOfSection\(id\)/);
  assert.equal(client.includes("location.hash ="), false);
  assert.equal(client.includes("history.pushState"), false);
  assert.equal(client.includes("history.replaceState"), false);
});

check("the sidebar label follows the DSH locale", () => {
  assert.match(client, /const PANEL_LABELS = \{/);
  assert.match(client, /ja: "無料検索"/);
  assert.match(client, /localeFace\?\.getSnapshot\?\.\(\) \?\? localeFace\?\.getLocale\?\.\(\)/);
  assert.match(client, /localeId\(snapshot\?\.active\)/);
});

check("the page never writes the URL and reads no extra bridge route", () => {
  assert.equal(client.includes("location.hash ="), false);
  assert.equal(client.includes("bridgePromptPreview"), false);
});

check("the Image Search sub-tab exposes SAUCENAO_API_KEY, GOOGLE_VISION_API_KEY and all 7 image engines", () => {
  assert.match(client, /saucenaoApiKey/);
  assert.match(client, /googleVisionApiKey/);
  for (const id of ["saucenao", "iqdb", "google-vision", "google-lens", "deepseek-image", "baidu-shitu", "tracemoe"]) {
    assert.ok(client.includes(`id: "${id}"`), `image engine card missing: ${id}`);
  }
});

console.log(`OK: ${checks} tab section checks passed`);
