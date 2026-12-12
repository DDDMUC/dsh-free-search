// #208: a domain provider's 429 must carry its Retry-After into the error text,
// so the caller can wait instead of retrying blindly. Offline: only the
// transport is stubbed, the real adapters and httpsJson run.
import assert from "node:assert/strict";
import https from "node:https";
import http from "node:http";
import { EventEmitter } from "node:events";
import { ENGINES } from "../lib/domain_engines.js";
import { PACKAGE_ENGINES } from "../lib/domain_engines_packages.js";

const realHttps = https.request;
const realHttp = http.request;
let fixture;

https.request = (options, callback) => {
  const req = new EventEmitter();
  req.write = () => {};
  req.destroy = (error) => req.emit("error", error);
  req.end = () => queueMicrotask(() => {
    const res = new EventEmitter();
    res.statusCode = fixture.status;
    res.headers = fixture.headers ?? {};
    callback(res);
    res.emit("data", Buffer.from(fixture.text ?? ""));
    res.emit("end");
  });
  return req;
};
http.request = () => { throw new Error("unexpected http request"); };

const rejectOf = async (engine, response) => {
  fixture = response;
  try {
    await engine.run("test query");
    throw new Error("expected a rejection");
  } catch (error) {
    return error.message;
  }
};

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

try {
  await check("a 429 with Retry-After: 33 surfaces the wait", async () => {
    const message = await rejectOf(ENGINES.openalex, { status: 429, headers: { "retry-after": "33" } });
    assert.match(message, /HTTP 429 from api\.openalex\.org retry-after: 33s/);
  });

  await check("a 429 without the header adds no hint", async () => {
    const message = await rejectOf(ENGINES.openalex, { status: 429 });
    assert.match(message, /^HTTP 429 from api\.openalex\.org$/);
  });

  await check("arXiv forwards its Retry-After too", async () => {
    const message = await rejectOf(ENGINES.arxiv, { status: 429, headers: { "retry-after": "120" } });
    assert.match(message, /arXiv HTTP 429 retry-after: 120s/);
  });

  await check("the package engine keeps the same shape", async () => {
    const message = await rejectOf(PACKAGE_ENGINES.hex_pm, { status: 503, headers: { "retry-after": "5" } });
    assert.match(message, /hex_pm: HTTP 503 retry-after: 5s/);
  });

  await check("an HTTP-date header passes through verbatim", async () => {
    const message = await rejectOf(ENGINES.openalex, {
      status: 429,
      headers: { "retry-after": "Wed, 21 Oct 2015 07:28:00 GMT" },
    });
    assert.match(message, /retry-after: Wed, 21 Oct 2015 07:28:00 GMT/);
  });
} finally {
  https.request = realHttps;
  http.request = realHttp;
}

console.log(`OK: ${checks} domain retry-after checks passed`);
