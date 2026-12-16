// Exercise the ask-before-sending flow for Parallel without network calls.
import assert from "node:assert/strict";
import { CONTROLLED_STUBS } from "../lib/fetch_upstream.js";
import { normalizeParallelUrl, registerParallelFetchTool } from "../lib/parallel_fetch_tool.js";

process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST = "1";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  console.log("  ok  " + name);
  checks++;
};

const url = "https://93.184.216.34/file.pdf";
const otherUrl = "https://93.184.216.34/other.pdf";
const text = "Extracted page. ".repeat(24);
const calls = [];
CONTROLLED_STUBS.parallel = async (u, key, signal) => {
  calls.push({ u, key, signal });
  return text;
};

function extractQuestions(messageText) {
  const start = messageText.indexOf('{"questions":');
  assert.ok(start >= 0, `question JSON missing from: ${messageText}`);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < messageText.length; i++) {
    const ch = messageText[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return JSON.parse(messageText.slice(start, i + 1));
    }
  }
  assert.fail(`unterminated question JSON in: ${messageText}`);
}

function makeHarness(config = {}) {
  const state = {
    config: { promptLanguage: "zh", parallelFetch: "ask", blockedDomains: [], ...config },
    tools: new Map(),
    handlers: new Map(),
    effects: [],
  };
  const sctx = {
    tools: {
      register(definition) {
        state.tools.set(definition.name, definition);
        return () => {
          if (state.tools.get(definition.name) === definition) state.tools.delete(definition.name);
        };
      },
    },
    effect(fn) {
      state.effects.push(fn());
    },
    on(event, handler) {
      if (!state.handlers.has(event)) state.handlers.set(event, new Set());
      state.handlers.get(event).add(handler);
      return () => state.handlers.get(event)?.delete(handler);
    },
  };
  state.fireSettings = () => {
    for (const handler of state.handlers.get("settings/document-updated") ?? []) handler("free-search");
  };
  state.post = async (exec, result) => {
    const handler = [...(state.handlers.get("tools/post-execute") ?? [])].at(-1);
    assert.ok(handler, "post-execute handler missing");
    return handler(exec, result, async () => ({ kind: "accept" }));
  };
  const ctx = {
    inject(deps, callback) {
      if (deps.includes("tools")) callback(sctx);
    },
  };
  registerParallelFetchTool(ctx, {
    wrapUntrustedBlock: (body) => `<untrusted-web-content>\n${body}\n</untrusted-web-content>`,
    getConfig: () => state.config,
    ns: "free-search",
    isToolDisabled: (id) => (state.config.disabledTools ?? []).includes(id),
    allowedCidrs: () => [],
    blockedDomains: () => state.config.blockedDomains ?? [],
    isParallelEnabled: () => state.config.parallelDisabled !== true,
    engineAccessPolicy: () => state.config.engineAccessPolicy?.parallel ?? "",
  });
  return state;
}

const declared = (names = ["web_fetch", "ask_user_question", "parallel_fetch"]) => ({
  declarations: names.map((name) => ({ name })),
});
const failedFetch = { isError: true, error: { message: "could not fetch" }, content: [{ type: "text", text: "failed" }] };
const webFetch = (agent, extra = {}) => ({
  name: "web_fetch",
  arguments: { url },
  agent,
  toolStep: declared(),
  ...extra,
});

async function injectFailure(harness, agent, target = url) {
  const result = await harness.post(
    { name: "web_fetch", arguments: { url: target }, agent, toolStep: declared() },
    failedFetch
  );
  assert.equal(result.kind, "accept");
  const contexts = result.additionalContexts ?? [];
  assert.equal(contexts.length, 1);
  const message = contexts[0];
  assert.equal(message.role, "user");
  const questions = extractQuestions(message.content[0].text);
  return { text: message.content[0].text, question: questions.questions[0] };
}

async function askResult(harness, agent, question, selected, extra = {}) {
  return harness.post(
    {
      name: "ask_user_question",
      arguments: { questions: [{ ...question, ...extra }] },
      agent,
    },
    {
      isError: false,
      value: {
        answers: [
          {
            id: extra.id ?? question.id,
            selected,
            ...(extra.custom !== undefined ? { custom: extra.custom } : {}),
          },
        ],
      },
    }
  );
}

try {
  await check("URL normalization rejects query strings and credentials and removes fragments", async () => {
    assert.equal(normalizeParallelUrl(url + "#page=1").url, url);
    assert.match(normalizeParallelUrl(url + "?token=x").error, /query/);
    assert.match(normalizeParallelUrl("https://user:pass@example.com/a").error, /credentials/);
    assert.match(normalizeParallelUrl("ftp://example.com/a").error, /http/);
    assert.match(normalizeParallelUrl("").error, /required/);
  });

  await check("off mode neither registers parallel_fetch nor injects anything", async () => {
    const h = makeHarness({ parallelFetch: "off" });
    assert.equal(h.tools.has("parallel_fetch"), false);
    const agent = {};
    const out = await h.post(webFetch(agent), failedFetch);
    assert.equal(out.additionalContexts, undefined);
  });

  await check("ask mode injects only after an eligible failed web_fetch that can ask", async () => {
    const h = makeHarness();
    assert.ok(h.tools.get("parallel_fetch"));
    const agent = {};
    assert.equal((await h.post(webFetch(agent), { isError: false, value: {}, content: [] })).additionalContexts, undefined);
    assert.equal(
      (await h.post(webFetch(agent, { toolStep: declared(["web_fetch", "parallel_fetch"]) }), failedFetch)).additionalContexts,
      undefined,
      "without ask_user_question visible nothing should be injected"
    );
    assert.equal(
      (await h.post(webFetch(agent, { arguments: { url: url + "?token=secret" } }), failedFetch)).additionalContexts,
      undefined
    );
    assert.equal(
      (await h.post(webFetch(agent, { arguments: { url: "http://127.0.0.1/private" } }), failedFetch)).additionalContexts,
      undefined
    );
    assert.equal(
      (await h.post(webFetch(agent, { signal: AbortSignal.abort() }), failedFetch)).additionalContexts,
      undefined
    );
    assert.equal(
      (await h.post(webFetch(agent), { ...failedFetch, error: { message: "direct: HTTP 401" } })).additionalContexts,
      undefined
    );
    assert.equal(
      (await h.post(webFetch(agent), { ...failedFetch, content: [{ type: "text", text: "upstream HTTP 407" }] })).additionalContexts,
      undefined
    );
    const injected = await injectFailure(h, agent);
    assert.match(injected.text, /Parallel/);
    assert.match(injected.text, new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(injected.question.id.startsWith("parallel_fetch_"), true);
    assert.deepEqual(injected.question.options.map((o) => o.label), ["允许（仅此 URL）", "不发送"]);
    const again = await h.post(webFetch(agent), failedFetch);
    assert.equal(again.additionalContexts, undefined, "the same URL must not inject twice");
  });

  await check("blocked, disabled and auth-only Parallel never inject or fetch", async () => {
    for (const config of [
      { blockedDomains: [url] },
      { parallelDisabled: true },
      { engineAccessPolicy: { parallel: "authOnly" } },
      { disabledTools: ["parallel_fetch"] },
    ]) {
      const h = makeHarness(config);
      const agent = {};
      const tool = h.tools.get("parallel_fetch");
      if (config.blockedDomains) assert.ok(tool);
      else assert.equal(tool, undefined);
      const out = await h.post(webFetch(agent), failedFetch);
      assert.equal(out.additionalContexts, undefined);
      if (tool) {
        const denied = await tool.execute({ url }, { agent });
        assert.match(denied.error, /disabled|required|blocked/);
      }
    }
  });

  await check("parallel_fetch denies an unapproved URL without calling Parallel", async () => {
    const h = makeHarness();
    const agent = {};
    const tool = h.tools.get("parallel_fetch");
    const n = calls.length;
    const result = await tool.execute({ url }, { agent });
    assert.match(result.error, /approval is required/);
    assert.equal(calls.length, n);
  });

  await check("approval through ask_user_question allows one URL for that agent only", async () => {
    const h = makeHarness();
    const agent = {};
    const otherAgent = {};
    const { question } = await injectFailure(h, agent);
    await injectFailure(h, otherAgent, otherUrl);
    await askResult(h, agent, question, ["允许（仅此 URL）"]);
    const tool = h.tools.get("parallel_fetch");
    const n = calls.length;
    const result = await tool.execute({ url: url + "#frag" }, { agent, signal: "s" });
    assert.equal(result.error, "");
    assert.equal(result.url, url);
    assert.equal(result.text, text);
    assert.equal(result.truncated, false);
    assert.equal(calls.length, n + 1);
    assert.deepEqual(calls.at(-1), { u: url, key: "", signal: "s" });
    const render = tool.output.render({ url }, result)[0].text;
    assert.match(render, /<untrusted-web-content>/);
    assert.match(render, /parallel_fetch /);
    assert.match((await tool.execute({ url: otherUrl }, { agent })).error, /approval is required/);
    assert.match((await tool.execute({ url }, { agent: otherAgent })).error, /approval is required/);
    assert.match((await tool.execute({ url: url + "?q=1" }, { agent })).error, /query/);
    assert.equal(calls.length, n + 1);
  });

  await check("refusal, skip, pending, custom and failed questions are never approval", async () => {
    const variants = [
      async (h, agent, q) => askResult(h, agent, q, ["不发送"]),
      async (h, agent, q) => askResult(h, agent, q, [], { custom: "yes" }),
      async (h, agent, q) => askResult(h, agent, q, ["允许（仅此 URL）"], { custom: "ok" }),
      async (h, agent, q) => askResult(h, agent, q, ["允许（仅此 URL）", "不发送"]),
      async (h, agent, q) => h.post({ name: "ask_user_question", arguments: { questions: [{ ...q, question: "Send it?" }] }, agent }, { isError: false, value: { answers: [{ id: q.id, selected: ["允许（仅此 URL）"] }] } }),
      async (h, agent, q) => h.post({ name: "ask_user_question", arguments: { questions: [q] }, agent }, { isError: true, error: { message: "no answerer" }, content: [] }),
      async (h, agent, q) => h.post({ name: "ask_user_question", arguments: { questions: [q] }, agent }, { isError: false, value: { pending: true }, content: [] }),
      async (h, agent, q) => h.post({ name: "ask_user_question", arguments: { questions: [q] }, agent }, { isError: false, value: { answers: [] }, content: [] }),
    ];
    const n = calls.length;
    for (const answer of variants) {
      const h = makeHarness();
      const agent = {};
      const { question } = await injectFailure(h, agent);
      await answer(h, agent, question);
      const result = await h.tools.get("parallel_fetch").execute({ url }, { agent });
      assert.match(result.error, /approval is required/);
      assert.equal(calls.length, n);
      const later = await h.post(webFetch(agent), failedFetch);
      assert.equal(later.additionalContexts, undefined, "a declined/abandoned URL must not prompt again");
    }
  });

  await check("question labels follow the prompt language and the English flow works too", async () => {
    const h = makeHarness({ promptLanguage: "en" });
    const agent = {};
    const { question } = await injectFailure(h, agent);
    assert.deepEqual(question.options.map((o) => o.label), ["Allow this URL", "Do not send"]);
    await askResult(h, agent, question, ["Allow this URL (Recommended)"]);
    const result = await h.tools.get("parallel_fetch").execute({ url }, { agent });
    assert.equal(result.error, "");
  });

  await check("turning ask mode off unregisters the tool and stops new prompts", async () => {
    const h = makeHarness();
    const agent = {};
    assert.ok(h.tools.get("parallel_fetch"));
    h.config.parallelFetch = "off";
    h.fireSettings();
    assert.equal(h.tools.has("parallel_fetch"), false);
    const out = await h.post(webFetch(agent), failedFetch);
    assert.equal(out.additionalContexts, undefined);
    h.config.parallelFetch = "ask";
    h.fireSettings();
    assert.ok(h.tools.get("parallel_fetch"));
    const restored = await injectFailure(h, agent);
    assert.equal(restored.question.id.startsWith("parallel_fetch_"), true);
  });
} finally {
  CONTROLLED_STUBS.parallel = null;
}
console.log(`OK: ${checks} Parallel ask checks passed`);
