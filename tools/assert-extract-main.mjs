// #204：可选的正文抽取层。
//
// 目标是把导航 / 侧栏 / 页脚 / 评论从「交给宿主的 HTML」里拿掉，省下的 token 很实在。
// 但抽取是启发式：抽不出来、抽错了，都必须回退到原页面 —— 这一层永远不能比现状更差。
//
// 这里钉三组东西：
//   1. 结构正确：嵌套标签不会漏删或留下残标签（正则实现会，见 issue 里的补丁）
//   2. 选择正确：article / main / body 的回退顺序，以及噪声容器包着正文时不误删
//   3. 接线正确：默认 off、T1 与 T1.5 两个返回点都走同一个开关、UI 能往返
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const { extractMainHtml } = await import(new URL("lib/html_extract.js", root));
const provider = fs.readFileSync(new URL("lib/fetch_provider.js", root), "utf8").replace(/\r\n/g, "\n");
const index = fs.readFileSync(new URL("lib/index.js", root), "utf8").replace(/\r\n/g, "\n");
const client = fs.readFileSync(new URL("lib/client.js", root), "utf8").replace(/\r\n/g, "\n");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const body = "正文内容 ".repeat(80);

check("nested navigation is removed without leaving stray tags", () => {
  const html = `<body><div class="navbar"><div class="inner">N1</div><div>N2</div></div><div class="post"><p>${body}</p></div></body>`;
  const out = extractMainHtml(html);
  assert.ok(!out.includes("N1") && !out.includes("N2"), "both levels of nav text are gone");
  assert.equal((out.match(/<div\b/g) ?? []).length, (out.match(/<\/div>/g) ?? []).length, "tags stay balanced");
});

check("a noise-classed wrapper that holds the article is not thrown away", () => {
  // <div class="nav-wrapper"> 是常见写法。只按 class 删，会把正文一起删掉。
  const html = `<body><div class="nav-wrapper"><nav>LINKS</nav><article><h1>标题</h1><p>${body}</p></article></div></body>`;
  const out = extractMainHtml(html);
  assert.ok(out.includes("标题"), "the article survives");
  assert.ok(out.includes("正文内容"));
  assert.ok(!out.includes("LINKS"), "the nav inside it is still removed");
});

check("article and main beat the surrounding chrome", () => {
  const html = `<body><main><h1>Main</h1><p>${body}</p></main><div class="sidebar">SIDE</div></body>`;
  const out = extractMainHtml(html);
  assert.ok(out.includes("Main"));
  assert.ok(!out.includes("SIDE"));
});

check("with no article or main it falls back to the body", () => {
  const html = `<body><div class="content"><h1>Post</h1><p>${body}</p></div><div class="comments">COMMENT</div></body>`;
  const out = extractMainHtml(html);
  assert.ok(out.includes("Post"));
  assert.ok(!out.includes("COMMENT"));
});

check("short pages return null so the caller keeps the original", () => {
  assert.equal(extractMainHtml("<html><body><p>short</p></body></html>"), null);
  assert.equal(extractMainHtml(""), null);
  assert.equal(extractMainHtml(null), null);
});

check("code blocks and tables survive", () => {
  const html = `<body><article><p>${body}</p><pre><code>const x = 1;</code></pre><table><tr><td>CELL</td></tr></table></article></body>`;
  const out = extractMainHtml(html);
  assert.ok(out.includes("const x = 1;"));
  assert.ok(out.includes("CELL"));
});

check("unclosed tags do not throw", () => {
  const out = extractMainHtml(`<body><div class="post"><p>${body}<div><span>tail`);
  assert.equal(typeof out, "string");
  assert.ok(out.includes("正文内容"));
});

check("comments and doctype are dropped", () => {
  const out = extractMainHtml(`<!doctype html><!-- COMMENT --><body><article><p>${body}</p></article></body>`);
  assert.ok(!out.includes("COMMENT"));
});

check("a word merely containing a noise token is not treated as noise", () => {
  // "conversation" 含 "nav" 的子串；按子串匹配会误删整块正文。
  const out = extractMainHtml(`<body><div class="conversation"><p>${body}</p></div></body>`);
  assert.ok(out !== null && out.includes("正文内容"));
});

check("plain nav / aside / footer tags are dropped without a noise class", () => {
  // 很多页面直接写 <nav>，没有 class。只按 class 删会漏掉它们。
  const html = `<body><nav>NAVLINKS</nav><aside>SIDEBAR</aside><footer>FOOTER</footer><div class="content"><p>${body}</p></div></body>`;
  const out = extractMainHtml(html);
  assert.ok(!out.includes("NAVLINKS"), "nav");
  assert.ok(!out.includes("SIDEBAR"), "aside");
  assert.ok(!out.includes("FOOTER"), "footer");
  assert.ok(out.includes("正文内容"));
});

check("the provider gates extraction behind the mode switch at both return points", () => {
  assert.match(index, /extract: z\.string\(\)\.default\("off"\)\.volatile\(\)/, "default off");
  assert.match(index, /extract: \(\) => current\(\)\.extract \?\? "off"/, "reaches the provider");
  assert.match(index, /extractCommand: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(index, /extractArgs: z\.array\(z\.string\(\)\)\.default\(\[\]\)\.volatile\(\)/);
  // 两个 HTML 返回点都走 extractHtmlStage 并记录最终来源；非 HTML 的 allowCli 为 false。
  assert.equal((provider.match(/await extractHtmlStage\(\{/g) ?? []).length, 2);
  assert.equal((provider.match(/\n\s+logExtraction\(logger, \{/g) ?? []).length, 2);
  assert.match(provider, /allowCli: \/html\/i\.test\(String\(r\.contentType \?\? ""\)\)/);
  assert.match(provider, /allowCli: true/);
  assert.match(provider, /import \{ extractMainHtml \} from "\.\/html_extract\.js"/);
});

check("the settings card round-trips the three extraction modes", () => {
  assert.match(client, /const \[extract, setExtract\] = react\.useState\("off"\)/);
  assert.match(client, /setExtract\(\["off", "simple", "cli"\]\.includes\(v\.extract\) \? v\.extract : "off"\)/);
  assert.match(client, /path: \["extract"\], value: \["off", "simple", "cli"\]\.includes\(extract\) \? extract : "off"/);
  assert.match(client, /value: "off", children: t\.extractModeOff/);
  assert.match(client, /value: "simple", children: t\.extractModeSimple/);
  assert.match(client, /value: "cli", children: t\.extractModeCli/);
  for (const copy of ["抓取时提取正文", "Extract the main content when fetching"]) {
    assert.ok(client.includes(copy), `copy: ${copy}`);
  }
});

console.log(`OK: ${checks} extract checks passed`);
