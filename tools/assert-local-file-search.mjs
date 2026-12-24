// Local file search module: read-only traversal, filtering, context and guards.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { searchLocalFiles, formatLocalFileResults, LOCAL_SEARCH_MAX_FILE_BYTES } from "../lib/local_file_search.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fs-local-search-"));
const root = path.join(tmp, "root");
const write = (rel, content) => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
};

write("notes.md", "# Notes\nfirst localkeyword line\nsecond context line\nlast line\n");
write("src/app.js", "const a = 1;\n// LOCALKEYWORD in code\nconst b = 2;\n");
write("src/deep/util.ts", "export const marker = 'localkeyword';\n");
write("node_modules/pkg/index.js", "localkeyword ignored package\n");
write(".hidden/secret.md", "localkeyword ignored hidden\n");
write(".env", "localkeyword secret\n");
write("credentials.json", "localkeyword secret\n");
fs.writeFileSync(path.join(root, "binary.bin"), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("localkeyword")]));
write("large.txt", "localkeyword " + "x".repeat(LOCAL_SEARCH_MAX_FILE_BYTES + 10));

try {
  await check("finds matches case-insensitively with line, context and relative path", async () => {
    const result = await searchLocalFiles({ query: "localkeyword", path: root });
    assert.equal(result.root, fs.realpathSync(root));
    assert.deepEqual(
      result.matches.map((m) => `${m.path}:${m.line}`),
      ["notes.md:2", "src/app.js:2", "src/deep/util.ts:1"],
    );
    assert.equal(result.matches[0].text, "first localkeyword line");
    assert.deepEqual(result.matches[0].context, [
      { line: 1, text: "# Notes" },
      { line: 3, text: "second context line" },
    ]);
    assert.equal(result.filesScanned, 4);
    assert.equal(result.truncated, false);
  });

  await check("skips hidden, dependency, binary, secret and oversized files", async () => {
    const result = await searchLocalFiles({ query: "localkeyword", path: root, maxResults: 50 });
    const paths = result.matches.map((m) => m.path);
    assert.equal(paths.some((p) => p.includes("node_modules")), false);
    assert.equal(paths.some((p) => p.startsWith(".hidden")), false);
    assert.equal(paths.includes(".env"), false);
    assert.equal(paths.includes("credentials.json"), false);
    assert.equal(paths.includes("binary.bin"), false);
    assert.equal(paths.includes("large.txt"), false);
  });

  await check("glob filters relative paths and basenames", async () => {
    const markdown = await searchLocalFiles({ query: "localKeyword", path: root, glob: "*.md" });
    assert.deepEqual(markdown.matches.map((m) => m.path), ["notes.md"]);
    const js = await searchLocalFiles({ query: "localkeyword", path: root, glob: "**/*.js" });
    assert.deepEqual(js.matches.map((m) => m.path), ["src/app.js"]);
    const deep = await searchLocalFiles({ query: "localkeyword", path: root, glob: "src/**/*.ts" });
    assert.deepEqual(deep.matches.map((m) => m.path), ["src/deep/util.ts"]);
  });

  await check("caseSensitive and regex options work", async () => {
    const sensitive = await searchLocalFiles({ query: "LOCALKEYWORD", path: root, caseSensitive: true });
    assert.deepEqual(sensitive.matches.map((m) => `${m.path}:${m.line}`), ["src/app.js:2"]);
    const regex = await searchLocalFiles({ query: "local(keyword)\\s+line", path: root, regex: true });
    assert.deepEqual(regex.matches.map((m) => `${m.path}:${m.line}`), ["notes.md:2"]);
    await assert.rejects(() => searchLocalFiles({ query: "(", path: root, regex: true }), /invalid regular expression/);
  });

  await check("maxResults truncates and contextLines=0 omits context", async () => {
    const limited = await searchLocalFiles({ query: "localkeyword", path: root, maxResults: 1, contextLines: 0 });
    assert.equal(limited.matches.length, 1);
    assert.equal(limited.truncated, true);
    assert.deepEqual(limited.matches[0].context, []);
  });

  await check("a single file path can be searched directly", async () => {
    const file = path.join(root, "notes.md");
    const result = await searchLocalFiles({ query: "localkeyword", path: file });
    assert.deepEqual(result.matches.map((m) => `${m.path}:${m.line}`), ["notes.md:2"]);
  });

  await check("validates query and path, and respects a pre-aborted signal", async () => {
    await assert.rejects(() => searchLocalFiles({}), /query is required/);
    await assert.rejects(() => searchLocalFiles({ query: "x", path: path.join(tmp, "missing") }), /path not found/);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => searchLocalFiles({ query: "x", path: root, signal: controller.signal }), /aborted/);
  });

  await check("formatLocalFileResults renders paths, lines, context and truncation", () => {
    const text = formatLocalFileResults({
      root,
      query: "q",
      truncated: true,
      filesScanned: 2,
      matches: [{ path: "notes.md", line: 2, text: "hit", context: [{ line: 1, text: "before" }] }],
    });
    assert.match(text, /notes\.md:2: hit/);
    assert.match(text, /1: before/);
    assert.match(text, /truncated/);
    const empty = formatLocalFileResults({ root, query: "none", truncated: false, filesScanned: 0, matches: [] });
    assert.match(empty, /No local file matches/);
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`OK: ${checks} local file search checks passed`);
