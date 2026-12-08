// 徽章是 CI 生成后推到 gh-pages 的，不是提交进仓库的静态文件。
// 这里钉住渲染规则和落点：分数照抄、颜色跟 badge 走、缺字段不许画成满分、
// README 引用的必须是那条分支。
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderBadge } from "./dshq-badge.mjs";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("a clean report keeps its score and turns green", () => {
  const svg = renderBadge({ score: 99, badge: "clean" });
  assert.match(svg, />dshq 99</);
  assert.match(svg, />clean</);
  assert.match(svg, /fill="#12B76A"/);
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.trimEnd().endsWith("</svg>"));
});

check("warn and broken get their own colours, not green", () => {
  assert.match(renderBadge({ score: 80, badge: "warn" }), /fill="#F79009"/);
  assert.match(renderBadge({ score: 10, badge: "broken" }), /fill="#F04438"/);
});

check("a missing score is said out loud, not rendered as zero", () => {
  // 写死一枚 SVG 的老写法永远显示当初那个数；这里必须承认不知道。
  const svg = renderBadge({ badge: "clean" });
  assert.match(svg, />no score</);
  assert.doesNotMatch(svg, />dshq 0</);
  const empty = renderBadge({});
  assert.match(empty, />no score</);
  assert.match(empty, /fill="#98A2B3"/, "unknown badge is neutral grey");
  assert.match(empty, />unknown</);
});

check("a hostile report cannot inject markup", () => {
  const svg = renderBadge({ score: '"><script>alert(1)</script>', badge: '<svg onload="x">' });
  assert.doesNotMatch(svg, /<script/);
  assert.doesNotMatch(svg, /onload/);
  assert.doesNotMatch(svg, /"><svg/);
});

check("the badge lives on gh-pages and out of the header block", () => {
  const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(
    readme,
    /!\[[^\]]*\]\(https:\/\/raw\.githubusercontent\.com\/[^)\s]+\/gh-pages\/dshq\.svg\)/,
    "the badge must come from the gh-pages branch",
  );
  assert.doesNotMatch(readme, /\.dshq\/badge\.svg/, "no committed badge file");
  // 紧贴自家 CI 徽章会让人以为它代表构建状态；它评的是别的东西。
  const header = readme.slice(0, readme.indexOf("**DeepSeek Harness"));
  assert.doesNotMatch(header, /dshq/, "the badge must not sit in the header block");
});

console.log(`OK: ${checks} dshq badge checks passed`);
