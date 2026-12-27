// Shared mutable UI state for the client bundle. Modules communicate through
// these accessors so splitting the original single-file bundle does not rely
// on implicit shared scope.

// 来源链接默认交给系统浏览器打开。宿主若提供右侧栏浏览器（sidebarRight），
// 就改成在侧栏里打开——正文还在，不用切窗口。
let openInSidebarBrowser = null;
const getOpenInSidebarBrowser = () => openInSidebarBrowser;
const setOpenInSidebarBrowser = (value) => {
  openInSidebarBrowser = value;
};

// 引擎切换事件总线：输入栏下拉、斜杠命令、设置页保存共用，任一处切换后同步更新。
const providerListeners = new Set();
const subscribeProviderChange = (listener) => {
  providerListeners.add(listener);
  return () => providerListeners.delete(listener);
};
const notifyProviderChange = (providerId) => {
  const next = typeof providerId === "string" ? providerId.trim() : "";
  if (!next) return;
  for (const listener of providerListeners) {
    try { listener(next); } catch {}
  }
};

// 按会话广播联网控制状态（off | turn | session），同一会话的多个输入栏同步刷新。
const webAccessListeners = new Set();
const subscribeWebAccessChange = (listener) => {
  webAccessListeners.add(listener);
  return () => webAccessListeners.delete(listener);
};
const notifyWebAccessChange = (sessionId, state) => {
  const sid = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!sid || !state) return;
  for (const listener of webAccessListeners) {
    try { listener(sid, state); } catch {}
  }
};

export { getOpenInSidebarBrowser, setOpenInSidebarBrowser, subscribeProviderChange, notifyProviderChange, subscribeWebAccessChange, notifyWebAccessChange };
