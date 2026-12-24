// Host bridge for research runs: session creation, turn waiting, child tracking,
// timeout and cancellation. Everything runs against a fake host.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createResearchHost, messageText, sessionIdOf } from "../lib/research_host.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fsx-host-"));
const cleanup = () => fs.rmSync(tmpRoot, { recursive: true, force: true });
process.on("exit", cleanup);

function makeSession(id) {
  return { session: { header: { id } } };
}

/** A fake host context with just enough services for the bridge. */
function makeContext() {
  const handlers = new Set();
  const archived = [];
  const prompts = [];
  const calls = { createWorkspace: [], rename: [] };
  let runningChildren = [];
  let onPrompt = () => {};
  const services = {
    workspaceRegistry: {
      async create(request) {
        calls.createWorkspace.push(request);
        return { workspace: { workspaceId: "ws-1", title: "free-search-research", path: request.path }, created: true };
      },
      async rename(request) {
        calls.rename.push(request);
        return { workspace: { workspaceId: request.workspaceId, title: request.title } };
      },
      async archiveSession(request) {
        archived.push(typeof request === "string" ? request : String(request?.sessionId ?? ""));
      },
    },
    sessionController: {
      async create() {
        return { sessionId: "s-1" };
      },
      async rename(request) {
        calls.rename.push(request);
      },
      async prompt(request, signal) {
        prompts.push({ request, signal });
        onPrompt();
      },
    },
    subagents: {
      async listChildren() {
        return runningChildren;
      },
    },
  };
  const ctx = {
    get(name) {
      return services[name] ?? null;
    },
    on(event, handler) {
      assert.equal(event, "session/event");
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  return {
    ctx,
    archived,
    prompts,
    calls,
    emit(session, event) {
      for (const handler of handlers) handler(session, event);
    },
    setPrompt(fn) {
      onPrompt = fn;
    },
    setChildren(list) {
      runningChildren = list;
    },
  };
}

await check("sessionIdOf reads both the session object and its header", () => {
  assert.equal(sessionIdOf({ id: "a" }), "a");
  assert.equal(sessionIdOf(makeSession("b")), "b");
  assert.equal(sessionIdOf(null), "");
});

await check("messageText keeps text and drops reasoning", () => {
  assert.equal(
    messageText([
      { type: "reasoning", text: "scratch" },
      { type: "text", text: "answer" },
      { type: "text", content: "more" },
      "plain",
    ]),
    "answer\nmore\nplain",
  );
});

await check("a turn resolves after turn/end and returns the assistant text", async () => {
  const fake = makeContext();
  fake.setPrompt(() => {
    setTimeout(() => {
      fake.emit(makeSession("s-1"), { type: "turn/start" });
      fake.emit(makeSession("s-1"), { type: "assistant/message", data: { message: { content: [{ type: "text", text: "report" }] } } });
      fake.emit(makeSession("s-1"), { type: "turn/end" });
    }, 10);
  });
  const host = createResearchHost({
    ctx: fake.ctx,
    workspacePath: path.join(tmpRoot, "ws"),
    timeoutMs: 5000,
    quietMs: 5,
    sleep: async () => {},
  });
  const result = await host.run({ prompt: "do it", title: "My research" });
  assert.equal(result.text, "report");
  assert.equal(result.sessionId, "s-1");
  assert.deepEqual(fake.calls.createWorkspace[0], { path: path.join(tmpRoot, "ws") });
  assert.deepEqual(fake.calls.rename[0], { workspaceId: "ws-1", title: "Deep Research" });
  assert.deepEqual(fake.calls.rename[1], { sessionId: "s-1", title: "My research" });
  assert.deepEqual(fake.archived, [], "a successful run stays visible");
  host.close();
});

await check("a turn waits while a tracked child is still running", async () => {
  const fake = makeContext();
  fake.setChildren([{ activity: "running" }]);
  fake.setPrompt(() => {
    setTimeout(() => {
      fake.emit(makeSession("s-1"), { type: "turn/start" });
      fake.emit(makeSession("s-1"), { type: "assistant/message", data: { message: { content: [{ type: "text", text: "draft" }] } } });
      fake.emit(makeSession("s-1"), { type: "subagent/catalog", data: { childId: "c-1" } });
      fake.emit(makeSession("s-1"), { type: "turn/end" });
      setTimeout(() => {
        fake.emit(makeSession("c-1"), { type: "turn/end" });
        fake.setChildren([]);
        fake.emit(makeSession("s-1"), { type: "turn/start" });
        fake.emit(makeSession("s-1"), { type: "assistant/message", data: { message: { content: [{ type: "text", text: "final" }] } } });
        fake.emit(makeSession("s-1"), { type: "turn/end" });
      }, 30);
    }, 10);
  });
  const host = createResearchHost({
    ctx: fake.ctx,
    workspacePath: path.join(tmpRoot, "ws"),
    timeoutMs: 5000,
    quietMs: 5,
    sleep: async () => {},
  });
  const result = await host.run({ prompt: "do it", waitChildren: true });
  assert.match(result.text, /draft/);
  assert.match(result.text, /final/);
  host.close();
});

await check("a timeout rejects and archives the session", async () => {
  const fake = makeContext();
  fake.setPrompt(() => {});
  const host = createResearchHost({
    ctx: fake.ctx,
    workspacePath: path.join(tmpRoot, "ws"),
    timeoutMs: 60,
    quietMs: 5,
    sleep: async () => {},
  });
  await assert.rejects(() => host.run({ prompt: "hang" }), (error) => error.code === "research-timeout");
  assert.deepEqual(fake.archived, ["s-1"]);
  host.close();
});

await check("a timeout with partial output returns the partial text", async () => {
  const fake = makeContext();
  fake.setPrompt(() => {
    setTimeout(() => {
      fake.emit(makeSession("s-1"), { type: "turn/start" });
      fake.emit(makeSession("s-1"), { type: "assistant/message", data: { message: { content: [{ type: "text", text: "partial draft" }] } } });
    }, 10);
  });
  const host = createResearchHost({
    ctx: fake.ctx,
    workspacePath: path.join(tmpRoot, "ws"),
    timeoutMs: 80,
    quietMs: 5,
    sleep: async () => {},
  });
  const result = await host.run({ prompt: "slow" });
  assert.equal(result.timedOut, true);
  assert.equal(result.text, "partial draft");
  assert.deepEqual(fake.archived, ["s-1"]);
  host.close();
});

await check("aborting the caller signal rejects and archives the session", async () => {
  const fake = makeContext();
  fake.setPrompt(() => {});
  const controller = new AbortController();
  const host = createResearchHost({
    ctx: fake.ctx,
    workspacePath: path.join(tmpRoot, "ws"),
    timeoutMs: 5000,
    quietMs: 5,
    sleep: async () => {},
  });
  const run = host.run({ prompt: "cancel", signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(() => run, (error) => error.code === "research-cancelled");
  assert.deepEqual(fake.archived, ["s-1"]);
  host.close();
});

await check("the host-level signal also cancels a run", async () => {
  const fake = makeContext();
  fake.setPrompt(() => {});
  const controller = new AbortController();
  const host = createResearchHost({
    ctx: fake.ctx,
    workspacePath: path.join(tmpRoot, "ws"),
    timeoutMs: 5000,
    quietMs: 5,
    signal: controller.signal,
    sleep: async () => {},
  });
  const run = host.run({ prompt: "cancel" });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(() => run, (error) => error.code === "research-cancelled");
  assert.deepEqual(fake.archived, ["s-1"]);
  host.close();
});

await check("a host without sessionController uses agents.createSession", async () => {
  const handlers = new Set();
  const requests = [];
  const agent = {
    id: "s-agent",
    followup(message) {
      requests.push(message);
      setTimeout(() => {
        for (const handler of handlers) {
          handler({ session: { header: { id: "s-agent" } } }, { type: "turn/start" });
          handler(
            { session: { header: { id: "s-agent" } } },
            {
              type: "assistant/message",
              data: { message: { content: [{ type: "text", text: "native report" }] } },
            },
          );
          handler({ session: { header: { id: "s-agent" } } }, { type: "turn/end" });
        }
      }, 5);
    },
    cancel() {},
  };
  const ctx = {
    get(name) {
      if (name === "agents") {
        return {
          async createSession(request) {
            requests.push(request);
            return { agent };
          },
        };
      }
      return null;
    },
    on(_event, handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const host = createResearchHost({
    ctx,
    workspacePath: path.join(tmpRoot, "ws-agent"),
    timeoutMs: 5000,
    quietMs: 5,
    serviceWaitMs: 10,
    sleep: async () => {},
  });
  const result = await host.run({ prompt: "native" });
  assert.equal(result.text, "native report");
  assert.equal(result.sessionId, "s-agent");
  assert.equal(requests[0].cwd, path.join(tmpRoot, "ws-agent"));
  assert.equal(requests[1].role, "user");
  host.close();
});

await check("DSH 0.4 workspace entities resolve the main directory for a native session", async () => {
  const workspaceDir = path.join(tmpRoot, "ws-04");
  const handlers = new Set();
  const requests = [];
  const envQueries = [];
  const attached = [];
  class WorkspaceEntity {
    constructor() {
      this.id = "ws-04";
      this.title = "free-search-research";
    }
    get defaultEnvironmentId() {
      return "env-04";
    }
    attachSession(sessionId) {
      attached.push(sessionId);
    }
  }
  const agent = {
    id: "s-agent-04",
    followup(message) {
      requests.push(message);
      setTimeout(() => {
        for (const handler of handlers) {
          handler({ session: { header: { id: "s-agent-04" } } }, { type: "turn/start" });
          handler(
            { session: { header: { id: "s-agent-04" } } },
            {
              type: "assistant/message",
              data: { message: { content: [{ type: "text", text: "native report 0.4" }] } },
            },
          );
          handler({ session: { header: { id: "s-agent-04" } } }, { type: "turn/end" });
        }
      }, 5);
    },
    cancel() {},
  };
  const ctx = {
    get(name) {
      if (name === "workspaceRegistry") {
        return {
          async create(workspacePath, title) {
            assert.equal(workspacePath, path.join(tmpRoot, "ws-04-created"));
            assert.equal(title, "Deep Research");
            return new WorkspaceEntity();
          },
          async rename(request) {
            return { workspace: { workspaceId: request.workspaceId, title: request.title } };
          },
          environments: {
            mainDirectory(id) {
              envQueries.push(id);
              return workspaceDir;
            },
          },
        };
      }
      if (name === "agents") {
        return {
          async createSession(request) {
            requests.push(request);
            return { agent };
          },
        };
      }
      return null;
    },
    on(_event, handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const host = createResearchHost({
    ctx,
    workspacePath: path.join(tmpRoot, "ws-04-created"),
    timeoutMs: 5000,
    quietMs: 5,
    serviceWaitMs: 10,
    sleep: async () => {},
  });
  const result = await host.run({ prompt: "native 0.4" });
  assert.equal(result.text, "native report 0.4");
  assert.equal(result.workspaceId, "ws-04");
  assert.deepEqual(requests[0], { cwd: workspaceDir });
  assert.equal(requests[1].role, "user");
  assert.deepEqual(envQueries, ["env-04"]);
  assert.deepEqual(attached, [], "headless sessions do not attach to a web workspace");
  host.close();
});

await check("DSH 0.4 workspace entities keep prototype methods for sessionController", async () => {
  const handlers = new Set();
  const attached = [];
  class WorkspaceEntity {
    constructor() {
      this.id = "ws-04-web";
      this.title = "free-search-research";
    }
    get defaultEnvironmentId() {
      return "env-04-web";
    }
    attachSession(sessionId) {
      attached.push(sessionId);
    }
  }
  const ctx = {
    get(name) {
      if (name === "workspaceRegistry") {
        return {
          async create() {
            return new WorkspaceEntity();
          },
          async rename(request) {
            return { workspace: { workspaceId: request.workspaceId, title: request.title } };
          },
          environments: {
            mainDirectory() {
              return path.join(tmpRoot, "ws-04-web");
            },
          },
        };
      }
      if (name === "sessionController") {
        return {
          async create() {
            return { sessionId: "s-web-04" };
          },
          async rename() {},
          async prompt() {
            setTimeout(() => {
              for (const handler of handlers) {
                handler({ session: { header: { id: "s-web-04" } } }, { type: "turn/start" });
                handler(
                  { session: { header: { id: "s-web-04" } } },
                  {
                    type: "assistant/message",
                    data: { message: { content: [{ type: "text", text: "web report 0.4" }] } },
                  },
                );
                handler({ session: { header: { id: "s-web-04" } } }, { type: "turn/end" });
              }
            }, 5);
          },
        };
      }
      return null;
    },
    on(_event, handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const host = createResearchHost({
    ctx,
    workspacePath: path.join(tmpRoot, "ws-04-web-created"),
    timeoutMs: 5000,
    quietMs: 5,
    serviceWaitMs: 10,
    sleep: async () => {},
  });
  const result = await host.run({ prompt: "web 0.4" });
  assert.equal(result.text, "web report 0.4");
  assert.equal(result.workspaceId, "ws-04-web");
  assert.deepEqual(attached, ["s-web-04"]);
  host.close();
});

await check("a missing sessionController produces a clear failure", async () => {
  const broken = {
    get() {
      throw new Error("no services");
    },
    on() {
      return () => {};
    },
  };
  const brokenHost = createResearchHost({
    ctx: broken,
    workspacePath: path.join(tmpRoot, "ws2"),
    timeoutMs: 5000,
    serviceWaitMs: 10,
    sleep: async () => {},
  });
  await assert.rejects(() => brokenHost.run({ prompt: "x" }), /"agents" is not available/);
  brokenHost.close();
});

await check("a host without workspaceRegistry falls back to a cwd session", async () => {
  const handlers = new Set();
  const requests = [];
  const ctx = {
    get(name) {
      if (name === "sessionController") {
        return {
          async create(request) {
            requests.push(request);
            return { sessionId: "s-cwd" };
          },
          async rename() {},
          async prompt(request) {
            requests.push(request);
            setTimeout(() => {
              for (const handler of handlers) {
                handler({ session: { header: { id: "s-cwd" } } }, { type: "turn/start" });
                handler(
                  { session: { header: { id: "s-cwd" } } },
                  {
                    type: "assistant/message",
                    data: { message: { content: [{ type: "text", text: "cwd report" }] } },
                  },
                );
                handler({ session: { header: { id: "s-cwd" } } }, { type: "turn/end" });
              }
            }, 5);
          },
        };
      }
      return null;
    },
    on(_event, handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const host = createResearchHost({
    ctx,
    workspacePath: path.join(tmpRoot, "ws-cwd"),
    timeoutMs: 5000,
    quietMs: 5,
    serviceWaitMs: 10,
    sleep: async () => {},
  });
  const result = await host.run({ prompt: "cwd" });
  assert.equal(result.text, "cwd report");
  assert.equal(result.sessionId, "s-cwd");
  assert.deepEqual(requests[0], { cwd: path.join(tmpRoot, "ws-cwd") });
  host.close();
});

console.log(`OK: ${checks} research host checks passed`);
