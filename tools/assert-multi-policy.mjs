// #69 Phase 1（第一批）· multi 执行策略断言（零依赖离线）
//
// 对应 reporter #69 §1 / §3 的约束：
//   §1 「These are concurrency ceilings, not requirements to execute exactly that
//       many engines.」——上限是天花板，候选不够就少跑，不得凑数。
//   §3 「distinguish an optional target number of successful responses from a hard
//       minimum... should not discard valid evidence or fail solely because a
//       configured success target was not reached.」——目标成功数不是硬下限。
//   §6 兼容：默认值必须让现有行为完全不变，升级对用户透明。
import { selectEngines, planTopUp, resolveMaxEngines, resolveMinSources, describeTarget, REQUIRED_CREDENTIALS, credentialRequirement, isCredentialEligible, partitionByCredentials, SEARCH_TIERS, SEARCH_PROFILES, normalizeSearchProfile, profileAppliesTo, profileWantsMulti, effectiveMaxEngines, effectiveMinSources } from "../lib/multi_policy.js";

let passed = 0;
const failures = [];
const check = (name, cond) => {
  if (cond) { passed++; console.log("  ok  " + name); }
  else { failures.push(name); console.log("  FAIL " + name); }
};

const POOL = ["bing", "baidu", "aliyun", "anysearch"];

// ---------- A. 并发上限：默认必须等于现况（不限制） ----------
check("默认（不配置上限）→ 跑整池，与现况一致", selectEngines(POOL, undefined).join() === POOL.join());
check("上限 0 → 不限制（兼容旧配置）", selectEngines(POOL, 0).length === 4);
check("上限负数 → 不限制", selectEngines(POOL, -3).length === 4);
check("上限非数字 → 不限制", selectEngines(POOL, "abc").length === 4);
check("上限 null → 不限制", selectEngines(POOL, null).length === 4);

// ---------- B. 并发上限：天花板语义 ----------
check("上限 3 / 池 4 → 只跑 3", selectEngines(POOL, 3).length === 3);
check("上限 1 / 池 4 → 只跑 1（Fast 语义）", selectEngines(POOL, 1).join() === "bing");
check("上限 6 / 池 4 → 只跑 4，不凑数（天花板不是配额）", selectEngines(POOL, 6).length === 4);
check("上限 2 → 取池内前 2（保持用户配置的优先级顺序）", selectEngines(POOL, 2).join() === "bing,baidu");
check("上限 3 → 顺序不被重排", selectEngines(POOL, 3).join() === "bing,baidu,aliyun");
check("空池 → 空", selectEngines([], 3).length === 0);
check("池含空项 → 过滤掉", selectEngines(["bing", "", null, "baidu"], 0).join() === "bing,baidu");
check("池含空项且受上限约束 → 仍正确", selectEngines(["bing", "", null, "baidu", "ddg"], 2).join() === "bing,baidu");

// ---------- C. resolve* 边界 ----------
check("resolveMaxEngines(0, 4) = 4（不限制）", resolveMaxEngines(0, 4) === 4);
check("resolveMaxEngines(2, 4) = 2", resolveMaxEngines(2, 4) === 2);
check("resolveMaxEngines(9, 4) = 4（不超过候选数）", resolveMaxEngines(9, 4) === 4);
check("resolveMaxEngines(2.7, 4) = 2（向下取整）", resolveMaxEngines(2.7, 4) === 2);
check("resolveMinSources(undefined) = 1", resolveMinSources(undefined, 4) === 1);
check("resolveMinSources(0) = 1（0 不是合法目标）", resolveMinSources(0, 4) === 1);
check("resolveMinSources(-2) = 1", resolveMinSources(-2, 4) === 1);
check("resolveMinSources(3) = 3", resolveMinSources(3, 4) === 3);
check("resolveMinSources(NaN) = 1", resolveMinSources(Number.NaN, 4) === 1);

// ---------- D. 目标成功数不是硬下限 ----------
check("已达标 → 不补跑（不浪费额度）", planTopUp({ attempted: ["bing", "baidu"], succeeded: 2, minSources: 2, chain: ["ddg", "exa"] }).length === 0);
check("已超额 → 不补跑", planTopUp({ attempted: ["bing", "baidu", "aliyun"], succeeded: 3, minSources: 2, chain: ["ddg"] }).length === 0);
check("未达标 → 给出补跑候选", planTopUp({ attempted: ["bing"], succeeded: 1, minSources: 3, chain: ["ddg", "exa"] }).join() === "ddg,exa");
check("补跑候选排除已尝试过的", planTopUp({ attempted: ["bing", "ddg"], succeeded: 1, minSources: 3, chain: ["ddg", "exa"] }).join() === "exa");
check("补跑候选保持链路顺序", planTopUp({ attempted: ["bing"], succeeded: 0, minSources: 3, chain: ["aliyun", "anysearch", "ddg"] }).join() === "aliyun,anysearch,ddg");
check("链路已耗尽（候选都已试过）→ 无补跑（调用方据此只发提示、不发失败）",
  planTopUp({ attempted: ["bing", "baidu", "ddg", "exa"], succeeded: 1, minSources: 3, chain: ["ddg", "exa"] }).length === 0);
check("链路里还剩没试过的 → 仍给候选（此时不该说耗尽）",
  planTopUp({ attempted: ["bing", "baidu"], succeeded: 1, minSources: 3, chain: ["ddg", "exa"] }).length === 2);
check("目标为 1 且已成功 1 → 无补跑", planTopUp({ attempted: ["bing"], succeeded: 1, minSources: 1, chain: ["ddg"] }).length === 0);
check("chain 非数组 → 不抛", planTopUp({ attempted: ["bing"], succeeded: 0, minSources: 2, chain: null }).length === 0);
check("attempted 非数组 → 不抛", planTopUp({ attempted: null, succeeded: 0, minSources: 2, chain: ["ddg"] }).join() === "ddg");

// ---------- E. 未达标时的提示（告知而非失败） ----------
check("已达标 → 无提示", describeTarget({ minSources: 2, achieved: 3 }) === null);
check("恰好达标 → 无提示", describeTarget({ minSources: 2, achieved: 2 }) === null);
check("未达标 → 产出可读提示", describeTarget({ minSources: 3, achieved: 1 }) === "sourcesTarget: 3, achieved: 1");

// ---------- G. 凭据资格：#69 §2「Missing credentials」必须在选上限之前滤掉 ----------
// 起因：multi 池默认 zh: [bing, baidu, aliyun, anysearch]。本机 baidu/aliyun 无 key，
// 但它们要到 runEngineTest 才发现 not configured —— 那时已经占掉了并发上限的名额。
// 上限设 3 时取走的正是这三个不可用的，唯一能跑的 anysearch 被切掉 → 整次 multi 失败。
const noneAvailable = () => false;
const allAvailable = () => true;

for (const keyless of ["ddg", "ddg-lite", "bing", "searxng"]) {
  check(`免 key 引擎 ${keyless} 永不被凭据过滤`, isCredentialEligible(keyless, noneAvailable));
}
for (const fallback of ["anysearch", "exa", "parallel"]) {
  check(`有免 key 兜底的 ${fallback} 缺 key 也算合格`, isCredentialEligible(fallback, noneAvailable));
}
for (const engine of Object.keys(REQUIRED_CREDENTIALS)) {
  check(`${engine} 缺 key → 不合格`, !isCredentialEligible(engine, noneAvailable));
  check(`${engine} 有 key → 合格`, isCredentialEligible(engine, allAvailable));
  const descs = credentialRequirement(engine);
  check(`${engine} 的凭据描述符带 env 与 settings 两项`,
    Array.isArray(descs) && descs.length > 0
    && descs.every((d) => typeof d.env === "string" && d.env && (typeof d.settings === "string" || d.settings === null)));
}
check("credentialRequirement 返回副本（外部改动不污染清单）",
  (() => { const a = credentialRequirement("zhipu"); a.push({ env: "X", settings: null }); return credentialRequirement("zhipu").length === 1; })());
check("免 key 引擎的 credentialRequirement 为 null", credentialRequirement("bing") === null);

// 池子实测：正是出问题那一幕
{
  const pool = ["bing", "zhipu", "doubao", "anysearch"];
  const onlyThese = (...ok) => (engine) => ok.includes(engine);
  const { eligible, missing } = partitionByCredentials(pool, onlyThese("bing", "anysearch"));
  check("出问题那一幕：bing/anysearch 通过凭据资格（无 key 也能跑）", eligible.join() === "bing,anysearch");
  check("被滤掉的正是 zhipu/doubao（占名额的元凶）", missing.join() === "zhipu,doubao");
  check("滤完再套上限 3，唯一可用引擎 anysearch 不再被切掉",
    selectEngines(eligible, 3).includes("anysearch"));
  check("滤完再套上限 1，退化成 Fast 语义", selectEngines(eligible, 1).join() === "bing");
  check("上限 0（默认）时仍跑满合格集，行为不变", selectEngines(eligible, 0).length === 2);
  check("全有 key 时滤不掉任何引擎", partitionByCredentials(pool, allAvailable).missing.length === 0);
  check("全没 key 时只留免 key/兜底引擎",
    partitionByCredentials(pool, noneAvailable).eligible.join() === "bing,anysearch");
  check("eligible+missing 覆盖全池且不改顺序",
    partitionByCredentials(pool, onlyThese("zhipu")).eligible.join() === "bing,zhipu,anysearch");
}

check("分区：空输入不抛", partitionByCredentials([], noneAvailable).eligible.length === 0);
check("分区：非数组不抛", partitionByCredentials(undefined, noneAvailable).missing.length === 0);
check("未知引擎不抛且算合格（宁放过不误杀）", isCredentialEligible("some-future-engine", noneAvailable));

// 交叉校验（防漂移）：清单必须与 index.js 里 runEngineTest 的 "not configured" 分支一一对应
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.join(here, "..", "lib", "index.js"), "utf8");

  for (const [engine, descs] of Object.entries(REQUIRED_CREDENTIALS)) {
    // 每个描述符的 env 名都必须能在 index.js 里找到对应的 "not configured" 或 resolver 用法
    const declared = descs.some((d) => src.includes(`${d.env} not configured`));
    check(`交叉校验：${engine} 的 ${descs[0].env} 在 index.js 里确实有 "not configured" 声明`, declared);
  }
  for (const engine of ["ddg", "ddg-lite", "bing", "searxng", "anysearch", "exa", "parallel", "you"]) {
    check(`交叉校验：${engine} 未被误列入必需凭据清单`, !(engine in REQUIRED_CREDENTIALS));
  }
  check("交叉校验：settings 名与 index.js 的 config 字段对应",
    Object.values(REQUIRED_CREDENTIALS).flat().every((d) => d.settings === null || src.includes(d.settings)));
}
check("兼容：不配置任何新字段 → 上限不限制、目标 1、无补跑",
  selectEngines(POOL, undefined).length === 4
  && resolveMinSources(undefined, 4) === 1
  && planTopUp({ attempted: ["bing"], succeeded: 1, minSources: resolveMinSources(undefined, 4), chain: ["ddg", "exa"] }).length === 0);

// ---------- G. 统一搜索档位（路由 + 预算 + 并发 + 目标源数共用一张表） ----------
check("档位只认四个合法值", SEARCH_PROFILES.join() === "off,fast,balanced,deep");
check("非法档位归 off", normalizeSearchProfile("turbo") === "off");
check("大小写与空格不影响", normalizeSearchProfile("  DEEP ") === "deep");
check("undefined / null 归 off", normalizeSearchProfile(undefined) === "off" && normalizeSearchProfile(null) === "off");

check("fast = 单引擎 / 1 并发 / 1 目标 / 8s",
  SEARCH_TIERS.fast.multi === false && SEARCH_TIERS.fast.maxEngines === 1 && SEARCH_TIERS.fast.minSources === 1 && SEARCH_TIERS.fast.budgetMs === 8000);
check("balanced = 多引擎 / 3 并发 / 1 目标 / 15s",
  SEARCH_TIERS.balanced.multi === true && SEARCH_TIERS.balanced.maxEngines === 3 && SEARCH_TIERS.balanced.minSources === 1 && SEARCH_TIERS.balanced.budgetMs === 15000);
check("deep = 多引擎 / 6 并发 / 2 目标 / 30s",
  SEARCH_TIERS.deep.multi === true && SEARCH_TIERS.deep.maxEngines === 6 && SEARCH_TIERS.deep.minSources === 2 && SEARCH_TIERS.deep.budgetMs === 30000);
check("off = 跟随 provider / 不限制并发 / 1 目标 / 30s",
  SEARCH_TIERS.off.multi === false && SEARCH_TIERS.off.maxEngines === 0 && SEARCH_TIERS.off.minSources === 1 && SEARCH_TIERS.off.budgetMs === 30000);
check("档位能驱动既有两个旋钮（selectEngines / resolveMinSources）",
  selectEngines(POOL, SEARCH_TIERS.fast.maxEngines).length === 1
  && resolveMinSources(SEARCH_TIERS.deep.minSources, 4) === 2);
// 前后端同源：client.js 由 Rollup 打包同一个 lib/search_tiers.js，不再内联第二份档位表。
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const pathMod = await import("node:path");
  const here = pathMod.dirname(fileURLToPath(import.meta.url));
  const clientSrc = readFileSync(pathMod.join(here, "..", "lib", "client.js"), "utf8");
  check("交叉校验：client.js 打包了共享档位表", clientSrc.includes("SEARCH_TIERS") && clientSrc.includes("normalizeSingleTier") && clientSrc.includes("normalizeMultiTier"));
  check("交叉校验：client.js 不再内联 MULTI_PRESET_VALUES", !clientSrc.includes("MULTI_PRESET_VALUES"));
  check("交叉校验：旧 multiPreset 文案已移除", !clientSrc.includes("multiPreset"));
}

// ---------- G2. 档位接线 ----------
check("off 不接管路由", profileAppliesTo("off", "auto") === false);
check("provider 空 / auto / multi 时接管", profileAppliesTo("fast", "") && profileAppliesTo("fast", "auto") && profileAppliesTo("deep", "multi"));
check("点名了具体引擎就不接管", profileAppliesTo("deep", "bing") === false);
check("非法档位同样不接管", profileAppliesTo("turbo", "auto") === false);

check("balanced / deep 走多引擎，fast / off 不走", profileWantsMulti("deep") === true && profileWantsMulti("balanced") === true && !profileWantsMulti("fast") && !profileWantsMulti("off"));

check("上限：显式配置优先", effectiveMaxEngines(3, "deep") === 3);
check("上限：没配时 deep = 6", effectiveMaxEngines(0, "deep") === 6);
check("上限：fast = 1，balanced = 3", effectiveMaxEngines(0, "fast") === 1 && effectiveMaxEngines(0, "balanced") === 3);
check("上限：off 保持不限制", effectiveMaxEngines(0, "off") === 0);
check("上限：非数字配置也能回落到档位", effectiveMaxEngines("abc", "deep") === 6);
check("上限：负数配置回落到档位", effectiveMaxEngines(-2, "deep") === 6);

check("目标源数：显式配置优先", effectiveMinSources(4, "deep") === 4);
check("目标源数：没配时 deep = 2，其余 = 1",
  effectiveMinSources(0, "deep") === 2 && effectiveMinSources(0, "off") === 1 && effectiveMinSources(0, "fast") === 1 && effectiveMinSources(0, "balanced") === 1);

// ---------- H. 档位接线（源码断言：路由与缓存 key 都认档位） ----------
{
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.join(here, "..", "lib", "index.js"), "utf8");
  const clientSrc = readFileSync(path.join(here, "..", "lib", "client.js"), "utf8");
  const coreSrc = readFileSync(path.join(here, "..", "packages", "core", "src", "search_plan.js"), "utf8");

  check("路由：balanced/deep → multi，fast → auto", coreSrc.includes('profileWantsMulti(searchProfile) ? "multi" : "auto"') && src.includes("resolveSearchMode({"));
  check("路由：显式引擎与会话覆盖优先于档位", coreSrc.includes('const profileDrives = chosenSession === "" && explicitEngine === "" && profileAppliesTo(') && src.includes("resolveSearchMode({"));
  check("缓存 key 用生效上限而不是原始配置", src.includes("effectiveMaxEngines(tierMaxEngines, searchProfile)"));
  check("缓存 key 用生效目标源数", src.includes("effectiveMinSources(tierMinSources, searchProfile)"));
  check("multi 选择引擎用同一份生效上限", src.includes("effectiveMaxEngines(multiTier.maxEngines, multiTier.profile)"));
  check("multi 目标源数用同一份生效值", src.includes("effectiveMinSources(multiTier.minSources, multiTier.profile)"));
  check("schema 默认 off", src.includes('searchProfile: z.string().default("off")'));
  check("设置页渲染独立的单引擎/并发档位", clientSrc.includes("applySingleTier(id)") && clientSrc.includes("applyMultiTier(id)") && clientSrc.includes("searchProfileSingleGroup") && clientSrc.includes("searchProfileMultiGroup"));
  check("设置页能写回两组档位", clientSrc.includes('path: ["singleTier"]') && clientSrc.includes('path: ["multiTier"]'));
  check("schema 默认关闭 engineRotation", src.includes("engineRotation: z.boolean().default(false)"));
  check("auto 与 multi 共用 planCandidates", src.includes("planCandidates(routerHead,") && src.includes("planCandidates(eligible,"));
  check("缓存 key 包含 engineRotation", src.includes("engineRotation: cfg.engineRotation === true"));
  const poolPolicyBlock = clientSrc.slice(clientSrc.indexOf("t.poolPolicySection"), clientSrc.indexOf('renderPoolField("zh"'));
  check(
    "设置页暴露 engineRotation 开关并归入池策略区块",
    clientSrc.includes('path: ["engineRotation"]')
      && poolPolicyBlock.includes("t.poolPolicyLabel")
      && poolPolicyBlock.includes("t.engineRotationLabel"),
  );
  check(
    "池策略计费警告只在切换策略时短暂显示，不再随已保存配置常驻",
    /const \[poolWarnVisible, setPoolWarnVisible\] = react\.useState\(false\)/.test(clientSrc)
      && clientSrc.includes("poolWarnTimerRef")
      && clientSrc.includes("flashPoolWarn")
      && poolPolicyBlock.includes("flashPoolWarn()")
      && poolPolicyBlock.includes("poolWarnVisible")
      && !/poolPolicy\s*!==\s*"off"\s*\?\s*react_jsx_runtime\.jsx\("p"/.test(poolPolicyBlock),
  );
}

// ---------- H. 共用候选规划与等价能力层轮换（#69） ----------
{
  const { planCandidates, rotateGroup } = await import("../lib/multi_policy.js");
  check("rotateGroup 边界与模运算",
    rotateGroup(["a", "b", "c"], 0).join() === "a,b,c"
    && rotateGroup(["a", "b", "c"], 1).join() === "b,c,a"
    && rotateGroup(["a", "b", "c"], 4).join() === "b,c,a"
    && rotateGroup(["a"], 3).join() === "a"
    && rotateGroup([], 2).length === 0);

  const pool = ["bing", "anysearch", "searxng", "exa"];
  const off = planCandidates(pool, { rotate: false, rotationOffset: 2, maxEngines: 3 });
  check("默认关闭轮换时保持严格池内顺序", off.selected.join() === "bing,anysearch,searxng" && off.fallbacks.join() === "exa");

  const r1 = planCandidates(pool, { rotate: true, rotationOffset: 1, maxEngines: 3 });
  const r2 = planCandidates(pool, { rotate: true, rotationOffset: 2, maxEngines: 3 });
  check("开启轮换时跨请求平摊到池尾引擎",
    r1.selected.join() === "anysearch,searxng,exa" && r1.fallbacks.join() === "bing"
    && r2.selected.join() === "searxng,exa,bing" && r2.fallbacks.join() === "anysearch");

  const filtered = planCandidates(["bing", "bad", "bing", "exa", "ddg"], {
    isEligible: (id) => id !== "bad",
    rotate: true,
    rotationOffset: 1,
    maxEngines: 2,
  });
  check("去重与资格过滤发生在轮换和上限之前",
    filtered.ordered.join() === "exa,ddg,bing" && filtered.selected.join() === "exa,ddg");

  const tiered = planCandidates(["noTimeKeyed", "timeKeyed", "noTimeFree", "timeFree"], {
    timeRange: true,
    isTimeCapable: (id) => id.startsWith("time"),
    keylessFirst: true,
    isKeyless: (id) => id.endsWith("Free"),
    rotate: true,
    rotationOffset: 1,
  });
  check("轮换严格保留 timeRange 与 keylessFirst 能力分层",
    tiered.ordered.join() === "timeFree,timeKeyed,noTimeFree,noTimeKeyed");
}

console.log("");
if (failures.length === 0) console.log(`OK: ${passed} assertions passed`);
else {
  console.log(`FAILED: ${failures.length} of ${passed + failures.length}`);
  for (const f of failures) console.log("  - " + f);
  process.exitCode = 1;
}
