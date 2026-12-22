// The in-page rail follows dsh-url-router's panel-sections contract v1:
//   data-dsh-panel-section = <id>   exactly one element (the page root) = the current section
//   data-dsh-section       = <id>   on every section container (scroll target)
//   <a data-dsh-section="<id>" href="#/panel/dsh-free-search/<id>">  the rail entry
// Section ids are stable and language independent; the count is not fixed (9 today).
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8");
const pkg = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));

const IDS = ["engines", "data", "fallback", "pools", "behavior", "fetch", "performance", "prompt", "extensions"];

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

check("the card root publishes exactly one current-section attribute", () => {
  assert.equal((client.match(/"data-dsh-panel-section": railActive,/g) || []).length, 1);
  assert.match(client, /"data-dsh-panel-section": railActive,/);
});

check("the section ids are exactly the rail entries, in rail order", () => {
  const ids = [...client.matchAll(/\{ id: "([a-z0-9-]+)", anchor: "dshfs-anchor-[a-z0-9-]+" \}/g)].map((m) => m[1]);
  assert.deepEqual(ids, IDS);
});

check("every section container carries its own data-dsh-section", () => {
  for (const id of IDS.filter((value) => value !== "pools")) {
    const pattern = new RegExp(`"data-dsh-section": "${id}",`);
    assert.match(client, pattern, `section container missing for ${id}`);
  }
  // the two pool fields share the pools section (the second one passes undefined)
  assert.match(client, /"data-dsh-section": poolKey === "zh" \? "pools" : undefined,/);
});

check("rail entries have independent links that do not open the plugin row page", () => {
  assert.match(client, /href: `#\/panel\/dsh-free-search\/\$\{item\.id\}`/);
  assert.equal(client.includes("href: `#/panel/plugins/dsh-free-search/${item.id}`"), false);
  assert.equal(client.includes("PAGE_HASH"), false);
  assert.match(client, /"data-dsh-section": item\.id,/);
  assert.equal((client.match(/react_jsx_runtime\.jsx\("a", \{\r?\n\s+className: "dshfs-railItem"/g) || []).length, 1);
  assert.equal(pkg.name, "dsh-free-search");
});

check("a pasted section URL scrolls there, and the page never writes the URL", () => {
  assert.match(client, /parts\[0\] === "panel" && parts\[1\] === "dsh-free-search"\) return parts\[2\]/);
  assert.match(client, /window\.addEventListener\("hashchange", apply\)/);
  assert.equal(client.includes("location.hash ="), false);
  assert.equal(client.includes("history.pushState"), false);
  assert.equal(client.includes("history.replaceState"), false);
});

check("the sidebar label follows the DSH locale", () => {
  assert.match(client, /const PANEL_LABELS = \{/);
  assert.match(client, /ja: "無料検索"/);
  assert.match(client, /localeFace\?\.getSnapshot\?\.\(\) \?\? localeFace\?\.getLocale\?\.\(\)/);
  assert.match(client, /localeId\(snapshot\?\.active\)/);
});

check("current section is the one being read, not a guess at the last one", () => {
  // 81761e4: "at the bottom" only counts when the container can actually scroll
  assert.match(client, /scroller\.scrollHeight > scroller\.clientHeight \+ 8/);
  assert.match(client, /document\.documentElement\.scrollHeight > window\.innerHeight \+ 8/);
});

check("the page never writes the URL and reads no extra bridge route", () => {
  assert.equal(client.includes("location.hash ="), false);
  assert.equal(client.includes("bridgePromptPreview"), false);
});

// The rail is position:fixed and is placed by measuring the page. Measuring the
// window is wrong: opening the session activity panel changes the page width
// without changing the window, so the rail kept its old offset and sat on top of
// the content (reported from the panel opened out of the right-hand sidebar).
const railPlaceBlock = () => {
  // 文件里有两个 place；这一段是引用 railRef 的那个。
  const anchor = client.indexOf("const rail = railRef.current;");
  assert.ok(anchor > 0, "the rail placement function is missing");
  const start = client.lastIndexOf("const place = () => {", anchor);
  assert.ok(start > 0, "no placement function before the rail lookup");
  const end = client.indexOf("}, [open, state.status]);", start);
  assert.ok(end > start, "the placement function has no closing marker");
  return client.slice(start, end);
};

check("the rail is placed from the page gutter, not from the window width", () => {
  const block = railPlaceBlock();

  // 必须找到页面容器，并按它的 padding-right 算留白。
  assert.ok(block.includes('closest(".dshfs-page")'), "the page container is the reference");
  assert.ok(block.includes("getComputedStyle(page).paddingRight"), "the gutter comes from the page's padding");
  assert.equal(
    block.includes("window.innerWidth - body.getBoundingClientRect().right"),
    false,
    "the window width must not decide the offset",
  );
});

check("the rail re-places when the page is resized, not only on window resize", () => {
  const block = railPlaceBlock();

  // 右侧栏开关不触发 window.resize，必须观察页面容器本身。
  assert.match(block, /new ResizeObserver\(/, "a ResizeObserver follows the page container");
  assert.match(block, /observer\.observe\(page\)/, "and it watches the page, not the window");
  assert.match(block, /observer\?\.disconnect\(\)/, "it is disconnected on teardown");
});

check("the rail hides instead of overlapping when there is no gutter", () => {
  const block = railPlaceBlock();

  // 没有留白（卡片模式）和留白太窄（窄屏）时都必须收起。曾经在卡片模式下
  // 直接 return，display 保留着上一次的 flex，导航就留在了屏幕上。
  const hides = block.match(/rail\.style\.display = "none"/g) ?? [];
  assert.ok(hides.length >= 2, "both the card mode and the narrow gutter hide the rail");
  assert.match(block, /gutter < \d+/, "a narrow gutter is detected from the measured value");
});

check("section jumps use a short rAF animation instead of browser smooth scroll", () => {
  assert.equal(client.includes('behavior: "smooth"'), false, "long-distance smooth scroll feels laggy");
  assert.match(client, /const scrollToSection = \(section, id = "", align = "start"\) => \{/);
  assert.match(client, /requestAnimationFrame\(step\)/);
  assert.match(client, /Math\.min\(320, Math\.max\(160/);
  assert.match(client, /prefers-reduced-motion: reduce/);
  assert.match(client, /scrollJumpRef\.current = \{ until: 0 \}/);
  assert.match(client, /navIntentRef\.current = \{ id, until: Date\.now\(\) \+ 900 \}/);
});

console.log(`OK: ${checks} rail-section checks passed`);