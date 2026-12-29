// Composer input-bar search engine hot-switcher dropdown.
// Mounted in conversation.input.right (immediately left of conversation.input.model).
import { NS, readSettingsOnce, invalidateSettingsCache, bridgeDescribe, bridgeMutate, bridgeWebAccess, bridgeWebAccessSet } from "./bridge.js";
import {
  engineCatalog,
  catalogEngine,
  engineLabel,
  engineShortName,
  engineBadge,
  setServerEngineCaps,
  filterEnabledEngines,
} from "./catalog.js";
import {
  composerSwitchText,
  getUiLocale,
  resolveUiLocale,
  subscribeUiLocale,
} from "./i18n.js";
import { FreeSearchPanelIcon } from "./components.js";
import { subscribeProviderChange, notifyProviderChange, subscribeWebAccessChange, notifyWebAccessChange } from "./state.js";

function badgeLabel(engine) {
  const badge = engineBadge(engine);
  if (!badge) return "";
  if (badge === "API KEY") return "KEY";
  return badge;
}

function badgeToneClass(badge) {
  if (badge === "AUTO") return " dshfs-csBadgeAuto";
  if (badge === "MULTI") return " dshfs-csBadgeMulti";
  if (badge === "FREE") return " dshfs-csBadgeFree";
  if (badge === "KEY" || badge === "API KEY") return " dshfs-csBadgeKey";
  if (badge === "TURN" || badge === "SESSION") return " dshfs-csBadgeMute";
  return "";
}

function applyDescribeView(result) {
  if (!result?.ok) return null;
  const caps = {
    keyless: Array.isArray(result.value?.keylessEngines) ? result.value.keylessEngines : [],
    optionalKey: Array.isArray(result.value?.optionalKeyEngines) ? result.value.optionalKeyEngines : [],
  };
  if (caps.keyless.length > 0 || caps.optionalKey.length > 0) {
    setServerEngineCaps(caps);
  }
  const view = result.value?.namespaces?.find((n) => n.ns === NS);
  const effective = typeof result.value?.effectiveProvider === "string" ? result.value.effectiveProvider : "";
  const current = view?.value?.provider || effective || "bing";
  return {
    current,
    view,
    uiLocale: resolveUiLocale(view?.value?.uiLang),
    options: filterEnabledEngines(engineCatalog(), view),
  };
}

function ChevronIcon({ open }) {
  return react_jsx_runtime.jsx("svg", {
    className: "dshfs-csChevron" + (open ? " dshfs-csChevronOpen" : ""),
    width: 12,
    height: 12,
    viewBox: "0 0 12 12",
    fill: "none",
    "aria-hidden": "true",
    children: react_jsx_runtime.jsx("path", {
      d: "M3 4.5L6 7.5L9 4.5",
      stroke: "currentColor",
      strokeWidth: "1.4",
      strokeLinecap: "round",
      strokeLinejoin: "round",
    }),
  });
}

function CheckIcon() {
  return react_jsx_runtime.jsx("svg", {
    className: "dshfs-csCheck",
    width: 13,
    height: 13,
    viewBox: "0 0 14 14",
    fill: "none",
    "aria-hidden": "true",
    children: react_jsx_runtime.jsx("path", {
      d: "M3 7.3L5.6 9.9L11 4.2",
      stroke: "currentColor",
      strokeWidth: "1.6",
      strokeLinecap: "round",
      strokeLinejoin: "round",
    }),
  });
}

function SearchOffIcon({ size = 14 }) {
  return react_jsx_runtime.jsxs("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    "aria-hidden": "true",
    children: [
      react_jsx_runtime.jsx("circle", { cx: "11", cy: "11", r: "6.5", stroke: "currentColor", strokeWidth: "1.8" }),
      react_jsx_runtime.jsx("path", { d: "m16 16 4.2 4.2", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" }),
      react_jsx_runtime.jsx("path", { d: "M4.5 19.5 19.5 4.5", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" }),
    ],
  });
}

const DEFAULT_ACCESS = { mode: "off", prevMode: "off", omitTools: false, hasStarted: true };

function normalizeAccessState(raw) {
  const mode = raw?.mode === "turn" || raw?.mode === "session" ? raw.mode : "off";
  const prevMode = raw?.prevMode === "session" ? "session" : "off";
  const omitTools = raw?.omitTools === true;
  const hasStarted = typeof raw?.hasStarted === "boolean" ? raw.hasStarted : true;
  return { mode, prevMode, omitTools, hasStarted };
}

function ComposerEngineSwitcher({ sessionId = "", onOpenSettings } = {}) {
  const sid = typeof sessionId === "string" ? sessionId.trim() : "";
  const [uiLocale, setUiLocale] = react.useState(() => getUiLocale());
  const [current, setCurrent] = react.useState("");
  const [webAccess, setWebAccess] = react.useState(DEFAULT_ACCESS);
  const [options, setOptions] = react.useState(() => engineCatalog());
  const [loaded, setLoaded] = react.useState(false);
  const [open, setOpen] = react.useState(false);
  const [query, setQuery] = react.useState("");
  const [activeIndex, setActiveIndex] = react.useState(0);
  const [saving, setSaving] = react.useState(false);
  const [errorMsg, setErrorMsg] = react.useState("");
  const [menuPos, setMenuPos] = react.useState(null);

  const triggerRef = react.useRef(null);
  const menuRef = react.useRef(null);
  const searchRef = react.useRef(null);
  const listRef = react.useRef(null);
  const mountedRef = react.useRef(true);
  const refreshSeqRef = react.useRef(0);
  const accessSeqRef = react.useRef(0);

  const labels = composerSwitchText(uiLocale);
  const isMuted = webAccess.mode === "turn" || webAccess.mode === "session";

  const applyResult = react.useCallback((result) => {
    const parsed = applyDescribeView(result);
    if (!parsed || !mountedRef.current) return;
    setCurrent(parsed.current);
    setOptions(parsed.options);
    setLoaded(true);
  }, []);

  const refreshAccess = react.useCallback(async (targetSid) => {
    if (!targetSid) {
      if (mountedRef.current) setWebAccess(DEFAULT_ACCESS);
      return;
    }
    const seq = ++accessSeqRef.current;
    try {
      const res = await bridgeWebAccess(targetSid);
      if (!mountedRef.current || seq !== accessSeqRef.current) return;
      if (res?.ok && res.value) {
        setWebAccess(normalizeAccessState(res.value));
      }
    } catch {
      // Keep last known state if the route is unavailable on an older host process.
    }
  }, []);

  const refresh = react.useCallback(async (useInitial = false) => {
    const seq = ++refreshSeqRef.current;
    try {
      const result = useInitial ? await readSettingsOnce() : await bridgeDescribe();
      if (!mountedRef.current || seq !== refreshSeqRef.current) return;
      applyResult(result);
    } catch {
      if (mountedRef.current && seq === refreshSeqRef.current) setLoaded(true);
    }
  }, [applyResult]);

  react.useEffect(() => {
    mountedRef.current = true;
    refresh(true);
    const unsubLocale = subscribeUiLocale(() => {
      if (mountedRef.current) setUiLocale(getUiLocale());
    });
    const unsubProvider = subscribeProviderChange((nextId) => {
      if (mountedRef.current) setCurrent(nextId);
    });
    const unsubAccess = subscribeWebAccessChange((changedSid, nextState) => {
      if (mountedRef.current && sid && changedSid === sid) {
        setWebAccess(normalizeAccessState(nextState));
      }
    });
    return () => {
      mountedRef.current = false;
      unsubLocale();
      unsubProvider();
      unsubAccess();
    };
  }, [refresh, sid]);

  react.useEffect(() => {
    refreshAccess(sid);
  }, [sid, refreshAccess]);

  // Poll only while "turn" mode is active and the tab is visible so the trigger snaps back right after turn/end.
  react.useEffect(() => {
    if (!sid || webAccess.mode !== "turn") return undefined;
    const isHidden = () => typeof document !== "undefined" && document.hidden === true;
    const timer = setInterval(() => {
      if (!isHidden()) refreshAccess(sid);
    }, 1500);
    const onVisibility = () => {
      if (!isHidden()) refreshAccess(sid);
    };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      clearInterval(timer);
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [sid, webAccess.mode, refreshAccess]);

  const listItems = react.useMemo(() => {
    const q = query.trim().toLowerCase();
    const accessItems = sid
      ? [
          {
            kind: "access",
            id: "access:turn",
            mode: "turn",
            label: labels.muteTurn,
            hint: labels.muteTurnHint,
            badge: "TURN",
            searchText: `${labels.muteTurn} ${labels.muteTurnHint} turn mute off block`.toLowerCase(),
          },
          {
            kind: "access",
            id: "access:session",
            mode: "session",
            label: labels.muteSession,
            hint: labels.muteSessionHint,
            badge: "SESSION",
            searchText: `${labels.muteSession} ${labels.muteSessionHint} session mute off block`.toLowerCase(),
          },
        ]
      : [];
    const engineItems = options.map((engine) => ({
      kind: "engine",
      id: engine.id,
      engine,
      label: engineLabel(engine, uiLocale),
      badge: badgeLabel(engine),
      searchText: `${String(engine.label ?? "")} ${String(engine.labelEn ?? "")} ${String(engine.id ?? "")} ${badgeLabel(engine)}`.toLowerCase(),
    }));
    const all = [...accessItems, ...engineItems];
    if (!q) return all;
    return all.filter((item) => item.searchText.includes(q));
  }, [sid, options, query, uiLocale, labels.muteTurn, labels.muteTurnHint, labels.muteSession, labels.muteSessionHint]);

  react.useEffect(() => {
    if (!open) return;
    const targetId = webAccess.mode === "turn"
      ? "access:turn"
      : webAccess.mode === "session"
        ? "access:session"
        : current;
    const idx = listItems.findIndex((item) => item.id === targetId);
    setActiveIndex(idx >= 0 ? idx : 0);
  }, [open, query, current, webAccess.mode, listItems]);

  // Portaled menu positioning: opens upward right-aligned to trigger, flipping below if tight.
  react.useLayoutEffect(() => {
    if (!open || typeof window === "undefined") {
      setMenuPos(null);
      return undefined;
    }
    const place = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const margin = 12;
      const gap = 8;
      const width = Math.min(264, Math.max(208, window.innerWidth - margin * 2));
      const right = Math.max(margin, window.innerWidth - rect.right);
      const clampedRight = Math.min(right, Math.max(margin, window.innerWidth - width - margin));
      const spaceAbove = rect.top - margin - gap;
      const spaceBelow = window.innerHeight - rect.bottom - margin - gap;
      if (spaceAbove >= 220 || spaceAbove >= spaceBelow) {
        setMenuPos({
          width: Math.round(width),
          right: Math.round(clampedRight),
          bottom: Math.round(Math.max(margin, window.innerHeight - rect.top + gap)),
          maxHeight: Math.round(Math.max(160, Math.min(420, spaceAbove))),
        });
      } else {
        setMenuPos({
          width: Math.round(width),
          right: Math.round(clampedRight),
          top: Math.round(Math.max(margin, rect.bottom + gap)),
          maxHeight: Math.round(Math.max(160, Math.min(420, spaceBelow))),
        });
      }
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  react.useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const onPointerDown = (event) => {
      const target = event.target;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  react.useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector('[data-active="true"]');
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listItems.length]);

  react.useEffect(() => {
    if (!open) return;
    const isFinePointer = typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(pointer: fine)").matches;
    if (isFinePointer && searchRef.current && typeof searchRef.current.focus === "function") {
      searchRef.current.focus({ preventScroll: true });
    }
  }, [open]);

  const closeAndFocusTrigger = react.useCallback(() => {
    setOpen(false);
    const el = triggerRef.current;
    if (el && typeof el.focus === "function") el.focus({ preventScroll: true });
  }, []);

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setQuery("");
    setErrorMsg("");
    setOpen(true);
    refresh(false);
    refreshAccess(sid);
  };

  const selectAccessMode = async (mode) => {
    if (saving || !sid) return;
    if (webAccess.mode === mode) {
      closeAndFocusTrigger();
      return;
    }
    const prev = webAccess;
    setSaving(true);
    setErrorMsg("");
    try {
      let setOptions;
      let optimisticOmit = false;
      if (mode === "session") {
        let fresh = null;
        try {
          const q = await bridgeWebAccess(sid);
          if (q?.ok && q.value) fresh = normalizeAccessState(q.value);
        } catch {
          fresh = null;
        }
        if (!mountedRef.current) return;
        const alreadyConfirmedOmit = fresh
          ? (fresh.mode === "turn" && fresh.prevMode === "session" && fresh.omitTools === true)
          : (prev.mode === "turn" && prev.prevMode === "session" && prev.omitTools === true);
        if (alreadyConfirmedOmit) {
          setOptions = { omitTools: true };
          optimisticOmit = true;
        } else if (fresh && fresh.hasStarted === false) {
          const confirmed = typeof window !== "undefined" && typeof window.confirm === "function"
            ? window.confirm(labels.muteSessionOmitConfirm)
            : false;
          if (!confirmed) return;
          setOptions = { omitTools: true };
          optimisticOmit = true;
        } else {
          setOptions = { omitTools: false };
          optimisticOmit = false;
        }
      } else if (mode === "turn") {
        optimisticOmit = prev.mode === "turn"
          ? prev.omitTools === true
          : (prev.mode === "session" && prev.omitTools === true);
      }
      const optimisticPrev = mode === "turn"
        ? (prev.mode === "turn" ? prev.prevMode : prev.mode)
        : "off";
      setWebAccess({ mode, prevMode: optimisticPrev, omitTools: optimisticOmit, hasStarted: prev.hasStarted });
      const res = await bridgeWebAccessSet(sid, mode, setOptions);
      if (!res || res.ok === false) {
        if (mountedRef.current) {
          setWebAccess(prev);
          setErrorMsg(`${labels.saveFailed}: ${res?.error || res?.message || "unknown error"}`);
        }
        return;
      }
      const nextState = normalizeAccessState(res.value);
      if (mountedRef.current) setWebAccess(nextState);
      notifyWebAccessChange(sid, nextState);
      if (mountedRef.current) closeAndFocusTrigger();
    } catch (error) {
      if (mountedRef.current) {
        setWebAccess(prev);
        setErrorMsg(`${labels.saveFailed}: ${error?.message || String(error)}`);
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const selectEngine = async (engineId) => {
    if (saving || !engineId) return;
    const needUnmute = sid !== "" && isMuted;
    const needProviderWrite = engineId !== current;
    if (!needUnmute && !needProviderWrite) {
      closeAndFocusTrigger();
      return;
    }
    const prevProvider = current;
    const prevAccess = webAccess;
    setSaving(true);
    setErrorMsg("");
    if (needProviderWrite) setCurrent(engineId);
    if (needUnmute) setWebAccess(DEFAULT_ACCESS);
    try {
      if (needUnmute) {
        const accessRes = await bridgeWebAccessSet(sid, "off");
        if (!accessRes || accessRes.ok === false) {
          if (mountedRef.current) {
            setCurrent(prevProvider);
            setWebAccess(prevAccess);
            setErrorMsg(`${labels.saveFailed}: ${accessRes?.error || accessRes?.message || "unknown error"}`);
          }
          return;
        }
        notifyWebAccessChange(sid, DEFAULT_ACCESS);
      }
      if (needProviderWrite) {
        const res = await bridgeMutate({
          ns: NS,
          ops: [{ op: "set", path: ["provider"], value: engineId }],
        });
        if (res && res.ok === false) {
          if (mountedRef.current) {
            setCurrent(prevProvider);
            setErrorMsg(`${labels.saveFailed}: ${res.error || res.message || "unknown error"}`);
          }
          return;
        }
        invalidateSettingsCache();
        notifyProviderChange(engineId);
      }
      if (mountedRef.current) closeAndFocusTrigger();
    } catch (error) {
      if (mountedRef.current) {
        setCurrent(prevProvider);
        if (needUnmute) setWebAccess(prevAccess);
        setErrorMsg(`${labels.saveFailed}: ${error?.message || String(error)}`);
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const onMenuKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeAndFocusTrigger();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (listItems.length > 0) setActiveIndex((i) => (i + 1) % listItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (listItems.length > 0) setActiveIndex((i) => (i - 1 + listItems.length) % listItems.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      if (listItems.length > 0) setActiveIndex(listItems.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = listItems[activeIndex];
      if (target) {
        if (target.kind === "access") selectAccessMode(target.mode);
        else selectEngine(target.engine.id);
      }
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const onTriggerKeyDown = (event) => {
    if (open) {
      onMenuKeyDown(event);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      toggleOpen();
    }
  };

  const currentEngine = current ? catalogEngine(current) : null;
  const triggerText = isMuted
    ? (webAccess.mode === "turn" ? labels.mutedTurnBadge : labels.mutedSessionBadge)
    : currentEngine
      ? engineShortName(currentEngine, uiLocale)
      : (current || (loaded ? "Bing" : labels.title));
  const fullCurrentLabel = currentEngine
    ? `${engineLabel(currentEngine, uiLocale)} (${badgeLabel(currentEngine) || currentEngine.id})`
    : (current || labels.loading);
  const triggerTooltip = isMuted
    ? `${labels.title}: ${triggerText}${labels.mutedTooltipSuffix}${webAccess.mode === "session" && webAccess.omitTools ? labels.mutedSessionOmitSuffix : ""}`
    : `${labels.title}: ${fullCurrentLabel}`;

  const menuContent = open
    ? react_jsx_runtime.jsxs("div", {
        ref: menuRef,
        className: "dshfs-csMenu",
        role: "dialog",
        "aria-label": labels.title,
        style: menuPos
          ? {
              width: `${menuPos.width}px`,
              right: `${menuPos.right}px`,
              maxHeight: `${menuPos.maxHeight}px`,
              ...(menuPos.bottom !== undefined ? { bottom: `${menuPos.bottom}px` } : { top: `${menuPos.top}px` }),
            }
          : { visibility: "hidden" },
        onKeyDown: onMenuKeyDown,
        children: [
          react_jsx_runtime.jsx("div", {
            className: "dshfs-csSearchWrap",
            children: react_jsx_runtime.jsx("input", {
              ref: searchRef,
              type: "text",
              className: "dshfs-csSearch",
              value: query,
              placeholder: labels.searchPh,
              "aria-label": labels.searchPh,
              onChange: (event) => setQuery(event.target.value),
            }),
          }),
          errorMsg
            ? react_jsx_runtime.jsx("div", {
                className: "dshfs-csError",
                role: "alert",
                children: errorMsg,
              })
            : null,
          react_jsx_runtime.jsx("div", {
            ref: listRef,
            className: "dshfs-csList",
            role: "listbox",
            "aria-label": labels.title,
            children: listItems.length > 0
              ? listItems.map((item, index) => {
                  const isAccess = item.kind === "access";
                  const selected = isAccess
                    ? webAccess.mode === item.mode
                    : !isMuted && item.engine.id === current;
                  const active = index === activeIndex;
                  return react_jsx_runtime.jsxs("button", {
                    type: "button",
                    role: "option",
                    "aria-selected": selected,
                    "data-active": active,
                    ...(isAccess ? { "data-access-mode": item.mode, title: item.hint } : { "data-engine-id": item.engine.id }),
                    disabled: saving,
                    className: "dshfs-csOption"
                      + (selected ? " dshfs-csOptionSelected" : "")
                      + (active ? " dshfs-csOptionActive" : ""),
                    onMouseEnter: () => setActiveIndex(index),
                    onClick: () => (isAccess ? selectAccessMode(item.mode) : selectEngine(item.engine.id)),
                    children: [
                      react_jsx_runtime.jsx("span", {
                        className: "dshfs-csOptionLabel",
                        children: item.label,
                      }),
                      item.badge
                        ? react_jsx_runtime.jsx("span", {
                            className: "dshfs-csBadge" + badgeToneClass(item.badge),
                            children: item.badge,
                          })
                        : null,
                      selected ? react_jsx_runtime.jsx(CheckIcon, {}) : react_jsx_runtime.jsx("span", { className: "dshfs-csCheckSlot", "aria-hidden": "true" }),
                    ],
                  }, item.id);
                })
              : react_jsx_runtime.jsx("div", {
                  className: "dshfs-csEmpty",
                  role: "status",
                  children: labels.noMatch,
                }),
          }),
          typeof onOpenSettings === "function"
            ? react_jsx_runtime.jsx("div", {
                className: "dshfs-csFooter",
                children: react_jsx_runtime.jsx("button", {
                  type: "button",
                  className: "dshfs-csSettingsBtn",
                  onClick: () => {
                    setOpen(false);
                    onOpenSettings();
                  },
                  children: labels.openSettings,
                }),
              })
            : null,
        ],
      })
    : null;

  return react_jsx_runtime.jsxs("div", {
    className: "dshfs-csRoot",
    children: [
      react_jsx_runtime.jsxs("button", {
        ref: triggerRef,
        type: "button",
        className: "dshfs-csTrigger"
          + (open ? " dshfs-csTriggerOpen" : "")
          + (isMuted ? " dshfs-csTriggerMuted" : ""),
        "data-access-state": webAccess.mode,
        "aria-haspopup": "listbox",
        "aria-expanded": open,
        "aria-label": triggerTooltip,
        title: triggerTooltip,
        onClick: toggleOpen,
        onKeyDown: onTriggerKeyDown,
        children: [
          react_jsx_runtime.jsx("span", {
            className: "dshfs-csIcon",
            "aria-hidden": "true",
            children: isMuted
              ? react_jsx_runtime.jsx(SearchOffIcon, { size: 14 })
              : react_jsx_runtime.jsx(FreeSearchPanelIcon, { size: 14 }),
          }),
          react_jsx_runtime.jsx("span", {
            className: "dshfs-csLabel",
            children: triggerText,
          }),
          saving
            ? react_jsx_runtime.jsx("span", { className: "dshfs-csSpinner", "aria-hidden": "true" })
            : react_jsx_runtime.jsx(ChevronIcon, { open }),
        ],
      }),
      menuContent && typeof document !== "undefined" && typeof react_dom?.createPortal === "function"
        ? react_dom.createPortal(menuContent, document.body)
        : menuContent,
    ],
  });
}

export { ComposerEngineSwitcher, filterEnabledEngines };
