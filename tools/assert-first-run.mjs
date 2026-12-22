// Local first-run detection: remember the first install/run per DSH_HOME and
// distinguish returning users (including upgrades from pre-marker versions).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readInstallState, recordInstallState } from "../lib/install_state.js";

const root = new URL("..", import.meta.url);
let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log(`  ok  ${name}`);
};

const tempHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "dsh-first-run-"));

await check("a missing marker reports the first run and writes the marker", async () => {
  const tmp = tempHome();
  try {
    const file = path.join(tmp, "free-search-install.json");
    const state = recordInstallState({ version: "1.4.3", now: 1000, statePath: file });
    assert.equal(state.firstRun, true);
    assert.equal(state.firstVersion, "1.4.3");
    assert.equal(state.lastVersion, "1.4.3");
    assert.equal(state.firstRunAt, new Date(1000).toISOString());
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(saved.firstVersion, "1.4.3");
    assert.equal(saved.lastRunAt, new Date(1000).toISOString());
    assert.equal(readInstallState({ statePath: file })?.firstVersion, "1.4.3");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("a second run keeps firstRunAt/firstVersion and updates lastVersion/lastRunAt", async () => {
  const tmp = tempHome();
  try {
    const file = path.join(tmp, "free-search-install.json");
    recordInstallState({ version: "1.4.3", now: 1000, statePath: file });
    const second = recordInstallState({ version: "1.4.3", now: 2000, statePath: file });
    assert.equal(second.firstRun, false);
    assert.equal(second.firstRunAt, new Date(1000).toISOString());
    assert.equal(second.firstVersion, "1.4.3");
    assert.equal(second.lastRunAt, new Date(2000).toISOString());
    const upgraded = recordInstallState({ version: "1.5.0", now: 3000, statePath: file });
    assert.equal(upgraded.firstRun, false);
    assert.equal(upgraded.firstVersion, "1.4.3");
    assert.equal(upgraded.lastVersion, "1.5.0");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("existing plugin state counts as a returning user, not a first run", async () => {
  const tmp = tempHome();
  try {
    const file = path.join(tmp, "free-search-install.json");
    fs.writeFileSync(path.join(tmp, "free-search-activity.json"), '{"op":"put","id":"a1"}\n');
    const state = recordInstallState({ version: "1.4.3", now: 1000, statePath: file });
    assert.equal(state.firstRun, false, "existing activity file means the plugin ran before");
    assert.equal(state.inferred, true);
    assert.ok(fs.existsSync(file), "the marker is backfilled so later runs are cheap");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("legacy evidence callback also suppresses the first-run flag", async () => {
  const tmp = tempHome();
  try {
    const file = path.join(tmp, "free-search-install.json");
    const state = recordInstallState({ version: "1.4.3", now: 1000, statePath: file, legacyEvidence: () => true });
    assert.equal(state.firstRun, false);
    assert.equal(state.inferred, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("a corrupt marker is treated as an existing user and repaired", async () => {
  const tmp = tempHome();
  try {
    const file = path.join(tmp, "free-search-install.json");
    fs.writeFileSync(file, "{ not json");
    const state = recordInstallState({ version: "1.4.3", now: 1000, statePath: file });
    assert.equal(state.firstRun, false);
    assert.equal(state.inferred, true);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).version, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check("apply records install state and the settings describe response exposes it", async () => {
  const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");
  const index = read("lib/index.js");
  assert.match(index, /import \{ recordInstallState \} from '\.\/install_state\.js'/);
  assert.match(index, /recordInstallState\(\{[\s\S]{0,200}version: PACKAGE_VERSION/);
  assert.match(index, /installState: \(\) => installState/);
  const bridge = read("lib/index.js");
  assert.match(bridge, /install: extensions\.installState\?\.\(\) \?\? null/);
  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.files.includes("lib/"), "lib/install_state.js must be published");
});

console.log(`OK: ${checks} first-run checks passed`);
