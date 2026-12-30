// Reusable in-app confirmation modal matching DSH's native rounded modal style.
// Replaces all native browser confirm dialogs across the plugin UI.

function CloseIcon() {
  return react_jsx_runtime.jsx("svg", {
    width: 16,
    height: 16,
    viewBox: "0 0 16 16",
    fill: "none",
    "aria-hidden": "true",
    children: react_jsx_runtime.jsx("path", {
      d: "M4 4L12 12M12 4L4 12",
      stroke: "currentColor",
      strokeWidth: "1.5",
      strokeLinecap: "round",
    }),
  });
}

function ConfirmDialog({ title = "", message = "", confirmText = "OK", cancelText = "Cancel", tone = "primary", onConfirm, onCancel }) {
  const okBtnRef = react.useRef(null);

  react.useEffect(() => {
    const el = okBtnRef.current;
    if (el && typeof el.focus === "function") el.focus({ preventScroll: true });
    if (typeof document === "undefined") return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel]);

  const titleId = "dshfs-confirm-title";
  const bodyId = "dshfs-confirm-body";
  const modal = react_jsx_runtime.jsx("div", {
    className: "dshfs-confirmBackdrop",
    role: "presentation",
    onClick: (event) => {
      if (event.target === event.currentTarget) onCancel();
    },
    children: react_jsx_runtime.jsxs("div", {
      className: "dshfs-confirmCard",
      role: "dialog",
      "aria-modal": "true",
      ...(title ? { "aria-labelledby": titleId } : {}),
      "aria-describedby": bodyId,
      onClick: (event) => event.stopPropagation(),
      children: [
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-confirmHead",
          children: [
            react_jsx_runtime.jsx("h3", {
              id: titleId,
              className: "dshfs-confirmTitle",
              children: title,
            }),
            react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dshfs-confirmClose",
              "aria-label": cancelText,
              onClick: onCancel,
              children: react_jsx_runtime.jsx(CloseIcon, {}),
            }),
          ],
        }),
        react_jsx_runtime.jsx("p", {
          id: bodyId,
          className: "dshfs-confirmBody",
          children: message,
        }),
        react_jsx_runtime.jsxs("div", {
          className: "dshfs-confirmActions",
          children: [
            react_jsx_runtime.jsx("button", {
              type: "button",
              className: "dshfs-confirmBtn dshfs-confirmCancel",
              onClick: onCancel,
              children: cancelText,
            }),
            react_jsx_runtime.jsx("button", {
              ref: okBtnRef,
              type: "button",
              className: "dshfs-confirmBtn " + (tone === "danger" ? "dshfs-confirmDanger" : "dshfs-confirmPrimary"),
              onClick: onConfirm,
              children: confirmText,
            }),
          ],
        }),
      ],
    }),
  });

  if (typeof document !== "undefined" && typeof react_dom?.createPortal === "function") {
    return react_dom.createPortal(modal, document.body);
  }
  return modal;
}

function useConfirmDialog() {
  const [state, setState] = react.useState(null);
  const resolverRef = react.useRef(null);

  react.useEffect(() => () => {
    if (resolverRef.current) {
      const resolve = resolverRef.current;
      resolverRef.current = null;
      resolve(false);
    }
  }, []);

  const finish = react.useCallback((accepted) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setState(null);
    if (resolve) resolve(accepted === true);
  }, []);

  const confirm = react.useCallback((options) => new Promise((resolve) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    const opts = typeof options === "string" ? { message: options } : (options ?? {});
    setState({
      title: String(opts.title ?? ""),
      message: String(opts.message ?? ""),
      confirmText: String(opts.confirmText ?? "OK"),
      cancelText: String(opts.cancelText ?? "Cancel"),
      tone: opts.tone === "danger" ? "danger" : "primary",
    });
    resolverRef.current = resolve;
  }), []);

  const onConfirm = react.useCallback(() => finish(true), [finish]);
  const onCancel = react.useCallback(() => finish(false), [finish]);

  const dialog = state
    ? react_jsx_runtime.jsx(ConfirmDialog, { ...state, onConfirm, onCancel })
    : null;

  return { confirm, dialog };
}

export { ConfirmDialog, useConfirmDialog };
