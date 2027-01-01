// Cross-host installer: `dsh-free-search init` MCP config merging, backup,
// detection and CLI behavior. Offline, temp directories only.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  CLIENT_IDS,
  MCP_BACKUP_SUFFIX,
  MCP_SERVER_NAME,
  buildOpencodeEntry,
  buildServerEntry,
  detectClients,
  detectNativeHosts,
  installMcpConfigs,
  mergeCodexConfig,
  mergeJsonConfig,
  normalizeClientIds,
  normalizeExtensions,
  resolveClientTargets,
  runInitCommand,
  stripJsonComments,
} from "../lib/mcp_installer.js";

const root = new URL("..", import.meta.url);
const binPath = fileURLToPath(new URL("bin/restore.js", root));
let checks = 0;

const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tempHome = (prefix = "dsh-init-") => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

const cliEnv = (home) => ({
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, "AppData", "Roaming"),
  XDG_CONFIG_HOME: path.join(home, ".config"),
  CODEX_HOME: path.join(home, ".codex"),
  DSH_HOME: path.join(home, ".dsh"),
  CLAUDE_CONFIG_DIR: "",
});

const runCli = (args, home) =>
  spawnSync(process.execPath, [binPath, "init", ...args], {
    env: cliEnv(home),
    encoding: "utf8",
  });

await check("client targets resolve for Windows, macOS and Linux", async () => {
  const win = resolveClientTargets({
    platform: "win32",
    home: "C:\\Users\\u",
    env: { APPDATA: "C:\\Users\\u\\AppData\\Roaming" },
  });
  assert.equal(win["claude-desktop"].file, "C:\\Users\\u\\AppData\\Roaming\\Claude\\claude_desktop_config.json");
  assert.equal(win.cursor.file, "C:\\Users\\u\\.cursor\\mcp.json");
  assert.equal(win["claude-code"].file, "C:\\Users\\u\\.claude.json");
  assert.equal(win["pi-roam"].file, "C:\\Users\\u\\.config\\pi\\mcp.json");
  assert.equal(win.codex.file, "C:\\Users\\u\\.codex\\config.toml");

  const mac = resolveClientTargets({
    platform: "darwin",
    home: "/Users/u",
    env: {},
  });
  assert.equal(
    mac["claude-desktop"].file,
    "/Users/u/Library/Application Support/Claude/claude_desktop_config.json",
  );
  assert.equal(mac.cursor.file, "/Users/u/.cursor/mcp.json");

  const linux = resolveClientTargets({
    platform: "linux",
    home: "/home/u",
    env: { XDG_CONFIG_HOME: "/home/u/.xdg", CODEX_HOME: "/opt/codex" },
  });
  assert.equal(linux["claude-desktop"].file, "/home/u/.xdg/Claude/claude_desktop_config.json");
  assert.equal(linux.opencode.file, "/home/u/.xdg/opencode/opencode.json");
  assert.equal(linux.codex.file, "/opt/codex/config.toml");
  assert.equal(linux["pi-roam"].file, "/home/u/.config/pi/mcp.json");

  const claudeDir = resolveClientTargets({
    platform: "linux",
    home: "/home/u",
    env: { CLAUDE_CONFIG_DIR: "/custom/claude" },
  });
  assert.equal(claudeDir["claude-code"].file, "/custom/claude/.claude.json");
});

await check("server entry uses npx on POSIX, cmd /c npx on Windows, and ordered extensions", async () => {
  const posix = buildServerEntry({ platform: "linux", lang: "zh", engine: "auto" });
  assert.deepEqual(posix, {
    command: "npx",
    args: ["-y", "-p", "dsh-free-search", "dsh-free-search-mcp"],
    env: { MCP_LANG: "zh", MCP_SEARCH_ENGINE: "auto" },
  });
  const win = buildServerEntry({ platform: "win32", lang: "en", engine: "bing" });
  assert.deepEqual(win, {
    command: "cmd",
    args: ["/c", "npx", "-y", "-p", "dsh-free-search", "dsh-free-search-mcp"],
    env: { MCP_LANG: "en", MCP_SEARCH_ENGINE: "bing" },
  });
  const exts = buildServerEntry({
    platform: "linux",
    extensions: ["dsh-free-search-engine-brave", "@scope/pkg"],
  });
  assert.deepEqual(exts.args, [
    "-y",
    "-p", "dsh-free-search",
    "-p", "dsh-free-search-engine-brave",
    "-p", "@scope/pkg",
    "dsh-free-search-mcp",
  ]);
  assert.deepEqual(normalizeExtensions("a,b,a"), ["a", "b"]);
  assert.throws(() => normalizeExtensions("bad name;rm"), /invalid extension/);
  assert.throws(() => normalizeExtensions("-p"), /invalid extension/);
});

await check("detectClients marks only existing config files or client folders", async () => {
  const home = tempHome();
  try {
    fs.mkdirSync(path.join(home, ".cursor"), { recursive: true });
    fs.writeFileSync(path.join(home, ".cursor", "mcp.json"), "{}");
    fs.mkdirSync(path.join(home, ".config", "pi"), { recursive: true });
    fs.writeFileSync(path.join(home, ".config", "pi", "mcp.json"), "{}");
    const detected = detectClients({ home, platform: process.platform, env: {} });
    const map = Object.fromEntries(detected.map((entry) => [entry.id, entry.detected]));
    assert.equal(map.cursor, true);
    assert.equal(map["pi-roam"], true);
    assert.equal(map.codex, false);
    assert.equal(map["claude-code"], false);
    assert.equal(map["claude-desktop"], false);
    assert.equal(map.opencode, false);
    assert.deepEqual(detected.map((entry) => entry.id), [...CLIENT_IDS]);
  } finally {
    cleanup(home);
  }
});

await check("JSON configs merge without disturbing other servers or settings, with backup and idempotence", async () => {
  const home = tempHome();
  try {
    const file = path.join(home, ".cursor", "mcp.json");
    const original = `{\n  "mcpServers": {\n    "other": { "command": "other-server" }\n  },\n  "theme": "dark"\n}\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, original);

    const first = installMcpConfigs({
      home,
      env: {},
      platform: process.platform,
      clients: ["cursor"],
      lang: "en",
      engine: "bing",
    });
    assert.equal(first.results.length, 1);
    assert.equal(first.results[0].ok, true);
    assert.equal(first.results[0].status, "added");
    assert.equal(first.results[0].backup, `${file}${MCP_BACKUP_SUFFIX}`);
    const data = readJson(file);
    assert.equal(data.theme, "dark");
    assert.deepEqual(data.mcpServers.other, { command: "other-server" });
    assert.deepEqual(
      data.mcpServers[MCP_SERVER_NAME],
      buildServerEntry({ platform: process.platform, lang: "en", engine: "bing" }),
    );
    assert.equal(fs.readFileSync(`${file}${MCP_BACKUP_SUFFIX}`, "utf8"), original);

    const snapshot = fs.readFileSync(file, "utf8");
    const second = installMcpConfigs({
      home,
      env: {},
      platform: process.platform,
      clients: ["cursor"],
      lang: "en",
      engine: "bing",
    });
    assert.equal(second.results[0].changed, false);
    assert.equal(second.results[0].status, "unchanged");
    assert.equal(fs.readFileSync(file, "utf8"), snapshot);
  } finally {
    cleanup(home);
  }
});

await check("a conflicting existing entry is kept unless --force replaces it", async () => {
  const home = tempHome();
  try {
    const file = path.join(home, ".cursor", "mcp.json");
    const original = JSON.stringify({
      mcpServers: { [MCP_SERVER_NAME]: { command: "custom", args: [] } },
    }, null, 2) + "\n";
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, original);

    const kept = installMcpConfigs({ home, env: {}, clients: ["cursor"] });
    assert.equal(kept.results[0].ok, true);
    assert.equal(kept.results[0].changed, false);
    assert.equal(kept.results[0].status, "kept");
    assert.equal(fs.readFileSync(file, "utf8"), original);
    assert.equal(fs.existsSync(`${file}${MCP_BACKUP_SUFFIX}`), false);

    const forced = installMcpConfigs({
      home, env: {}, clients: ["cursor"], force: true, lang: "ru",
    });
    assert.equal(forced.results[0].status, "updated");
    assert.equal(forced.results[0].changed, true);
    const entry = readJson(file).mcpServers[MCP_SERVER_NAME];
    assert.equal(entry.env.MCP_LANG, "ru");
    assert.equal(fs.readFileSync(`${file}${MCP_BACKUP_SUFFIX}`, "utf8"), original);
  } finally {
    cleanup(home);
  }
});

await check("invalid JSON is reported and never overwritten", async () => {
  const home = tempHome();
  try {
    const file = path.join(home, ".cursor", "mcp.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{ broken json");
    const report = installMcpConfigs({ home, env: {}, clients: ["cursor"] });
    assert.equal(report.results[0].ok, false);
    assert.equal(report.results[0].status, "error");
    assert.equal(fs.readFileSync(file, "utf8"), "{ broken json");
    assert.equal(fs.existsSync(`${file}${MCP_BACKUP_SUFFIX}`), false);
  } finally {
    cleanup(home);
  }
});

await check("OpenCode parses JSONC and writes a local mcp entry with command array", async () => {
  const home = tempHome();
  try {
    const file = path.join(home, ".config", "opencode", "opencode.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{
  // existing comment
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "other": { "type": "local", "command": ["other"], "enabled": true, },
  },
}
`);
    assert.match(stripJsonComments("// x\n{\"a\":1}"), /^\s*\{\"a\":1\}/);
    const report = installMcpConfigs({
      home,
      env: {},
      platform: process.platform,
      clients: ["opencode"],
    });
    assert.equal(report.results[0].ok, true);
    assert.equal(report.results[0].status, "added");
    const data = readJson(file);
    assert.deepEqual(data.mcp.other, { type: "local", command: ["other"], enabled: true });
    assert.equal(data.$schema, "https://opencode.ai/config.json");
    const expected = buildOpencodeEntry(buildServerEntry({ platform: process.platform }));
    assert.deepEqual(data.mcp[MCP_SERVER_NAME], expected);
    assert.deepEqual(expected.command.slice(0, 2), process.platform === "win32" ? ["cmd", "/c"] : ["npx", "-y"]);
    assert.equal(expected.type, "local");
    assert.equal(expected.enabled, true);

    const again = installMcpConfigs({
      home, env: {}, platform: process.platform, clients: ["opencode"],
    });
    assert.equal(again.results[0].status, "unchanged");
  } finally {
    cleanup(home);
  }
});

await check("Pi Roam writes the agents' mcpServers file", async () => {
  const home = tempHome();
  try {
    const report = installMcpConfigs({
      home,
      env: {},
      platform: process.platform,
      clients: ["pi-roam"],
    });
    assert.equal(report.results[0].ok, true);
    const file = path.join(home, ".config", "pi", "mcp.json");
    assert.equal(report.results[0].file, file);
    const data = readJson(file);
    assert.deepEqual(
      data.mcpServers[MCP_SERVER_NAME],
      buildServerEntry({ platform: process.platform }),
    );
  } finally {
    cleanup(home);
  }
});

await check("Codex TOML appends, keeps other tables and comments, is idempotent and supports --force", async () => {
  const home = tempHome();
  try {
    const file = path.join(home, ".codex", "config.toml");
    const original = `# top comment\n[mcp_servers.other]\ncommand = "other"\nargs = []\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, original);

    const first = installMcpConfigs({
      home,
      env: {},
      platform: process.platform,
      clients: ["codex"],
    });
    assert.equal(first.results[0].ok, true);
    assert.equal(first.results[0].status, "added");
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, /# top comment/);
    assert.match(text, /\[mcp_servers\.other\]/);
    assert.match(text, /\[mcp_servers\.dsh-free-search\]/);
    assert.match(text, /\[mcp_servers\.dsh-free-search\.env\]/);
    assert.match(text, /MCP_LANG = "zh"/);
    const expectedEntry = buildServerEntry({ platform: process.platform });
    const expectedArgs = `args = [${expectedEntry.args.map((value) => JSON.stringify(value)).join(", ")}]`;
    assert.ok(text.includes(`command = ${JSON.stringify(expectedEntry.command)}`));
    assert.ok(text.includes(expectedArgs));

    const second = installMcpConfigs({
      home, env: {}, platform: process.platform, clients: ["codex"],
    });
    assert.equal(second.results[0].status, "unchanged");
    assert.equal(fs.readFileSync(file, "utf8"), text);

    const forced = installMcpConfigs({
      home,
      env: {},
      platform: process.platform,
      clients: ["codex"],
      force: true,
      lang: "en",
    });
    assert.equal(forced.results[0].status, "updated");
    const after = fs.readFileSync(file, "utf8");
    assert.equal((after.match(/\[mcp_servers\.dsh-free-search\]/g) || []).length, 1);
    assert.match(after, /MCP_LANG = "en"/);
    assert.match(after, /\[mcp_servers\.other\]/);
    assert.equal(fs.readFileSync(`${file}${MCP_BACKUP_SUFFIX}`, "utf8"), text);

    const merged = mergeCodexConfig(
      `[mcp_servers.dsh-free-search]\ncommand = "old"\n\n[mcp_servers.dsh-free-search.env]\nOLD = "1"\n\n[mcp_servers.keep]\ncommand = "keep"\n`,
      buildServerEntry({ platform: "linux" }),
      { force: true },
    );
    assert.equal(merged.changed, true);
    assert.equal(merged.text.includes('command = "old"'), false);
    assert.equal(merged.text.includes('OLD = "1"'), false);
    assert.match(merged.text, /\[mcp_servers\.keep\]/);
    assert.match(merged.text, /MCP_SEARCH_ENGINE = "auto"/);
  } finally {
    cleanup(home);
  }
});

await check("a JSON merge rejects a non-object mcpServers container", async () => {
  assert.throws(
    () => mergeJsonConfig('{"mcpServers": []}', "mcpServers", buildServerEntry()),
    /mcpServers.*must be an object/,
  );
  assert.throws(
    () => mergeJsonConfig('{"mcp": "nope"}', "opencode", buildServerEntry()),
    /mcp.*must be an object/,
  );
  assert.throws(() => mergeJsonConfig("[]", "mcpServers", buildServerEntry()), /root must be a JSON object/);
});

await check("installMcpConfigs selects detected clients, --all, and dry-run writes nothing", async () => {
  const home = tempHome();
  try {
    const none = installMcpConfigs({ home, env: {}, platform: process.platform });
    assert.equal(none.results.length, 0);
    assert.equal(none.selected.length, 0);

    const dry = installMcpConfigs({
      home, env: {}, platform: process.platform, all: true, dryRun: true,
    });
    assert.equal(dry.results.length, CLIENT_IDS.length);
    assert.ok(dry.results.every((result) => result.ok && result.changed && result.dryRun));
    assert.equal(fs.existsSync(path.join(home, ".cursor", "mcp.json")), false);
    assert.equal(fs.existsSync(path.join(home, ".codex", "config.toml")), false);

    const all = installMcpConfigs({ home, env: {}, platform: process.platform, all: true });
    assert.equal(all.results.length, CLIENT_IDS.length);
    assert.ok(all.results.every((result) => result.ok && result.changed));
    const cursor = readJson(path.join(home, ".cursor", "mcp.json"));
    assert.ok(cursor.mcpServers[MCP_SERVER_NAME]);
    assert.ok(fs.existsSync(path.join(home, ".codex", "config.toml")));
    assert.ok(fs.existsSync(path.join(home, ".config", "pi", "mcp.json")));
  } finally {
    cleanup(home);
  }
});

await check("client ids validate and unknown arguments fail closed", async () => {
  assert.deepEqual(normalizeClientIds("cursor, cursor"), ["cursor"]);
  assert.throws(() => normalizeClientIds("nope"), /unknown client/);
  const errors = [];
  const code = runInitCommand(["--client", "nope"], {
    print: () => {},
    printError: (line) => errors.push(line),
  });
  assert.equal(code, 2);
  assert.match(errors.join("\n"), /unknown client/);
  const badFlag = runInitCommand(["--bogus"], {
    print: () => {},
    printError: (line) => errors.push(line),
  });
  assert.equal(badFlag, 2);
  assert.match(errors.join("\n"), /unknown argument/);
});

await check("CLI init --list, --dry-run, real write and extension flags work in a fake home", async () => {
  const home = tempHome();
  try {
    fs.mkdirSync(path.join(home, ".cursor"), { recursive: true });
    fs.writeFileSync(path.join(home, ".cursor", "mcp.json"), "{}");

    const list = runCli(["--list"], home);
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /detected\s+cursor/);
    assert.match(list.stdout, /not found\s+codex/);
    assert.equal(readJson(path.join(home, ".cursor", "mcp.json")).mcpServers, undefined);

    const dry = runCli(["--dry-run", "--client", "cursor", "--lang", "en"], home);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /would add/);
    assert.match(dry.stdout, /dry run: nothing was written/);
    assert.deepEqual(readJson(path.join(home, ".cursor", "mcp.json")), {});

    const write = runCli([
      "--client", "cursor",
      "--lang", "en",
      "--engine", "bing",
      "--extensions", "dsh-free-search-engine-brave",
    ], home);
    assert.equal(write.status, 0, write.stderr);
    assert.match(write.stdout, /added/);
    const data = readJson(path.join(home, ".cursor", "mcp.json"));
    const entry = data.mcpServers[MCP_SERVER_NAME];
    assert.equal(entry.env.MCP_LANG, "en");
    assert.equal(entry.env.MCP_SEARCH_ENGINE, "bing");
    assert.ok(entry.args.includes("dsh-free-search-engine-brave"));
    assert.ok(fs.existsSync(path.join(home, ".cursor", "mcp.json") + MCP_BACKUP_SUFFIX));

    const unknown = runCli(["--client", "nope"], home);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /unknown client/);
    const badArg = runCli(["--not-a-flag"], home);
    assert.equal(badArg.status, 2);
    assert.match(badArg.stderr, /unknown argument/);

    const bare = spawnSync(process.execPath, [binPath], { env: cliEnv(home), encoding: "utf8" });
    assert.equal(bare.status, 2);
    const unknownCommand = spawnSync(process.execPath, [binPath, "bogus"], { env: cliEnv(home), encoding: "utf8" });
    assert.equal(unknownCommand.status, 2);
  } finally {
    cleanup(home);
  }
});

await check("DSH detection reports the native plugin without writing MCP config", async () => {
  const home = tempHome();
  try {
    fs.mkdirSync(path.join(home, ".dsh", "profiles", "web"), { recursive: true });
    fs.writeFileSync(
      path.join(home, ".dsh", "profiles", "web", "cordis.patch.yml"),
      "- id: free-search\n  name: dsh-free-search\n",
    );
    const natives = detectNativeHosts({
      home,
      env: { DSH_HOME: path.join(home, ".dsh") },
    });
    assert.equal(natives.dsh.detected, true);
    assert.equal(natives.dsh.pluginInstalled, true);
    const report = installMcpConfigs({ home, env: {}, platform: process.platform });
    assert.equal(report.selected.includes("dsh"), false);
  } finally {
    cleanup(home);
  }
});

await check("installer CLI is standalone and wired through the existing bin", async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));
  assert.equal(pkg.bin["dsh-free-search"], "bin/restore.js");
  const bin = fs.readFileSync(new URL("bin/restore.js", root), "utf8");
  assert.match(bin, /if \(command === "init"\)/);
  assert.match(bin, /runInitCommand/);
  const lib = fs.readFileSync(new URL("lib/mcp_installer.js", root), "utf8");
  assert.equal(/@deepseek-ai\//.test(lib), false, "installer must not import host packages");
  const imports = [...lib.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
  assert.deepEqual(imports.sort(), ["node:fs", "node:os", "node:path"]);
});

console.log(`OK: ${checks} MCP installer checks passed`);
