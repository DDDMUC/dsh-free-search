// #194：apply 期间的注册要么全部成功，要么全部撤销。
//
// 背景：dsh 的 webServer.register 撞名会抛（普通 Error，不带 code）。原来
// bridge 路由是 `.map(...)` 成数组再返回清理函数，第 k 条抛错时数组还没赋值，
// 清理函数根本没返回，前 k-1 条路由就留在 webServer 上没人撤销。本插件下次
// 启用时会和自己的残留撞名，bridge 再也起不来，直到重启宿主。
//
// 这里用文本断言钉住「逐条交给 fiber」这个写法——那段代码要在真实 host 里跑
// 才有意义，离线测不到运行期，只能保证结构不再退回去。
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// 截出 settings bridge 那个 effect 的函数体。
const bridgeAt = index.indexOf('"free-search: settings bridge"');
assert.ok(bridgeAt > 0, "the settings bridge effect must exist");

const bridgeBlock = (() => {
  // 往前找 sctx.effect(() => { 的起点
  const marker = "const routes = makeBridgeRoutes(";
  const from = index.indexOf(marker);
  assert.ok(from > 0, "the bridge routes builder must exist");
  return index.slice(from, bridgeAt);
})();

check("bridge routes are registered one effect at a time", () => {
  // 每条路由一个 effect：第 k 条失败时，前 k-1 条随 fiber 撤销。
  assert.match(
    bridgeBlock,
    /for \(const route of routes\) \{\s*\n\s*sctx\.effect\(\(\) => sctx\.get\("webServer"\)\.register\(route\)/,
    "each route must get its own effect",
  );
});

check("the partial-registration escape hatch is gone", () => {
  // `.map(...)` 成数组再统一清理，正是 #194 描述的漏撤路径。
  assert.equal(
    /\.map\(\(route\) => .*\.register\(route\)/.test(bridgeBlock),
    false,
    "routes must not be collected with .map() before the disposers are returned",
  );
  assert.equal(
    /for \(const dispose of disposers\) dispose\(\)/.test(bridgeBlock),
    false,
    "the old bulk clean-up must be gone",
  );
  // 也不该再套 registerOnce：它会把撞名当「复用」，悄悄留下别人的路由。
  // 断言不能只查调用形式——registerOnce 作为第三个参数传进去也一样是回归。
  for (const line of bridgeBlock.split("\n")) {
    if (line.includes(".register(route)")) {
      assert.equal(
        line.includes("registerOnce"),
        false,
        "bridge routes must not go through registerOnce: " + line.trim(),
      );
    }
  }
});

check("a duplicate provider refuses to be reused", () => {
  // provider 撞名只能是别的插件占了同名 id。复用会让接管照做但搜索走对方。
  const once = index.slice(index.indexOf("const registerOnce"), index.indexOf("const current = () =>"));
  assert.match(once, /already registered by another plugin/, "the error states the cause");
  assert.equal(
    /reusing it/.test(once),
    false,
    "it must not warn-and-reuse anymore",
  );
  assert.equal(
    /return \(\) => \{\}/.test(once),
    false,
    "it must not hand back an empty disposer on a duplicate",
  );
});

console.log(`OK: ${checks} registration-atomicity checks passed`);
