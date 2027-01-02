#!/usr/bin/env node
// Offline Playwright E2E: loads the real shipped lib/client.js in Chromium
// against a fake DSH host (tools/e2e/harness.js), covering settings save,
// embedded sticky footer, locale switching, extension install/remove and the
// hot-reload style refresh path. Run with `npm run test:e2e`.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { chromium } from "playwright";
import { QUOTA_PROVIDERS } from "../../lib/quota_providers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-free-search-e2e-"));

async function buildVendor() {
  const outfile = path.join(tmp, "vendor.js");
  await esbuild.build({
    entryPoints: [path.join(here, "vendor.js")],
    bundle: true,
    format: "iife",
    platform: "browser",
    outfile,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"development"' },
  });
  return fs.readFileSync(outfile, "utf8");
}

function startServer(vendor) {
  const files = {
    "/": {
      type: "text/html; charset=utf-8",
      body: '<!doctype html><html><head><meta charset="utf-8"><title>e2e</title><style>html,body,#app{margin:0;height:100%;width:100%}body{font-family:system-ui,sans-serif;background:#f5f5f7}</style></head><body><div id="app"></div><script src="/vendor.js"></script><script src="/harness.js"></script></body></html>',
    },
    "/vendor.js": { type: "text/javascript; charset=utf-8", body: vendor },
    "/harness.js": {
      type: "text/javascript; charset=utf-8",
      body: fs.readFileSync(path.join(here, "harness.js"), "utf8").replaceAll("__E2E_PACKAGE_VERSION__", pkg.version),
    },
    "/client.js": { type: "text/javascript; charset=utf-8", body: fs.readFileSync(path.join(root, "lib", "client.js"), "utf8") },
  };
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    const file = files[pathname];
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": file.type, "cache-control": "no-store" });
    res.end(file.body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

let checks = 0;
const passed = [];
async function scenario(name, fn) {
  await fn();
  checks++;
  passed.push(name);
  console.log(`  ok  ${name}`);
}

const vendor = await buildVendor();
const { server, url } = await startServer(vendor);
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

async function newPage() {
  const page = await context.newPage();
  page.on("dialog", (dialog) => dialog.accept());
  page.on("pageerror", (error) => console.error("[pageerror]", String(error)));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return page;
}

try {
  await scenario("standalone page renders the compact overview and saves changes", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-card", { timeout: 15000 });
    const text = await page.locator(".dshfs-card").innerText();
    assert.match(text, /默认搜索模式/);
    assert.match(text, /已启用引擎/);
    assert.match(text, /Key 自动切换/);
    assert.match(text, /结果缓存/);
    const checkbox = page.locator('.dshfs-card input[type="checkbox"]').first();
    await checkbox.click();
    const save = page.locator("button.dshfs-saveBtn, button").filter({ hasText: /^(保存|Save)$/ }).last();
    await page.waitForFunction(() => {
      const buttons = [...document.querySelectorAll("button")];
      const target = buttons.find((b) => /^(保存|Save)$/.test(b.textContent.trim()));
      return target && !target.disabled;
    });
    await save.click();
    await page.waitForFunction(() => window.__E2E_STATE__.mutations.length > 0, null, { timeout: 10000 });
    const mutations = await page.evaluate(() => window.__E2E_STATE__.mutations);
    const ops = mutations.flatMap((m) => m.ops ?? []);
    assert.ok(ops.some((op) => op.path?.[0] === "allowedEngines"), `save must write allowedEngines: ${JSON.stringify(mutations).slice(0, 500)}`);
    const savedAllowed = await page.evaluate(() => window.__E2E_STATE__.config.allowedEngines);
    const opValue = ops.find((op) => op.path?.[0] === "allowedEngines")?.value;
    assert.deepEqual(savedAllowed, opValue);
    const footer = await page.evaluate(() => {
      const el = document.querySelector(".dshfs-footer");
      const r = el.getBoundingClientRect();
      return { bottom: Math.round(r.bottom), viewport: window.innerHeight };
    });
    assert.ok(Math.abs(footer.bottom - footer.viewport) <= 1, `standalone footer must sit at viewport bottom: ${JSON.stringify(footer)}`);
    await page.close();
  });

  await scenario("embedded plugin page keeps the footer pinned to the viewport bottom", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "embedded", locale: "zh" }));
    await page.waitForSelector(".dshfs-card", { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector(".dshfs-card")?.innerText.includes("默认搜索模式"), null, { timeout: 10000 });
    await page.waitForTimeout(200);
    for (const scrollTop of [400, 1200, 999999]) {
      const result = await page.evaluate((top) => {
        const scroller = document.getElementById("scroller");
        scroller.scrollTop = top;
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
          const footer = document.querySelector(".dshfs-footer").getBoundingClientRect();
          const card = document.querySelector(".dshfs-card").getBoundingClientRect();
          const sc = scroller.getBoundingClientRect();
          const cs = getComputedStyle(scroller);
          resolve({ scrollTop: scroller.scrollTop, bottom: footer.bottom, height: footer.height, viewport: window.innerHeight, cardBottom: card.bottom, scrollerBottom: sc.bottom, padBottom: cs.paddingBottom, footerOffset: getComputedStyle(document.querySelector(".dshfs-footer")).bottom, scrollH: scroller.scrollHeight, clientH: scroller.clientHeight });
        })));
      }, scrollTop);
      assert.ok(result.height > 40, "footer must be visible");
      assert.ok(Math.abs(result.bottom - result.viewport) <= 2, `embedded footer bottom ${result.bottom} vs viewport ${result.viewport} at scrollTop ${result.scrollTop}: ${JSON.stringify(result)}`);
    }
    const star = await page.locator(".dshfs-footer").innerText();
    assert.match(star, /Star/);
    await page.close();
  });

  await scenario("locale switching updates the settings card without missing labels", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-card", { timeout: 15000 });
    const zh = await page.locator(".dshfs-card").innerText();
    assert.match(zh, /保存/);
    await page.evaluate(() => window.__E2E__.setLocale("en"));
    await page.waitForFunction(() => document.querySelector(".dshfs-card")?.innerText.includes("Save"), null, { timeout: 10000 });
    const en = await page.locator(".dshfs-card").innerText();
    assert.match(en, /Search engines|Engines/i);
    assert.doesNotMatch(en, /undefined/);
    await page.evaluate(() => window.__E2E__.setLocale("ru"));
    await page.waitForFunction(() => {
      const t = document.querySelector(".dshfs-card")?.innerText ?? "";
      return !t.includes("Save") && t.length > 100;
    }, null, { timeout: 10000 });
    const ru = await page.locator(".dshfs-card").innerText();
    assert.doesNotMatch(ru, /undefined/);
    assert.notEqual(ru, en);
    await page.close();
  });

  await scenario("external extractor fields follow cli mode and save as an argument array", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({
      mode: "standalone",
      locale: "zh",
      config: { extract: "simple", extractCommand: "old-extractor", extractArgs: ["--old"] },
    }));
    await page.waitForSelector(".dshfs-card", { timeout: 15000 });
    await page.locator('.dshfs-tabItem[data-dsh-section="fetch"]').click();
    await page.waitForFunction(() => document.querySelector('[data-dsh-tab="fetch"]')?.innerText.includes("抓取时提取正文"), null, { timeout: 10000 });
    await page.getByRole("button", { name: "内置抽取（simple）" }).click();
    await page.locator(".dshfs-ddOption[role=option]", { hasText: "外部命令（cli）" }).click();
    const commandInput = page.locator('input.dshfs-input[placeholder="/path/to/extractor"]');
    await commandInput.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await commandInput.inputValue(), "old-extractor");
    const argsArea = page.locator('textarea.dshfs-textarea[placeholder="--markdown"]');
    await argsArea.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await argsArea.inputValue(), "--old");
    await commandInput.fill("/opt/extractor");
    await argsArea.fill("--markdown\n--lang zh-CN\n\n");
    const save = page.locator("button").filter({ hasText: /^保存$/ }).last();
    await save.click();
    await page.waitForFunction(() => window.__E2E_STATE__.mutations.length > 0, null, { timeout: 10000 });
    const ops = await page.evaluate(() => window.__E2E_STATE__.mutations.flatMap((m) => m.ops ?? []));
    assert.equal(ops.find((op) => op.path?.[0] === "extract")?.value, "cli");
    assert.equal(ops.find((op) => op.path?.[0] === "extractCommand")?.value, "/opt/extractor");
    assert.deepEqual(ops.find((op) => op.path?.[0] === "extractArgs")?.value, ["--markdown", "--lang zh-CN"]);
    await page.getByRole("button", { name: "外部命令（cli）" }).click();
    await page.locator(".dshfs-ddOption[role=option]", { hasText: "关闭" }).click();
    assert.equal(await page.locator('input.dshfs-input[placeholder="/path/to/extractor"]').count(), 0);
    assert.equal(await page.locator('textarea.dshfs-textarea[placeholder="--markdown"]').count(), 0);
    await page.close();
  });

  await scenario("extension install and remove round-trip through the bridge", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-card", { timeout: 15000 });
    await page.locator('.dshfs-tabItem[data-dsh-section="extensions"]').click();
    const install = page.locator(".dshfs-extRow, .dshfs-extRow, div").filter({ hasText: "Brave Search" }).locator("button").filter({ hasText: /^安装$/ }).first();
    await install.scrollIntoViewIfNeeded();
    await install.click();
    await page.waitForFunction(() => window.__E2E_STATE__.requests.some((r) => r.endpoint === "extensions-install"), null, { timeout: 10000 });
    await page.waitForFunction(() => window.__E2E_STATE__.extensions.installed.length === 1, null, { timeout: 10000 });
    const remove = page.locator("button").filter({ hasText: /^卸载$/ }).first();
    await remove.waitFor({ state: "visible", timeout: 10000 });
    await remove.click();
    const confirmRemove = page.locator(".dshfs-confirmCard .dshfs-confirmDanger").first();
    await confirmRemove.waitFor({ state: "visible", timeout: 10000 });
    await confirmRemove.click();
    await page.waitForFunction(() => window.__E2E_STATE__.requests.some((r) => r.endpoint === "extensions-remove"), null, { timeout: 10000 });
    await page.waitForFunction(() => window.__E2E_STATE__.extensions.installed.length === 0, null, { timeout: 10000 });
    const endpoints = await page.evaluate(() => window.__E2E__.endpoints());
    assert.ok(endpoints.includes("extensions-install"));
    assert.ok(endpoints.includes("extensions-remove"));
    await page.close();
  });

  await scenario("diagnostic export downloads a redacted report", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-card", { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector(".dshfs-card")?.innerText.includes("默认搜索模式"), null, { timeout: 10000 });
    await page.locator('.dshfs-tabItem[data-dsh-section="extensions"]').click();
    const exportButton = page.getByRole("button", { name: "导出诊断" });
    const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
    assert.equal(download.suggestedFilename(), `dsh-free-search-diagnostics-${pkg.version}.txt`);
    const stream = await download.createReadStream();
    let content = "";
    for await (const chunk of stream) content += chunk.toString("utf8");
    assert.ok(content.includes(`dsh-free-search ${pkg.version}`));
    assert.match(content, /dsh 0\.3\.0-rc\.1/);
    assert.match(content, /migrations: 3 moved engines/);
    assert.doesNotMatch(content, /sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S{8,}/);
    const endpoints = await page.evaluate(() => window.__E2E__.endpoints());
    assert.ok(endpoints.includes("diagnostics"));
    const shown = await page.locator(".dshfs-doctor").innerText();
    assert.match(shown, /migrations: 3 moved engines/);
    await page.close();
  });

  await scenario("6 top-level tabs switch instantly and Image Search exposes SauceNAO & Vision keys", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-tabs", { timeout: 15000 });
    const tabLabels = await page.locator(".dshfs-tabItem").allInnerTexts();
    assert.deepEqual(tabLabels, ["引擎与 Key", "工具与提示词", "路由与行为", "抓取与性能", "额度", "扩展与诊断"]);
    await page.locator(".dshfs-subtabItem", { hasText: "图片搜索" }).click();
    const imgText = await page.locator("#dshfs-anchor-image").innerText();
    assert.match(imgText, /SauceNAO API Key/);
    assert.match(imgText, /Google Cloud Vision API Key/);
    assert.match(imgText, /IQDB/);
    assert.match(imgText, /Google Lens/);
    assert.match(imgText, /trace\.moe/);
    await page.locator('.dshfs-tabItem[data-dsh-section="routing"]').click();
    assert.equal(await page.locator(".dshfs-card").getAttribute("data-dsh-panel-section"), "routing");
    assert.ok(await page.locator("#dshfs-anchor-fallback").isVisible());
    const routingSubLabels = await page.locator('[data-dsh-tab="routing"] .dshfs-subtabItem').allInnerTexts();
    assert.deepEqual(routingSubLabels, ["回退链", "语言池", "行为"]);
    assert.equal(await page.locator("#dshfs-anchor-pools").isVisible(), false);
    await page.locator('[data-dsh-tab="routing"] .dshfs-subtabItem', { hasText: "语言池" }).click();
    assert.ok(await page.locator("#dshfs-anchor-pools").isVisible());
    assert.equal(await page.locator("#dshfs-anchor-fallback").isVisible(), false);
    assert.equal(await page.locator("#dshfs-anchor-behavior").isVisible(), false);
    await page.locator('[data-dsh-tab="routing"] .dshfs-subtabItem', { hasText: "行为" }).click();
    assert.ok(await page.locator("#dshfs-anchor-behavior").isVisible());
    assert.equal(await page.locator("#dshfs-anchor-pools").isVisible(), false);
    await page.locator('[data-dsh-tab="routing"] .dshfs-subtabItem', { hasText: "回退链" }).click();
    assert.ok(await page.locator("#dshfs-anchor-fallback").isVisible());
    assert.equal(await page.locator("#dshfs-anchor-behavior").isVisible(), false);
    await page.evaluate(() => { window.__E2E__.state.quotaDelayMs = 500; });
    await page.locator('.dshfs-tabItem[data-dsh-section="quota"]').click();
    assert.equal(await page.locator(".dshfs-card").getAttribute("data-dsh-panel-section"), "quota");
    await page.waitForSelector("#dshfs-anchor-quota .dsfs-quota-card", { timeout: 10000 });
    assert.equal(await page.locator("#dshfs-anchor-quota .dsfs-quota-card").count(), QUOTA_PROVIDERS.length);
    const immediateQuotaText = await page.locator("#dshfs-anchor-quota").innerText();
    assert.match(immediateQuotaText, /SerpApi/);
    assert.match(immediateQuotaText, /查询中/);
    await page.waitForFunction(() => document.querySelector("#dshfs-anchor-quota")?.innerText.includes("42"), null, { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector("#dshfs-anchor-quota")?.innerText.includes("查询中"), null, { timeout: 10000 });
    await page.evaluate(() => { window.__E2E__.state.quotaDelayMs = 0; });
    const quotaCardHeights = await page.locator("#dshfs-anchor-quota .dsfs-quota-card").evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().height)),
    );
    assert.equal(new Set(quotaCardHeights).size, 1, `all quota cards must share one height: ${quotaCardHeights.join(",")}`);
    assert.ok(quotaCardHeights[0] <= 86, `quota cards must stay compact: ${quotaCardHeights[0]}px`);
    const settingsQuotaText = await page.locator("#dshfs-anchor-quota").innerText();
    assert.match(settingsQuotaText, /SerpApi/);
    assert.match(settingsQuotaText, /需 KEY · 免费额度/);
    assert.match(settingsQuotaText, /控制台/);
    assert.match(settingsQuotaText, /42/);
    assert.match(settingsQuotaText, /未配置/);
    assert.doesNotMatch(settingsQuotaText, /undefined/);
    const quotaLink = page.locator("#dshfs-anchor-quota .dsfs-quota-card").first().locator(".dsfs-quota-link");
    assert.equal(await quotaLink.getAttribute("href"), "https://serpapi.com");
    assert.equal(await quotaLink.getAttribute("target"), "_blank");
    assert.equal(await quotaLink.getAttribute("rel"), "noopener noreferrer");
    const linkupCard = page.locator("#dshfs-anchor-quota .dsfs-quota-card").filter({ hasText: "Linkup" });
    const linkupText = await linkupCard.innerText();
    assert.match(linkupText, /需 KEY · 免费额度/);
    assert.doesNotMatch(linkupText, /免 KEY/);
    assert.equal(await linkupCard.locator(".dsfs-quota-link").getAttribute("href"), "https://app.linkup.so");

    // 直接在额度卡片里填 Key 并保存：先写入凭据中心，再强制刷新额度
    const keyInput = linkupCard.locator(".dsfs-quota-keyInput");
    assert.equal(await keyInput.getAttribute("type"), "password");
    await keyInput.fill("lk-test-key");
    const quotaCallsBefore = await page.evaluate(() => window.__E2E__.state.requests.filter((r) => r.endpoint === "quota").length);
    await linkupCard.locator(".dsfs-quota-keySave").click();
    await page.waitForFunction((n) => window.__E2E__.state.requests.filter((r) => r.endpoint === "quota").length > n, quotaCallsBefore, { timeout: 10000 });
    const savedCreds = await page.evaluate(() => window.__E2E__.state.requests.filter((r) => r.endpoint === "credentials-set").map((r) => r.body));
    assert.deepEqual(savedCreds[savedCreds.length - 1], { key: "LINKUP_API_KEY", value: "lk-test-key" });
    const lastQuotaBody = await page.evaluate(() => {
      const calls = window.__E2E__.state.requests.filter((r) => r.endpoint === "quota");
      return calls[calls.length - 1]?.body;
    });
    assert.equal(lastQuotaBody.force, true);
    assert.equal(typeof lastQuotaBody.provider, "string");
    assert.equal(await keyInput.inputValue(), "");
    // 内容不足一屏时（额度网格很短），底栏也必须贴在视口底部
    await page.setViewportSize({ width: 1280, height: 1200 });
    await page.waitForTimeout(100);
    const shortFooter = await page.evaluate(() => {
      const el = document.querySelector(".dshfs-footer");
      const r = el.getBoundingClientRect();
      return { bottom: Math.round(r.bottom), viewport: window.innerHeight };
    });
    assert.ok(Math.abs(shortFooter.bottom - shortFooter.viewport) <= 1, `short standalone content must keep the footer at viewport bottom: ${JSON.stringify(shortFooter)}`);
    await page.locator('.dshfs-tabItem[data-dsh-section="extensions"]').click();
    assert.equal(await page.locator(".dshfs-card").getAttribute("data-dsh-panel-section"), "extensions");
    assert.ok(await page.locator("#dshfs-anchor-diagnostics").isVisible());
    assert.equal(await page.locator("#dshfs-anchor-quota").isVisible(), false);
    assert.equal(await page.locator("#dshfs-anchor-engines").isVisible(), false);
    await page.locator('.dshfs-tabItem[data-dsh-section="engines"]').click();
    assert.equal(await page.locator(".dshfs-card").getAttribute("data-dsh-panel-section"), "engines");
    await page.locator('.dshfs-overview button[aria-controls="dshfs-anchor-performance"]').click();
    assert.equal(await page.locator(".dshfs-card").getAttribute("data-dsh-panel-section"), "fetch");
    assert.ok(await page.locator("#dshfs-cache-ttl-input").isVisible());
    await page.close();
  });

  await scenario("prompt scope legend filters segments and All restores them", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-tabs", { timeout: 15000 });
    await page.locator('.dshfs-tabItem[data-dsh-section="prompt"]').click();
    const legend = page.locator(".dshfs-scopeLegend");
    await legend.waitFor({ timeout: 10000 });
    const filters = legend.locator(".dshfs-scopeFilter");
    assert.deepEqual(await filters.allInnerTexts(), ["全部", "常驻系统提示词", "常驻工具声明", "返回结果", "切换时注入"]);
    const segmentCount = () => page.locator("#dshfs-anchor-prompt .dshfs-segment").count();
    const allCount = await segmentCount();
    assert.ok(allCount > 5, `expected prompt segments, got ${allCount}`);
    await filters.filter({ hasText: "常驻工具声明" }).click();
    assert.equal(await segmentCount(), 1);
    assert.match(await page.locator("#dshfs-anchor-prompt .dshfs-segment").innerText(), /常驻工具声明/);
    await filters.filter({ hasText: "返回结果" }).click();
    const resultCount = await segmentCount();
    assert.ok(resultCount > 0 && resultCount < allCount);
    const resultTexts = await page.locator("#dshfs-anchor-prompt .dshfs-segment").allInnerTexts();
    assert.ok(resultTexts.every((text) => text.includes("返回结果")));
    await filters.filter({ hasText: "切换时注入" }).click();
    assert.equal(await segmentCount(), 1);
    assert.match(await page.locator("#dshfs-anchor-prompt .dshfs-segment").innerText(), /切换时注入/);
    await filters.filter({ hasText: "全部" }).click();
    assert.equal(await segmentCount(), allCount);
    await page.close();
  });

  await scenario("check update reports installed extension updates and updates a row in place", async () => {
    const page = await newPage();
    await page.evaluate(() => {
      window.__E2E__.state.checkUpdate = {
        ok: true,
        value: {
          current: "1.8.2",
          latest: "1.8.2",
          hasUpdate: false,
          installable: false,
          installMode: "link",
          extensions: [{
            packageName: "dsh-free-search-engine-brave",
            current: "0.1.0",
            latest: "9.9.9",
            hasUpdate: true,
            publishedAt: "2027-01-01T00:00:00.000Z",
            cooldownUntil: "2027-01-01T12:00:00.000Z",
            cooling: true,
          }],
        },
      };
    });
    await page.evaluate(() => window.__E2E__.mount({
      mode: "standalone",
      locale: "zh",
      extensions: {
        installed: [{
          packageName: "dsh-free-search-engine-brave",
          id: "brave",
          label: { zh: "Brave Search", en: "Brave Search" },
          requiresKey: ["BRAVE_API_KEY"],
          link: "https://api-dashboard.search.brave.com",
        }],
        installable: [],
      },
    }));
    await page.waitForSelector(".dshfs-tabs", { timeout: 15000 });
    await page.locator('.dshfs-tabItem[data-dsh-section="extensions"]').click();
    const row = page.locator(".dshfs-extRow").filter({ hasText: "Brave Search" });
    await row.waitFor({ timeout: 10000 });
    const extCheckBtn = page.locator(".dshfs-extCheckBtn");
    assert.equal(await extCheckBtn.innerText(), "检查更新");
    assert.equal(await page.locator(".dshfs-diagActions button").filter({ hasText: /^检查更新$/ }).count(), 1);
    await extCheckBtn.click();
    await row.locator(".dshfs-extUpdateBtn").waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelector(".dshfs-extCheckStatus")?.innerText.includes("发现 1 个扩展可更新"), null, { timeout: 10000 });
    assert.match(await row.locator(".dshfs-extUpdateBtn").innerText(), /更新到 v9\.9\.9/);
    await row.locator(".dshfs-extUpdateState").waitFor({ timeout: 10000 });
    assert.match(await row.locator(".dshfs-extUpdateState").innerText(), /有新版本 v9\.9\.9/);
    await row.locator(".dshfs-extCooldown").waitFor({ timeout: 10000 });
    assert.equal(await row.locator(".dshfs-extCooldown").innerText(), "冷却中，北京时间 20:00 后可安全更新");
    await row.locator(".dshfs-extUpdateBtn").click();
    await page.waitForFunction(() => window.__E2E__.endpoints().includes("extensions-update"), null, { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector(".dshfs-extUpdateBtn"), null, { timeout: 10000 });
    await page.waitForFunction(() => document.querySelector(".dshfs-extCheckStatus")?.innerText.includes("已检查 1 个已安装扩展，均为最新"), null, { timeout: 10000 });
    await page.waitForFunction(() => document.querySelector(".dshfs-extUpdateState")?.innerText === "最新", null, { timeout: 10000 });
    assert.doesNotMatch(await page.locator(".dshfs-extCheckStatus").innerText(), /已是最新版本 v/);
    await page.close();
  });

  await scenario("session exclusion settings render, add rules and persist via volatile mutate", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({
      mode: "standalone",
      locale: "zh",
      config: {
        allowedEngines: ["yuanbao", "bing", "tavily", "ddg"],
        chainEnabled: ["yuanbao", "bing", "tavily", "ddg"],
        sessionEnginePolicy: { scheduled: { disabledEngines: [] }, rules: [] },
      },
    }));
    await page.waitForSelector(".dshfs-tabs", { timeout: 15000 });
    await page.locator('.dshfs-tabItem[data-dsh-section="routing"]').click();
    await page.locator('[data-dsh-tab="routing"] .dshfs-subtabItem', { hasText: "行为" }).click();
    await page.waitForSelector("#dshfs-session-policy", { state: "visible", timeout: 15000 });
    const initialText = await page.locator("#dshfs-session-policy").innerText();
    assert.match(initialText, /按定时\/会话排除引擎/);
    assert.match(initialText, /定时任务默认排除/);
    assert.doesNotMatch(initialText, /undefined/);

    // 勾上定时排除里的 yuanbao 芯片
    const yuanbaoLabel = page.locator("#dshfs-session-policy .dshfs-toggles label").filter({ hasText: /元宝|yuanbao/i }).first();
    await yuanbaoLabel.locator('input[type="checkbox"]').check();
    await page.locator("#dshfs-session-policy button").filter({ hasText: /^添加规则$/ }).click();
    await page.waitForSelector('[data-session-rule="0"]', { timeout: 5000 });
    await page.locator('[data-session-rule="0"] input[type="text"]').nth(1).fill("E:/kb/投研");
    await page.locator('[data-session-rule="0"] input[type="text"]').nth(2).fill("analyst");

    await page.evaluate(() => window.__E2E__.setLocale("en"));
    await page.waitForFunction(() => document.querySelector("#dshfs-session-policy")?.innerText.includes("Add rule"), null, { timeout: 5000 });
    await page.evaluate(() => window.__E2E__.setLocale("ru"));
    await page.waitForFunction(() => document.querySelector("#dshfs-session-policy")?.innerText.includes("Добавить правило"), null, { timeout: 5000 });

    // 切回中文并保存
    await page.evaluate(() => window.__E2E__.setLocale("zh"));
    await page.waitForFunction(() => document.querySelector("#dshfs-session-policy")?.innerText.includes("添加规则"), null, { timeout: 5000 });
    await page.waitForFunction(() => {
      const buttons = [...document.querySelectorAll("button")];
      const target = buttons.find((b) => b.textContent.trim() === "保存");
      return target && !target.disabled;
    }, null, { timeout: 10000 });
    await page.locator("button").filter({ hasText: /^保存$/ }).last().click();
    await page.waitForFunction(() => window.__E2E_STATE__.mutations.length > 0, null, { timeout: 10000 });
    const saved = await page.evaluate(() => window.__E2E_STATE__.config.sessionEnginePolicy);
    assert.ok(saved.scheduled.disabledEngines.includes("yuanbao"), `yuanbao saved in scheduled exclusions: ${JSON.stringify(saved)}`);
    assert.equal(saved.rules.length, 1);
    assert.equal(saved.rules[0].cwd, "E:/kb/投研");
    assert.equal(saved.rules[0].agentPreset, "analyst");
    await page.close();
  });

  await scenario("right sidebar Free Search panel switches between activity and session policy", async () => {
    const page = await newPage();
    await page.evaluate(() => {
      window.__E2E__.state.config.sessionEnginePolicy = { scheduled: { disabledEngines: ["yuanbao"] }, rules: [] };
      return window.__E2E__.mountRightbar({ sessionId: "e2e-sched-1", locale: "zh" });
    });
    const titleText = await page.locator("#rightbar-title").innerText();
    assert.equal(titleText.trim(), "Free Search");
    await page.waitForSelector(".dsfs-act-topbar", { timeout: 10000 });
    assert.match(await page.locator(".dsfs-act").innerText(), /动态/);

    // 默认停在「搜索动态」（非空白），顶部按钮中文下外层面板也是 Free Search 标题
    await page.locator(".dsfs-act-topbar button").filter({ hasText: /^搜索设置$/ }).click();
    await page.waitForFunction(() => window.__E2E__.endpoints().includes("session-policy"), null, { timeout: 10000 });
    await page.waitForFunction(() => {
      const el = document.querySelector(".dsfs-act");
      return el && el.innerText.includes("定时调度") && el.innerText.includes("当前会话");
    }, null, { timeout: 10000 });
    const sessionText = await page.locator(".dsfs-act").innerText();
    assert.doesNotMatch(sessionText, /undefined/);

    // 手动勾选排除 bing（yuanbao 已被规则排除，芯片锁定）
    const yuanbaoChip = page.locator('button.dsfs-sp-chip[data-engine="yuanbao"]');
    const bingChip = page.locator('button.dsfs-sp-chip[data-engine="bing"]');
    assert.equal(await yuanbaoChip.getAttribute("aria-checked"), "true");
    assert.equal(await yuanbaoChip.isDisabled(), true);
    await bingChip.click();
    await page.waitForFunction(() => window.__E2E_STATE__.sessionPolicySets.length > 0, null, { timeout: 10000 });
    const sent = await page.evaluate(() => window.__E2E_STATE__.sessionPolicySets.at(-1));
    assert.equal(sent.sessionId, "e2e-sched-1");
    assert.ok(sent.disabledEngines.includes("bing"));
    await page.waitForFunction(() => document.querySelector('button.dsfs-sp-chip[data-engine="bing"]')?.getAttribute("aria-checked") === "true", null, { timeout: 5000 });
    await page.locator(".dsfs-sp-actions button").filter({ hasText: /^全不选$/ }).click();
    await page.waitForFunction(() => document.querySelector('button.dsfs-sp-chip[data-engine="bing"]')?.getAttribute("aria-checked") === "false", null, { timeout: 5000 });

    const settingsHref = await page.locator(".dsfs-act-settingsLink").getAttribute("href");
    assert.equal(settingsHref, "#/panel/dsh-free-search/behavior");

    // 额度页：读取账户接口并展示剩余/上限与未配置状态
    await page.locator(".dsfs-act-topbar button").filter({ hasText: /^额度$/ }).click();
    await page.waitForFunction(() => window.__E2E__.endpoints().includes("quota"), null, { timeout: 10000 });
    await page.waitForSelector(".dsfs-quota-card", { timeout: 10000 });
    await page.waitForFunction(() => document.querySelector(".dsfs-act")?.innerText.includes("42"), null, { timeout: 10000 });
    const quotaText = await page.locator(".dsfs-act").innerText();
    assert.match(quotaText, /SerpApi/);
    assert.match(quotaText, /需 KEY · 免费额度/);
    assert.match(quotaText, /控制台/);
    assert.match(quotaText, /42/);
    assert.match(quotaText, /未配置/);
    assert.doesNotMatch(quotaText, /undefined/);

    // 切回搜索动态
    await page.locator(".dsfs-act-topbar button").filter({ hasText: /^搜索动态$/ }).click();
    await page.waitForFunction(() => document.querySelector('.dsfs-act-topbar button[aria-pressed="true"]')?.textContent.trim() === "搜索动态", null, { timeout: 5000 });
    await page.close();
  });

  await scenario("payload page shows the full model-facing text, folds transparently and lists injected contexts", async () => {
    const page = await newPage();
    const longText = "词".repeat(4500) + " TAIL_SENTINEL";
    const ctxText = "随结果注入的上下文 CONTEXT_SENTINEL";
    await page.evaluate(({ longText, ctxText }) => {
      const record = {
        id: "a-e2e-1",
        sessionId: "e2e-sched-1",
        callId: "call-e2e-1",
        query: "e2e 模型收到的内容",
        turn: 1,
        startedAt: Date.now() - 1200,
        ms: 1200,
        ok: true,
        engines: [{ id: "bing", status: "ok", count: 1, ms: 900 }],
        sources: [{ title: "A", url: "https://a.example/one", host: "a.example", engines: ["bing", "anysearch"] }],
        totalResults: 1,
        cache: "miss",
        text: {
          chars: longText.length,
          bytes: longText.length * 3,
          truncated: false,
          matched: 1,
          total: 1,
          contexts: 1,
          contextChars: ctxText.length,
        },
      };
      window.__E2E__.state.activitySnapshot = { current: [], latest: record, history: [record] };
      window.__E2E__.state.activityPayloads = {
        "call-e2e-1": {
          text: longText,
          chars: longText.length,
          bytes: longText.length * 3,
          truncated: false,
          contexts: [{ text: ctxText, source: "free-search", chars: ctxText.length, truncated: false }],
          at: Date.now(),
        },
      };
      return window.__E2E__.mountRightbar({ sessionId: "e2e-sched-1", locale: "zh" });
    }, { longText, ctxText });
    await page.waitForSelector(".dsfs-act-ghostNav", { timeout: 10000 });
    await page.waitForSelector(".dsfs-act-srcConsensus", { timeout: 10000 });
    assert.equal(await page.locator(".dsfs-act-srcConsensus").innerText(), "共识 ×2");
    const exportButton = page.locator(".dsfs-act-ghost").filter({ hasText: "导出 MD" });
    const [mdDownload] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
    assert.match(mdDownload.suggestedFilename(), /^free-search-.*\.md$/);
    const mdStream = await mdDownload.createReadStream();
    let md = "";
    for await (const chunk of mdStream) md += chunk.toString("utf8");
    assert.ok(md.includes("https://a.example/one"), "exported Markdown lists the source URL");
    assert.ok(md.includes("- bing: ok (1)"), "exported Markdown lists engine status");
    await page.locator(".dsfs-act-ghostNav").filter({ hasText: "模型收到" }).click();
    await page.waitForSelector(".dsfs-act-foldNote", { timeout: 10000 });
    const foldText = await page.locator(".dsfs-act-foldNote").innerText();
    assert.match(foldText, /已折叠后 \d+ 个词元未渲染（共 \d+ 个）/);
    assert.equal(await page.locator(".dsfs-act-foldNote button").innerText(), "展开全部");
    const foldedText = await page.locator(".dsfs-act-payText").first().innerText();
    assert.ok(foldedText.includes("词"), "token view renders the head of the text");
    assert.equal(foldedText.includes("TAIL_SENTINEL"), false, "the tail is folded, not silently missing");
    const pageText = await page.locator(".dsfs-act").innerText();
    assert.match(pageText, /随结果注入模型的上下文/);
    assert.ok(pageText.includes("CONTEXT_SENTINEL"), "additional contexts are visible");
    assert.match(pageText, /词元（估算）/);
    assert.equal(pageText.includes("undefined"), false, "no missing locale keys");

    await page.locator(".dsfs-act-foldNote button").click();
    await page.waitForFunction(() => !document.querySelector(".dsfs-act-foldNote"), null, { timeout: 10000 });
    const expanded = await page.locator(".dsfs-act-payText").first().innerText();
    assert.ok(expanded.includes("TAIL_SENTINEL"), "show-all reveals the whole text the model saw");

    await page.locator(".dsfs-act-payHead .dsfs-act-seg button").filter({ hasText: /^原文$/ }).click();
    const raw = await page.locator(".dsfs-act-payText").first().innerText();
    assert.ok(raw.includes("TAIL_SENTINEL") && raw.includes("词"), "raw tab shows the full stored text");
    await page.close();
  });

  await scenario("custom language pools create, validate, add engines and save", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-tabs", { timeout: 15000 });
    await page.locator('.dshfs-tabItem[data-dsh-section="routing"]').click();
    await page.locator('[data-dsh-tab="routing"] .dshfs-subtabItem', { hasText: "语言池" }).click();
    await page.waitForSelector("#dshfs-custom-pools", { state: "visible", timeout: 10000 });
    assert.match(await page.locator("#dshfs-custom-pools").innerText(), /自定义语言池/);
    assert.doesNotMatch(await page.locator("#dshfs-custom-pools").innerText(), /还没有自定义语言池/);
    await page.locator("#dshfs-custom-pools .dshfs-customPoolHead .dshfs-btn").click();
    const card = page.locator(".dshfs-customPoolCard").first();
    await card.waitFor({ timeout: 10000 });
    await card.locator(".dshfs-customPoolName").fill("俄语池");
    await card.locator(".dshfs-customPoolRuleRow .dshfs-ddButton").click();
    await page.locator('.dshfs-ddOption', { hasText: "正则匹配" }).click();
    const ruleInput = card.locator(".dshfs-customPoolRuleInput");
    await ruleInput.fill("[");
    assert.match(await card.innerText(), /正则表达式格式不正确/);
    await ruleInput.fill("[\\u0400-\\u04FF]");
    assert.doesNotMatch(await card.innerText(), /正则表达式格式不正确/);
    assert.doesNotMatch(await card.innerText(), /还没有添加引擎/);
    await card.locator(".dshfs-ddButton").last().click();
    await page.locator('.dshfs-ddOption', { hasText: /Exa/ }).click();
    assert.match(await card.innerText(), /Exa/);
    await page.locator(".dshfs-footer button").filter({ hasText: /^保存$/ }).click();
    await page.waitForFunction(() => Array.isArray(window.__E2E__.state.config.customPools) && window.__E2E__.state.config.customPools.length === 1, null, { timeout: 10000 });
    const saved = await page.evaluate(() => window.__E2E__.state.config.customPools);
    assert.equal(saved[0].name, "俄语池");
    assert.equal(saved[0].matchType, "regex");
    assert.equal(saved[0].rule, "[\\u0400-\\u04FF]");
    assert.deepEqual(saved[0].engines, ["exa"]);
    await page.close();
  });

  await scenario("hot reload reuses the injected style tag", async () => {
    const page = await newPage();
    await page.evaluate(() => window.__E2E__.mount({ mode: "standalone", locale: "zh" }));
    await page.waitForSelector(".dshfs-card", { timeout: 15000 });
    const before = await page.evaluate(() => document.querySelectorAll("style[data-plugin-css]").length);
    assert.equal(before, 1);
    await page.evaluate(() => window.__E2E__.reloadClient());
    await page.waitForFunction(() => document.querySelectorAll("style[data-plugin-css]").length === 1);
    const after = await page.evaluate(() => {
      const tag = document.querySelector("style[data-plugin-css]");
      return { count: document.querySelectorAll("style[data-plugin-css]").length, length: tag?.textContent?.length ?? 0 };
    });
    assert.equal(after.count, 1);
    assert.ok(after.length > 1000, "style content must still be present after reload");
    await page.close();
  });
} finally {
  await browser.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`OK: ${checks} e2e checks passed`);
