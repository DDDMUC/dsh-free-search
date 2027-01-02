// Right-sidebar "Quota" tab: read-only account/usage lookups for a few providers.
import { bridgeQuota, bridgeCredentialsSet } from "./bridge.js";
import { el } from "./activity_shared.js";
import { ENGINE_COST_GROUPS, engineCostGroup } from "./catalog.js";
import { QUOTA_PROVIDERS as QUOTA_PROVIDER_META } from "../../lib/quota_providers.js";

const fmtValue = (value, unit) => {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (unit === "usd") return "$" + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString(undefined, { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 0 });
};

const unitLabel = (unit, t) => (unit === "usd" ? t.quotaUnitUsd : unit === "searches" ? t.quotaUnitSearches : t.quotaUnitCredits);
const quotaCostGroup = (entry) =>
  ENGINE_COST_GROUPS.find((group) => group.id === entry?.cost) ?? engineCostGroup(entry?.id) ?? null;
const quotaCostLabel = (entry, locale) => {
  const group = quotaCostGroup(entry);
  if (!group) return "";
  const lang = locale === "zh" ? "zh" : locale === "ru" ? "ru" : "en";
  return group.label?.[lang] ?? group.label?.en ?? "";
};
const safeLink = (value) => (typeof value === "string" && /^https?:\/\//i.test(value) ? value : "");

function QuotaCard({ entry, t, locale, onSaved, compact }) {
  const [draft, setDraft] = react.useState("");
  const [secondaryDraft, setSecondaryDraft] = react.useState("");
  const [saving, setSaving] = react.useState(false);
  const [saveError, setSaveError] = react.useState("");
  const ok = entry?.status === "ok";
  const loadingCard = entry?.status === "loading";
  const costGroup = quotaCostGroup(entry);
  const costText = quotaCostLabel(entry, locale);
  const link = safeLink(entry?.link);
  const metaEntry = QUOTA_PROVIDER_META.find((item) => item.id === entry?.id);
  const field = typeof entry?.field === "string" ? entry.field : (metaEntry?.field ?? "");
  const secondaryField = typeof entry?.secondaryField === "string" ? entry.secondaryField : (metaEntry?.secondaryField ?? "");
  const configured = entry?.status === "ok" || entry?.status === "error";
  const canSave = field && draft.trim() !== "" && (!secondaryField || secondaryDraft.trim() !== "");
  const saveKey = async () => {
    const value = draft.trim();
    const secondaryValue = secondaryDraft.trim();
    if (!canSave || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const result = await bridgeCredentialsSet(field, value);
      if (!result?.ok) {
        const detail = String(result?.message ?? "").trim();
        setSaveError(detail ? `${t.quotaKeySaveFailed}: ${detail}` : t.quotaKeySaveFailed);
        return;
      }
      if (secondaryField) {
        const result2 = await bridgeCredentialsSet(secondaryField, secondaryValue);
        if (!result2?.ok) {
          const detail = String(result2?.message ?? "").trim();
          setSaveError(detail ? `${t.quotaKeySaveFailed}: ${detail}` : t.quotaKeySaveFailed);
          return;
        }
      }
      setDraft("");
      setSecondaryDraft("");
      if (typeof onSaved === "function") onSaved();
    } catch (error) {
      const detail = String(error?.message ?? error ?? "").trim();
      setSaveError(detail ? `${t.quotaKeySaveFailed}: ${detail}` : t.quotaKeySaveFailed);
    } finally {
      setSaving(false);
    }
  };
  const unit = ok ? unitLabel(entry.unit, t) : "";
  const limitText = ok && entry.limit !== null && entry.limit !== undefined
    ? ` / ${fmtValue(entry.limit, entry.unit)}${entry.unit === "usd" ? "" : ` ${unit}`}`
    : (ok && entry.unit !== "usd" ? ` ${unit}` : "");
  const ratio = ok && Number.isFinite(Number(entry.limit)) && Number(entry.limit) > 0 && Number.isFinite(Number(entry.remaining))
    ? Math.max(0, Math.min(100, (Number(entry.remaining) / Number(entry.limit)) * 100))
    : null;
  const meta = [];
  if (ok && entry.used !== null && entry.used !== undefined) meta.push(`${t.quotaUsed} ${fmtValue(entry.used, entry.unit)}`);
  if (ok && entry.resetAt) meta.push(`${t.quotaReset} ${String(entry.resetAt).slice(0, 10)}`);
  if (ok && entry.plan) meta.push(String(entry.plan));
  if (ok && entry.detail) meta.push(String(entry.detail));
  const compactError = [
    entry?.status === "error" ? String(entry?.error ?? t.quotaError) : "",
    saveError,
  ].filter(Boolean).join(" · ");
  const compactValueTitle = [
    ok ? `${fmtValue(entry.remaining, entry.unit)}${limitText}` : "",
    ...meta,
  ].filter(Boolean).join(" · ");
  return el("div", {
    className: "dsfs-quota-card dsfs-quota-" + String(entry?.status ?? "error") + (compact && compactError ? " dsfs-quota-hasError" : ""),
    title: compact && compactError ? compactError : undefined,
    children: [
      el("div", {
        className: "dsfs-quota-cardHead",
        children: [
          el("div", {
            className: "dsfs-quota-nameWrap",
            children: [
              el("span", { className: "dsfs-quota-name", children: String(entry?.label ?? entry?.id ?? "?") }),
              costText
                ? el("span", {
                    className: "dsfs-quota-tag",
                    children: [
                      el("span", { className: "dsfs-quota-tagDot", style: { background: costGroup?.color ?? "#8e8e93" } }, "dot"),
                      el("span", { children: costText }, "text"),
                    ],
                  })
                : null,
              compact && ok
                ? el("strong", {
                    className: "dsfs-quota-inlineValue",
                    title: compactValueTitle,
                    children: fmtValue(entry.remaining, entry.unit),
                  })
                : null,
            ],
          }),
          el("div", {
            className: "dsfs-quota-headRight",
            children: [
              !ok
                ? el("span", {
                    className: "dsfs-quota-status",
                    children: loadingCard
                      ? t.quotaRefreshing
                      : entry?.status === "unconfigured" ? t.quotaUnconfigured : t.quotaError,
                  })
                : null,
              link
                ? el("a", {
                    className: "dsfs-quota-link",
                    href: link,
                    target: "_blank",
                    rel: "noopener noreferrer",
                    title: `${entry?.label ?? entry?.id ?? ""} · ${t.quotaConsole}`,
                    children: `${t.quotaConsole} ↗`,
                  })
                : null,
            ],
          }),
        ],
      }),
      loadingCard && !compact
        ? el("div", {
            className: "dsfs-quota-skeletonWrap",
            children: [
              el("span", { className: "dsfs-quota-skeleton" }),
              el("span", { className: "dsfs-quota-skeleton dsfs-quota-skeletonShort" }),
            ],
          })
        : null,
      ok && !compact
        ? el("div", {
            className: "dsfs-quota-main",
            children: [
              el("strong", { className: "dsfs-quota-value", children: fmtValue(entry.remaining, entry.unit) }),
              limitText ? el("span", { className: "dsfs-quota-limit", children: limitText }) : null,
            ],
          })
        : null,
      ratio !== null && !compact
        ? el("div", {
            className: "dsfs-quota-bar",
            children: el("span", {
              className: "dsfs-quota-fill" + (ratio <= 15 ? " is-low" : ""),
              style: { width: ratio + "%" },
            }),
          })
        : null,
      meta.length > 0 && !compact
        ? el("div", { className: "dsfs-quota-meta", children: meta.join(" · ") })
        : null,
      !ok && entry?.status === "error" && !compact
        ? el("p", { className: "dsfs-quota-error", children: String(entry?.error ?? t.quotaError) })
        : null,
      field
        ? el("div", {
            className: "dsfs-quota-keyRow",
            children: [
              el("input", {
                type: secondaryField ? "text" : "password",
                className: "dsfs-quota-keyInput",
                value: draft,
                placeholder: secondaryField
                  ? (configured ? "Client ID ✓" : "Client ID")
                  : (configured ? t.quotaKeyReplacePlaceholder : t.quotaKeyPlaceholder),
                "aria-label": secondaryField
                  ? `${entry?.label ?? entry?.id ?? ""} Client ID`
                  : `${entry?.label ?? entry?.id ?? ""} API Key`,
                autoComplete: "off",
                spellCheck: false,
                disabled: saving,
                onChange: (event) => {
                  setDraft(String(event?.target?.value ?? ""));
                  if (saveError) setSaveError("");
                },
                onKeyDown: (event) => {
                  if (event?.key === "Enter") {
                    event.preventDefault?.();
                    saveKey();
                  }
                },
              }),
              secondaryField
                ? el("input", {
                    type: "password",
                    className: "dsfs-quota-keyInput",
                    value: secondaryDraft,
                    placeholder: configured ? "Client Secret ✓" : "Client Secret",
                    "aria-label": `${entry?.label ?? entry?.id ?? ""} Client Secret`,
                    autoComplete: "off",
                    spellCheck: false,
                    disabled: saving,
                    onChange: (event) => {
                      setSecondaryDraft(String(event?.target?.value ?? ""));
                      if (saveError) setSaveError("");
                    },
                    onKeyDown: (event) => {
                      if (event?.key === "Enter") {
                        event.preventDefault?.();
                        saveKey();
                      }
                    },
                  })
                : null,
              el("button", {
                type: "button",
                className: "dsfs-quota-keySave",
                disabled: saving || !canSave,
                onClick: saveKey,
                children: saving ? t.quotaSavingKey : t.quotaSaveKey,
              }),
            ],
          })
        : null,
      saveError && !compact ? el("p", { className: "dsfs-quota-error", children: saveError }) : null,
    ],
  }, entry?.id);
}

const quotaPlaceholders = () =>
  QUOTA_PROVIDER_META.map((provider) => ({
    id: provider.id,
    label: provider.label,
    status: "loading",
    field: provider.field,
    ...(provider.secondaryField ? { secondaryField: provider.secondaryField } : {}),
    cost: provider.cost,
    link: provider.link,
  }));

function QuotaView({ t, className, locale, compact }) {
  const [engines, setEngines] = react.useState(quotaPlaceholders);
  const [checkedAt, setCheckedAt] = react.useState("");
  const [loading, setLoading] = react.useState(true);
  const [error, setError] = react.useState("");
  const aliveRef = react.useRef(true);
  const seqRef = react.useRef(0);

  const load = (force) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError("");
    let pending = QUOTA_PROVIDER_META.length;
    const settle = () => {
      pending -= 1;
      if (pending <= 0 && aliveRef.current && seq === seqRef.current) setLoading(false);
    };
    const markEntry = (id, update) => {
      setEngines((prev) => prev.map((item) => (item.id === id ? { ...item, ...update } : item)));
    };
    if (pending === 0) {
      setLoading(false);
      return;
    }
    for (const meta of QUOTA_PROVIDER_META) {
      bridgeQuota({ force, provider: meta.id })
        .then((result) => {
          if (!aliveRef.current || seq !== seqRef.current) return;
          if (!result?.ok) {
            markEntry(meta.id, { status: "error", error: String(result?.message ?? t.quotaError) });
            return;
          }
          const list = Array.isArray(result.value?.engines) ? result.value.engines : [];
          const entry = list.find((item) => item?.id === meta.id) ?? list[0];
          if (!entry) {
            markEntry(meta.id, { status: "error", error: t.quotaError });
            return;
          }
          setEngines((prev) => prev.map((item) => (item.id === meta.id ? {
            ...entry,
            field: entry.field ?? meta.field,
            ...(meta.secondaryField ? { secondaryField: entry.secondaryField ?? meta.secondaryField } : {}),
          } : item)));
          if (result.value?.checkedAt) setCheckedAt(String(result.value.checkedAt));
        })
        .catch((err) => {
          if (aliveRef.current && seq === seqRef.current) {
            markEntry(meta.id, { status: "error", error: String(err?.message ?? err ?? t.quotaError) });
          }
        })
        .finally(settle);
    }
  };

  react.useEffect(() => {
    aliveRef.current = true;
    load(false);
    return () => { aliveRef.current = false; };
  }, []);

  const updated = String(checkedAt ?? "");
  let updatedText = "";
  if (updated) {
    const date = new Date(updated);
    updatedText = Number.isNaN(date.getTime()) ? updated.slice(11, 19) : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
  return el("div", {
    className: "dsfs-act-scroll dsfs-quota" + (className ? " " + className : ""),
    children: [
      el("div", {
        className: "dsfs-quota-head",
        children: [
          el("span", { className: "dsfs-quota-title", children: t.tabQuota }),
          el("button", {
            type: "button",
            className: "dsfs-act-ghost",
            disabled: loading,
            onClick: () => load(true),
            children: loading ? t.quotaRefreshing : t.quotaRefresh,
          }),
        ],
      }),
      error ? el("p", { className: "dsfs-quota-error", children: error }) : null,
      el("div", {
        className: "dsfs-quota-grid",
        children: engines.map((entry) => el(QuotaCard, { entry, t, locale, compact, onSaved: () => load(true) }, entry?.id)),
      }),
      updatedText ? el("p", { className: "dsfs-quota-updated", children: t.quotaUpdated.replace("{t}", updatedText) }) : null,
    ],
  });
}

export { QuotaView };
