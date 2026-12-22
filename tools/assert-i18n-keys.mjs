// Every UI locale must carry the same set of labels, and no label may be empty.
// Adding a locale is easy; forgetting six keys in one of them is how the Chinese
// settings page once rendered the search-effort dropdown with blank text.
// The locale objects are plain literals, so they are safe to evaluate here.
import assert from "node:assert/strict";
import fs from "node:fs";

const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const promptSource = fs.readFileSync(new URL("../lib/prompt_i18n.js", import.meta.url), "utf8");

function matchingBrace(source, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      i++;
      while (i < source.length) {
        if (source[i] === "\\") { i += 2; continue; }
        if (source[i] === quote) break;
        i++;
      }
      continue;
    }
    if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i++;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function readObject(source, name, where) {
  const start = source.indexOf(`const ${name} = `);
  assert.ok(start > 0, `${name} is missing from ${where}`);
  const open = source.indexOf("{", start);
  const close = matchingBrace(source, open);
  assert.ok(close > open, `${name} is not a complete object literal`);
  return new Function(`return (${source.slice(open, close + 1)});`)();
}

function flatten(object, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(object)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flatten(value, path, out);
    else out[path] = value;
  }
  return out;
}

const I18N = readObject(client, "I18N", "the client");
const PROMPT_TEXT = readObject(promptSource, "SYSTEM", "lib/prompt_i18n.js");

let checks = 0;
const check = (name, fn) => {
  fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const han = /\p{Script=Han}/u;
const cyr = /\p{Script=Cyrillic}/u;
// Language names stay in their own script in every locale; URL examples stay Latin.
const ALLOW_ENGLISH = new Set(["uiLangZh", "searchProxyPlaceholder", "fetchProxyPlaceholder"]);

check("the settings carry English and Chinese", () => {
  const locales = Object.keys(I18N);
  assert.ok(locales.includes("en"), "en locale is missing");
  assert.ok(locales.includes("zh"), "zh locale is missing");
});

for (const [name, object] of [["settings", I18N], ["prompt copy", PROMPT_TEXT]]) {
  const localeNames = Object.keys(object);
  const flat = Object.fromEntries(localeNames.map((lang) => [lang, flatten(object[lang])]));

  check(`${name}: every locale defines the same labels`, () => {
    const reference = Object.keys(flat.en).sort();
    for (const lang of localeNames) {
      const keys = Object.keys(flat[lang]).sort();
      const missing = reference.filter((key) => !keys.includes(key));
      const extra = keys.filter((key) => !reference.includes(key));
      assert.deepEqual(missing, [], `${lang} is missing: ${missing.join(", ")}`);
      assert.deepEqual(extra, [], `${lang} has keys en does not: ${extra.join(", ")}`);
    }
  });

  check(`${name}: no label is empty`, () => {
    for (const lang of localeNames) {
      for (const [key, value] of Object.entries(flat[lang])) {
        if (typeof value === "function") continue;
        assert.equal(typeof value, "string", `${lang}.${key} is ${typeof value}`);
        assert.ok(value.trim().length > 0, `${lang}.${key} is empty`);
      }
    }
  });

  check(`${name}: Russian copy is not left in English`, () => {
    if (!flat.ru) return;
    const leftovers = [];
    for (const [key, ru] of Object.entries(flat.ru)) {
      const en = flat.en[key];
      const zh = flat.zh?.[key];
      if (typeof ru !== "string" || typeof en !== "string" || typeof zh !== "string") continue;
      if (ALLOW_ENGLISH.has(key)) continue;
      // Only labels the Chinese locale actually translated are held to this bar.
      if (han.test(zh) && !cyr.test(ru) && ru === en) leftovers.push(key);
    }
    assert.deepEqual(leftovers, [], `still English in ru: ${leftovers.join(", ")}`);
  });
}

console.log(`OK: ${checks} i18n checks passed`);
