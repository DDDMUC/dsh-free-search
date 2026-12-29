// Right-sidebar "Deep research" tab.
import { bridgeDeepResearchStatus, bridgeDeepResearchStart, bridgeDeepResearchCancel, bridgeDeepResearchRead, bridgeDeepResearchDelete, bridgeDeepResearchReveal } from "./bridge.js";
import { countText } from "./i18n.js";
import { el, isPageHidden, onPageVisible, activityAgo } from "./activity_shared.js";

const DR_POLL_ACTIVE_MS = 2000;
const DR_POLL_IDLE_MS = 12000;
// 记住最近一次已确认状态，切回标签页时不再先闪回「未安装」再跳回「已就绪」。
let lastKnownDrStatus = null;

// 右栏「深度研究」页：状态提示、发起研究、查看实时阶段与历史报告。
function DeepResearchView({ t }) {
  const [status, setStatus] = react.useState(() => lastKnownDrStatus);
  const [query, setQuery] = react.useState("");
  const [rounds, setRounds] = react.useState("2");
  const [provider, setProvider] = react.useState(() => {
    const first = Array.isArray(lastKnownDrStatus?.providers) ? lastKnownDrStatus.providers[0] : null;
    return first?.id ? String(first.id) : "";
  });
  const [submitting, setSubmitting] = react.useState(false);
  const [error, setError] = react.useState("");
  const [openReport, setOpenReport] = react.useState(null); // { name, loading, error, body, meta }
  const [menuName, setMenuName] = react.useState("");
  const [reportActionError, setReportActionError] = react.useState("");
  const [busyReport, setBusyReport] = react.useState("");

  const aliveRef = react.useRef(true);
  const providerRef = react.useRef(provider);
  const mutationSeqRef = react.useRef(0);
  const runningRef = react.useRef(
    Array.isArray(lastKnownDrStatus?.jobs) && lastKnownDrStatus.jobs.some((j) => j.status === "running"),
  );

  providerRef.current = provider;

  const applyStatus = react.useCallback((value) => {
    if (!value) return;
    lastKnownDrStatus = value;
    const nextJobs = Array.isArray(value.jobs) ? value.jobs : [];
    runningRef.current = nextJobs.some((j) => j.status === "running");
    setStatus(value);
    if (!providerRef.current && Array.isArray(value.providers) && value.providers.length > 0) {
      const firstId = String(value.providers[0].id);
      providerRef.current = firstId;
      setProvider(firstId);
    }
  }, []);

  react.useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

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
    const seq = mutationSeqRef.current;
    try {
      const res = await bridgeDeepResearchStatus();
      if (!aliveRef.current || seq !== mutationSeqRef.current) return;
      if (res?.ok && res.value) applyStatus(res.value);
    } catch {
      /* ignore transient poll error */
    }
  }, [applyStatus]);

  react.useEffect(() => {
    let alive = true;
    let timer = null;
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      if (alive) timer = setTimeout(loop, runningRef.current ? DR_POLL_ACTIVE_MS : DR_POLL_IDLE_MS);
    };
    const loop = () => {
      if (!alive) return;
      if (isPageHidden()) {
        schedule();
        return;
      }
      const seq = mutationSeqRef.current;
      bridgeDeepResearchStatus()
        .then((res) => {
          // 防旧轮询覆盖：删除/发起/取消之后晚到的旧响应不得覆盖最新列表
          if (!alive || seq !== mutationSeqRef.current) return;
          if (res?.ok && res.value) applyStatus(res.value);
        })
        .catch(() => {})
        .then(schedule);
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
  }, [applyStatus]);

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
        mutationSeqRef.current += 1;
        runningRef.current = true;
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
      mutationSeqRef.current += 1;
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
      mutationSeqRef.current += 1;
      if (openReport?.name === name) setOpenReport(null);
      setStatus((prev) => {
        if (!prev) return prev;
        const next = { ...prev, reports: (Array.isArray(prev.reports) ? prev.reports : []).filter((item) => item.name !== name) };
        lastKnownDrStatus = next;
        return next;
      });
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

  const checking = status === null;
  const pillClass = checking ? "is-idle" : runningCount > 0 ? "is-sched" : installed ? "is-user" : "is-idle";
  const pillText = checking ? t.drChecking : runningCount > 0 ? t.drRunning : installed ? t.drReady : t.drNotInstalled;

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
          checking
            ? el("div", {
                className: "dsfs-dr-empty",
                children: el("span", { className: "dsfs-sp-hint", children: t.drCheckingHint }),
              }, "checking")
            : installed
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

      !checking
        ? el("div", {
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
          })
        : null,
    ],
  });
}

export { DeepResearchView };
