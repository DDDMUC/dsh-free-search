// Client module (components); edit here and run `npm run build`.


function FreeSearchPanelIcon(props = {}) {
  const size = typeof props === "number" ? props : (props?.size ?? 18);
  return react_jsx_runtime.jsxs("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    "aria-hidden": "true",
    children: [
      react_jsx_runtime.jsx("circle", { cx: "11", cy: "11", r: "6.5", stroke: "currentColor", strokeWidth: "1.8" }),
      react_jsx_runtime.jsx("path", { d: "m16 16 4.2 4.2", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" }),
    ],
  });
}

// 自绘下拉：原生 <select> 的选项弹层由系统绘制，主题、字号、行高都不受控，
// 在深浅色和 Windows 上尤其突兀。这里用按钮 + 浮层，保持和卡片同一套视觉，
// 同时保留键盘操作（↑↓ / Home / End / Esc / Enter）和 aria 语义。
function Dropdown({ value, onChange, disabled = false, "aria-label": ariaLabel, children, className = "" }) {
  const options = react.Children.toArray(children)
    .filter((child) => react.isValidElement(child) && child.type === "option")
    .map((child) => ({
      value: String(child.props.value ?? ""),
      label: child.props.children,
      disabled: child.props.disabled === true,
    }));
  const currentIndex = Math.max(0, options.findIndex((option) => option.value === String(value ?? "")));
  const current = options[currentIndex];
  const [open, setOpen] = react.useState(false);
  const [active, setActive] = react.useState(currentIndex);
  const rootRef = react.useRef(null);
  const listRef = react.useRef(null);

  const close = () => setOpen(false);
  const pick = (index) => {
    const option = options[index];
    if (!option || option.disabled) return;
    close();
    onChange({ target: { value: option.value } });
  };

  react.useEffect(() => {
    if (!open) return undefined;
    setActive(currentIndex);
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, currentIndex]);

  react.useEffect(() => {
    if (!open || !listRef.current) return;
    const node = listRef.current.querySelector('[data-active="true"]');
    if (node && typeof node.scrollIntoView === "function") node.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const step = (delta) => {
    if (options.length === 0) return;
    let next = active;
    for (let i = 0; i < options.length; i += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) break;
    }
    setActive(next);
  };

  const onKeyDown = (event) => {
    if (disabled) return;
    if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;
    if (event.key === "Escape") { event.preventDefault(); close(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); step(1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); step(-1); }
    else if (event.key === "Home") { event.preventDefault(); setActive(0); }
    else if (event.key === "End") { event.preventDefault(); setActive(options.length - 1); }
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pick(active); }
    else if (event.key === "Tab") close();
  };

  return react_jsx_runtime.jsxs("div", {
    className: "dshfs-dd" + (open ? " dshfs-ddOpen" : "") + (className ? " " + className : ""),
    ref: rootRef,
    children: [
      react_jsx_runtime.jsxs("button", {
        type: "button",
        className: "dshfs-ddButton",
        "aria-haspopup": "listbox",
        "aria-expanded": open,
        "aria-label": ariaLabel,
        disabled,
        onClick: () => { if (!disabled) setOpen(!open); },
        onKeyDown,
        children: [
          react_jsx_runtime.jsx("span", { className: "dshfs-ddValue", children: current ? current.label : "" }),
          react_jsx_runtime.jsx("span", { className: "dshfs-ddArrow", "aria-hidden": "true" }),
        ],
      }),
      open
        ? react_jsx_runtime.jsx("div", {
            className: "dshfs-ddPanel",
            role: "listbox",
            ref: listRef,
            children: options.map((option, index) =>
              react_jsx_runtime.jsx("button", {
                type: "button",
                role: "option",
                "aria-selected": index === currentIndex,
                "data-active": index === active,
                className: "dshfs-ddOption"
                  + (index === currentIndex ? " dshfs-ddOptionCurrent" : "")
                  + (index === active ? " dshfs-ddOptionActive" : ""),
                disabled: option.disabled,
                onMouseEnter: () => setActive(index),
                onClick: () => pick(index),
                children: option.label,
              }, option.value + "#" + index)
            ),
          }, "panel")
        : null,
    ],
  });
}

// 字段说明动辄两三行，会把设置页撑得很高。这里把它收进一张悬停卡片：
// 鼠标停在标题上、或键盘聚焦到 ⓘ 时弹出，离开 / 失焦 / Esc 关闭。
// 卡片必须 portal 到 body —— .dshfs-card 上有 overflow:clip，留在卡片内会被裁掉。
let hintCardSeq = 0;
function HintCard({ text, children }) {
  const id = react.useMemo(() => "dshfs-hintcard-" + (hintCardSeq += 1), []);
  const [open, setOpen] = react.useState(false);
  const [pos, setPos] = react.useState(null);
  const hostRef = react.useRef(null);
  const panelRef = react.useRef(null);
  const openTimer = react.useRef(null);
  const closeTimer = react.useRef(null);
  const lastPointer = react.useRef("mouse");

  const clear = (timer) => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };
  const openNow = () => {
    clear(closeTimer);
    clear(openTimer);
    setOpen(true);
  };
  const scheduleOpen = () => {
    clear(closeTimer);
    if (open) return;
    clear(openTimer);
    openTimer.current = setTimeout(() => {
      openTimer.current = null;
      setOpen(true);
    }, 150);
  };
  const scheduleClose = () => {
    clear(openTimer);
    clear(closeTimer);
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, 120);
  };

  react.useEffect(() => () => {
    clear(openTimer);
    clear(closeTimer);
  }, []);

  // 打开后把卡片摆到触发器下方；下方放不下就翻到上方，并且不越出视口。
  react.useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return undefined;
    }
    const place = () => {
      const host = hostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const panel = panelRef.current;
      const width = panel ? panel.getBoundingClientRect().width : 300;
      const height = panel ? panel.getBoundingClientRect().height : 0;
      const margin = 10;
      let left = rect.left;
      if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;
      if (left < margin) left = margin;
      let top = rect.bottom + 6;
      if (height > 0 && top + height > window.innerHeight - margin) top = rect.top - height - 6;
      if (top < margin) top = margin;
      setPos({ left: Math.round(left), top: Math.round(top) });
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
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  // 文字和按钮必须是兄弟节点：按钮只有 15px 宽（只放图标），
  // 把标签文字塞进按钮里会被压成一字一行。
  const trigger = react_jsx_runtime.jsx("button", {
    type: "button",
    className: "dshfs-hintBtn",
    "aria-describedby": open ? id : undefined,
    "aria-expanded": open,
    onPointerDown: (event) => {
      lastPointer.current = event.pointerType || "mouse";
    },
    // 这个按钮常常嵌在 <label> 里（复选框行），不阻止默认行为就会连带切换复选框。
    onClick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (lastPointer.current === "touch" || event.detail === 0) setOpen((value) => !value);
    },
    onFocus: openNow,
    onBlur: scheduleClose,
    children: react_jsx_runtime.jsx("span", {
      className: "dshfs-hintIcon",
      "aria-hidden": "true",
      children: react_jsx_runtime.jsxs("svg", {
        viewBox: "0 0 10 10",
        width: 10,
        height: 10,
        children: [
          react_jsx_runtime.jsx("circle", { cx: 5, cy: 2.4, r: 1.05, fill: "currentColor" }),
          react_jsx_runtime.jsx("rect", { x: 4.05, y: 4.2, width: 1.9, height: 4.3, rx: 0.95, fill: "currentColor" }),
        ],
      }),
    }),
  });

  return react_jsx_runtime.jsxs("span", {
    className: "dshfs-hintHost",
    ref: hostRef,
    onPointerEnter: (event) => {
      if (event.pointerType === "mouse") scheduleOpen();
    },
    onPointerLeave: (event) => {
      if (event.pointerType === "mouse") scheduleClose();
    },
    children: [
      children ? react_jsx_runtime.jsx("span", { className: "dshfs-hintText", children }) : null,
      trigger,
      open && typeof document !== "undefined"
        ? react_dom.createPortal(
            react_jsx_runtime.jsx("div", {
              className: "dshfs-hintPanel",
              id,
              role: "tooltip",
              ref: panelRef,
              style: pos ? { left: pos.left + "px", top: pos.top + "px" } : { visibility: "hidden" },
              children: text,
            }),
            document.body
          )
        : null,
    ],
  });
}

// #144：右侧栏「搜索动态」面板。
//
// 正文只渲染内容本身：标签页的标题由 sidebar.right.pane.tab.title 座位画，
// 面板外框（停靠、拆分、关闭）由宿主负责。这里不重复画自己的头部。

export { FreeSearchPanelIcon, Dropdown, hintCardSeq, HintCard };
