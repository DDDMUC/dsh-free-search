// image_search 的免 key 兜底（百度识图）与独立显式引擎（trace.moe）。
// 不访问网络：全部用 globalThis.fetch 替身；图片用临时目录里的最小 PNG。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = new URL("..", import.meta.url);
const search = await import(new URL("lib/image_search.js", root));
const baidu = await import(new URL("lib/baidu_shitu.js", root));
const tracemoe = await import(new URL("lib/tracemoe.js", root));
const saucenao = await import(new URL("lib/saucenao.js", root));
const iqdb = await import(new URL("lib/iqdb.js", root));
const googleVision = await import(new URL("lib/google_vision.js", root));
const googleLens = await import(new URL("lib/google_lens.js", root));
const { createMcpHandler } = await import(new URL("lib/mcp_server.js", root));
const { toolCopy } = await import(new URL("lib/prompt_i18n.js", root));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-image-engines-"));

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const png = (w, h) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const pngFile = path.join(tmp, "shot.png");
fs.writeFileSync(pngFile, png(32, 24));

const realFetch = globalThis.fetch;
/** 按 URL 片段路由的 fetch 替身；记录每次请求。 */
function stubFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    for (const route of routes) {
      if (route.match(u, init)) {
        const out = typeof route.reply === "function" ? route.reply(u, init) : route.reply;
        const status = out.status ?? 200;
        const headers = new Headers(out.headers ?? {});
        const rawBody = out.body;
        return {
          ok: status >= 200 && status < 300,
          status,
          headers,
          text: async () =>
            Buffer.isBuffer(rawBody)
              ? rawBody.toString("utf8")
              : typeof rawBody === "string"
                ? rawBody
                : JSON.stringify(rawBody ?? ""),
          json: async () =>
            typeof rawBody === "string" ? JSON.parse(rawBody) : rawBody,
          arrayBuffer: async () => {
            const buf = Buffer.isBuffer(rawBody)
              ? rawBody
              : rawBody instanceof Uint8Array
                ? Buffer.from(rawBody)
                : Buffer.from(typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody ?? ""));
            return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
          },
        };
      }
    }
    throw new Error(`unexpected fetch: ${u}`);
  };
  return calls;
}
const restoreFetch = () => {
  globalThis.fetch = realFetch;
};

// ---- 百度识图夹具 -----------------------------------------------------------
const BAIDU_CARDS = [
  { cardName: "cardHeader", tplData: { imageUrl: "https://shitu-query.example/q.png" } },
  {
    cardName: "same",
    tplData: {
      list: [
        { url: "https://source.example/page-1", image_src: "https://source.example/img-1.png", title: ["Example ", "Title 1"] },
        { url: "https://source.example/page-2", image_src: "http://source.example/img-2.png", title: ["Title 2"] },
        { url: "ftp://bad.example/x", title: ["bad"] },
      ],
    },
  },
  { cardName: "simipic", tplData: { firstUrl: "https:\\/\\/graph.baidu.com\\/ajax\\/pcsimi?sign=abc&tk=1" } },
];
const BAIDU_HTML = `<html><script>window.cardData =${JSON.stringify(BAIDU_CARDS)};\n        window.M = window.M || {};\n        M.whiteScreenEnd = Date.now();\n    </script></html>`;
const BAIDU_PCSIMI = {
  status: 0,
  data: {
    list: [
      { thumbUrl: "https://thumb.example/1.jpg", fromUrl: "https://similar.example/a", width: 640, height: 480 },
      { thumbUrl: "https://thumb.example/dup.jpg", fromUrl: "https://source.example/page-1", width: 10, height: 10 },
      { thumbUrl: "https://thumb.example/2.jpg", fromUrl: "https://similar.example/b", width: 0, height: 0 },
    ],
  },
};
const baiduRoutes = (extra = []) => [
  { match: (u) => u.startsWith("https://graph.baidu.com/upload"), reply: { body: { status: 0, msg: "Success", data: { url: "https://graph.baidu.com/s?card_key=&session_id=1&sign=abc" } } } },
  { match: (u) => u.startsWith("https://graph.baidu.com/s?"), reply: { body: BAIDU_HTML } },
  { match: (u) => u.startsWith("https://graph.baidu.com/ajax/pcsimi"), reply: { body: BAIDU_PCSIMI } },
  ...extra,
];

// ---- trace.moe 夹具 ---------------------------------------------------------
const TRACEMOE_PAYLOAD = {
  quota: 100,
  quotaUsed: 1,
  error: "",
  result: [
    {
      anilist: { id: 146210, siteUrl: "https://anilist.co/anime/146210", title: { chinese: "金装的维尔梅", romaji: "Kinsou no Vermeil", english: "Vermeil in Gold" } },
      filename: "ep06.mp4",
      episode: 6,
      from: 425.259,
      to: 428.887,
      similarity: 0.5079,
      image: "https://api.trace.moe/image/aaa",
      video: "https://api.trace.moe/video/aaa",
    },
    {
      // 同动画同集：只保留相似度最高的一条
      anilist: { id: 146210, siteUrl: "https://anilist.co/anime/146210", title: { chinese: "金装的维尔梅" } },
      episode: 6,
      from: 100,
      to: 103,
      similarity: 0.45,
      image: "https://api.trace.moe/image/bbb",
    },
    {
      anilist: { id: 99, title: { native: "別のアニメ", english: "Another Anime" } },
      episode: 2,
      from: 61,
      to: 64,
      similarity: 0.31,
      image: "https://api.trace.moe/image/ccc",
    },
  ],
};

await check("image engine registry: DeepSeek, Vision, Lens & SauceNAO keyed, IQDB & Baidu keyless, trace.moe explicit-only", () => {
  assert.deepEqual([...search.IMAGE_ENGINE_IDS], ["deepseek-image", "google-vision", "google-lens", "saucenao", "iqdb", "baidu-shitu", "tracemoe"]);
  const deepseek = search.imageEngineMeta("deepseek-image");
  assert.equal(deepseek.keyless, false);
  assert.equal(deepseek.region, true);
  assert.equal(search.imageEngineMeta("google-vision").keyless, false);
  assert.equal(search.imageEngineMeta("google-lens").keyless, false);
  const sn = search.imageEngineMeta("saucenao");
  assert.equal(sn.keyless, false);
  assert.equal(sn.explicitOnly, false);
  assert.equal(sn.imageToImage, true);
  assert.equal(sn.textToImage, false);
  const iq = search.imageEngineMeta("iqdb");
  assert.equal(iq.keyless, true);
  assert.equal(iq.explicitOnly, false);
  assert.equal(iq.imageToImage, true);
  assert.equal(iq.textToImage, false);
  const baiduMeta = search.imageEngineMeta("baidu-shitu");
  assert.equal(baiduMeta.keyless, true);
  assert.equal(baiduMeta.explicitOnly, false);
  assert.equal(baiduMeta.imageToImage, true);
  assert.equal(baiduMeta.textToImage, false);
  const tm = search.imageEngineMeta("tracemoe");
  assert.equal(tm.keyless, true);
  assert.equal(tm.explicitOnly, true);
  assert.equal(tm.textToImage, false);
  assert.equal(search.normalizeImageEngine(""), "auto");
  assert.equal(search.normalizeImageEngine("AUTO"), "auto");
  assert.equal(search.normalizeImageEngine("vision"), "google-vision");
  assert.equal(search.normalizeImageEngine("cloud-vision"), "google-vision");
  assert.equal(search.normalizeImageEngine("lens"), "google-lens");
  assert.equal(search.normalizeImageEngine("serpapi-lens"), "google-lens");
  assert.equal(search.normalizeImageEngine("sauce-nao"), "saucenao");
  assert.equal(search.normalizeImageEngine("iqdb.org"), "iqdb");
  assert.equal(search.normalizeImageEngine("baidu"), "baidu-shitu");
  assert.equal(search.normalizeImageEngine("trace.moe"), "tracemoe");
  assert.equal(search.normalizeImageEngine("deepseek"), "deepseek-image");
  assert.throws(() => search.normalizeImageEngine("bing-visual"), /unknown image search engine/);
});

await check("Baidu cardData parser handles the trailing script and escaped strings", () => {
  const cards = baidu.extractBaiduCards(BAIDU_HTML);
  assert.deepEqual(cards.map((c) => c.cardName), ["cardHeader", "same", "simipic"]);
  assert.equal(cards[1].tplData.list.length, 3);
  assert.equal(cards[2].tplData.firstUrl, "https:\\/\\/graph.baidu.com\\/ajax\\/pcsimi?sign=abc&tk=1");
  assert.deepEqual(baidu.extractBaiduCards("<html>no data here</html>"), []);
  assert.deepEqual(baidu.extractBaiduCards("window.cardData = [{broken json</script>"), []);
});

await check("Baidu result mapping: same-image sources first, similar images after, deduped and capped", () => {
  const sources = baidu.mapBaiduShituResults(
    {
      same: BAIDU_CARDS[1].tplData.list,
      similar: BAIDU_PCSIMI.data.list,
    },
    10,
  );
  assert.deepEqual(sources.map((s) => s.url), [
    "https://source.example/page-1",
    "https://source.example/page-2",
    "https://similar.example/a",
    "https://similar.example/b",
  ]);
  assert.equal(sources[0].title, "Example Title 1", "title fragments are joined");
  assert.equal(sources[0].imageUrl, "https://source.example/img-1.png");
  assert.equal(sources[0].snippet, "same image (exact match)");
  assert.equal(sources[2].imageUrl, "https://thumb.example/1.jpg");
  assert.equal(sources[2].snippet, "640x480 similar image");
  assert.equal(sources[3].snippet, "similar image");
  assert.equal(sources.some((s) => s.url.startsWith("ftp:")), false, "non-http URLs are dropped");
  assert.equal(baidu.mapBaiduShituResults({ same: BAIDU_CARDS[1].tplData.list, similar: [] }, 2).length, 2, "count caps results");
});

await check("Baidu multipart builder writes fields, file part and closing boundary", () => {
  const body = baidu.buildBaiduMultipart(
    { tn: "pc", from: "pc", image_source: "PC_UPLOAD_FILE" },
    { field: "image", filename: "image.png", mime: "image/png", data: png(32, 24) },
    "----testboundary",
  );
  assert.ok(Buffer.isBuffer(body));
  const text = body.toString("latin1");
  assert.match(text, /^------testboundary\r\nContent-Disposition: form-data; name="tn"\r\n\r\npc\r\n/);
  assert.match(text, /Content-Disposition: form-data; name="image"; filename="image.png"\r\nContent-Type: image\/png\r\n\r\n/);
  assert.ok(text.includes("PC_UPLOAD_FILE"));
  assert.ok(text.includes("\r\n------testboundary--\r\n"));
});

await check("Baidu search by image URL: form upload, result page, pcsimi list", async () => {
  const calls = stubFetch(baiduRoutes());
  try {
    const result = await baidu.searchBaiduShitu("https://img.example/q.png", { count: 10 });
    assert.equal(result.provider, "baidu-shitu");
    assert.equal(result.type, "image_to_image");
    assert.deepEqual(result.sources.map((s) => s.url), [
      "https://source.example/page-1",
      "https://source.example/page-2",
      "https://similar.example/a",
      "https://similar.example/b",
    ]);
    assert.equal(calls.length, 3);
    assert.match(calls[0].url, /^https:\/\/graph\.baidu\.com\/upload\?uptime=\d+$/);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers["content-type"], "application/x-www-form-urlencoded");
    assert.equal(calls[0].init.headers["acs-token"], "a");
    assert.ok(calls[0].init.headers.referer.includes("graph.baidu.com"));
    const form = new URLSearchParams(String(calls[0].init.body));
    assert.equal(form.get("image"), "https://img.example/q.png");
    assert.equal(form.get("image_source"), "PC_UPLOAD_URL");
    assert.equal(form.get("tn"), "pc");
    assert.equal(calls[1].init.method, undefined, "result page is a GET");
    assert.equal(calls[2].url, "https://graph.baidu.com/ajax/pcsimi?sign=abc&tk=1");
  } finally {
    restoreFetch();
  }
});

await check("Baidu search by local file: multipart Buffer upload, same flow", async () => {
  const calls = stubFetch(baiduRoutes());
  try {
    const result = await baidu.searchBaiduShitu(pngFile, { count: 2 });
    assert.equal(result.sources.length, 2, "count caps the result list");
    assert.equal(calls.length, 3);
    assert.match(calls[0].init.headers["content-type"], /^multipart\/form-data; boundary=----dshfs/);
    assert.ok(calls[0].init.body instanceof Uint8Array, "binary body stays bytes (proxyFetch passes Uint8Array through)");
    const text = Buffer.from(calls[0].init.body).toString("latin1");
    assert.match(text, /name="image"; filename="image\.png"/);
    assert.match(text, /Content-Type: image\/png/);
    assert.ok(text.includes("PC_UPLOAD_FILE"));
    assert.ok(text.includes("\x89PNG"), "PNG bytes are inside the multipart body");
  } finally {
    restoreFetch();
  }
});

await check("Baidu failures: Reject is a bot-wall, HTTP 500 is transient, no cards means empty", async () => {
  let calls = stubFetch([{ match: (u) => u.includes("/upload"), reply: { body: { status: 1, msg: "Reject", data: null } } }]);
  try {
    await assert.rejects(baidu.searchBaiduShitu("https://img.example/q.png"), (error) => {
      assert.match(error.message, /Baidu 识图 rejected the request: Reject/);
      assert.equal(error.class, "bot-wall");
      return true;
    });
  } finally {
    restoreFetch();
  }
  calls = stubFetch([{ match: (u) => u.includes("/upload"), reply: { status: 502, body: "bad gateway" } }]);
  try {
    await assert.rejects(baidu.searchBaiduShitu("https://img.example/q.png"), (error) => {
      assert.match(error.message, /upload failed \(HTTP 502\)/);
      assert.equal(error.class, "transient");
      return true;
    });
  } finally {
    restoreFetch();
  }
  stubFetch(baiduRoutes().map((route) => (route.match.toString().includes("/s?") ? { ...route, reply: { body: "<html>no card data</html>" } } : route)));
  try {
    const result = await baidu.searchBaiduShitu("https://img.example/q.png");
    assert.equal(result.sources.length, 0, "no cards = no results, not an error");
  } finally {
    restoreFetch();
  }
  void calls;
});

await check("trace.moe mapping: one hit per anime episode, titles and timestamps rendered", () => {
  const sources = tracemoe.mapTracemoeResults(TRACEMOE_PAYLOAD, 10);
  assert.equal(sources.length, 2, "same anime + episode collapses to the best match");
  assert.equal(sources[0].url, "https://anilist.co/anime/146210");
  assert.equal(sources[0].title, "金装的维尔梅");
  assert.equal(sources[0].imageUrl, "https://api.trace.moe/image/aaa");
  assert.match(sources[0].snippet, /^episode 6 · 07:05-07:08 · similarity 50\.8% · ep06\.mp4$/);
  assert.deepEqual(sources[0].content, [{ type: "text", text: "preview video: https://api.trace.moe/video/aaa" }]);
  assert.equal(sources[1].url, "https://anilist.co/anime/99", "siteUrl is derived from the anilist id when absent");
  assert.equal(sources[1].title, "Another Anime", "falls back to english when chinese/romaji are absent");
  assert.equal(sources[1].snippet, "episode 2 · 01:01-01:04 · similarity 31.0%");
  assert.equal(tracemoe.mapTracemoeResults(TRACEMOE_PAYLOAD, 1).length, 1, "count caps results");
  assert.equal(tracemoe.formatTimestamp(3725), "1:02:05");
});

await check("trace.moe search: local file posts raw bytes; URL uses the url parameter", async () => {
  let calls = stubFetch([{ match: (u) => u.startsWith("https://api.trace.moe/search"), reply: { body: TRACEMOE_PAYLOAD } }]);
  try {
    const byFile = await tracemoe.searchTracemoe(pngFile, { count: 5 });
    assert.equal(byFile.provider, "tracemoe");
    assert.equal(byFile.type, "image_to_image");
    assert.equal(byFile.sources.length, 2);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.trace.moe/search?cutBorders&anilistInfo");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers["content-type"], "image/png");
    assert.ok(calls[0].init.body instanceof Uint8Array);
    assert.ok(Buffer.from(calls[0].init.body).includes(Buffer.from("\x89PNG", "latin1")));
  } finally {
    restoreFetch();
  }
  calls = stubFetch([{ match: (u) => u.startsWith("https://api.trace.moe/search"), reply: { body: TRACEMOE_PAYLOAD } }]);
  try {
    await tracemoe.searchTracemoe("https://img.example/a.png");
    assert.equal(calls[0].url, "https://api.trace.moe/search?cutBorders&anilistInfo&url=https%3A%2F%2Fimg.example%2Fa.png");
    assert.equal(calls[0].init.method, undefined, "URL mode is a GET");
  } finally {
    restoreFetch();
  }
});

await check("trace.moe failures: 429 quota, 5xx transient, error field, 400 invalid image", async () => {
  const fail = async (status, body) => {
    stubFetch([{ match: (u) => u.startsWith("https://api.trace.moe/search"), reply: { status, body } }]);
    try {
      await tracemoe.searchTracemoe(pngFile);
      assert.fail("should throw");
    } catch (error) {
      return error;
    } finally {
      restoreFetch();
    }
  };
  const e429 = await fail(429, "Too Many Requests");
  assert.equal(e429.class, "quota");
  assert.match(e429.message, /quota or rate limit exceeded \(HTTP 429\)/);
  const e500 = await fail(500, "boom");
  assert.equal(e500.class, "transient");
  const e400 = await fail(400, { error: "invalid image" });
  assert.equal(e400.class, "invalid-response");
  const eQuota = await fail(200, { error: "Search quota exceeded" });
  assert.equal(eQuota.class, "quota");
  assert.match(eQuota.message, /trace\.moe error: Search quota exceeded/);
});

// ---- 编排：auto / 显式 engine ------------------------------------------------
const deepseekOk = (results = [{ title: "DS", url: "https://ds.example/p", snippet: "s", image: { url: "https://ds.example/i.png" } }]) => ({
  body: { type: "image_to_image", results },
});
const deepseekFail = (status, message) => ({ status, body: { error: { message } } });
const withBoth = (deepseekReply) => [
  { match: (u) => u.startsWith("https://api.deepseek.com/"), reply: deepseekReply },
  ...baiduRoutes(),
];

await check("auto: with a DeepSeek key uses DeepSeek; without a key falls back to Baidu Shitu", async () => {
  let calls = stubFetch(withBoth(deepseekOk()));
  try {
    const r = await search.runImageSearch({ engine: "auto", image: "https://img.example/q.png", apiKey: "sk-test" });
    assert.equal(r.provider, "deepseek-image");
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.startsWith("https://api.deepseek.com/v1/tools/search"));
    assert.equal(JSON.parse(calls[0].init.body).type, "image_to_image");
  } finally {
    restoreFetch();
  }
  calls = stubFetch(withBoth(deepseekFail(500, "should not be called")));
  try {
    const r = await search.runImageSearch({ engine: "auto", image: "https://img.example/q.png", apiKey: "" });
    assert.equal(r.provider, "baidu-shitu");
    assert.equal(calls.length, 3);
    assert.ok(calls.every((c) => !c.url.includes("api.deepseek.com")));
    assert.equal(r.sources.length, 4);
  } finally {
    restoreFetch();
  }
});

await check("auto: DeepSeek auth/quota failure falls back to Baidu Shitu with a note; 5xx does not", async () => {
  for (const [status, message, expectText] of [
    [402, "Insufficient Balance", /balance is insufficient \(HTTP 402\)/],
    [401, "invalid key", /API key is invalid \(HTTP 401\)/],
    [429, "rate limit", /rate limit exceeded \(HTTP 429\)/],
  ]) {
    const calls = stubFetch(withBoth(deepseekFail(status, message)));
    try {
      const r = await search.runImageSearch({ engine: "auto", image: "https://img.example/q.png", apiKey: "sk-test" });
      assert.equal(r.provider, "baidu-shitu");
      assert.equal(calls.filter((c) => c.url.includes("api.deepseek.com")).length, 1);
      assert.equal(calls.filter((c) => c.url.startsWith("https://graph.baidu.com/upload")).length, 1);
      assert.match(r.content, /Note: DeepSeek image search unavailable/);
      assert.match(r.content, expectText);
      assert.match(r.content, /used Baidu Shitu \(keyless\) instead/);
    } finally {
      restoreFetch();
    }
  }
  const calls = stubFetch(withBoth(deepseekFail(500, "internal error")));
  try {
    await assert.rejects(search.runImageSearch({ engine: "auto", image: "https://img.example/q.png", apiKey: "sk-test" }), /failed \(HTTP 500\)/);
    assert.equal(calls.filter((c) => c.url.startsWith("https://graph.baidu.com/upload")).length, 0, "transient DeepSeek errors do not fall back");
  } finally {
    restoreFetch();
  }
});

await check("auto: text-only and DeepSeek-only features need a DeepSeek key", async () => {
  stubFetch(withBoth(deepseekOk()));
  try {
    await assert.rejects(search.runImageSearch({ engine: "auto", query: "海报" }), /text_to_image \(search images by text\) needs a DeepSeek API key/);
    await assert.rejects(
      search.runImageSearch({ engine: "auto", image: pngFile, region: { x_min: 0.1, y_min: 0.1, x_max: 0.9, y_max: 0.9 } }),
      /region \(crop search\) needs a DeepSeek API key/,
    );
    await assert.rejects(search.runImageSearch({ engine: "auto", image: pngFile, needContent: true }), /need_content needs a DeepSeek API key/);
    const text = await search.runImageSearch({ engine: "auto", query: "海报", apiKey: "sk-test" });
    assert.equal(text.provider, "deepseek-image");
    const withRegion = await search.runImageSearch({ engine: "auto", image: pngFile, region: { x_min: 0.1, y_min: 0.1, x_max: 0.9, y_max: 0.9 }, apiKey: "sk-test" });
    assert.equal(withRegion.provider, "deepseek-image");
  } finally {
    restoreFetch();
  }
});

await check("explicit engines validate their own capabilities", async () => {
  stubFetch(withBoth(deepseekOk()));
  try {
    await assert.rejects(search.runImageSearch({ engine: "deepseek-image", image: pngFile }), /engine deepseek-image needs a DeepSeek API key/);
    await assert.rejects(search.runImageSearch({ engine: "baidu-shitu", query: "only text" }), /only supports search by image/);
    await assert.rejects(search.runImageSearch({ engine: "baidu-shitu", image: pngFile, region: { x_min: 0, y_min: 0, x_max: 0.5, y_max: 0.5 } }), /region .* only supported by engine deepseek-image/);
    await assert.rejects(search.runImageSearch({ engine: "baidu-shitu", image: pngFile, needContent: true }), /need_content is only supported by engine deepseek-image/);
    await assert.rejects(search.runImageSearch({ engine: "tracemoe", query: "no image" }), /tracemoe only supports search by image/);
    await assert.rejects(search.runImageSearch({ engine: "tracemoe", image: pngFile, region: { x_min: 0, y_min: 0, x_max: 0.5, y_max: 0.5 } }), /region .* only supported by engine deepseek-image/);
    const byBaidu = await search.runImageSearch({ engine: "baidu", image: "https://img.example/q.png", query: "hint", apiKey: "sk-test" });
    assert.equal(byBaidu.provider, "baidu-shitu", "explicit baidu ignores the DeepSeek key");
    assert.match(byBaidu.content, /searched by image only; the text query hint was ignored/);
  } finally {
    restoreFetch();
  }
});

await check("explicit tracemoe works keyless, and auto never selects it", async () => {
  const calls = stubFetch([
    { match: (u) => u.startsWith("https://api.trace.moe/search"), reply: { body: TRACEMOE_PAYLOAD } },
    ...withBoth(deepseekOk()),
  ]);
  try {
    const r = await search.runImageSearch({ engine: "tracemoe", image: pngFile, query: "hint" });
    assert.equal(r.provider, "tracemoe");
    assert.equal(r.sources.length, 2);
    assert.match(r.content, /Note: trace\.moe searched by image only; the text query hint was ignored/);
    assert.equal(calls.filter((c) => c.url.startsWith("https://api.trace.moe/")).length, 1);
    const autoNoKey = await search.runImageSearch({ engine: "auto", image: "https://img.example/q.png" });
    assert.equal(autoNoKey.provider, "baidu-shitu");
    const autoKey = await search.runImageSearch({ engine: "auto", image: "https://img.example/q.png", apiKey: "sk-test" });
    assert.equal(autoKey.provider, "deepseek-image");
    assert.equal(calls.filter((c) => c.url.startsWith("https://api.trace.moe/")).length, 1, "auto never calls trace.moe");
  } finally {
    restoreFetch();
  }
});

// ---- SauceNAO & IQDB fixtures & checks -------------------------------------
const SAUCENAO_PAYLOAD = (headerOverrides = {}) => ({
  header: {
    status: 0,
    short_limit: "4",
    short_remaining: 3,
    long_limit: "100",
    long_remaining: 99,
    ...headerOverrides,
  },
  results: [
    {
      header: {
        similarity: "92.45",
        thumbnail: "https://img1.saucenao.com/res/pixiv/123.jpg",
        index_name: "Index #5: Pixiv Images",
      },
      data: {
        ext_urls: ["https://www.pixiv.net/member_illust.php?mode=medium&illust_id=123456", "https://danbooru.donmai.us/posts/999"],
        title: "Starlight",
        pixiv_id: 123456,
        member_name: "ArtistA",
      },
    },
    {
      header: { similarity: "81.00", thumbnail: "https://img1.saucenao.com/res/pixiv/456.jpg" },
      data: { pixiv_id: 456789, eng_name: "NoExtUrl", member_name: "ArtistB" },
    },
    {
      // duplicate URL of first hit
      header: { similarity: "50.00" },
      data: { ext_urls: ["https://www.pixiv.net/member_illust.php?mode=medium&illust_id=123456"], title: "Dup" },
    },
  ],
});

await check("anime screenshot sub-intent calls trace.moe first with >=85% threshold and falls back otherwise", async () => {
  assert.equal(search.isAnimeScreenshotQuery("请问这张是哪部番？"), true);
  assert.equal(search.isAnimeScreenshotQuery("番剧截图 哪一集"), true);
  assert.equal(search.isAnimeScreenshotQuery("what anime is this screenshot from"), true);
  assert.equal(search.isAnimeScreenshotQuery("anime scene episode 3"), true);
  assert.equal(search.isAnimeScreenshotQuery("二次元插画找画师"), false);
  assert.equal(search.isAnimeScreenshotQuery("pixiv fanart"), false);
  assert.equal(search.isAnimeScreenshotQuery("app error screenshot"), false);

  // High similarity (>=85%) returns trace.moe immediately.
  const highPayload = {
    result: [
      {
        anilist: { id: 146210, siteUrl: "https://anilist.co/anime/146210", title: { chinese: "金装的维尔梅" } },
        episode: 6,
        from: 425,
        to: 428,
        similarity: 0.94,
        filename: "ep06.mp4",
      },
    ],
  };
  let calls = stubFetch([
    { match: (u) => u.startsWith("https://api.trace.moe/search"), reply: { body: highPayload } },
    ...withBoth(deepseekOk()),
  ]);
  try {
    const hit = await search.runImageSearch({
      engine: "auto",
      image: pngFile,
      query: "这张图是哪部番剧截图",
      saucenaoApiKey: "sn-test",
    });
    assert.equal(hit.provider, "tracemoe");
    assert.equal(calls.filter((c) => c.url.startsWith("https://api.trace.moe/")).length, 1);
    assert.equal(calls.filter((c) => c.url.includes("saucenao.com")).length, 0);
  } finally {
    restoreFetch();
  }

  // Low similarity (<85%) falls through to SauceNAO -> IQDB -> ... with explanatory note.
  const lowPayload = {
    result: [
      {
        anilist: { id: 42, title: { romaji: "Test Anime" }, siteUrl: "https://anilist.co/anime/42" },
        episode: 1,
        from: 10,
        to: 12,
        similarity: 0.62,
        filename: "low.mp4",
      },
    ],
  };
  calls = stubFetch([
    { match: (u) => u.startsWith("https://api.trace.moe/search"), reply: { body: lowPayload } },
    { match: (u) => u.startsWith("https://saucenao.com/search.php"), reply: { body: SAUCENAO_PAYLOAD() } },
  ]);
  try {
    const fb = await search.runImageSearch({
      engine: "auto",
      image: pngFile,
      query: "这是什么番的截图",
      saucenaoApiKey: "sn-test",
    });
    assert.equal(fb.provider, "saucenao");
    assert.equal(calls.filter((c) => c.url.startsWith("https://api.trace.moe/")).length, 1);
    assert.match(fb.content, /trace\.moe top similarity 62\.0% < 85%/);
  } finally {
    restoreFetch();
  }

  // Regular anime/illustration query does NOT touch trace.moe.
  calls = stubFetch([
    { match: (u) => u.startsWith("https://api.trace.moe/search"), reply: { body: TRACEMOE_PAYLOAD } },
    { match: (u) => u.startsWith("https://saucenao.com/search.php"), reply: { body: SAUCENAO_PAYLOAD() } },
  ]);
  try {
    const art = await search.runImageSearch({
      engine: "auto",
      image: pngFile,
      query: "二次元插画找画师",
      saucenaoApiKey: "sn-test",
    });
    assert.equal(art.provider, "saucenao");
    assert.equal(calls.filter((c) => c.url.startsWith("https://api.trace.moe/")).length, 0);
  } finally {
    restoreFetch();
  }
});

const IQDB_HTML = `
<html><body>
<div id="pages">
  <div><table><tr><th>Your image</th></tr><tr><td class="image"><img src="/user/tmp.jpg" alt="query"/></td></tr></table></div>
  <div><table>
    <tr><th>Best match</th></tr>
    <tr><td class="image"><a href="//danbooru.donmai.us/posts/111"><img src="/danbooru/a.jpg" alt="Rating: Safe"/></a></td></tr>
    <tr><td><span class="el">Danbooru</span></td></tr>
    <tr><td>1200×1600 [Safe]</td></tr>
    <tr><td>94% similarity</td></tr>
  </table></div>
  <div><table>
    <tr><th>Additional match</th></tr>
    <tr><td class="image"><a href="https://yande.re/post/show/222"><img src="//yande.re/thumb/222.jpg" alt="Night Sky"/></a></td></tr>
    <tr><td><span class="el">yande.re</span></td></tr>
    <tr><td>1920x1080 [Questionable]</td></tr>
    <tr><td>78% similarity</td></tr>
  </table></div>
  <div><table><tr><th>No relevant matches</th></tr></table></div>
</div>
</body></html>`;

const webpBuffer = () => {
  const b = Buffer.alloc(32);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(24, 4);
  b.write("WEBP", 8, "ascii");
  b.write("VP8 ", 12, "ascii");
  return b;
};

await check("SauceNAO mapping, URL GET, local PNG multipart POST, and quota cooldowns", async () => {
  saucenao.resetSaucenaoCooldown();
  const mapped = saucenao.mapSaucenaoResults(SAUCENAO_PAYLOAD(), 10);
  assert.equal(mapped.length, 2, "duplicate URLs are collapsed");
  assert.equal(mapped[0].url, "https://www.pixiv.net/member_illust.php?mode=medium&illust_id=123456");
  assert.equal(mapped[0].title, "Starlight");
  assert.equal(mapped[0].score, 0.9245);
  assert.match(mapped[0].snippet, /similarity 92\.5% · by ArtistA · mirrors: https:\/\/danbooru\.donmai\.us\/posts\/999/);
  assert.equal(mapped[1].url, "https://www.pixiv.net/artworks/456789", "falls back to pixiv_id");
  assert.equal(mapped[1].title, "NoExtUrl");

  await assert.rejects(saucenao.searchSaucenao(pngFile, { apiKey: "" }), (err) => err.class === "auth" && /SAUCENAO_API_KEY/.test(err.message));

  let calls = stubFetch([{ match: (u) => u.startsWith("https://saucenao.com/search.php"), reply: { body: SAUCENAO_PAYLOAD() } }]);
  try {
    const byUrl = await saucenao.searchSaucenao("https://img.example/art.png", { apiKey: "sn-key", count: 5 });
    assert.equal(byUrl.provider, "saucenao");
    assert.equal(byUrl.sources.length, 2);
    assert.match(byUrl.content, /short 3\/4, daily 99\/100/);
    assert.equal(calls[0].init.method, undefined, "URL mode uses GET");
    const u = new URL(calls[0].url);
    assert.equal(u.searchParams.get("output_type"), "2");
    assert.equal(u.searchParams.get("numres"), "5");
    assert.equal(u.searchParams.get("api_key"), "sn-key");
    assert.equal(u.searchParams.get("url"), "https://img.example/art.png");
  } finally {
    restoreFetch();
  }

  calls = stubFetch([{ match: (u) => u.startsWith("https://saucenao.com/search.php"), reply: { body: SAUCENAO_PAYLOAD({ short_remaining: 0 }) } }]);
  try {
    await saucenao.searchSaucenao(pngFile, { apiKey: "sn-key", count: 3 });
    assert.equal(calls[0].init.method, "POST");
    assert.match(calls[0].init.headers["content-type"], /^multipart\/form-data; boundary=----dshfs/);
    const bodyText = Buffer.from(calls[0].init.body).toString("latin1");
    assert.match(bodyText, /name="file"; filename="image\.png"/);
    assert.match(bodyText, /name="api_key"\r\n\r\nsn-key/);
    assert.equal(saucenao.isSaucenaoCoolingDown(), true, "short_remaining=0 triggers burst cooldown");
    assert.ok(saucenao.saucenaoCooldownRemainingMs() > 0 && saucenao.saucenaoCooldownRemainingMs() <= 30_000);
    await assert.rejects(saucenao.searchSaucenao(pngFile, { apiKey: "sn-key" }), (err) => err.class === "quota" && /cooling down/.test(err.message));
  } finally {
    restoreFetch();
    saucenao.resetSaucenaoCooldown();
  }

  saucenao.updateSaucenaoQuota({ short_remaining: 2, long_remaining: 0 }, 1000);
  assert.equal(saucenao.isSaucenaoCoolingDown(1000 + 60_000), true, "long_remaining=0 triggers 1h cooldown");
  assert.equal(saucenao.isSaucenaoCoolingDown(1000 + 3600_001), false);
  saucenao.resetSaucenaoCooldown();

  for (const [status, cls] of [[403, "auth"], [429, "quota"]]) {
    stubFetch([{ match: (u) => u.startsWith("https://saucenao.com/search.php"), reply: { status, body: "err" } }]);
    try {
      await assert.rejects(saucenao.searchSaucenao(pngFile, { apiKey: "bad" }), (err) => err.class === cls);
      if (status === 429) assert.equal(saucenao.isSaucenaoCoolingDown(), true);
    } finally {
      restoreFetch();
      saucenao.resetSaucenaoCooldown();
    }
  }
});

await check("IQDB HTML parsing, image validation, URL-to-bytes multipart upload, and bot-wall detection", async () => {
  const parsed = iqdb.parseIqdbResults(IQDB_HTML, 10);
  assert.equal(parsed.length, 2, "skips Your image and No relevant matches");
  assert.equal(parsed[0].url, "https://danbooru.donmai.us/posts/111", "normalizes protocol-relative URL");
  assert.equal(parsed[0].thumbnailUrl, "https://iqdb.org/danbooru/a.jpg", "normalizes root-relative thumbnail");
  assert.equal(parsed[0].site, "Danbooru");
  assert.equal(parsed[0].score, 0.94);
  assert.match(parsed[0].snippet, /Best match · similarity 94% · 1200×1600 · Safe · Danbooru/);
  assert.equal(parsed[1].url, "https://yande.re/post/show/222");
  assert.equal(parsed[1].title, "Night Sky");
  assert.equal(parsed[1].score, 0.78);

  const webpFile = path.join(tmp, "bad.webp");
  fs.writeFileSync(webpFile, webpBuffer());
  const hugeSideFile = path.join(tmp, "huge-side.png");
  fs.writeFileSync(hugeSideFile, png(8000, 100));
  const hugeByteFile = path.join(tmp, "huge-bytes.png");
  fs.writeFileSync(hugeByteFile, Buffer.concat([png(16, 16), Buffer.alloc(iqdb.IQDB_MAX_BYTES)]));

  await assert.rejects(iqdb.searchIqdb(webpFile), (err) => err.class === "invalid-response" && /JPEG, PNG, or GIF/.test(err.message));
  await assert.rejects(iqdb.searchIqdb(hugeSideFile), (err) => err.class === "invalid-response" && /7500x7500/.test(err.message));
  await assert.rejects(iqdb.searchIqdb(hugeByteFile), (err) => err.class === "invalid-response" && /8,192 KB/.test(err.message));

  // Public IP literal avoids real DNS lookup in offline tests.
  const calls = stubFetch([
    { match: (u) => u === "https://93.184.216.34/a.png", reply: { body: png(40, 30) } },
    { match: (u) => u === "https://iqdb.org/", reply: { body: IQDB_HTML } },
  ]);
  try {
    const r = await iqdb.searchIqdb("https://93.184.216.34/a.png", { count: 5 });
    assert.equal(r.provider, "iqdb");
    assert.equal(r.sources.length, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].init.method, "POST");
    assert.match(calls[1].init.headers["content-type"], /^multipart\/form-data; boundary=----dshfs/);
    const bodyText = Buffer.from(calls[1].init.body).toString("latin1");
    assert.match(bodyText, /name="MAX_FILE_SIZE"\r\n\r\n8388608/);
    assert.match(bodyText, /name="file"; filename="image\.png"/);
    assert.ok(bodyText.includes("\x89PNG"));
  } finally {
    restoreFetch();
  }

  stubFetch([
    { match: (u) => u === "https://iqdb.org/", reply: { body: "<html><title>Just a moment...</title>cf-turnstile</html>" } },
  ]);
  try {
    await assert.rejects(iqdb.searchIqdb(pngFile), (err) => err.class === "bot-wall" && /bot-check/.test(err.message));
  } finally {
    restoreFetch();
  }
  stubFetch([
    { match: (u) => u === "https://93.184.216.34/redir.png", reply: { status: 302, headers: { location: "http://127.0.0.1/secret.png" }, body: "" } },
  ]);
  try {
    await assert.rejects(iqdb.searchIqdb("https://93.184.216.34/redir.png"), /private|SSRF|loopback/i);
  } finally {
    restoreFetch();
  }
});

await check("auto routing: anime queries prefer SauceNAO -> IQDB -> DeepSeek -> Baidu; general queries prefer DeepSeek -> Baidu", async () => {
  saucenao.resetSaucenaoCooldown();
  assert.equal(search.isAnimeImageQuery("找画师 pixiv 原图出处"), true);
  assert.equal(search.isAnimeImageQuery("anime fanart source"), true);
  assert.equal(search.isAnimeImageQuery("产品包装盒"), false);
  assert.equal(search.isAnimeImageQuery(""), false);

  // 1) Anime + SauceNAO key -> SauceNAO
  let calls = stubFetch([
    { match: (u) => u.startsWith("https://saucenao.com/"), reply: { body: SAUCENAO_PAYLOAD() } },
    { match: (u) => u.startsWith("https://iqdb.org/"), reply: { body: IQDB_HTML } },
    ...withBoth(deepseekOk()),
  ]);
  try {
    const r = await search.runImageSearch({ engine: "auto", image: pngFile, query: "找这张插画画师", apiKey: "sk-ds", saucenaoApiKey: "sn-key" });
    assert.equal(r.provider, "saucenao");
    assert.equal(calls.length, 1);
  } finally {
    restoreFetch();
  }

  // 2) Anime without SauceNAO key -> IQDB
  calls = stubFetch([
    { match: (u) => u.startsWith("https://iqdb.org/"), reply: { body: IQDB_HTML } },
    ...withBoth(deepseekOk()),
  ]);
  try {
    const r = await search.runImageSearch({ engine: "auto", image: pngFile, query: "pixiv 同人图求出处", apiKey: "sk-ds" });
    assert.equal(r.provider, "iqdb");
    assert.equal(calls.length, 1);
  } finally {
    restoreFetch();
  }

  // 3) Anime while SauceNAO is cooling down -> skips SauceNAO directly to IQDB
  saucenao.updateSaucenaoQuota({ short_remaining: 0 });
  calls = stubFetch([
    { match: (u) => u.startsWith("https://saucenao.com/"), reply: { status: 500, body: "should not be called" } },
    { match: (u) => u.startsWith("https://iqdb.org/"), reply: { body: IQDB_HTML } },
  ]);
  try {
    const r = await search.runImageSearch({ engine: "auto", image: pngFile, query: "anime fanart", saucenaoApiKey: "sn-key" });
    assert.equal(r.provider, "iqdb");
    assert.equal(calls.filter((c) => c.url.includes("saucenao.com")).length, 0);
  } finally {
    restoreFetch();
    saucenao.resetSaucenaoCooldown();
  }

  // 4) Anime when IQDB hits bot-wall -> DeepSeek (with key) -> Baidu (without key)
  calls = stubFetch([
    { match: (u) => u.startsWith("https://iqdb.org/"), reply: { body: "<html>captcha challenge</html>" } },
    ...withBoth(deepseekOk()),
  ]);
  try {
    const withDs = await search.runImageSearch({ engine: "auto", image: pngFile, query: "二次元立绘", apiKey: "sk-ds" });
    assert.equal(withDs.provider, "deepseek-image");
    assert.match(withDs.content, /IQDB unavailable.*fell back to DeepSeek/i);
    const noKey = await search.runImageSearch({ engine: "auto", image: pngFile, query: "二次元立绘" });
    assert.equal(noKey.provider, "baidu-shitu");
    assert.match(noKey.content, /IQDB unavailable.*Baidu Shitu/i);
  } finally {
    restoreFetch();
  }

  // 5) General query never calls SauceNAO or IQDB
  calls = stubFetch([
    { match: (u) => u.startsWith("https://saucenao.com/"), reply: { status: 500, body: "nope" } },
    { match: (u) => u.startsWith("https://iqdb.org/"), reply: { status: 500, body: "nope" } },
    ...withBoth(deepseekOk()),
  ]);
  try {
    const r1 = await search.runImageSearch({ engine: "auto", image: "https://img.example/shoe.png", query: "运动鞋同款", apiKey: "sk-ds", saucenaoApiKey: "sn-key" });
    assert.equal(r1.provider, "deepseek-image");
    const r2 = await search.runImageSearch({ engine: "auto", image: "https://img.example/shoe.png", saucenaoApiKey: "sn-key" });
    assert.equal(r2.provider, "baidu-shitu");
    assert.equal(calls.filter((c) => /saucenao\.com|iqdb\.org/.test(c.url)).length, 0);
  } finally {
    restoreFetch();
  }
});

// ---- Google Cloud Vision & Google Lens (SerpApi) checks -------------------
const VISION_PAYLOAD = {
  responses: [
    {
      webDetection: {
        bestGuessLabels: [{ label: "red sneaker" }],
        webEntities: [{ description: "Running shoe", score: 0.91 }],
        pagesWithMatchingImages: [
          {
            url: "https://shop.example/shoe",
            pageTitle: "<b>Red Sneaker</b>",
            fullMatchingImages: [{ url: "https://cdn.example/full.jpg" }],
          },
        ],
        fullMatchingImages: [{ url: "https://cdn.example/full-only.jpg" }],
        partialMatchingImages: [{ url: "https://cdn.example/partial.jpg" }],
        visuallySimilarImages: [{ url: "https://cdn.example/sim.jpg" }],
      },
    },
  ],
};

const LENS_PAYLOAD = {
  knowledge_graph: [{ title: "Nike Pegasus", subtitle: "Running shoes" }],
  exact_matches: [
    { link: "https://exact.example/item", title: "Exact Shoe", source: "ExactShop", price: { value: "$120" }, in_stock: true, thumbnail: "https://cdn.example/t1.jpg" },
  ],
  visual_matches: [
    { link: "https://visual.example/item", title: "Visual Shoe", source: "VisShop", thumbnail: "https://cdn.example/t2.jpg" },
  ],
  related_content: [
    { link: "https://related.example/q", query: "Red running shoes" },
  ],
};

await check("Google Cloud Vision uses x-goog-api-key header, maps WEB_DETECTION, and classifies errors", async () => {
  await assert.rejects(googleVision.searchGoogleVision(pngFile, { apiKey: "" }), (err) => err.class === "auth" && /GOOGLE_VISION_API_KEY/.test(err.message));

  let calls = stubFetch([{ match: (u) => u === "https://vision.googleapis.com/v1/images:annotate", reply: { body: VISION_PAYLOAD } }]);
  try {
    const r = await googleVision.searchGoogleVision("https://img.example/shoe.png", { apiKey: "gv-secret-123", count: 10 });
    assert.equal(r.provider, "google-vision");
    assert.equal(calls[0].url.includes("gv-secret-123"), false, "key must travel in header, never URL");
    assert.equal(calls[0].init.headers["x-goog-api-key"], "gv-secret-123");
    assert.deepEqual(JSON.parse(calls[0].init.body).requests[0].image, { source: { imageUri: "https://img.example/shoe.png" } });
    assert.equal(r.sources[0].url, "https://shop.example/shoe");
    assert.equal(r.sources[0].title, "Red Sneaker");
    assert.equal(r.sources[0].snippet, "full matching image on page");
    assert.equal(r.sources.length, 4);
    assert.match(r.content, /Best guess: red sneaker/);
    assert.match(r.content, /Entities: Running shoe \(0\.91\)/);
  } finally {
    restoreFetch();
  }

  calls = stubFetch([{ match: (u) => u === "https://vision.googleapis.com/v1/images:annotate", reply: { body: VISION_PAYLOAD } }]);
  try {
    await googleVision.searchGoogleVision(pngFile, { apiKey: "gv-secret-123" });
    assert.ok(JSON.parse(calls[0].init.body).requests[0].image.content.length > 10, "local file sends base64 content");
  } finally {
    restoreFetch();
  }

  for (const [status, cls] of [[403, "auth"], [429, "quota"], [503, "transient"]]) {
    stubFetch([{ match: (u) => u.startsWith("https://vision.googleapis.com/"), reply: { status, body: { error: { message: "bad gv-secret-123" } } } }]);
    try {
      await assert.rejects(googleVision.searchGoogleVision(pngFile, { apiKey: "gv-secret-123" }), (err) => {
        assert.equal(err.class, cls);
        assert.equal(err.message.includes("gv-secret-123"), false, "key must be redacted from errors");
        return true;
      });
    } finally {
      restoreFetch();
    }
  }
});

await check("Google Lens (SerpApi) requires URL, maps matches, handles 429, and strictly redacts api_key", async () => {
  await assert.rejects(googleLens.searchGoogleLens("https://img.example/shoe.png", { apiKey: "" }), (err) => err.class === "auth" && /SERPAPI_API_KEY/.test(err.message));
  await assert.rejects(googleLens.searchGoogleLens(pngFile, { apiKey: "sp-secret-999" }), (err) => err.class === "invalid-response" && /public http\(s\) image URL/.test(err.message));

  const calls = stubFetch([{ match: (u) => u.startsWith("https://serpapi.com/search.json"), reply: { body: LENS_PAYLOAD } }]);
  try {
    const r = await googleLens.searchGoogleLens("https://img.example/shoe.png", { apiKey: "sp-secret-999", query: "跑鞋", count: 10 });
    assert.equal(r.provider, "google-lens");
    const u = new URL(calls[0].url);
    assert.equal(u.searchParams.get("engine"), "google_lens");
    assert.equal(u.searchParams.get("url"), "https://img.example/shoe.png");
    assert.equal(u.searchParams.get("hl"), "zh-cn");
    assert.equal(u.searchParams.get("api_key"), "sp-secret-999");
    assert.deepEqual(r.sources.map((s) => s.url), ["https://exact.example/item", "https://visual.example/item", "https://related.example/q"]);
    assert.match(r.sources[0].snippet, /exact match · ExactShop · \$120 · in stock/);
    assert.match(r.content, /Knowledge graph: Nike Pegasus — Running shoes/);
  } finally {
    restoreFetch();
  }

  stubFetch([{ match: (u) => u.startsWith("https://serpapi.com/"), reply: { status: 429, body: { error: "Your account has run out of searches api_key=sp-secret-999" } } }]);
  try {
    await assert.rejects(googleLens.searchGoogleLens("https://img.example/shoe.png", { apiKey: "sp-secret-999" }), (err) => {
      assert.equal(err.class, "quota");
      assert.equal(err.message.includes("sp-secret-999"), false, "api_key must be scrubbed from 429 errors");
      assert.match(err.message, /api_key=\*\*\*/);
      return true;
    });
  } finally {
    restoreFetch();
  }

  // Network throw quoting full URL must also redact api_key
  globalThis.fetch = async (url) => { throw new Error(`connect failed for ${url}`); };
  try {
    await assert.rejects(googleLens.searchGoogleLens("https://img.example/shoe.png", { apiKey: "sp-secret-999" }), (err) => {
      assert.equal(err.class, "transient");
      assert.equal(err.message.includes("sp-secret-999"), false, "api_key must be scrubbed from fetch throws");
      return true;
    });
  } finally {
    restoreFetch();
  }

  stubFetch([{ match: (u) => u.startsWith("https://serpapi.com/"), reply: { body: { error: "Google hasn't returned any results for this query." } } }]);
  try {
    const empty = await googleLens.searchGoogleLens("https://img.example/shoe.png", { apiKey: "sp-secret-999" });
    assert.equal(empty.sources.length, 0);
  } finally {
    restoreFetch();
  }
});

await check("auto routing (cheaper first): DeepSeek -> Cloud Vision -> Baidu -> Google Lens only on 0 hits for URLs", async () => {
  // 1) DeepSeek 402 -> Cloud Vision succeeds (Baidu & Lens untouched)
  let calls = stubFetch([
    { match: (u) => u.startsWith("https://api.deepseek.com/"), reply: deepseekFail(402, "no balance") },
    { match: (u) => u.startsWith("https://vision.googleapis.com/"), reply: { body: VISION_PAYLOAD } },
    { match: (u) => u.startsWith("https://serpapi.com/"), reply: { body: LENS_PAYLOAD } },
    ...baiduRoutes(),
  ]);
  try {
    const r = await search.runImageSearch({
      engine: "auto",
      image: "https://img.example/shoe.png",
      apiKey: "sk-ds",
      googleVisionApiKey: "gv-key",
      serpapiApiKey: "sp-key",
    });
    assert.equal(r.provider, "google-vision");
    assert.match(r.content, /used Google Cloud Vision instead/);
    assert.equal(calls.filter((c) => /serpapi\.com|graph\.baidu\.com/.test(c.url)).length, 0);
  } finally {
    restoreFetch();
  }

  // 2) Baidu returns hits -> Google Lens is NOT called (preserves 250/mo quota)
  calls = stubFetch([
    { match: (u) => u.startsWith("https://serpapi.com/"), reply: { status: 500, body: "must not burn quota" } },
    ...baiduRoutes(),
  ]);
  try {
    const r = await search.runImageSearch({ engine: "auto", image: "https://img.example/shoe.png", serpapiApiKey: "sp-key" });
    assert.equal(r.provider, "baidu-shitu");
    assert.equal(calls.filter((c) => c.url.includes("serpapi.com")).length, 0);
  } finally {
    restoreFetch();
  }

  // 3) Baidu returns 0 hits + URL image -> escalates to Google Lens
  calls = stubFetch([
    { match: (u) => u.startsWith("https://graph.baidu.com/upload"), reply: { body: { status: 0, msg: "Success", data: { url: "https://graph.baidu.com/s?card_key=&session_id=1&sign=abc" } } } },
    { match: (u) => u.startsWith("https://graph.baidu.com/s?"), reply: { body: "<html>no card data</html>" } },
    { match: (u) => u.startsWith("https://serpapi.com/"), reply: { body: LENS_PAYLOAD } },
  ]);
  try {
    const r = await search.runImageSearch({ engine: "auto", image: "https://img.example/hard.png", serpapiApiKey: "sp-key" });
    assert.equal(r.provider, "google-lens");
    assert.match(r.content, /escalated to Google Lens \(SerpApi\)/);
  } finally {
    restoreFetch();
  }

  // 4) Baidu returns 0 hits + local file -> does NOT call Google Lens (URL-only)
  calls = stubFetch([
    { match: (u) => u.startsWith("https://graph.baidu.com/upload"), reply: { body: { status: 0, msg: "Success", data: { url: "https://graph.baidu.com/s?card_key=&session_id=1&sign=abc" } } } },
    { match: (u) => u.startsWith("https://graph.baidu.com/s?"), reply: { body: "<html>no card data</html>" } },
    { match: (u) => u.startsWith("https://serpapi.com/"), reply: { status: 500, body: "must not be called for local file" } },
  ]);
  try {
    const r = await search.runImageSearch({ engine: "auto", image: pngFile, serpapiApiKey: "sp-key" });
    assert.equal(r.provider, "baidu-shitu");
    assert.equal(r.sources.length, 0);
    assert.equal(calls.filter((c) => c.url.includes("serpapi.com")).length, 0);
  } finally {
    restoreFetch();
  }
});

await check("tool schema, prompt copy and MCP expose the engine parameter", async () => {
  const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  assert.match(index, /enum: \["auto", "deepseek-image", "google-vision", "google-lens", "saucenao", "iqdb", "baidu-shitu", "tracemoe"\]/);
  for (const lang of ["en", "zh", "ru"]) {
    const copy = toolCopy(lang, "image_search");
    assert.ok(copy.params.engine, `${lang} engine param copy is missing`);
    assert.ok(copy.description.length > 40);
  }
  assert.match(toolCopy("zh", "image_search").description, /百度识图/);
  assert.match(toolCopy("en", "image_search").description, /Baidu Shitu/);
  assert.match(toolCopy("en", "image_search").description, /tracemoe/);
  const handler = createMcpHandler({
    version: "9.9.9",
    imageSearch: async (args) => ({ provider: "baidu-shitu", type: "image_to_image", sources: [], engine: args.engine }),
  });
  const list = await handler({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const tool = list.result.tools.find((entry) => entry.name === "image_search");
  assert.deepEqual(tool.inputSchema.properties.engine.enum, ["auto", "deepseek-image", "google-vision", "google-lens", "saucenao", "iqdb", "baidu-shitu", "tracemoe"]);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`OK: ${checks} image engine checks passed`);
