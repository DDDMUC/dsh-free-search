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

const DEFAULT_ACCESS = { mode: "off", prevMode: "off" };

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
        const mode = res.value.mode === "turn" || res.value.mode === "session" ? res.value.mode : "off";
        const prevMode = res.value.prevMode === "session" ? "session" : "off";
        setWebAccess({ mode, prevMode });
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
        setWebAccess({
          mode: nextState.mode === "turn" || nextState.mode === "session" ? nextState.mode : "off",
          prevMode: nextState.prevMode === "session" ? "session" : "off",
        });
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

  // Poll only while "turn" mode is active so the trigger snaps back right after turn/end.
  react.useEffect(() => {
    if (!sid || webAccess.mode !== "turn") return undefined;
    const timer = setInterval(() => {
      refreshAccess(sid);
    }, 1500);
    return () => clearInterval(timer);
  }, [sid, webAccess.mode, refreshAccess]);

  const filtered = react.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((engine) => {
      const zh = String(engine.label ?? "").toLowerCase();
      const en = String(engine.labelEn ?? "").toLowerCase();
      const id = String(engine.id ?? "").toLowerCase();
      const badge = badgeLabel(engine).toLowerCase();
      return zh.includes(q) || en.includes(q) || id.includes(q) || badge.includes(q);
    });
  }, [options, query]);

  react.useEffect(() => {
    if (!open) return;
    const idx = filtered.findIndex((e) => e.id === current);
    setActiveIndex(idx >= 0 ? idx : 0);
  }, [open, query, current, filtered]);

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
  }, [open, activeIndex, filtered.length]);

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
    const optimisticPrev = mode === "turn"
      ? (prev.mode === "turn" ? prev.prevMode : prev.mode)
      : "off";
    setSaving(true);
    setErrorMsg("");
    setWebAccess({ mode, prevMode: optimisticPrev });
    try {
      const res = await bridgeWebAccessSet(sid, mode);
      if (!res || res.ok === false) {
        if (mountedRef.current) {
          setWebAccess(prev);
          setErrorMsg(`${labels.saveFailed}: ${res?.error || res?.message || "unknown error"}`);
        }
        return;
      }
      const nextState = {
        mode: res.value?.mode === "turn" || res.value?.mode === "session" ? res.value.mode : "off",
        prevMode: res.value?.prevMode === "session" ? "session" : "off",
      };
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
      if (filtered.length > 0) setActiveIndex((i) => (i + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex(filtered.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filtered[activeIndex];
      if (target) selectEngine(target.id);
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
    ? `${labels.title}: ${triggerText}${labels.mutedTooltipSuffix}`
    : `${labels.title}: ${fullCurrentLabel}`;

  const accessSection = sid
    ? react_jsx_runtime.jsxs("div", {
        className: "dshfs-csAccess",
        children: [
          react_jsx_runtime.jsx("div", { className: "dshfs-csSectionLabel", children: labels.sectionAccess }),
          react_jsx_runtime.jsxs("button", {
            type: "button",
            "data-access-mode": "turn",
            "aria-pressed": webAccess.mode === "turn",
            disabled: saving,
            className: "dshfs-csAccessBtn" + (webAccess.mode === "turn" ? " dshfs-csAccessBtnActive" : ""),
            onClick: () => selectAccessMode("turn"),
            children: [
              react_jsx_runtime.jsxs("span", {
                className: "dshfs-csAccessText",
                children: [
                  react_jsx_runtime.jsx("span", { className: "dshfs-csAccessTitle", children: labels.muteTurn }),
                  react_jsx_runtime.jsx("span", { className: "dshfs-csAccessHint", children: labels.muteTurnHint }),
                ],
              }),
              webAccess.mode === "turn"
                ? react_jsx_runtime.jsx(CheckIcon, {})
                : react_jsx_runtime.jsx("span", { className: "dshfs-csCheckSlot", "aria-hidden": "true" }),
            ],
          }),
          react_jsx_runtime.jsxs("button", {
            type: "button",
            "data-access-mode": "session",
            "aria-pressed": webAccess.mode === "session",
            disabled: saving,
            className: "dshfs-csAccessBtn" + (webAccess.mode === "session" ? " dshfs-csAccessBtnActive" : ""),
            onClick: () => selectAccessMode("session"),
            children: [
              react_jsx_runtime.jsxs("span", {
                className: "dshfs-csAccessText",
                children: [
                  react_jsx_runtime.jsx("span", { className: "dshfs-csAccessTitle", children: labels.muteSession }),
                  react_jsx_runtime.jsx("span", { className: "dshfs-csAccessHint", children: labels.muteSessionHint }),
                ],
              }),
              webAccess.mode === "session"
                ? react_jsx_runtime.jsx(CheckIcon, {})
                : react_jsx_runtime.jsx("span", { className: "dshfs-csCheckSlot", "aria-hidden": "true" }),
            ],
          }),
        ],
      })
    : null;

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
          accessSection,
          sid
            ? react_jsx_runtime.jsx("div", { className: "dshfs-csSectionLabel dshfs-csSectionEngines", children: labels.sectionEngines })
            : null,
          react_jsx_runtime.jsx("div", {
            ref: listRef,
            className: "dshfs-csList",
            role: "listbox",
            "aria-label": labels.title,
            children: filtered.length > 0
              ? filtered.map((engine, index) => {
                  const selected = !isMuted && engine.id === current;
                  const active = index === activeIndex;
                  const badge = badgeLabel(engine);
                  return react_jsx_runtime.jsxs("button", {
                    type: "button",
                    role: "option",
                    "aria-selected": selected,
                    "data-active": active,
                    "data-engine-id": engine.id,
                    disabled: saving,
                    className: "dshfs-csOption"
                      + (selected ? " dshfs-csOptionSelected" : "")
                      + (active ? " dshfs-csOptionActive" : ""),
                    onMouseEnter: () => setActiveIndex(index),
                    onClick: () => selectEngine(engine.id),
                    children: [
                      react_jsx_runtime.jsx("span", {
                        className: "dshfs-csOptionLabel",
                        children: engineLabel(engine, uiLocale),
                      }),
                      badge
                        ? react_jsx_runtime.jsx("span", {
                            className: "dshfs-csBadge" + badgeToneClass(badge),
                            children: badge,
                          })
                        : null,
                      selected ? react_jsx_runtime.jsx(CheckIcon, {}) : react_jsx_runtime.jsx("span", { className: "dshfs-csCheckSlot", "aria-hidden": "true" }),
                    ],
                  }, engine.id);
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
