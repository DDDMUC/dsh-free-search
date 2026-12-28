// Unit tests for Yuanbao FetchPro tier in web_fetch quality chain (#257).
import assert from "node:assert/strict";
import fs from "node:fs";
import { createFetchProvider } from "../lib/fetch_provider.js";
import { CONTROLLED_STUBS, fetchViaYuanbaoPro } from "../lib/fetch_upstream.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

await check("fetchProTier=off makes zero FetchPro calls (default behavior unchanged)", async () => {
  const origPro = CONTROLLED_STUBS.yuanbaoPro;
  const origExa = CONTROLLED_STUBS.exa;
  let proCalls = 0;
  CONTROLLED_STUBS.yuanbaoPro = async () => {
    proCalls += 1;
    return "p".repeat(400);
  };
  CONTROLLED_STUBS.exa = async () => "e".repeat(400);
  try {
    const provider = createFetchProvider({
      resolveApiKey: async () => "k",
      validateUrl: async () => {},
      browserEnabled: () => false,
      fetchProTier: () => "off",
      logger: { warn: () => {}, info: () => {} },
    });
    const res = await provider.fetch({ url: "https://127.0.0.1:1/page" });
    assert.equal(proCalls, 0);
    assert.equal(res.body.content, "e".repeat(400));
  } finally {
    CONTROLLED_STUBS.yuanbaoPro = origPro;
    CONTROLLED_STUBS.exa = origExa;
  }
});

await check("skips silently without key and falls back to exa on short content", async () => {
  const origPro = CONTROLLED_STUBS.yuanbaoPro;
  const origExa = CONTROLLED_STUBS.exa;
  let proCalls = 0;
  CONTROLLED_STUBS.yuanbaoPro = async () => {
    proCalls += 1;
    return "tiny";
  };
  CONTROLLED_STUBS.exa = async () => "e".repeat(400);
  try {
    const noKeyProvider = createFetchProvider({
      resolveApiKey: async (env) => (env === "TENCENTCLOUD_WSA_APIKEY" ? "" : "exa-key"),
      validateUrl: async () => {},
      browserEnabled: () => false,
      fetchProTier: () => "beforeExa",
      logger: { warn: () => {}, info: () => {} },
    });
    const r1 = await noKeyProvider.fetch({ url: "https://127.0.0.1:1/no-key" });
    assert.equal(proCalls, 0);
    assert.equal(r1.body.content, "e".repeat(400));

    const shortProvider = createFetchProvider({
      resolveApiKey: async () => "key",
      validateUrl: async () => {},
      browserEnabled: () => false,
      fetchProTier: () => "beforeExa",
      logger: { warn: () => {}, info: () => {} },
    });
    const r2 = await shortProvider.fetch({ url: "https://127.0.0.1:1/short" });
    assert.equal(proCalls, 1);
    assert.equal(r2.body.content, "e".repeat(400));
  } finally {
    CONTROLLED_STUBS.yuanbaoPro = origPro;
    CONTROLLED_STUBS.exa = origExa;
  }
});

await check("beforeExa prioritizes FetchPro for PDFs and invokes it at most once per URL", async () => {
  const origPro = CONTROLLED_STUBS.yuanbaoPro;
  const origExa = CONTROLLED_STUBS.exa;
  let proCalls = 0;
  let exaCalls = 0;
  CONTROLLED_STUBS.yuanbaoPro = async () => {
    proCalls += 1;
    return "pdf-markdown-".repeat(40);
  };
  CONTROLLED_STUBS.exa = async () => {
    exaCalls += 1;
    return "e".repeat(400);
  };
  try {
    const provider = createFetchProvider({
      resolveApiKey: async () => "wsa-key",
      validateUrl: async () => {},
      browserEnabled: () => true,
      browserDump: async () => {
        throw new Error("browser should be skipped for PDF");
      },
      fetchProTier: () => "beforeExa",
      logger: { warn: () => {}, info: () => {} },
    });
    const res = await provider.fetch({ url: "https://example.test/paper.pdf" });
    assert.equal(proCalls, 1);
    assert.equal(exaCalls, 0);
    assert.match(res.body.content, /^pdf-markdown-/);
  } finally {
    CONTROLLED_STUBS.yuanbaoPro = origPro;
    CONTROLLED_STUBS.exa = origExa;
  }
});

await check("afterBrowser runs FetchPro for short direct HTML while beforeExa preserves shortHtml", async () => {
  const origPro = CONTROLLED_STUBS.yuanbaoPro;
  let proCalls = 0;
  CONTROLLED_STUBS.yuanbaoPro = async () => {
    proCalls += 1;
    return "rendered-spa-content-".repeat(25);
  };
  const spaHtml = `<html><head><title>SPA</title><meta name="description" content="${"x".repeat(320)}"></head><body><div id="app">loading</div></body></html>`;
  const directFetch = async (url) => ({
    url,
    status: 200,
    contentType: "text/html; charset=utf-8",
    text: spaHtml,
  });
  try {
    const afterProvider = createFetchProvider({
      resolveApiKey: async () => "wsa-key",
      validateUrl: async () => {},
      directFetch,
      browserEnabled: () => false,
      fetchProTier: () => "afterBrowser",
      logger: { warn: () => {}, info: () => {} },
    });
    const rAfter = await afterProvider.fetch({ url: "https://example.test/spa" });
    assert.equal(proCalls, 1);
    assert.match(rAfter.body.content, /^rendered-spa-content-/);

    const beforeExaProvider = createFetchProvider({
      resolveApiKey: async () => "wsa-key",
      validateUrl: async () => {},
      directFetch,
      browserEnabled: () => false,
      fetchProTier: () => "beforeExa",
      logger: { warn: () => {}, info: () => {} },
    });
    const rBefore = await beforeExaProvider.fetch({ url: "https://example.test/spa" });
    assert.equal(proCalls, 1, "beforeExa keeps shortHtml return behavior");
    assert.match(rBefore.body.content, /loading/);
  } finally {
    CONTROLLED_STUBS.yuanbaoPro = origPro;
  }
});

await check("fetchViaYuanbaoPro enforces URL validation and config/UI wiring exists", async () => {
  await assert.rejects(() => fetchViaYuanbaoPro("ftp://example.com", "k"), /http\(s\)/);
  await assert.rejects(
    () => fetchViaYuanbaoPro(`https://example.com/${"a".repeat(2040)}`, "k"),
    /2048/
  );
  const index = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.match(index, /fetchProTier: z\.string\(\)\.default\("off"\)\.volatile\(\)/);
  assert.match(client, /path: \["fetchProTier"\]/);
  assert.equal((client.match(/fetchProTierHint:/g) ?? []).length, 3, "zh/en/ru hints present");
});

console.log(`OK: ${checks} yuanbao FetchPro checks passed`);
