// Shared helpers for the right-sidebar Free Search tabs.

function activityEl(type, props = {}, key) {
  const { key: ownKey, ...rest } = props;
  const k = key !== undefined ? key : ownKey;
  return Array.isArray(rest.children)
    ? react_jsx_runtime.jsxs(type, rest, k)
    : react_jsx_runtime.jsx(type, rest, k);
}

function isPageHidden() {
  return typeof document !== "undefined" && document.hidden === true;
}

function onPageVisible(callback) {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") {
    return () => {};
  }
  const handler = () => {
    if (!isPageHidden()) callback();
  };
  document.addEventListener("visibilitychange", handler);
  return () => {
    if (typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", handler);
    }
  };
}

function activityAgo(ms, t) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

const activityFailureLabel = { quota: "额度", auth: "鉴权", "bot-wall": "反爬", transient: "超时", "invalid-response": "无效", unknown: "失败" };
const activitySkipLabel = { "time-filter": "时间过滤", "no-key": "无 key", disabled: "已禁用", skipped: "跳过" };

function ActivityTabIcon({ kind }) {
  const props = {
    className: "dsfs-act-segIcon",
    width: 13,
    height: 13,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.85,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  };
  if (kind === "activity") {
    return activityEl("svg", { ...props, children: activityEl("path", { d: "M3 12h4l2.5-6 4.5 12 2.5-6H21" }) });
  }
  if (kind === "session") {
    return activityEl("svg", {
      ...props,
      children: [
        activityEl("path", { d: "M4 7h10" }, "l1"),
        activityEl("path", { d: "M18 7h2" }, "l2"),
        activityEl("circle", { cx: 16, cy: 7, r: 2 }, "c1"),
        activityEl("path", { d: "M4 17h2" }, "l3"),
        activityEl("path", { d: "M10 17h10" }, "l4"),
        activityEl("circle", { cx: 8, cy: 17, r: 2 }, "c2"),
      ],
    });
  }
  if (kind === "quota") {
    return activityEl("svg", {
      ...props,
      children: [
        activityEl("circle", { cx: 12, cy: 12, r: 8 }, "q1"),
        activityEl("path", { d: "M12 8v8" }, "q2"),
        activityEl("path", { d: "M15 10.5c0-1-1.2-1.8-3-1.8s-3 .7-3 1.8 1.2 1.6 3 2 3 1 3 2.1-1.2 1.9-3 1.9-3-.8-3-1.9" }, "q3"),
      ],
    });
  }
  return activityEl("svg", {
    ...props,
    children: [
      activityEl("path", { d: "M12 3l1.7 5.1L18.8 10l-5.1 1.7L12 16.8l-1.7-5.1L5.2 10l5.1-1.9Z" }, "s1"),
      activityEl("path", { d: "M19 16l.7 2.1L21.8 19l-2.1.7L19 21.8l-.7-2.1-2.1-.7 2.1-.9Z" }, "s2"),
    ],
  });
}

// #248：右栏顶部切换栏。默认落在「动态」，老用户直达；「本会话」看当前会话的排除。
function ActivitySwitchBar({ tab, onSelectTab, t, onOpenSettings, showResearch = false }) {
  const items = [
    { id: "activity", label: t.tabActivity },
    { id: "session", label: t.tabSession },
    { id: "quota", label: t.tabQuota },
    ...(showResearch ? [{ id: "research", label: t.tabResearch }] : []),
  ];
  return activityEl("div", {
    className: "dsfs-act-topbar",
    children: [
      activityEl("div", {
        className: "dsfs-act-seg",
        role: "group",
        "aria-label": t.title,
        children: items.map((item) =>
          activityEl("button", {
            type: "button",
            "aria-pressed": tab === item.id ? "true" : "false",
            onClick: () => onSelectTab(item.id),
            children: [
              activityEl(ActivityTabIcon, { kind: item.id }, "icon"),
              activityEl("span", { children: item.label }, "label"),
            ],
          }, item.id),
        ),
      }, "seg"),
      activityEl("a", {
        className: "dsfs-act-settingsLink",
        href: "#/panel/dsh-free-search/behavior",
        title: t.globalSettings,
        onClick: () => { if (typeof onOpenSettings === "function") onOpenSettings(); },
        children: [
          activityEl("svg", {
            className: "dsfs-act-settingsIcon",
            width: 13,
            height: 13,
            viewBox: "0 0 24 24",
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 1.8,
            strokeLinecap: "round",
            strokeLinejoin: "round",
            "aria-hidden": true,
            children: [
              activityEl("circle", { cx: 12, cy: 12, r: 3 }, "g1"),
              activityEl("path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" }, "g2"),
            ],
          }, "gear"),
          activityEl("span", { children: t.globalSettings }, "text"),
        ],
      }, "settings"),
    ],
  });
}

export { activityEl as el, isPageHidden, onPageVisible, activityAgo, activityFailureLabel, activitySkipLabel, ActivityTabIcon, ActivitySwitchBar };
