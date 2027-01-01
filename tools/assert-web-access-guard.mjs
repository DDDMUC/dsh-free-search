// Unit tests for lib/web_access_guard.js (per-session mute, turn auto-restore, web_fetch blocking, persistence).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWebAccessGuard, isOnlineToolBlockedCall, pickExecSessionId, shouldOmitTools, OMIT_TOOL_NAMES } from "../lib/web_access_guard.js";

let checks = 0;
function check(name, fn) {
  fn();
  console.log(`  ok  ${name}`);
  checks++;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-web-mute-"));
const stateFile = path.join(tmpDir, "free-search-web-mute.json");

try {
  check("blocks web_search, web_fetch, all online tools, and extra_search online modes; keeps local tools", () => {
    for (const tool of [
      "web_search",
      "web_fetch",
      "advanced_search",
      "multi_search",
      "image_search",
      "video_search",
      "domain_search",
      "platform_search",
      "research",
      "deep_research",
      "scholar_fulltext",
      "scholar_citations",
      "weather",
      "parallel_fetch",
      "free_search_test",
    ]) {
      assert.equal(isOnlineToolBlockedCall(tool, {}), true, `${tool} should be blocked`);
    }
    assert.equal(isOnlineToolBlockedCall("file_search", {}), false);
    assert.equal(isOnlineToolBlockedCall("cache_search", {}), false);
    assert.equal(isOnlineToolBlockedCall("read_file", {}), false);
    assert.equal(isOnlineToolBlockedCall("extra_search", { mode: "file" }), false);
    assert.equal(isOnlineToolBlockedCall("extra_search", { mode: "cache" }), false);
    assert.equal(isOnlineToolBlockedCall("extra_search", { mode: "multi" }), true);
    assert.equal(isOnlineToolBlockedCall("extra_search", { mode: "image" }), true);
    assert.equal(isOnlineToolBlockedCall("extra_search", { mode: "research" }), true);
    assert.equal(isOnlineToolBlockedCall("extra_search", JSON.stringify({ mode: "domain" })), true);
    assert.equal(isOnlineToolBlockedCall("extra_search", "not-json"), true, "malformed extra_search fails closed");
    assert.equal(isOnlineToolBlockedCall("extra_search", {}), true, "missing mode fails closed");
  });

  check("turn mode blocks online tools + web_fetch and restores off on turn/end", () => {
    const guard = createWebAccessGuard();
    assert.deepEqual(guard.set("s1", "turn"), { sessionId: "s1", mode: "turn", prevMode: "off", omitTools: false });
    const denied = guard.checkTool("s1", "web_fetch", { url: "https://example.com" }, "en");
    assert.equal(denied?.kind, "deny");
    assert.equal(
      denied.reason,
      "The user has disabled web search and web_fetch. Do not try again; answer using only the existing conversation context and local files."
    );
    const deniedZh = guard.checkTool("s1", "web_search", { query: "test" }, "zh");
    assert.equal(deniedZh?.reason, "用户已禁用网页搜索和 web_fetch，勿再次尝试；仅使用现有对话上下文和本地文件作答。");
    const deniedRu = guard.checkTool("s1", "web_search", { query: "test" }, "ru");
    assert.equal(
      deniedRu?.reason,
      "Пользователь отключил веб-поиск и web_fetch. Не пытайтесь снова; отвечайте только на основе текущего контекста диалога и локальных файлов."
    );
    assert.equal(guard.checkTool("s1", "file_search", { query: "abc" }), null);
    assert.equal(guard.checkTool("s2", "web_search", { query: "other session" }), null);
    assert.deepEqual(guard.onTurnEnd("s1"), { sessionId: "s1", mode: "off", prevMode: "off", omitTools: false });
    assert.equal(guard.checkTool("s1", "web_fetch", { url: "https://example.com" }), null);
  });

  check("denial message is identical for turn and session modes across en/zh/ru", () => {
    const guard = createWebAccessGuard();
    guard.set("s-turn", "turn");
    guard.set("s-session", "session");
    for (const lang of ["en", "zh", "ru"]) {
      assert.equal(
        guard.checkTool("s-turn", "web_search", {}, lang)?.reason,
        guard.checkTool("s-session", "web_search", {}, lang)?.reason,
        `${lang} turn and session messages must match`
      );
    }
    assert.equal(
      guard.checkTool("s-turn", "web_search", {}, "fr")?.reason,
      guard.checkTool("s-turn", "web_search", {}, "zh")?.reason,
      "unknown lang falls back to zh"
    );
  });

  check("turn mode remembers prior session mode and preserves it across repeated turn clicks", () => {
    const guard = createWebAccessGuard();
    guard.set("s1", "session");
    assert.deepEqual(guard.set("s1", "turn"), { sessionId: "s1", mode: "turn", prevMode: "session", omitTools: false });
    assert.deepEqual(guard.set("s1", "turn"), { sessionId: "s1", mode: "turn", prevMode: "session", omitTools: false });
    assert.deepEqual(guard.onTurnEnd("s1"), { sessionId: "s1", mode: "session", prevMode: "off", omitTools: false });
    assert.equal(guard.checkTool("s1", "web_search", { query: "still blocked" })?.kind, "deny");
    assert.equal(guard.onTurnEnd("s1"), null, "session mode does not clear on turn/end");
    assert.equal(guard.checkTool("s1", "web_search", { query: "still blocked" })?.kind, "deny");
  });

  check("session mode persists across restarts; ephemeral turn mode does not", () => {
    const g1 = createWebAccessGuard({ filePath: stateFile });
    g1.set("persist-s", "session");
    g1.set("persist-omit", "session", { omitTools: true });
    g1.set("temp-s", "turn");
    g1.set("nested-s", "session");
    g1.set("nested-s", "turn");
    g1.set("nested-omit", "session", { omitTools: true });
    g1.set("nested-omit", "turn");

    const g2 = createWebAccessGuard({ filePath: stateFile });
    assert.deepEqual(g2.get("persist-s"), { sessionId: "persist-s", mode: "session", prevMode: "off", omitTools: false });
    assert.deepEqual(g2.get("persist-omit"), { sessionId: "persist-omit", mode: "session", prevMode: "off", omitTools: true });
    assert.deepEqual(g2.get("temp-s"), { sessionId: "temp-s", mode: "off", prevMode: "off", omitTools: false });
    assert.deepEqual(g2.get("nested-s"), { sessionId: "nested-s", mode: "session", prevMode: "off", omitTools: false });
    assert.deepEqual(g2.get("nested-omit"), { sessionId: "nested-omit", mode: "session", prevMode: "off", omitTools: true });

    g2.set("persist-s", "off");
    g2.set("persist-omit", "off");
    const g3 = createWebAccessGuard({ filePath: stateFile });
    assert.deepEqual(g3.get("persist-s"), { sessionId: "persist-s", mode: "off", prevMode: "off", omitTools: false });
    assert.deepEqual(g3.get("persist-omit"), { sessionId: "persist-omit", mode: "off", prevMode: "off", omitTools: false });
  });

  check("omitTools helper, turn preservation, and server-side first-turn enforcement wiring", () => {
    assert.equal(OMIT_TOOL_NAMES.includes("web_search"), true);
    assert.equal(OMIT_TOOL_NAMES.includes("web_fetch"), true);
    assert.equal(OMIT_TOOL_NAMES.includes("extra_search"), true);
    assert.equal(OMIT_TOOL_NAMES.includes("file_search"), false);
    assert.equal(OMIT_TOOL_NAMES.includes("cache_search"), false);

    const guard = createWebAccessGuard();
    assert.deepEqual(guard.set("o1", "session", { omitTools: true }), { sessionId: "o1", mode: "session", prevMode: "off", omitTools: true });
    assert.equal(shouldOmitTools(guard.get("o1")), true);
    assert.deepEqual(guard.set("o1", "turn"), { sessionId: "o1", mode: "turn", prevMode: "session", omitTools: true });
    assert.equal(shouldOmitTools(guard.get("o1")), true, "turn override keeps omitTools true when restoring session");
    assert.deepEqual(guard.onTurnEnd("o1"), { sessionId: "o1", mode: "session", prevMode: "off", omitTools: true });
    assert.equal(shouldOmitTools(guard.get("o1")), true);
    assert.deepEqual(guard.set("o1", "off"), { sessionId: "o1", mode: "off", prevMode: "off", omitTools: false });
    assert.equal(shouldOmitTools(guard.get("o1")), false);

    assert.deepEqual(guard.set("o2", "turn", { omitTools: true }), { sessionId: "o2", mode: "turn", prevMode: "off", omitTools: false });
    assert.equal(shouldOmitTools(guard.get("o2")), false, "standalone turn mode never omits tools");

    const serverSrc = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
    assert.match(serverSrc, /const allowOmit = requestedOmit === true && \(keepOmit \|\| !started\);/);
    assert.match(serverSrc, /agentTools\.restrict\(\{ deny \}\)/);
    assert.match(serverSrc, /globalToolsSvc\.get\(name\) !== undefined/);
  });

  check("settings client displays read-only tri-lingual webAccessDenied preview", () => {
    const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
    assert.match(client, /const renderWebAccessDeniedSegment = \(\) =>/);
    assert.match(client, /runtimeHead\(t\.runtimeWebAccessDeniedHint, t\.runtimeWebAccessDenied, runtimeLangButtons\(\)\)/);
    assert.match(client, /showScope\("result"\) \? renderWebAccessDeniedSegment\(\) : null/);
    assert.match(client, /用户已禁用网页搜索和 web_fetch，勿再次尝试；仅使用现有对话上下文和本地文件作答。/);
  });

  check("rejects empty sessionId and invalid modes", () => {
    const guard = createWebAccessGuard();
    assert.equal(guard.set("", "session"), null);
    assert.equal(guard.set("   ", "turn"), null);
    assert.equal(guard.set("s1", "bogus"), null);
    assert.equal(pickExecSessionId({ agent: { sessionId: "a", id: "b" } }), "a");
    assert.equal(pickExecSessionId({ agent: { id: "b" } }), "b");
    assert.equal(pickExecSessionId({ agent: { session: { id: "c" } } }), "c");
    assert.equal(pickExecSessionId({}), "");
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`OK: ${checks} web access guard checks passed`);
