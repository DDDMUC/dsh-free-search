import http from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertPublicUrl } from "./ssrf.js";
import { createSafeBrowserProxy } from "./browser_proxy.js";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loopbackJson(port, path, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path, agent: false }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new Error("invalid DevTools response"));
        }
      });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error("DevTools request timeout")));
    request.once("error", reject);
  });
}

async function waitForDebugEndpoint(profileDir, signal, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const activeFile = join(profileDir, "DevToolsActivePort");
  while (Date.now() < deadline) {
    if (signal?.aborted) throw signal.reason ?? new Error("aborted");
    if (existsSync(activeFile)) {
      try {
        const [portLine] = readFileSync(activeFile, "utf8").trim().split(/\r?\n/);
        const port = Number(portLine);
        if (Number.isInteger(port) && port > 0 && port <= 65535) {
          const version = await loopbackJson(port, "/json/version");
          if (typeof version.webSocketDebuggerUrl === "string") return { port, browserWsUrl: version.webSocketDebuggerUrl };
        }
      } catch {
        // Chrome writes DevToolsActivePort before the endpoint is ready.
      }
    }
    await delay(50);
  }
  throw new Error("Chrome DevTools endpoint did not become ready");
}

function createCdpConnection(url, signal) {
  return new Promise((resolve, reject) => {
    if (typeof WebSocket !== "function") {
      reject(new Error("this Node runtime does not provide WebSocket"));
      return;
    }
    const socket = new WebSocket(url);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 0;
    let settled = false;
    const rejectPending = (error) => {
      for (const call of pending.values()) {
        clearTimeout(call.timer);
        call.reject(error);
      }
      pending.clear();
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      rejectPending(error);
      reject(error);
    };
    socket.addEventListener("open", () => {
      if (settled) return;
      settled = true;
      const on = (method, listener) => {
        const group = listeners.get(method) ?? new Set();
        group.add(listener);
        listeners.set(method, group);
        return () => group.delete(listener);
      };
      const send = (method, params = {}, sessionId, timeout = 8000) => new Promise((resolveCall, rejectCall) => {
        if (socket.readyState !== WebSocket.OPEN) {
          rejectCall(new Error("Chrome DevTools socket is closed"));
          return;
        }
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          rejectCall(new Error(`Chrome DevTools command timed out: ${method}`));
        }, timeout);
        pending.set(id, { resolve: resolveCall, reject: rejectCall, timer });
        const message = { id, method, params };
        if (sessionId) message.sessionId = sessionId;
        try {
          socket.send(JSON.stringify(message));
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          rejectCall(error);
        }
      });
      socket.addEventListener("message", (event) => {
        let message;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (message.id !== undefined) {
          const call = pending.get(message.id);
          if (!call) return;
          pending.delete(message.id);
          clearTimeout(call.timer);
          if (message.error) call.reject(new Error(message.error.message ?? "Chrome DevTools command failed"));
          else call.resolve(message.result ?? {});
          return;
        }
        for (const listener of listeners.get(message.method) ?? []) {
          try { listener(message.params ?? {}, message.sessionId); } catch { /* event errors fail closed in the handler */ }
        }
      });
      socket.addEventListener("close", () => rejectPending(new Error("Chrome DevTools socket closed")));
      socket.addEventListener("error", () => rejectPending(new Error("Chrome DevTools socket error")));
      const abort = () => {
        try { socket.close(); } catch { /* already closed */ }
        rejectPending(signal?.reason instanceof Error ? signal.reason : new Error("aborted"));
      };
      if (signal) {
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      }
      resolve({
        on,
        send,
        close() {
          if (signal) signal.removeEventListener("abort", abort);
          try { socket.close(); } catch { /* already closed */ }
          rejectPending(new Error("Chrome DevTools connection closed"));
        },
      });
    });
    socket.addEventListener("error", () => fail(new Error("could not connect to Chrome DevTools")), { once: true });
  });
}

async function installTargetGuards(cdp, sessionId, allowedCidrs, blocked) {
  cdp.on("Fetch.requestPaused", async (event, eventSession) => {
    if (eventSession !== sessionId) return;
    let safe = false;
    try {
      const target = new URL(String(event.request?.url ?? ""));
      if (target.protocol === "http:" || target.protocol === "https:") {
        await assertPublicUrl(target.toString(), { allowedCidrs });
        safe = true;
      } else if ((target.protocol === "data:" || target.protocol === "blob:") && event.resourceType !== "Document") {
        safe = true;
      } else if (target.protocol === "about:" && ["about:blank", "about:srcdoc"].includes(target.href)) {
        safe = true;
      }
    } catch {
      safe = false;
    }
    try {
      if (safe) {
        await cdp.send("Fetch.continueRequest", { requestId: event.requestId }, sessionId);
      } else {
        if (event.resourceType === "Document") blocked.document = true;
        await cdp.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "BlockedByClient" }, sessionId);
      }
    } catch {
      blocked.failed = true;
    }
  });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId);
  await cdp.send("Page.enable", {}, sessionId).catch(() => {});
  await cdp.send("Runtime.enable", {}, sessionId).catch(() => {});
  await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
}

/** Render one page while every browser network connection goes through the SSRF-pinning proxy. */
export async function browserDumpDom(browserPath, url, {
  timeoutMs = 25000,
  signal,
  allowedCidrs = [],
  settings,
  proxyMode = "follow",
} = {}) {
  let tmpDir;
  let child;
  let cdp;
  let proxy;
  let result = null;
  const timerController = new AbortController();
  const timer = setTimeout(() => timerController.abort(new Error("browser fetch timed out")), timeoutMs);
  const relayAbort = () => timerController.abort(signal?.reason ?? new Error("browser fetch aborted"));
  if (signal) {
    if (signal.aborted) relayAbort();
    else signal.addEventListener("abort", relayAbort, { once: true });
  }
  const combinedSignal = AbortSignal.any([timerController.signal, ...(signal ? [signal] : [])]);
  const blocked = { document: false, failed: false };
    // 杀整棵进程树：Edge/Chrome 是多进程架构，child.kill() 只杀主进程会残留渲染子进程
    // (#74) taskkill 只存在于 Windows；POSIX 走独立进程组整组 SIGKILL。
    //      另：spawn 的失败是异步 'error' 事件，同步 try/catch 抓不到——不挂监听器会升级成
    //      uncaughtException 把 dsh 宿主整个带走，所以 taskkill 必须挂 on("error") 并 unref。
    const killTree = () => {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const fallback = () => { try { child.kill("SIGKILL"); } catch { /* 忽略 */ } };
      if (process.platform !== "win32") {
        try { process.kill(-child.pid, "SIGKILL"); } // 组已退出时 ESRCH，交给 fallback
        catch { fallback(); }
        return;
      }
      try {
        const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        killer.on("error", fallback);
        killer.unref();
      } catch {
        fallback();
      }
    };
    const waitExit = () => {
      if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => { clearTimeout(timer); child.removeListener("exit", done); resolve(); };
        const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* 已退出 */ } done(); }, 3000);
        child.once("exit", done);
      });
    };
  try {
    if (combinedSignal.aborted) throw combinedSignal.reason ?? new Error("aborted");
    tmpDir = mkdtempSync(join(tmpdir(), "dshfs-browser-"));
    proxy = await createSafeBrowserProxy({ allowedCidrs, settings, proxyMode });
    child = spawn(browserPath, [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-sandbox",
      "--disable-breakpad",
      "--disable-crashpad",
      "--disable-component-update",
      "--disable-sync",
      "--disable-background-networking",
      "--disable-extensions",
      `--user-data-dir=${tmpDir}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--remote-allow-origins=*",
      `--proxy-server=${proxy.url}`,
      "--proxy-bypass-list=<-loopback>",
      "about:blank",
    ], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    child.once("error", (error) => timerController.abort(error));
    child.stdout.on("error", () => {});
    child.stderr.on("error", () => {});
    child.stdout.on("data", () => {});
    child.stderr.on("data", () => {});
    const endpoint = await waitForDebugEndpoint(tmpDir, combinedSignal, Math.min(10000, timeoutMs));
    cdp = await createCdpConnection(endpoint.browserWsUrl, combinedSignal);
    const targetSessions = new Map();
    let attachError = null;
    cdp.on("Target.attachedToTarget", (event) => {
      const task = installTargetGuards(cdp, event.sessionId, allowedCidrs, blocked)
        .catch((error) => { attachError = error; blocked.failed = true; });
      targetSessions.set(event.targetInfo.targetId, { sessionId: event.sessionId, ready: task });
    });
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    const created = await cdp.send("Target.createTarget", { url: "about:blank" });
    const attachDeadline = Date.now() + Math.min(8000, timeoutMs);
    let target;
    while (Date.now() < attachDeadline) {
      if (combinedSignal.aborted) throw combinedSignal.reason ?? new Error("aborted");
      target = targetSessions.get(created.targetId);
      if (target) break;
      await delay(20);
    }
    if (!target) throw new Error("Chrome page target was not attached for interception");
    await target.ready;
    if (attachError || blocked.failed) throw new Error("Chrome network interception could not be installed");
    const navigation = await cdp.send("Page.navigate", { url }, target.sessionId);
    if (navigation.errorText && !blocked.document) throw new Error("Chrome navigation failed");
    const domDeadline = Date.now() + Math.min(12000, Math.max(1000, timeoutMs - 3000));
    let html = "";
    while (Date.now() < domDeadline) {
      if (combinedSignal.aborted) throw combinedSignal.reason ?? new Error("aborted");
      try {
        const evaluated = await cdp.send("Runtime.evaluate", {
          expression: "({ state: document.readyState, html: document.documentElement?.outerHTML || '' })",
          returnByValue: true,
          awaitPromise: true,
        }, target.sessionId, 2500);
        const value = evaluated.result?.value;
        if (typeof value?.html === "string" && value.html.length > 0 && value.state !== "loading") {
          await delay(750);
          const finalValue = await cdp.send("Runtime.evaluate", {
            expression: "document.documentElement?.outerHTML || ''",
            returnByValue: true,
            awaitPromise: true,
          }, target.sessionId, 2500);
          html = typeof finalValue.result?.value === "string" ? finalValue.result.value : value.html;
          break;
        }
      } catch {
        // The execution context may not exist until the main document commits.
      }
      await delay(200);
    }
    if (html.length > 0 && !blocked.document && !blocked.failed) result = html;
  } catch {
    result = null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", relayAbort);
    cdp?.close();
    killTree();
    await waitExit();
    await proxy?.close().catch(() => {});
    if (tmpDir) {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
  return result;
}
