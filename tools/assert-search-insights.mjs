// Search insights: multi-engine consensus metadata, activity consensus badges
// and Markdown export of one search activity record.
import assert from "node:assert/strict";
import fs from "node:fs";
import { consensusOf } from "../lib/multi_policy.js";
import { activityMarkdown } from "../lib/activity_markdown.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const root = new URL("..", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");

check("consensusOf marks sources returned by 2+ engines as consensus", () => {
  assert.equal(consensusOf({ engines: ["bing", "exa"] }), "consensus");
  assert.equal(consensusOf({ seenIn: ["bing", "ddg"] }), "consensus");
  assert.equal(consensusOf({ engines: ["bing"] }), "single");
  assert.equal(consensusOf({ engines: [] }), "single");
  assert.equal(consensusOf({ corroboration: 3 }), "consensus");
  assert.equal(consensusOf(null), "single");
});

check("DSH and MCP multi-search results carry consensus fields and render them", () => {
  const dsh = read("src/server/index.js");
  assert.match(dsh, /out\.consensus = consensusOf\(\{ seenIn: out\.seenIn \}\);/);
  assert.match(dsh, /out\.corroboration = seenInSet\.size;/);
  assert.match(dsh, /consensus: \{ type: "string" \}/);
  assert.match(dsh, /\[consensus ×\$\{/);
  const mcp = read("lib/mcp_server.js");
  assert.match(mcp, /existing\.consensus = consensusOf\(existing\);/);
  assert.match(mcp, /consensus: consensusOf\(\{ engines: \[result\.engine\] \}\)/);
  assert.match(mcp, /\[consensus ×\$\{/);
});

check("activityMarkdown exports query, engines and sources as Markdown", () => {
  const md = activityMarkdown({
    query: "DeepSeek [test]",
    startedAt: Date.parse("2027-01-01T00:00:00.000Z"),
    totalResults: 2,
    cache: "hit",
    engines: [{ id: "bing", status: "ok", count: 2 }, { id: "ddg", status: "failed" }],
    sources: [
      { title: "A [1]", url: "https://a.example/1", host: "a.example", engines: ["bing", "ddg"] },
      { title: "B", url: "https://b.example/2" },
    ],
  });
  assert.ok(md.startsWith("# DeepSeek [test]\n"));
  assert.match(md, /- Time: 2027-01-01T00:00:00\.000Z/);
  assert.match(md, /- Cache: hit/);
  assert.match(md, /- bing: ok \(2\)/);
  assert.match(md, /- ddg: failed/);
  assert.match(md, /1\. \[A \\\[1\\\]\]\(https:\/\/a\.example\/1\) — a\.example — bing, ddg/);
  assert.match(md, /2\. \[B\]\(https:\/\/b\.example\/2\)/);
  assert.equal(typeof activityMarkdown({}), "string");
});

check("activity sources show a consensus badge for multi-engine hits", () => {
  const activity = read("src/client/activity.js");
  assert.match(activity, /source\.engines\.length >= 2/);
  assert.match(activity, /dsfs-act-srcConsensus/);
  assert.match(activity, /t\.consensusN/);
  const styles = read("src/client/styles.js");
  assert.match(styles, /\.dsfs-act-srcConsensus\{/);
});

check("activity offers Markdown export and has three-locale labels", () => {
  const activity = read("src/client/activity.js");
  assert.match(activity, /activityMarkdown\(record\)/);
  assert.match(activity, /type: "text\/markdown;charset=utf-8"/);
  assert.match(activity, /free-search-\$\{new Date\(\)\.toISOString\(\)/);
  assert.match(activity, /children: t\.exportMd/);
  const i18n = read("src/client/i18n.js");
  assert.equal((i18n.match(/consensusN:/g) ?? []).length, 3);
  assert.equal((i18n.match(/exportMd:/g) ?? []).length, 3);
});

console.log(`OK: ${checks} search insight checks passed`);
