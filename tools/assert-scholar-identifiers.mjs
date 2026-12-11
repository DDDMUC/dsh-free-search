// #176: exact DOI / arXiv identifiers in domain_search.
//
// Two things are being pinned, and the second is the one that matters:
//
//  1. A complete identifier is looked up directly instead of being passed to the
//     keyword endpoint. "10.1145/xxx" as a keyword returns whatever ranks
//     highest for that string, which is not the paper that was asked for.
//
//  2. An exact lookup must not answer with a different work. Both upstreams
//     return HTTP 200 with a body for ids they do not know or for a mismatched
//     request; the shape of the response proves nothing, so the identifier in
//     the response is compared against the one that was requested.
//
// The transport is stubbed at node:https because that is what the engines use
// (not global fetch), so a fetch-level stub would silently test nothing.
import assert from "node:assert/strict";
import https from "node:https";
import { EventEmitter } from "node:events";

import { doiIdentifier, arxivIdentifier, withoutArxivVersion } from "../lib/scholar_identifiers.js";
import { ENGINES } from "../lib/domain_engines.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

// ---------------------------------------------------------------- 识别器
await check("a bare DOI is recognised, and a DOI inside prose is not", () => {
  assert.equal(doiIdentifier("10.1145/3292500.3330701"), "10.1145/3292500.3330701");
  assert.equal(doiIdentifier("  10.1000/XYZ  "), "10.1000/xyz");
  assert.equal(doiIdentifier("DOI: 10.1000/xyz"), "10.1000/xyz");
  assert.equal(doiIdentifier("https://doi.org/10.1000/xyz"), "10.1000/xyz");
  assert.equal(doiIdentifier("http://dx.doi.org/10.1000/xyz"), "10.1000/xyz");

  // Whole input only. Extracting from prose answers a different question.
  assert.equal(doiIdentifier("a paper about 10.1000/xyz"), null);
  assert.equal(doiIdentifier("10.1000/"), null);
  assert.equal(doiIdentifier("10.1/xyz"), null);
  assert.equal(doiIdentifier("https://doi.org/notadoi"), null);
  assert.equal(doiIdentifier("10.1000/xyz\nsecond line"), null);
  assert.equal(doiIdentifier(""), null);
  assert.equal(doiIdentifier(undefined), null);
});

await check("both arXiv id forms are recognised, prose is not", () => {
  assert.equal(arxivIdentifier("2401.12345"), "2401.12345");
  assert.equal(arxivIdentifier("2401.12345v3"), "2401.12345v3");
  assert.equal(arxivIdentifier("arXiv:2401.12345"), "2401.12345");
  assert.equal(arxivIdentifier("https://arxiv.org/abs/2401.12345"), "2401.12345");
  assert.equal(arxivIdentifier("https://arxiv.org/pdf/2401.12345v2.pdf"), "2401.12345v2");
  assert.equal(arxivIdentifier("hep-th/9901001"), "hep-th/9901001");
  // arXiv registers 10.48550/arXiv.<id> as its DOI.
  assert.equal(arxivIdentifier("https://doi.org/10.48550/arXiv.2401.12345"), "2401.12345");

  assert.equal(arxivIdentifier("see 2401.12345 for details"), null);
  assert.equal(arxivIdentifier("2401.123"), null);
  assert.equal(arxivIdentifier("https://arxiv.org/list/cs.AI"), null);
  assert.equal(arxivIdentifier(""), null);
});

await check("malformed percent-encoding is a non-match, not an exception", () => {
  // decodeURIComponent throws on these; the helpers must swallow it. A throw
  // here would fail the whole engine call for what is only a typo.
  for (const text of ["https://doi.org/10.1000%ZZ", "https://arxiv.org/abs/2401.12345%", "https://doi.org/%E0%A4%A"]) {
    assert.equal(doiIdentifier(text), null, text);
    assert.equal(arxivIdentifier(text), null, text);
  }
});

await check("the version suffix does not affect identity", () => {
  // The point is that two versions of the same preprint compare equal: a feed
  // returning v2 for a request for v1 is the same paper, not a mismatch.
  assert.equal(withoutArxivVersion("2401.12345v3"), "2401.12345");
  assert.equal(withoutArxivVersion("2401.12345"), "2401.12345");
  assert.equal(withoutArxivVersion("2401.12345v1"), withoutArxivVersion("2401.12345v2"));
  // Different papers must stay different.
  assert.notEqual(withoutArxivVersion("2401.12345"), withoutArxivVersion("2401.12346"));
});

// ---------------------------------------------------------------- 引擎（stub）
const calls = [];
let responder = null;
const originalRequest = https.request;
const originalGet = https.get;
https.request = (options, onResponse) => {
  const url = `https://${options.hostname ?? "unknown"}${options.path ?? "/"}`;
  calls.push(url);
  const req = new EventEmitter();
  req.write = () => true;
  req.destroy = (e) => req.emit("error", e ?? new Error("destroyed"));
  req.end = () => {
    setImmediate(() => {
      const r = responder(url, options);
      if (r instanceof Error) {
        req.emit("error", r);
        return;
      }
      const res = new EventEmitter();
      res.statusCode = r.status;
      res.headers = r.headers ?? {};
      onResponse(res);
      setImmediate(() => {
        if (r.text !== undefined) res.emit("data", Buffer.from(r.text, "utf8"));
        res.emit("end");
      });
    });
    return req;
  };
  return req;
};
https.get = (options, onResponse) => https.request(options, onResponse).end();

const json = (body, status = 200) => ({ status, text: JSON.stringify(body) });

try {
  const crossref = ENGINES.crossref;
  const arxiv = ENGINES.arxiv;
  assert.ok(crossref && arxiv, "the scholarly engines must be registered");

  await check("crossref resolves an exact DOI, one request, no keyword endpoint", async () => {
    calls.length = 0;
    responder = (url) => {
      assert.ok(url.includes("/works/10.1000%2Fxyz"), url);
      return json({ message: { DOI: "10.1000/xyz", title: ["A Paper"], issued: { "date-parts": [[2020]] } } });
    };
    const out = await crossref.run("10.1000/xyz");
    assert.equal(calls.length, 1);
    assert.equal(out.length, 1);
    assert.equal(out[0].url, "https://doi.org/10.1000/xyz");
    assert.equal(out[0].publishedAt, "2020");
  });

  await check("crossref rejects a response for a different DOI", async () => {
    responder = () => json({ message: { DOI: "10.9999/other", title: ["Wrong"] } });
    await assert.rejects(() => crossref.run("10.1000/xyz"), /different work/);
  });

  await check("crossref treats a 404 as no such work, not as a failure", async () => {
    responder = () => ({ status: 404, text: "not found" });
    assert.deepEqual(await crossref.run("10.1000/missing"), []);
  });

  await check("crossref rejects malformed JSON at the exact endpoint", async () => {
    responder = () => ({ status: 200, text: "{not json" });
    await assert.rejects(() => crossref.run("10.1000/xyz"), /malformed JSON/);
  });

  await check("crossref keyword search is unchanged", async () => {
    calls.length = 0;
    responder = (url) => {
      assert.ok(url.includes("/works?query="), url);
      return json({ message: { items: [{ DOI: "10.1/a", title: ["T"], issued: {} }] } });
    };
    const out = await crossref.run("graph neural networks");
    assert.equal(out.length, 1);
  });

  const feed = (id, title) =>
    '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">' +
    "<entry><id>http://arxiv.org/abs/" + id + "</id><title>" + title + "</title>" +
    "<summary>Abstract text.</summary><published>2024-01-01T00:00:00Z</published></entry></feed>";

  await check("arxiv uses id_list for an exact id", async () => {
    calls.length = 0;
    responder = (url) => {
      assert.ok(url.includes("id_list=2401.12345"), url);
      return { status: 200, text: feed("2401.12345v2", "Real Paper") };
    };
    const out = await arxiv.run("arXiv:2401.12345");
    assert.equal(out.length, 1);
    assert.ok(out[0].url.includes("2401.12345"));
  });

  await check("arxiv rejects a feed describing a different paper", async () => {
    responder = () => ({ status: 200, text: feed("2401.99999", "Other Paper") });
    await assert.rejects(() => arxiv.run("2401.12345"), /instead of/);
  });

  await check("arxiv returns nothing for an unknown id", async () => {
    responder = () => ({ status: 200, text: '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>' });
    assert.deepEqual(await arxiv.run("2401.12345"), []);
  });

  await check("arxiv rejects a non-Atom body", async () => {
    responder = () => ({ status: 200, text: "<html><body>not atom</body></html>" });
    await assert.rejects(() => arxiv.run("2401.12345"), /malformed/);
  });

  await check("arxiv keyword search is unchanged", async () => {
    calls.length = 0;
    responder = (url) => {
      assert.ok(url.includes("search_query=all:"), url);
      return { status: 200, text: feed("2401.00001", "Some Paper") };
    };
    const out = await arxiv.run("transformer efficiency");
    assert.equal(out.length, 1);
  });
} finally {
  https.request = originalRequest;
  https.get = originalGet;
}

console.log(`OK: ${checks} scholar identifier checks passed`);
