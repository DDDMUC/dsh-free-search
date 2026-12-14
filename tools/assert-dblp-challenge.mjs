// dblp unavailability assertions: the API is behind an Anubis bot challenge
// (HTTP 202), so the adapter must say what happened and where to go instead of
// surfacing a bare "HTTP 202".
// Run: node tools/assert-dblp-challenge.mjs
import fs from "node:fs";
import { DBLP_UNAVAILABLE_MESSAGE, isDblpChallenge } from "../lib/domain_engines.js";

let pass = 0;
const failures = [];
const assert = (cond, name) => {
  if (cond) {
    pass += 1;
    console.log("  ok  " + name);
  } else {
    failures.push(name);
    console.log("  FAIL " + name);
  }
};

const anubis = "<!doctype html><html><head><title>Making sure you&#39;re not a bot!</title></head></html>";
assert(isDblpChallenge(202, anubis), "a 202 Anubis page is recognised");
assert(isDblpChallenge(202, "anubis proof-of-work challenge"), "the Anubis marker is recognised without the title");
assert(isDblpChallenge(202, "Making sure you’re not a bot!"), "the typographic apostrophe is recognised");
assert(!isDblpChallenge(202, '{"result":{"hits":{"hit":[]}}}'), "a normal 202 JSON body is not a challenge");
assert(!isDblpChallenge(200, anubis), "the challenge title on a 200 is not treated as unavailable");
assert(!isDblpChallenge(503, anubis), "a 503 stays a normal upstream error");

assert(/HTTP 202/.test(DBLP_UNAVAILABLE_MESSAGE), "the message names HTTP 202");
assert(/openalex/.test(DBLP_UNAVAILABLE_MESSAGE) && /\bs2\b/.test(DBLP_UNAVAILABLE_MESSAGE) && /crossref/.test(DBLP_UNAVAILABLE_MESSAGE), "the message points at openalex / s2 / crossref");

const source = fs.readFileSync(new URL("../lib/domain_engines.js", import.meta.url), "utf8");
const adapter = source.slice(source.indexOf("const dblp = {"), source.indexOf("export function mapZenodoRecord"));
assert(/isDblpChallenge\(r\.status, r\.text\)/.test(adapter), "the dblp adapter checks the challenge before parsing");
assert(/DBLP_UNAVAILABLE_MESSAGE/.test(adapter), "the dblp adapter throws the actionable message");
assert(!/getJson\(`https:\/\/dblp\.org/.test(adapter), "the dblp adapter reads the status directly, not through getJson");

console.log("");
if (failures.length === 0) {
  console.log(`OK: ${pass} dblp challenge checks passed`);
} else {
  console.log(`FAILED: ${failures.length} of ${pass + failures.length}`);
  for (const failure of failures) console.log("  - " + failure);
  process.exitCode = 1;
}
