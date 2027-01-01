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
  assert.equal(count, 1, `expected 1 intra-tab separator (diagnostics), found ${count}`);
});

check("each marker sits on an intra-tab module, never on the first module of a tab", () => {
  const sectionAt = (id) => client.indexOf(`"data-dsh-section": "${id}"`);
  for (const id of ["diagnostics"]) {
    const at = sectionAt(id);
    assert.ok(at > 0, `section ${id} missing`);
    const window = client.slice(at - 400, at + 60);
    assert.ok(window.includes(`"data-dsh-sep": "above",`), `section ${id} has no separator`);
  }
  for (const first of ["engines", "data", "fallback", "pools", "behavior", "fetch", "performance", "prompt", "extensions"]) {
    const win = client.slice(sectionAt(first) - 400, sectionAt(first) + 60);
    assert.equal(win.includes(`"data-dsh-sep": "above",`), false, `tab/sub-tab lead module "${first}" must not draw a line above itself`);
  }
});

check("the language pool page is a sub-tab lead module without a separator", () => {
  // Routing now splits fallback chain and language pools into two sub-tabs, so
  // the pools page opens cleanly with no line above its first field.
  const pools = client.slice(client.indexOf("t.poolPolicyLabel") - 600, client.indexOf("renderPoolField(\"en\""));
  assert.equal((pools.match(MARKER) ?? []).length, 0, "the pools sub-tab lead module must not draw a line above itself");
});

check("fallback triggers stay inside the fallback sub-tab, before the language pools page", () => {
  const fallbackSection = client.indexOf(`"data-dsh-section": "fallback"`);
  const triggers = client.indexOf("t.fallbackOnHint");
  const poolsPane = client.indexOf('routingSubTab === "pools"');
  const firstPool = client.indexOf(`renderPoolField("zh"`);
  assert.ok(fallbackSection > 0, "fallback section missing");
  assert.ok(triggers > 0, "fallback trigger checkbox group missing");
  assert.ok(poolsPane > 0, "pools sub-tab pane missing");
  assert.ok(
    fallbackSection < triggers && triggers < poolsPane && poolsPane < firstPool,
    "fallback triggers must sit inside the fallback sub-tab before the language pools pane",
  );
});

console.log(`OK: ${checks} section separator checks passed`);
