// Client module (Image Search tab section); edit here and run `npm run build`.
import { HintCard } from "./components.js";

const IMAGE_ENGINE_SPECS = [
  {
    id: "saucenao",
    name: "SauceNAO",
    link: "https://saucenao.com/user.php",
    tone: "violet",
    badges: ["imageBadgeKey", "imageBadgeAnime"],
    descKey: "imageEngineDescSaucenao",
  },
  {
    id: "iqdb",
    name: "IQDB",
    link: "https://iqdb.org/",
    tone: "violet",
    badges: ["imageBadgeFree", "imageBadgeAnime"],
    descKey: "imageEngineDescIqdb",
  },
  {
    id: "google-vision",
    name: "Google Cloud Vision",
    link: "https://console.cloud.google.com/apis/library/vision.googleapis.com",
    tone: "blue",
    badges: ["imageBadgeKey", "imageBadgeBilling"],
    descKey: "imageEngineDescVision",
  },
  {
    id: "google-lens",
    name: "Google Lens (SerpApi)",
    link: "https://serpapi.com/",
    tone: "emerald",
    badges: ["imageBadgeKey", "imageBadgeNoCard", "imageBadgeUrlOnly"],
    descKey: "imageEngineDescLens",
  },
  {
    id: "deepseek-image",
    name: "DeepSeek Image",
    link: "https://platform.deepseek.com/",
    tone: "blue",
    badges: ["imageBadgeKey", "imageBadgeText", "imageBadgeRegion"],
    descKey: "imageEngineDescDeepseek",
  },
  {
    id: "baidu-shitu",
    name: "Baidu Shitu",
    link: "https://graph.baidu.com/",
    tone: "emerald",
    badges: ["imageBadgeFree"],
    descKey: "imageEngineDescBaidu",
  },
  {
    id: "tracemoe",
    name: "trace.moe",
    link: "https://trace.moe/",
    tone: "teal",
    wide: true,
    badges: ["imageBadgeFree", "imageBadgeExplicit"],
    descKey: "imageEngineDescTracemoe",
  },
];

const BADGE_CLASS = {
  imageBadgeFree: "dshfs-imgPill dshfs-imgPillGreen",
  imageBadgeNoCard: "dshfs-imgPill dshfs-imgPillGreen",
  imageBadgeKey: "dshfs-imgPill dshfs-imgPillAmber",
  imageBadgeBilling: "dshfs-imgPill dshfs-imgPillRose",
  imageBadgeAnime: "dshfs-imgPill dshfs-imgPillViolet",
  imageBadgeText: "dshfs-imgPill dshfs-imgPillBlue",
  imageBadgeRegion: "dshfs-imgPill dshfs-imgPillBlue",
  imageBadgeExplicit: "dshfs-imgPill dshfs-imgPillTeal",
  imageBadgeUrlOnly: "dshfs-imgPill dshfs-imgPillSlate",
};

function renderFlowSteps(steps) {
  const nodes = [];
  steps.forEach((step, idx) => {
    if (idx > 0) {
      nodes.push(react_jsx_runtime.jsx("span", { className: "dshfs-flowArrow", "aria-hidden": "true", children: "→" }, `arrow-${idx}`));
    }
    nodes.push(react_jsx_runtime.jsx("span", { className: "dshfs-flowChip", children: step }, `step-${idx}`));
  });
  return nodes;
}

export function renderImageSearchSection({
  t,
  saucenaoKey,
  setSaucenaoKey,
  googleVisionKey,
  setGoogleVisionKey,
  credConfigured,
  keysConfigured,
  deepseekConfigured,
  serpapiConfigured,
  ready,
  saving,
  markDirty,
  onOpenRouting,
}) {
  const saucenaoConfigured = !!(credConfigured.saucenao || keysConfigured.saucenao);
  const visionConfigured = !!(credConfigured.googleVision || keysConfigured.googleVision);

  const flowRows = [
    { id: "screenshot", label: t.imageFlowScreenshot, cls: "dshfs-flowTag dshfs-flowTagTeal", steps: ["trace.moe (≥85%)", "SauceNAO", "IQDB", "Vision", "DeepSeek", t.imageFlowBaiduShort, "Lens (0)"] },
    { id: "anime", label: t.imageFlowAnime, cls: "dshfs-flowTag dshfs-flowTagViolet", steps: ["SauceNAO", "IQDB", "Vision", "DeepSeek", t.imageFlowBaiduShort, "Lens (0)"] },
    { id: "general", label: t.imageFlowGeneral, cls: "dshfs-flowTag dshfs-flowTagBlue", steps: ["DeepSeek", "Vision", t.imageFlowBaiduShort, "Lens (0)"] },
    { id: "explicit", label: t.imageFlowExplicit, cls: "dshfs-flowTag dshfs-flowTagTeal", steps: ['engine="tracemoe"'] },
  ];

  return react_jsx_runtime.jsxs("div", {
    className: "dshfs-field",
    id: "dshfs-anchor-image",
    "data-dsh-section": "image",
    children: [
      react_jsx_runtime.jsx("div", {
        className: "dshfs-label",
        children: react_jsx_runtime.jsx(HintCard, { text: t.imageHint, children: t.imageTitle }),
      }),
      // Visual auto-routing pipeline
      react_jsx_runtime.jsxs("div", {
        className: "dshfs-imageFlow",
        children: [
          react_jsx_runtime.jsx("div", { className: "dshfs-imageRoutingTitle", children: t.imageRoutingTitle }),
          flowRows.map((row) =>
            react_jsx_runtime.jsxs("div", {
              className: "dshfs-flowRow",
              children: [
                react_jsx_runtime.jsx("span", { className: row.cls, children: row.label }, "tag"),
                react_jsx_runtime.jsx("div", { className: "dshfs-flowChain", children: renderFlowSteps(row.steps) }, "chain"),
              ],
            }, row.id),
          ),
        ],
      }),
      // 2x2 credential cards (2 editable + 2 reused from Routing)
      react_jsx_runtime.jsxs("div", {
        className: "dshfs-imageKeyGrid",
        children: [
          react_jsx_runtime.jsxs("div", {
            className: "dshfs-imageKeyCard",
            children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-imageKeyHead",
                children: [
                  react_jsx_runtime.jsx(HintCard, { text: t.saucenaoKeyHint, children: t.saucenaoKeyLabel }),
                  react_jsx_runtime.jsx("span", {
                    className: saucenaoConfigured ? "dshfs-imgPill dshfs-imgPillGreen" : "dshfs-imgPill dshfs-imgPillSlate",
                    children: saucenaoConfigured ? t.imageKeyConfigured : t.imageKeyMissing,
                  }),
                  react_jsx_runtime.jsx("a", {
                    className: "dshfs-link dshfs-imageKeyLink",
                    href: "https://saucenao.com/user.php",
                    target: "_blank",
                    rel: "noopener noreferrer",
                    children: t.saucenaoGetKey,
                  }),
                ],
              }),
              react_jsx_runtime.jsx("input", {
                className: "dshfs-input",
                type: "password",
                autoComplete: "off",
                spellCheck: false,
                "aria-label": t.saucenaoKeyLabel,
                placeholder: saucenaoConfigured ? "••••••••" : t.saucenaoKeyPlaceholder,
                value: saucenaoKey,
                disabled: !ready || saving,
                onChange: (e) => {
                  setSaucenaoKey(e.target.value);
                  markDirty();
                },
              }),
            ],
          }, "saucenao-key"),
          react_jsx_runtime.jsxs("div", {
            className: "dshfs-imageKeyCard",
            children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-imageKeyHead",
                children: [
                  react_jsx_runtime.jsx(HintCard, { text: t.googleVisionKeyHint, children: t.googleVisionKeyLabel }),
                  react_jsx_runtime.jsx("span", {
                    className: visionConfigured ? "dshfs-imgPill dshfs-imgPillGreen" : "dshfs-imgPill dshfs-imgPillSlate",
                    children: visionConfigured ? t.imageKeyConfigured : t.imageKeyMissing,
                  }),
                  react_jsx_runtime.jsx("a", {
                    className: "dshfs-link dshfs-imageKeyLink",
                    href: "https://console.cloud.google.com/apis/library/vision.googleapis.com",
                    target: "_blank",
                    rel: "noopener noreferrer",
                    children: t.googleVisionGetKey,
                  }),
                ],
              }),
              react_jsx_runtime.jsx("input", {
                className: "dshfs-input",
                type: "password",
                autoComplete: "off",
                spellCheck: false,
                "aria-label": t.googleVisionKeyLabel,
                placeholder: visionConfigured ? "••••••••" : t.googleVisionKeyPlaceholder,
                value: googleVisionKey,
                disabled: !ready || saving,
                onChange: (e) => {
                  setGoogleVisionKey(e.target.value);
                  markDirty();
                },
              }),
            ],
          }, "vision-key"),
          react_jsx_runtime.jsxs("div", {
            className: "dshfs-imageKeyCard dshfs-imageKeyCardReuse",
            children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-imageKeyHead",
                children: [
                  react_jsx_runtime.jsx("span", { className: "dshfs-imageKeyName", children: "DeepSeek Image" }),
                  react_jsx_runtime.jsx("span", {
                    className: deepseekConfigured ? "dshfs-imgPill dshfs-imgPillGreen" : "dshfs-imgPill dshfs-imgPillSlate",
                    children: deepseekConfigured ? t.imageKeyConfigured : t.imageKeyMissing,
                  }),
                  typeof onOpenRouting === "function"
                    ? react_jsx_runtime.jsx("button", {
                        type: "button",
                        className: "dshfs-imageJumpBtn",
                        onClick: () => onOpenRouting("deepseek-tools"),
                        children: t.imageGoRouting,
                      })
                    : null,
                ],
              }),
              react_jsx_runtime.jsx("p", { className: "dshfs-imageKeyNote", children: t.imageDeepseekReuseNote(deepseekConfigured) }),
            ],
          }, "deepseek-reuse"),
          react_jsx_runtime.jsxs("div", {
            className: "dshfs-imageKeyCard dshfs-imageKeyCardReuse",
            children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-imageKeyHead",
                children: [
                  react_jsx_runtime.jsx("span", { className: "dshfs-imageKeyName", children: "Google Lens (SerpApi)" }),
                  react_jsx_runtime.jsx("span", {
                    className: serpapiConfigured ? "dshfs-imgPill dshfs-imgPillGreen" : "dshfs-imgPill dshfs-imgPillSlate",
                    children: serpapiConfigured ? t.imageKeyConfigured : t.imageKeyMissing,
                  }),
                  typeof onOpenRouting === "function"
                    ? react_jsx_runtime.jsx("button", {
                        type: "button",
                        className: "dshfs-imageJumpBtn",
                        onClick: () => onOpenRouting("serpapi"),
                        children: t.imageGoRouting,
                      })
                    : null,
                ],
              }),
              react_jsx_runtime.jsx("p", { className: "dshfs-imageKeyNote", children: t.imageSerpapiReuseNote(serpapiConfigured) }),
            ],
          }, "serpapi-reuse"),
        ],
      }),
      // Balanced 3x2 grid for auto engines + full-width specialty row for trace.moe
      react_jsx_runtime.jsx("div", {
        className: "dshfs-imageGrid",
        children: IMAGE_ENGINE_SPECS.map((spec) =>
          react_jsx_runtime.jsxs("div", {
            className: `dshfs-imageCard dshfs-imageTone-${spec.tone}${spec.wide ? " dshfs-imageCardWide" : ""}`,
            children: [
              react_jsx_runtime.jsxs("div", {
                className: "dshfs-imageCardHead",
                children: [
                  react_jsx_runtime.jsxs("a", {
                    className: "dshfs-imageCardName",
                    href: spec.link,
                    target: "_blank",
                    rel: "noopener noreferrer",
                    children: [
                      spec.name,
                      react_jsx_runtime.jsx("span", { className: "dshfs-imageExtArrow", "aria-hidden": "true", children: "↗" }),
                    ],
                  }),
                  react_jsx_runtime.jsx("span", { className: "dshfs-imageCardId", children: spec.id }),
                ],
              }),
              react_jsx_runtime.jsx("div", {
                className: "dshfs-imageBadges",
                children: spec.badges.map((badgeKey) =>
                  react_jsx_runtime.jsx(
                    "span",
                    {
                      className: BADGE_CLASS[badgeKey] || "dshfs-imgPill",
                      children: t[badgeKey],
                    },
                    badgeKey,
                  ),
                ),
              }),
              react_jsx_runtime.jsx("p", { className: "dshfs-imageDesc", children: t[spec.descKey] }),
            ],
          }, spec.id),
        ),
      }),
    ],
  });
}
