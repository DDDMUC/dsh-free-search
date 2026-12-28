#!/usr/bin/env node
// Build the two published artifacts from src/:
//   src/server/** -> lib/index.js  (Node ESM, other lib/*.js stay external)
//   src/client/** -> lib/client.js (DSH client module wrapper, React external)
// Run with --check to compare against the committed artifacts without writing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { rollup } from "rollup";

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

function clientPlugin(version) {
  return {
    name: "free-search-client-define",
    transform(code, id) {
      if (!isInside(srcClientDir, id)) return null;
      if (!code.includes("__PLUGIN_VERSION__")) return null;
      return { code: code.replace(/\b__PLUGIN_VERSION__\b/g, JSON.stringify(version)), map: null };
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

export async function buildClient({ version = readPackage().version } = {}) {
  const bundle = await rollup({
    input: clientEntry,
    external: ["react", "react-dom", "react/jsx-runtime"],
    treeshake: false,
    onwarn: (warning) => {
      if (warning.code === "UNUSED_EXTERNAL_IMPORT" && !process.env.DEBUG_BUILD) return;
      console.warn(`[build:client] ${warning.code ?? "WARN"}: ${warning.message}`);
    },
    plugins: [clientPlugin(version)],
  });
  try {
    const { output } = await bundle.generate({
      format: "cjs",
      exports: "named",
      interop: "auto",
      generatedCode: { constBindings: true },
    });
    return wrapClientBundle(output[0].code.replace(/\r\n/g, "\n"));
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
