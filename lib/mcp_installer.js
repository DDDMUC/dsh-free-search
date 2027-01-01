// Cross-host MCP installer for `dsh-free-search init`.
//
// Pure Node (no DSH runtime imports): detects local MCP clients and merges a
// single `dsh-free-search` server entry into each client's config, keeping the
// rest of the file untouched. Writes are backed up and idempotent; an existing
// entry that differs is preserved unless `--force` is given.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const MCP_SERVER_NAME = "dsh-free-search";
export const MCP_BACKUP_SUFFIX = ".bak-before-free-search-init";

export const CLIENT_IDS = Object.freeze([
  "claude-desktop",
  "claude-code",
  "cursor",
  "codex",
  "opencode",
  "pi-roam",
]);

const CLIENT_LABELS = Object.freeze({
  "claude-desktop": "Claude Desktop",
  "claude-code": "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
  opencode: "OpenCode",
  "pi-roam": "Pi Roam",
});

const DEFAULT_LANG = "zh";
const DEFAULT_ENGINE = "auto";

function resolveHome(env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

/** Path flavour matching the target platform, so path assertions work cross-OS. */
function platformPath(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

/**
 * Where each supported client keeps its MCP configuration.
 * `detectDir` is the directory whose presence means the client is installed.
 */
export function resolveClientTargets({
  home = resolveHome(process.env),
  env = process.env,
  platform = process.platform,
} = {}) {
  const p = platformPath(platform);
  const xdgConfig = env.XDG_CONFIG_HOME || p.join(home, ".config");
  const appData = env.APPDATA || p.join(home, "AppData", "Roaming");
  const claudeDesktop = platform === "win32"
    ? p.join(appData, "Claude", "claude_desktop_config.json")
    : platform === "darwin"
      ? p.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
      : p.join(xdgConfig, "Claude", "claude_desktop_config.json");

  const opencodeDir = p.join(xdgConfig, "opencode");
  const opencodeJson = p.join(opencodeDir, "opencode.json");
  const opencodeJsonc = p.join(opencodeDir, "opencode.jsonc");
  const opencodeFile = fs.existsSync(opencodeJson)
    ? opencodeJson
    : fs.existsSync(opencodeJsonc)
      ? opencodeJsonc
      : opencodeJson;

  const codexHome = env.CODEX_HOME || p.join(home, ".codex");
  const piDir = p.join(home, ".config", "pi");
  const claudeCodeFile = env.CLAUDE_CONFIG_DIR
    ? p.join(env.CLAUDE_CONFIG_DIR, ".claude.json")
    : p.join(home, ".claude.json");

  return {
    "claude-desktop": {
      id: "claude-desktop",
      label: CLIENT_LABELS["claude-desktop"],
      format: "mcpServers",
      file: claudeDesktop,
      detectDir: p.dirname(claudeDesktop),
    },
    "claude-code": {
      id: "claude-code",
      label: CLIENT_LABELS["claude-code"],
      format: "mcpServers",
      file: claudeCodeFile,
      detectDir: env.CLAUDE_CONFIG_DIR || p.join(home, ".claude"),
    },
    cursor: {
      id: "cursor",
      label: CLIENT_LABELS.cursor,
      format: "mcpServers",
      file: p.join(home, ".cursor", "mcp.json"),
      detectDir: p.join(home, ".cursor"),
    },
    codex: {
      id: "codex",
      label: CLIENT_LABELS.codex,
      format: "codex",
      file: p.join(codexHome, "config.toml"),
      detectDir: codexHome,
    },
    opencode: {
      id: "opencode",
      label: CLIENT_LABELS.opencode,
      format: "opencode",
      file: opencodeFile,
      detectDir: opencodeDir,
    },
    "pi-roam": {
      id: "pi-roam",
      label: CLIENT_LABELS["pi-roam"],
      format: "mcpServers",
      file: p.join(piDir, "mcp.json"),
      detectDir: piDir,
    },
  };
}

/** True when the client's config file or installation directory exists. */
export function isClientDetected(target) {
  return fs.existsSync(target.file) || fs.existsSync(target.detectDir);
}

/** Returns every supported client with its target path and detection state. */
export function detectClients(options = {}) {
  const targets = resolveClientTargets(options);
  return CLIENT_IDS.map((id) => {
    const target = targets[id];
    return { ...target, detected: isClientDetected(target) };
  });
}

/**
 * Native hosts that do not use MCP config: DSH uses the native plugin and
 * should not be handed a duplicate MCP server row.
 */
export function detectNativeHosts({
  home = resolveHome(process.env),
  env = process.env,
} = {}) {
  const p = platformPath(process.platform);
  const dshHome = env.DSH_HOME || p.join(home, ".dsh");
  const detected = fs.existsSync(dshHome);
  let pluginInstalled = false;
  if (detected) {
    const candidates = [p.join(dshHome, "cordis.patch.yml")];
    const profilesDir = p.join(dshHome, "profiles");
    try {
      for (const entry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        if (entry.isDirectory()) candidates.push(p.join(profilesDir, entry.name, "cordis.patch.yml"));
      }
    } catch {}
    for (const file of candidates) {
      try {
        if (fs.readFileSync(file, "utf8").includes(MCP_SERVER_NAME)) {
          pluginInstalled = true;
          break;
        }
      } catch {}
    }
  }
  return { dsh: { detected, home: dshHome, pluginInstalled } };
}

/** Validate npm package names passed via `--extensions`. */
export function normalizeExtensions(value) {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(",");
  const out = [];
  for (const item of raw) {
    const name = String(item).trim();
    if (name === "") continue;
    const valid = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name);
    if (!valid) throw new Error(`invalid extension package name "${name}"`);
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** The canonical stdio MCP server entry; Windows wraps npx with `cmd /c`. */
export function buildServerEntry({
  platform = process.platform,
  lang = DEFAULT_LANG,
  engine = DEFAULT_ENGINE,
  extensions = [],
} = {}) {
  const packages = normalizeExtensions(extensions);
  const baseArgs = ["-y", "-p", "dsh-free-search"];
  for (const pkg of packages) baseArgs.push("-p", pkg);
  baseArgs.push("dsh-free-search-mcp");
  const argv = platform === "win32"
    ? ["cmd", "/c", "npx", ...baseArgs]
    : ["npx", ...baseArgs];
  return {
    command: argv[0],
    args: argv.slice(1),
    env: { MCP_LANG: lang, MCP_SEARCH_ENGINE: engine },
  };
}

/** OpenCode local MCP entry format (command as an argv array). */
export function buildOpencodeEntry(server) {
  return {
    type: "local",
    command: [server.command, ...server.args],
    enabled: true,
    environment: { ...server.env },
  };
}

/** Remove `//` and block comments outside JSON strings. */
export function stripJsonComments(text) {
  let out = "";
  let state = "normal";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (state === "normal") {
      if (ch === '"') {
        state = "string";
        out += ch;
      } else if (ch === "/" && next === "/") {
        state = "line";
        i += 1;
      } else if (ch === "/" && next === "*") {
        state = "block";
        i += 1;
      } else {
        out += ch;
      }
    } else if (state === "string") {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 1;
      } else if (ch === '"') {
        state = "normal";
      }
    } else if (state === "line") {
      if (ch === "\n" || ch === "\r") {
        state = "normal";
        out += ch;
      }
    } else if (ch === "*" && next === "/") {
      state = "normal";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      out += ch;
    }
  }
  return out;
}

function stripTrailingCommas(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === "}" || text[j] === "]") continue;
    }
    out += ch;
  }
  return out;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function jsonDeepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => jsonDeepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && jsonDeepEqual(a[key], b[key]));
  }
  return false;
}

/**
 * Merge the server entry into a JSON/JSONC config document.
 * Returns { changed, status, text } and never writes to disk.
 */
export function mergeJsonConfig(text, format, server, {
  serverName = MCP_SERVER_NAME,
  force = false,
} = {}) {
  const original = String(text ?? "");
  const hadBom = original.charCodeAt(0) === 0xfeff;
  const body = hadBom ? original.slice(1) : original;
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const trailingNewline = body === "" || /\r?\n$/.test(body);
  let data = {};
  if (body.trim() !== "") {
    data = JSON.parse(stripTrailingCommas(stripJsonComments(body)));
  }
  if (!isPlainObject(data)) throw new Error("config root must be a JSON object");

  const containerKey = format === "opencode" ? "mcp" : "mcpServers";
  if (data[containerKey] !== undefined && !isPlainObject(data[containerKey])) {
    throw new Error(`"${containerKey}" must be an object`);
  }
  const container = data[containerKey] ?? {};
  const desired = format === "opencode" ? buildOpencodeEntry(server) : server;
  const existing = container[serverName];
  if (jsonDeepEqual(existing, desired)) {
    return { changed: false, status: "unchanged", text: original };
  }
  if (existing !== undefined && !force) {
    return { changed: false, status: "kept", text: original };
  }
  container[serverName] = desired;
  data[containerKey] = container;

  const indentMatch = /\n([ \t]+)"/.exec(body);
  const indent = indentMatch ? indentMatch[1] : "  ";
  let out = JSON.stringify(data, null, indent);
  if (eol === "\r\n") out = out.replace(/\n/g, "\r\n");
  if (trailingNewline) out += eol;
  if (hadBom) out = `\ufeff${out}`;
  return {
    changed: true,
    status: existing === undefined ? "added" : "updated",
    text: out,
  };
}

function tomlString(value) {
  return JSON.stringify(String(value));
}

function tomlStringArray(values) {
  return `[${values.map(tomlString).join(", ")}]`;
}

/** Render the canonical Codex `config.toml` tables for this server. */
export function renderCodexSection(server, serverName = MCP_SERVER_NAME) {
  const lines = [
    `[mcp_servers.${serverName}]`,
    `command = ${tomlString(server.command)}`,
    `args = ${tomlStringArray(server.args)}`,
  ];
  const keys = Object.keys(server.env).sort();
  if (keys.length > 0) {
    lines.push("", `[mcp_servers.${serverName}.env]`);
    for (const key of keys) lines.push(`${key} = ${tomlString(server.env[key])}`);
  }
  return lines.join("\n");
}

function tomlHeaderPath(line) {
  const match = /^\s*\[([^\[\]]+)\]\s*(?:#.*)?$/.exec(line);
  if (!match) return null;
  return match[1].split(".").map((part) => part.trim().replace(/^["']|["']$/g, ""));
}

function findServerRanges(lines, serverName) {
  const ranges = [];
  let i = 0;
  while (i < lines.length) {
    const parts = tomlHeaderPath(lines[i]);
    if (parts === null) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && tomlHeaderPath(lines[end]) === null) end += 1;
    if (parts[0] === "mcp_servers" && parts[1] === serverName) ranges.push({ start: i, end });
    i = end;
  }
  return ranges;
}

/**
 * Merge the server entry into a Codex TOML config document.
 * Existing `[mcp_servers.<name>]` and its subtables are preserved unless forced.
 */
export function mergeCodexConfig(text, server, {
  serverName = MCP_SERVER_NAME,
  force = false,
} = {}) {
  const original = String(text ?? "");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const normalized = original.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const ranges = findServerRanges(lines, serverName);
  const desired = renderCodexSection(server, serverName);
  const desiredLines = desired.split("\n");

  if (ranges.length > 0) {
    const existing = ranges
      .map((range) => lines.slice(range.start, range.end).join("\n").trim())
      .join("\n\n")
      .trim();
    if (existing === desired.trim()) {
      return { changed: false, status: "unchanged", text: original };
    }
    if (!force) return { changed: false, status: "kept", text: original };

    for (let index = ranges.length - 1; index >= 1; index -= 1) {
      lines.splice(ranges[index].start, ranges[index].end - ranges[index].start);
    }
    const first = ranges[0];
    lines.splice(first.start, first.end - first.start, ...desiredLines);
    const needsBlankBefore = first.start > 0 && lines[first.start - 1].trim() !== "";
    if (needsBlankBefore) lines.splice(first.start, 0, "");
    const after = first.start + (needsBlankBefore ? 1 : 0) + desiredLines.length;
    if (after < lines.length && lines[after].trim() !== "") lines.splice(after, 0, "");
    let out = lines.join("\n").replace(/\n+$/, "");
    out = `${out}\n`;
    return { changed: true, status: "updated", text: eol === "\r\n" ? out.replace(/\n/g, "\r\n") : out };
  }

  let out = normalized.replace(/\s+$/, "");
  out = out === "" ? desiredLines.join("\n") : `${out}\n\n${desiredLines.join("\n")}`;
  out = `${out}\n`;
  return { changed: true, status: "added", text: eol === "\r\n" ? out.replace(/\n/g, "\r\n") : out };
}

function installOneTarget(target, {
  server,
  force = false,
  dryRun = false,
  serverName = MCP_SERVER_NAME,
} = {}) {
  const base = { id: target.id, label: target.label, file: target.file };
  let original = "";
  let existed = false;
  try {
    if (fs.existsSync(target.file)) {
      existed = true;
      original = fs.readFileSync(target.file, "utf8");
    }
  } catch (error) {
    return { ...base, ok: false, changed: false, status: "error", error: String(error?.message ?? error) };
  }

  let merged;
  try {
    merged = target.format === "codex"
      ? mergeCodexConfig(original, server, { serverName, force })
      : mergeJsonConfig(original, target.format, server, { serverName, force });
  } catch (error) {
    return { ...base, ok: false, changed: false, status: "error", error: String(error?.message ?? error) };
  }

  if (!merged.changed) {
    return { ...base, ok: true, changed: false, status: merged.status, dryRun };
  }
  if (dryRun) {
    return { ...base, ok: true, changed: true, status: merged.status, dryRun: true, backup: null };
  }

  let backup = null;
  try {
    fs.mkdirSync(path.dirname(target.file), { recursive: true });
    if (existed) {
      backup = `${target.file}${MCP_BACKUP_SUFFIX}`;
      fs.writeFileSync(backup, original);
    }
    fs.writeFileSync(target.file, merged.text);
  } catch (error) {
    return { ...base, ok: false, changed: false, status: "error", error: String(error?.message ?? error) };
  }
  return { ...base, ok: true, changed: true, status: merged.status, dryRun: false, backup };
}

/** Validate an explicit `--client` list and return unique client ids. */
export function normalizeClientIds(clients) {
  const raw = Array.isArray(clients) ? clients : String(clients ?? "").split(",");
  const out = [];
  for (const item of raw) {
    const id = String(item).trim();
    if (id === "") continue;
    if (!CLIENT_IDS.includes(id)) {
      throw new Error(`unknown client "${id}" (expected: ${CLIENT_IDS.join(", ")})`);
    }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Detect (or select) clients and install the server entry into each config.
 * Returns one result per selected client plus the full detection table.
 */
export function installMcpConfigs({
  home,
  env = process.env,
  platform = process.platform,
  clients,
  all = false,
  force = false,
  dryRun = false,
  lang = DEFAULT_LANG,
  engine = DEFAULT_ENGINE,
  extensions = [],
  serverName = MCP_SERVER_NAME,
} = {}) {
  const requested = clients === undefined ? [] : normalizeClientIds(clients);
  const server = buildServerEntry({ platform, lang, engine, extensions });
  const detected = detectClients({ home, env, platform });
  const selected = detected.filter((target) => {
    if (requested.length > 0) return requested.includes(target.id);
    return all || target.detected;
  });
  const results = selected.map((target) =>
    installOneTarget(target, { server, force, dryRun, serverName }),
  );
  return { results, detected, selected: selected.map((target) => target.id) };
}

function describeResult(result, { force = false, serverName = MCP_SERVER_NAME } = {}) {
  const prefix = result.label;
  if (!result.ok) return `${prefix}: FAILED (${result.error})`;
  if (result.status === "unchanged") return `${prefix}: already configured (${result.file})`;
  if (result.status === "kept") {
    return `${prefix}: kept existing "${serverName}" entry (${result.file}); use --force to overwrite`;
  }
  const verb = result.dryRun
    ? result.status === "updated" ? "would update" : "would add"
    : result.status === "updated"
      ? "updated"
      : "added";
  const backup = result.backup ? `; backup: ${result.backup}` : "";
  return `${prefix}: ${verb} "${serverName}" in ${result.file}${backup}`;
}

export function describeInstallResults(results, options = {}) {
  if (results.length === 0) {
    return [
      "No supported MCP client was detected.",
      `Use --list to inspect paths, --client <id> to write anyway, or --all (clients: ${CLIENT_IDS.join(", ")}).`,
    ];
  }
  return results.map((result) => describeResult(result, options));
}

export function describeClients(detections, natives) {
  const lines = ["MCP client targets:"];
  for (const target of detections) {
    lines.push(`  ${target.detected ? "detected" : "not found"}  ${target.id}  ${target.file}`);
  }
  if (natives?.dsh?.detected) {
    lines.push(
      `DSH native host: ${natives.dsh.home} (plugin ${natives.dsh.pluginInstalled ? "installed" : "not found in profile patch"}); DSH uses the native plugin rather than MCP config.`,
    );
  }
  return lines;
}

function parseInitArgs(argv) {
  const options = {
    clients: [],
    all: false,
    dryRun: false,
    force: false,
    list: false,
    lang: DEFAULT_LANG,
    engine: DEFAULT_ENGINE,
    extensions: [],
  };
  const valueFlags = new Set(["--client", "--lang", "--engine", "--extensions"]);
  const boolFlags = new Set(["--all", "--dry-run", "--force", "--list"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (valueFlags.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`${arg} needs a value`);
      }
      i += 1;
      if (arg === "--client") options.clients.push(...value.split(",").map((s) => s.trim()).filter(Boolean));
      else if (arg === "--lang") options.lang = value.trim();
      else if (arg === "--engine") options.engine = value.trim();
      else if (arg === "--extensions") options.extensions.push(...value.split(",").map((s) => s.trim()).filter(Boolean));
    } else if (boolFlags.has(arg)) {
      if (arg === "--all") options.all = true;
      else if (arg === "--dry-run") options.dryRun = true;
      else if (arg === "--force") options.force = true;
      else if (arg === "--list") options.list = true;
    } else {
      throw new Error(`unknown argument "${arg}"`);
    }
  }
  if (options.clients.length > 0) normalizeClientIds(options.clients);
  if (!/^[A-Za-z]{2,8}(?:[-_][A-Za-z0-9]{2,8})?$/.test(options.lang)) {
    throw new Error(`invalid language "${options.lang}"`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(options.engine)) {
    throw new Error(`invalid engine "${options.engine}"`);
  }
  options.extensions = normalizeExtensions(options.extensions);
  return options;
}

/**
 * CLI entry for `dsh-free-search init ...`. Returns the process exit code.
 */
export function runInitCommand(argv, io = {}) {
  const print = io.print ?? ((line) => console.log(line));
  const printError = io.printError ?? ((line) => console.error(line));
  let options;
  try {
    options = parseInitArgs(argv);
  } catch (error) {
    printError(String(error?.message ?? error));
    printError("Run `dsh-free-search --help` for usage.");
    return 2;
  }
  const natives = detectNativeHosts();
  if (options.list) {
    const detections = detectClients();
    for (const line of describeClients(detections, natives)) print(line);
    return 0;
  }
  const report = installMcpConfigs({
    clients: options.clients.length > 0 ? options.clients : undefined,
    all: options.all,
    force: options.force,
    dryRun: options.dryRun,
    lang: options.lang,
    engine: options.engine,
    extensions: options.extensions,
  });
  for (const line of describeInstallResults(report.results, {
    force: options.force,
    serverName: MCP_SERVER_NAME,
  })) {
    print(line);
  }
  if (options.dryRun && report.results.some((result) => result.changed)) {
    print("(dry run: nothing was written)");
  }
  if (natives.dsh.detected && report.results.length > 0) {
    print(
      `DSH detected at ${natives.dsh.home}: DSH uses the native dsh-free-search plugin, so its config was not changed.`,
    );
  }
  return report.results.every((result) => result.ok) ? 0 : 1;
}
