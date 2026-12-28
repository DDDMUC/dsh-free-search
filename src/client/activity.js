// Client module (activity); edit here and run `npm run build`.
import { bridgeActivity, bridgeActivityPayload, bridgeActivityClear, bridgeSessionPolicy, bridgeSessionPolicySet, bridgeDeepResearchStatus, bridgeDeepResearchStart, bridgeDeepResearchCancel, bridgeDeepResearchRead, bridgeDeepResearchDelete, bridgeDeepResearchReveal } from "./bridge.js";
import { activityText, countText, subscribeUiLocale, getUiLocale } from "./i18n.js";
import { catalogEngine, engineLabel, engineShortName } from "./catalog.js";
import { getOpenInSidebarBrowser } from "./state.js";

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

function ActivityEngines({ record, t }) {
  const engines = record?.engines ?? [];
  if (engines.length === 0) {
    return react_jsx_runtime.jsx("p", { className: "dsfs-act-emptyLine", children: t.noData });
  }
  return react_jsx_runtime.jsx("div", { className: "dsfs-act-chips", children: engines.map((engine) =>
    react_jsx_runtime.jsx("span", {
      className: "dsfs-act-chip " + (
        engine.status === "ok" ? "is-ok"
          : engine.status === "failed" ? "is-bad"
            : engine.status === "running" ? "is-run"
              : "is-skip"
      ),
      title: engine.status === "failed" ? `${engine.id} · ${activityFailureLabel[engine.failureClass] ?? "失败"}`
        : engine.status === "empty" ? `${engine.id} · ${t.noResults}`
          : engine.status === "skipped" ? `${engine.id} · ${activitySkipLabel[engine.skipReason] ?? t.skipped}`
            : engine.cached === true ? `${engine.id} · ${t.cacheHit}`
              : engine.id,
      children: [
        react_jsx_runtime.jsx("span", { className: "dsfs-act-dot" }, "·"),
        react_jsx_runtime.jsx("span", { className: "dsfs-act-chipName", children: engine.id }, "n"),
        engine.status === "ok" && engine.count > 0
          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-chipN", children: engine.count }, "c")
          : null,
        engine.accessMode === "anonymous"
          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-chipTag", children: t.accessAnon ?? "keyless" }, "a")
          : null,
        engine.accessMode === "authenticated"
          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-chipTag", children: t.accessKey ?? "keyed" }, "k")
          : null,
        engine.status === "failed"
          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-chipTag", children: activityFailureLabel[engine.failureClass] ?? "失败" }, "f")
          : null,
        engine.status === "empty"
          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-chipTag", children: t.noResults }, "e")
          : null,
        engine.status === "skipped"
          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-chipTag", children: activitySkipLabel[engine.skipReason] ?? t.skipped }, "s")
          : null,
        engine.cached === true
          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-chipTag", children: t.cacheHit }, "h")
          : null,
      ],
    }, engine.id + "#" + engine.status)
  ) });
}

function ActivitySources({ record, t }) {
  const sources = record?.sources ?? [];
  if (sources.length === 0) return null;
  return react_jsx_runtime.jsxs("div", {
    className: "dsfs-act-sec",
    children: [
      react_jsx_runtime.jsxs("div", {
        className: "dsfs-act-secHead",
        children: [
          react_jsx_runtime.jsx("span", { className: "dsfs-act-secTitle", children: t.sources }),
          react_jsx_runtime.jsx("span", { className: "dsfs-sp-count", children: String(sources.length) }),
        ],
      }),
      react_jsx_runtime.jsx("div", { className: "dsfs-act-srcList dsfs-act-srcCard", children: sources.map((source, index) =>
        react_jsx_runtime.jsxs("a", {
          className: "dsfs-act-src",
          href: source.url || undefined,
          target: "_blank",
          rel: "noopener noreferrer",
          title: source.url || source.title,
          onClick: (event) => {
            // 侧栏浏览器可用时改由它打开。宿主不支持（或调用抛错）就
            // 不拦默认行为，仍然交给系统浏览器，不能让点击变哑。
            if (typeof source.url !== "string" || source.url === "") return;
            if (getOpenInSidebarBrowser() === null) return;
            try {
              getOpenInSidebarBrowser()(source.url);
              event.preventDefault();
            } catch {
              // 保持默认跳转。
            }
          },
          children: [
            react_jsx_runtime.jsxs("span", {
              className: "dsfs-act-srcBody",
              children: [
                react_jsx_runtime.jsx("span", { className: "dsfs-act-srcTitle", children: source.title || source.url }),
                react_jsx_runtime.jsx("span", { className: "dsfs-act-srcHost", children: source.host || "" }),
              ],
            }),
            // 哪个引擎找到的这一条。合并去重后可能不止一个，所以是一组标签，
            // 贴在整行右侧、垂直居中。
            Array.isArray(source.engines) && source.engines.length > 0
              ? react_jsx_runtime.jsx("span", {
                  className: "dsfs-act-srcEngines",
                  children: source.engines.map((id) =>
                    react_jsx_runtime.jsx("span", { className: "dsfs-act-srcEngine", children: id }, id)
                  ),
                })
              : null,
          ],
        }, (source.url || source.title) + "#" + index)
      ) }),
    ],
  });
}

function ActivityCurrent({ run, t }) {
  return react_jsx_runtime.jsxs("div", {
    className: "dsfs-act-card dsfs-act-cardLive",
    children: [
      react_jsx_runtime.jsxs("div", {
        className: "dsfs-act-line",
        children: [
          react_jsx_runtime.jsx("span", { className: "dsfs-act-k", children: t.query }),
          react_jsx_runtime.jsx("span", { className: "dsfs-act-q", title: run.query || undefined, children: run.query || "—" }),
        ],
      }),
      react_jsx_runtime.jsxs("div", {
        className: "dsfs-act-line",
        children: [
          react_jsx_runtime.jsx("span", {
            className: "dsfs-act-livePill",
            children: [
              react_jsx_runtime.jsx("span", { className: "dsfs-act-dot dsfs-act-dot-run" }, "d"),
              react_jsx_runtime.jsx("span", {
                children: t.engineN.replace("{i}", String(Math.min(run.enginesDone + 1, Math.max(run.enginesTotal, 1)))).replace("{n}", String(Math.max(run.enginesTotal, 1))),
              }, "t"),
            ],
          }),
          react_jsx_runtime.jsxs("span", {
            className: "dsfs-act-back",
            children: [
              react_jsx_runtime.jsx("b", { children: run.currentEngine || "…" }),
              " · ",
              t.elapsed.replace("{t}", activityAgo(run.ms, t)),
            ],
          }),
        ],
      }),
      react_jsx_runtime.jsx("div", { className: "dsfs-act-bar", children: react_jsx_runtime.jsx("i", {}) }),
    ],
  });
}

// ---------------------------------------------------------------------
// 「模型收到的」一页用到的纯函数。
//
// 词元切分只在浏览器里做，不上报、不落盘：它只是把一段文本切给人看，
// 不是模型真正的 tokenizer（CJK 一字算一个，英文按 3.8 字符一个）。
// ---------------------------------------------------------------------
const actEsc = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const actIsCjk = (ch) => /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f]/.test(ch);
const actWeight = (piece) => {
  if (/^\s+$/.test(piece)) return 0;
  if (actIsCjk(piece)) return 1;
  if (/^[A-Za-z]+$/.test(piece)) return Math.max(1, Math.ceil(piece.length / 3.8));
  if (/^\d+$/.test(piece)) return Math.max(1, Math.ceil(piece.length / 3));
  return 1;
};
const actTokens = (text) =>
  String(text ?? "").match(/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f]|[A-Za-z]+|\d+|[^\sA-Za-z\d\u3400-\u9fff\uf900-\ufaff\u3000-\u303f]|\s+/g) ?? [];
const actEstimate = (text) => actTokens(text).reduce((sum, piece) => sum + actWeight(piece), 0);
const actLineKind = (line) => {
  if (line.startsWith("External web content")) return "wrap";
  if (line.startsWith("### ")) return "head";
  if (line.startsWith("Note:")) return "wrap";
  if (/^\s*[-*]\s+\[[^\]]+\]\(https?:/.test(line)) return "src";
  return "";
};
/** 把正文切成带颜色的 span；limit 是渲染上限（按估算词元算，与 actEstimate 同一口径）。
 *  超出时只画到上限并补一个「…」；面板会另外显示折叠提示和「展开全部」按钮，
 *  不再悄悄少掉一截。 */
const ACT_TOKEN_FOLD = 4000;
const actTokenHtml = (text, limit = ACT_TOKEN_FOLD) => {
  const out = [];
  let used = 0;
  let folded = false;
  for (const line of String(text ?? "").split("\n")) {
    const kind = actLineKind(line);
    for (const piece of actTokens(line)) {
      const weight = actWeight(piece);
      if (weight > 0 && used + weight > limit) {
        folded = true;
        break;
      }
      used += weight;
      const cls = /^\s+$/.test(piece)
        ? "dsfs-act-tokPunct"
        : actIsCjk(piece)
          ? "dsfs-act-tokCjk"
          : /^[A-Za-z]/.test(piece)
            ? "dsfs-act-tokAscii"
            : "dsfs-act-tokPunct";
      const extra =
        kind === "wrap" ? " dsfs-act-tokWrap" : kind === "head" ? " dsfs-act-tokHead" : kind === "src" ? " dsfs-act-tokSrc" : "";
      out.push('<span class="dsfs-act-tok ' + cls + extra + '">' + actEsc(piece) + "</span>");
    }
    if (folded) break;
    out.push('<span class="dsfs-act-tok dsfs-act-tokPunct">\n</span>');
  }
  if (folded) out.push('<span class="dsfs-act-tok dsfs-act-tokPunct">…</span>');
  return out.join("");
};
// 来源与正文的对应：只用「主机 + 路径」比对。查询串里常带追踪参数，
// 整串比会把同一条来源判成两条。
const actUrlKey = (value) => {
  try {
    const url = new URL(String(value ?? ""));
    return (url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/$/, "")).toLowerCase();
  } catch {
    return String(value ?? "").toLowerCase();
  }
};
const actLinkLines = (text) => {
  const map = new Map();
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^\s*[-*]\s+\[[^\]]+\]\((https?:[^)\s]+)\)/);
    if (m) map.set(actUrlKey(m[1]), line.trim());
  }
  return map;
};

// jsx 接非数组 children、jsxs 接数组 children 且不往 config 里塞 key（key 走第三参）。
const sessionPolicyEl = (type, props = {}, key) => {
  const { key: ownKey, ...rest } = props;
  const k = key !== undefined ? key : ownKey;
  return Array.isArray(rest.children) ? react_jsx_runtime.jsxs(type, rest, k) : react_jsx_runtime.jsx(type, rest, k);
};

function ActivityTabIcon({ kind }) {
  const h = sessionPolicyEl;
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
    return h("svg", { ...props, children: h("path", { d: "M3 12h4l2.5-6 4.5 12 2.5-6H21" }) });
  }
  if (kind === "session") {
    return h("svg", {
      ...props,
      children: [
        h("path", { d: "M4 7h10" }, "l1"),
        h("path", { d: "M18 7h2" }, "l2"),
        h("circle", { cx: 16, cy: 7, r: 2 }, "c1"),
        h("path", { d: "M4 17h2" }, "l3"),
        h("path", { d: "M10 17h10" }, "l4"),
        h("circle", { cx: 8, cy: 17, r: 2 }, "c2"),
      ],
    });
  }
  return h("svg", {
    ...props,
    children: [
      h("path", { d: "M12 3l1.7 5.1L18.8 10l-5.1 1.7L12 16.8l-1.7-5.1L5.2 10l5.1-1.9Z" }, "s1"),
      h("path", { d: "M19 16l.7 2.1L21.8 19l-2.1.7L19 21.8l-.7-2.1-2.1-.7 2.1-.9Z" }, "s2"),
    ],
  });
}

// #248：右栏顶部切换栏。默认落在「动态」，老用户直达；「本会话」看当前会话的排除。
function ActivitySwitchBar({ tab, onSelectTab, t, onOpenSettings }) {
  const h = sessionPolicyEl;
  const hs = sessionPolicyEl;
  const items = [
    { id: "activity", label: t.tabActivity },
    { id: "session", label: t.tabSession },
    { id: "research", label: t.tabResearch },
  ];
  return hs("div", {
    className: "dsfs-act-topbar",
    children: [
      hs("div", {
        className: "dsfs-act-seg",
        role: "group",
        "aria-label": t.title,
        children: items.map((item) =>
          h("button", {
            type: "button",
            "aria-pressed": tab === item.id ? "true" : "false",
            onClick: () => onSelectTab(item.id),
            children: [
              h(ActivityTabIcon, { kind: item.id }, "icon"),
              h("span", { children: item.label }, "label"),
            ],
          }, item.id),
        ),
      }, "seg"),
      h("a", {
        className: "dsfs-act-settingsLink",
        href: "#/panel/dsh-free-search/behavior",
        title: t.globalSettings,
        onClick: () => { if (typeof onOpenSettings === "function") onOpenSettings(); },
        children: [
          h("svg", {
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
              h("circle", { cx: 12, cy: 12, r: 3 }, "g1"),
              h("path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" }, "g2"),
            ],
          }, "gear"),
          h("span", { children: t.globalSettings }, "text"),
        ],
      }, "settings"),
    ],
  });
}

// #248：右栏「搜索设置」页。紧凑状态卡 + 芯片式排除选择 + 最终排除汇总。
function SessionPolicyView({ sessionId, t }) {
  const el = sessionPolicyEl;
  const [info, setInfo] = react.useState(null);
  const [copied, setCopied] = react.useState(false);
  const copyTimerRef = react.useRef(null);
  const aliveRef = react.useRef(true);
  const sessionEpochRef = react.useRef(0);
  const mutationSeqRef = react.useRef(0);
  const pendingManualRef = react.useRef(null);
  const writingEpochRef = react.useRef(0);
  const writeChainRef = react.useRef(Promise.resolve());
  const lastConfirmedRef = react.useRef(null);
  const manualRef = react.useRef([]);
  const policySetRef = react.useRef(new Set());

  const applyOptimisticManual = (prev, rawNextList) => {
    if (!prev || typeof prev !== "object") return prev;
    const prevPolicy = Array.isArray(prev.policyDisabled) ? prev.policyDisabled : [];
    const pSet = new Set(prevPolicy);
    const manualOnly = [...new Set(rawNextList.filter((id) => typeof id === "string" && id !== "" && !pSet.has(id)))].sort();
    const disabledEngines = [...new Set([...prevPolicy, ...manualOnly])].sort();
    const prevProv = prev.provenance && typeof prev.provenance === "object" ? prev.provenance : {};
    return {
      ...prev,
      manualDisabled: manualOnly,
      disabledEngines,
      provenance: { ...prevProv, manual: manualOnly },
    };
  };

  const syncRefsFromSnapshot = (value) => {
    const pList = Array.isArray(value?.policyDisabled) ? value.policyDisabled : [];
    const mList = Array.isArray(value?.manualDisabled) ? value.manualDisabled : [];
    policySetRef.current = new Set(pList);
    manualRef.current = mList.slice();
    lastConfirmedRef.current = value ?? null;
  };

  react.useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  react.useEffect(() => {
    let alive = true;
    let timer = null;
    sessionEpochRef.current += 1;
    const epoch = sessionEpochRef.current;
    pendingManualRef.current = null;
    lastConfirmedRef.current = null;
    manualRef.current = [];
    policySetRef.current = new Set();
    setInfo(null);
    const loop = () => {
      if (!alive || sessionEpochRef.current !== epoch) return;
      const pollMutationSeq = mutationSeqRef.current;
      bridgeSessionPolicy(sessionId)
        .then((result) => {
          if (!alive || sessionEpochRef.current !== epoch || !result?.ok) return;
          // 防旧轮询覆盖：有写入在飞/排队，或请求发出后发生过本地点击时，丢弃本次轮询结果
          if (writingEpochRef.current === epoch || pendingManualRef.current !== null || pollMutationSeq !== mutationSeqRef.current) {
            return;
          }
          syncRefsFromSnapshot(result.value);
          setInfo(result.value);
        })
        .catch(() => {})
        .then(() => {
          if (alive && sessionEpochRef.current === epoch) timer = setTimeout(loop, 3000);
        });
    };
    loop();
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [sessionId]);

  react.useEffect(() => () => {
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
  }, []);

  const flushQueue = async (sid, epoch) => {
    try {
      while (sessionEpochRef.current === epoch && pendingManualRef.current !== null) {
        const sendList = pendingManualRef.current;
        const sendSeq = mutationSeqRef.current;
        pendingManualRef.current = null;
        try {
          const result = await bridgeSessionPolicySet(sid, sendList);
          if (!aliveRef.current || sessionEpochRef.current !== epoch) continue;
          if (result?.ok) {
            lastConfirmedRef.current = result.value;
            // 只有没有更新的本地点击/排队写入时才用服务端快照对齐，避免旧响应覆盖新点击
            if (sendSeq === mutationSeqRef.current && pendingManualRef.current === null) {
              syncRefsFromSnapshot(result.value);
              setInfo(result.value);
            }
          } else if (sendSeq === mutationSeqRef.current && pendingManualRef.current === null && lastConfirmedRef.current) {
            syncRefsFromSnapshot(lastConfirmedRef.current);
            setInfo(lastConfirmedRef.current);
          }
        } catch {
          // 网络失败且没有后续新操作时回滚到最后一次服务端已确认快照
          if (aliveRef.current && sessionEpochRef.current === epoch && sendSeq === mutationSeqRef.current && pendingManualRef.current === null && lastConfirmedRef.current) {
            syncRefsFromSnapshot(lastConfirmedRef.current);
            setInfo(lastConfirmedRef.current);
          }
        }
      }
    } finally {
      if (writingEpochRef.current === epoch) writingEpochRef.current = 0;
    }
  };

  const applyManual = (nextList) => {
    if (sessionId === "") return;
    const sid = sessionId;
    const epoch = sessionEpochRef.current;
    const target = [...new Set(nextList.filter((id) => typeof id === "string" && id !== ""))];
    mutationSeqRef.current += 1;
    pendingManualRef.current = target;
    manualRef.current = target.filter((id) => !policySetRef.current.has(id)).sort();
    setInfo((prev) => applyOptimisticManual(prev, target));
    if (writingEpochRef.current === epoch) return;
    writingEpochRef.current = epoch;
    writeChainRef.current = writeChainRef.current.then(() => flushQueue(sid, epoch));
  };

  const engineFullName = (id) => {
    const engine = catalogEngine(id);
    return (engine ? engineLabel(engine, getUiLocale()) : "") || id;
  };
  const engineShort = (id) => engineShortName(catalogEngine(id), getUiLocale()) || engineFullName(id);

  const policyList = Array.isArray(info?.policyDisabled) ? info.policyDisabled : [];
  const manualList = Array.isArray(info?.manualDisabled) ? info.manualDisabled : [];
  const finalList = Array.isArray(info?.disabledEngines) ? info.disabledEngines : [];
  const candidates = Array.isArray(info?.candidateEngines) ? info.candidateEngines : [];
  const policySet = new Set(policyList);
  const manualSet = new Set(manualList);
  const canEdit = sessionId !== "";

  const sourceLabel = info?.sourceKind === "schedule"
    ? t.sourceSchedule
    : info?.sourceKind === "user"
      ? t.sourceUser
      : info?.sourceKind === "retry"
        ? t.sourceRetry
        : t.sourceUnknown;
  const sourceTone = info?.sourceKind === "schedule"
    ? "is-sched"
    : (info?.sourceKind === "user" || info?.sourceKind === "retry")
      ? "is-user"
      : "is-idle";
  const sourceTip = info?.sourceKind
    ? `${t.sessionSourceLabel}: ${sourceLabel}`
    : `${t.sessionSourceLabel}: ${sourceLabel} · ${t.sourceUnknownTip}`;

  const prov = info?.provenance ?? {};
  const provScheduled = Array.isArray(prov.scheduled) ? prov.scheduled : [];
  const provRules = Array.isArray(prov.rules) ? prov.rules : [];
  const provManual = Array.isArray(prov.manual) ? prov.manual : [];
  const sourcesForEngine = (id) => {
    const labels = [];
    if (provScheduled.includes(id)) labels.push(t.scheduledRuleLabel);
    for (const r of provRules) {
      if (Array.isArray(r?.engines) && r.engines.includes(id)) labels.push(t.ruleN.replace("{n}", String(Number(r?.index ?? 0) + 1)));
    }
    if (provManual.includes(id)) labels.push(t.manualSourceLabel);
    return labels;
  };
  const tagTip = (label, engines) => label + ": " + (engines.length > 0 ? engines.map((eid) => engineShort(eid)).join(", ") : t.noData);

  const matchedTags = [];
  if (info?.scheduledApplied) {
    matchedTags.push({ label: t.scheduledRuleLabel, tip: tagTip(t.scheduledRuleLabel, provScheduled) });
  }
  if (Array.isArray(info?.matchedRules)) {
    for (const rule of info.matchedRules) {
      const idx = Number(rule?.index ?? 0);
      const found = provRules.find((r) => Number(r?.index) === idx);
      const label = t.ruleN.replace("{n}", String(idx + 1));
      matchedTags.push({ label, tip: tagTip(label, Array.isArray(found?.engines) ? found.engines : []) });
    }
  }
  const matchedLabels = matchedTags.map((item) => item.label);

  const shortSessionId = (sid) => {
    const raw = String(sid ?? "").replace(/^session-/i, "");
    if (!raw) return t.noData;
    return raw.length > 16 ? `${raw.slice(0, 8)}…${raw.slice(-4)}` : raw;
  };
  const baseName = (dir) => String(dir ?? "").split(/[\\/]/).filter(Boolean).pop() || String(dir ?? "");

  const copySessionId = () => {
    if (!sessionId) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(sessionId).catch(() => {});
      }
    } catch {}
    setCopied(true);
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1500);
  };

  const metaRow = (label, valueNode, titleText, keyText) => el("div", {
    className: "dsfs-sp-row",
    children: [
      el("span", { className: "dsfs-sp-label", children: label }),
      el("div", { className: "dsfs-sp-val", title: titleText || undefined, children: valueNode }),
    ],
  }, keyText);

  const countTip = t.manualCountTip.replace("{m}", String(manualList.length)).replace("{n}", String(candidates.length));

  return el("div", {
    className: "dsfs-act-scroll dsfs-sp",
    children: [
      // 当前会话状态卡
      el("div", {
        className: "dsfs-sp-card",
        children: [
          el("div", {
            className: "dsfs-sp-head",
            children: [
              el("span", { className: "dsfs-sp-title", children: t.sessionInfoTitle }),
              el("span", {
                className: "dsfs-sp-pill " + sourceTone,
                title: sourceTip,
                children: [el("i", { className: "dsfs-sp-dot" }), el("span", { children: sourceLabel })],
              }),
            ],
          }),
          sessionId !== "" || info?.title
            ? el("div", {
                className: "dsfs-sp-name",
                title: info?.title || undefined,
                children: info?.title || t.untitledSession,
              })
            : null,
          el("div", {
            className: "dsfs-sp-meta",
            children: [
              metaRow(
                t.policyMatchedLabel,
                matchedTags.length > 0
                  ? el("div", {
                      className: "dsfs-sp-tags",
                      children: matchedTags.map((item, idx) => el("span", { className: "dsfs-sp-ruleTag", title: item.tip, children: item.label }, String(idx))),
                    })
                  : t.noPolicyMatched,
                undefined,
                "rules",
              ),
              info?.cwd ? metaRow(t.workspaceLabel, baseName(info.cwd), info.cwd, "cwd") : null,
              info?.agentPreset ? metaRow(t.presetLabel, info.agentPreset, info.agentPreset, "preset") : null,
            ].filter(Boolean),
          }),
          el("div", {
            className: "dsfs-sp-idRow",
            children: [
              el("code", { className: "dsfs-sp-id", title: sessionId || undefined, children: sessionId ? shortSessionId(sessionId) : t.noData }),
              el("button", {
                type: "button",
                className: "dsfs-sp-copyBtn" + (copied ? " is-copied" : ""),
                title: t.copyIdTip,
                disabled: !sessionId,
                onClick: copySessionId,
                children: copied ? t.copiedId : t.copyId,
              }),
            ],
          }),
        ],
      }),

      // 本会话排除引擎选择卡
      el("div", {
        className: "dsfs-sp-card",
        children: [
          el("div", {
            className: "dsfs-sp-head",
            children: [
              el("div", {
                className: "dsfs-sp-titleGroup",
                children: [
                  el("span", { className: "dsfs-sp-title", children: t.extraDisabledLabel }),
                  el("span", { className: "dsfs-sp-count", title: countTip, children: `${manualList.length}/${candidates.length}` }),
                ],
              }),
              el("div", {
                className: "dsfs-sp-actions",
                children: [
                  el("button", {
                    type: "button",
                    className: "dsfs-sp-miniBtn",
                    disabled: !canEdit,
                    onClick: () => { void applyManual(candidates.slice()); },
                    children: t.selectAllEngines,
                  }),
                  el("button", {
                    type: "button",
                    className: "dsfs-sp-miniBtn",
                    disabled: !canEdit || manualList.length === 0,
                    onClick: () => { void applyManual([]); },
                    children: t.unselectAllEngines,
                  }),
                ],
              }),
            ],
          }),
          el("p", { className: "dsfs-sp-hint", children: t.extraDisabledHint }),
          policyList.length > 0
            ? el("p", { className: "dsfs-sp-hint dsfs-sp-hintSub", children: t.extraDisabledHintPolicy })
            : null,
          sessionId === "" ? el("p", { className: "dsfs-act-errorText", children: t.noSessionIdHint }) : null,
          candidates.length > 0
            ? el("div", {
                className: "dsfs-sp-engines",
                children: candidates.map((id) => {
                  const isPolicy = policySet.has(id);
                  const checked = isPolicy || manualSet.has(id);
                  const itemDisabled = !canEdit || isPolicy;
                  const cls = "dsfs-sp-chip" + (checked ? " is-on" : "") + (isPolicy ? " is-policy" : "");
                  const srcLabels = sourcesForEngine(id);
                  return el("button", {
                    type: "button",
                    role: "checkbox",
                    "aria-checked": checked,
                    "data-engine": id,
                    "aria-label": engineFullName(id),
                    title: srcLabels.length > 0 ? `${engineFullName(id)}
${srcLabels.join(" · ")}` : engineFullName(id),
                    className: cls,
                    disabled: itemDisabled,
                    onClick: () => {
                      if (itemDisabled) return;
                      const currentManual = manualRef.current;
                      const next = currentManual.includes(id)
                        ? currentManual.filter((item) => item !== id)
                        : [...new Set([...currentManual, id])];
                      applyManual(next);
                    },
                    children: [
                      el("span", { className: "dsfs-sp-box", "aria-hidden": "true", children: checked ? "✓" : "" }),
                      el("span", { className: "dsfs-sp-chipName", children: engineShort(id) }),
                      isPolicy ? el("span", { className: "dsfs-sp-ruleMini", children: t.tagPolicy }) : null,
                    ],
                  }, id);
                }),
              })
            : el("p", { className: "dsfs-sp-hint", children: t.noData }),
        ],
      }),

      // 本会话最终排除汇总卡
      el("div", {
        className: "dsfs-sp-card",
        children: [
          el("div", {
            className: "dsfs-sp-head",
            children: [
              el("span", { className: "dsfs-sp-title", children: t.finalDisabledLabel }),
              el("span", { className: "dsfs-sp-count", children: String(finalList.length) }),
            ],
          }),
          finalList.length > 0
            ? el("div", {
                className: "dsfs-sp-finals",
                children: finalList.map((id) => el("span", {
                  className: "dsfs-sp-finalTag",
                  title: (() => {
                    const src = sourcesForEngine(id);
                    return src.length > 0 ? `${engineFullName(id)}
${src.join(" · ")}` : engineFullName(id);
                  })(),
                  children: engineShort(id),
                }, id)),
              })
            : el("div", { className: "dsfs-sp-emptyNote", children: t.noFinalDisabled }),
        ],
      }),
    ],
  });
}

// 右栏「深度研究」页：状态提示、发起研究、查看实时阶段与历史报告。
function DeepResearchView({ t }) {
  const el = sessionPolicyEl;
  const [status, setStatus] = react.useState(null);
  const [query, setQuery] = react.useState("");
  const [rounds, setRounds] = react.useState("2");
  const [provider, setProvider] = react.useState("");
  const [submitting, setSubmitting] = react.useState(false);
  const [error, setError] = react.useState("");
  const [openReport, setOpenReport] = react.useState(null); // { name, loading, error, body, meta }
  const [menuName, setMenuName] = react.useState("");
  const [reportActionError, setReportActionError] = react.useState("");
  const [busyReport, setBusyReport] = react.useState("");

  react.useEffect(() => {
    if (!menuName || typeof document === "undefined") return undefined;
    const onPointerDown = (event) => {
      if (event?.target?.closest?.(".dsfs-dr-moreWrap")) return;
      setMenuName("");
    };
    const onKeyDown = (event) => {
      if (event?.key === "Escape") setMenuName("");
    };
    if (typeof document.addEventListener === "function") {
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDown, true);
    }
    return () => {
      if (typeof document.removeEventListener === "function") {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("keydown", onKeyDown, true);
      }
    };
  }, [menuName]);

  const refreshStatus = react.useCallback(async () => {
    try {
      const res = await bridgeDeepResearchStatus();
      if (res?.ok && res.value) {
        setStatus(res.value);
        if (!provider && Array.isArray(res.value.providers) && res.value.providers.length > 0) {
          setProvider(String(res.value.providers[0].id));
        }
      }
    } catch {
      /* ignore transient poll error */
    }
  }, [provider]);

  react.useEffect(() => {
    let alive = true;
    let timer = null;
    const loop = () => {
      if (!alive) return;
      bridgeDeepResearchStatus()
        .then((res) => {
          if (alive && res?.ok && res.value) setStatus(res.value);
        })
        .catch(() => {})
        .then(() => {
          if (alive) timer = setTimeout(loop, 2000);
        });
    };
    loop();
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, []);

  const installed = status?.installed === true;
  const providers = Array.isArray(status?.providers) ? status.providers : [];
  const jobs = Array.isArray(status?.jobs) ? status.jobs : [];
  const reports = Array.isArray(status?.reports) ? status.reports : [];
  const runningCount = jobs.filter((j) => j.status === "running").length;

  const onStart = async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setError(t.drEmptyQuery);
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const rNum = Math.min(10, Math.max(1, Math.round(Number(rounds) || 2)));
      const res = await bridgeDeepResearchStart(trimmed, rNum, provider || providers[0]?.id || "");
      if (!res?.ok) {
        setError(res?.message || t.drStartError);
      } else {
        setQuery("");
        await refreshStatus();
      }
    } catch (err) {
      setError(String(err?.message ?? t.drStartError));
    } finally {
      setSubmitting(false);
    }
  };

  const onCancel = async (jobId) => {
    try {
      await bridgeDeepResearchCancel(jobId);
      await refreshStatus();
    } catch {
      /* ignore */
    }
  };

  const onOpenReport = async (name) => {
    setMenuName("");
    setReportActionError("");
    setOpenReport({ name, loading: true, error: "", body: "", meta: null });
    try {
      const res = await bridgeDeepResearchRead(name);
      if (res?.ok && res.value) {
        setOpenReport({ name, loading: false, error: "", body: res.value.body ?? "", meta: res.value.meta ?? {} });
      } else {
        setOpenReport({ name, loading: false, error: res?.message || t.drReportError, body: "", meta: null });
      }
    } catch (err) {
      setOpenReport({ name, loading: false, error: String(err?.message ?? t.drReportError), body: "", meta: null });
    }
  };

  const onRevealReport = async (name) => {
    setMenuName("");
    setReportActionError("");
    setBusyReport(name);
    try {
      const res = await bridgeDeepResearchReveal(name);
      if (!res?.ok) setReportActionError(res?.message || t.drActionError);
    } catch (err) {
      setReportActionError(String(err?.message ?? t.drActionError));
    } finally {
      setBusyReport("");
    }
  };

  const onDeleteReport = async (name, label) => {
    setMenuName("");
    setReportActionError("");
    const promptText = String(t.drDeleteConfirm ?? "Delete report?").replace("{q}", String(label || name));
    if (typeof window !== "undefined" && typeof window.confirm === "function" && !window.confirm(promptText)) {
      return;
    }
    setBusyReport(name);
    try {
      const res = await bridgeDeepResearchDelete(name);
      if (!res?.ok) {
        setReportActionError(res?.message || t.drActionError);
        return;
      }
      if (openReport?.name === name) setOpenReport(null);
      setStatus((prev) => prev
        ? { ...prev, reports: (Array.isArray(prev.reports) ? prev.reports : []).filter((item) => item.name !== name) }
        : prev);
      void refreshStatus();
    } catch (err) {
      setReportActionError(String(err?.message ?? t.drActionError));
    } finally {
      setBusyReport("");
    }
  };

  const renderReportMoreMenu = (name, label, keyPrefix = "rep") => {
    const isOpen = menuName === name;
    const isBusy = busyReport === name;
    return el("div", {
      className: "dsfs-dr-moreWrap",
      children: [
        el("button", {
          type: "button",
          className: "dsfs-dr-moreBtn" + (isOpen ? " is-open" : ""),
          title: t.drMoreActions,
          "aria-label": t.drMoreActions,
          "aria-haspopup": "menu",
          "aria-expanded": isOpen,
          disabled: isBusy,
          onClick: (event) => {
            event.stopPropagation();
            setMenuName(isOpen ? "" : name);
          },
          children: "⋯",
        }, `${keyPrefix}-btn`),
        isOpen
          ? el("div", {
              className: "dsfs-dr-menu",
              role: "menu",
              onClick: (event) => event.stopPropagation(),
              children: [
                el("button", {
                  type: "button",
                  role: "menuitem",
                  className: "dsfs-dr-menuItem",
                  disabled: isBusy,
                  onClick: () => { void onRevealReport(name); },
                  children: t.drOpenFolder,
                }, `${keyPrefix}-open`),
                el("button", {
                  type: "button",
                  role: "menuitem",
                  className: "dsfs-dr-menuItem dsfs-dr-menuItemDanger",
                  disabled: isBusy,
                  onClick: () => { void onDeleteReport(name, label); },
                  children: t.drDeleteReport,
                }, `${keyPrefix}-del`),
              ],
            }, `${keyPrefix}-menu`)
          : null,
      ],
    }, `${keyPrefix}-wrap`);
  };

  if (openReport) {
    const title = String(openReport.meta?.query ?? openReport.name);
    const passRate = typeof openReport.meta?.citationPassRate === "number"
      ? Math.round(openReport.meta.citationPassRate * 100)
      : null;
    return el("div", {
      className: "dsfs-act-scroll dsfs-sp",
      children: [
        el("div", {
          className: "dsfs-act-sub",
          children: [
            el("button", {
              type: "button",
              className: "dsfs-act-icon",
              title: t.back,
              onClick: () => { setMenuName(""); setReportActionError(""); setOpenReport(null); },
              children: "←",
            }),
            el("span", { className: "dsfs-act-subTitle", title, children: title }),
            passRate !== null
              ? el("span", { className: "dsfs-dr-badge" + (passRate < 80 ? " is-warn" : ""), children: t.drVerified.replace("{p}", String(passRate)) })
              : null,
            renderReportMoreMenu(openReport.name, title, "detail"),
          ],
        }),
        reportActionError
          ? el("p", { className: "dsfs-act-errorText", children: reportActionError })
          : null,
        openReport.loading
          ? el("p", { className: "dsfs-sp-hint", children: t.drReportLoading })
          : openReport.error
            ? el("p", { className: "dsfs-act-errorText", children: openReport.error })
            : el("pre", { className: "dsfs-dr-reportBody", children: openReport.body }),
      ],
    });
  }

  const pillClass = runningCount > 0 ? "is-sched" : installed ? "is-user" : "is-idle";
  const pillText = runningCount > 0 ? t.drRunning : installed ? t.drReady : t.drNotInstalled;

  return el("div", {
    className: "dsfs-act-scroll dsfs-sp",
    children: [
      el("div", {
        className: "dsfs-sp-card",
        children: [
          el("div", {
            className: "dsfs-sp-head",
            children: [
              el("span", { className: "dsfs-sp-title", children: t.drTitle }),
              el("span", {
                className: "dsfs-sp-pill " + pillClass,
                children: [el("i", { className: "dsfs-sp-dot" }), el("span", { children: pillText })],
              }),
            ],
          }),
          installed
            ? [
                el("textarea", {
                  className: "dsfs-dr-textarea",
                  value: query,
                  placeholder: t.drPlaceholder,
                  disabled: submitting,
                  onChange: (e) => { setQuery(e.target.value); if (error) setError(""); },
                }, "q"),
                el("div", {
                  className: "dsfs-dr-controls",
                  children: [
                    el("label", {
                      className: "dsfs-dr-rounds",
                      children: [
                        el("span", { children: t.drRounds }),
                        el("input", {
                          type: "number",
                          min: 1,
                          max: 10,
                          value: rounds,
                          disabled: submitting,
                          onChange: (e) => setRounds(e.target.value),
                        }),
                      ],
                    }),
                    el("button", {
                      type: "button",
                      className: "dsfs-dr-startBtn",
                      disabled: submitting || query.trim() === "",
                      onClick: () => { void onStart(); },
                      children: submitting ? t.drStarting : t.drStart,
                    }),
                  ],
                }, "ctrl"),
                error ? el("p", { className: "dsfs-act-errorText", children: error }, "err") : null,
              ]
            : [
                el("div", {
                  className: "dsfs-dr-installBox",
                  children: [
                    el("span", {
                      className: "dsfs-dr-installIcon",
                      "aria-hidden": true,
                      children: el("svg", {
                        width: 18,
                        height: 18,
                        viewBox: "0 0 24 24",
                        fill: "none",
                        stroke: "currentColor",
                        strokeWidth: 1.75,
                        strokeLinecap: "round",
                        strokeLinejoin: "round",
                        children: [
                          el("path", { d: "M12 3l1.7 5.1L18.8 10l-5.1 1.7L12 16.8l-1.7-5.1L5.2 10l5.1-1.9Z" }, "s1"),
                          el("path", { d: "M19 16l.7 2.1L21.8 19l-2.1.7L19 21.8l-.7-2.1-2.1-.7 2.1-.9Z" }, "s2"),
                        ],
                      }),
                    }, "ic"),
                    el("p", { className: "dsfs-sp-hint", children: t.drInstallHint }, "hint"),
                    el("a", {
                      className: "dsfs-dr-linkBtn",
                      href: "#/panel/dsh-free-search/extensions",
                      children: [el("span", { children: t.drGoExtensions }, "lbl"), el("span", { "aria-hidden": true, children: "→" }, "arr")],
                    }, "goext"),
                  ],
                }, "install"),
              ],
        ],
      }),

      jobs.length > 0
        ? el("div", {
            className: "dsfs-sp-card",
            children: [
              el("div", {
                className: "dsfs-sp-head",
                children: [
                  el("span", { className: "dsfs-sp-title", children: t.drJobsTitle }),
                  el("span", { className: "dsfs-sp-count", children: String(jobs.length) }),
                ],
              }),
              jobs.map((job) => {
                const isRunning = job.status === "running";
                const elapsed = activityAgo((isRunning ? Date.now() : (job.finishedAt || Date.now())) - job.startedAt, t);
                const badgeCls = isRunning ? "is-warn" : job.status === "done" ? "" : job.status === "timed-out" ? "is-warn" : "is-bad";
                const statusLabel = isRunning
                  ? `${t.drStageLabel}: ${job.stage || "starting"}`
                  : job.status === "done"
                    ? t.drDone
                    : job.status === "timed-out"
                      ? t.drTimedOut
                      : job.status === "cancelled"
                        ? t.drCancelled
                        : t.drFailed;
                return el("div", {
                  className: "dsfs-dr-row",
                  children: [
                    el("div", {
                      className: "dsfs-dr-rowTop",
                      children: [
                        el("span", { className: "dsfs-dr-rowTitle", title: job.query, children: job.query }),
                        isRunning
                          ? el("button", {
                              type: "button",
                              className: "dsfs-sp-miniBtn",
                              onClick: () => { void onCancel(job.id); },
                              children: t.drStop,
                            })
                          : el("span", { className: "dsfs-dr-badge " + badgeCls, children: statusLabel }),
                      ],
                    }),
                    el("div", {
                      className: "dsfs-dr-rowMeta",
                      children: [
                        isRunning ? el("span", { children: statusLabel }) : null,
                        el("span", { children: elapsed }),
                        el("span", { children: `${t.drRounds} ${job.rounds}` }),
                      ],
                    }),
                    isRunning ? el("div", { className: "dsfs-act-bar", children: el("i", {}) }) : null,
                    job.error && !isRunning ? el("span", { className: "dsfs-act-errorText", children: job.error }) : null,
                  ],
                }, job.id);
              }),
            ],
          })
        : null,

      el("div", {
        className: "dsfs-sp-card",
        children: [
          el("div", {
            className: "dsfs-sp-head",
            children: [
              el("span", { className: "dsfs-sp-title", children: t.drReportsTitle }),
              el("span", { className: "dsfs-sp-count", children: String(reports.length) }),
            ],
          }),
          reportActionError
            ? el("p", { className: "dsfs-act-errorText", children: reportActionError })
            : null,
          reports.length === 0
            ? el("div", {
                className: "dsfs-dr-empty",
                children: [
                  el("span", {
                    className: "dsfs-dr-emptyIcon",
                    "aria-hidden": true,
                    children: el("svg", {
                      width: 16,
                      height: 16,
                      viewBox: "0 0 24 24",
                      fill: "none",
                      stroke: "currentColor",
                      strokeWidth: 1.7,
                      strokeLinecap: "round",
                      strokeLinejoin: "round",
                      children: [
                        el("path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }, "p1"),
                        el("path", { d: "M14 2v6h6" }, "p2"),
                        el("path", { d: "M8 13h8" }, "p3"),
                        el("path", { d: "M8 17h5" }, "p4"),
                      ],
                    }),
                  }, "ic"),
                  el("span", { className: "dsfs-sp-hint", children: t.drNoReports }, "txt"),
                ],
              })
            : reports.map((rep) => {
                const passRate = typeof rep.citationPassRate === "number" ? Math.round(rep.citationPassRate * 100) : null;
                return el("div", {
                  className: "dsfs-dr-row dsfs-dr-rowInteractive",
                  children: [
                    el("div", {
                      className: "dsfs-dr-rowTop",
                      children: [
                        el("button", {
                          type: "button",
                          className: "dsfs-dr-rowMain",
                          onClick: () => { void onOpenReport(rep.name); },
                          children: el("span", { className: "dsfs-dr-rowTitle", title: rep.query, children: rep.query }),
                        }, "main"),
                        passRate !== null
                          ? el("span", { className: "dsfs-dr-badge" + (passRate < 80 ? " is-warn" : ""), children: t.drVerified.replace("{p}", String(passRate)) }, "badge")
                          : null,
                        renderReportMoreMenu(rep.name, rep.query, rep.name),
                      ],
                    }, "top"),
                    el("button", {
                      type: "button",
                      className: "dsfs-dr-rowMeta dsfs-dr-rowMetaBtn",
                      onClick: () => { void onOpenReport(rep.name); },
                      children: [
                        el("span", { children: countText(t.drSourcesN, rep.sources) }, "src"),
                        rep.timedOut ? el("span", { className: "dsfs-dr-badge is-warn", children: t.drTimedOut }, "to") : null,
                        el("span", { children: String(rep.generated ?? "").slice(0, 16).replace("T", " ") }, "dt"),
                      ],
                    }, "meta"),
                  ],
                }, rep.name);
              }),
        ],
      }),
    ],
  });
}

function ActivityBody(props) {      const active = getUiLocale();
  const activeLive = react.useSyncExternalStore(subscribeUiLocale, getUiLocale, getUiLocale);
  const t = activityText(activeLive);
  const sessionId = String(props?.sessionId ?? "");
  const [snapshot, setSnapshot] = react.useState(null);
  const [view, setView] = react.useState("current");
  const [tab, setTab] = react.useState("activity");
  const [tick, setTick] = react.useState(0);
  // 「模型收到的」一页：正文按需取，不跟着 2 秒快照走。
  const [payload, setPayload] = react.useState(null);
  const [payloadMode, setPayloadMode] = react.useState("tokens");
  const [payloadOpen, setPayloadOpen] = react.useState(-1);
  // 词元视图默认只渲染前 ACT_TOKEN_FOLD 个估算词元；超出时显示折叠条和「展开全部」，
  // 不让长文本悄悄少掉一截。换一条记录就回到默认上限。
  const [tokenLimit, setTokenLimit] = react.useState(ACT_TOKEN_FOLD);

  // 只在面板可见且停在「动态」页时轮询；切到「本会话」或卸载立即停。
  react.useEffect(() => {
    if (tab !== "activity") return undefined;
    let alive = true;
    let timer = null;
    const pull = async () => {
      try {
        const result = await bridgeActivity(sessionId);
        if (!alive) return;
        if (result?.ok) setSnapshot(result.value);
      } catch {
        /* 网络抖动：保持上一次快照 */
      }
    };
    const loop = () => {
      if (!alive) return;
      void pull().then(() => {
        if (!alive) return;
        setTick((n) => n + 1);
        timer = setTimeout(loop, 2000);
      });
    };
    loop();
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [sessionId, tab]);

  const current = snapshot?.current ?? [];
  const record = snapshot?.latest ?? null;
  const history = snapshot?.history ?? [];

  // 进入这一页时才去取正文：快照里只有「多少字节、几条进了文本」的摘要。
  react.useEffect(() => {
    if (view !== "payload") return undefined;
    const callId = String(record?.callId ?? "");
    setPayload(null);
    setTokenLimit(ACT_TOKEN_FOLD);
    setPayloadOpen(-1);
    if (callId === "") return undefined;
    let alive = true;
    bridgeActivityPayload(callId)
      .then((result) => {
        if (alive && result?.ok) setPayload(result.value);
      })
      .catch(() => {
        /* 取不到就显示空状态 */
      });
    return () => {
      alive = false;
    };
  }, [view, record?.callId]);

  const clearAll = async () => {
    // 二次确认：这里是硬删除——条目从 history 里被过滤掉，随后整份文件被覆盖，
    // 没有回收站也没有 undo。一次最多抹掉这个会话的 500 条记录。
    if (typeof window === "undefined" || !window.confirm(t.clearConfirm)) return;
    try {
      await bridgeActivityClear(sessionId);
      setSnapshot((prev) => (prev ? { ...prev, latest: null, history: [], current: [] } : prev));
    } catch {
      /* ignore */
    }
  };

  const state = current.length > 0 ? "run" : record ? "done" : "idle";
  const onSelectTab = (next) => {
    setTab(next);
    if (next === "activity") setView("current");
  };
  const switchBar = () => react_jsx_runtime.jsx(ActivitySwitchBar, {
    tab,
    onSelectTab,
    t,
    onOpenSettings: props?.onOpenSettings,
  });

  if (tab === "session") {
    return react_jsx_runtime.jsxs("div", {
      className: "dsfs-act",
      children: [switchBar(), react_jsx_runtime.jsx(SessionPolicyView, { sessionId, t })],
    });
  }

  if (tab === "research") {
    return react_jsx_runtime.jsxs("div", {
      className: "dsfs-act",
      children: [switchBar(), react_jsx_runtime.jsx(DeepResearchView, { t })],
    });
  }

  if (view === "payload") {
    // 「模型收到的」：记录卡上那个「37 条只进了 10 条」点进来就是这里。
    // 展示的是 tools/result 拿到的最终内容：content 文本块 + additionalContexts
    // （随结果注入上下文的 user 消息）—— 也就是模型实际读到的全部搜索内容。
    const text = String(payload?.text ?? "");
    const contexts = Array.isArray(payload?.contexts) ? payload.contexts : [];
    const linkMap = actLinkLines(text);
    const sources = Array.isArray(record?.sources) ? record.sources : [];
    const rows = sources
      .map((source) => ({ source, line: linkMap.get(actUrlKey(source?.url)) ?? "" }))
      .sort((a, b) => Number(b.line !== "") - Number(a.line !== ""));
    const inCount = rows.filter((row) => row.line !== "").length;
    const estimated = actEstimate(text);
    const contextTokens = contexts.reduce((sum, ctx) => sum + actEstimate(String(ctx?.text ?? "")), 0);
    const folded = estimated > tokenLimit;
    const note = payload?.truncated
      ? t.truncatedNote.replace("{n}", String(payload?.text?.length ?? 0)).replace("{m}", String(payload?.chars ?? 0))
      : "";
    const scope = t.payloadScope + (contexts.length > 0 ? " · " + countText(t.contextsN, contexts.length) : "");

    return react_jsx_runtime.jsxs("div", {
      className: "dsfs-act",
      children: [
        react_jsx_runtime.jsxs("div", {
          className: "dsfs-act-sub",
          children: [
            react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dsfs-act-icon",
              title: t.back,
              onClick: () => setView("current"),
              children: "←",
            }),
            react_jsx_runtime.jsx("span", { className: "dsfs-act-subTitle", children: t.payloadTitle }),
            react_jsx_runtime.jsx("span", {
              className: "dsfs-act-subCount",
              children: record?.text ? t.modelSaw + " " + record.text.matched + " / " + record.text.total : "",
            }),
          ],
        }),
        react_jsx_runtime.jsxs("div", {
          className: "dsfs-act-scroll",
          children: [
            react_jsx_runtime.jsxs("div", {
              className: "dsfs-act-card",
              children: [
                react_jsx_runtime.jsxs("div", {
                  className: "dsfs-act-line",
                  children: [
                    react_jsx_runtime.jsx("span", { className: "dsfs-act-k", children: t.query }),
                    react_jsx_runtime.jsx("span", { className: "dsfs-act-q", children: record?.query || "—" }),
                    record
                      ? react_jsx_runtime.jsx("span", {
                          className: "dsfs-act-back",
                          children: (record.turn > 0 ? t.turnN.replace("{n}", String(record.turn)) + " · " : "") + activityAgo(record.ms, t),
                        })
                      : null,
                  ],
                }),
                payload
                  ? react_jsx_runtime.jsxs("div", {
                      className: "dsfs-act-metrics",
                      children: [
                        react_jsx_runtime.jsx("b", { children: payload.bytes }),
                        react_jsx_runtime.jsx("span", { children: "B" }),
                        react_jsx_runtime.jsx("span", { className: "dsfs-act-sep", children: "·" }),
                        react_jsx_runtime.jsx("b", { children: "≈ " + estimated }),
                        react_jsx_runtime.jsx("span", { children: t.tokensApprox }),
                        contexts.length > 0
                          ? react_jsx_runtime.jsxs(react_jsx_runtime.Fragment, {
                              children: [
                                react_jsx_runtime.jsx("span", { className: "dsfs-act-sep", children: "·" }),
                                react_jsx_runtime.jsx("span", {
                                  children: countText(t.contextsN, contexts.length) + " · ≈ " + contextTokens + " " + t.tokensApprox,
                                }),
                              ],
                            })
                          : null,
                      ],
                    })
                  : null,
                payload
                  ? react_jsx_runtime.jsx("p", { className: "dsfs-act-emptyLine dsfs-act-payScope", children: scope })
                  : null,
                note !== ""
                  ? react_jsx_runtime.jsx("p", { className: "dsfs-act-emptyLine", children: note })
                  : null,
              ],
            }),
            react_jsx_runtime.jsxs("div", {
              className: "dsfs-act-payHead",
              children: [
                react_jsx_runtime.jsx("h4", { children: t.payloadTitle }),
                react_jsx_runtime.jsxs("span", {
                  className: "dsfs-act-seg",
                  style: { marginLeft: "auto" },
                  children: [
                    react_jsx_runtime.jsx("button", {
                      type: "button",
                      "aria-pressed": String(payloadMode === "tokens"),
                      onClick: () => setPayloadMode("tokens"),
                      children: t.tokensTab,
                    }),
                    react_jsx_runtime.jsx("button", {
                      type: "button",
                      "aria-pressed": String(payloadMode === "raw"),
                      onClick: () => setPayloadMode("raw"),
                      children: t.rawTab,
                    }),
                  ],
                }),
              ],
            }),
            payload === null
              ? react_jsx_runtime.jsx("p", {
                  className: "dsfs-act-emptyLine",
                  children: record?.callId ? t.payloadEmpty : t.payloadMissing,
                })
              : text.trim() === "" && contexts.length > 0
                ? react_jsx_runtime.jsx("p", { className: "dsfs-act-emptyLine", children: t.noTextOnlyContexts })
                : payloadMode === "tokens"
                  ? react_jsx_runtime.jsxs(react_jsx_runtime.Fragment, {
                      children: [
                        folded
                          ? react_jsx_runtime.jsxs("div", {
                              className: "dsfs-act-foldNote",
                              children: [
                                react_jsx_runtime.jsx("span", {
                                  children: t.foldNote.replace("{n}", String(estimated - tokenLimit)).replace("{total}", String(estimated)),
                                }),
                                react_jsx_runtime.jsx("button", {
                                  type: "button",
                                  className: "dsfs-act-foldBtn",
                                  onClick: () => setTokenLimit(estimated),
                                  children: t.foldAll,
                                }),
                              ],
                            })
                          : null,
                        react_jsx_runtime.jsx("div", {
                          className: "dsfs-act-payText",
                          dangerouslySetInnerHTML: { __html: actTokenHtml(text, tokenLimit) },
                        }),
                      ],
                    })
                  : react_jsx_runtime.jsx("div", { className: "dsfs-act-payText", children: text }),
            payload !== null && contexts.length > 0
              ? react_jsx_runtime.jsxs("div", {
                  className: "dsfs-act-sec",
                  children: [
                    react_jsx_runtime.jsx("div", {
                      className: "dsfs-act-secTitle",
                      children: t.extraContexts + " · " + countText(t.contextsN, contexts.length),
                    }),
                    contexts.map((ctx, index) =>
                      react_jsx_runtime.jsxs("div", {
                        className: "dsfs-act-ctx",
                        children: [
                          ctx?.source
                            ? react_jsx_runtime.jsx("div", { className: "dsfs-act-ctxSrc", children: String(ctx.source) })
                            : null,
                          react_jsx_runtime.jsx("div", { className: "dsfs-act-ctxText", children: String(ctx?.text ?? "") }),
                          react_jsx_runtime.jsx("div", {
                            className: "dsfs-act-payNote",
                            children: "≈ " + actEstimate(String(ctx?.text ?? "")) + " " + t.tokensApprox,
                          }),
                        ],
                      }, index)
                    ),
                  ],
                })
              : null,
            rows.length > 0
              ? react_jsx_runtime.jsxs("div", {
                  className: "dsfs-act-sec",
                  children: [
                    react_jsx_runtime.jsx("div", {
                      className: "dsfs-act-secTitle",
                      children: t.sources + " · " + t.recordScope.replace("{n}", String(rows.length)).replace("{m}", String(inCount)),
                    }),
                    react_jsx_runtime.jsx("div", {
                      className: "dsfs-act-srcList",
                      children: rows.map((row, index) =>
                        react_jsx_runtime.jsxs(
                          "div",
                          {
                            className: row.line === "" ? "dsfs-act-srcOut" : "",
                            children: [
                              react_jsx_runtime.jsxs("button", {
                                type: "button",
                                className: "dsfs-act-srcRow",
                                onClick: () => setPayloadOpen(payloadOpen === index ? -1 : index),
                                children: [
                                  react_jsx_runtime.jsx("span", { className: "dsfs-act-payDot" }),
                                  react_jsx_runtime.jsxs("span", {
                                    className: "dsfs-act-srcBody",
                                    children: [
                                      react_jsx_runtime.jsx("span", {
                                        className: "dsfs-act-srcTitle",
                                        children: row.source.title || row.source.url,
                                      }),
                                      react_jsx_runtime.jsx("span", {
                                        className: "dsfs-act-srcHost",
                                        children: row.source.host || "",
                                      }),
                                    ],
                                  }),
                                  Array.isArray(row.source.engines) && row.source.engines.length > 0
                                    ? react_jsx_runtime.jsx("span", {
                                        className: "dsfs-act-srcEngines",
                                        children: row.source.engines.map((id) =>
                                          react_jsx_runtime.jsx("span", { className: "dsfs-act-srcEngine", children: id }, id)
                                        ),
                                      })
                                    : null,
                                ],
                              }),
                              payloadOpen === index
                                ? row.line !== ""
                                  ? react_jsx_runtime.jsxs(react_jsx_runtime.Fragment, {
                                      children: [
                                        react_jsx_runtime.jsx("div", { className: "dsfs-act-payLine", children: row.line }),
                                        react_jsx_runtime.jsxs("div", {
                                          className: "dsfs-act-payNote",
                                          children: [
                                            t.lineNote + " · ",
                                            react_jsx_runtime.jsx("b", { children: row.line.length }),
                                            " " + countText(t.charsUnit, row.line.length),
                                          ],
                                        }),
                                      ],
                                    })
                                  : react_jsx_runtime.jsx("div", { className: "dsfs-act-payNote", children: t.notInLine })
                                : null,
                            ],
                          },
                          (row.source.url || row.source.title) + "#" + index
                        )
                      ),
                    }),
                  ],
                })
              : null,
          ],
        }),
      ],
    });
  }

  if (view === "history") {
    // #144：按轮次分组，组间画一条分界线。
    //
    // 一轮对话里常常连发好几次搜索（同一轮的 3~6 条全是同一批），不分组的话
    // 扫一眼分不出哪里换了轮。这里按 turn 切段，每段起头一条线，线上写轮次。
    // history 是按时间倒序的，所以段也是新轮在上。
    //
    // turn=0 表示「不知道是第几轮」（旧记录、无会话归属的搜索）。那不是
    // 「开始新一轮」，所以它那一段不画线——否则列表底部会多出一条没有标签
    // 的悬空横线。
    const groups = [];
    for (const entry of history) {
      const turn = Number(entry.turn) || 0;
      const last = groups[groups.length - 1];
      if (last !== undefined && last.turn === turn) last.entries.push(entry);
      else groups.push({ turn, entries: [entry] });
    }

    return react_jsx_runtime.jsxs("div", {
      className: "dsfs-act",
      children: [
        react_jsx_runtime.jsxs("div", {
          className: "dsfs-act-sub",
          children: [
            react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dsfs-act-icon",
              title: t.back,
              onClick: () => setView("current"),
              children: "←",
            }),
            react_jsx_runtime.jsx("span", { className: "dsfs-act-subTitle", children: t.hist }),
            react_jsx_runtime.jsx("span", {
              className: "dsfs-act-subCount",
              children: history.length > 0 ? countText(t.searchesN, history.length) : "",
            }),
          ],
        }),
        react_jsx_runtime.jsx("div", {
          className: "dsfs-act-scroll dsfs-act-scrollList",
          children: history.length === 0
            ? react_jsx_runtime.jsxs("div", {
                className: "dsfs-act-emptyCard dsfs-act-emptyCompact",
                children: [
                  react_jsx_runtime.jsx("span", {
                    className: "dsfs-act-emptyBadge",
                    "aria-hidden": true,
                    children: react_jsx_runtime.jsxs("svg", {
                      width: 18,
                      height: 18,
                      viewBox: "0 0 24 24",
                      fill: "none",
                      stroke: "currentColor",
                      strokeWidth: 1.7,
                      strokeLinecap: "round",
                      strokeLinejoin: "round",
                      children: [
                        react_jsx_runtime.jsx("circle", { cx: 12, cy: 12, r: 9 }),
                        react_jsx_runtime.jsx("path", { d: "M12 7v5l3 2" }),
                      ],
                    }),
                  }),
                  react_jsx_runtime.jsx("div", { className: "dsfs-act-emptyTitle", children: t.empty }),
                ],
              })
            : groups.map((group, groupIndex) =>
                react_jsx_runtime.jsxs(
                  "div",
                  {
                    className: "dsfs-act-group",
                    children: [
                      // 每一段都画线（包括第一段），只跳过没有轮次编号的段。
                      // 之前第一段不画，导致单轮搜索完全看不到分界线，看起来像没生效。
                      group.turn > 0
                        ? react_jsx_runtime.jsx("div", {
                            className: "dsfs-act-divider",
                            role: "separator",
                            children: react_jsx_runtime.jsx("span", {
                              className: "dsfs-act-dividerLabel",
                              children: t.turnN.replace("{n}", String(group.turn)),
                            }),
                          })
                        : null,
                      group.entries.map((entry) =>
                        react_jsx_runtime.jsxs("button", {
                          type: "button",
                          className: "dsfs-act-hist",
                          onClick: () => { setSnapshot((prev) => (prev ? { ...prev, latest: entry } : prev)); setView("current"); },
                          children: [
                            react_jsx_runtime.jsx("span", { className: "dsfs-act-histQ", children: entry.query || "—" }),
                            // 轮次只在分界线上写一次，行里不再重复——同一个「第 1 轮」
                            // 在一屏里出现七八次，把真正要看的查询挤窄了。
                            react_jsx_runtime.jsx("span", { className: "dsfs-act-histN", children: entry.totalResults }),
                            react_jsx_runtime.jsx("span", { className: "dsfs-act-histT", children: activityAgo(Date.now() - entry.startedAt, t) }),
                          ],
                        }, entry.id)
                      ),
                    ],
                  },
                  `g${groupIndex}-${group.turn}`,
                )
              ),
        }),
        react_jsx_runtime.jsx("div", {
          className: "dsfs-act-foot",
          children: react_jsx_runtime.jsx("button", { type: "button", className: "dsfs-act-ghost", onClick: clearAll, children: t.clear }),
        }),
      ],
    });
  }

  return react_jsx_runtime.jsxs("div", {
    className: "dsfs-act",
    children: [
      switchBar(),
      react_jsx_runtime.jsx("div", {
        className: "dsfs-act-scroll",
        children: [
          current.length > 0
            ? current.map((run) => react_jsx_runtime.jsx(ActivityCurrent, { run, t }, run.id))
            : null,

          current.length === 0 && !record
            ? react_jsx_runtime.jsxs("div", {
                className: "dsfs-act-emptyCard",
                children: [
                  react_jsx_runtime.jsx("span", {
                    className: "dsfs-act-emptyBadge",
                    "aria-hidden": true,
                    children: react_jsx_runtime.jsxs("svg", {
                      width: 20,
                      height: 20,
                      viewBox: "0 0 24 24",
                      fill: "none",
                      stroke: "currentColor",
                      strokeWidth: 1.75,
                      strokeLinecap: "round",
                      strokeLinejoin: "round",
                      children: [
                        react_jsx_runtime.jsx("circle", { cx: 11, cy: 11, r: 7 }),
                        react_jsx_runtime.jsx("path", { d: "m20 20-3.5-3.5" }),
                      ],
                    }),
                  }),
                  react_jsx_runtime.jsx("div", { className: "dsfs-act-emptyTitle", children: t.empty }),
                  react_jsx_runtime.jsx("p", { className: "dsfs-act-emptyDesc", children: t.emptyHint }),
                ],
              })
            : current.length === 0
              ? react_jsx_runtime.jsxs("div", {
                  className: "dsfs-act-card",
                  children: [
                    react_jsx_runtime.jsxs("div", {
                      className: "dsfs-act-line",
                      children: [
                        react_jsx_runtime.jsx("span", { className: "dsfs-act-k", children: t.query }),
                        react_jsx_runtime.jsx("span", { className: "dsfs-act-q", title: record.query || undefined, children: record.query || "—" }),
                        react_jsx_runtime.jsx("span", {
                          className: "dsfs-act-back",
                          children: (record.turn > 0 ? t.turnN.replace("{n}", String(record.turn)) + " · " : "") + activityAgo(record.ms, t),
                        }),
                      ],
                    }),
                    react_jsx_runtime.jsxs("div", {
                      className: "dsfs-act-metrics",
                      children: [
                        react_jsx_runtime.jsx("b", { children: record.totalResults }),
                        react_jsx_runtime.jsx("span", { children: countText(t.results, record.totalResults) }),
                        record.sources.length !== record.totalResults
                          ? react_jsx_runtime.jsxs(react_jsx_runtime.Fragment, { children: [
                              react_jsx_runtime.jsx("span", { className: "dsfs-act-sep", children: "·" }),
                              react_jsx_runtime.jsx("span", { children: countText(t.savedFrom, record.sources.length) }),
                            ] })
                          : null,
                        record.cache === "hit"
                          ? react_jsx_runtime.jsx("span", { className: "dsfs-act-cacheBadge", children: t.cacheHit })
                          : null,
                      ],
                    }),
                  ],
                })
              : null,

          record
            ? react_jsx_runtime.jsxs("div", {
                className: "dsfs-act-sec",
                children: [
                  react_jsx_runtime.jsxs("div", {
                    className: "dsfs-act-secHead",
                    children: [
                      react_jsx_runtime.jsx("span", { className: "dsfs-act-secTitle", children: t.engines }),
                      Array.isArray(record.engines) && record.engines.length > 0
                        ? react_jsx_runtime.jsx("span", { className: "dsfs-sp-count", children: String(record.engines.length) })
                        : null,
                    ],
                  }),
                  react_jsx_runtime.jsx(ActivityEngines, { record, t }),
                ],
              })
            : null,

          record ? react_jsx_runtime.jsx(ActivitySources, { record, t }) : null,
        ],
      }),
      react_jsx_runtime.jsxs("div", {
        className: "dsfs-act-foot",
        children: [
          react_jsx_runtime.jsx("button", { type: "button", className: "dsfs-act-ghost", onClick: clearAll, children: t.clear }),
          // 「模型收到的」和「历史」一样是一页，入口放在页脚这一排一起。
          // 以前它挂在记录卡里，看着像卡片的一部分，不像能点进去的页面。
          record && record.text
            ? react_jsx_runtime.jsxs("button", {
                type: "button",
                className: "dsfs-act-ghost dsfs-act-ghostNav",
                title: t.payloadTitle,
                onClick: () => setView("payload"),
                children: [
                  react_jsx_runtime.jsx("span", {
                    children: t.modelSaw + " " + record.text.matched + " / " + record.text.total,
                  }),
                  react_jsx_runtime.jsx("span", { className: "dsfs-act-ghostGo", children: "›" }),
                ],
              })
            : null,
          // 历史入口。以前有记录时这里只显示「4 次搜索」，看起来像个计数而不是
          // 按钮 —— 最需要入口的时候最不像入口。现在固定带「历史」和箭头。
          react_jsx_runtime.jsxs("button", {
            type: "button",
            className: "dsfs-act-ghost dsfs-act-ghostNav",
            title: t.hist,
            onClick: () => setView("history"),
            children: [
              react_jsx_runtime.jsx("span", {
                children: history.length > 0
                  ? t.hist + " · " + countText(t.searchesN, history.length)
                  : t.hist,
              }),
              react_jsx_runtime.jsx("span", { className: "dsfs-act-ghostGo", children: "›" }),
            ],
          }),
          react_jsx_runtime.jsx("span", {
            className: "dsfs-act-state",
            children: [
              react_jsx_runtime.jsx("span", { className: "dsfs-act-dot dsfs-act-dot-" + state }),
              t[state],
            ],
          }),
        ],
      }),
    ],
  });
}

function ActivityTitle(props) {
  const activeLive = react.useSyncExternalStore(subscribeUiLocale, getUiLocale, getUiLocale);
  return activityText(activeLive).title;
}


export { activityAgo, activityFailureLabel, activitySkipLabel, ActivityEngines, ActivitySources, ActivityCurrent, actEsc, actIsCjk, actWeight, actTokens, actEstimate, actLineKind, actTokenHtml, actUrlKey, actLinkLines, ActivityBody, ActivityTitle };
