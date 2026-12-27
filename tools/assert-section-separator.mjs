// 模块之间横线：九个分区的第一个控件带 data-dsh-sep="above"，第一个分区（引擎）不带，
// 所以页首不会凭空多一条线。
import assert from "node:assert/strict";
import fs from "node:fs";

const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const MARKER = /"data-dsh-sep": "above",/g;

check("the separator is a real rule, not a comment", () => {
  const rule = /\.dshfs-tabPane>div\[data-dsh-sep=above\]\{([^}]*)\}/.exec(client);
  assert.ok(rule, "the rule that draws the line is missing");
  assert.match(rule[1], /border-top:\s*1px solid #/, "it must draw a real border, solid and 1px");
  assert.match(rule[1], /padding-top:/, "and keep its own spacing");

  assert.match(
    client,
    /@media \(prefers-color-scheme: dark\)\{\.dshfs-tabPane>div\[data-dsh-sep=above\]\{border-top-color:#/,
    "dark mode needs its own border colour",
  );
});

check("only intra-tab sections carry the separator marker", () => {
  const count = (client.match(MARKER) ?? []).length;
  assert.equal(count, 3, `expected 3 intra-tab separators (pools, performance, diagnostics), found ${count}`);
});

check("each marker sits on an intra-tab module, never on the first module of a tab", () => {
  const sectionAt = (id) => client.indexOf(`"data-dsh-section": "${id}"`);
  for (const id of ["performance", "diagnostics"]) {
    const at = sectionAt(id);
    assert.ok(at > 0, `section ${id} missing`);
    const window = client.slice(at - 400, at + 60);
    assert.ok(window.includes(`"data-dsh-sep": "above",`), `section ${id} has no separator`);
  }
  for (const first of ["engines", "data", "fallback", "behavior", "fetch", "prompt", "extensions"]) {
    const win = client.slice(sectionAt(first) - 400, sectionAt(first) + 60);
    assert.equal(win.includes(`"data-dsh-sep": "above",`), false, `tab/sub-tab lead module "${first}" must not draw a line above itself`);
  }
});

check("the language pool draws one line for the whole module", () => {
  // 语言池里有两个池字段 + 一个「按次计费参与池」字段。线只在模块开头一次，
  // 否则语言池会被劈成两半。
  const pools = client.slice(client.indexOf("t.poolPolicyLabel") - 600, client.indexOf("renderPoolField(\"en\""));
  assert.equal((pools.match(MARKER) ?? []).length, 1, "the pools module must draw exactly one line");
});

check("fallback triggers close the fallback module, not the pools module", () => {
  // 「回退触发条件」管的是失败类别能不能换引擎，跟语言池无关。它必须落在
  // 回退分区的第一条线之后、语言池分区那条线之前，否则视觉上会被算进语言池。
  const fallbackSection = client.indexOf(`"data-dsh-section": "fallback"`);
  const triggers = client.indexOf("t.fallbackOnHint");
  const poolsSep = client.lastIndexOf(`"data-dsh-sep": "above",`, client.indexOf("t.poolPolicyLabel"));
  assert.ok(fallbackSection > 0, "fallback section missing");
  assert.ok(triggers > 0, "fallback trigger checkbox group missing");
  assert.ok(poolsSep > 0, "pools module separator missing");
  assert.ok(
    fallbackSection < triggers && triggers < poolsSep,
    "fallback triggers must sit inside the fallback module (after its section marker, before the pools separator)",
  );
  // 也不该再插在语言池字段后面。
  const firstPool = client.indexOf(`renderPoolField("zh"`);
  assert.ok(triggers < firstPool, "fallback triggers must not follow the language pool fields");
});

console.log(`OK: ${checks} section separator checks passed`);
