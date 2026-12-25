// Settings page: a hint belongs on the label, not as a standing grey paragraph.
//
// The page has one mechanism for "here is what this field means": HintCard wraps
// the label, shows the label text, and reveals the explanation on hover/focus.
// Three fields grew a permanent <p class="dshfs-hint"> under the control instead,
// which pushed the layout down and read as body copy rather than a note.
//
// Only those three are pinned here. Other dshfs-hint paragraphs are legitimate
// (an empty filtered list, for instance) and must stay as they are.
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// 这些字段的提示必须走 HintCard。
const ON_LABEL = [
  ["browserPathHint", "browserPathLabel"],
  ["fakeIpCidrsHint", "fakeIpCidrsLabel"],
  ["fetchPreferHint", "fetchPreferLabel"],
  ["sessionPolicyHint", "sessionPolicyLabel"],
  ["sessionScheduledHint", "sessionScheduledLabel"],
  ["sessionRulesHint", "sessionRulesLabel"],
];

// 一个 JSX 片段里，HintCard 的 text 是这条提示、children 是这个标签（或直接给 hintLabel 辅助函数）。
const hintCardUse = (hint, label) => new RegExp(
  `(?:text: t\\.${hint},\\s*children: t\\.${label},|hintLabel\\(t\\.${hint}, t\\.${label}\\))`,
);

check("each of these fields explains itself on the label", () => {
  for (const [hint, label] of ON_LABEL) {
    assert.match(client, hintCardUse(hint, label), `${hint} is revealed from ${label}`);
  }
});

check("none of these is left as a standing grey paragraph", () => {
  for (const [hint] of ON_LABEL) {
    // <p className="dshfs-hint" children: t.<hint> /> 不该再出现。
    const standing = new RegExp(`className: "dshfs-hint"[^}]*children: t\\.${hint}`);
    assert.equal(standing.test(client), false, `${hint} must not render as body copy`);
  }
});

check("the other hint paragraphs are untouched", () => {
  // 空列表提示是控件状态，不是字段说明，必须留着。
  assert.ok(
    client.includes('"dshfs-hint dshfs-filterEmpty"'),
    "the empty-list notice stays a paragraph",
  );
  // 仍有其它字段在用 dshfs-hint 段落；这条改的是三个，不是全部。
  const paragraphs = client.match(/className: "dshfs-hint"/g) ?? [];
  assert.ok(paragraphs.length > 0, "other standing hints are not collateral damage");
});

// 分组名是用户读到的唯一线索：这一组是「key 可选」，不是「可选的一组 key」。
// 中文里「可选 KEY」会被读成后者，所以写成「选 KEY」——不填也能跑，填了更好。
check("the optional-key group reads as an adjective, not as a noun phrase", () => {
  assert.ok(
    client.includes('label: { zh: "选 KEY", en: "Optional key" }'),
    'the group is labelled "选 KEY"',
  );
  assert.equal(
    client.includes('zh: "可选 KEY"'),
    false,
    "the old wording is gone",
  );
});

console.log(`OK: ${checks} hint-placement checks passed`);
