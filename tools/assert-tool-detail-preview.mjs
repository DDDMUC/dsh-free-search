// 工具行「详情」展开区：只读预览模型真正读到的 description + 参数说明。
//
// 关键约束：预览不再内联一份文案副本，而是直接复用服务端 lib/prompt_i18n.js
// 的 toolCopy / toolParam；这里检查客户端确实走共享实现、参数类型表完整，且
// 插值变量与服务端一致。
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
const pi = await import(new URL("lib/prompt_i18n.js", root));
const idx = await import(new URL("lib/index.js", root));
const domain = await import(new URL("lib/domain_engines.js", root));
const { DOMAIN_ENGINE_IDS } = await import(new URL("lib/domain_meta.js", root));
const { SCHOLAR_ALL_SOURCES, SCHOLAR_SORTS } = await import(new URL("lib/scholar_sources.js", root));

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const ENGINE_IDS_PROMPT = idx.ALL_ENGINES.join(", ");
// 与服务端注册处同样的插值变量，缺一个就会渲染成 undefined。
const VARS = {
  "free_search_test.engines": { ids: ENGINE_IDS_PROMPT },
  "advanced_search.engine": { ids: ENGINE_IDS_PROMPT },
  "multi_search.maxResults": { limit: 20 },
  "domain_search.engine": { ids: DOMAIN_ENGINE_IDS.join(", ") },
  "domain_search.sources": { ids: SCHOLAR_ALL_SOURCES.join(", ") },
  "domain_search.sort": { ids: SCHOLAR_SORTS.join(", ") },
};

check("tool detail preview reuses the shared prompt_i18n copy", () => {
  assert.equal(client.includes("const TOOL_COPY = "), false, "the inline TOOL_COPY duplicate must be gone");
  assert.match(client, /const buildToolDetails = \(lang\) =>/, "the client builds tool details from shared copy");
  assert.match(client, /toolParam\(lang, id, name,/, "and calls the shared toolParam interpolator");

  const at = client.indexOf("const TOOL_PARAM_TYPES = ");
  assert.ok(at > 0, "TOOL_PARAM_TYPES is missing");
  const open = client.indexOf("{", at);
  let depth = 0;
  let close = -1;
  for (let i = open; i < client.length; i++) {
    if (client[i] === "{") depth++;
    else if (client[i] === "}") {
      depth--;
      if (depth === 0) { close = i; break; }
    }
  }
  assert.ok(close > open, "TOOL_PARAM_TYPES must be a complete object literal");
  const types = new Function(`return (${client.slice(open, close + 1)});`)();
  assert.deepEqual(Object.keys(types).sort(), [...idx.TOOL_IDS].sort(), "every tool has a parameter type map");
  for (const id of idx.TOOL_IDS) {
    assert.deepEqual(
      Object.keys(types[id]).sort(),
      Object.keys(pi.toolCopy("en", id).params).sort(),
      `${id} parameter types must cover every shared parameter`,
    );
  }
});

check("interpolation inputs match the server", () => {
  assert.deepEqual(
    [...DOMAIN_ENGINE_IDS],
    Object.keys(domain.ENGINES),
    "DOMAIN_ENGINE_IDS must stay in the exact order of domain_search ENGINES",
  );
  assert.match(
    pi.toolParam("en", "domain_search", "engine", VARS["domain_search.engine"]),
    new RegExp(`One of: ${DOMAIN_ENGINE_IDS.join(", ")}\\.`),
  );
  assert.match(
    pi.toolParam("zh", "free_search_test", "engines", VARS["free_search_test.engines"]),
    new RegExp(ENGINE_IDS_PROMPT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
});

check("preview copy has no unescaped interpolation", () => {
  const bad = [];
  for (const lang of ["zh", "en", "ru"]) {
    for (const id of idx.TOOL_IDS) {
      const entry = pi.toolCopy(lang, id);
      if (/\bundefined\b/.test(entry.description)) bad.push(`${lang}/${id}.description`);
      for (const name of Object.keys(entry.params)) {
        const text = pi.toolParam(lang, id, name, VARS[`${id}.${name}`] ?? {});
        if (/\bundefined\b/.test(text)) bad.push(`${lang}/${id}.${name}`);
      }
    }
  }
  assert.deepEqual(bad, [], `unescaped interpolation: ${bad.join(", ")}`);
});

check("展开区不进入提示词（它只是界面）", () => {
  const inject = idx.composeInjectedPrompt({
    provider: "multi",
    allowedEngines: idx.ALL_ENGINES,
    promptLanguage: "zh",
    promptToolsLang: "zh",
  });
  assert.equal(
    inject.includes(pi.toolDescription("zh", "multi_search")),
    false,
    "the preview must not be injected",
  );
});

check("工具行有展开按钮与只读展开区", () => {
  assert.match(client, /className: "dshfs-toolToggle"/);
  assert.match(client, /className: "dshfs-toolBody"/);
  assert.match(client, /"aria-expanded": expanded/);
});

check("展开状态是纯界面状态，不写配置", () => {
  assert.match(client, /const \[expandedTool, setExpandedTool\] = react\.useState\(null\)/);
  // 展开/收起的点击只改界面状态。复选框的 onChange 才置 dirty —— 所以只检查
  // 展开按钮那一段的 onClick，而不是整行。
  const at = client.indexOf('className: "dshfs-toolToggle"');
  const end = client.indexOf('children: [t.toolDetailsBtn', at);
  const onClick = client.slice(at, end);
  assert.ok(onClick.includes("setExpandedTool"), "the toggle must flip the expanded state");
  assert.equal(/setDirty\(true\)/.test(onClick), false, "expanding a tool must not dirty the form");
  assert.equal(/ops\.push/.test(onClick), false, "expanding a tool must not write settings");
});

console.log(`OK: ${checks} tool-detail preview checks passed`);
