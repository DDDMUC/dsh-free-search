// One-tool toolbox (extra_search). No network: hidden tools are never executed for real.
import assert from "node:assert/strict";
import fs from "node:fs";

const { apply, TOOL_IDS, composeInjectedPrompt } = await import("../lib/index.js");
const { TOOLBOX_MODES, TOOLBOX_TOOLS, toolboxModes, defineExtraSearch, argProblems } = await import("../lib/toolbox.js");

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

// Fake host: records top-level tool registrations in order and the prompt section.
function load(config) {
  const cfg = { lang: "en", provider: "ddg", ...config };
  const tools = new Map();
  const sections = [];
  const listeners = [];
  const svc = {
    settings: { mutate: async () => {}, configure() {}, describe: () => [] },
    tools: { register: (definition) => { tools.set(definition.name, definition); return () => { if (tools.get(definition.name) === definition) tools.delete(definition.name); }; } },
    systemPrompt: { section: (section) => { sections.push(section.text); return () => {}; } },
    effect: (fn) => { fn(); return () => {}; },
    on: (name, fn) => { if (name === "settings/document-updated") listeners.push(fn); },
  };
  const ctx = {
    logger: { info() {}, warn() {}, debug() {} },
    get() {},
    effect: (fn) => fn(),
    inject: (deps, cb) => { if (deps.every((dep) => ["tools", "systemPrompt", "settings"].includes(dep))) cb(svc); },
    web: { registerSearchProvider() {}, registerFetchProvider() {} },
  };
  apply(ctx, cfg);
  const emit = (ns) => { for (const fn of listeners) fn(ns); };
  return { tools, prompt: sections.at(-1) ?? "", cfg, emit };
}
const wire = (definition) => JSON.stringify({ name: definition.name, description: definition.description, parameters: definition.parameters });

const MAPPING = {
  weather: "weather",
  video: "video_search",
  domain: "domain_search",
  multi: "multi_search",
  image: "image_search",
  research: "research",
  cache: "cache_search",
  file: "file_search",
  platform: "platform_search",
  diagnose: "free_search_test",
  paper: "scholar_fulltext",
  citations: "scholar_citations",
};

await check("each mode maps to its original tool, in a fixed order", () => {
  assert.deepEqual(Object.fromEntries(TOOLBOX_MODES.map(([mode, tool]) => [mode, tool])), MAPPING);
  assert.deepEqual(TOOLBOX_MODES.map(([mode]) => mode), Object.keys(MAPPING));
  assert.equal(TOOLBOX_TOOLS.includes("advanced_search"), false, "advanced_search stays top-level");
  assert.equal(TOOLBOX_TOOLS.includes("deep_research"), false, "deep_research stays top-level");
});

await check("toolbox off: the tool list and prompt are unchanged", () => {
  const { tools, prompt } = load({});
  // Upstream registers parallel_fetch only in "ask" mode (parallelFetch: "ask");
  // in the default mode the list is TOOL_IDS without it, same order.
  assert.deepEqual([...tools.keys()], TOOL_IDS.filter((id) => id !== "parallel_fetch"), "same tools in the same order");
  assert.equal(tools.has("extra_search"), false);
  assert.equal(prompt.includes("extra_search"), false);
  assert.ok(prompt.includes("call research when"));
  assert.equal(load({ toolbox: false }).prompt, prompt);
  // In ask mode upstream also registers parallel_fetch; toolbox off keeps that.
  const ask = load({ parallelFetch: "ask" });
  assert.deepEqual([...ask.tools.keys()], TOOL_IDS, "ask mode registers every TOOL_ID, parallel_fetch included");
  assert.equal(ask.tools.has("extra_search"), false);
});

await check("toolbox on: only extra_search replaces the mapped tools", () => {
  const { tools } = load({ toolbox: true });
  assert.deepEqual([...tools.keys()], ["advanced_search", "extra_search"]);
});

await check("toolbox on: every mode reaches the real hidden definition", async () => {
  const { tools } = load({ toolbox: true });
  const extra = tools.get("extra_search");
  assert.deepEqual(extra.parameters.properties.mode.enum, Object.keys(MAPPING));
  // Unknown keys are refused before the hidden tool runs, and the error names that tool.
  for (const [mode, tool] of Object.entries(MAPPING)) {
    await assert.rejects(extra.execute({ mode, args: { zz_not_a_param: 1 } }, {}), new RegExp(`\\(${tool}\\)`));
  }
});

await check("a call runs the mapped tool's own execute, render and finalizeContent", async () => {
  const seen = [];
  const fake = (name) => ({
    name,
    parameters: { type: "object", properties: { query: { type: "string" } } },
    output: { schema: { type: "object", properties: { n: { type: "number" } } }, render: (args, value) => [{ type: "text", text: `${name}:${args.query}:${value.n}` }] },
    execute: async (args, exec) => { seen.push([name, args, exec.name, exec.arguments]); return { n: 1 }; },
    finalizeContent: (exec) => [{ type: "text", text: `final:${exec.name}` }],
  });
  const extra = defineExtraSearch({ modes: Object.keys(MAPPING), lookup: fake });
  for (const [mode, tool] of Object.entries(MAPPING)) {
    seen.length = 0;
    const call = { mode, args: { query: "q" } };
    const value = await extra.execute(call, { name: "extra_search", arguments: call, callId: "c1" });
    assert.deepEqual(seen, [[tool, { query: "q" }, tool, { query: "q" }]]);
    assert.deepEqual(extra.output.render(call, value), [{ type: "text", text: `${tool}:q:1` }]);
    assert.deepEqual(extra.finalizeContent({ name: "extra_search", arguments: call }, {}), [{ type: "text", text: `final:${tool}` }]);
  }
  // args sent as a JSON string is accepted
  seen.length = 0;
  await extra.execute({ mode: "video", args: '{"query":"q"}' }, { name: "extra_search", arguments: {} });
  assert.deepEqual(seen[0][1], { query: "q" });
});

await check("validation error returns the mapped schema plus the error, without running the tool", async () => {
  let ran = false;
  const weather = {
    name: "weather",
    parameters: { type: "object", properties: { location: { type: "string" }, days: { type: "number" } } },
    output: { schema: {}, render: () => [] },
    execute: async () => { ran = true; return {}; },
  };
  const extra = defineExtraSearch({ modes: ["weather"], lookup: () => weather });
  const schema = JSON.stringify(weather.parameters);
  await assert.rejects(extra.execute({ mode: "weather", args: { city: "Bogota" } }, {}), (error) =>
    error.message.includes('unknown argument "city"') && error.message.includes(schema));
  await assert.rejects(extra.execute({ mode: "weather", args: { location: 5 } }, {}), (error) =>
    error.message.includes("args.location") && error.message.includes(schema));
  await assert.rejects(extra.execute({ mode: "weather", args: [] }, {}), /args must be an object/);
  await assert.rejects(extra.execute({ mode: "nope", args: {} }, {}), /unknown mode "nope"/);
  assert.equal(ran, false);
  assert.deepEqual(argProblems(weather, { location: "Bogota", days: 1 }), []);
});

await check("schema and prompt are byte-identical across loads (stable cache prefix)", () => {
  const a = load({ toolbox: true });
  const b = load({ toolbox: true });
  assert.equal(wire(a.tools.get("extra_search")), wire(b.tools.get("extra_search")));
  assert.equal(a.prompt, b.prompt);
});

await check("extra_search schema stays small (<= 1100 chars on the wire)", () => {
  const size = wire(load({ toolbox: true }).tools.get("extra_search")).length;
  assert.ok(size <= 1100, `extra_search schema is ${size} chars`);
});

await check("toolbox prompt drops the hidden tool lines and points research at extra_search", () => {
  const { prompt } = load({ toolbox: true });
  for (const tool of TOOLBOX_TOOLS) assert.equal(prompt.includes(`- ${tool} `), false, tool);
  assert.ok(prompt.includes("- advanced_search "));
  assert.ok(prompt.includes("- extra_search "));
  assert.ok(prompt.includes("call extra_search mode research when"));
  const zh = composeInjectedPrompt({ provider: "ddg", toolbox: true, promptToolsLang: "zh", lang: "zh" });
  assert.equal(zh.includes("调用 research"), false);
});

await check("disabledTools removes a mode; all hidden tools off removes extra_search", () => {
  const { tools } = load({ toolbox: true, disabledTools: ["weather", "free_search_test"] });
  assert.deepEqual(tools.get("extra_search").parameters.properties.mode.enum, ["video", "domain", "multi", "image", "research", "cache", "file", "platform", "paper", "citations"]);
  assert.equal(tools.get("extra_search").description.includes("weather:"), false);
  assert.deepEqual(toolboxModes(TOOLBOX_TOOLS), []);
  const none = load({ toolbox: true, disabledTools: [...TOOLBOX_TOOLS] });
  assert.deepEqual([...none.tools.keys()], ["advanced_search"]);
  assert.equal(none.prompt.includes("extra_search"), false);
});

await check("toolbox is volatile and saving it re-registers tools without a restart (#247)", async () => {
  const source = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  assert.match(source, /toolbox: z\.boolean\(\)\.default\(false\)\.volatile\(\)/);

  const host = load({ toolbox: false });
  assert.deepEqual([...host.tools.keys()], TOOL_IDS.filter((id) => id !== "parallel_fetch"));
  assert.equal(host.tools.has("extra_search"), false);

  host.cfg.toolbox = true;
  host.emit("web-search-free");
  assert.deepEqual([...host.tools.keys()], ["advanced_search", "extra_search"]);
  const extra = host.tools.get("extra_search");
  for (const [mode, tool] of Object.entries(MAPPING)) {
    await assert.rejects(extra.execute({ mode, args: { zz_not_a_param: 1 } }, {}), new RegExp(`\\(${tool}\\)`), `${mode} must reach ${tool} after switching toolbox on`);
  }

  host.cfg.toolbox = false;
  host.emit("web-search-free");
  assert.deepEqual([...host.tools.keys()].sort(), TOOL_IDS.filter((id) => id !== "parallel_fetch").sort());
  assert.equal(host.tools.has("extra_search"), false);
});

console.log(`OK: ${checks} toolbox checks passed`);