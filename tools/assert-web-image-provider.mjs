// DSH 0.4.1-alpha.2 WebImageSearchProvider adapter: request/result mapping and
// provider wiring for the host's native web_search image mode.
import assert from "node:assert/strict";
import fs from "node:fs";
import { toImageSearchArgs, mapWebImageSearchResult } from "../lib/web_image_search.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const root = new URL("..", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");

check("maps URL image requests to runImageSearch args", () => {
  assert.deepEqual(
    toImageSearchArgs({
      query: "  red fox  ",
      image: { kind: "url", url: " https://img.example/fox.jpg " },
      maxResults: 4,
    }),
    { query: "red fox", image: "https://img.example/fox.jpg", count: 4 }
  );
});

check("maps bytes image requests to base64", () => {
  assert.deepEqual(
    toImageSearchArgs({ image: { kind: "bytes", data: Uint8Array.from([1, 2, 3, 4]) } }),
    { query: "", image: "AQIDBA==", count: 10 }
  );
});

check("maps text-only requests and bounds maxResults", () => {
  assert.deepEqual(toImageSearchArgs({ query: "cat", maxResults: 1 }), { query: "cat", count: 1 });
  assert.equal(toImageSearchArgs({ query: "cat", maxResults: 999 }).count, 50);
  assert.equal(toImageSearchArgs({ query: "cat", maxResults: 0 }).count, 10);
  assert.equal(toImageSearchArgs({ query: "cat", maxResults: "3" }).count, 3);
});

check("maps DSH region coordinates to snake_case", () => {
  assert.deepEqual(
    toImageSearchArgs({
      query: "where is this",
      image: { kind: "url", url: "https://img.example/a.jpg" },
      region: { xMin: 0.1, yMin: 0.2, xMax: 0.8, yMax: 0.9 },
    }),
    {
      query: "where is this",
      image: "https://img.example/a.jpg",
      region: { x_min: 0.1, y_min: 0.2, x_max: 0.8, y_max: 0.9 },
      count: 10,
    }
  );
});

check("rejects empty requests and malformed image inputs", () => {
  assert.throws(() => toImageSearchArgs({}), /query or image is required/);
  assert.throws(() => toImageSearchArgs({ query: "   " }), /query or image is required/);
  assert.throws(() => toImageSearchArgs({ image: { kind: "url", url: "  " } }), /image\.url is required/);
  assert.throws(() => toImageSearchArgs({ image: { kind: "bytes", data: new Uint8Array() } }), /image\.data is empty/);
  assert.throws(() => toImageSearchArgs({ image: { kind: "bytes", data: "AQIDBA==" } }), /image\.data must be a Uint8Array/);
  assert.throws(() => toImageSearchArgs({ image: { kind: "file", path: "x.png" } }), /image\.kind must be/);
});

check("maps image results to DSH WebImageSearchResult", () => {
  assert.deepEqual(
    mapWebImageSearchResult({
      provider: "deepseek-image",
      content: "ignored",
      sources: [
        {
          url: "https://page.example/a",
          title: "A",
          snippet: "S",
          publishedAt: "2027-01-01",
          imageUrl: "https://img.example/a.jpg",
          thumbnailUrl: "https://img.example/a-thumb.jpg",
          imageOriginUrl: "https://origin.example/a.jpg",
          imageAlt: "A alt",
        },
      ],
    }),
    {
      sources: [
        {
          url: "https://page.example/a",
          title: "A",
          snippet: "S",
          publishedAt: "2027-01-01",
          image: {
            url: "https://img.example/a.jpg",
            thumbnailUrl: "https://img.example/a-thumb.jpg",
            originUrl: "https://origin.example/a.jpg",
            alt: "A alt",
          },
        },
      ],
      truncated: false,
    }
  );
});

check("drops sources without an image and fields outside the DSH contract", () => {
  const mapped = mapWebImageSearchResult({
    sources: [
      {
        url: "https://page.example/a",
        title: "A",
        site: "site",
        score: 0.9,
        authority: 3,
        content: [{ type: "text", text: "ignored" }],
        imageOriginUrl: "https://origin.example/a.jpg",
      },
      {
        url: "https://page.example/b",
        title: "thumbnail only",
        thumbnailUrl: "https://img.example/b-thumb.jpg",
      },
      { url: "https://page.example/c", title: "no image" },
      { title: "no page url", imageUrl: "https://img.example/d.jpg" },
    ],
  });
  assert.deepEqual(mapped, {
    sources: [
      {
        url: "https://page.example/a",
        title: "A",
        image: { url: "https://origin.example/a.jpg", originUrl: "https://origin.example/a.jpg" },
      },
      {
        url: "https://page.example/b",
        title: "thumbnail only",
        image: { url: "https://img.example/b-thumb.jpg", thumbnailUrl: "https://img.example/b-thumb.jpg" },
      },
    ],
    truncated: false,
  });
  for (const source of mapped.sources) {
    assert.deepEqual(Object.keys(source).filter((key) => !["url", "title", "snippet", "publishedAt", "image"].includes(key)), []);
  }
});

check("truncates mapped sources to maxResults and reports it", () => {
  const raw = {
    sources: [1, 2, 3].map((n) => ({
      url: `https://page.example/${n}`,
      title: String(n),
      imageUrl: `https://img.example/${n}.jpg`,
    })),
  };
  const cut = mapWebImageSearchResult(raw, { maxResults: 2 });
  assert.equal(cut.sources.length, 2);
  assert.equal(cut.truncated, true);
  assert.equal(raw.sources.length, 3, "input result must not be mutated");
  const all = mapWebImageSearchResult(raw, { maxResults: 10 });
  assert.equal(all.sources.length, 3);
  assert.equal(all.truncated, false);
  const unbounded = mapWebImageSearchResult(raw);
  assert.equal(unbounded.sources.length, 3);
  assert.equal(unbounded.truncated, false);
  assert.deepEqual(mapWebImageSearchResult(null), { sources: [], truncated: false });
});

check("strips lone surrogates from mapped strings", () => {
  const mapped = mapWebImageSearchResult({
    sources: [
      {
        url: "https://page.example/a",
        title: "bad\uD800title",
        snippet: "bad\uDC00snippet",
        imageUrl: "https://img.example/a.jpg",
        imageAlt: "alt\uD800text",
      },
    ],
  });
  assert.equal(mapped.sources[0].title, "bad\uFFFDtitle");
  assert.equal(mapped.sources[0].snippet, "bad\uFFFDsnippet");
  assert.equal(mapped.sources[0].image.alt, "alt\uFFFDtext");
});

check("provider exposes searchImages wired to runImageSearch", () => {
  const server = read("src/server/index.js");
  assert.match(server, /import\s*\{[^}]*toImageSearchArgs[^}]*mapWebImageSearchResult[^}]*\}\s*from\s*"\.\.\/\.\.\/lib\/web_image_search\.js"/);
  const start = server.indexOf("const provider = {");
  const end = server.indexOf("const runEngineTest = async", start);
  assert.ok(start > 0 && end > start, "provider object exists");
  const provider = server.slice(start, end);
  assert.match(provider, /async searchImages\(request, signal\)\s*\{/);
  assert.match(provider, /const args = toImageSearchArgs\(request\);/);
  assert.match(provider, /activityScoped\(\s*\{\s*query: args\.query \|\| \(args\.image \? "\[image\]" : ""\),\s*engine: \(value\) => value\?\.provider \?\? "deepseek-image",\s*mode: "image",/);
  assert.match(provider, /engine: "auto",/);
  assert.match(provider, /runImageSearch\(\{/);
  assert.match(provider, /needContent: false,/);
  assert.match(provider, /return mapWebImageSearchResult\(result, \{ maxResults: request\?\.maxResults \}\);/);
});

console.log(`OK: ${checks} web image provider checks passed`);
