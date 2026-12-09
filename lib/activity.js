// #144：搜索动态面板的数据面。
//
// 宿主的 tools/execute 是「分发前后」的 waterfall，可以把整个工具执行体包在
// 一个 AsyncLocalStorage 里，于是搜索链内部任何 await 之后都还知道「这次是哪个
// 会话调用的」。这比给 provider.search 传参更可靠：宿主自己的 web_search 也走
// ctx.web.search，同样会落进这个上下文。
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  remember as rememberPayload,
  recall as recallPayload,
  forget as forgetPayloads,
  reset as resetPayloads,
} from "./payload_store.js";

// 每个会话保留 500 条，够回看一整段长对话里的每次搜索。
// 不设全局天花板：总量随会话数增长，由用户自己删会话时清理。
const HISTORY_PER_SESSION_MAX = 500;
// 全局上限：会话一多，光按会话算就没有上限了（#200）。2000 条 × 平均 1.7KB
// 大约 3.4MB，配合下面的字节上限实际会先触到 2MB。
const HISTORY_TOTAL_MAX = 2000;
// 落盘体积上限。超过就丢最旧的：文件越大，每次重写越慢。
const HISTORY_BYTES_MAX = 2 * 1024 * 1024;
// 超过这个天数的记录不再保留（0 表示不限）。
const HISTORY_RETENTION_DAYS = 30;
// 写盘合并窗口：一次搜索会连写十几次，攒一拍再落。
const WRITE_COALESCE_MS = 250;

const storage = new AsyncLocalStorage();

// ---------------------------------------------------------------------------
// 历史落盘
//
// 只在内存里的话，重启就没了——面板的价值是「刚才那次搜了什么」，重启后
// 还要能回看。写 JSON，放在 dsh home 下。
//
// 三条约束：
//   1) 失败一律吞掉。面板是只读的观测面，不能因为写盘失败影响搜索本身。
//   2) 写是原子的：先写 .tmp 再 rename，避免断电/崩溃留下半截 JSON。
//   3) 读回来要校验形状：文件被手改过、换过版本，宁可当空历史，也不要抛。
// ---------------------------------------------------------------------------
const HISTORY_VERSION = 1;
// 断言脚本会 import 本模块并调用 begin/finish，那些记录会写进这里。给它们一个
// 关掉落盘的开关，否则跑一次测试就把用户真实的历史覆盖掉（已经踩过一次）。
// 生产环境不设这个变量：默认就是落盘。
//
// 每次写之前都重读 env：断言要先写一个临时目录验证落盘，再关掉，读一次固化在
// 模块加载时的那种写法会让两件事冲突。
const persistenceDisabled = () => process.env.DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST === "1";

// 设置页里的「把搜索记录写到本地」。默认开；面板关掉时也停 —— 落盘唯一的读者
// 就是那个面板，面板关了还写纯属负担（#200）。
let persistEnabled = true;
export function setPersistEnabled(value) {
  persistEnabled = value !== false;
}
export function isPersistEnabled() {
  return persistEnabled && !persistenceDisabled();
}

// 路径也每次现算：断言要在临时 DSH_HOME 里验证落盘，读一次固化在模块加载时
// 的那种写法会让它一直写用户的真实目录。
const historyFile = () => path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "free-search-activity.json");

function readHistoryFile() {
  try {
    const raw = fs.readFileSync(historyFile(), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.version !== HISTORY_VERSION || !Array.isArray(parsed.entries)) return [];
    // 只收形状对的记录：缺 id / query 的当脏数据丢掉。
    return parsed.entries.filter(
      (entry) => entry && typeof entry.id === "string" && typeof entry.query === "string",
    );
  } catch {
    return [];
  }
}

/**
 * 裁剪历史。四条限制一起作用，谁先触发就按时间丢最旧的：
 *
 *   1. 每个会话 HISTORY_PER_SESSION_MAX 条 —— 面板按会话查，全局 FIFO 会把
 *      一次长对话的中段记录挤掉。
 *   2. 全局 HISTORY_TOTAL_MAX 条 —— 会话一多，光按会话算就没有上限了。
 *   3. 全局 HISTORY_BYTES_MAX 字节 —— 真正决定写盘耗时的是这个：一条记录带
 *      标题和摘要平均 1.7KB，几千条就是 8MB，每次搜索重写一遍能卡 30ms。
 *   4. HISTORY_RETENTION_DAYS 天 —— 老记录没人看，却一直在拖慢每次写。
 *
 * history 是按时间倒序的扁平数组，所以同一条会话的记录在数组里散落着——
 * 不能 slice，要按 sessionId 计数。
 */
function trimHistory(entries) {
  const cutoff = Date.now() - HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const perSession = new Map();
  const kept = [];
  for (const entry of entries) {
    const startedAt = Number(entry?.startedAt) || 0;
    // startedAt 缺失的旧记录不按时间淘汰，免得整份历史被清空。
    if (startedAt > 0 && startedAt < cutoff) continue;
    const key = String(entry?.sessionId ?? "");
    const used = perSession.get(key) ?? 0;
    if (used >= HISTORY_PER_SESSION_MAX) continue;
    perSession.set(key, used + 1);
    kept.push(entry);
    if (kept.length >= HISTORY_TOTAL_MAX) break;
  }
  return kept;
}

/** 按字节再裁一刀。只在写盘前跑：逐条 stringify 有成本，不适合每次 finish 都做。 */
function trimHistoryByBytes(entries) {
  let total = 0;
  let end = 0;
  for (const entry of entries) {
    let size = 0;
    try {
      // 按 UTF-8 字节算，不是字符串长度：中文一个字三字节，用 length 会低估三倍，
      // 2MB 的上限实际能写出 6MB 的文件。
      size = Buffer.byteLength(JSON.stringify(entry), "utf8");
    } catch {
      size = 0;
    }
    if (total + size > HISTORY_BYTES_MAX) break;
    total += size;
    end += 1;
  }
  return entries.slice(0, end);
}

// 写盘：合并窗口 + 串行化。
//
// 一次搜索会连写十几次（每个引擎结束都写）。以前是每个微任务同步写一遍整份
// 文件，8MB 时一次就卡 30ms。现在攒 250ms 写一次，用异步 API，并保证同一时刻
// 只有一个写者 —— 否则两次 rename 会互相覆盖。
let pendingWrite = null;
let writeTimer = null;
let writing = false;

function scheduleWrite() {
  if (!isPersistEnabled()) return;
  // 写之前裁一次字节：内存里可以多留，落盘的不行。
  history = trimHistoryByBytes(trimHistory(history));
  try {
    pendingWrite = JSON.stringify({ version: HISTORY_VERSION, entries: history });
  } catch {
    return;
  }
  if (writeTimer !== null || writing) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    void drainWrites();
  }, WRITE_COALESCE_MS);
}

async function writeOnce(payload) {
  try {
    const file = historyFile();
    const tmp = `${file}.tmp`;
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(tmp, payload, "utf8");
    await fs.promises.rename(tmp, file);
  } catch {
    // 磁盘满 / 权限不足 / 路径被占：面板少一段历史，不影响搜索。
  }
}

async function drainWrites() {
  if (writing) return;
  writing = true;
  try {
    while (pendingWrite !== null && isPersistEnabled()) {
      const payload = pendingWrite;
      pendingWrite = null;
      await writeOnce(payload);
    }
  } finally {
    writing = false;
  }
}

/** 断言用：把还在攒的那次写立刻落地，并等它完成。 */
export async function flush() {
  if (writeTimer !== null) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  while (writing) await new Promise((resolve) => setTimeout(resolve, 5));
  if (pendingWrite !== null) await drainWrites();
  while (writing) await new Promise((resolve) => setTimeout(resolve, 5));
}

const runStorage = new AsyncLocalStorage();

let seq = 0;
let history = readHistoryFile();
{
  // 启动时先裁一次：从旧版本升上来的文件可能有 8MB，留着只会让每次写都慢。
  // 裁掉了就顺手重写一份，不然下次启动还要再裁。
  const trimmed = trimHistoryByBytes(trimHistory(history));
  if (trimmed.length !== history.length) {
    history = trimmed;
    scheduleWrite();
  }
}
let inflight = [];
// 临时诊断：面板空着时需要能分清「钩子没触发」和「钩子触发但记录丢了」。
let sawHook = 0;
let began = 0;
let finished = 0;
let engineCalls = 0;
let engineDropped = 0;

/**
 * 标在真正的 run 对象上。
 *
 * runStorage 里装过两种东西：`begin()` 建的 run，和 `withToolScope()` 塞进去的
 * `{ sessionId, turn }` 作用域。两者都非空，所以 `currentRun() != null` 分不清
 * 「已经有搜索在跑」和「只是在一个工具调用里」。调用方因此会误判成「已有 run」，
 * 跳过 begin —— multi_search 曾经就是这样一条记录都不产生。
 */
const RUN_MARK = Symbol("free-search.activity-run");

/** 在给定的会话上下文里执行 fn；sessionId 为空时也照样执行，只是不带归属。 */
export function withSession(sessionId, fn) {
  return storage.run({ sessionId: String(sessionId ?? "") }, fn);
}

/** 当前异步上下文里的会话 id（没有则为空串）。 */
export function ctxSession() {
  return runStorage.getStore()?.sessionId ?? "";
}

/** 当前异步上下文里的对话轮次（0 = 未知）。 */
export function ctxTurn() {
  return Number(runStorage.getStore()?.turn) || 0;
}

/** 当前异步上下文里的工具调用 id（空 = 不知道）。 */
export function ctxCallId() {
  return String(runStorage.getStore()?.callId ?? "");
}

/** 当前异步上下文里正在进行的搜索（没有则为 undefined）。 */
export function currentRun() {
  const store = runStorage.getStore();
  // 只有带标记的才算 run；withToolScope 塞进来的作用域对象不算。
  return store?.[RUN_MARK] === true ? store : undefined;
}

/**
 * 把 fn 包成一次活动记录。
 *
 * 已经被别的 run 包着（例如 platform_search 的 vimeo 回退会调 provider.search）
 * 时直接复用外层，不开第二条 —— 否则一次工具调用会在面板里出现两条记录。
 *
 * `engine` 可以是字符串，也可以是「拿结果换引擎名」的函数（video_search 的
 * 实际引擎要跑完才知道）。没有引擎名时面板那一栏会显示「暂无」。
 */
export async function scoped(fields, fn) {
  if (currentRun() !== undefined) return fn();

  const { engine, ...rest } = fields ?? {};
  const run = begin(rest);
  const known = typeof engine === "function" ? "" : String(engine ?? "").trim();
  if (known !== "") engineStart(run, known);

  const sourcesOf = (value) => (Array.isArray(value?.sources) ? value.sources.length : 0);

  try {
    const result = await runWith(run, fn);
    if (known !== "") {
      engineEnd(run, known, { count: sourcesOf(result) });
    } else if (typeof engine === "function") {
      // 引擎名来自结果，所以只能事后补记；把起点拉回整次搜索的开头，
      // 否则面板会显示一个假的 0ms。
      const late = String(engine(result) ?? "").trim();
      if (late !== "") {
        engineStart(run, late);
        const entry = run.engines[run.engines.length - 1];
        if (entry !== undefined) entry.startedAt = run.startedAt;
        engineEnd(run, late, { count: sourcesOf(result) });
      }
    }
    finish(run, { result });
    return result;
  } catch (error) {
    if (known !== "") engineEnd(run, known, { error });
    finish(run, { error });
    throw error;
  }
}

const now = () => Date.now();

function hostOf(url) {
  try {
    return new URL(String(url ?? "")).host || "";
  } catch {
    return "";
  }
}

function trimSources(sources) {
  if (!Array.isArray(sources)) return [];
  const out = [];
  for (const source of sources) {
    const url = String(source?.url ?? "");
    if (url === "" && String(source?.title ?? "").trim() === "") continue;
    const title = String(source?.title ?? "").trim() || url;
    // 哪个引擎找到的。multi 路径在来源上带 seenIn，provider.search 的 multi
    // 分支会把它改名成 engines 再往下传；两条路都要认。
    const raw = Array.isArray(source?.engines) ? source.engines : Array.isArray(source?.seenIn) ? source.seenIn : [];
    const engines = raw.map((id) => String(id)).filter((id) => id !== "");
    out.push({
      title,
      url,
      host: hostOf(url),
      ...(engines.length > 0 ? { engines } : {}),
    });
  }
  return out;
}

/** 开始一次搜索。返回的句柄在结束时要交给 finish()。 */
export function begin({ query, engine, mode, timeRange, sessionId, turn, callId } = {}) {
  const run = {
    [RUN_MARK]: true,
    id: `a${(seq += 1)}`,
    // 归属：显式传入 > 工具分发上下文里的会话 > 空（全局视图）。
    sessionId: String(sessionId ?? ctxSession() ?? ""),
    // 轮次：同一次对话里第几轮。拿不到就是 0，面板据此决定要不要显示。
    turn: Number.isFinite(Number(turn)) && Number(turn) > 0 ? Number(turn) : ctxTurn(),
    // 工具调用 id：把「这一条记录」和「那次调用交给模型的文本」对上。
    callId: String(callId ?? ctxCallId() ?? ""),
    query: String(query ?? "").slice(0, 400),
    mode: String(mode ?? ""),
    timeRange: String(timeRange ?? ""),
    startedAt: now(),
    currentEngine: "",
    engines: [],
    sources: [],
    totalResults: 0,
  };
  inflight.push(run);
  began += 1;
  activeRun = run;
  return run;
}

/** 把一次搜索放进异步上下文里跑，让内部各层都能拿到它。 */
export function runWith(run, fn) {
  return runStorage.run(run, fn);
}

/** 把工具分发上下文（会话 + 轮次 + 调用 id）套在工具体上。 */
export function withToolScope(scope, fn) {
  const sessionId = String(scope?.sessionId ?? "");
  const turn = Number(scope?.turn) || 0;
  const callId = String(scope?.callId ?? "");
  return runStorage.run({ sessionId, turn, callId }, fn);
}

/** 工具分发钩子被调用的次数（诊断用）。 */
export function noteHook() {
  sawHook += 1;
}

/** 诊断：记录一次「钩子拿到了 agent 但取不出会话 id」的形状，只留首个样本。 */
let missShape = null;
export function noteMiss(exec) {
  if (missShape !== null) return;
  const agent = exec?.agent;
  const shape = agent === undefined
    ? "agent: undefined"
    : [
        "keys=" + Object.keys(agent).join(","),
        "typeof id=" + typeof agent.id,
        "idValue=" + JSON.stringify(agent.id ?? null).slice(0, 40),
        "has session=" + (agent.session !== undefined),
        "session keys=" + (agent.session === undefined ? "-" : Object.keys(agent.session).join(",")),
      ].join(" ");
  missShape = shape;
}

/**
 * 诊断快照。
 *
 * 关键的一对是 sessionHistory / history：只给全局总数看不出隔离是否生效，
 * 面板到底读到的是「本会话的记录」还是「全库的记录」必须并排显示。
 */
export function stats(sessionId = "") {
  const key = String(sessionId ?? "");
  const owns = (entry) => key === "" || entry.sessionId === key;
  return {
    sawHook,
    began,
    finished,
    history: history.length,
    inflight: inflight.length,
    sessionHistory: history.filter(owns).length,
    sessionInflight: inflight.filter(owns).length,
    attributed: history.some((entry) => entry.sessionId !== ""),
    engineCalls,
    engineDropped,
    missShape,
  };
}

function findEngine(run, engine) {
  return run.engines.find((entry) => entry.id === engine && entry.status === "running");
}

/**
 * 模块级「当前 run」。
 *
 * 引擎事件不能只靠 AsyncLocalStorage：engineRuntime.run() 是一个并发限流器，
 * 它把回调排进队列后，执行时的异步上下文已经换掉了，ALS 里取不到 run，
 * 于是 engineStart/engineEnd 被静默丢弃（面板只剩「引擎 暂无」）。
 * 这里留一个模块级引用兜底：begin 时记下，finish 时清掉。
 */
let activeRun = null;

/** 标记某个引擎开始尝试。 */
export function engineStart(run, engine) {
  engineCalls += 1;
  const target = run ?? activeRun;
  if (!target || !engine) { engineDropped += 1; return; }
  target.currentEngine = engine;
  target.engines.push({ id: String(engine), status: "running", count: 0, startedAt: now() });
}

/** 结束某个引擎的尝试：count>0 为成功，error 表示失败，skipped 表示跳过。 */
export function engineEnd(run, engine, { count = 0, error, skipped } = {}) {
  const target = run ?? activeRun;
  if (!target || !engine) { engineDropped += 1; return; }
  const entry = findEngine(target, engine);
  if (!entry) return;
  entry.count = Number(count) || 0;
  entry.ms = Math.max(0, now() - (entry.startedAt ?? now()));
  entry.status = skipped ? "skipped" : entry.count > 0 ? "ok" : "failed";
  if (entry.status === "failed") entry.failureClass = failureClassOf(error);
  if (entry.status === "skipped") entry.skipReason = skipReasonOf(error);
  target.currentEngine = "";
}

function failureClassOf(error) {
  const message = String(error?.message ?? error ?? "").toLowerCase();
  if (error?.class) return String(error.class);
  if (/\b429\b|rate limit|too many requests/.test(message)) return "quota";
  if (/\b40[13]\b|unauthorized|invalid api key/.test(message)) return "auth";
  if (/403|captcha|bot|blocked/.test(message)) return "bot-wall";
  if (/timeout|econnreset|enotfound|network|fetch failed/.test(message)) return "transient";
  if (/0 results|parse|invalid/.test(message)) return "invalid-response";
  return "unknown";
}

function skipReasonOf(error) {
  const message = String(error?.message ?? error ?? "").toLowerCase();
  if (/time/.test(message)) return "time-filter";
  if (/key|credential/.test(message)) return "no-key";
  if (/disabled/.test(message)) return "disabled";
  return "skipped";
}

/** 结束一次搜索。result 为成功结果，error 为失败。 */
export function finish(run, { result, error } = {}) {
  if (!run) return;
  inflight = inflight.filter((entry) => entry !== run);
  if (activeRun === run) activeRun = null;
  finished += 1;

  // 缓存命中的引擎记录由 noteCacheHit 在命中点写入（那里能拿到缓存里的
  // provider）。这里只兜底：如果命中路径没记上，至少别让引擎栏空着。
  if (result?._cache === "hit" && run.engines.length === 0) {
    noteCacheHit(run, result?.provider ?? result?.engine, Array.isArray(result?.sources) ? result.sources.length : 0);
  }
  const endedAt = now();
  const record = {
    id: run.id,
    sessionId: run.sessionId,
    callId: run.callId ?? "",
    query: run.query,
    mode: run.mode,
    timeRange: run.timeRange,
    turn: run.turn ?? 0,
    startedAt: run.startedAt,
    endedAt,
    ms: endedAt - run.startedAt,
    ok: !error,
    engines: run.engines.map(({ id, status, count, ms, failureClass, skipReason, cached }) => ({
      id,
      status,
      count,
      ms: Math.max(0, ms ?? 0),
      ...(failureClass === undefined ? {} : { failureClass }),
      ...(skipReason === undefined ? {} : { skipReason }),
      ...(cached === true ? { cached: true } : {}),
    })),
    sources: trimSources(result?.sources),
    totalResults: Array.isArray(result?.sources) ? result.sources.length : 0,
    cache: result?._cache === "hit" ? "hit" : "miss",
    ...(error === undefined ? {} : { error: String(error?.message ?? error).slice(0, 300) }),
  };
  history.unshift(record);
  history = trimHistory(history);
  scheduleWrite();
}

// ---------------------------------------------------------------------------
// 模型实际收到的文本（tools/result 的回填）
// ---------------------------------------------------------------------------

/** URL 归一：去 www、去结尾斜杠、忽略大小写。追踪参数不影响主机与路径。 */
function urlKey(value) {
  try {
    const u = new URL(String(value ?? ""));
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/$/, "")).toLowerCase();
  } catch {
    return String(value ?? "").toLowerCase();
  }
}

/** 这段文本里作为 markdown 链接出现的所有地址。 */
function linkKeys(text) {
  const keys = new Set();
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^\s*[-*]\s+\[[^\]]+\]\((https?:[^)\s]+)\)/);
    if (m) keys.add(urlKey(m[1]));
  }
  return keys;
}

/**
 * 记下这次调用最终交给模型的文本，并把摘要补进对应记录。
 *
 * 为什么补摘要：面板每 2 秒拉一次快照，正文有几 KB，不能跟着快照走。
 * 摘要里只留「多少字节 / 多少条来源真的进了文本」，面板据此显示 10 / 37。
 */
export function attachResult(callId, text) {
  const id = String(callId ?? "").trim();
  if (id === "") return null;

  // 只存「插件自己建过记录」的调用。tools/result 是全局事件，read / write /
  // pwsh 的结果也会走到这里 —— 把文件内容和命令输出存进面板既没用又危险。
  // 没有对应记录就直接丢弃，顺带把存储范围钉死在搜索上。
  //
  // 用 filter 而不是 find：research 会在一次工具调用里跑多次内部搜索，产生好几条
  // 记录、共用一个 callId。只认第一条的话，其余记录永远拿不到摘要。
  const records = history.filter((entry) => entry.callId === id);
  if (records.length === 0) return null;

  const stored = rememberPayload(id, text);
  if (stored === null) return null;

  const keys = linkKeys(text);
  for (const record of records) {
    const sources = Array.isArray(record.sources) ? record.sources : [];
    record.text = {
      chars: stored.chars,
      bytes: stored.bytes,
      truncated: stored.truncated,
      matched: sources.filter((source) => keys.has(urlKey(source?.url))).length,
      total: sources.length,
    };
  }
  scheduleWrite();
  return stored;
}

/** 取回某次调用的正文（面板点开「模型收到的」时才调）。 */
export function payload(callId) {
  return recallPayload(callId);
}

/**
 * 记一次缓存命中。
 *
 * 缓存命中会从 provider.search 的早退分支直接返回，根本不进引擎循环，
 * 于是 run.engines 是空的，面板只能显示「引擎 暂无」。
 * 缓存条目里保存着当时的 provider（= 真正跑出这批结果的引擎），用它补一条。
 */
export function noteCacheHit(run, engine, count) {
  const id = String(engine ?? "").trim() || "cache";
  const target = run ?? activeRun;
  if (!target) return;
  // 已经有同样一条就不再重复（同一引擎命中两次缓存的情况）。
  const existing = target.engines.find((entry) => entry.id === id && entry.cached === true);
  if (existing !== undefined) {
    existing.count = Number(count) || existing.count;
    return;
  }
  target.engines.push({
    id,
    status: "ok",
    count: Number(count) || 0,
    startedAt: target.startedAt,
    ms: 0,
    cached: true,
  });
}

/** 某个会话的快照：进行中的条目 + 最近一次完成 + 历史。 */
export function snapshot(sessionId = "") {
  const key = String(sessionId ?? "");
  const owns = (entry) => key === "" || entry.sessionId === key;
  const current = inflight.filter(owns).map((run) => ({
    id: run.id,
    query: run.query,
    turn: run.turn ?? 0,
    currentEngine: run.currentEngine,
    enginesDone: run.engines.filter((entry) => entry.status !== "running").length,
    enginesTotal: Math.max(run.engines.length, run.enginesDone),
    engines: run.engines.map(({ id, status, count }) => ({ id, status, count })),
    startedAt: run.startedAt,
    ms: now() - run.startedAt,
  }));
  const forSession = history.filter(owns);
  // 归因兜底：如果这条会话名下一条都没有，而全库记录也全都没带会话 id
  // （宿主没给 agent 身份的情形），就让面板显示这些记录，否则面板永远是空的。
  // 只要有任何记录带了别的会话 id，就不越权显示。
  const unattributed = history.every((entry) => entry.sessionId === "");
  const visible = forSession.length > 0 || key === "" || !unattributed ? forSession : history;
  // 同一份兜底也要用在 in-flight 上，否则「进行中」那一块永远是空的。
  const currentVisible = !unattributed || key === "" || current.length > 0
    ? current
    : inflight.map((run) => ({
        id: run.id,
        query: run.query,
        currentEngine: run.currentEngine,
        enginesDone: run.engines.filter((entry) => entry.status !== "running").length,
        enginesTotal: Math.max(run.engines.length, run.enginesDone),
        engines: run.engines.map(({ id, status, count }) => ({ id, status, count })),
        startedAt: run.startedAt,
        ms: now() - run.startedAt,
      }));
  return {
    current: currentVisible,
    latest: visible[0] ?? null,
    // 面板一次只需要这个会话最近的记录；per-session 上限已由 trimHistory 保证。
    history: visible.slice(0, HISTORY_PER_SESSION_MAX),
  };
}

/** 清空记录（内存 + 落盘的文件）。 */
export function clear(sessionId = "") {
  const key = String(sessionId ?? "");
  if (key === "") {
    forgetPayloads(history.map((entry) => entry.callId).filter(Boolean));
    history = [];
    inflight = [];
    scheduleWrite();
    return;
  }
  const dropped = history.filter((entry) => entry.sessionId === key);
  forgetPayloads(dropped.map((entry) => entry.callId).filter(Boolean));
  history = history.filter((entry) => entry.sessionId !== key);
  inflight = inflight.filter((entry) => entry.sessionId !== key);
  scheduleWrite();
}

/** 测试用：把模块状态恢复干净。 */
export function resetForTests() {
  // 测试不落盘：否则跑断言会把真实历史清掉。
  seq = 0;
  activeRun = null;
  engineCalls = 0;
  engineDropped = 0;
  history = [];
  inflight = [];
  sawHook = 0;
  began = 0;
  finished = 0;
  resetPayloads();
}

export const ACTIVITY_LIMITS = {
  HISTORY_PER_SESSION_MAX,
  HISTORY_TOTAL_MAX,
  HISTORY_BYTES_MAX,
  HISTORY_RETENTION_DAYS,
  WRITE_COALESCE_MS,
};
