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
  assert.match(sections[0].text, /Default budget is 3 round\(s\)/);
  assert.match(sections[0].text, /up to 2 subagents in parallel/);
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
      { name: "deployment:persona", text: "persona" },
      { name: "free-search:deep-research", text: "dr" },
      { name: "free-search:engines", text: "engines" },
      { name: "tool:pwsh", text: "pwsh" },
      { name: "tool:subagent", text: "subagent" },
      { name: "context:file-reference", text: "refs" },
      { name: "plan:policy", text: "plan" },
      { name: "plugin:dsh-power-menu", text: "power" },
      { name: "plugin:task-board", text: "board" },
      { name: "eac-design-world:production", text: "eac" },
      { name: "mcp:synthv", text: "synthv" },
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
    "deployment:persona",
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
  assert.match(text, /# Deep research method/);
  assert.match(text, /Default budget is 10 round\(s\)/);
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

  // Removing extension unregisters the preset.
  providers = [];
  handle.refresh();
  await flush();
  assert.deepEqual(events, [
    "register:1:deep-research:深度研究:4",
    "unregister:1:deep-research",
    "register:2:deep-research:Deep Research:2",
    "unregister:2:deep-research",
  ]);

  // Re-register then tear down fiber.
  providers = [{ id: "deepresearch" }];
  handle.refresh();
  await flush();
  await teardown();
  assert.deepEqual(events.at(-1), "unregister:3:deep-research");
});

await check("prompt section supports zh/en/ru and preserves custom extension methods", () => {
  const zh = buildDeepResearchPromptSection({ lang: "zh", rounds: 2, subagents: 4 });
  assert.match(zh, /# 深度研究方法/);
  assert.match(zh, /默认预算为 2 轮/);
  assert.match(zh, /最多可并行派发 4 个子代理/);
  const zhOff = buildDeepResearchPromptSection({ lang: "zh", rounds: 2, subagents: 0 });
  assert.match(zhOff, /不要派发子代理/);
  const ru = buildDeepResearchPromptSection({ lang: "ru", rounds: 2, subagents: 3 });
  assert.match(ru, /# Метод глубокого исследования/);
  assert.match(ru, /до 3 субагентов/);
  const custom = buildDeepResearchPromptSection({ lang: "zh", methodsText: "# Custom\n1. Only custom." });
  assert.match(custom, /# Custom\n1\. Only custom\./);
  assert.match(custom, /执行约束：/);
});

await check("settings UI renders a default-collapsed tri-lingual card only when research is installed", () => {
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(client, /const \[drPromptOpen, setDrPromptOpen\] = react\.useState\(false\);/);
  assert.match(client, /researchInstalled\.length > 0 \? renderDeepResearchPresetSegment\(\) : null/);
  assert.match(client, /buildDeepResearchPromptSection\(\{/);
  assert.match(client, /# 深度研究方法/);
  assert.match(client, /# Метод глубокого исследования/);
  assert.match(client, /runtimeDeepResearchPreset: "深度研究预设提示词"/);
  assert.match(client, /drPromptOpen \? runtimeLangButtons\(\) : null/);
});

await check("server bundle wires registerDeepResearchPreset and refreshDeepResearchPreset", () => {
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /import \{[^}]*\bregisterDeepResearchPreset\b[^}]*\} from ["']\.\/deep_research_preset\.js["']/);
  assert.match(index, /registerDeepResearchPreset\(ctx, \{/);
  assert.match(index, /refreshDeepResearchPreset\(\);/);
  assert.match(index, /refreshDeepResearchPreset = deepResearchPreset\.refresh;/);
});

console.log(`OK: ${checks} deep-research preset checks passed`);
