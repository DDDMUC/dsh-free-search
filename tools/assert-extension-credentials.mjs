// 扩展区的凭据输入框：装好之后必须能在这里填 key，不用去改 YAML。
//
// 关键约束：凭据名**只能来自引擎包自己的 requiresKey**，客户端不许写死；
// 写入必须走现成的 credentials-set 路由（服务端 KEY_REF_MAP 里已由
// setExternalEngines 补上这些名字），不能另开一条写凭据的通道。
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const extensionsHandler = () => {
  const at = index.indexOf("async extensions()");
  assert.ok(at > 0, "the extensions handler is missing");
  return index.slice(at, at + 2200);
};

check("the server reports which declared keys are configured", () => {
  const block = extensionsHandler();
  assert.match(block, /keysConfigured/, "the page needs to know whether a key is set");
  assert.match(block, /credentials\.resolve|credentialsSvc\.resolve/, "it probes the credential center, not config");
  assert.match(block, /credentialsAvailable/);
  // 只探测已装引擎声明过的名字，不遍历整张表。
  assert.match(block, /installed\.flatMap\(\(engine\) => \(Array\.isArray\(engine\.requiresKey\)/);
});

check("the client renders one input per declared key, not a hard-coded list", () => {
  const section = client.slice(client.indexOf('"data-dsh-section": "extensions"'), client.indexOf('"data-dsh-section": "extensions"') + 14000);
  assert.match(section, /const names = Array\.isArray\(engine\.requiresKey\) \? engine\.requiresKey : \[\]/);
  assert.match(section, /names\.map\(\(name, index\) =>/, "inputs follow the engine's declaration");
  assert.equal(/WEBZ_API_TOKEN/.test(section), false, "the client must not name a specific credential");
});

check("an installed engine row matches the built-in engine row", () => {
  // 已装与可安装共用同一行的几何（dshfs-extRow）：装与卸不是两种布局。
  // 行内的名称、状态点、key 输入仍复用内置引擎那套 class。
  const section = client.slice(client.indexOf('"data-dsh-section": "extensions"'), client.indexOf('"data-dsh-section": "extensions"') + 14000);
  const installed = section.slice(section.indexOf("extensions.installed.map"), section.indexOf("extensions.failures.length"));
  assert.match(installed, /className: "dshfs-extRow"/, "installed and installable rows share one shape");
  assert.match(installed, /className: "dshfs-priorityName"/, "the name must reuse the built-in name class");
  assert.match(installed, /dshfs-keyStatus dshfs-keyStatus-/, "the row needs the 8px status dot, not a text label");
  assert.equal(/className: "dshfs-check"/.test(installed), false, "no checkbox here: enabling lives in the whitelist section");
  // key 输入框不在这里：装好的扩展会出现在回退链清单末尾，那一行才是填写入口。
  // 两处都放会让人以为要填两遍，而且把这一块撑到整行宽。
  assert.equal(/className: "dshfs-priorityKey"/.test(installed), false, "no duplicate key input in the extension section");
  assert.match(installed, /className: "dshfs-extKeyWhere"/, "it points at the fallback chain instead");
  // 角标是内置引擎的 badge；外部包的名字由包自己给，不该再拼一个 (API KEY)。
  assert.equal(/\(API KEY\)/.test(installed), false, "no synthetic API KEY badge on external engines");
  assert.match(installed, /className: "dshfs-extAction"/, "the action slot is shared with the installable row");
});

check("saving a key goes through the existing credentials route", () => {
  // One Save for the whole form: the external names are collected from the
  // installed engines and written through the same credentials-set route as the
  // built-ins. The per-row save path is gone.
  assert.equal(/const saveExternalKey = async \(name\) =>/.test(client), false, "the per-row save path must be removed");
  assert.match(client, /await bridgeCredentialsSet\(name, value\)/, "reuse credentials-set, do not invent a route");
  assert.match(client, /await loadExtensions\(\)/, "refresh states after saving");
});

check("the draft is masked and cleared once it has been written", () => {
  // key 输入现在在回退链那一行（renderEngineKeyInput 认识外部引擎）。
  const at = client.indexOf("const renderEngineKeyInput = (id) =>");
  assert.ok(at > 0, "renderEngineKeyInput is missing");
  const end = client.indexOf("\n      };", at);
  const section = client.slice(at, end > at ? end : at + 2000);

  // A <textarea> is not a password input, so the draft must never be rendered
  // in clear: it is masked with a placeholder.
  assert.match(section, /placeholder: configured \? "••••••••"/, "a stored key must render as dots");
  assert.match(client, /for \(const name of written\) delete next\[name\]/, "clear the draft after a successful save");

  // 扩展分区不再重复放输入框，只留一句「去哪里填」。
  const extAt = client.lastIndexOf('"data-dsh-section": "extensions"');
  const extBlock = client.slice(extAt, extAt + 16000);
  assert.equal(
    /placeholder: configured \? "••••••••"/.test(extBlock),
    false,
    "the extension section no longer duplicates the key input",
  );
});

check("the declared key is what the engine actually receives", () => {
  // 服务端把 keys 按名字交给引擎；界面里输入的名字与 runner 读的名字同源。
  const at = index.indexOf("const registerExternalEngine");
  const block = index.slice(at, at + 900);
  assert.match(block, /externalCredentialNames\(engine\)/);
  assert.match(block, /keys\[name\] = value/);
});

console.log(`OK: ${checks} extension credential checks passed`);
