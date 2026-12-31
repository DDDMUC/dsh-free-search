// Unit tests for deep research report delete & reveal actions and "..." menu wiring.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deleteReportFile, revealReportFile, readReportFile } from "../lib/deep_research.js";

let checks = 0;
function check(name, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-dr-actions-"));
const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshfs-dr-outside-"));
try {
  const reportName = "sample-report.md";
  const reportPath = path.join(tmpDir, reportName);
  const outsideFile = path.join(outsideDir, "secret.md");
  fs.writeFileSync(reportPath, "---\nquery: Test\n---\n\n# Test\nHello\n", "utf8");
  fs.writeFileSync(outsideFile, "keep", "utf8");

  check("revealReportFile picks platform-appropriate file manager args without shell", () => {
    const calls = [];
    const execFileImpl = (cmd, args) => {
      calls.push({ cmd, args });
      return { unref() {} };
    };
    const win = revealReportFile(tmpDir, reportName, { execFileImpl, platform: "win32" });
    assert.equal(win.opened, true);
    assert.deepEqual(calls[0], { cmd: "explorer.exe", args: [`/select,${reportPath}`] });

    revealReportFile(tmpDir, reportName, { execFileImpl, platform: "darwin" });
    assert.deepEqual(calls[1], { cmd: "open", args: ["-R", reportPath] });

    revealReportFile(tmpDir, reportName, { execFileImpl, platform: "linux" });
    assert.deepEqual(calls[2], { cmd: "xdg-open", args: [tmpDir] });
  });

  check("deleteReportFile removes only valid report files inside report dir", () => {
    assert.throws(() => deleteReportFile(tmpDir, "../outside.md"), /invalid report name/);
    assert.throws(() => deleteReportFile(tmpDir, "notes.txt"), /invalid report name/);
    assert.throws(() => deleteReportFile(tmpDir, path.join("sub", "a.md")), /invalid report name/);
    assert.throws(() => revealReportFile(tmpDir, "../secret.md"), /invalid report name/);
    assert.throws(() => deleteReportFile(tmpDir, "missing.md"), /report not found/);

    const res = deleteReportFile(tmpDir, reportName);
    assert.deepEqual(res, { name: reportName, deleted: true });
    assert.equal(fs.existsSync(reportPath), false);
    assert.equal(fs.existsSync(outsideFile), true);
    assert.throws(() => readReportFile(tmpDir, reportName), /report not found/);
  });

  check("bridge, server, and client wire delete/reveal routes and ... menu", () => {
    const bridge = fs.readFileSync(new URL("../src/server/bridge.js", import.meta.url), "utf8");
    const server = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
    const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
    assert.match(bridge, /deep-research-delete/);
    assert.match(bridge, /deep-research-reveal/);
    assert.match(server, /deleteReportFile\(/);
    assert.match(server, /revealReportFile\(/);
    assert.match(client, /bridgeDeepResearchDelete/);
    assert.match(client, /bridgeDeepResearchReveal/);
    assert.match(client, /dsfs-dr-moreBtn/);
    assert.match(client, /dsfs-dr-menu/);
    assert.match(client, /在本地文件夹打开/);
    assert.match(client, /删除报告/);
  });

  check("DeepResearchView guards stale polls, adapts poll cadence, and pauses when hidden", () => {
    const client = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
    const start = client.indexOf("function DeepResearchView(");
    const end = client.indexOf("function ActivityEngines(", start);
    assert.ok(start > 0 && end > start, "DeepResearchView block found");
    const block = client.slice(start, end);
    assert.match(block, /mutationSeqRef/, "uses mutation sequence guard");
    assert.match(block, /seq !== mutationSeqRef\.current/, "ignores stale poll responses");
    assert.match(block, /DR_POLL_ACTIVE_MS : DR_POLL_IDLE_MS/, "backs off polling when idle");
    assert.match(block, /isPageHidden\(\)/, "pauses polling while page is hidden");
    assert.match(block, /onPageVisible\(/, "refreshes when page becomes visible");
    assert.equal(block.includes("dsfs-dr-textarea"), false, "removes the topic textarea from the sidebar card");
    assert.equal(block.includes("dsfs-dr-startBtn"), false, "removes the start research button from the sidebar card");
    assert.equal(block.includes("dsfs-dr-rounds"), false, "removes the rounds control from the sidebar card");
    assert.match(block, /const checking = status === null;/, "distinguishes initial loading from not-installed");
    assert.match(block, /lastKnownDrStatus/, "caches last confirmed status across tab switches");
    assert.match(block, /t\.drChecking/, "shows checking pill while loading");
    assert.match(client, /showResearch = false/, "hides the 3rd tab by default until installed");
    assert.match(client, /tab === "research" && showResearch/, "guards the research tab view when uninstalled");
    assert.match(client, /if \(!installed\) setTab\(\(cur\) => \(cur === "research" \? "activity" : cur\)\)/, "falls back to activity tab on uninstall");
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.rmSync(outsideDir, { recursive: true, force: true });
}

console.log(`OK: ${checks} deep research action checks passed`);
