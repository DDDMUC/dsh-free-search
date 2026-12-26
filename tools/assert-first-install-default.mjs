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

check("the default set is the 19 engines that work with nothing installed", () => {
  assert.equal(DEFAULT_ALLOWED_ENGINES.length, 19);
  assert.deepEqual(
    [...DEFAULT_ALLOWED_ENGINES].sort(),
    [
      "anysearch", "baidu-html", "bing", "ddg", "ddg-lite",
      "exa", "firecrawl", "keenable", "parallel", "searxng",
      "so360", "so360-baike", "so360-image", "so360-news", "sogou",
      "tavily", "toutiao", "wechat", "you",
    ],
    "the exact 19 from the settings page",
  );
});

check("the server hands out the 19 on a machine that never configured anything", () => {
  const disabled = effectiveDisabledEngines({});
  const expected = ALL_ENGINES.filter((id) => !DEFAULT_ALLOWED_ENGINES.includes(id));
  assert.deepEqual(disabled, expected, "exactly the complement of the 19 is disabled");
  assert.equal(ALL_ENGINES.length - disabled.length, 19);
});

// agy 与 degoog 免 key，但「装完就能用」不成立：前者要本机装 Antigravity CLI
// 并登录，后者要自建实例列表。勾上它们等于给新用户两行「已启用但不可用」。
check("engines that need local setup are not pre-ticked", () => {
  assert.equal(DEFAULT_ALLOWED_ENGINES.includes("agy"), false, "agy needs the Antigravity CLI installed");
  assert.equal(DEFAULT_ALLOWED_ENGINES.includes("degoog"), false, "degoog needs a self-hosted instance list");
});

check("no paid or key-required engine is on by default", () => {
  const paid = ["brave", "zhipu", "perplexity", "serpbase", "serper", "serply", "outcrawl",
    "google", "metaso", "deepseek-official", "deepseek-tools"];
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
  const serverList = fs.readFileSync(new URL("lib/engine_meta.js", root), "utf8")
    .match(/(?:export )?const DEFAULT_ALLOWED_ENGINES = \[([\s\S]*?)\];/)[1]
    .match(/"([^"]+)"/g)
    .map((id) => id.replaceAll('"', ""));
  const clientList = client
    .match(/const DEFAULT_ALLOWED_ENGINES = \[([\s\S]*?)\];/)[1]
    .match(/"([^"]+)"/g)
    .map((id) => id.replaceAll('"', ""));
  assert.deepEqual(clientList, serverList, "both sides list the same engines in the same order");
});

// 默认链（「恢复默认顺序」回到的基线）必须和默认白名单对得上：
// 许可开了、链上却在外面，那张表就是死的——用户看到 20 行点不动的引擎。
check("the default chain only holds engines the default whitelist allows", () => {
  const meta = fs.readFileSync(new URL("lib/engine_meta.js", root), "utf8");
  const m = meta.match(/export const DEFAULT_CHAIN_ENABLED = \[([\s\S]*?)\];/);
  assert.ok(m, "DEFAULT_CHAIN_ENABLED is declared");
  const chain = m[1].match(/"([a-z0-9-]+)"/g).map((x) => x.replace(/"/g, ""));

  const outside = chain.filter((id) => !DEFAULT_ALLOWED_ENGINES.includes(id));
  assert.deepEqual(outside, [], "no chain member is outside the default whitelist");

  // 付费 / 需 key 的引擎不能默认在链上。
  assert.equal(chain.includes("brave"), false, "brave needs a key");
  assert.equal(chain.includes("metaso"), false, "metaso is billed explicit-only");
  assert.ok(chain.length > 0, "the chain is not empty");
});

console.log(`OK: ${checks} first-install default checks passed`);
