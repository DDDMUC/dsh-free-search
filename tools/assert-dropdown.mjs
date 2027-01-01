// The settings page no longer uses native <select>: its option popup is drawn by
// the OS and cannot follow the card's theme, so every dropdown is the custom
// Dropdown component (button + panel) that keeps the same `onChange({ target })`
// contract.
import assert from "node:assert/strict";
import fs from "node:fs";

const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("no native select elements are left", () => {
  const native = (client.match(/jsx[s]?\("select"/g) || []).length;
  assert.equal(native, 0, `${native} native selects remain`);
});

check("every dropdown goes through the custom component", () => {
  const uses = (client.match(/jsx[s]?\(Dropdown,/g) || []).length;
  // 回退链不能增删成员，「添加引擎」下拉已删除，所以少一个；
  // #201 加了「浏览器层的代理」三档，多一个；
  // #210 的按引擎访问策略在 map 里复用同一个 Dropdown（源码只有一处，运行时 7 个）；
  // Parallel 抓取兜底的三档选择；
  // 搜索档位合并后从下拉改成档位按钮，少一个（13 -> 12）；
  // #250 新增「抓取时提取正文」off/simple/cli 三档；
  // Discussion #226 新增「浏览器类型」自动 / Chromium / Moli 下拉（13 -> 14）；
  // #257 新增「元宝网页解析（FetchPro）档位」下拉（14 -> 15）。
  // 自定义语言池新增规则类型与添加引擎两处下拉（15 -> 17）。
  // 引擎列表提示模式下拉（17 -> 18）。
  assert.equal(uses, 18, `expected 18 Dropdown usages, found ${uses}`);
  assert.match(client, /jsx[s]?\(Dropdown, \{\s*value: parallelFetch,/);
});

check("the component keeps the select contract", () => {
  const start = client.indexOf("function Dropdown(");
  assert.ok(start > 0, "Dropdown component missing");
  const end = client.indexOf("\n    function FreeSearchSummary()", start);
  const block = client.slice(start, end);
  // onChange({ target: { value } }) keeps every existing handler untouched.
  assert.match(block, /onChange\(\{ target: \{ value: option\.value \} \}\)/);
  assert.match(block, /"aria-haspopup": "listbox"/);
  assert.match(block, /role: "listbox"/);
  assert.match(block, /"aria-selected": index === currentIndex/);
});

check("keyboard support covers the usual keys", () => {
  const start = client.indexOf("function Dropdown(");
  const end = client.indexOf("\n    function FreeSearchSummary()", start);
  const block = client.slice(start, end);
  for (const key of ["Escape", "ArrowDown", "ArrowUp", "Home", "End", "Enter", "Tab"]) {
    assert.ok(block.includes(`"${key}"`), `missing key handling: ${key}`);
  }
});

check("the panel scrolls instead of growing without bound", () => {
  assert.match(client, /\.dshfs-ddPanel\{[^}]*max-height:280px/);
  assert.match(client, /\.dshfs-ddPanel\{[^}]*overflow-y:auto/);
});

check("the popup is themed for light and dark", () => {
  const dark = client.match(/@media \(prefers-color-scheme: dark\)\{\.dshfs-ddButton[^\n]*/)?.[0] ?? "";
  assert.match(client, /\.dshfs-ddPanel\{[^}]*background:#fff/);
  assert.ok(dark.includes(".dshfs-ddPanel"), "the dark-mode rule must cover the panel");
  assert.ok(dark.includes("#1e1f24"), "the dark panel background is missing");
});

console.log(`OK: ${checks} dropdown checks passed`);
