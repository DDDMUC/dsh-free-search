// One-tool toolbox. With `toolbox: true` the long-tail search tools are
// not declared to the model; their definitions are kept here and reached
// through a single `extra_search({ mode, args })` tool. The mapped tool's own
// definition runs the call (same execute, render and finalizeContent), so no
// provider logic is duplicated. Order and text are fixed: same bytes every request.
import { validateJsonSchemaValue } from "@deepseek-ai/dsh-tools";

export const EXTRA_SEARCH = "extra_search";

// mode -> mapped tool, plus the one line the model sees. Order is the wire order.
export const TOOLBOX_MODES = Object.freeze([
  ["weather", "weather", "{location, days?} weather and forecast"],
  ["video", "video_search", "{query} find videos"],
  ["domain", "domain_search", "{engine, query} packages, papers, CVEs, finance"],
  ["multi", "multi_search", "{query} several engines at once, merged"],
  ["research", "research", "{question} several sources fetched into one evidence pack"],
  ["cache", "cache_search", "{query} full-text search of pages already fetched"],
  ["platform", "platform_search", "{platform, query} search one site: reddit, github, v2ex..."],
  ["diagnose", "free_search_test", "only when the user explicitly asks to test the search providers"],
  ["paper", "scholar_fulltext", "{doi|url|query} open-access full text of a paper"],
  ["citations", "scholar_citations", "{doi|query} references and citing papers for a paper"],
].map((row) => Object.freeze(row)));

export const TOOLBOX_TOOLS = Object.freeze(TOOLBOX_MODES.map(([, tool]) => tool));
const TOOL_OF_MODE = new Map(TOOLBOX_MODES.map(([mode, tool]) => [mode, tool]));

/** Modes whose mapped tool is not switched off by `disabledTools`, in wire order. */
export function toolboxModes(disabledTools = []) {
  const off = new Set(disabledTools);
  return TOOLBOX_MODES.filter(([, tool]) => !off.has(tool)).map(([mode]) => mode);
}

/** Holds the hidden definitions while the toolbox is on. */
export function createToolbox({ isOn }) {
  const hidden = new Map();
  return {
    /** Register top-level as before, or keep the definition for extra_search. */
    register(sctx, definition) {
      if (!isOn() || !TOOLBOX_TOOLS.includes(definition.name)) return sctx.tools.register(definition);
      hidden.set(definition.name, definition);
      return () => {
        if (hidden.get(definition.name) === definition) hidden.delete(definition.name);
      };
    },
    get: (name) => hidden.get(name),
    names: () => [...hidden.keys()],
  };
}

/** Problems with `args` for one mapped tool: undeclared keys first, then schema violations. */
export function argProblems(definition, args) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return ["args must be an object"];
  const declared = definition.parameters?.properties ?? {};
  const unknown = Object.keys(args).filter((key) => !Object.hasOwn(declared, key));
  const problems = unknown.map((key) => `unknown argument "${key}"`);
  return problems.concat(validateJsonSchemaValue(definition.parameters, args, "args"));
}

function retryMessage(mode, tool, definition, problems) {
  return (
    `extra_search mode "${mode}" (${tool}): ${problems.join("; ")}. ` +
    `Retry with args matching this schema: ${JSON.stringify(definition.parameters)}`
  );
}

/** `args` as an object: absent means {}, a JSON string is parsed (some models send one). */
function parseArgs(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** Mapped call identity for the mapped tool's own callbacks. */
const innerExec = (exec, tool, args) => ({ ...exec, name: tool, arguments: args });

/**
 * The single model-facing toolbox tool.
 * @param modes - enabled modes, in wire order (see toolboxModes).
 * @param lookup - name -> hidden definition, read at call time.
 */
export function defineExtraSearch({ modes, lookup }) {
  const lines = TOOLBOX_MODES.filter(([mode]) => modes.includes(mode)).map(([mode, , line]) => `${mode}: ${line}`);
  const resolve = (args) => {
    const mode = args?.mode;
    const tool = TOOL_OF_MODE.get(mode);
    const definition = tool && modes.includes(mode) ? lookup(tool) : undefined;
    return { mode, tool, definition, inner: parseArgs(args?.args) };
  };
  return {
    name: EXTRA_SEARCH,
    description: `Pick a mode; put its arguments in args.\n${lines.join("\n")}`,
    parameters: {
      type: "object",
      properties: {
        mode: { type: "string", enum: [...modes] },
        args: { type: "object" },
      },
      required: ["mode"],
      additionalProperties: false,
    },
    output: {
      schema: {},
      render(args, value) {
        const { definition, inner } = resolve(args);
        return definition ? definition.output.render(inner, value) : [{ type: "text", text: JSON.stringify(value) }];
      },
    },
    async execute(args, exec) {
      const { mode, tool, definition, inner } = resolve(args);
      if (!tool || !modes.includes(mode)) throw new Error(`extra_search: unknown mode "${mode}". Modes: ${modes.join(", ")}`);
      if (!definition) throw new Error(`extra_search: mode "${mode}" (${tool}) is not available right now`);
      const problems = argProblems(definition, inner);
      if (problems.length > 0) throw new Error(retryMessage(mode, tool, definition, problems));
      const value = await definition.execute(inner, innerExec(exec, tool, inner));
      const violations = validateJsonSchemaValue(definition.output.schema, value, "value");
      if (violations.length > 0) throw new Error(`extra_search: ${tool} returned an invalid value: ${violations.join("; ")}`);
      return value;
    },
    projectContent(exec, result) {
      const { definition, tool, inner } = resolve(exec.arguments);
      return definition?.projectContent?.(innerExec(exec, tool, inner), result);
    },
    finalizeContent(exec, result) {
      const { definition, tool, inner } = resolve(exec.arguments);
      try {
        return definition?.finalizeContent?.(innerExec(exec, tool, inner), result);
      } catch {
        return undefined;
      }
    },
  };
}