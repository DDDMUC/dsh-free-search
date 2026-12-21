// Shared scheduling/reporting helpers for tools/run-assertions.mjs.
// Kept dependency-free so the runner itself can be unit-tested offline.
import os from "node:os";

export function defaultJobs(env = process.env, cpus = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length) {
  const raw = env?.DSH_TEST_JOBS;
  if (raw !== undefined && raw !== null && String(raw).trim() !== "") {
    const parsed = Math.floor(Number(raw));
    if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  }
  return Math.min(4, Math.max(1, (Number(cpus) || 1) - 1));
}

export function runPool(tasks, limit) {
  const list = Array.from(tasks ?? []);
  if (list.length === 0) return Promise.resolve([]);
  const width = Math.max(1, Math.min(Math.floor(Number(limit)) || 1, list.length));
  const results = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= list.length) return;
      results[index] = await list[index]();
    }
  };
  return Promise.all(Array.from({ length: width }, () => worker())).then(() => results);
}

export function parseChecks(output) {
  let checks = 0;
  for (const match of String(output ?? "").matchAll(/OK: (\d+)/g)) checks = Number(match[1]);
  return checks;
}

export async function runAssertions({ names, jobs, runScript, write = () => {} }) {
  const list = Array.from(names ?? []);
  const results = new Array(list.length);
  let flushed = 0;
  let checks = 0;
  const failed = [];

  const flush = () => {
    while (flushed < list.length && results[flushed] !== undefined) {
      const item = results[flushed++];
      write(`\n=== ${item.name}\n`);
      if (item.output) write(item.output.endsWith("\n") ? item.output : `${item.output}\n`);
      if (item.errorMessage) write(`${item.errorMessage}\n`);
    }
  };

  const tasks = list.map((name, index) => async () => {
    let raw;
    let errorMessage = "";
    try {
      raw = await runScript(name);
    } catch (error) {
      raw = { status: null, stdout: "", stderr: "" };
      errorMessage = String(error?.message ?? error);
    }
    const stdout = raw?.stdout ?? "";
    const stderr = raw?.stderr ?? "";
    let output = `${stdout}${stderr}`;
    if (raw?.error) {
      const message = String(raw.error?.message ?? raw.error);
      if (!output.includes(message)) output += `${output && !output.endsWith("\n") ? "\n" : ""}${message}\n`;
    }
    if (errorMessage && !output.includes(errorMessage)) {
      output += `${output && !output.endsWith("\n") ? "\n" : ""}${errorMessage}\n`;
    }
    const ok = !raw?.error && !errorMessage && raw?.status === 0;
    const item = { name, ok, output, errorMessage: "", checks: parseChecks(output) };
    results[index] = item;
    if (!ok) failed.push(name);
    checks += item.checks;
    flush();
    return item;
  });

  await runPool(tasks, jobs);

  const orderedFailed = list.filter((name) => failed.includes(name));
  const summary =
    `\n${list.length} scripts, ${checks} checks` +
    (orderedFailed.length ? `, failed: ${orderedFailed.join(", ")}` : ", all passed");
  write(`${summary}\n`);
  return { checks, failed: orderedFailed, summary: summary.trim() };
}

export function formatSpawnResult({ status, signal, stdout, stderr, error, timedOut, timeout }) {
  const result = { status, signal, stdout: stdout ?? "", stderr: stderr ?? "", error: error ?? null };
  if (timedOut) result.error = new Error(`timed out after ${timeout}ms`);
  return result;
}
