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
        return {
          ok: status >= 200 && status < 300,
          status,
          text: async () => (typeof out.body === "string" ? out.body : JSON.stringify(out.body ?? "")),
          json: async () => (typeof out.body === "string" ? JSON.parse(out.body) : out.body),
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

await check("image engine registry: DeepSeek keyed, Baidu keyless fallback, trace.moe explicit-only", () => {
  assert.deepEqual([...search.IMAGE_ENGINE_IDS], ["deepseek-image", "baidu-shitu", "tracemoe"]);
  const deepseek = search.imageEngineMeta("deepseek-image");
  assert.equal(deepseek.keyless, false);
  assert.equal(deepseek.region, true);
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
  assert.equal(search.normalizeImageEngine("baidu"), "baidu-shitu");
  assert.equal(search.normalizeImageEngine("trace.moe"), "tracemoe");
  assert.equal(search.normalizeImageEngine("deepseek"), "deepseek-image");
  assert.throws(() => search.normalizeImageEngine("google-lens"), /unknown image search engine/);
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

await check("tool schema, prompt copy and MCP expose the engine parameter", async () => {
  const index = fs.readFileSync(new URL("lib/index.js", root), "utf8");
  assert.match(index, /enum: \["auto", "deepseek-image", "baidu-shitu", "tracemoe"\]/);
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
  assert.deepEqual(tool.inputSchema.properties.engine.enum, ["auto", "deepseek-image", "baidu-shitu", "tracemoe"]);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`OK: ${checks} image engine checks passed`);
