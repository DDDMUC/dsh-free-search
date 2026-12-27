// Accepted subset of PR #224: hot-reload stylesheet refresh, keylessFirst copy fix,
// accessibility polish, compact search overview and quotaKeyFailover switch wiring.
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("plugin reload refreshes the existing stylesheet instead of skipping it", () => {
  assert.match(client, /let tag = document\.querySelector\("style\[data-plugin-css=" \+ JSON\.stringify\(tagId\) \+ "\]"\)/);
  assert.match(client, /document\.head\.appendChild\(tag\)/);
  assert.match(client, /if \(tag\.textContent !== css\) tag\.textContent = css;/);
  assert.equal(
    client.includes('document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null'),
    false,
    "the old skip-if-present branch must be gone"
  );
});

check("keylessFirst hint says the default is on in zh / en / ru", () => {
  const hints = [...client.matchAll(/keylessFirstHint: "([^"]+)"/g)].map((match) => match[1]);
  assert.equal(hints.length, 3, "one hint per locale");
  const zh = hints.find((text) => /[\u4e00-\u9fff]/.test(text)) ?? "";
  const en = hints.find((text) => /[A-Za-z]/.test(text) && !/[\u4e00-\u9fff]/.test(text) && !/[\u0400-\u04ff]/.test(text)) ?? "";
  const ru = hints.find((text) => /[\u0400-\u04ff]/.test(text)) ?? "";
  assert.match(zh, /默认开启/);
  assert.doesNotMatch(zh, /默认关闭/);
  assert.match(en, /On by default/);
  assert.doesNotMatch(en, /Off by default/);
  assert.match(ru, /По умолчанию включено/);
  assert.doesNotMatch(ru, /По умолчанию выключено/);
});

check("accessibility polish: larger switch hit target, reduced motion, tab contrast, focus jump", () => {
  assert.match(client, /\.dshfs-switch::before\{content:\\"\\";position:absolute;inset:-8px;border-radius:18px\}/);
  assert.match(client, /@media \(prefers-reduced-motion: reduce\)\{\.dshfs-switch,\.dshfs-switch::after\{transition:none\}\}/);
  const tabActive = client.match(/\.dshfs-tabItemActive,\.dshfs-tabItemActive:hover\{[^}]+\}/)?.[0] ?? "";
  assert.match(tabActive, /font-weight:650/);
  assert.match(tabActive, /color:#fff/);
  assert.match(tabActive, /background:linear-gradient\(135deg,#1f4ed1,#0c6ebd\)/);
  assert.match(client, /"aria-controls": "dshfs-anchor-keyfailover"/);
  assert.match(client, /focusTarget\.focus\(\{ preventScroll: true \}\)/);
  assert.match(client, /id: "dshfs-keyfailover-switch"/);
  assert.match(client, /role: "switch"/);
  assert.match(client, /"aria-checked": quotaKeyFailover/);
});

check("compact overview renders four stats with neutral markup (no full-page restyle)", () => {
  const overview = client.slice(client.indexOf('className: "dshfs-overview"'), client.indexOf('className: "dshfs-overview"') + 4200);
  for (const key of ["t.overviewEngine", "t.overviewEnabled", "t.overviewFailover", "t.overviewCache"]) {
    assert.ok(overview.includes(key), `overview missing ${key}`);
  }
  assert.match(overview, /children: `\$\{enabledEngineCount\} \/ \$\{allEngineIds\.length\}`/);
  assert.match(overview, /className: "dshfs-statBar"/);
  assert.match(client, /\.dshfs-overview\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\);gap:8px\}/);
  assert.match(client, /@media \(max-width: 900px\)\{\.dshfs-overview\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  const statCss = client.match(/\.dshfs-stat\{[^}]+\}/)?.[0] ?? "";
  assert.equal(/gradient|backdrop-filter/.test(statCss), false, "the compact overview must not copy the glass/gradient restyle");
});

check("quotaKeyFailover config, gating and persistence are wired", () => {
  assert.match(index, /quotaKeyFailover: z\.boolean\(\)\.default\(true\)\.volatile\(\)/);
  assert.match(index, /const quotaKeyFailoverEnabled = \(\) => current\(\)\.quotaKeyFailover !== false;/);
  const gates = index.match(/const keyFailoverAllowed = failure\.class !== "quota" \|\| quotaKeyFailoverEnabled\(\);/g) ?? [];
  assert.equal(gates.length, 2, "main search loop and attemptWithKeyRotation both gate quota rotation");
  assert.match(index, /if \(keys <= 1 \|\| i >= keys - 1 \|\| !isKeyRotationCandidate\(error\) \|\| !keyFailoverAllowed\) throw error;/);
  assert.match(client, /const \[quotaKeyFailover, setQuotaKeyFailover\] = react\.useState\(true\)/);
  assert.match(client, /setQuotaKeyFailover\(v\.quotaKeyFailover !== false\)/);
  assert.match(client, /path: \["quotaKeyFailover"\], value: quotaKeyFailover !== false/);
  assert.match(client, /text: t\.keyFailoverHint/);
  assert.match(client, /children: t\.keyFailoverLabel/);
});

console.log(`OK: ${checks} settings console subset checks passed`);
