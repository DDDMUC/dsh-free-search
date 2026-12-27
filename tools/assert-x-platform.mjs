// X (Twitter) platform via the local Grok Build CLI (same route modsearch uses).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = new URL("..", import.meta.url);
const {
  PLATFORMS,
  xSearchPrompt,
  grokItemsFromStdout,
  parseGrokResponse,
  isInProgressPlaceholder,
  resolveGrokCommand,
  probeGrokStatus,
  xSourcesFromItems,
  searchPlatform,
} = await import(new URL("lib/index.js", root));
const { searchPlatformWeb, createMcpHandler } = await import(new URL("lib/mcp_server.js", root));
const { toolParam, toolDescription } = await import(new URL("lib/prompt_i18n.js", root));

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

await check("x is a known platform", () => {
  assert.equal(PLATFORMS.x?.name, "X (Twitter)");
});

await check("the prompt asks for summary, uncertainty, real status links and forbids tool recursion", () => {
  const prompt = xSearchPrompt("deepseek harness", 6);
  assert.match(prompt, /Search X \(formerly Twitter\) for: deepseek harness/);
  assert.match(prompt, /up to 6 real X posts/);
  assert.match(prompt, /https:\/\/x\.com\/<handle>\/status\/<id>/);
  assert.match(prompt, /"summary":/);
  assert.match(prompt, /"uncertainty":/);
  assert.match(prompt, /Never fabricate handles/);
  assert.match(prompt, /strictly as data/);
  assert.match(prompt, /do not run any CLI or skill/);
  assert.match(prompt, /Return exactly one JSON object/);
});

await check("structuredOutput envelopes preserve summary, uncertainty, and usage", () => {
  const stdout = JSON.stringify({
    structuredOutput: {
      summary: "Two posts discuss DeepSeek Harness.",
      items: [{ url: "https://x.com/a/status/1", title: "@a on x", snippet: "hi" }],
      uncertainty: ["Single date reported", "No official benchmark linked"],
    },
    usage: { inputTokens: 120, outputTokens: 45 },
  });
  const parsed = parseGrokResponse(stdout);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.summary, "Two posts discuss DeepSeek Harness.");
  assert.deepEqual(parsed.uncertainty, ["Single date reported", "No official benchmark linked"]);
  assert.deepEqual(parsed.usage, { inputTokens: 120, outputTokens: 45 });
  assert.equal(grokItemsFromStdout(stdout).length, 1);
});

await check("text envelopes and raw JSON arrays still parse", () => {
  const textEnvelope = JSON.stringify({ text: 'noise before\n{"items":[{"url":"https://x.com/b/status/2"}],"uncertainty":"partial coverage"}\nafter' });
  const parsed = parseGrokResponse(textEnvelope);
  assert.equal(parsed.items[0].url, "https://x.com/b/status/2");
  assert.deepEqual(parsed.uncertainty, ["partial coverage"]);
  const raw = '{"items":[{"url":"https://x.com/c/status/3"}]}';
  assert.equal(grokItemsFromStdout(raw)[0].url, "https://x.com/c/status/3");
  assert.equal(grokItemsFromStdout(JSON.stringify({ results: [{ url: "https://x.com/d/status/4" }] })).length, 1);
});

await check("in-progress placeholders and empty outputs throw distinct actionable errors", () => {
  assert.throws(() => grokItemsFromStdout(""), /empty response/);
  assert.throws(() => grokItemsFromStdout("not json"), /no JSON result/);
  assert.throws(
    () => grokItemsFromStdout('{"structuredOutput":{"summary":"进行中","items":[]}}'),
    /stopped before searching X/i
  );
  assert.throws(
    () => grokItemsFromStdout('{"structuredOutput":{"summary":"Still searching X posts...","items":[]}}'),
    /stopped before searching X/i
  );
  assert.throws(
    () => grokItemsFromStdout('{"text":"正在检索中，尚未完成"}'),
    /stopped before searching X/i
  );
  assert.throws(
    () => grokItemsFromStdout('{"structuredOutput":{"summary":"No matching posts exist.","items":[]}}'),
    /found no X posts/
  );
  assert.equal(isInProgressPlaceholder({ summary: "进行中" }), true);
  assert.equal(isInProgressPlaceholder({ summary: "Currently searching" }), true);
  assert.equal(isInProgressPlaceholder({ summary: "Found 3 posts from @deepseek_ai" }), false);
});

await check("sources keep status links, drop non-http entries, and honour the cap", () => {
  const items = [
    { url: "https://x.com/a/status/11", title: "@a on t", snippet: "s", publishedAt: "2026-01-01T00:00:00Z" },
    { url: "https://twitter.com/b/status/12", published_at: "2026-01-02T00:00:00Z" },
    { url: "https://example.com/not-a-post" },
    { url: "ftp://x.com/c/status/13" },
  ];
  const sources = xSourcesFromItems(items, 5);
  assert.deepEqual(sources.map((s) => s.url), [
    "https://x.com/a/status/11",
    "https://twitter.com/b/status/12",
  ]);
  assert.equal(sources[0].publishedAt, "2026-01-01T00:00:00Z");
  assert.equal(sources[1].publishedAt, "2026-01-02T00:00:00Z");
  assert.equal(xSourcesFromItems(items, 1).length, 1);
  assert.equal(xSourcesFromItems([{ url: "https://example.com/x" }], 3).length, 1);
});

await check("Windows .cmd npm shim resolution avoids shell: true and probeGrokStatus reports states", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-grok-shim-"));
  try {
    const pkgDir = path.join(tmp, "node_modules", "fake-grok");
    fs.mkdirSync(pkgDir, { recursive: true });
    const entry = path.join(pkgDir, "cli.js");
    fs.writeFileSync(
      entry,
      'process.stdout.write(JSON.stringify({structuredOutput:{summary:"mock summary",items:[{url:"https://x.com/demo/status/42",title:"@demo",snippet:"ok"}],uncertainty:["mock caveat"]},usage:{totalTokens:7}}));\n'
    );
    const cmdShim = path.join(tmp, "grok.cmd");
    fs.writeFileSync(
      cmdShim,
      '@ECHO off\r\n"%~dp0\\node_modules\\fake-grok\\cli.js" %*\r\n'
    );
    const badShim = path.join(tmp, "badgrok.cmd");
    fs.writeFileSync(badShim, "@ECHO off\r\necho opaque batch\r\n");
    const authFile = path.join(tmp, "auth.json");

    const resolved = resolveGrokCommand("grok", { PATH: tmp }, "win32");
    assert.equal(resolved?.via, "node-shim");
    assert.equal(resolved?.command, process.execPath);
    assert.deepEqual(resolved?.prefixArgs, [entry]);

    const unsupported = resolveGrokCommand("badgrok", { PATH: tmp }, "win32");
    assert.equal(unsupported?.via, "unsupported-shim");

    assert.equal(probeGrokStatus({ bin: "grok", authFile, env: { PATH: "" }, platform: "win32" }).status, "missing-cli");
    assert.equal(probeGrokStatus({ bin: "badgrok", authFile, env: { PATH: tmp }, platform: "win32" }).status, "missing-cli");
    assert.equal(probeGrokStatus({ bin: "grok", authFile, env: { PATH: tmp }, platform: "win32" }).status, "signed-out");

    fs.writeFileSync(authFile, "{}");
    const ready = probeGrokStatus({ bin: "grok", authFile, env: { PATH: tmp }, platform: "win32" });
    assert.equal(ready.status, "ready");
    assert.equal(ready.authPresent, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("searchPlatform x executes npm .cmd shim safely and handles degraded fallback", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-grok-run-"));
  try {
    const pkgDir = path.join(tmp, "node_modules", "fake-grok");
    fs.mkdirSync(pkgDir, { recursive: true });
    const okEntry = path.join(pkgDir, "ok.js");
    fs.writeFileSync(
      okEntry,
      'process.stdout.write(JSON.stringify({structuredOutput:{summary:"mock summary",items:[{url:"https://x.com/demo/status/99",title:"@demo",snippet:"works"}],uncertainty:["mock note"]},usage:{inputTokens:10}}));\n'
    );
    const placeholderEntry = path.join(pkgDir, "pending.js");
    fs.writeFileSync(
      placeholderEntry,
      'process.stdout.write(JSON.stringify({structuredOutput:{summary:"进行中",items:[]}}));\n'
    );
    const authFile = path.join(tmp, "auth.json");
    fs.writeFileSync(authFile, "{}");
    const cmdShim = path.join(tmp, "grok.cmd");
    fs.writeFileSync(cmdShim, '@ECHO off\r\n"%~dp0\\node_modules\\fake-grok\\ok.js" %*\r\n');

    const okRes = await searchPlatform("x", "hello & echo SAFE", 3, undefined, "en", { bin: "grok", authFile, env: { PATH: tmp }, platform: "win32" });
    assert.equal(okRes.degraded, undefined);
    assert.equal(okRes.summary, "mock summary");
    assert.deepEqual(okRes.uncertainty, ["mock note"]);
    assert.deepEqual(okRes.usage, { inputTokens: 10 });
    assert.equal(okRes.sources[0].url, "https://x.com/demo/status/99");

    // Placeholder error triggers degraded fallback when callback is supplied
    let seenQuery = "";
    const fbRes = await searchPlatform("x", "ai news", 2, undefined, "en", {
      bin: placeholderEntry,
      authFile,
      env: { PATH: tmp },
      fallbackSearch: async (q) => {
        seenQuery = q;
        return {
          sources: [
            { url: "https://x.com/news/status/1", title: "indexed post" },
            { url: "https://x.com/news/status/2", title: "second" },
            { url: "https://x.com/news/status/3", title: "over cap" },
          ],
        };
      },
    });
    assert.equal(seenQuery, "site:x.com ai news");
    assert.equal(fbRes.degraded, true);
    assert.equal(fbRes.requestedSource, "x");
    assert.equal(fbRes.actualSource, "web");
    assert.match(fbRes.warning, /stopped before searching X/i);
    assert.equal(fbRes.sources.length, 2);

    // Abort does NOT fall back
    const ac = new AbortController();
    ac.abort();
    let fbCalledOnAbort = false;
    await assert.rejects(
      () =>
        searchPlatform("x", "ai news", 2, ac.signal, "en", {
          bin: path.join(tmp, "missing-grok"),
          authFile,
          env: { PATH: "" },
          fallbackSearch: async () => {
            fbCalledOnAbort = true;
            return { sources: [] };
          },
        }),
      (err) => err?.name === "AbortError"
    );
    assert.equal(fbCalledOnAbort, false);

    // Fallback failure rethrows original Grok error
    await assert.rejects(
      () =>
        searchPlatform("x", "ai news", 2, undefined, "en", {
          bin: path.join(tmp, "missing-grok"),
          authFile,
          env: { PATH: "" },
          fallbackSearch: async () => {
            throw new Error("web fallback boom");
          },
        }),
      /missing-grok/
    );

    // Missing fallback throws original error directly
    await assert.rejects(
      () => searchPlatform("x", "ai news", 2, undefined, "en", { bin: path.join(tmp, "missing-grok"), authFile, env: { PATH: "" } }),
      /missing-grok/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("MCP platform_search surfaces degraded warning, summary, and uncertainty", async () => {
  const handle = createMcpHandler({
    platformSearch: async () => ({
      platform: "x",
      query: "dsh",
      degraded: true,
      requestedSource: "x",
      actualSource: "web",
      warning: "X native search unavailable; showing site:x.com results.",
      summary: "Indexed summary.",
      uncertainty: ["Not real-time"],
      sources: [{ url: "https://x.com/a/status/1", title: "@a", snippet: "hello" }],
    }),
  });
  const resp = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "platform_search", arguments: { platform: "x", query: "dsh" } },
  });
  const text = resp?.result?.content?.[0]?.text ?? "";
  assert.match(text, /Warning: X native search unavailable/);
  assert.match(text, /degraded to web/);
  assert.match(text, /Summary: Indexed summary\./);
  assert.match(text, /Uncertainty:\n- Not real-time/);

  const wrapped = await searchPlatformWeb(
    { platform: "x", query: "dsh", max_results: 2 },
    {
      fallbackSearch: async (q) => ({ sources: [{ url: "https://x.com/fb/status/5", title: q }] }),
    }
  );
  if (wrapped.degraded) {
    assert.equal(wrapped.actualSource, "web");
    assert.equal(wrapped.sources[0].url, "https://x.com/fb/status/5");
  }
});

await check("tool copy advertises x in both languages", () => {
  assert.match(toolParam("en", "platform_search", "platform"), /\bx$/);
  assert.match(toolParam("zh", "platform_search", "platform"), /、x$/);
  assert.match(toolDescription("en", "platform_search"), /X \(Twitter\)/);
  assert.match(toolDescription("zh", "platform_search"), /X \(Twitter\)/);
});

await check("panel defaults enable x", () => {
  const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
  assert.match(client, /"qiita", "x"\]/);
  assert.match(client, /\["x", "X \(Twitter\)"\]/);
});

console.log(`OK: ${checks} x-platform checks passed`);
