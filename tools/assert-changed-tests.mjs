// Regression checks for dependency-based `--changed` assertion selection (tools/changed_tests.mjs).
// changed-deps: self-only
import assert from "node:assert/strict";
import {
  buildRepoIndex,
  computeBuildInputs,
  extractScriptDependencies,
  importClosure,
  resolveRepoPath,
  selectAffectedAssertions,
} from "./changed_tests.mjs";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const repoFiles = [
  "lib/a.js",
  "lib/b.js",
  "lib/c.js",
  "lib/client.js",
  "lib/client_dep.js",
  "lib/index.js",
  "src/client/entry.js",
  "src/client/view.js",
  "src/server/config.js",
  "src/server/index.js",
  "tools/assert-a.mjs",
  "tools/assert-b.mjs",
  "tools/assert-deep.mjs",
  "tools/assert-client.mjs",
  "tools/assert-scan.mjs",
  "tools/assert-helper-read.mjs",
  "tools/assert-fallback.mjs",
  "README.md",
  "package.json",
];

const sources = {
  "lib/a.js": 'import { b } from "./b.js";\nexport const a = b;',
  "lib/b.js": 'import { c } from "./c.js";\nexport const b = c;',
  "lib/c.js": "export const c = 1;",
  "lib/client.js": "window.__ModuleLoader___",
  "lib/client_dep.js": "export const clientDep = 1;",
  "lib/index.js": 'import { a } from "./a.js";\nexport { a };',
  "src/client/entry.js": 'import "./view.js";\nimport { clientDep } from "../../lib/client_dep.js";\nexport { clientDep };',
  "src/client/view.js": "export const view = 1;",
  "src/server/config.js": "export const config = 1;",
  "src/server/index.js": 'import { config } from "./config.js";\nexport { config };',
  "tools/assert-a.mjs": 'import { a } from "../lib/index.js";\nconsole.log(a);',
  "tools/assert-b.mjs": 'import fs from "node:fs";\nfs.readFileSync(new URL("../lib/b.js", import.meta.url), "utf8");',
  "tools/assert-deep.mjs": 'import { a } from "../lib/a.js";\nconsole.log(a);',
  "tools/assert-client.mjs": 'import fs from "node:fs";\nfs.readFileSync(new URL("lib/client.js", new URL("../", import.meta.url)), "utf8");',
  "tools/assert-scan.mjs": 'import fs from "node:fs";\nfs.readdirSync(new URL("../lib", import.meta.url));',
  "tools/assert-helper-read.mjs":
    'import { readFileSync } from "node:fs";\n' +
    'import { dirname, join } from "node:path";\n' +
    'import { fileURLToPath } from "node:url";\n' +
    "const here = dirname(fileURLToPath(import.meta.url));\n" +
    'const lib = join(here, "..", "lib");\n' +
    'readFileSync(join(lib, "c.js"), "utf8");',
  "tools/assert-fallback.mjs": "console.log('OK: 1');",
};

const scripts = Object.keys(sources)
  .filter((rel) => /^tools\/assert-.*\.mjs$/.test(rel))
  .map((rel) => ({ name: rel.slice("tools/".length), source: sources[rel] }));
const readFile = (rel) => sources[rel] ?? "";
const index = buildRepoIndex(repoFiles);
const { clientInputs, serverInputs } = computeBuildInputs({ repoFiles, readFile });

const select = (changedFiles, extra = {}) =>
  selectAffectedAssertions({
    changedFiles,
    scripts,
    repoFiles,
    clientInputs,
    serverInputs,
    readFile,
    ...extra,
  });

check("relative imports and repo-root paths resolve to repo files", () => {
  assert.deepEqual(resolveRepoPath("../lib/a.js", "tools", index), { type: "file", path: "lib/a.js" });
  assert.deepEqual(resolveRepoPath("./c.js", "lib", index), { type: "file", path: "lib/c.js" });
  assert.equal(resolveRepoPath("lib/a.js", "tools", index)?.path, "lib/a.js");
});

check("import closure follows normal modules but treats generated entry bundles as a facade", () => {
  const entry = importClosure({ roots: ["lib/index.js"], index, readFile });
  assert.deepEqual([...entry], ["lib/index.js"], "do not pull the whole import graph through lib/index.js");
  const closure = importClosure({ roots: ["lib/a.js"], index, readFile });
  assert.deepEqual([...closure].sort(), ["lib/a.js", "lib/b.js", "lib/c.js"]);
  const reader = extractScriptDependencies("assert-b.mjs", sources["tools/assert-b.mjs"], index, { readFile });
  assert.ok(reader.files.has("lib/b.js"));
  assert.equal(reader.files.has("lib/c.js"), false, "reading b.js as text must not pull in b.js's imports");
});

check("self-only pragma isolates fixture strings from repository dependencies", () => {
  const fixture = '// changed-deps: self-only\nconst x = fs.readdirSync("lib");\nreadFileSync("lib/client.js");';
  const deps = extractScriptDependencies("assert-self.mjs", fixture, index, { readFile });
  assert.deepEqual([...deps.files], ["tools/assert-self.mjs"]);
  assert.equal(deps.broad, false);
  assert.equal(deps.dirs.size, 0);
});

check("changing a deeply imported module selects direct importers and helper readers", () => {
  const plan = select(["lib/c.js"]);
  assert.deepEqual(plan.selected, ["assert-deep.mjs", "assert-scan.mjs", "assert-helper-read.mjs"]);
  assert.equal(plan.needsBuild, false);
});

check("changing an intermediate module ignores whole-entry importers but selects direct readers", () => {
  const plan = select(["lib/b.js"]);
  assert.deepEqual(plan.selected, ["assert-b.mjs", "assert-deep.mjs", "assert-scan.mjs"]);
  assert.equal(plan.selected.includes("assert-a.mjs"), false, "assert-a only imports the lib/index.js facade");
});

check("changing lib/index.js itself still selects scripts that import the entry bundle", () => {
  const plan = select(["lib/index.js"]);
  assert.ok(plan.selected.includes("assert-a.mjs"));
  assert.equal(plan.selected.includes("assert-deep.mjs"), false);
});

check("client sources map to lib/client.js and require a build", () => {
  const plan = select(["src/client/view.js"]);
  assert.equal(plan.needsBuild, true);
  assert.ok(plan.effectiveChanged.has("lib/client.js"));
  assert.ok(plan.selected.includes("assert-client.mjs"));
  assert.ok(plan.selected.includes("assert-scan.mjs"));
  assert.equal(plan.selected.includes("assert-fallback.mjs"), false);
});

check("a shared lib module imported by the client bundle maps to lib/client.js", () => {
  const plan = select(["lib/client_dep.js"]);
  assert.equal(plan.needsBuild, true);
  assert.ok(plan.effectiveChanged.has("lib/client.js"));
  assert.ok(plan.selected.includes("assert-client.mjs"));
});

check("server sources map to lib/index.js and select scripts that import the bundle", () => {
  const plan = select(["src/server/config.js"]);
  assert.equal(plan.needsBuild, true);
  assert.ok(plan.effectiveChanged.has("lib/index.js"));
  assert.ok(plan.selected.includes("assert-a.mjs"));
  assert.equal(plan.selected.includes("assert-client.mjs"), false);
});

check("build inputs include the client closure and server sources only", () => {
  assert.ok(clientInputs.has("src/client/entry.js"));
  assert.ok(clientInputs.has("src/client/view.js"));
  assert.ok(clientInputs.has("lib/client_dep.js"));
  assert.equal(clientInputs.has("lib/c.js"), false);
  assert.equal(clientInputs.has("src/server/config.js"), false);
  assert.deepEqual([...serverInputs].sort(), ["src/server/config.js", "src/server/index.js"]);
});

check("a script changes only itself when its own file changes", () => {
  assert.deepEqual(select(["tools/assert-fallback.mjs"]).selected, ["assert-fallback.mjs"]);
});

check("unrelated changes select nothing; fullTriggers force a full run", () => {
  assert.deepEqual(select(["README.md"]).selected, []);
  assert.equal(select(["package.json"]).needsBuild, true);
  const full = select(["package.json"], { fullTriggers: ["package.json"] });
  assert.equal(full.full, true);
  assert.equal(full.reason, "package.json changed");
  assert.equal(full.selected.length, scripts.length);
});

console.log(`OK: ${checks} changed-selection checks passed`);
