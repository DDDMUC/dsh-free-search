// #225: WeChat articles return #js_content with inline visibility:hidden /
// opacity:0 until page scripts run. The fetch provider must un-hide that one
// container for mp.weixin.qq.com only, otherwise the host strips the whole body
// when converting HTML to Markdown.
import assert from "node:assert/strict";
import { revealWeChatContent, isWeChatArticleUrl } from "../lib/fetch_provider.js";
import { extractMainHtml } from "../lib/html_extract.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const articleUrl = "https://mp.weixin.qq.com/s/yIWI3hesKDhUv-jnJLrEWQ";
const bodyText = "先编译，再回答。".repeat(60);
const wxHtml = `<html><body><h1 id="activity-name">标题</h1><div class="rich_media_content js_underline_content" id="js_content" style="visibility: hidden; opacity: 0; "><p>${bodyText}</p></div><div class="qr_code_pc" style="visibility: hidden">二维码</div></body></html>`;

check("recognizes only WeChat article hosts", () => {
  assert.equal(isWeChatArticleUrl(articleUrl), true);
  assert.equal(isWeChatArticleUrl("https://mp.weixin.qq.com/mp/profile_ext?action=home"), true);
  assert.equal(isWeChatArticleUrl("https://weixin.qq.com/s/abc"), false);
  assert.equal(isWeChatArticleUrl("https://example.com/?next=https://mp.weixin.qq.com/s/abc"), false);
  assert.equal(isWeChatArticleUrl("not a url"), false);
});

check("removes visibility:hidden and opacity:0 from #js_content", () => {
  const out = revealWeChatContent(wxHtml, articleUrl);
  assert.doesNotMatch(out, /id="js_content"[^>]*visibility\s*:\s*hidden/i);
  assert.doesNotMatch(out, /id="js_content"[^>]*opacity\s*:\s*0/i);
  assert.match(out, /<div class="rich_media_content js_underline_content" id="js_content">/);
  assert.ok(out.includes(bodyText), "article body survives");
});

check("leaves hidden styles on other elements and other sites alone", () => {
  const out = revealWeChatContent(wxHtml, articleUrl);
  assert.match(out, /<div class="qr_code_pc" style="visibility: hidden">/, "sibling stays untouched");
  const other = revealWeChatContent(wxHtml, "https://example.com/article");
  assert.equal(other, wxHtml, "non-WeChat pages are byte-identical");
});

check("keeps unrelated declarations, handles attribute order, single quotes and !important", () => {
  const html = `<div style='padding:10px; opacity: 0 !important; visibility:collapse;' data-x="1" id='js_content'><p>${bodyText}</p></div>`;
  const out = revealWeChatContent(html, articleUrl);
  assert.match(out, /style='padding:10px'/);
  assert.doesNotMatch(out, /opacity/i);
  assert.doesNotMatch(out, /visibility/i);
});

check("strips display:none and the hidden attribute on #js_content", () => {
  const html = `<div hidden style="display: none; color: red" id="js_content"><p>${bodyText}</p></div>`;
  const out = revealWeChatContent(html, articleUrl);
  assert.match(out, /<div style="color: red" id="js_content">/);
});

check("pathological opacity values are not mistaken for zero", () => {
  const html = `<div id="js_content" style="opacity: 0.5; opacity: 1"><p>${bodyText}</p></div>`;
  assert.equal(revealWeChatContent(html, articleUrl), html);
});

check("extract: simple keeps the revealed body instead of falling back to chrome", () => {
  // Same order as the T1 path: slimHtml-equivalent cleanup -> reveal -> extract.
  const out = revealWeChatContent(wxHtml, articleUrl);
  const extracted = extractMainHtml(out);
  assert.ok(extracted && extracted.includes(bodyText));
  assert.match(extracted, /id="js_content"/);
});

check("fetch provider wires reveal into both T1 and T1.5 return points", async () => {
  const fs = await import("node:fs");
  const provider = fs.readFileSync(new URL("../lib/fetch_provider.js", import.meta.url), "utf8");
  assert.equal((provider.match(/revealWeChatContent\(slimHtml\(/g) ?? []).length, 2);
});

console.log(`OK: ${checks} wechat content checks passed`);
