// Pure, zero-dependency prompt builder for the native `deep-research` DSH preset.
// Shared by the host preset module (`lib/deep_research_preset.js`) and the
// read-only tri-lingual preview card in Tools & Prompts (`src/client/settings.js`).

export const DEEP_RESEARCH_DEFAULT_ROUNDS = 2;
export const DEEP_RESEARCH_DEFAULT_SUBAGENTS = 4;

export const DEEP_RESEARCH_METHODS = {
  en: [
    "# Deep research method",
    "",
    "1. **Plan before searching.** Split the topic into 3–6 non-overlapping sub-questions: different objects, time ranges, or angles. Write them down before touching a search tool.",
    "2. **Search broadly, then narrow.** Use `web_search` for discovery. Prefer primary sources (official docs, filings, papers, first-party posts) over aggregators. Search again when a sub-question is still open; do not repeat the same query.",
    "3. **Read the pages, not just snippets.** Use `web_fetch` on the strongest candidates. Capture the specific fact, number, date or quote that answers a sub-question; note the URL.",
    "4. **Cross-check.** A claim that matters should have two independent sources or one authoritative primary source. When sources disagree, say so and give both numbers instead of picking one silently.",
    "5. **Use subagents for breadth.** If a `subagent` tool is available, dispatch one subagent per sub-question in parallel. A subagent only gathers evidence and returns a short brief with URLs; it must not write the final report. Wait for every subagent to return before synthesizing.",
    "6. **Fill gaps in rounds.** After a round, list what is still unknown or weakly supported, then research only those gaps. Stop when the remaining gaps are minor or the round budget is exhausted.",
    "7. **Write one cited report.** Structure: short answer first, then the evidence by sub-question, then caveats. Cite claims inline as Markdown links `[source](url)`. End with a `## Sources` list. Do not invent URLs or facts; if something could not be verified, say so.",
    "8. **Match the topic's language.** Write the report in the language of the topic or the user's question.",
  ].join("\n"),
  zh: [
    "# 深度研究方法",
    "",
    "1. **先规划再搜索。** 将主题拆分为 3–6 个互不重叠的子问题（不同对象、时间范围或角度）。调用任何搜索工具之前先写下来。",
    "2. **先广搜再收窄。** 用 `web_search` 做初步发现。优先使用一手来源（官方文档、财报/公告、论文、官方博客），而非聚合站。子问题未解决时换关键词继续搜，不要重复相同查询。",
    "3. **读正文而非只看摘要。** 对最相关的候选调用 `web_fetch`，记录能回答子问题的具体事实、数字、日期或原话，并标注 URL。",
    "4. **交叉核对。** 重要结论应有两个独立来源或一个权威一手来源支撑。来源互相矛盾时直接说明并列出双方数据，不要静默挑一个。",
    "5. **用子代理扩展广度。** 若存在 `subagent` 工具，可为每个子问题并行派发一个子代理。子代理只负责收集证据并返回附 URL 的简报，不得撰写最终报告。汇总前等待所有子代理返回。",
    "6. **按轮补缺口。** 每轮结束后列出仍未知或支撑薄弱之处，下一轮仅针对这些缺口检索。缺口足够小或轮数预算耗尽时停止。",
    "7. **写一份带引用的报告。** 结构：先给简短结论，再按子问题列举证据，最后写局限与风险。正文主张以 Markdown 链接 `[source](url)` 内联引用，末尾附 `## Sources` 列表。不得编造 URL 或事实；无法核实的内容直接说明。",
    "8. **与主题语言一致。** 用主题或用户提问所使用的语言撰写报告。",
  ].join("\n"),
  ru: [
    "# Метод глубокого исследования",
    "",
    "1. **Сначала план, потом поиск.** Разбейте тему на 3–6 непересекающихся подвопросов (разные объекты, периоды времени или углы зрения). Запишите их до первого вызова поиска.",
    "2. **Сначала широко, потом точнее.** Используйте `web_search` для разведки. Отдавайте приоритет первоисточникам (официальной документации, отчётам, статьям, публикациям от первого лица) перед агрегаторами. Повторяйте поиск другими запросами, если подвопрос ещё открыт.",
    "3. **Читайте страницы, а не только сниппеты.** Вызывайте `web_fetch` для лучших кандидатов. Фиксируйте конкретные факты, цифры, даты или цитаты с URL.",
    "4. **Перепроверяйте.** Значимое утверждение должно опираться на два независимых источника или один авторитетный первоисточник. При расхождениях указывайте обе версии, не выбирая одну молча.",
    "5. **Используйте субагентов для ширины.** Если доступен инструмент `subagent`, запустите по одному субагенту на подвопрос параллельно. Субагент только собирает доказательства и возвращает краткую сводку с URL, а не итоговый отчёт. Дождитесь всех перед синтезом.",
    "6. **Закрывайте пробелы по раундам.** После раунда перечислите оставшиеся пробелы и исследуйте только их. Остановитесь, когда пробелы незначительны или лимит раундов исчерпан.",
    "7. **Напишите один отчёт со ссылками.** Структура: краткий ответ, затем доказательства по подвопросам, затем оговорки. Цитируйте утверждения в тексте как `[source](url)` и завершите списком `## Sources`. Не выдумывайте URL и факты; если что-то нельзя подтвердить, укажите это.",
    "8. **Соблюдайте язык темы.** Пишите отчёт на языке темы или вопроса пользователя.",
  ].join("\n"),
};

export function clampDeepResearchSubagents(value) {
  if (typeof value === "string" && value.trim() === "") return DEEP_RESEARCH_DEFAULT_SUBAGENTS;
  const n = Number(value);
  if (!Number.isFinite(n)) return DEEP_RESEARCH_DEFAULT_SUBAGENTS;
  return Math.min(Math.max(Math.round(n), 0), 8);
}

export function clampDeepResearchRounds(value) {
  if (typeof value === "string" && value.trim() === "") return DEEP_RESEARCH_DEFAULT_ROUNDS;
  const n = Number(value);
  if (!Number.isFinite(n)) return DEEP_RESEARCH_DEFAULT_ROUNDS;
  return Math.min(Math.max(Math.round(n), 1), 10);
}

const CONSTRAINTS = {
  en: {
    intro: "Follow this method when answering research requests:",
    heading: "Execution constraints:",
    rounds: (r) =>
      `- Default budget is ${r} round(s) unless the user asks for another limit. Round 1 must answer the sub-questions; later rounds only fill the gaps you list after the previous round.`,
    subagentsOn: (n) =>
      `- You may dispatch up to ${n} subagents in parallel, one per sub-question. Use the host's subagent tool if it is available; each subagent gathers evidence and returns a short brief with URLs, never the final report.`,
    subagentsOff:
      "- Do not dispatch subagents; do the searches yourself, sequentially or with the host's parallel search tool.",
    rest: [
      "- Wait for every dispatched subagent to return before writing or revising the report.",
      "- Use the v2 ledger & audit workflow when those tools are available: call `research_plan` before searching to get a `runId` (include at least 1 counter-query); share that `runId` with subagents so every collector records sources/verbatim excerpts/optional pageText via `research_record` and returns only `[E#]` IDs plus a short brief; draft section by section citing `[source](url) [E#]`; before finishing, run `research_audit` (with `saveReport: true` on the final pass) and resolve or explicitly mark any flagged claim as unverified.",
      "- Search with web_search, read pages with web_fetch, and do not invent facts or URLs.",
      "- Return exactly one Markdown report. Start with a 3–6 sentence answer, then evidence by sub-question, then caveats, then a `## Sources` section with one link per line (plus the verification summary).",
      "- Cite claims inline as Markdown links `[source](url)` (and `[E#]` when recorded in the ledger). Write in the language of the topic.",
      "",
      "Do not ask follow-up questions; if something cannot be verified, say so in the report.",
    ],
  },
  zh: {
    intro: "回答研究类请求时遵循以下方法：",
    heading: "执行约束：",
    rounds: (r) =>
      `- 默认预算为 ${r} 轮（除非用户另行指定上限）。第 1 轮必须覆盖全部子问题；后续轮次仅补充上一轮列出的缺口。`,
    subagentsOn: (n) =>
      `- 最多可并行派发 ${n} 个子代理，每个子问题一个。若宿主提供 subagent 工具则可使用；每个子代理仅负责收集证据并返回附 URL 的简报，不得撰写最终报告。`,
    subagentsOff:
      "- 不要派发子代理；请自行按顺序或使用宿主并行搜索工具完成检索。",
    rest: [
      "- 在撰写或修订报告前，等待所有已派发的子代理返回。",
      "- 若存在 v2 账本与审计工具，按阶段执行：搜索前先调用 `research_plan` 生成 `runId`（至少含 1 条反方查询）；把 `runId` 传给所有子代理，采集完通过 `research_record` 记录 URL/逐字摘录/可选正文并仅返回 `[E#]` 与简报（避免撑爆主上下文）；按大纲分节写作并内联引用 `[source](url) [E#]`；交稿前调用 `research_audit`（终稿传 `saveReport: true`），修复或明确标注未核实项。",
      "- 使用 web_search 搜索，使用 web_fetch 阅读网页正文，不得编造事实或 URL。",
      "- 只返回一份 Markdown 报告：开头用 3–6 句话给出结论，随后按子问题列出证据，再写局限与风险，末尾附 `## Sources`（每行一个链接）及引用核验摘要。",
      "- 正文主张使用 Markdown 链接 `[source](url)` 内联引用（已入账本时附 `[E#]`），使用与主题一致的语言撰写。",
      "",
      "不要向用户追问；若有无法核实的内容，请在报告中直接说明。",
    ],
  },
  ru: {
    intro: "Следуйте этому методу при выполнении исследовательских запросов:",
    heading: "Ограничения выполнения:",
    rounds: (r) =>
      `- Бюджет по умолчанию — ${r} раунд(а/ов), если пользователь не указал другой лимит. Первый раунд отвечает на подвопросы; последующие только закрывают пробелы, перечисленные после предыдущего.`,
    subagentsOn: (n) =>
      `- Можно параллельно запускать до ${n} субагентов (по одному на подвопрос), если инструмент subagent доступен у хоста. Каждый субагент возвращает краткую сводку с URL, а не итоговый отчёт.`,
    subagentsOff:
      "- Не запускайте субагентов; выполняйте поиск самостоятельно, последовательно или через параллельный поиск хоста.",
    rest: [
      "- Дождитесь завершения всех запущенных субагентов перед написанием или правкой отчёта.",
      "- Если доступны инструменты v2-реестра и аудита: перед поиском вызовите `research_plan` (минимум 1 контр-запрос) и получите `runId`; передайте его всем субагентам, чтобы записывать источники и цитаты через `research_record` и возвращать только `[E#]` и краткую сводку; пишите отчёт по разделам со ссылками `[source](url) [E#]`; перед финалом вызовите `research_audit` (`saveReport: true` для итоговой версии) и исправьте либо пометьте неподтверждённые утверждения.",
      "- Ищите через web_search, читайте страницы через web_fetch и не выдумывайте факты или URL.",
      "- Верните ровно один Markdown-отчёт: сначала ответ из 3–6 предложений, затем доказательства по подвопросам, затем оговорки, раздел `## Sources` (по одной ссылке в строке) и сводку проверки.",
      "- Цитируйте утверждения в тексте как `[source](url)` (и `[E#]`, если источник записан в реестр). Пишите на языке темы.",
      "",
      "Не задавайте уточняющих вопросов; если что-то нельзя подтвердить, укажите это в отчёте.",
    ],
  },
};

function normalizeLang(lang) {
  const value = String(lang ?? "").trim().toLowerCase();
  if (value === "zh" || value === "ru" || value === "en") return value;
  return "en";
}

export function buildDeepResearchPromptSection({
  lang = "en",
  methodsText,
  rounds = DEEP_RESEARCH_DEFAULT_ROUNDS,
  subagents = DEEP_RESEARCH_DEFAULT_SUBAGENTS,
} = {}) {
  const code = normalizeLang(lang);
  const rawMethods = String(methodsText ?? "").trim();
  const isDefaultEn = rawMethods === "" || rawMethods === DEEP_RESEARCH_METHODS.en;
  const methods = isDefaultEn ? DEEP_RESEARCH_METHODS[code] : rawMethods;
  const r = clampDeepResearchRounds(rounds);
  const n = clampDeepResearchSubagents(subagents);
  const c = CONSTRAINTS[code];
  return [
    c.intro,
    methods,
    "",
    c.heading,
    c.rounds(r),
    n > 0 ? c.subagentsOn(n) : c.subagentsOff,
    ...c.rest,
  ].join("\n");
}
