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

export { getOpenInSidebarBrowser, setOpenInSidebarBrowser };
