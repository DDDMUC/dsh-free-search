// #259: localized Cloudflare/WAF challenge pages and bloated fake-200 hollow shells
// must not short-circuit before Firecrawl / Parallel cloud tiers.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFetchProvider, looksLikeChallengePage, looksLikeHollowShell } from "../lib/fetch_provider.js";
import { CONTROLLED_STUBS } from "../lib/fetch_upstream.js";

let checks = 0;
async function check(name, fn) {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-challenge-"));
const fakeChrome = path.join(tmpDir, "chrome.exe");
fs.writeFileSync(fakeChrome, "");

try {
  const zhCloudflare = `<!doctype html><html lang="zh-CN"><head><title>请稍候…</title></head><body>
    <div id="challenge-running"><h1>blog.x.com</h1><p>正在进行安全验证</p>
    <p>此网站使用安全服务来防范恶意自动程序。${"验证说明 ".repeat(35)}</p>
    <footer>Ray ID: 9ab1234567890def · 由 Cloudflare 提供的性能和安全服务</footer></div>
    <script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script>
  </body></html>`;

  const enCloudflare = `<!doctype html><html><head><title>Just a moment...</title></head><body>
    <p>Enable JavaScript and cookies to continue.</p>
    <script>window._cf_chl_opt = { cType: 'managed' };</script>
  </body></html>`;

  const normalCfFrontedArticle = `<!doctype html><html><head><title>Engineering Blog</title>
    <script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></head><body>
    <article>${"Real technical article discussing Cloudflare Turnstile and bot protection in depth. ".repeat(45)}</article>
  </body></html>`;

  await check("looksLikeChallengePage detects localized/EN challenges without false-positiving normal articles", () => {
    assert.equal(looksLikeChallengePage(zhCloudflare), true);
    assert.equal(looksLikeChallengePage(enCloudflare), true);
    assert.equal(
      looksLikeChallengePage(`<html><head><title>Blog</title></head><body><p>正在进行安全验证</p><p>Cloudflare Ray ID: abc123</p></body></html>`),
      true,
    );
    assert.equal(
      looksLikeChallengePage(`<html><head><title>x</title></head><body><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script><p>Check</p></body></html>`),
      true,
    );
    assert.equal(looksLikeChallengePage(normalCfFrontedArticle), false);
    assert.equal(
      looksLikeChallengePage(`<html><head><title>Support</title></head><body><p>请稍候，我们的客服将在工作时间回复您的问题。</p></body></html>`),
      false,
    );
  });

  await check("looksLikeHollowShell separates bloated empty JS shells from small #226 shells", () => {
    const smallShell = `<html><body><div>Loading</div><!--${"x".repeat(400)}--></body></html>`;
    const bigHollow = `<html><head><title>Reddit</title><script>${"var a=1;".repeat(1500)}</script></head><body><div id="app">Reddit</div></body></html>`;
    assert.equal(looksLikeHollowShell(smallShell, "Loading"), false);
    assert.equal(looksLikeHollowShell(bigHollow, "Reddit"), true);
    assert.equal(looksLikeHollowShell(bigHollow, "Actual article ".repeat(30)), false);
  });

  await check("T1.5 Chinese Cloudflare challenge falls through to Firecrawl instead of returning HTTP 200", async () => {
    const origFirecrawl = CONTROLLED_STUBS.firecrawl;
    const origExa = CONTROLLED_STUBS.exa;
    let fcCalls = 0;
    CONTROLLED_STUBS.exa = async () => "";
    CONTROLLED_STUBS.firecrawl = async () => {
      fcCalls += 1;
      return "Full article markdown ".repeat(30);
    };
    try {
      const provider = createFetchProvider({
        resolveApiKey: async (env) => (env === "FIRECRAWL_API_KEY" ? "fc-test" : undefined),
        validateUrl: async (u) => new URL(u),
        directFetch: async (u) => ({ url: u, status: 403, contentType: "text/html", text: "" }),
        browserEnabled: () => true,
        browserPath: () => fakeChrome,
        browserDump: async () => zhCloudflare,
        parallelFetch: () => "keyless",
        logger: { warn: () => {}, info: () => {} },
      });
      const res = await provider.fetch({ url: "https://blog.x.com/en/engineering/post" });
      assert.equal(fcCalls, 1);
      assert.match(res.body.content, /^Full article markdown /);
    } finally {
      CONTROLLED_STUBS.firecrawl = origFirecrawl;
      CONTROLLED_STUBS.exa = origExa;
    }
  });

  await check("T1 cf-mitigated: challenge header skips HTML and falls through to cloud regardless of body text", async () => {
    const origFirecrawl = CONTROLLED_STUBS.firecrawl;
    let fcCalls = 0;
    CONTROLLED_STUBS.firecrawl = async () => {
      fcCalls += 1;
      return "Header bypass markdown ".repeat(25);
    };
    try {
      const provider = createFetchProvider({
        resolveApiKey: async (env) => (env === "FIRECRAWL_API_KEY" ? "fc-test" : undefined),
        validateUrl: async (u) => new URL(u),
        directFetch: async (u) => ({
          url: u,
          status: 200,
          contentType: "text/html; charset=utf-8",
          cfMitigated: "challenge",
          text: `<html><body><p>${"Localized opaque gate page. ".repeat(30)}</p></body></html>`,
        }),
        browserEnabled: () => false,
        parallelFetch: () => "off",
        logger: { warn: () => {}, info: () => {} },
      });
      const res = await provider.fetch({ url: "https://blog.x.com/en/engineering/header-test" });
      assert.equal(fcCalls, 1);
      assert.match(res.body.content, /^Header bypass markdown /);
    } finally {
      CONTROLLED_STUBS.firecrawl = origFirecrawl;
    }
  });

  await check("T1 Chinese Cloudflare challenge skips shortHtml and falls through to cloud", async () => {
    const origFirecrawl = CONTROLLED_STUBS.firecrawl;
    let fcCalls = 0;
    CONTROLLED_STUBS.firecrawl = async () => {
      fcCalls += 1;
      return "Unblocked markdown ".repeat(30);
    };
    try {
      const provider = createFetchProvider({
        resolveApiKey: async (env) => (env === "FIRECRAWL_API_KEY" ? "fc-test" : undefined),
        validateUrl: async (u) => new URL(u),
        directFetch: async (u) => ({ url: u, status: 200, contentType: "text/html; charset=utf-8", text: zhCloudflare }),
        browserEnabled: () => false,
        parallelFetch: () => "off",
        logger: { warn: () => {}, info: () => {} },
      });
      const res = await provider.fetch({ url: "https://blog.x.com/en/engineering/post" });
      assert.equal(fcCalls, 1);
      assert.match(res.body.content, /^Unblocked markdown /);
    } finally {
      CONTROLLED_STUBS.firecrawl = origFirecrawl;
    }
  });

  await check("bloated fake-200 hollow shell tries T1.5 then escalates to Parallel, and falls back to shortHtml if all cloud fail", async () => {
    const bigHollow = `<html><head><title>Reddit</title><script>${"var x=1;".repeat(1500)}</script></head><body><div id="root">Reddit</div></body></html>`;
    const origParallel = CONTROLLED_STUBS.parallel;
    const origFirecrawl = CONTROLLED_STUBS.firecrawl;
    const origExa = CONTROLLED_STUBS.exa;
    let parallelCalls = 0;
    CONTROLLED_STUBS.exa = async () => "";
    CONTROLLED_STUBS.firecrawl = async () => { throw new Error("HTTP 403"); };
    CONTROLLED_STUBS.parallel = async () => {
      parallelCalls += 1;
      return "Full Reddit post and comments ".repeat(25);
    };
    try {
      const provider = createFetchProvider({
        resolveApiKey: async () => undefined,
        validateUrl: async (u) => new URL(u),
        directFetch: async (u) => ({ url: u, status: 200, contentType: "text/html; charset=utf-8", text: bigHollow }),
        browserEnabled: () => true,
        browserPath: () => fakeChrome,
        browserDump: async () => bigHollow,
        parallelFetch: () => "keyless",
        logger: { warn: () => {}, info: () => {} },
      });
      const res = await provider.fetch({ url: "https://www.reddit.com/r/accelerate/comments/abc/test/" });
      assert.equal(parallelCalls, 1);
      assert.match(res.body.content, /^Full Reddit post and comments /);

      // Query-string URLs stay local (never forwarded to cloud tiers).
      const qRes = await provider.fetch({ url: "https://www.reddit.com/r/accelerate/comments/abc/test/?token=secret" });
      assert.equal(parallelCalls, 1, "query-string hollow shell must not call cloud tiers");
      assert.match(qRes.body.content, /Reddit/);

      // When all cloud tiers fail, still falls back to original shortHtml instead of throwing.
      CONTROLLED_STUBS.parallel = async () => { throw new Error("rate limit"); };
      const fallback = await provider.fetch({ url: "https://www.reddit.com/r/accelerate/comments/abc/test/" });
      assert.equal(fallback.statusCode, 200);
      assert.match(fallback.body.content, /Reddit/);
    } finally {
      CONTROLLED_STUBS.parallel = origParallel;
      CONTROLLED_STUBS.firecrawl = origFirecrawl;
      CONTROLLED_STUBS.exa = origExa;
    }
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`OK: ${checks} fetch challenge & hollow-shell checks passed`);
