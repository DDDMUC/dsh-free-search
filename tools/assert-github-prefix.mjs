// #249: GitHub-only URL-prefix proxy (https, default off, GitHub lookups + T1 direct).
import assert from "node:assert/strict";
import fs from "node:fs";
import { GITHUB_PREFIX_HOSTS, normalizeGithubPrefix, githubRequestUrl, restoreGithubUrl } from "../lib/github_prefix.js";

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const root = new URL("..", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8").replace(/\r\n/g, "\n");
const index = read("lib/index.js");
const client = read("lib/client.js");
const platform = read("lib/platform_engines.js");
const domain = read("lib/domain_engines.js");
const vertical = read("lib/vertical.js");
const fetchProvider = read("lib/fetch_provider.js");

check("prefix normalization accepts only clean https origins/paths and normalizes the trailing slash", () => {
  assert.deepEqual([...GITHUB_PREFIX_HOSTS], ["api.github.com", "raw.githubusercontent.com", "github.com"]);
  assert.equal(normalizeGithubPrefix(""), "");
  assert.equal(normalizeGithubPrefix("   "), "");
  assert.equal(normalizeGithubPrefix("http://gh-proxy.org/"), "");
  assert.equal(normalizeGithubPrefix("https://user:pass@gh-proxy.org/"), "");
  assert.equal(normalizeGithubPrefix("https://gh-proxy.org/gh?x=1"), "");
  assert.equal(normalizeGithubPrefix("https://gh-proxy.org/gh#x"), "");
  assert.equal(normalizeGithubPrefix("not a url"), "");
  assert.equal(normalizeGithubPrefix("https://gh-proxy.org"), "https://gh-proxy.org/");
  assert.equal(normalizeGithubPrefix(" https://gh-proxy.org/ "), "https://gh-proxy.org/");
  assert.equal(normalizeGithubPrefix("https://gh-proxy.org/gh"), "https://gh-proxy.org/gh/");
  assert.equal(normalizeGithubPrefix("https://gh-proxy.org/gh/"), "https://gh-proxy.org/gh/");
});

check("rewrites only the three https GitHub hosts and keeps the full original URL", () => {
  const prefix = "https://gh-proxy.org/";
  assert.equal(
    githubRequestUrl("https://api.github.com/search/repositories?q=a%20b&per_page=5", prefix),
    "https://gh-proxy.org/https://api.github.com/search/repositories?q=a%20b&per_page=5",
  );
  assert.equal(
    githubRequestUrl("https://raw.githubusercontent.com/o/r/main/README.md", prefix),
    "https://gh-proxy.org/https://raw.githubusercontent.com/o/r/main/README.md",
  );
  assert.equal(
    githubRequestUrl("https://github.com/o/r", "https://proxy.test/gh"),
    "https://proxy.test/gh/https://github.com/o/r",
  );
  for (const url of [
    "https://www.github.com/o/r",
    "https://gist.github.com/o/r",
    "https://api.github.com.evil.test/x",
    "https://github.com.evil.test/x",
    "https://evil.test/api.github.com/x",
    "http://api.github.com/search/repositories?q=x",
  ]) {
    assert.equal(githubRequestUrl(url, prefix), url, url);
  }
  assert.equal(githubRequestUrl("https://api.github.com/x", ""), "https://api.github.com/x");
  assert.equal(githubRequestUrl("https://api.github.com/x", "http://gh-proxy.org/"), "https://api.github.com/x");
  assert.equal(githubRequestUrl("not a url", prefix), "not a url");
});

check("restores wrapped GitHub URLs and leaves other URLs untouched", () => {
  const prefix = "https://gh-proxy.org/";
  assert.equal(
    restoreGithubUrl("https://gh-proxy.org/https://api.github.com/repos/o/r", prefix),
    "https://api.github.com/repos/o/r",
  );
  assert.equal(
    restoreGithubUrl("https://gh-proxy.org/https://raw.githubusercontent.com/o/r/main/a.txt", prefix),
    "https://raw.githubusercontent.com/o/r/main/a.txt",
  );
  assert.equal(
    restoreGithubUrl("https://proxy.test/gh/https://github.com/o/r", "https://proxy.test/gh"),
    "https://github.com/o/r",
  );
  assert.equal(restoreGithubUrl("https://api.github.com/repos/o/r", prefix), "https://api.github.com/repos/o/r");
  assert.equal(restoreGithubUrl("https://gh-proxy.org/https://evil.test/x", prefix), "https://gh-proxy.org/https://evil.test/x");
  assert.equal(restoreGithubUrl("https://gh-proxy.org/not-github", prefix), "https://gh-proxy.org/not-github");
  assert.equal(restoreGithubUrl("https://api.github.com/x", ""), "https://api.github.com/x");
});

check("config is volatile and wired through the server, GitHub lookups and fetch provider", () => {
  assert.match(index, /githubPrefix: z\.string\(\)\.default\(""\)\.volatile\(\)/);
  assert.match(index, /githubPrefix: \(\) => current\(\)\.githubPrefix \?\? ""/);
  assert.match(index, /searchPlatform\(platform, args\.query, limit, undefined, configLanguage\(current\(\)\),\s*\{\s*githubPrefix: current\(\)\.githubPrefix \?\? ""/);
  assert.match(platform, /import \{ githubRequestUrl \} from "\.\/github_prefix\.js"/);
  assert.match(platform, /searchGithub\(query, maxResults, signal, options\?\.githubPrefix \?\? ""\)/);
  assert.match(platform, /const requestUrl = githubRequestUrl\(/);
  assert.match(domain, /import \{ githubRequestUrl \} from "\.\/github_prefix\.js"/);
  assert.match(domain, /githubRequestUrl\([\s\S]{0,160}options\.githubPrefix/);
  assert.match(vertical, /options\.githubPrefix = String\(getConfig\(\)\?\.githubPrefix \?\? ""\)\.trim\(\)/);
  assert.match(fetchProvider, /import \{ githubRequestUrl, restoreGithubUrl \} from "\.\/github_prefix\.js"/);
  assert.match(fetchProvider, /const directUrl = githubRequestUrl\(url, githubPrefixValue\)/);
  assert.match(fetchProvider, /httpsGetFollow\(directUrl,/);
  assert.match(fetchProvider, /restoreGithubUrl\(r\.url, githubPrefixValue\)/);
  // T1.5 browser tier keeps the original URL.
  assert.match(fetchProvider, /browserDumpDom\(browserPath, url,/);
});

check("settings card round-trips githubPrefix, explains the scope, and has all three locales", () => {
  assert.match(client, /const \[githubPrefix, setGithubPrefix\] = react\.useState\(""\)/);
  assert.match(client, /setGithubPrefix\(String\(v\.githubPrefix \?\? ""\)\)/);
  assert.match(client, /path: \["githubPrefix"\], value: String\(githubPrefix \?\? ""\)\.trim\(\)/);
  assert.match(client, /value: githubPrefix,/);
  for (const text of ["GitHub 前缀代理", "GitHub URL-prefix proxy", "Префикс-прокси для GitHub"]) {
    assert.ok(client.includes(text), `missing locale copy: ${text}`);
  }
  assert.match(client, /GitHub requests only \(api\.github\.com, raw\.githubusercontent\.com, github\.com\)/);
});

console.log(`OK: ${checks} github-prefix checks passed`);
