import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { isAddressAllowed, isPublicAddress } from "./ssrf.js";
import { proxyForTarget, readProxyEnv } from "./proxy.js";

const NON_GLOBAL_IPV6 = new net.BlockList();
NON_GLOBAL_IPV6.addSubnet("2001:2::", 48, "ipv6");
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function blocked(message) {
  const error = new Error(message);
  error.code = "SSRF_BLOCKED";
  return error;
}

function bareHost(hostname) {
  return String(hostname ?? "").replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
}

function safeAddress(address, allowedCidrs) {
  const family = net.isIP(address);
  if (!family) return false;
  if (family === 6 && NON_GLOBAL_IPV6.check(address, "ipv6") && !isAddressAllowed(address, allowedCidrs)) return false;
  return isPublicAddress(address, { allowedCidrs });
}

function parseHttpUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw blocked("invalid proxy target URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw blocked("only http(s) proxy targets are allowed");
  if (url.username || url.password || !url.hostname) throw blocked("proxy target credentials or missing host are not allowed");
  return url;
}

async function resolvePinnedAddress(url, allowedCidrs, lookup = dns.lookup) {
  const hostname = bareHost(url.hostname);
  let addresses;
  try {
    addresses = net.isIP(hostname)
      ? [{ address: hostname, family: net.isIP(hostname) }]
      : await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error(`browser proxy cannot resolve ${hostname}`);
  }
  if (!Array.isArray(addresses) || addresses.length === 0) throw new Error(`browser proxy cannot resolve ${hostname}`);
  const unsafe = addresses.find(({ address }) => !safeAddress(address, allowedCidrs));
  if (unsafe) throw blocked(`SSRF blocked: ${hostname} resolves to private address ${unsafe.address}`);
  return addresses[0].address;
}

function authority(host, port) {
  const rawHost = bareHost(host);
  return `${net.isIP(rawHost) === 6 ? `[${rawHost}]` : rawHost}:${port}`;
}

function connectDirect(address, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: address, port });
    let settled = false;
    const timer = setTimeout(() => socket.destroy(new Error("browser proxy connect timeout")), timeoutMs);
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    };
    socket.once("error", fail);
    socket.once("connect", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Keep the listener during the handoff to the HTTP agent or tunnel.
      resolve(socket);
    });
  });
}

function connectThroughProxy(proxyUrl, address, port, timeoutMs) {
  let proxy;
  try {
    proxy = new URL(String(proxyUrl));
  } catch {
    return Promise.reject(new Error("browser proxy upstream URL is invalid"));
  }
  if (proxy.protocol !== "http:" && proxy.protocol !== "https:") {
    return Promise.reject(new Error("browser proxy upstream must use http(s)"));
  }
  const dest = authority(address, port);
  const headers = { host: dest };
  try {
    if (proxy.username || proxy.password) {
      const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
      headers["proxy-authorization"] = `Basic ${Buffer.from(credentials).toString("base64")}`;
    }
  } catch {
    return Promise.reject(new Error("browser proxy upstream credentials are invalid"));
  }
  const transport = proxy.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let tunnel = null;
    const request = transport.request({
      hostname: bareHost(proxy.hostname),
      port: Number(proxy.port || (proxy.protocol === "https:" ? 443 : 80)),
      method: "CONNECT",
      path: dest,
      headers,
      agent: false,
      setHost: false,
    });
    const timer = setTimeout(() => fail(new Error("browser proxy upstream connect timeout")), timeoutMs);
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      tunnel?.destroy();
      request.destroy();
      reject(error);
    };
    request.setTimeout(timeoutMs, () => fail(new Error("browser proxy upstream connect timeout")));
    request.once("error", fail);
    request.once("response", (response) => {
      response.resume();
      fail(new Error(`browser proxy upstream refused CONNECT (${response.statusCode})`));
    });
    request.once("connect", (response, socket, head) => {
      tunnel = socket;
      // CONNECT hands over a raw socket before the caller can attach handlers.
      socket.on("error", () => socket.destroy());
      if (response.statusCode !== 200) {
        fail(new Error(`browser proxy upstream refused CONNECT (${response.statusCode})`));
        return;
      }
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.removeListener("error", fail);
      if (head?.length) socket.unshift(head);
      resolve(socket);
    });
    request.end();
  });
}

async function openTargetSocket(url, allowedCidrs, settings, timeoutMs, lookup, proxyMode = "follow") {
  const address = await resolvePinnedAddress(url, allowedCidrs, lookup);
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw blocked("invalid proxy target port");
  const family = net.isIP(address);
  const mappedReserved = isAddressAllowed(address, allowedCidrs) &&
    (!isPublicAddress(address, { allowedCidrs: [] }) || (family === 6 && NON_GLOBAL_IPV6.check(address, "ipv6")));
  // #201：direct 永不走上游代理；system / follow 沿用抓取层解析出的代理。
  const upstream = mappedReserved || proxyMode === "direct" ? "" : proxyForTarget(url.toString(), settings);
  return upstream
    ? connectThroughProxy(upstream, address, port, timeoutMs)
    : connectDirect(address, port, timeoutMs);
}

class OneSocketAgent extends http.Agent {
  constructor(socket) {
    super({ keepAlive: false, maxSockets: 1 });
    this.pendingSocket = socket;
  }

  createConnection(_options, callback) {
    const socket = this.pendingSocket;
    this.pendingSocket = null;
    if (!socket) {
      const error = new Error("browser proxy socket was already consumed");
      if (callback) callback(error);
      else throw error;
      return undefined;
    }
    if (callback) {
      callback(null, socket);
      return undefined;
    }
    return socket;
  }
}

function responseHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && value !== undefined) out[key] = value;
  }
  return out;
}

function sendError(response, status, text) {
  if (response.destroyed || response.headersSent) return response.destroy();
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8", connection: "close" });
  response.end(text);
}

export async function createSafeBrowserProxy({ allowedCidrs = [], settings = readProxyEnv(), timeoutMs = 15000, lookup = dns.lookup, proxyMode = "follow" } = {}) {
  const sockets = new Set();
  let closing = false;
  const closeOnError = (socket) => socket.on("error", () => socket.destroy());
  const server = http.createServer((request, response) => {
    void (async () => {
      let target;
      try {
        if (!/^https?:\/\//i.test(String(request.url ?? ""))) throw blocked("browser proxy requires an absolute HTTP URL");
        target = parseHttpUrl(request.url);
        if (target.protocol !== "http:") throw blocked("HTTPS requests must use CONNECT");
        const socket = await openTargetSocket(target, allowedCidrs, settings, timeoutMs, lookup, proxyMode);
        if (closing || response.destroyed) {
          socket.destroy();
          return;
        }
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        const headers = responseHeaders(request.headers);
        headers.host = target.host;
        headers.connection = "close";
        const outgoing = http.request({
          hostname: bareHost(target.hostname),
          port: Number(target.port || 80),
          method: request.method,
          path: `${target.pathname}${target.search}`,
          headers,
          agent: new OneSocketAgent(socket),
        });
        outgoing.setTimeout(timeoutMs, () => outgoing.destroy(new Error("browser proxy request timeout")));
        outgoing.once("response", (upstreamResponse) => {
          upstreamResponse.once("error", () => response.destroy());
          if (!response.destroyed) {
            response.writeHead(upstreamResponse.statusCode ?? 502, responseHeaders(upstreamResponse.headers));
            upstreamResponse.pipe(response);
          } else upstreamResponse.destroy();
        });
        outgoing.once("error", () => sendError(response, 502, "browser proxy upstream request failed"));
        request.once("aborted", () => outgoing.destroy());
        response.once("close", () => {
          if (!response.writableEnded) outgoing.destroy();
        });
        request.pipe(outgoing);
      } catch (error) {
        const status = error?.code === "SSRF_BLOCKED" ? 403 : 502;
        sendError(response, status, status === 403 ? "SSRF blocked" : "browser proxy request failed");
      }
    })();
  });

  server.on("connect", (request, client, head) => {
    void (async () => {
      let target;
      try {
        target = parseHttpUrl(`https://${request.url}`);
        if (target.pathname !== "/" || target.search || target.hash) throw blocked("invalid CONNECT authority");
        const socket = await openTargetSocket(target, allowedCidrs, settings, timeoutMs, lookup, proxyMode);
        if (closing || client.destroyed) {
          socket.destroy();
          return;
        }
        sockets.add(socket);
        const remove = () => {
          sockets.delete(socket);
          sockets.delete(client);
        };
        const closePair = () => {
          remove();
          if (!socket.destroyed) socket.destroy();
          if (!client.destroyed) client.destroy();
        };
        socket.once("close", () => {
          remove();
          if (!client.destroyed) client.destroy();
        });
        client.once("close", () => {
          remove();
          if (!socket.destroyed) socket.destroy();
        });
        socket.on("error", closePair);
        client.on("error", closePair);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head?.length) socket.write(head);
        client.pipe(socket);
        socket.pipe(client);
      } catch (error) {
        const status = error?.code === "SSRF_BLOCKED" ? 403 : 502;
        if (!client.destroyed) client.end(`HTTP/1.1 ${status} ${status === 403 ? "Forbidden" : "Bad Gateway"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      }
    })();
  });

  server.on("connection", (socket) => {
    // A browser can disconnect while CONNECT is still resolving or dialing.
    closeOnError(socket);
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("clientError", (_error, socket) => {
    if (!socket.destroyed) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      server.removeListener("error", onError);
      resolve();
    });
  });
  const addressInfo = server.address();
  if (!addressInfo || typeof addressInfo === "string") throw new Error("browser proxy did not bind a TCP port");

  return {
    url: `http://127.0.0.1:${addressInfo.port}`,
    async close() {
      closing = true;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
