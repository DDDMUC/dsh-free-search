// Client module (activity); edit here and run `npm run build`.
import { bridgeActivity, bridgeActivityPayload, bridgeActivityClear, bridgeDeepResearchStatus } from "./bridge.js";
import { activityText, countText, subscribeUiLocale, getUiLocale } from "./i18n.js";
import { getOpenInSidebarBrowser } from "./state.js";
import { activityMarkdown } from "../../lib/activity_markdown.js";
import { el, isPageHidden, onPageVisible, activityAgo, activityFailureLabel, activitySkipLabel, ActivitySwitchBar } from "./activity_shared.js";
// Keep SessionPolicyView imported before DeepResearchView so Rollup emits them in that order.
import { SessionPolicyView } from "./session_policy_view.js";
import { QuotaView } from "./quota_view.js";
import { DeepResearchView, getLastKnownDrInstalled, setLastKnownDrStatus } from "./deep_research_view.js";
import { useConfirmDialog } from "./confirm_dialog.js";

function ActivityEngines({ record, t }) {
  const engines = record?.engines ?? [];
  if (engines.length === 0) {
    return el("p", { className: "dsfs-act-emptyLine", children: t.noData });
  }
  return el("div", {
    className: "dsfs-act-chips",
    children: engines.map((engine) =>
      el("span", {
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
          el("span", { className: "dsfs-act-dot" }, "·"),
          el("span", { className: "dsfs-act-chipName", children: engine.id }, "n"),
          engine.status === "ok" && engine.count > 0
            ? el("span", { className: "dsfs-act-chipN", children: engine.count }, "c")
            : null,
          engine.accessMode === "anonymous"
            ? el("span", { className: "dsfs-act-chipTag", children: t.accessAnon ?? "keyless" }, "a")
            : null,
          engine.accessMode === "authenticated"
            ? el("span", { className: "dsfs-act-chipTag", children: t.accessKey ?? "keyed" }, "k")
            : null,
          engine.status === "failed"
            ? el("span", { className: "dsfs-act-chipTag", children: activityFailureLabel[engine.failureClass] ?? "失败" }, "f")
            : null,
          engine.status === "empty"
            ? el("span", { className: "dsfs-act-chipTag", children: t.noResults }, "e")
            : null,
          engine.status === "skipped"
            ? el("span", { className: "dsfs-act-chipTag", children: activitySkipLabel[engine.skipReason] ?? t.skipped }, "s")
            : null,
          engine.cached === true
            ? el("span", { className: "dsfs-act-chipTag", children: t.cacheHit }, "h")
            : null,
        ],
      }, engine.id + "#" + engine.status),
    ),
  });
}

function ActivitySources({ record, t }) {
  const sources = record?.sources ?? [];
  if (sources.length === 0) return null;
  return el("div", {
    className: "dsfs-act-sec",
    children: [
      el("div", {
        className: "dsfs-act-secHead",
        children: [
          el("span", { className: "dsfs-act-secTitle", children: t.sources }),
          el("span", { className: "dsfs-sp-count", children: String(sources.length) }),
        ],
      }),
      el("div", {
        className: "dsfs-act-srcList dsfs-act-srcCard",
        children: sources.map((source, index) =>
          el("a", {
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
              el("span", {
                className: "dsfs-act-srcBody",
                children: [
                  el("span", { className: "dsfs-act-srcTitle", children: source.title || source.url }),
                  el("span", { className: "dsfs-act-srcHost", children: source.host || "" }),
                ],
              }),
              Array.isArray(source.engines) && source.engines.length >= 2
                ? el("span", {
                    className: "dsfs-act-srcConsensus",
                    title: t.consensusN ? t.consensusN(source.engines.length) : "",
                    children: t.consensusN ? t.consensusN(source.engines.length) : `×${source.engines.length}`,
                  }, "consensus")
                : null,
              // 哪个引擎找到的这一条。合并去重后可能不止一个，所以是一组标签，
              // 贴在整行右侧、垂直居中。
              Array.isArray(source.engines) && source.engines.length > 0
                ? el("span", {
                    className: "dsfs-act-srcEngines",
                    children: source.engines.map((id) =>
                      el("span", { className: "dsfs-act-srcEngine", children: id }, id),
                    ),
                  })
                : null,
            ],
          }, (source.url || source.title) + "#" + index),
        ),
      }),
    ],
  });
}

function ActivityCurrent({ run, t }) {
  return el("div", {
    className: "dsfs-act-card dsfs-act-cardLive",
    children: [
      el("div", {
        className: "dsfs-act-line",
        children: [
          el("span", { className: "dsfs-act-k", children: t.query }),
          el("span", { className: "dsfs-act-q", title: run.query || undefined, children: run.query || "—" }),
        ],
      }),
      el("div", {
        className: "dsfs-act-line",
        children: [
          el("span", {
            className: "dsfs-act-livePill",
            children: [
              el("span", { className: "dsfs-act-dot dsfs-act-dot-run" }, "d"),
              el("span", {
                children: t.engineN.replace("{i}", String(Math.min(run.enginesDone + 1, Math.max(run.enginesTotal, 1)))).replace("{n}", String(Math.max(run.enginesTotal, 1))),
              }, "t"),
            ],
          }),
          el("span", {
            className: "dsfs-act-back",
            children: [
              el("b", { children: run.currentEngine || "…" }),
              " · ",
              t.elapsed.replace("{t}", activityAgo(run.ms, t)),
            ],
          }),
        ],
      }),
      el("div", { className: "dsfs-act-bar", children: el("i", {}) }),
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
 *  同色相邻片段会合并进同一个 span，显著减少大文本展开时的 DOM 节点数。 */
const ACT_TOKEN_FOLD = 4000;
const actTokenHtml = (text, limit = ACT_TOKEN_FOLD) => {
  const out = [];
  let used = 0;
  let folded = false;
  let runCls = "";
  let runBuf = "";
  const flushRun = () => {
    if (!runBuf) return;
    out.push('<span class="dsfs-act-tok ' + runCls + '">' + actEsc(runBuf) + "</span>");
    runBuf = "";
  };
  for (const line of String(text ?? "").split("\n")) {
    const kind = actLineKind(line);
    const extra =
      kind === "wrap" ? " dsfs-act-tokWrap" : kind === "head" ? " dsfs-act-tokHead" : kind === "src" ? " dsfs-act-tokSrc" : "";
    for (const piece of actTokens(line)) {
      const weight = actWeight(piece);
      if (weight > 0 && used + weight > limit) {
        folded = true;
        break;
      }
      used += weight;
      const cls = (/^\s+$/.test(piece)
        ? "dsfs-act-tokPunct"
        : actIsCjk(piece)
          ? "dsfs-act-tokCjk"
          : /^[A-Za-z]/.test(piece)
            ? "dsfs-act-tokAscii"
            : "dsfs-act-tokPunct") + extra;
      if (cls === runCls) {
        runBuf += piece;
      } else {
        flushRun();
        runCls = cls;
        runBuf = piece;
      }
    }
    if (folded) break;
    const nlCls = "dsfs-act-tokPunct" + extra;
    if (nlCls === runCls) {
      runBuf += "\n";
    } else {
      flushRun();
      runCls = nlCls;
      runBuf = "\n";
    }
  }
  flushRun();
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

function ActivityBody(props) {
  const activeLive = react.useSyncExternalStore(subscribeUiLocale, getUiLocale, getUiLocale);
  const t = activityText(activeLive);
  const sessionId = String(props?.sessionId ?? "");
  const [snapshot, setSnapshot] = react.useState(null);
  const [view, setView] = react.useState("current");
  const [tab, setTab] = react.useState("activity");
  // 「模型收到的」一页：正文按需取，不跟着 2 秒快照走。
  const [payload, setPayload] = react.useState(null);
  const [payloadMode, setPayloadMode] = react.useState("tokens");
  const [payloadOpen, setPayloadOpen] = react.useState(-1);
  // 词元视图默认只渲染前 ACT_TOKEN_FOLD 个估算词元；超出时显示折叠条和「展开全部」，
  // 不让长文本悄悄少掉一截。换一条记录就回到默认上限。
  const [tokenLimit, setTokenLimit] = react.useState(ACT_TOKEN_FOLD);
  const [showResearch, setShowResearch] = react.useState(() => getLastKnownDrInstalled());
  const { confirm: confirmDialog, dialog: confirmDialogNode } = useConfirmDialog();

  // Only show the 3rd "Deep research" tab when the extension is actually installed.
  react.useEffect(() => {
    let alive = true;
    const probe = async () => {
      try {
        const res = await bridgeDeepResearchStatus();
        if (!alive || !res?.ok || !res.value) return;
        setLastKnownDrStatus(res.value);
        const installed = res.value.installed === true;
        setShowResearch(installed);
        if (!installed) setTab((cur) => (cur === "research" ? "activity" : cur));
      } catch {
        // Keep last known visibility on transient errors or older hosts.
      }
    };
    void probe();
    const unsubVis = onPageVisible(() => { void probe(); });
    return () => {
      alive = false;
      unsubVis();
    };
  }, []);

  // 只在面板可见且停在「动态」页时轮询；切到「本会话」、后台隐藏或卸载立即停。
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
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      if (alive) {
        timer = setTimeout(loop, 2000);
      }
    };
    const loop = () => {
      if (!alive) return;
      if (isPageHidden()) {
        schedule();
        return;
      }
      void pull().then(schedule);
    };
    loop();
    const unsubVisible = onPageVisible(() => {
      if (!alive) return;
      if (timer !== null) clearTimeout(timer);
      loop();
    });
    return () => {
      alive = false;
      unsubVisible();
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
    const confirmed = await confirmDialog({
      title: t.clearTitle,
      message: t.clearConfirm,
      confirmText: t.clear,
      cancelText: t.cancel,
      tone: "danger",
    });
    if (!confirmed) return;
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
  const switchBar = () => el(ActivitySwitchBar, {
    tab,
    onSelectTab,
    t,
    onOpenSettings: props?.onOpenSettings,
    showResearch,
  });

  if (tab === "session") {
    return el("div", {
      className: "dsfs-act",
      children: [switchBar(), el(SessionPolicyView, { sessionId, t }, "session")],
    });
  }

  if (tab === "quota") {
    return el("div", {
      className: "dsfs-act",
      children: [switchBar(), el(QuotaView, { t, locale: activeLive }, "quota")],
    });
  }

  if (tab === "research" && showResearch) {
    return el("div", {
      className: "dsfs-act",
      children: [switchBar(), el(DeepResearchView, { t }, "research")],
    });
  }

  if (view === "payload") {
    // 「模型收到的」：记录卡上那个「37 条只进了 10 条」点进来就是这里。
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

    return el("div", {
      className: "dsfs-act",
      children: [
        el("div", {
          className: "dsfs-act-sub",
          children: [
            el("button", {
              type: "button",
              className: "dsfs-act-icon",
              title: t.back,
              onClick: () => setView("current"),
              children: "←",
            }),
            el("span", { className: "dsfs-act-subTitle", children: t.payloadTitle }),
            el("span", {
              className: "dsfs-act-subCount",
              children: record?.text ? t.modelSaw + " " + record.text.matched + " / " + record.text.total : "",
            }),
          ],
        }),
        el("div", {
          className: "dsfs-act-scroll",
          children: [
            el("div", {
              className: "dsfs-act-card",
              children: [
                el("div", {
                  className: "dsfs-act-line",
                  children: [
                    el("span", { className: "dsfs-act-k", children: t.query }),
                    el("span", { className: "dsfs-act-q", children: record?.query || "—" }),
                    record
                      ? el("span", {
                          className: "dsfs-act-back",
                          children: (record.turn > 0 ? t.turnN.replace("{n}", String(record.turn)) + " · " : "") + activityAgo(record.ms, t),
                        })
                      : null,
                  ],
                }),
                payload
                  ? el("div", {
                      className: "dsfs-act-metrics",
                      children: [
                        el("b", { children: payload.bytes }),
                        el("span", { children: "B" }),
                        el("span", { className: "dsfs-act-sep", children: "·" }),
                        el("b", { children: "≈ " + estimated }),
                        el("span", { children: t.tokensApprox }),
                        contexts.length > 0
                          ? el(react_jsx_runtime.Fragment, {
                              children: [
                                el("span", { className: "dsfs-act-sep", children: "·" }),
                                el("span", {
                                  children: countText(t.contextsN, contexts.length) + " · ≈ " + contextTokens + " " + t.tokensApprox,
                                }),
                              ],
                            })
                          : null,
                      ],
                    })
                  : null,
                payload
                  ? el("p", { className: "dsfs-act-emptyLine dsfs-act-payScope", children: scope })
                  : null,
                note !== ""
                  ? el("p", { className: "dsfs-act-emptyLine", children: note })
                  : null,
              ],
            }),
            el("div", {
              className: "dsfs-act-payHead",
              children: [
                el("h4", { children: t.payloadTitle }),
                el("span", {
                  className: "dsfs-act-seg",
                  style: { marginLeft: "auto" },
                  children: [
                    el("button", {
                      type: "button",
                      "aria-pressed": String(payloadMode === "tokens"),
                      onClick: () => setPayloadMode("tokens"),
                      children: t.tokensTab,
                    }),
                    el("button", {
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
              ? el("p", {
                  className: "dsfs-act-emptyLine",
                  children: record?.callId ? t.payloadEmpty : t.payloadMissing,
                })
              : text.trim() === "" && contexts.length > 0
                ? el("p", { className: "dsfs-act-emptyLine", children: t.noTextOnlyContexts })
                : payloadMode === "tokens"
                  ? el(react_jsx_runtime.Fragment, {
                      children: [
                        folded
                          ? el("div", {
                              className: "dsfs-act-foldNote",
                              children: [
                                el("span", {
                                  children: t.foldNote.replace("{n}", String(estimated - tokenLimit)).replace("{total}", String(estimated)),
                                }),
                                el("button", {
                                  type: "button",
                                  className: "dsfs-act-foldBtn",
                                  onClick: () => setTokenLimit(estimated),
                                  children: t.foldAll,
                                }),
                              ],
                            })
                          : null,
                        el("div", {
                          className: "dsfs-act-payText",
                          dangerouslySetInnerHTML: { __html: actTokenHtml(text, tokenLimit) },
                        }),
                      ],
                    })
                  : el("div", { className: "dsfs-act-payText", children: text }),
            payload !== null && contexts.length > 0
              ? el("div", {
                  className: "dsfs-act-sec",
                  children: [
                    el("div", {
                      className: "dsfs-act-secTitle",
                      children: t.extraContexts + " · " + countText(t.contextsN, contexts.length),
                    }),
                    contexts.map((ctx, index) =>
                      el("div", {
                        className: "dsfs-act-ctx",
                        children: [
                          ctx?.source
                            ? el("div", { className: "dsfs-act-ctxSrc", children: String(ctx.source) })
                            : null,
                          el("div", { className: "dsfs-act-ctxText", children: String(ctx?.text ?? "") }),
                          el("div", {
                            className: "dsfs-act-payNote",
                            children: "≈ " + actEstimate(String(ctx?.text ?? "")) + " " + t.tokensApprox,
                          }),
                        ],
                      }, index),
                    ),
                  ],
                })
              : null,
            rows.length > 0
              ? el("div", {
                  className: "dsfs-act-sec",
                  children: [
                    el("div", {
                      className: "dsfs-act-secTitle",
                      children: t.sources + " · " + t.recordScope.replace("{n}", String(rows.length)).replace("{m}", String(inCount)),
                    }),
                    el("div", {
                      className: "dsfs-act-srcList",
                      children: rows.map((row, index) =>
                        el("div", {
                          className: row.line === "" ? "dsfs-act-srcOut" : "",
                          children: [
                            el("button", {
                              type: "button",
                              className: "dsfs-act-srcRow",
                              onClick: () => setPayloadOpen(payloadOpen === index ? -1 : index),
                              children: [
                                el("span", { className: "dsfs-act-payDot" }),
                                el("span", {
                                  className: "dsfs-act-srcBody",
                                  children: [
                                    el("span", {
                                      className: "dsfs-act-srcTitle",
                                      children: row.source.title || row.source.url,
                                    }),
                                    el("span", {
                                      className: "dsfs-act-srcHost",
                                      children: row.source.host || "",
                                    }),
                                  ],
                                }),
                                Array.isArray(row.source.engines) && row.source.engines.length > 0
                                  ? el("span", {
                                      className: "dsfs-act-srcEngines",
                                      children: row.source.engines.map((id) =>
                                        el("span", { className: "dsfs-act-srcEngine", children: id }, id),
                                      ),
                                    })
                                  : null,
                              ],
                            }),
                            payloadOpen === index
                              ? row.line !== ""
                                ? el(react_jsx_runtime.Fragment, {
                                    children: [
                                      el("div", { className: "dsfs-act-payLine", children: row.line }),
                                      el("div", {
                                        className: "dsfs-act-payNote",
                                        children: [
                                          t.lineNote + " · ",
                                          el("b", { children: row.line.length }),
                                          " " + countText(t.charsUnit, row.line.length),
                                        ],
                                      }),
                                    ],
                                  })
                                : el("div", { className: "dsfs-act-payNote", children: t.notInLine })
                              : null,
                          ],
                        }, (row.source.url || row.source.title) + "#" + index),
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
    const groups = [];
    for (const entry of history) {
      const turn = Number(entry.turn) || 0;
      const last = groups[groups.length - 1];
      if (last !== undefined && last.turn === turn) last.entries.push(entry);
      else groups.push({ turn, entries: [entry] });
    }

    return el("div", {
      className: "dsfs-act",
      children: [
        el("div", {
          className: "dsfs-act-sub",
          children: [
            el("button", {
              type: "button",
              className: "dsfs-act-icon",
              title: t.back,
              onClick: () => setView("current"),
              children: "←",
            }),
            el("span", { className: "dsfs-act-subTitle", children: t.hist }),
            el("span", {
              className: "dsfs-act-subCount",
              children: history.length > 0 ? countText(t.searchesN, history.length) : "",
            }),
          ],
        }),
        el("div", {
          className: "dsfs-act-scroll dsfs-act-scrollList",
          children: history.length === 0
            ? el("div", {
                className: "dsfs-act-emptyCard dsfs-act-emptyCompact",
                children: [
                  el("span", {
                    className: "dsfs-act-emptyBadge",
                    "aria-hidden": true,
                    children: el("svg", {
                      width: 18,
                      height: 18,
                      viewBox: "0 0 24 24",
                      fill: "none",
                      stroke: "currentColor",
                      strokeWidth: 1.7,
                      strokeLinecap: "round",
                      strokeLinejoin: "round",
                      children: [
                        el("circle", { cx: 12, cy: 12, r: 9 }),
                        el("path", { d: "M12 7v5l3 2" }),
                      ],
                    }),
                  }),
                  el("div", { className: "dsfs-act-emptyTitle", children: t.empty }),
                ],
              })
            : groups.map((group, groupIndex) =>
                el("div", {
                  className: "dsfs-act-group",
                  children: [
                    // 每一段都画线（包括第一段），只跳过没有轮次编号的段。
                    group.turn > 0
                      ? el("div", {
                          className: "dsfs-act-divider",
                          role: "separator",
                          children: el("span", {
                            className: "dsfs-act-dividerLabel",
                            children: t.turnN.replace("{n}", String(group.turn)),
                          }),
                        })
                      : null,
                    group.entries.map((entry) =>
                      el("button", {
                        type: "button",
                        className: "dsfs-act-hist",
                        onClick: () => { setSnapshot((prev) => (prev ? { ...prev, latest: entry } : prev)); setView("current"); },
                        children: [
                          el("span", { className: "dsfs-act-histQ", children: entry.query || "—" }),
                          el("span", { className: "dsfs-act-histN", children: entry.totalResults }),
                          el("span", { className: "dsfs-act-histT", children: activityAgo(Date.now() - entry.startedAt, t) }),
                        ],
                      }, entry.id),
                    ),
                  ],
                }, `g${groupIndex}-${group.turn}`),
              ),
        }),
        el("div", {
          className: "dsfs-act-foot",
          children: el("button", { type: "button", className: "dsfs-act-ghost", onClick: clearAll, children: t.clear }),
        }),
      ],
    });
  }

  return el("div", {
    className: "dsfs-act",
    children: [
      switchBar(),
      el("div", {
        className: "dsfs-act-scroll",
        children: [
          current.length > 0
            ? current.map((run) => el(ActivityCurrent, { run, t }, run.id))
            : null,

          current.length === 0 && !record
            ? el("div", {
                className: "dsfs-act-emptyCard",
                children: [
                  el("span", {
                    className: "dsfs-act-emptyBadge",
                    "aria-hidden": true,
                    children: el("svg", {
                      width: 20,
                      height: 20,
                      viewBox: "0 0 24 24",
                      fill: "none",
                      stroke: "currentColor",
                      strokeWidth: 1.75,
                      strokeLinecap: "round",
                      strokeLinejoin: "round",
                      children: [
                        el("circle", { cx: 11, cy: 11, r: 7 }),
                        el("path", { d: "m20 20-3.5-3.5" }),
                      ],
                    }),
                  }),
                  el("div", { className: "dsfs-act-emptyTitle", children: t.empty }),
                  el("p", { className: "dsfs-act-emptyDesc", children: t.emptyHint }),
                ],
              })
            : current.length === 0
              ? el("div", {
                  className: "dsfs-act-card",
                  children: [
                    el("div", {
                      className: "dsfs-act-line",
                      children: [
                        el("span", { className: "dsfs-act-k", children: t.query }),
                        el("span", { className: "dsfs-act-q", title: record.query || undefined, children: record.query || "—" }),
                        el("span", {
                          className: "dsfs-act-back",
                          children: (record.turn > 0 ? t.turnN.replace("{n}", String(record.turn)) + " · " : "") + activityAgo(record.ms, t),
                        }),
                      ],
                    }),
                    el("div", {
                      className: "dsfs-act-metrics",
                      children: [
                        el("b", { children: record.totalResults }),
                        el("span", { children: countText(t.results, record.totalResults) }),
                        record.sources.length !== record.totalResults
                          ? el(react_jsx_runtime.Fragment, {
                              children: [
                                el("span", { className: "dsfs-act-sep", children: "·" }),
                                el("span", { children: countText(t.savedFrom, record.sources.length) }),
                              ],
                            })
                          : null,
                        record.cache === "hit"
                          ? el("span", { className: "dsfs-act-cacheBadge", children: t.cacheHit })
                          : null,
                      ],
                    }),
                  ],
                })
              : null,

          record
            ? el("div", {
                className: "dsfs-act-sec",
                children: [
                  el("div", {
                    className: "dsfs-act-secHead",
                    children: [
                      el("span", { className: "dsfs-act-secTitle", children: t.engines }),
                      Array.isArray(record.engines) && record.engines.length > 0
                        ? el("span", { className: "dsfs-sp-count", children: String(record.engines.length) })
                        : null,
                    ],
                  }),
                  el(ActivityEngines, { record, t }),
                ],
              })
            : null,

          record ? el(ActivitySources, { record, t }) : null,
        ],
      }),
      el("div", {
        className: "dsfs-act-foot",
        children: [
          record
            ? el("button", {
                type: "button",
                className: "dsfs-act-ghost",
                title: t.exportMd,
                onClick: () => {
                  try {
                    const blob = new Blob([activityMarkdown(record)], { type: "text/markdown;charset=utf-8" });
                    const href = URL.createObjectURL(blob);
                    const anchor = document.createElement("a");
                    anchor.href = href;
                    anchor.download = `free-search-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
                    document.body.appendChild(anchor);
                    anchor.click();
                    anchor.remove();
                    setTimeout(() => URL.revokeObjectURL(href), 1000);
                  } catch {}
                },
                children: t.exportMd,
              }, "export")
            : null,
          el("button", { type: "button", className: "dsfs-act-ghost", onClick: clearAll, children: t.clear }),
          // 「模型收到的」和「历史」一样是一页，入口放在页脚这一排一起。
          record && record.text
            ? el("button", {
                type: "button",
                className: "dsfs-act-ghost dsfs-act-ghostNav",
                title: t.payloadTitle,
                onClick: () => setView("payload"),
                children: [
                  el("span", {
                    children: t.modelSaw + " " + record.text.matched + " / " + record.text.total,
                  }),
                  el("span", { className: "dsfs-act-ghostGo", children: "›" }),
                ],
              })
            : null,
          // 历史入口。
          el("button", {
            type: "button",
            className: "dsfs-act-ghost dsfs-act-ghostNav",
            title: t.hist,
            onClick: () => setView("history"),
            children: [
              el("span", {
                children: history.length > 0
                  ? t.hist + " · " + countText(t.searchesN, history.length)
                  : t.hist,
              }),
              el("span", { className: "dsfs-act-ghostGo", children: "›" }),
            ],
          }),
          el("span", {
            className: "dsfs-act-state",
            children: [
              el("span", { className: "dsfs-act-dot dsfs-act-dot-" + state }),
              t[state],
            ],
          }),
        ],
      }),
      confirmDialogNode,
    ],
  });
}

function ActivityTitle(props) {
  const activeLive = react.useSyncExternalStore(subscribeUiLocale, getUiLocale, getUiLocale);
  return activityText(activeLive).title;
}

export { activityAgo, activityFailureLabel, activitySkipLabel, ActivityEngines, ActivitySources, ActivityCurrent, actEsc, actIsCjk, actWeight, actTokens, actEstimate, actLineKind, actTokenHtml, actUrlKey, actLinkLines, activityMarkdown, ActivityBody, ActivityTitle };
