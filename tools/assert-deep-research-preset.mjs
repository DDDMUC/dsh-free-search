// Native DSH `deep-research` preset: additive single-prompt methodology,
// standard composition cloning, non-enumerable methods loading, and lifecycle.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEEP_RESEARCH_PRESET_ID,
  DEEP_RESEARCH_SECTION_NAME,
  DEFAULT_METHODS,
  apply,
  buildDeepResearchPresetDefinition,
  buildDeepResearchPromptSection,
  isAllowedDeepResearchSection,
  loadMethodsText,
  registerDeepResearchPreset,
  resolveDeepResearchPromptPage,
} from "../lib/deep_research_preset.js";
import { loadResearchProvider } from "../lib/external_research.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-dr-preset-"));
process.on("exit", () => fs.rmSync(tmpRoot, { recursive: true, force: true }));

await check("apply registers an additive prompt section without stripping prompts or tools", () => {
  const sections = [];
  let suppressed = false;
  let restricted = false;
  const cleanups = [];
  const ctx = {
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    },
    systemPrompt: {
      section(def) {
        sections.push(def);
        return () => {
          def.disposed = true;
        };
      },
      suppressRuntimeContext() {
        suppressed = true;
      },
    },
    tools: {
      restrict() {
        restricted = true;
      },
    },
  };
  apply(ctx, { methodsText: "# Custom\n1. Verify.", rounds: 3, subagents: 2 });
  assert.equal(sections.length, 1);
  assert.equal(sections[0].name, DEEP_RESEARCH_SECTION_NAME);
  assert.equal(sections[0].order, 50);
  assert.equal(sections[0].interpolate, false);
  assert.equal(sections[0].complete, undefined);
  assert.match(sections[0].text, /# Custom\n1\. Verify\./);
  assert.doesNotMatch(sections[0].text, /Default budget is/i);
  assert.match(sections[0].text, /Constraints:/);
  assert.match(sections[0].text, /up to 2 at a time/);
  assert.equal(suppressed, false);
  assert.equal(restricted, false);
  cleanups[0]();
  assert.equal(sections[0].disposed, true);
});

await check("apply filters unrelated plugin/MCP sections while keeping DSH core, free-search and runtime contexts", async () => {
  const listeners = new Map();
  let filterDisposed = false;
  const ctx = {
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === "function") ctx._cleanup = cleanup;
    },
    on(event, fn) {
      listeners.set(event, fn);
      return () => {
        filterDisposed = true;
        listeners.delete(event);
      };
    },
    systemPrompt: {
      section() { return () => {}; },
    },
    tools: {
      register() { return () => {}; },
    },
  };
  apply(ctx, { rounds: 2, subagents: 1 });
  const handler = listeners.get("system-prompt/assemble");
  assert.equal(typeof handler, "function");
  const sample = {
    sections: [
      { name: "harness:identity", text: "id" },
      { name: "deployment:persona-prefix", text: "persona" },
      { name: "deployment:persona-suffix", text: "suffix" },
      { name: "behavior:progress-updates", text: "progress" },
      { name: "ui:deliverable-file-references", text: "refs-ui" },
      { name: "free-search:deep-research", text: "dr" },
      { name: "free-search:engines", text: "engines" },
      { name: "tool:pwsh", text: "pwsh" },
      { name: "tool:subagent", text: "subagent" },
      { name: "context:file-reference", text: "refs" },
      { name: "plan:policy", text: "plan" },
      { name: "plugin:dsh-power-menu", text: "power" },
      { name: "plugin:task-board", text: "board" },
      { name: "eac-design-world:production", text: "eac" },
      { name: "mcp-resource-servers", text: "mcp-res" },
      { name: "mcp:synthv", text: "synthv" },
      { name: "computer-use:dsh-cua", text: "cua" },
    ],
    contexts: [
      { name: "working-directory:current", text: "cwd" },
      { name: "sage-mem:recall", text: "mem" },
    ],
    variables: { model: "x" },
  };
  const out = await handler(sample, {}, async () => sample);
  assert.deepEqual(out.sections.map((s) => s.name), [
    "harness:identity",
    "deployment:persona-prefix",
    "deployment:persona-suffix",
    "behavior:progress-updates",
    "ui:deliverable-file-references",
    "free-search:deep-research",
    "free-search:engines",
    "tool:pwsh",
    "tool:subagent",
    "context:file-reference",
    "plan:policy",
  ]);
  assert.deepEqual(out.contexts, sample.contexts, "all runtime-context snapshots remain untouched");
  assert.equal(isAllowedDeepResearchSection("plugin:dsh-ssh"), false);
  assert.equal(isAllowedDeepResearchSection("mcp:github"), false);
  assert.equal(isAllowedDeepResearchSection("free-search:custom"), true);
  ctx._cleanup();
  assert.equal(filterDisposed, true);
});

await check("prompt section respects subagents=0 and default methods fallback", () => {
  const text = buildDeepResearchPromptSection({ subagents: 0, rounds: 99 });
  assert.match(text, /Draft one comprehensive plan first/);
  assert.doesNotMatch(text, /round budget|Default budget is|\b10 round/i);
  assert.match(text, /ask_user_question/);
  assert.match(text, /create_goal/);
  assert.match(text, /Do NOT paste the full report into chat by default/);
  assert.match(text, /Do not dispatch subagents/);
  assert.match(text, /## Sources/);
});

await check("loadResearchProvider attaches non-enumerable packageDir and loadMethodsText reads methods.md", async () => {
  const pkgDir = path.join(tmpRoot, "ext-dr");
  fs.mkdirSync(path.join(pkgDir, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, "package.json"),
    JSON.stringify({ name: "ext-dr", version: "0.1.0", dsh: { freeResearch: "./lib/provider.js" } }),
  );
  fs.writeFileSync(
    path.join(pkgDir, "methods.md"),
    "# Extension Method\n1. Read primary sources.\n",
  );
  fs.writeFileSync(
    path.join(pkgDir, "lib", "provider.js"),
    `export const freeResearchProvider = { apiVersion: 1, id: "dr", label: { en: "DR" }, async research() { return { report: "ok" }; } };`,
  );
  const loaded = await loadResearchProvider("ext-dr", pkgDir);
  assert.equal(Object.keys(loaded.provider).includes("packageDir"), false);
  assert.equal(JSON.parse(JSON.stringify(loaded.provider)).packageDir, undefined);
  assert.equal(loaded.provider.packageDir, pkgDir);
  assert.equal(loadMethodsText([loaded.provider]), "# Extension Method\n1. Read primary sources.");
  assert.equal(loadMethodsText([]), DEFAULT_METHODS);
});

await check("buildDeepResearchPresetDefinition clones standard plugins and anchors createRequire(baseUrl)", () => {
  const expr = "createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')";
  const originalPlugins = [
    { id: "persona", name: "@deepseek-ai/dsh-persona", config: { prefix: "hello" } },
    { id: "skill-filesystem", name: "@deepseek-ai/dsh-skill-filesystem", config: { customSkillDirs: [{ __jsExpr: expr }] } },
  ];
  const ctx = {
    loader: {
      entries() {
        return [
          {
            options: {
              name: "@deepseek-ai/dsh-agent-preset",
              config: { id: "standard", plugins: originalPlugins },
            },
            parent: { tree: { ctx: { baseUrl: "file:///opt/dsh/package.json" } } },
          },
        ];
      },
    },
  };
  const def = buildDeepResearchPresetDefinition({
    ctx,
    providers: [],
    config: { promptToolsLang: "zh", deepResearchSubagents: 3 },
    modulePath: "C:\\plugins\\free-search\\lib\\deep_research_preset.js",
  });
  assert.equal(def.id, DEEP_RESEARCH_PRESET_ID);
  assert.equal(def.name, "深度研究");
  assert.equal(def.plugins.length, 3);
  assert.equal(
    def.plugins[1].config.customSkillDirs[0].__jsExpr,
    'createRequire("file:///opt/dsh/package.json").resolve(\'@deepseek-ai/dsh-agent-preset/package.json\')',
  );
  // Original entry must remain untouched.
  assert.equal(originalPlugins[1].config.customSkillDirs[0].__jsExpr, expr);
  assert.equal(def.plugins[2].id, "free-search-deep-research");
  assert.equal(def.plugins[2].name, "C:/plugins/free-search/lib/deep_research_preset.js");
  assert.equal(def.plugins[2].config.subagents, 3);
});

await check("buildDeepResearchPresetDefinition falls back cleanly when preset-standard is absent", () => {
  const def = buildDeepResearchPresetDefinition({ ctx: {}, providers: [], config: { promptToolsLang: "en" } });
  assert.equal(def.id, "deep-research");
  assert.equal(def.name, "Deep Research");
  assert.ok(def.plugins.some((row) => row.id === "persona"));
  assert.ok(def.plugins.some((row) => row.id === "tool-web"));
  assert.ok(def.plugins.some((row) => row.id === "compaction"));
  assert.ok(def.plugins.some((row) => row.id === "delegation"));
  assert.equal(def.plugins.at(-1).id, "free-search-deep-research");
});

await check("registerDeepResearchPreset syncs lifecycle on install, settings change, uninstall, and teardown", async () => {
  let providers = [];
  let cfg = { promptToolsLang: "zh", deepResearchSubagents: 4 };
  let settingsHandler = null;
  let teardown = null;
  const events = [];
  let nextId = 0;

  const pctx = {
    agentPresets: {
      async register(def) {
        const seq = ++nextId;
        events.push(`register:${seq}:${def.id}:${def.name}:${def.plugins.at(-1).config.subagents}`);
        return async () => {
          events.push(`unregister:${seq}:${def.id}`);
        };
      },
    },
    effect(fn) {
      teardown = fn();
    },
    on(event, handler) {
      if (event === "settings/document-updated") settingsHandler = handler;
    },
  };
  const ctx = {
    inject(services, cb) {
      assert.deepEqual(services, ["agentPresets"]);
      cb(pctx);
    },
  };
  const handle = registerDeepResearchPreset(ctx, {
    getProviders: () => providers,
    getConfig: () => cfg,
    ns: "free-search",
  });
  const flush = () => new Promise((r) => setTimeout(r, 20));
  await flush();
  assert.deepEqual(events, []);

  providers = [{ id: "deepresearch" }];
  handle.refresh();
  await flush();
  assert.deepEqual(events, ["register:1:deep-research:深度研究:4"]);

  // Identical state does not churn the registration.
  handle.refresh();
  await flush();
  assert.equal(events.length, 1);

  // Settings change triggers clean unregister + register.
  cfg = { promptToolsLang: "en", deepResearchSubagents: 2 };
  settingsHandler("free-search");
  await flush();
  assert.deepEqual(events, [
    "register:1:deep-research:深度研究:4",
    "unregister:1:deep-research",
    "register:2:deep-research:Deep Research:2",
  ]);

  // Flipping to a user page (index 4, after zh/zh-TW/en/ru) triggers clean unregister + register.
  cfg = {
    promptToolsLang: "en",
    deepResearchSubagents: 2,
    deepResearchPromptPages: ["# My custom user page prompt"],
    deepResearchPromptIndex: 4,
  };
  settingsHandler("free-search");
  await flush();
  assert.deepEqual(events.slice(-2), [
    "unregister:2:deep-research",
    "register:3:deep-research:Deep Research:2",
  ]);

  // Removing extension unregisters the preset.
  providers = [];
  handle.refresh();
  await flush();
  assert.deepEqual(events, [
    "register:1:deep-research:深度研究:4",
    "unregister:1:deep-research",
    "register:2:deep-research:Deep Research:2",
    "unregister:2:deep-research",
    "register:3:deep-research:Deep Research:2",
    "unregister:3:deep-research",
  ]);

  // Re-register then tear down fiber.
  providers = [{ id: "deepresearch" }];
  handle.refresh();
  await flush();
  await teardown();
  assert.deepEqual(events.at(-1), "unregister:4:deep-research");
});

await check("prompt section supports zh/en/ru and preserves custom extension methods", () => {
  const en = buildDeepResearchPromptSection({ lang: "en", subagents: 4 });
  assert.ok(en.startsWith("Agent preset mode: Deep Research\n"));
  assert.match(en, /Draft one comprehensive plan first/);
  assert.match(en, /at least two levels/);
  assert.match(en, /ONLY two options: "Revise plan" and "Start research"/);
  const zh = buildDeepResearchPromptSection({ lang: "zh", subagents: 4 });
  assert.ok(zh.startsWith("Agent预设模式：深度研究\n\n###### 用户要求调研/研究等时，按以下步骤执行：\n"));
  assert.match(zh, /1\. \*\*先拟定唯一全面方案。\*\*/);
  assert.match(zh, /调研方案应早于本地和云端调研。/);
  assert.match(zh, /3\. \*\*设置目标。\*\*/);
  assert.doesNotMatch(zh, /默认预算为/);
  assert.match(zh, /至少两层深度/);
  assert.match(zh, /ask_user_question/);
  assert.match(zh, /「修改方案」/);
  assert.match(zh, /「开始研究」/);
  assert.match(zh, /选项\*\*只能有两个\*\*/);
  assert.match(zh, /create_goal/);
  assert.match(zh, /present/);
  assert.match(zh, /默认不在对话输出报告全文/);
  assert.match(zh, /最多同时派发 4 个/);
  const zhOff = buildDeepResearchPromptSection({ lang: "zh", subagents: 0 });
  assert.match(zhOff, /不要派发子代理/);
  const ru = buildDeepResearchPromptSection({ lang: "ru", subagents: 3 });
  assert.ok(ru.startsWith("Режим пресета агента: Глубокое исследование\n"));
  assert.match(ru, /3\. \*\*Поставьте цель\.\*\*/);
  assert.doesNotMatch(ru, /Бюджет по умолчанию/);
  assert.match(ru, /ТОЛЬКО два варианта: «Изменить план» и «Начать исследование»/);
  assert.match(ru, /ask_user_question/);
  assert.match(ru, /create_goal/);
  assert.match(ru, /present/);
  assert.match(ru, /не более 3 параллельно/);
  const custom = buildDeepResearchPromptSection({ lang: "zh", methodsText: "# Custom\n1. Only custom." });
  assert.match(custom, /# Custom\n1\. Only custom\./);
  assert.match(custom, /执行约束：/);
});

await check("legacy methods.md from the bundled extension is ignored while custom extension methods still load", () => {
  const pkgDir = path.join(tmpRoot, "ext-dr-legacy");
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.writeFileSync(path.join(pkgDir, "methods.md"), "# Legacy Method\n1. Old English method.\n");
  const builtin = {
    id: "deepresearch",
    packageName: "dsh-free-search-research-deepresearch",
    packageDir: pkgDir,
  };
  assert.equal(loadMethodsText([builtin]), DEFAULT_METHODS);
  const zh = buildDeepResearchPromptSection({ lang: "zh", methodsText: loadMethodsText([builtin]), subagents: 4 });
  assert.match(zh, /先拟定唯一全面方案/);
  assert.doesNotMatch(zh, /Legacy Method/);
  const page = resolveDeepResearchPromptPage({
    config: { promptLanguage: "zh" },
    methodsText: loadMethodsText([builtin]),
    subagents: 4,
  });
  assert.match(page.text, /先拟定唯一全面方案/);
  assert.doesNotMatch(page.text, /Legacy Method/);

  const custom = { id: "custom", packageName: "ext-custom", packageDir: pkgDir };
  assert.equal(loadMethodsText([custom]), "# Legacy Method\n1. Old English method.");
});

await check("resolveDeepResearchPromptPage and apply follow the paged prompt contract", () => {
  const zhPage = resolveDeepResearchPromptPage({ config: { deepResearchPromptPages: [], deepResearchPromptIndex: 0 } });
  const zhTwPage = resolveDeepResearchPromptPage({ config: { deepResearchPromptPages: [], deepResearchPromptIndex: 1 } });
  const enPage = resolveDeepResearchPromptPage({ config: { deepResearchPromptPages: [], deepResearchPromptIndex: 2 } });
  const ruPage = resolveDeepResearchPromptPage({ config: { deepResearchPromptPages: [], deepResearchPromptIndex: 3 } });
  const userPage = resolveDeepResearchPromptPage({ config: { deepResearchPromptPages: ["  自定义第5页  "], deepResearchPromptIndex: 4 } });
  const emptyUserPage = resolveDeepResearchPromptPage({ config: { deepResearchPromptPages: ["   "], deepResearchPromptIndex: 4 } });
  assert.match(zhPage.text, /先拟定唯一全面方案/);
  assert.match(zhTwPage.text, /先擬定唯一全面方案/);
  assert.match(enPage.text, /Draft one comprehensive plan first/);
  assert.match(ruPage.text, /Сначала один всесторонний план/);
  assert.equal(userPage.text, "自定义第5页");
  assert.equal(emptyUserPage.text, "");

  const sections = [];
  const ctx = {
    effect(fn) {
      fn();
    },
    systemPrompt: {
      section(def) {
        sections.push(def);
        return () => {};
      },
    },
  };
  apply(ctx, { promptText: userPage.text });
  assert.equal(sections.length, 1);
  assert.equal(sections[0].text, "自定义第5页");
  apply(ctx, { promptText: emptyUserPage.text });
  assert.equal(sections.length, 1, "empty user page injects no prompt section");
});

await check("settings UI renders deep-research prompt via shared renderPromptSegment with optional fold only", () => {
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(client, /const \[drPromptOpen, setDrPromptOpen\] = react\.useState\(false\);/);
  assert.equal(client.includes("renderDeepResearchPresetSegment"), false, "reuses shared renderPromptSegment directly");
  assert.match(client, /deepResearchPromptPages/);
  assert.match(client, /deepResearchPromptIndex/);
  assert.match(client, /fold: \{ open: drPromptOpen, setOpen: setDrPromptOpen \}/);
  assert.match(client, /showScope\("sys"\) \? renderPromptSegment\(promptSegments\[2\]\) : null,\s*\n\s*researchInstalled\.length > 0 && showScope\("sys"\) \? renderPromptSegment\(deepResearchPromptSegment\) : null,/);
  assert.match(client, /renderPromptPager\(segment\)/);
  assert.match(client, /readOnly: kind !== "user"/);
  assert.match(client, /先拟定唯一全面方案/);
  assert.match(client, /Поставьте цель/);
  assert.match(client, /runtimeDeepResearchPreset: "深度研究预设提示词"/);
});

await check("server bundle wires registerDeepResearchPreset and refreshDeepResearchPreset", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /import \{[^}]*\bregisterDeepResearchPreset\b[^}]*\} from ["']\.\/deep_research_preset\.js["']/);
  assert.match(index, /registerDeepResearchPreset\(ctx, \{/);
  assert.match(index, /refreshDeepResearchPreset\(\);/);
  assert.match(index, /refreshDeepResearchPreset = deepResearchPreset\.refresh;/);
});

console.log(`OK: ${checks} deep-research preset checks passed`);
