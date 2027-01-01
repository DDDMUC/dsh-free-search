// Unit tests for lib/session_switch.js: unified mute + engine ("turn" | "session") state machine,
// one-shot switch notice formatting (zh/en/ru), v1/v2 persistence, and turn/end restore.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionSwitchController, formatSwitchNotice } from "../lib/session_switch.js";

let checks = 0;
function check(name, fn) {
  fn();
  console.log(`  ok  ${name}`);
  checks++;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-switch-"));
const stateFile = path.join(tmpDir, "free-search-web-mute.json");

try {
  check("engine turn/session overrides emit exact turn + scope notices and restore on turn/end", () => {
    const sw = createSessionSwitchController();
    assert.equal(sw.getEngineOverride("s1"), "");
    assert.equal(sw.getNotice("s1"), null);

    sw.setEngine("s1", "exa", "turn", { turn: 3, fallbackEngine: "bing" });
    assert.equal(sw.getEngineOverride("s1"), "exa");
    const nTurnZh = formatSwitchNotice(sw.getNotice("s1"), "zh", { fallbackEngine: "bing" });
    assert.match(nTurnZh, /第 3 轮/);
    assert.match(nTurnZh, /「exa」/);
    assert.match(nTurnZh, /单轮/);
    assert.match(nTurnZh, /「bing」/);

    sw.onTurnEnd("s1", { nextTurn: 4, fallbackEngine: "bing" });
    assert.equal(sw.getEngineOverride("s1"), "");
    const nRestoreEn = formatSwitchNotice(sw.getNotice("s1"), "en", { fallbackEngine: "bing" });
    assert.match(nRestoreEn, /Turn 4/);
    assert.match(nRestoreEn, /"bing"/);

    sw.setEngine("s1", "multi", "session", { turn: 5, fallbackEngine: "bing" });
    assert.equal(sw.getEngineOverride("s1"), "multi");
    assert.equal(sw.onTurnEnd("s1", { nextTurn: 6, fallbackEngine: "bing" }), null);
    const nSessRu = formatSwitchNotice(sw.getNotice("s1"), "ru", { fallbackEngine: "bing" });
    assert.match(nSessRu, /Ход 5/);
    assert.match(nSessRu, /«multi»/);
    assert.match(nSessRu, /постоянно/);
  });

  check("mute turn over session keeps omitTools; engine turn over mute lifts omitTools without double break", () => {
    const sw = createSessionSwitchController();
    sw.setMute("s2", "session", { omitTools: true, turn: 1, fallbackEngine: "auto" });
    assert.equal(sw.shouldOmit("s2"), true);
    const nMute1 = formatSwitchNotice(sw.getNotice("s2"), "zh");
    assert.match(nMute1, /第 1 轮/);
    assert.match(nMute1, /持久/);
    assert.match(nMute1, /已省略联网工具定义/);

    sw.setMute("s2", "turn", { turn: 2, fallbackEngine: "auto" });
    assert.equal(sw.shouldOmit("s2"), true);
    assert.match(formatSwitchNotice(sw.getNotice("s2"), "zh"), /单轮/);
    sw.onTurnEnd("s2", { nextTurn: 3, fallbackEngine: "auto" });
    assert.equal(sw.get("s2").mode, "session");
    assert.equal(sw.shouldOmit("s2"), true);

    sw.setEngine("s2", "ddg", "turn", { turn: 3, fallbackEngine: "auto" });
    assert.equal(sw.get("s2").mode, "off");
    assert.equal(sw.shouldOmit("s2"), false);
    assert.equal(sw.getEngineOverride("s2"), "ddg");
    assert.equal(sw.checkTool("s2", "web_search", {}), null);
    sw.onTurnEnd("s2", { nextTurn: 4, fallbackEngine: "auto" });
    assert.equal(sw.get("s2").mode, "session");
    assert.equal(sw.shouldOmit("s2"), false, "restoring mute after an engine turn keeps omitTools false");
    assert.equal(sw.checkTool("s2", "web_search", {}, "zh")?.kind, "deny");
  });

  check("engine turn over persistent engine restores previous persistent engine", () => {
    const sw = createSessionSwitchController();
    sw.setEngine("s3", "exa", "session", { turn: 1, fallbackEngine: "bing" });
    sw.setEngine("s3", "ddg", "turn", { turn: 2, fallbackEngine: "bing" });
    assert.equal(sw.getEngineOverride("s3"), "ddg");
    assert.match(formatSwitchNotice(sw.getNotice("s3"), "zh"), /「ddg」.*单轮.*「exa」/);
    sw.onTurnEnd("s3", { nextTurn: 3, fallbackEngine: "bing" });
    assert.equal(sw.getEngineOverride("s3"), "exa");
    assert.equal(sw.get("s3").engineScope, "session");
    assert.match(formatSwitchNotice(sw.getNotice("s3"), "zh"), /第 3 轮.*「exa」/);
  });

  check("persists v2 session states + lastNotice and reads legacy v1 mute files", () => {
    fs.writeFileSync(stateFile, JSON.stringify({
      version: 1,
      sessions: {
        legacy: { mode: "session", omitTools: true, updatedAt: 1000 },
      },
    }), "utf8");

    const s1 = createSessionSwitchController({ filePath: stateFile });
    assert.equal(s1.get("legacy").mode, "session");
    assert.equal(s1.shouldOmit("legacy"), true);

    s1.setEngine("eng-s", "exa", "session", { turn: 2, fallbackEngine: "bing" });
    s1.setEngine("tmp-s", "ddg", "turn", { turn: 2, fallbackEngine: "bing" });

    const s2 = createSessionSwitchController({ filePath: stateFile });
    assert.equal(s2.getEngineOverride("eng-s"), "exa");
    assert.equal(s2.getNotice("eng-s")?.turn, 2);
    assert.equal(s2.getEngineOverride("tmp-s"), "", "ephemeral turn override is not persisted");
    assert.equal(s2.get("legacy").mode, "session");
  });

  check("server wires sessionSwitch into routing and agent.ctx.systemPrompt.context", () => {
    const serverSrc = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
    assert.match(serverSrc, /sessionSwitch\.getEngineOverride\(activeSid\)/);
    assert.match(serverSrc, /sp\.context\(\{/);
    assert.match(serverSrc, /name:\s*"free-search:switch"/);
    assert.match(serverSrc, /const allowOmit = requestedOmit === true && \(keepOmit \|\| !started\);/);
    assert.match(serverSrc, /agentTools\.restrict\(\{ deny \}\)/);
    assert.match(serverSrc, /globalToolsSvc\.get\(name\) !== undefined/);
    assert.match(serverSrc, /name:\s*"free-search:engines",\s*order:\s*500,\s*interpolate:\s*false,\s*text:\s*""/);
    assert.match(serverSrc, /if \(sessionSwitch\.shouldOmit\(sid\)\) \{\s*disposeSwitchContext\(sid\);\s*return;\s*\}/);
    assert.match(serverSrc, /for \(const sid of \[\.\.\.mutedPromptShadows\.keys\(\)\]\) disposePromptShadow\(sid\);/);
    assert.match(serverSrc, /\["tool:web_search",\s*"TOOL_WEB_SEARCH"\]/);
    assert.match(serverSrc, /\["tool:web_fetch",\s*"TOOL_WEB_FETCH"\]/);
    assert.match(serverSrc, /for \(const sid of \[\.\.\.hostWebShadows\.keys\(\)\]\) disposeHostWebShadow\(sid\);/);
  });

  check("Tools & Prompts settings UI displays read-only tri-lingual switch reminder previews", () => {
    const clientSrc = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
    assert.match(clientSrc, /const renderSwitchNoticeSegment = \(\) =>/);
    assert.match(clientSrc, /runtimeHead\(t\.runtimeSwitchNoticeHint, t\.runtimeSwitchNotice, runtimeLangButtons\(\)\)/);
    assert.match(clientSrc, /showScope\("switch"\) \? renderSwitchNoticeSegment\(\) : null/);
    assert.match(clientSrc, /copy\.switchMuteTurn\(\{ turn: "N", prev: "<prev>" \}\)/);
    assert.match(clientSrc, /copy\.switchRestore\(\{ turn: "N", target: "<prev>" \}\)/);
    assert.match(clientSrc, /runtimeSwitchNotice:\s*"会话切换提醒"/);
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`OK: ${checks} session switch checks passed`);
