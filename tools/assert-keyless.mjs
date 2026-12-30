// keyless 口径：一个能力，一处定义，三处消费。
//
// 这个断言存在的理由：#189 指出同一个事实（哪些引擎不用 key 就能跑）被写了三遍——
// engine_meta.js 的 free 标记、客户端的两份手写清单（NO_KEY_ENGINES /
// OPTIONAL_KEY_ENGINES）、以及 README 的额度分级表——三份互不一致。
//
// 现在只在 engine_meta.js 定义一次，客户端从 describe 读。这个文件钉住三件事：
//   1. 服务端那份清单与真实接线一致（有 key 守卫的不会出现在 keyless 里）；
//   2. 客户端不再自己维护清单；
//   3. 客户端残留的静态角标与服务端推导一致（漂移会红，而不是悄悄显示错的角标）。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ALL_ENGINES,
  KEYLESS_ENGINES,
  KEY_REQUIRED_ENGINES,
  OPTIONAL_KEY_ENGINES,
  SETUP_REQUIRED_ENGINES,
  ENGINE_CAPABILITIES,
} from "../lib/engine_meta.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const client = fs.readFileSync(path.join(root, "lib", "client.js"), "utf8").replace(/\r\n/g, "\n");
const index = fs.readFileSync(path.join(root, "lib", "index.js"), "utf8").replace(/\r\n/g, "\n");
const mcp = fs.readFileSync(path.join(root, "lib", "mcp_engines.js"), "utf8").replace(/\r\n/g, "\n");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// ---------------------------------------------------------------- 服务端定义
check("keyless 与需要 key 两类互斥且穷尽", () => {
  const overlap = KEYLESS_ENGINES.filter((id) => KEY_REQUIRED_ENGINES.includes(id));
  assert.deepEqual(overlap, [], "同一个引擎不能既 keyless 又需要 key");
  assert.equal(new Set(KEYLESS_ENGINES).size, KEYLESS_ENGINES.length, "keyless 不能有重复");
  assert.equal(KEYLESS_ENGINES.length + KEY_REQUIRED_ENGINES.length, ALL_ENGINES.length, "两类合起来正好是全部引擎");
});

check("每个引擎都有能力条目", () => {
  assert.equal(ENGINE_CAPABILITIES.length, ALL_ENGINES.length - 8, "BASE 引擎各一条（8 个 HTML 家族在 serp_engines.js）");
  for (const cap of ENGINE_CAPABILITIES) {
    assert.equal(typeof cap.keyless, "boolean", `${cap.id} 的 keyless 必须是布尔`);
  }
});

check("optionalKey 只出现在 keyless 里", () => {
  // 「可选凭据」的前提是「不配也能跑」。反过来说，需要 key 的引擎没有「可选」这回事。
  for (const id of OPTIONAL_KEY_ENGINES) {
    assert.ok(KEYLESS_ENGINES.includes(id), `${id} 标了可选凭据，就必须同时是 keyless`);
  }
  assert.equal(new Set(OPTIONAL_KEY_ENGINES).size, OPTIONAL_KEY_ENGINES.length);
});

check("需要额外安装的引擎仍是 keyless", () => {
  // degoog 要自建实例、agy 要本机 CLI：两者都不花钱，但都不是开箱即用。
  // 分开表达就是为了不把「免凭据」说成「零配置」。
  assert.deepEqual(SETUP_REQUIRED_ENGINES.sort(), ["agy", "degoog"]);
  for (const id of SETUP_REQUIRED_ENGINES) assert.ok(KEYLESS_ENGINES.includes(id), `${id} 不需要 key`);
});

// ---------------------------------------------------------- 与真实接线对照
check("keyless 清单与 engineRunners 的 key 守卫一致", () => {
  const start = index.indexOf("const engineRunners = {");
  assert.ok(start > 0, "engineRunners 不见了");
  const end = index.indexOf("\n  };", start);
  const block = index.slice(start, end);

  const marks = [...block.matchAll(/\n {4}(?:"([a-z0-9_-]+)"|([a-z0-9_-]+)):/g)].map((m) => ({ id: m[1] ?? m[2], at: m.index }));
  const bodies = new Map();
  for (let i = 0; i < marks.length; i += 1) {
    const to = i + 1 < marks.length ? marks[i + 1].at : block.length;
    bodies.set(marks[i].id, block.slice(marks[i].at, to));
  }
  assert.ok(bodies.size >= 29, `只解析到 ${bodies.size} 个 runner，解析方式失效了`);

  // A KEY guard means "no credential, no run". A setup guard (agy's missing CLI,
  // a self-hosted instance) is a different thing and is allowed in a keyless
  // engine: that is exactly why `setup` is its own field.
  const hardKeyGuard = (id) => {
    const b = bodies.get(id);
    if (b === undefined) return null;
    return /if \(!key\)\s*throw new EngineSkip/.test(b) || /requireEngineKey\(/.test(b);
  };

  for (const id of KEY_REQUIRED_ENGINES) {
    const hard = hardKeyGuard(id);
    if (hard === null) continue; // SERP 家族与无 runner 的引擎在这里没有分支
    assert.equal(hard, true, `${id} 被标成需要 key，但 runner 里没有缺 key 就跳过的守卫`);
  }
  for (const id of KEYLESS_ENGINES) {
    const hard = hardKeyGuard(id);
    if (hard === null) continue;
    assert.equal(hard, false, `${id} 被标成 keyless，但 runner 缺 key 就直接抛错`);
  }
});

check("需要额外安装的引擎在 runner 里真的有安装检查", () => {
  // 反过来钉一次：凡是标了 setup 的，就必须有真的检查，
  // 否则「需要额外安装」只是一句文档。
  const start = index.indexOf("const engineRunners = {");
  const end = index.indexOf("\n  };", start);
  const block = index.slice(start, end);
  assert.match(block, /if \(!agyAvailable\(\)\)/, "agy 必须在 runner 里检查 CLI 是否可用");
  const degoogAt = block.indexOf("degoog:");
  const degoogBody = block.slice(degoogAt, degoogAt + 600);
  // 实例列表随 cfg 一起传下去（degoogInstances），空列表由引擎自己报错。
  assert.match(degoogBody, /\.\.\.cfg/, "degoog 必须把配置（含 degoogInstances）传下去");
});

// -------------------------------------------------------------- 客户端不再抄
check("客户端不再维护自己的免 key / 可选 key 清单", () => {
  // 只认「定义」，不认注释：注释里提到旧名字是说明，不是残留。
  assert.equal(/const NO_KEY_ENGINES\s*=/.test(client), false, "客户端不该再定义 NO_KEY_ENGINES");
  assert.equal(/const OPTIONAL_KEY_ENGINES\s*=\s*\[/.test(client), false, "客户端不该再有手写的可选 key 列表");
  assert.match(client, /engineCapabilities\.keyless\.includes\(id\)/, "key 状态要读服务端清单");
  assert.match(client, /engineCapabilities\.optionalKey\.includes\(id\)/, "可选凭据要读服务端清单");
});

check("describe 把两份清单发给客户端", () => {
  assert.match(index, /keylessEngines: KEYLESS_ENGINES/, "describe 必须回 keylessEngines");
  assert.match(index, /optionalKeyEngines: OPTIONAL_KEY_ENGINES/, "describe 必须回 optionalKeyEngines");
  assert.match(index, /engineCapabilities: ENGINE_CAPABILITIES/, "describe 必须回逐引擎能力");
});

check("读不到清单时不会把需要 key 的引擎显示成免 key", () => {
  // 空清单 → capabilityBadge 返回 null → 退回静态角标。
  // 这条防的是「服务端没下发就当成全部 keyless」这种反向兜底。
  assert.match(client, /if \(serverEngineCaps\.keyless\.length === 0\) return null;/, "空清单必须退回静态角标，而不是猜 FREE");
});

// ------------------------------------------------------- 静态角标与服务端一致
check("客户端残留的静态角标与服务端推导一致", async () => {
  // 客户端现已直接从 lib/engine_meta.js 的 ENGINE_REGISTRY 派生，这里直接核对注册表自身。
  const { ENGINE_REGISTRY } = await import("../lib/engine_meta.js");
  assert.ok(ENGINE_REGISTRY.length > 30, `ENGINE_REGISTRY 只有 ${ENGINE_REGISTRY.length} 项`);

  const structural = new Set(["AUTO", "MULTI", "EXT", "HTML", "CLI"]);
  const byId = new Map(ENGINE_REGISTRY.map((entry) => [entry.id, entry.badge]));
  for (const id of ALL_ENGINES) {
    const badge = byId.get(id);
    assert.ok(badge, `${id} 缺少 badge`);
    if (structural.has(badge)) continue;
    const expected = KEYLESS_ENGINES.includes(id) ? "FREE" : "API KEY";
    assert.equal(badge, expected, `${id} 的静态角标是 ${badge}，服务端推导是 ${expected}`);
  }
});

// ---------------------------------------------------------------- MCP 侧同步
check("MCP 的分组也来自同一份定义", () => {
  assert.match(mcp, /MCP_KEYED_ENGINES = KEY_REQUIRED_ENGINES\.filter/, "MCP 的需要 key 组要派生，不要手写");
  assert.match(mcp, /MCP_HOSTED_ENGINES = SETUP_REQUIRED_ENGINES\.filter/, "MCP 的自建组要派生");
  assert.equal(/export const MCP_KEYED_ENGINES = \[\n\s+"google"/.test(mcp), false, "手写列表必须已删除");
});

check("FREE_ENGINES 这个名字已经不存在", () => {
  // 它同时被读成「免费」和「免凭据」，正是这次要拆开的东西。
  // MCP_FREE_ENGINES 是另一件事（MCP 的 auto 候选，只有三个），不算残留。
  const files = ["lib/engine_meta.js", "lib/index.js", "tools/assert-engines.mjs", "tools/assert-engine-modules.mjs"];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(/(^|[^_])FREE_ENGINES/.test(text), false, `${rel} 里还有 FREE_ENGINES`);
  }
});

console.log(`OK: ${checks} keyless checks passed`);
