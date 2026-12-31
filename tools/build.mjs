#!/usr/bin/env node
// Build the two published artifacts from src/:
//   src/server/** -> lib/index.js  (Node ESM, other lib/*.js stay external)
//   src/client/** -> lib/client.js (DSH client module wrapper, React external)
// Run with --check to compare against the committed artifacts without writing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { rollup } from "rollup";

// Drop leading indentation from generated client lines while preserving
// whitespace inside template/string literals and block comments. Existing
// source-inspection assertions rely on the token spacing, so this stays a
// conservative whitespace-only pass (no identifier or syntax rewriting).
export function stripClientIndent(code) {
  const lines = String(code).split("\n");
  let state = "normal"; // normal | block | single | double | template
  for (let li = 0; li < lines.length; li += 1) {
    const startState = state;
    if (startState === "normal" || startState === "block") {
      lines[li] = lines[li].replace(/^[ \t]+/, "");
    }
    const text = lines[li];
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      const nx = text[i + 1];
      if (state === "normal") {
        if (ch === "/" && nx === "/") break;
        if (ch === "/" && nx === "*") { state = "block"; i += 2; continue; }
        if (ch === "'") { state = "single"; i += 1; continue; }
        if (ch === '"') { state = "double"; i += 1; continue; }
        if (ch === "`") { state = "template"; i += 1; continue; }
        i += 1;
      } else if (state === "block") {
        if (ch === "*" && nx === "/") { state = "normal"; i += 2; continue; }
        i += 1;
      } else if (state === "single") {
        if (ch === "\\") { i += 2; continue; }
        if (ch === "'") state = "normal";
        i += 1;
      } else if (state === "double") {
        if (ch === "\\") { i += 2; continue; }
        if (ch === '"') state = "normal";
        i += 1;
      } else if (state === "template") {
        if (ch === "\\") { i += 2; continue; }
        if (ch === "`") state = "normal";
        i += 1;
      }
    }
  }
  return lines.join("\n");
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const libDir = path.join(root, "lib");
const srcServerDir = path.join(root, "src", "server");
const srcClientDir = path.join(root, "src", "client");
const clientEntry = path.join(srcClientDir, "entry.js");
const serverEntry = path.join(srcServerDir, "index.js");

function readPackage() {
  return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
}

function isInside(dir, file) {
  return file === dir || file.startsWith(dir + path.sep);
}

function serverPlugin() {
  return {
    name: "free-search-server-external",
    resolveId(source, importer) {
      if (!importer) return null;
      if (source.startsWith(".") || path.isAbsolute(source)) {
        const abs = path.resolve(path.dirname(importer), source);
        if (isInside(srcServerDir, abs)) return abs;
        const rel = path.relative(libDir, abs).split(path.sep).join("/");
        return { id: rel.startsWith(".") ? rel : `./${rel}`, external: true };
      }
      return { id: source, external: true };
    },
  };
}

function compactCssPiece(piece) {
  let out = "";
  let inQuote = "";
  let pendingSpace = false;
  for (let i = 0; i < piece.length; i += 1) {
    const ch = piece[i];
    if (inQuote) {
      out += ch;
      if (ch === "\\" && i + 1 < piece.length) out += piece[++i];
      else if (ch === inQuote) inQuote = "";
      continue;
    }
    if (ch === "\"" || ch === "'") {
      if (pendingSpace && out && !/[{};,]/.test(out[out.length - 1])) out += " ";
      pendingSpace = false;
      inQuote = ch;
      out += ch;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      pendingSpace = true;
      continue;
    }
    if (ch === "{" || ch === "}" || ch === ";" || ch === ",") {
      pendingSpace = false;
      out += ch;
      continue;
    }
    if (pendingSpace && out && !/[{};,]/.test(out[out.length - 1])) out += " ";
    pendingSpace = false;
    out += ch;
  }
  return out.trim();
}

function compactStylesSource(code) {
  return code.replace(/const css = \[([\s\S]*?)\]\.join\(""\);/, (full, body) => {
    const parts = [];
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("//") || line.startsWith("/*")) continue;
      if (!/^"(?:\\.|[^"\\])*",?$/.test(line)) return full;
      parts.push(compactCssPiece(JSON.parse(line.replace(/,$/, ""))));
    }
    return `const css = ${JSON.stringify(parts.join(""))};`;
  });
}

async function computeSourceCounts() {
  const [
    { ALL_ENGINES },
    { SERP_ENGINE_IDS },
    { INSTALLABLE_ENGINES },
    platformMod,
    { IMAGE_ENGINE_IDS },
    { ENGINES: DOMAIN_ENGINES },
  ] = await Promise.all([
    import(pathToFileURL(path.join(libDir, "engine_meta.js")).href),
    import(pathToFileURL(path.join(libDir, "serp_meta.js")).href),
    import(pathToFileURL(path.join(libDir, "external_engines.js")).href),
    import(pathToFileURL(path.join(libDir, "platform_engines.js")).href),
    import(pathToFileURL(path.join(libDir, "image_engines.js")).href),
    import(pathToFileURL(path.join(libDir, "domain_engines.js")).href),
  ]);

  const builtinSet = new Set(ALL_ENGINES);
  const builtin = ALL_ENGINES.length;
  const builtinSerp = SERP_ENGINE_IDS.length;
  const builtinBase = builtin - builtinSerp;
  const extensionIds = INSTALLABLE_ENGINES.map((entry) => entry.id);
  const extensions = extensionIds.length;
  const platforms = Object.keys(platformMod.PLATFORMS).length;
  // Video sources not already counted under PLATFORMS (youtube/vimeo overlap).
  const videoOnly = ["searchBingVideos", "searchDdgVideos"].filter(
    (name) => typeof platformMod[name] === "function",
  ).length;
  const image = IMAGE_ENGINE_IDS.length;

  const domainKeys = Object.keys(DOMAIN_ENGINES);
  const domain = domainKeys.filter(
    (id) => !builtinSet.has(id) && id !== "scholar" && id !== "registries",
  ).length;

  const domainSrc = fs.readFileSync(path.join(libDir, "domain_engines.js"), "utf8");
  const regHintsBlock = /const\s+REG_HINTS\s*=\s*\[([\s\S]*?)\];/.exec(domainSrc)?.[1] ?? "";
  const registries = (regHintsBlock.match(/\[\s*"[^"]+"\s*,/g) ?? []).length;

  const upstreamSrc = fs.readFileSync(path.join(libDir, "fetch_upstream.js"), "utf8");
  const fetchOnly = /\bfunction\s+fetchViaCrawl4ai\b/.test(upstreamSrc) ? 1 : 0;

  const scholarSrc = fs.readFileSync(path.join(libDir, "scholar_fulltext.js"), "utf8");
  const scholarOnly = /ar5iv\.labs\.arxiv\.org/.test(scholarSrc) ? 1 : 0;

  const total = builtin + extensions + platforms + videoOnly + image + domain + registries + fetchOnly + scholarOnly;
  return {
    total,
    builtin,
    builtinBase,
    builtinSerp,
    extensions,
    extensionIds,
    platforms,
    videoOnly,
    image,
    domain,
    registries,
    fetchOnly,
    scholarOnly,
  };
}

function computeExtensionVersions() {
  const packagesDir = path.join(root, "packages");
  if (!fs.existsSync(packagesDir)) return {};
  const entries = [];
  for (const dirent of fs.readdirSync(packagesDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const manifestPath = path.join(packagesDir, dirent.name, "package.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (typeof manifest?.name === "string" && manifest.name.trim() !== "" && typeof manifest?.version === "string" && manifest.version.trim() !== "") {
        entries.push([manifest.name.trim(), manifest.version.trim()]);
      }
    } catch {}
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  return Object.fromEntries(entries);
}

function clientPlugin(version, sourceCounts, extensionVersions) {
  return {
    name: "free-search-client-define",
    transform(code, id) {
      if (!isInside(srcClientDir, id)) return null;
      let next = code;
      if (next.includes("__PLUGIN_VERSION__")) {
        next = next.replace(/\b__PLUGIN_VERSION__\b/g, JSON.stringify(version));
      }
      if (next.includes("__SOURCE_COUNTS__")) {
        next = next.replace(/\b__SOURCE_COUNTS__\b/g, JSON.stringify(sourceCounts));
      }
      if (next.includes("__EXTENSION_VERSIONS__")) {
        next = next.replace(/\b__EXTENSION_VERSIONS__\b/g, JSON.stringify(extensionVersions));
      }
      if (path.basename(id) === "styles.js") {
        next = compactStylesSource(next);
      }
      return next === code ? null : { code: next, map: null };
    },
  };
}

function indent(text, spaces) {
  const pad = " ".repeat(spaces);
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.length ? pad + line : line))
    .join("\n");
}

function wrapClientBundle(body) {
  return [
    "window.__ModuleLoader__.load({",
    '  id: "dsh-free-search",',
    "  factory: (require) => {",
    "    var module = { exports: {} };",
    "    var exports = module.exports;",
    "    let react = require(\"react\");",
    "    let react_dom = require(\"react-dom\");",
    "    let react_jsx_runtime = require(\"react/jsx-runtime\");",
    indent(body.trimEnd(), 4),
    "    return module.exports;",
    "  },",
    "});",
    "",
  ].join("\n");
}

export async function buildClient({ version = readPackage().version, sourceCounts, extensionVersions } = {}) {
  const counts = sourceCounts ?? await computeSourceCounts();
  const extVersions = extensionVersions ?? computeExtensionVersions();
  const bundle = await rollup({
    input: clientEntry,
    external: ["react", "react-dom", "react/jsx-runtime"],
    treeshake: false,
    onwarn: (warning) => {
      if (warning.code === "UNUSED_EXTERNAL_IMPORT" && !process.env.DEBUG_BUILD) return;
      console.warn(`[build:client] ${warning.code ?? "WARN"}: ${warning.message}`);
    },
    plugins: [clientPlugin(version, counts, extVersions)],
  });
  try {
    const { output } = await bundle.generate({
      format: "cjs",
      exports: "named",
      interop: "auto",
      generatedCode: { constBindings: true },
    });
    return wrapClientBundle(stripClientIndent(output[0].code.replace(/\r\n/g, "\n")));
  } finally {
    await bundle.close();
  }
}

export async function buildServer() {
  const bundle = await rollup({
    input: serverEntry,
    treeshake: false,
    onwarn: (warning) => {
      if (warning.code === "UNUSED_EXTERNAL_IMPORT" && !process.env.DEBUG_BUILD) return;
      console.warn(`[build:server] ${warning.code ?? "WARN"}: ${warning.message}`);
    },
    plugins: [serverPlugin()],
  });
  try {
    const { output } = await bundle.generate({
      format: "esm",
      exports: "named",
      generatedCode: { constBindings: true },
    });
    return output[0].code.replace(/\r\n/g, "\n");
  } finally {
    await bundle.close();
  }
}

export async function buildAll({ check = false } = {}) {
  const pkg = readPackage();
  const [client, server] = await Promise.all([
    buildClient({ version: pkg.version }),
    buildServer(),
  ]);
  const outputs = [
    { name: "lib/client.js", file: path.join(libDir, "client.js"), content: client },
    { name: "lib/index.js", file: path.join(libDir, "index.js"), content: server },
  ];
  const stale = [];
  for (const item of outputs) {
    const current = fs.existsSync(item.file) ? fs.readFileSync(item.file, "utf8").replace(/\r\n/g, "\n") : null;
    if (current === item.content) continue;
    if (check) stale.push(item.name);
    else fs.writeFileSync(item.file, item.content, "utf8");
  }
  if (check && stale.length > 0) {
    throw new Error(`generated artifacts are stale: ${stale.join(", ")}. Run "npm run build".`);
  }
  return { stale, outputs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes("--check");
  try {
    const result = await buildAll({ check });
    if (check) {
      console.log("build artifacts are up to date (lib/client.js, lib/index.js)");
    } else {
      console.log(`built lib/client.js (${result.outputs[0].content.length} bytes), lib/index.js (${result.outputs[1].content.length} bytes)`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
