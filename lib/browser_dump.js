import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { assertPublicUrl } from "./ssrf.js";
import { createSafeBrowserProxy } from "./browser_proxy.js";

const MAX_DOM_BYTES = 5 * 1024 * 1024;
const MAX_FRAME_BYTES = 32 * 1024 * 1024;

// Chromium's private DevTools transport is NUL-delimited JSON on inherited
// streams. Do not open a debugging listener or broaden WebSocket origins.
export function createCdpPipe(input, output, signal) {
  const pending = new Map();
  const listeners = new Map();
  let nextId = 0;
  let failure;
  let frame = [];
  let bytes = 0;

  function close(error = new Error("Chrome DevTools pipe closed")) {
    if (failure) return;
    failure = error;
    signal?.removeEventListener("abort", abort);
    output.removeListener("data", receive);
    listeners.clear();
    frame = [];
    bytes = 0;
    for (const call of pending.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    pending.clear();
    input.destroy();
    output.destroy();
  }

  const abort = () => close(signal.reason instanceof Error ? signal.reason : new Error("aborted"));

  function dispatch(message) {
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
      listener(message.params ?? {}, message.sessionId);
    }
  }

  function receive(chunk) {
    try {
      let start = 0;
      while (start < chunk.length && !failure) {
        const delimiter = chunk.indexOf(0, start);
        const end = delimiter < 0 ? chunk.length : delimiter;
        bytes += end - start;
        if (bytes > MAX_FRAME_BYTES) throw new Error("Chrome DevTools response exceeds the size limit");
        if (end > start) frame.push(chunk.subarray(start, end));
        if (delimiter < 0) break;
        const message = JSON.parse(Buffer.concat(frame, bytes).toString("utf8"));
        frame = [];
        bytes = 0;
        dispatch(message);
        start = end + 1;
      }
    } catch (error) {
      close(error);
    }
  }

  input.on("error", close);
  output.on("error", close);
  input.once("close", () => close());
  output.once("close", () => close());
  output.once("end", () => close());
  output.on("data", receive);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });

  return {
    on(method, listener) {
      const group = listeners.get(method) ?? new Set();
      group.add(listener);
      listeners.set(method, group);
    },
    send(method, params = {}, sessionId, timeout = 8000) {
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Chrome DevTools command timed out: ${method}`));
        }, timeout);
        pending.set(id, { resolve, reject, timer });
        try {
          input.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0",
            (error) => { if (error) close(error); });
        } catch (error) {
          close(error);
        }
      });
    },
    get closed() { return Boolean(failure); },
    close,
  };
}

async function installTargetGuards(cdp, sessionId, allowedCidrs, blocked) {
  cdp.on("Fetch.requestPaused", async (event, eventSession) => {
    if (eventSession !== sessionId) return;
    blocked.pending += 1;
    try {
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
        // A request that cannot be classified is denied.
      }
      if (safe) {
        await cdp.send("Fetch.continueRequest", { requestId: event.requestId }, sessionId);
      } else {
        if (event.resourceType === "Document") blocked.document = true;
        await cdp.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "BlockedByClient" }, sessionId);
      }
    } catch {
      blocked.failed = true;
    } finally {
      blocked.pending -= 1;
    }
  });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId);
  await cdp.send("Page.enable", {}, sessionId).catch(() => {});
  await cdp.send("Runtime.enable", {}, sessionId).catch(() => {});
  await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
}

/** Render one page with guarded HTTP(S) egress through the pinning proxy. */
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
  const combinedSignal = timerController.signal;
  const blocked = { document: false, failed: false, pending: 0 };
  // 杀整棵进程树：Edge/Chrome 是多进程架构，child.kill() 只杀主进程会残留渲染子进程
  // (#74) taskkill 只存在于 Windows；POSIX 走独立进程组整组 SIGKILL。
  //      另：spawn 的失败是异步 'error' 事件，同步 try/catch 抓不到——不挂监听器会升级成
  //      uncaughtException 把 dsh 宿主整个带走，所以 taskkill 必须挂 on("error") 并 unref。
  const killTree = () => {
    if (!child?.pid || child.exitCode != null || child.signalCode != null) return;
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
    if (!child?.pid || child.exitCode != null || child.signalCode != null) return Promise.resolve();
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
    combinedSignal.throwIfAborted();
    child = spawn(browserPath, [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--disable-breakpad",
      "--disable-crashpad",
      "--disable-component-update",
      "--disable-sync",
      "--disable-background-networking",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-extensions",
      `--user-data-dir=${tmpDir}`,
      "--remote-debugging-pipe",
      `--proxy-server=${proxy.url}`,
      "--proxy-bypass-list=<-loopback>",
      "about:blank",
    ], { stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    child.once("error", (error) => timerController.abort(error));
    child.once("exit", () => timerController.abort(new Error("browser exited")));
    child.stdout.on("error", () => {});
    child.stderr.on("error", () => {});
    child.stdout.on("data", () => {});
    child.stderr.on("data", () => {});
    cdp = createCdpPipe(child.stdio[3], child.stdio[4], combinedSignal);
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
      await delay(20, undefined, { signal: combinedSignal });
    }
    if (!target) throw new Error("Chrome page target was not attached for interception");
    await target.ready;
    if (attachError || blocked.failed) throw new Error("Chrome network interception could not be installed");
    const navigation = await cdp.send("Page.navigate", { url }, target.sessionId);
    if (navigation.errorText || blocked.document) throw new Error("Chrome navigation failed");
    const domDeadline = Date.now() + Math.min(12000, Math.max(1000, timeoutMs - 3000));
    const snapshot = () => cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const valid = location.protocol === "http:" || location.protocol === "https:";
        const html = valid && document.readyState !== "loading" ? document.documentElement?.outerHTML || "" : "";
        return { html: html.length <= ${MAX_DOM_BYTES} ? html : "" };
      })()`,
      returnByValue: true,
    }, target.sessionId, 2500);
    while (Date.now() < domDeadline && !blocked.document && !blocked.failed && !cdp.closed) {
      combinedSignal.throwIfAborted();
      try {
        const evaluated = await snapshot();
        if (evaluated.result?.value?.html && blocked.pending === 0) {
          await delay(750, undefined, { signal: combinedSignal });
          const finalValue = await snapshot();
          const html = finalValue.result?.value?.html;
          if (typeof html === "string" && html && Buffer.byteLength(html) <= MAX_DOM_BYTES
              && !blocked.document && !blocked.failed && !cdp.closed && blocked.pending === 0 && !combinedSignal.aborted) {
            result = html;
            break;
          }
        }
      } catch (error) {
        if (combinedSignal.aborted) throw error;
        // A navigation can replace the execution context between snapshots.
      }
      await delay(200, undefined, { signal: combinedSignal });
    }
  } catch {
    result = null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", relayAbort);
    cdp?.close();
    killTree();
    await Promise.all([waitExit(), proxy?.close().catch(() => {})]);
    if (tmpDir) {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
  return result;
}
