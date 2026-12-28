// Right-sidebar "Search settings" tab (per-session engine exclusions).
import { bridgeSessionPolicy, bridgeSessionPolicySet } from "./bridge.js";
import { getUiLocale } from "./i18n.js";
import { catalogEngine, engineLabel, engineShortName } from "./catalog.js";
import { el, isPageHidden, onPageVisible } from "./activity_shared.js";

// #248：右栏「搜索设置」页。紧凑状态卡 + 芯片式排除选择 + 最终排除汇总。
function SessionPolicyView({ sessionId, t }) {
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
    const pull = () => {
      if (!alive || sessionEpochRef.current !== epoch) return Promise.resolve();
      const pollMutationSeq = mutationSeqRef.current;
      return bridgeSessionPolicy(sessionId)
        .then((result) => {
          if (!alive || sessionEpochRef.current !== epoch || !result?.ok) return;
          // 防旧轮询覆盖：有写入在飞/排队，或请求发出后发生过本地点击时，丢弃本次轮询结果
          if (writingEpochRef.current === epoch || pendingManualRef.current !== null || pollMutationSeq !== mutationSeqRef.current) {
            return;
          }
          syncRefsFromSnapshot(result.value);
          setInfo(result.value);
        })
        .catch(() => {});
    };
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      if (alive && sessionEpochRef.current === epoch) timer = setTimeout(loop, 3000);
    };
    const loop = () => {
      if (!alive || sessionEpochRef.current !== epoch) return;
      if (isPageHidden()) {
        schedule();
        return;
      }
      void pull().then(schedule);
    };
    loop();
    const unsubVisible = onPageVisible(() => {
      if (!alive || sessionEpochRef.current !== epoch) return;
      if (timer !== null) clearTimeout(timer);
      void pull().then(schedule);
    });
    return () => {
      alive = false;
      unsubVisible();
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
                    onClick: () => { applyManual(candidates.slice()); },
                    children: t.selectAllEngines,
                  }),
                  el("button", {
                    type: "button",
                    className: "dsfs-sp-miniBtn",
                    disabled: !canEdit || manualList.length === 0,
                    onClick: () => { applyManual([]); },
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

export { SessionPolicyView };
