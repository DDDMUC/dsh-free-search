// Dependency-based test selection for `node tools/run-assertions.mjs --changed`.
//
// Local development often changes one module; re-running all 205+ standalone
// assertion scripts every time is unnecessarily slow. This module keeps the
// mapping conservative and explainable:
//   - a changed file selects every script whose source references that path
//     (literal paths, path.join/resolve calls, or basename-only reads like
//     read("research.js")),
//   - static/relative/dynamic imports also pull in the imported module's own
//     import closure (lib/a.js -> lib/b.js),
//   - scripts that scan a directory (readdirSync) are widened to code changes,
//   - src/client inputs and src/server inputs stand in for their built bundles
//     (lib/client.js, lib/index.js), and tools/build.mjs stands in for both.
// Pure helpers only; the runner owns git, fs and process spawning.
import path from "node:path";

const { posix } = path;

// build.mjs computes __SOURCE_COUNTS__ by importing these modules, so they are
// client-build inputs even though the client code itself does not import them.
export const CLIENT_SOURCE_COUNT_FILES = [
  "lib/engine_meta.js",
  "lib/serp_meta.js",
  "lib/external_engines.js",
  "lib/platform_engines.js",
  "lib/image_engines.js",
  "lib/domain_engines.js",
  "lib/fetch_upstream.js",
  "lib/scholar_fulltext.js",
];

export const BUILD_SCRIPT = "tools/build.mjs";

// Generated entry bundles re-export the whole plugin. Treat them as a facade:
// importing lib/index.js depends on the bundle itself, not on every lib module
// it happens to import (those are picked up by their own direct importers).
export const ENTRY_BUNDLES = new Set(["lib/index.js", "lib/client.js"]);

const asSlash = (value) => String(value ?? "").replace(/\\/g, "/");

export function toPosix(value) {
  return asSlash(value).replace(/^\.\//, "");
}

export function buildRepoIndex(files) {
  const fileSet = new Set();
  for (const raw of files ?? []) {
    const file = toPosix(String(raw).trim()).replace(/^\/+/, "");
    if (file) fileSet.add(file);
  }
  const dirSet = new Set();
  for (const file of fileSet) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i += 1) dirSet.add(parts.slice(0, i).join("/"));
  }
  return { fileSet, dirSet };
}

function checkCandidate(candidate, index, { allowDir = false } = {}) {
  if (!candidate) return null;
  const normalized = posix.normalize(candidate).replace(/^\.\//, "");
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) return null;
  if (index.fileSet.has(normalized)) return { type: "file", path: normalized };
  if (allowDir && index.dirSet.has(normalized)) return { type: "dir", path: normalized };
  return null;
}

export function resolveRepoPath(raw, baseDir, index, { allowDir = false } = {}) {
  const text = asSlash(String(raw ?? "").trim());
  if (!text || text.length > 300 || text.includes("${") || text.includes("*") || text.includes("?")) return null;
  const tries = [];
  if (text.startsWith("./") || text.startsWith("../")) {
    tries.push(posix.join(baseDir || ".", text));
  } else {
    tries.push(text);
    if (baseDir) tries.push(posix.join(baseDir, text));
  }
  for (const candidate of tries) {
    const hit = checkCandidate(candidate, index, { allowDir });
    if (hit) return hit;
  }
  return null;
}

export function extractStringLiterals(source) {
  const out = [];
  for (const m of String(source ?? "").matchAll(/"((?:\\.|[^"\\])*)"/g)) out.push(m[1]);
  for (const m of String(source ?? "").matchAll(/'((?:\\.|[^'\\])*)'/g)) out.push(m[1]);
  for (const m of String(source ?? "").matchAll(/`((?:\\.|[^`\\])*)`/g)) out.push(m[1]);
  return out;
}

export function parseImportSpecs(source) {
  const text = String(source ?? "");
  const specs = [];
  // import x from "..." / import "..." / export ... from "..."
  for (const m of text.matchAll(/\b(?:import|export)\s+(?:[^"'`;]*?\s+from\s+)?["'`]([^"'`]+)["'`]/g)) {
    specs.push(m[1]);
  }
  // import("...")
  for (const m of text.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
    specs.push(m[1]);
  }
  // import(new URL("lib/x.js", ...))
  for (const m of text.matchAll(/\bimport\s*\(\s*new URL\(\s*["'`]([^"'`]+)["'`]/g)) {
    specs.push(m[1]);
  }
  return specs;
}

export function resolveImportSpec(spec, fromRel, index) {
  const text = asSlash(String(spec ?? "").trim());
  if (!text || /^(?:node:|https?:|data:)/.test(text) || text.startsWith("/") || /^[A-Za-z]:/.test(text)) return null;
  if (text.startsWith(".")) {
    const hit = checkCandidate(posix.join(posix.dirname(fromRel), text), index);
    return hit?.type === "file" ? hit.path : null;
  }
  const direct = checkCandidate(text, index);
  return direct?.type === "file" ? direct.path : null;
}

/** Files reachable from `roots` through static/relative/dynamic imports. */
export function importClosure({ roots = [], index, readFile } = {}) {
  const seen = new Set();
  const queue = [];
  for (const root of roots) if (root && index.fileSet.has(root)) queue.push(root);
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (ENTRY_BUNDLES.has(file)) continue;
    if (!/\.(?:mjs|cjs|js|jsx|ts|tsx)$/.test(file)) continue;
    let source = "";
    try {
      source = typeof readFile === "function" ? readFile(file) : "";
    } catch {
      source = "";
    }
    if (!source) continue;
    for (const spec of parseImportSpecs(source)) {
      const dep = resolveImportSpec(spec, file, index);
      if (dep && !seen.has(dep)) queue.push(dep);
    }
  }
  return seen;
}

function addHit(hit, files, dirs) {
  if (!hit) return;
  if (hit.type === "file") files.add(hit.path);
  else dirs.add(hit.path);
}

/**
 * Direct + transitive dependencies of one assertion script.
 * `files` are exact repo paths; `dirs` are directory prefixes; `broad` marks
 * directory-scanning scripts (readdirSync) that must run on any code change.
 */
export function extractScriptDependencies(scriptName, source, index, { readFile } = {}) {
  const scriptRel = `tools/${scriptName}`;
  const files = new Set([scriptRel]);
  const dirs = new Set();
  let broad = false;
  const code = String(source ?? "");

  // Explicit opt-out for self-contained tests (e.g. selector tests whose fixture
  // strings would otherwise look like references to real repo files).
  if (/\/\/\s*changed-deps:\s*self-only\b/.test(code)) return { files, dirs, broad };

  // Imported modules pull in their own import closure.
  const importRoots = new Set();
  for (const spec of parseImportSpecs(code)) {
    const dep = resolveImportSpec(spec, scriptRel, index);
    if (dep) importRoots.add(dep);
  }
  for (const dep of importClosure({ roots: importRoots, index, readFile })) files.add(dep);

  // Quoted path literals (repo-relative or relative to tools/).
  for (const literal of extractStringLiterals(code)) {
    if (literal.length > 300) continue;
    const text = asSlash(literal.trim());
    if (!text || text.includes("${") || text.includes("*") || text.includes("?")) continue;
    if (text.includes("/")) {
      addHit(resolveRepoPath(text, "tools", index, { allowDir: text.endsWith("/") }), files, dirs);
      continue;
    }
    if (/^[A-Za-z0-9_.-]+\.(?:js|mjs|cjs|json|md|ya?ml)$/.test(text)) {
      // Basename-only reads like read("research.js").
      for (const file of index.fileSet) {
        if (posix.basename(file) === text) files.add(file);
      }
    }
  }

  // path.join(root, "lib", "x.js") / join(here, "..", "lib", "x.js") / resolve(here, "../lib").
  for (const m of code.matchAll(/\b(?:path\.)?(?:join|resolve)\(([^()]*)\)/g)) {
    const parts = extractStringLiterals(m[1]).map((s) => asSlash(s.trim())).filter(Boolean);
    if (parts.length === 0) continue;
    const joined = parts.join("/");
    addHit(resolveRepoPath(joined, "tools", index, { allowDir: joined.endsWith("/") }), files, dirs);
  }

  if (/\breaddir(?:Sync)?\s*\(/.test(code)) broad = true;

  return { files, dirs, broad };
}

export function computeBuildInputs({ repoFiles = [], readFile, extraClientFiles = CLIENT_SOURCE_COUNT_FILES } = {}) {
  const index = buildRepoIndex(repoFiles);
  const serverInputs = new Set();
  const clientRoots = [];
  for (const raw of repoFiles) {
    const file = toPosix(raw);
    if (file.startsWith("src/server/")) serverInputs.add(file);
    if (file.startsWith("src/client/") || extraClientFiles.includes(file)) clientRoots.push(file);
  }
  const clientInputs = importClosure({ roots: clientRoots, index, readFile });
  for (const file of clientRoots) if (index.fileSet.has(file)) clientInputs.add(file);
  for (const raw of repoFiles) {
    const file = toPosix(raw);
    if (/^packages\/[^/]+\/package\.json$/.test(file)) clientInputs.add(file);
  }
  return { clientInputs, serverInputs };
}

function isCodePath(file) {
  return /^(?:lib|src|packages|bin)\//.test(file) || file === "package.json";
}

/**
 * Pick assertion scripts affected by `changedFiles`.
 * Returns { selected, needsBuild, full, reason, effectiveChanged }.
 */
export function selectAffectedAssertions({
  changedFiles = [],
  scripts = [],
  repoFiles = [],
  clientInputs = [],
  serverInputs = [],
  buildScript = BUILD_SCRIPT,
  fullTriggers = [],
  readFile,
} = {}) {
  const index = buildRepoIndex(repoFiles);
  const changed = new Set();
  for (const raw of changedFiles) {
    const file = toPosix(String(raw).trim());
    if (file) changed.add(file);
  }
  const client = new Set([...clientInputs].map(toPosix));
  const server = new Set([...serverInputs].map(toPosix));
  const hits = (set) => [...changed].some((file) => set.has(file));

  const needsBuild = hits(client) || hits(server) || changed.has(buildScript) || changed.has("package.json");
  const effective = new Set(changed);
  if (hits(client) || changed.has(buildScript)) effective.add("lib/client.js");
  if (hits(server) || changed.has(buildScript)) effective.add("lib/index.js");

  for (const trigger of fullTriggers) {
    if (changed.has(toPosix(trigger))) {
      return {
        selected: scripts.map((script) => script.name),
        needsBuild,
        full: true,
        reason: `${trigger} changed`,
        effectiveChanged: effective,
      };
    }
  }

  const selected = [];
  for (const script of scripts) {
    const deps = extractScriptDependencies(script.name, script.source, index, { readFile });
    let hit = false;
    for (const file of effective) {
      if (deps.files.has(file)) {
        hit = true;
        break;
      }
      if ([...deps.dirs].some((dir) => file === dir || file.startsWith(`${dir}/`))) {
        hit = true;
        break;
      }
      if (deps.broad && isCodePath(file)) {
        hit = true;
        break;
      }
    }
    if (hit) selected.push(script.name);
  }
  return { selected, needsBuild, full: false, reason: "", effectiveChanged: effective };
}
