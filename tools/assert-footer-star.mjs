// 底栏与 Star 条必须是一个贴底的整体。
// 起因：Star 条曾是 .dshfs-footer 的兄弟节点，footer 自己是 position:sticky bottom:0，
// 页面往下滚时 footer 钉住、Star 条却随内容滚走，卡片底部露出一截空白。
// 现在 Star 条是 footer 的子节点，并撑满一行宽度，所以钉住的是两者。
import assert from "node:assert/strict";
import fs from "node:fs";

const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const rule = (selector) => {
  const at = client.indexOf(selector + "{");
  if (at < 0) return "";
  return client.slice(at, client.indexOf("}", at) + 1);
};

// 从 start 处的 "{" 起做括号配对，跳过字符串字面量，返回配对 "}" 的下标。
// 直接看缩进不靠谱：这个文件是构建产物，缩进本身就不整齐。
const matchingBrace = (start) => {
  let depth = 0;
  for (let i = start; i < client.length; i++) {
    const ch = client[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; i < client.length && client[i] !== ch; i++) {
        if (client[i] === "\\") i++;
      }
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  return -1;
};

const footerAt = client.indexOf(`className: "dshfs-footer"`);
const starAt = client.indexOf(`className: "dshfs-star"`);

check("the sticky bottom bar stays pinned in standalone and embedded page modes", () => {
  const footer = rule(".dshfs-footer");
  assert.ok(footer, ".dshfs-footer rule missing");
  // 独立页和插件详情页（plugins.row.config / plugins.bundle.config）都渲染 dshfs-pageMode，
  // 两处都需要保存栏常驻，所以 sticky 留在基础规则上。
  assert.match(footer, /position:sticky/);
  assert.match(footer, /bottom:var\(--dshfs-footer-bottom-offset,0\)/);
  assert.match(
    rule(".dshfs-card.dshfs-pageMode"),
    /margin-bottom:var\(--dshfs-card-bottom-offset,0\)/,
    "embedded page-mode cards must cancel the host bottom padding at the sticky footer edge",
  );
});

check("embedded host bottom padding is cancelled so the footer reaches the viewport bottom", () => {
  // Host plugin detail page scrolls in .pageBody with padding-bottom:48px; sticky bottom:0
  // would stop 48px above the viewport bottom.
  assert.match(client, /--dshfs-footer-bottom-offset/);
  assert.match(client, /const scrollerStyle = window\.getComputedStyle\(scroller\)/);
  assert.match(client, /scrollerStyle\.paddingBottom/);
  assert.match(client, /footer\.style\.setProperty\("--dshfs-footer-bottom-offset"/);
  assert.match(client, /--dshfs-page-min-height/);
  assert.match(client, /card\?\.style\.setProperty\("--dshfs-page-min-height"/);
  assert.match(client, /ref: footerRef/);
});

check("the page-mode card stretches to fill the viewport so the footer sits at the bottom even with short content", () => {
  const pageRule = rule(".dshfs-page:has(>.dshfs-pageMode)");
  assert.match(pageRule, /display:flex/);
  assert.match(pageRule, /flex-direction:column/);
  assert.match(rule(".dshfs-page>.dshfs-pageMode"), /flex:1 0 auto/);
  assert.match(rule(".dshfs-card.dshfs-pageMode"), /display:flex/);
  assert.match(rule(".dshfs-card.dshfs-pageMode"), /flex-direction:column/);
  assert.match(rule(".dshfs-pageMode .dshfs-body"), /flex:1 0 auto/);
  assert.match(rule(".dshfs-pageMode .dshfs-footer"), /margin-top:auto/);
});

check("the star prompt renders inside the footer, not beside it", () => {
  assert.ok(footerAt > 0, "footer markup missing");
  assert.ok(starAt > 0, "star markup missing");
  // footer 的 props 对象起点：className 前面那个 "{"
  const propsAt = client.lastIndexOf("{", footerAt);
  assert.ok(propsAt > 0, "footer props object missing");
  const propsEnd = matchingBrace(propsAt);
  assert.ok(propsEnd > 0, "footer props object is not closed");
  // 兄弟节点会让 Star 条脱离 sticky 的 footer，滚到底就露白。
  assert.ok(
    starAt > footerAt && starAt < propsEnd,
    "the star bar must be a child of .dshfs-footer, otherwise it scrolls away from the sticky bar",
  );
});

check("the star prompt takes a full row of the footer", () => {
  const star = rule(".dshfs-star");
  assert.ok(star, ".dshfs-star rule missing");
  // footer 是 flex-wrap 容器：不撑满整行就会和左侧版本号挤在同一行。
  assert.match(star, /width:100%/, "the star bar must own its row");
  assert.match(star, /box-sizing:border-box/, "a 100% width bar must not overflow on padding");
});

check("the mobile block still overrides the star layout", () => {
  const mobileStart = client.indexOf("@media (max-width: 560px){");
  const mobileEnd = client.indexOf("@media (max-width: 560px) and (prefers-color-scheme: dark){", mobileStart);
  const mobileBlock = client.slice(mobileStart, mobileEnd);
  assert.match(mobileBlock, /\.dshfs-star\{align-items:flex-start\}/);
  assert.match(mobileBlock, /\.dshfs-starCta\{margin-left:0;flex-basis:100%/);
  assert.equal(/!important/.test(mobileBlock), false, "no !important may creep into the mobile block");
});

// 第二起因：footer 用 margin-bottom:-20px 去抵消 .dshfs-body 的 20px 底部内边距，
// 但负外边距会把 sticky 盒从滚动容器底边往上抬，滚动内容就从底下那条缝里露出来。
// 页模式必须改成「内边距归零 + 外边距归零」，让底栏正好压在卡片底边上。
check("the page-mode footer is not lifted off the scroll container's edge", () => {
  const footer = rule(".dshfs-footer");
  assert.match(footer, /position:sticky/);
  assert.match(footer, /margin:4px -20px -20px/, "base rule still cancels the body padding with a negative margin");
  assert.match(
    rule(".dshfs-pageMode .dshfs-footer"),
    /margin-bottom:0/,
    "page mode must zero the footer's negative bottom margin, otherwise a gap opens below it",
  );
});

check("the page-mode padding chain ends at the card edge", () => {
  assert.match(rule(".dshfs-pageMode .dshfs-body"), /padding-bottom:0/);
  assert.match(rule(".dshfs-page:has(>.dshfs-pageMode)"), /padding-bottom:0/);
  assert.match(rule(".dshfs-page>.dshfs-pageMode"), /margin-bottom:0/);
});

console.log(`OK: ${checks} footer star checks passed`);
