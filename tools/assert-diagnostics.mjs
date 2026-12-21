// Diagnostic export + issue templates: the report must include DSH version and
// migration info, redact local paths/secrets, and ship a bridge route + button
// that downloads it for bug reports.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildDoctorReport, detectDshVersion } from "../lib/doctor.js";

const root = new URL("..", import.meta.url);
let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

await check("redacted diagnostics keep version/DSH/migrations and hide the home path", () => {
  const report = buildDoctorReport({
    version: "1.4.0",
    dshVersion: "0.3.0-rc.1",
    nodeVersion: "22.0.0",
    dshHome: "C:/Users/alice/.dsh",
    redactPaths: true,
    migrations: ["openai", "gemini", "claude"],
    provider: "bing",
    engines: [
      { id: "bing", disabled: false, credential: { required: false, configured: true, envs: [] }, cooling: null },
      { id: "exa", disabled: false, credential: { required: true, configured: false, envs: ["EXA_API_KEY"] }, cooling: null },
    ],
  });
  assert.match(report, /^dsh-free-search 1\.4\.0$/m);
  assert.match(report, /^dsh 0\.3\.0-rc\.1$/m);
  assert.match(report, /node 22\.0\.0 · ~\/\.dsh/);
  assert.match(report, /migrations: 3 moved engines \(openai, gemini, claude\)/);
  assert.equal(report.includes("alice"), false, "the local user path must be redacted");
  assert.match(report, /key ok|needs EXA_API_KEY/);
});

await check("detectDshVersion reads DSH_VERSION and walks up from the host binary", () => {
  assert.equal(detectDshVersion({ env: { DSH_VERSION: "9.9.9" }, argv: [process.execPath, ""] }), "9.9.9");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-version-"));
  try {
    fs.mkdirSync(path.join(tmp, "lib"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.2.2-rc.3" }));
    fs.writeFileSync(path.join(tmp, "lib", "bin.js"), "");
    assert.equal(
      detectDshVersion({ env: {}, argv: [process.execPath, path.join(tmp, "lib", "bin.js")] }),
      "0.2.2-rc.3"
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("the bridge exposes a guarded diagnostics route and the client exports it", () => {
  const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
  assert.match(index, /path: `\$\{BRIDGE_PREFIX\}\/diagnostics`/);
  assert.match(index, /async diagnosticsReport\(\)/);
  assert.match(index, /doctor\(\{ redact: true \}\)/);
  assert.match(index, /redactPaths: redact/);
  assert.match(index, /detectDshVersion\(/);
  assert.match(index, /readMigrationManifest\(/);
  assert.match(client, /bridgeDiagnostics/);
  assert.match(client, /exportDiagnostics/);
  assert.match(client, /dsh-free-search-diagnostics-/);
});

await check("bug report issue template asks for the redacted diagnostics export", () => {
  const bug = fs.readFileSync(new URL(".github/ISSUE_TEMPLATE/bug_report.yml", root), "utf8");
  const feature = fs.readFileSync(new URL(".github/ISSUE_TEMPLATE/feature_request.yml", root), "utf8");
  assert.match(bug, /^name:/m);
  assert.match(bug, /diagnostics|诊断/i);
  assert.match(bug, /导出诊断|Export diagnostics/);
  assert.match(bug, /API key|密钥/i);
  assert.match(feature, /^name:/m);
});

console.log(`OK: ${checks} diagnostics checks passed`);
