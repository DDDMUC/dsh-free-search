// Pure toolbox metadata shared by the server runtime and the prompt builder.
// The executable toolbox (schema validation, register/lookup) stays in toolbox.js,
// which imports these constants so the browser bundle never pulls in dsh-tools.
export const EXTRA_SEARCH = "extra_search";

// mode -> mapped tool, plus the one line the model sees. Order is the wire order.
export const TOOLBOX_MODES = Object.freeze([
  ["weather", "weather", "{location, days?} weather and forecast"],
  ["video", "video_search", "{query} find videos"],
  ["domain", "domain_search", "{engine, query} packages, papers, CVEs, finance"],
  ["multi", "multi_search", "{query} several engines at once, merged"],
  ["image", "image_search", "{image?|query, region?, count?} find images: by image (reverse image search, optional region crop) or by text"],
  ["research", "research", "{question} several sources fetched into one evidence pack"],
  ["cache", "cache_search", "{query} full-text search of pages already fetched"],
  ["file", "file_search", "{query, path?, glob?} search local text files"],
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

export function toolOfMode(mode) {
  return TOOL_OF_MODE.get(mode);
}
