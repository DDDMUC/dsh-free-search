// 首次安装 vs 更新：默认值只该在「这台机器从没配置过」时生效。
//
// 两条腿：
//   1. 行为断言——服务端的 effectiveDisabledEngines 真的按默认值生效
//   2. 源码断言——客户端的判定必须读 userSet，不能只看值是不是空
//
// 第 2 条不能靠「复刻一遍逻辑再断言」：那样改坏源码断言照样过（试过，漏检）。
// 必须直接读 lib/client.js 的源码。
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const {
  ALL_ENGINES,
  DEFAULT_ALLOWED_ENGINES,
  effectiveDisabledEngines,
} = await import(new URL("lib/index.js", root));
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

check("the default set is the 18 keyless / optional-key / scraping engines", () => {
  assert.equal(DEFAULT_ALLOWED_ENGINES.length, 18);
  assert.deepEqual(
    [...DEFAULT_ALLOWED_ENGINES].sort(),
    [
      "agy", "anysearch", "baidu-html", "bing", "ddg", "ddg-lite", "degoog",
      "exa", "firecrawl", "keenable", "parallel", "searxng", "so360", "sogou",
      "tavily", "toutiao", "wechat", "you",
    ],
    "the exact eighteen from the settings page",
  );
});

check("the server hands out the 18 on a machine that never configured anything", () => {
  const disabled = effectiveDisabledEngines({});
  const expected = ALL_ENGINES.filter((id) => !DEFAULT_ALLOWED_ENGINES.includes(id));
  assert.deepEqual(disabled, expected, "exactly the complement of the 18 is disabled");
  assert.equal(ALL_ENGINES.length - disabled.length, 18);
});

check("no paid or key-required engine is on by default", () => {
  const paid = ["brave", "zhipu", "perplexity", "serpbase", "serper", "serply", "outcrawl",
    "google", "openai", "gemini", "claude", "metaso", "deepseek-official", "deepseek-tools"];
  for (const id of paid) {
    assert.equal(DEFAULT_ALLOWED_ENGINES.includes(id), false, `${id} must not be pre-ticked`);
  }
});

check("a legacy blacklist is still honoured, not re-seeded", () => {
  const disabled = effectiveDisabledEngines({ disabledEngines: ["ddg"] });
  assert.deepEqual(disabled, ["ddg"], "the old path is unchanged");
});

check("an explicit whitelist always wins over the default", () => {
  assert.deepEqual(effectiveDisabledEngines({ allowedEngines: [...ALL_ENGINES] }), []);
  assert.deepEqual(
    effectiveDisabledEngines({ allowedEngines: ["exa"] }),
    ALL_ENGINES.filter((id) => id !== "exa"),
  );
});

check("a typo-only whitelist is not treated as a fresh install", () => {
  // 认不出任何 id 时既不能套默认值，也不能把搜索全杀了。
  assert.deepEqual(effectiveDisabledEngines({ allowedEngines: ["exaa"] }), []);
});

// --- 客户端：判定必须基于宿主的 user 层，不是「值是不是空」 ---

check("the client asks the host whether the field was ever saved", () => {
  assert.ok(
    client.includes("userSet"),
    "the describe view carries the list of fields the user actually saved",
  );
  assert.ok(
    client.includes('view.userSet.includes("allowedEngines")'),
    "the allowlist has its own saved check",
  );
  assert.ok(
    client.includes('view.userSet.includes("disabledEngines")'),
    "a legacy blacklist counts as configured too",
  );
});

check("the client only seeds when neither field was saved", () => {
  // 默认值必须挂在「没保存过」这一支上；写成无条件赋值就覆盖了用户选择。
  const at = client.indexOf("const initialAllowed = savedAllowed || savedDisabled");
  assert.ok(at > 0, "the seeding decision reads the saved flags");
  const block = client.slice(at, at + 400);
  assert.ok(
    block.includes("DEFAULT_ALLOWED_ENGINES.filter"),
    "the default list is the fallback branch",
  );
  // 无条件 `= DEFAULT_ALLOWED_ENGINES` 会出现在 savedAllowed 之前，那种写法是错的。
  const unconditional = client.match(/const initialAllowed = DEFAULT_ALLOWED_ENGINES/g) ?? [];
  assert.equal(unconditional.length, 0, "the default is never assigned unconditionally");
});

check("the server exposes the saved-field list to the settings page", () => {
  const server = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  assert.ok(server.includes("userSet: userFields(descriptor.user)"), "toView reports the saved fields");
  assert.ok(server.includes("function userFields("), "and does it without shipping the whole user layer");
});

check("the client and the server seed the same engines", () => {
  // 两份独立字面量：设置页存档前的默认值，和保存前服务端的看法必须是同一套，
  // 否则用户看到的和实际生效的不一样。
  const serverList = fs.readFileSync(new URL("lib/index.js", root), "utf8")
    .match(/export const DEFAULT_ALLOWED_ENGINES = \[([\s\S]*?)\];/)[1]
    .match(/"([^"]+)"/g)
    .map((id) => id.replaceAll('"', ""));
  const clientList = client
    .match(/const DEFAULT_ALLOWED_ENGINES = \[([\s\S]*?)\];/)[1]
    .match(/"([^"]+)"/g)
    .map((id) => id.replaceAll('"', ""));
  assert.deepEqual(clientList, serverList, "both sides list the same engines in the same order");
});

// 设置页的分组名是用户读到的唯一线索。发布线曾经是 5 组，没有「选 KEY」；
// 这一组的意义是「key 可选」，写成「可选 KEY」会被读成「可选的一组 key」。
check("the whitelist has six groups, and the optional one is named right", () => {
  assert.ok(client.includes('label: { zh: "选 KEY", en: "Optional key" }'), "the optional group is labelled 选 KEY");
  assert.equal(client.includes('zh: "可选 KEY"'), false, "the ambiguous wording is gone");
  const ids = [...client.matchAll(/id: "(free|optional|key|model|summary|serp)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["free", "optional", "key", "model", "summary", "serp"], "six cost groups in order");
});
console.log(`OK: ${checks} first-install default checks passed`);
