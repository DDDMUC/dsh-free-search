// Proxy support for the local fetch layers: env parsing, no_proxy matching,
// per-target agent selection, and the CONNECT tunnel itself.
// Fully offline: a local http server plays the proxy and answers CONNECT with 502,
// so the assertions prove the request reached the proxy with the right authority
// without needing a real upstream or TLS handshake.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";

const { readProxyEnv, matchesNoProxy, proxyForTarget, agentForUrl, TunnelAgent, describeProxyEnv, parseWindowsProxySettings, mergeSystemProxyFallback } = await import(
  "../lib/proxy.js"
);
const { httpsGetFollow } = await import("../lib/fetch_provider.js");

let checks = 0;
const checkAsync = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

// ---------- env parsing ----------
await checkAsync("lowercase wins over uppercase, empty string counts as unset", async () => {
  const s = readProxyEnv({ https_proxy: "http://127.0.0.1:8080", HTTPS_PROXY: "http://127.0.0.1:9999" });
  assert.equal(s.https, "http://127.0.0.1:8080");
  const t = readProxyEnv({ HTTPS_PROXY: "http://127.0.0.1:9999" });
  assert.equal(t.https, "http://127.0.0.1:9999");
  const u = readProxyEnv({ https_proxy: "", HTTPS_PROXY: "http://127.0.0.1:9999" });
  assert.equal(u.https, "http://127.0.0.1:9999");
});

await checkAsync("all_proxy is the fallback for both schemes", async () => {
  const s = readProxyEnv({ ALL_PROXY: "socks5://127.0.0.1:1080" });
  assert.equal(s.http, "socks5://127.0.0.1:1080");
  assert.equal(s.https, "socks5://127.0.0.1:1080");
});

await checkAsync("describeProxyEnv stays readable for logs", async () => {
  assert.equal(describeProxyEnv({}), "direct");
  assert.equal(describeProxyEnv({ HTTPS_PROXY: "http://p:1", NO_PROXY: "localhost" }), "https=http://p:1 no_proxy=localhost");
});

// ---------- no_proxy ----------
await checkAsync("no_proxy matches the host and its subdomains, not sibling names", async () => {
  assert.equal(matchesNoProxy("internal.example.com", ".internal.example.com"), true);
  assert.equal(matchesNoProxy("a.b.internal.example.com", "internal.example.com"), true);
  assert.equal(matchesNoProxy("notinternal.example.com", "internal.example.com"), false);
  assert.equal(matchesNoProxy("other.io", "localhost,127.0.0.1"), false);
});

await checkAsync("no_proxy honours a port suffix and the * wildcard", async () => {
  assert.equal(matchesNoProxy("example.com", "example.com:8080", "8080"), true);
  assert.equal(matchesNoProxy("example.com", "example.com:8080", "443"), false);
  assert.equal(matchesNoProxy("anything.io", "*"), true);
});

// ---------- per-target selection ----------
await checkAsync("loopback never goes through a proxy", async () => {
  const settings = { http: "http://127.0.0.1:8080", https: "http://127.0.0.1:8080", noProxy: "" };
  assert.equal(proxyForTarget("http://localhost:3000/", settings), "");
  assert.equal(proxyForTarget("https://127.0.0.1:8443/", settings), "");
  assert.equal(proxyForTarget("https://[::1]:8443/", settings), "");
});

await checkAsync("https targets use the https proxy, http targets the http proxy", async () => {
  const settings = { http: "http://h:1", https: "http://s:2", noProxy: "" };
  assert.match(proxyForTarget("https://a.com/", settings), /^http:\/\/s:2/);
  assert.match(proxyForTarget("http://a.com/", settings), /^http:\/\/h:1/);
});

await checkAsync("no_proxy and SOCKS are reported as direct", async () => {
  assert.equal(proxyForTarget("https://a.com/", { https: "http://p:1", noProxy: "a.com" }), "");
  assert.equal(proxyForTarget("https://a.com/", { https: "socks5://127.0.0.1:1080", noProxy: "" }), "");
  assert.equal(proxyForTarget("https://a.com/", { https: "", noProxy: "" }), "");
});

await checkAsync("agentForUrl reuses one agent per proxy and none without a proxy", async () => {
  const cache = new Map();
  const settings = { http: "http://p:1", https: "http://p:1", noProxy: "" };
  const first = agentForUrl("https://a.com/", { settings, cache });
  const second = agentForUrl("https://b.com/", { settings, cache });
  assert.ok(first instanceof TunnelAgent);
  assert.equal(first, second);
  assert.equal(cache.size, 1);
  assert.equal(agentForUrl("https://a.com/", { settings: { ...settings, https: "" }, cache: new Map() }), null);
});

// ---------- the settings-page proxy (#197) ----------
const { setConfiguredFetchProxy, fetchProxyProblem, readFetchProxy, describeFetchProxy } = await import(
  "../lib/proxy.js"
);

await checkAsync("the configured fetch proxy wins over the environment", async () => {
  const env = { https_proxy: "http://env:9", http_proxy: "http://env:8" };
  setConfiguredFetchProxy("http://settings:7");
  const s = readFetchProxy(env);
  assert.equal(s.https, "http://settings:7");
  assert.equal(s.http, "http://settings:7");
  assert.equal(fetchProxyProblem(), "");
  // 每一跳都走设置项，而不是环境变量
  assert.match(proxyForTarget("https://a.com/", s), /^http:\/\/settings:7/);
  setConfiguredFetchProxy("");
});

await checkAsync("clearing it falls back to the environment, not to nothing", async () => {
  setConfiguredFetchProxy("");
  const s = readFetchProxy({ https_proxy: "http://env:9", http_proxy: "http://env:8" });
  assert.equal(s.https, "http://env:9");
  assert.equal(s.http, "http://env:8");
  assert.equal(proxyForTarget("https://a.com/", s), "http://env:9/");
});

await checkAsync("a socks5 fetch proxy is reported, not silently direct", async () => {
  // 抓取层只有 CONNECT 隧道，没有 SOCKS 客户端。静默直连正是 #197 最难查的地方。
  setConfiguredFetchProxy("socks5://user:secret@127.0.0.1:1080");
  assert.match(fetchProxyProblem(), /socks5/);
  const s = readFetchProxy({});
  assert.equal(s.https, "", "an unusable value must not be used as a proxy");
  assert.equal(proxyForTarget("https://a.com/", s), "", "and it does not pretend to be proxied");
  // 兜底提示里不能漏出凭据
  assert.ok(!describeFetchProxy("https://a.com/", {}).includes("secret"));
  setConfiguredFetchProxy("");
  assert.equal(fetchProxyProblem(), "");
});

await checkAsync("an unparsable fetch proxy is reported too", async () => {
  setConfiguredFetchProxy("http://");
  assert.match(fetchProxyProblem(), /not a valid URL/);
  setConfiguredFetchProxy("");
});

await checkAsync("the diagnostic names the proxy it would use, with credentials redacted", async () => {
  setConfiguredFetchProxy("http://user:secret@127.0.0.1:7890");
  const note = describeFetchProxy("https://example.com/", {});
  assert.equal(note, "http://***@127.0.0.1:7890");
  assert.ok(!note.includes("secret"));
  // no_proxy 和回环目标如实显示为直连
  assert.equal(describeFetchProxy("https://localhost/", {}), "none (loopback)");
  assert.equal(describeFetchProxy("https://example.com/", { no_proxy: "example.com" }), "none (no_proxy)");
  setConfiguredFetchProxy("");
  assert.equal(describeFetchProxy("https://example.com/", {}), "none");
});

// ---------- the tunnel itself ----------
const withProxy = async (handler, run) => {
  const seen = [];
  const server = http.createServer(handler);
  const tunnels = [];
  server.on("connect", (req, socket) => {
    seen.push({ url: req.url, auth: req.headers["proxy-authorization"] });
    tunnels.push(socket);
    handler(req, socket);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run({ port: server.address().port, seen });
  } finally {
    for (const socket of tunnels) socket.destroy();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
};

await checkAsync("the tunnel sends CONNECT <host>:<port> to the proxy", async () => {
  await withProxy(
    (req, socket) => {
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    },
    async ({ port, seen }) => {
      const agent = new TunnelAgent(`http://user:pass@127.0.0.1:${port}`);
      await assert.rejects(
        () => httpsGetFollow("https://example.com/a?b=1", { timeoutMs: 3000, agent }),
        /refused CONNECT example.com:443/
      );
      assert.deepEqual(seen.map((entry) => entry.url), ["example.com:443"]);
      assert.equal(seen[0].auth, `Basic ${Buffer.from("user:pass").toString("base64")}`);
      const provider = fs.readFileSync(new URL("../lib/fetch_provider.js", import.meta.url), "utf8");
      // #232：浏览器层不再直接把 browserProxyArgs 交给 Chrome，而是统一走本地守卫代理；
      // 上游出口由守卫代理按 browserProxy 模式选择。
      assert.match(provider, /browserGuardProxyArgs\(guard\.url\)/);
      assert.match(provider, /createBrowserGuardProxy\(\{ allowedCidrs, proxyMode \}\)/);
      // #197：浏览器层的「没输出」要带上本次代理，否则会读成「浏览器没装」。
      assert.match(provider, /browser: no output \(fetch proxy: \$\{proxyNote\}; browser egress: \$\{egress\}/);
      // 聚合错误同样带上代理和目标；缺了它，用户只剩一句「全挂」。
      assert.match(provider, /could not fetch \$\{url\} \(proxy: \$\{proxyNote\}/);
    }
  );
});

await checkAsync("a proxy that accepts the tunnel then dies still fails loudly", async () => {
  await withProxy(
    (req, socket) => {
      socket.end("HTTP/1.1 200 Connection Established\r\n\r\n");
    },
    async ({ port }) => {
      const agent = new TunnelAgent(`http://127.0.0.1:${port}`);
      await assert.rejects(
        () => httpsGetFollow("https://example.com/", { timeoutMs: 3000, agent }),
        /./ // any error: the TLS handshake cannot complete over a closed socket
      );
    }
  );
});

await checkAsync("a proxied request never hands the SSRF lookup to the transport", async () => {
  let sawOptions = null;
  const fakeTransport = {
    request(options) {
      sawOptions = options;
      throw new Error("stop here");
    },
  };
  // A proxied hop validates the host itself, then connects through the tunnel.
  const lookup = (hostname, options, callback) => callback(null, [{ address: "93.184.216.34", family: 4 }]);
  await assert.rejects(() => httpsGetFollow("https://example.com/", { timeoutMs: 1000, lookup, agent: {} }, fakeTransport));
  assert.ok(sawOptions, "transport.request must have been called");
  assert.equal(sawOptions.lookup, undefined, "the transport must resolve through the tunnel");
  assert.deepEqual(sawOptions.agent, {});
});

await checkAsync("the browser tier's proxy arguments follow the mode (#201)", async () => {
  const { browserProxyArgs } = await import("../lib/fetch_provider.js");

  // system = 不传参数，交给 Chromium 读桌面 / 系统代理（默认行为，保持不变）
  assert.deepEqual(browserProxyArgs("system", "http://p:1"), []);
  assert.deepEqual(browserProxyArgs(undefined, "http://p:1"), [], "unknown mode falls back to system");

  // direct = 强制直连
  assert.deepEqual(browserProxyArgs("direct", "http://p:1"), ["--no-proxy-server"]);

  // follow = 跟随抓取代理；没有代理就直连
  assert.deepEqual(browserProxyArgs("follow", "http://p:1/"), ["--proxy-server=http://p:1/"]);
  assert.deepEqual(browserProxyArgs("follow", ""), ["--no-proxy-server"]);

  // 两个参数同时出现会强制直连，把配置的代理吞掉。
  for (const mode of ["system", "direct", "follow"]) {
    for (const proxy of ["", "http://p:1"]) {
      const args = browserProxyArgs(mode, proxy);
      assert.ok(args.length <= 1, `at most one argument (${mode}, ${proxy || "none"})`);
      assert.ok(!(args.includes("--no-proxy-server") && args.some((a) => a.startsWith("--proxy-server="))));
    }
  }
});

await checkAsync("a browser failure says which egress it used", async () => {
  const provider = fs.readFileSync(new URL("../lib/fetch_provider.js", import.meta.url), "utf8");
  // proxyNote 只描述抓取层，system 档的浏览器出口必须单独写出来，否则
  // 「proxy: none」会和「浏览器经桌面代理」同时为真。
  assert.match(provider, /browser egress: \$\{egress\}/);
  assert.match(provider, /const egress = browserProxy\(\) === "direct"/);
  const index = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.match(index, /browserProxy: z\.string\(\)\.default\("system"\)/, "the setting exists");
  assert.match(index, /browserProxy: \(\) => current\(\)\.browserProxy/, "and reaches the provider");
});

// ---------- Windows system proxy fallback (#265) ----------
await checkAsync("parseWindowsProxySettings parses enabled single host:port and ProxyOverride", async () => {
  const sample = [
    "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
    "    ProxyEnable    REG_DWORD    0x1",
    "    ProxyServer    REG_SZ    127.0.0.1:7897",
    "    ProxyOverride    REG_SZ    localhost;127.*;192.168.*;*.local;<local>",
  ].join("\r\n");
  assert.deepEqual(parseWindowsProxySettings(sample), {
    http: "http://127.0.0.1:7897",
    https: "http://127.0.0.1:7897",
    noProxy: "localhost,127.*,192.168.*,*.local,<local>",
    problem: "",
  });
});

await checkAsync("parseWindowsProxySettings handles disabled, per-scheme, and socks-only values", async () => {
  const disabled = "    ProxyEnable    REG_DWORD    0x0\r\n    ProxyServer    REG_SZ    127.0.0.1:7897";
  assert.deepEqual(parseWindowsProxySettings(disabled), { http: "", https: "", noProxy: "", problem: "" });

  const perScheme = [
    "    ProxyEnable    REG_DWORD    0x1",
    "    ProxyServer    REG_SZ    http=127.0.0.1:7897;https=127.0.0.1:7898;socks=127.0.0.1:7899",
  ].join("\r\n");
  const parsed = parseWindowsProxySettings(perScheme);
  assert.equal(parsed.http, "http://127.0.0.1:7897");
  assert.equal(parsed.https, "http://127.0.0.1:7898");
  assert.equal(parsed.problem, "");

  const socksOnly = [
    "    ProxyEnable    REG_DWORD    0x1",
    "    ProxyServer    REG_SZ    socks=127.0.0.1:7899",
  ].join("\r\n");
  const socks = parseWindowsProxySettings(socksOnly);
  assert.equal(socks.http, "");
  assert.equal(socks.https, "");
  assert.match(socks.problem, /SOCKS-only/);
});

await checkAsync("matchesNoProxy supports Windows ProxyOverride wildcards and <local>", async () => {
  const rules = "localhost,127.*,192.168.*,*.local,<local>";
  assert.equal(matchesNoProxy("192.168.1.10", rules), true);
  assert.equal(matchesNoProxy("192.1680.1.10", rules), false);
  assert.equal(matchesNoProxy("printer.local", rules), true);
  assert.equal(matchesNoProxy("notlocal", rules), true); // matches <local> (no dot)
  assert.equal(matchesNoProxy("notlocal.example.com", rules), false);
  assert.equal(matchesNoProxy("raw.githubusercontent.com", rules), false);
  assert.equal(matchesNoProxy("intranet", "<local>"), true);
  assert.equal(matchesNoProxy("example.com", "<local>"), false);
});

await checkAsync("mergeSystemProxyFallback only fills when env proxy vars are empty", async () => {
  const sys = { http: "http://127.0.0.1:7897", https: "http://127.0.0.1:7897", noProxy: "192.168.*,<local>" };
  assert.deepEqual(mergeSystemProxyFallback({ http: "", https: "", noProxy: "" }, sys), sys);
  // Explicit env no_proxy stays intact when borrowing system proxy host.
  assert.deepEqual(mergeSystemProxyFallback({ http: "", https: "", noProxy: "custom.local" }, sys), {
    http: "http://127.0.0.1:7897",
    https: "http://127.0.0.1:7897",
    noProxy: "custom.local",
  });
  // When any env proxy is set, do not mix with system proxy.
  const envOnly = { http: "http://env:8080", https: "", noProxy: "" };
  assert.deepEqual(mergeSystemProxyFallback(envOnly, sys), envOnly);
});

console.log(`OK: ${checks}`);
