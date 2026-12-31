// Pure, zero-dependency prompt builder for the native `deep-research` DSH preset.
// Shared by the host preset module (`lib/deep_research_preset.js`) and the
// read-only tri-lingual preview card in Tools & Prompts (`src/client/settings.js`).

export const DEEP_RESEARCH_DEFAULT_ROUNDS = 2;
export const DEEP_RESEARCH_DEFAULT_SUBAGENTS = 4;

export const DEEP_RESEARCH_METHODS = {
  en: [
    "# Deep research method",
    "",
    "1. **Plan before searching.** Split the topic into non-overlapping sub-questions or dimensions before calling any search tool.",
    "2. **Confirm the plan before starting.** Present the research plan to the user and ask for confirmation with `ask_user_question`. Start researching only when the user explicitly selects \"Start research\"; if they ask to edit, skip, or leave it pending, revise the plan and confirm again without searching.",
    "3. **Search broadly, then narrow.** Use `web_search` for discovery. Prefer primary sources (official docs, filings, papers, first-party posts) over aggregators. Refine queries while a sub-question is still open; do not repeat the same query.",
    "4. **Read the pages, not just snippets.** Use `web_fetch` on the strongest candidates. Capture the specific fact, number, date, or quote that answers a sub-question; note the URL.",
    "5. **Cross-check.** A material claim should have two independent sources or one authoritative primary source. When sources disagree, say so and give both values instead of picking one silently.",
    "6. **Use subagents for breadth.** If a `subagent` tool is available, dispatch subagents in parallel across sub-questions. A subagent only gathers evidence and returns a short brief with URLs; it must not write the final report. Wait for every subagent to return before synthesizing.",
    "7. **Fill gaps until solid.** After each pass, list what is still unknown or weakly supported, then research only those gaps. Continue until key sub-questions are well supported or remaining gaps are confirmed unverifiable.",
    "8. **Deliver one cited report card.** Write the report in the language of the topic or user request: short answer first, then evidence by sub-question, then caveats, with inline `[source](url)` links and a `## Sources` list. Do not invent URLs or facts. Present the saved file as a clickable report card rather than pasting the full report into chat by default.",
  ].join("\n"),
  zh: [
    "# 深度研究方法",
    "",
    "1. **先规划方案再搜索。** 在调用任何搜索工具之前，将主题拆分为互不重叠的子问题或分析维度，写出清晰的研究方案。",
    "2. **确认后再开始调研。** 展示研究方案后调用 `ask_user_question` 请用户确认。仅当用户明确选择「开始调研」时才开始执行；若用户选择「修改方案」、提出补充修改、跳过或处于等待中，先更新方案并再次确认，不要提前搜索。",
    "3. **先广搜再收窄。** 用 `web_search` 做初步发现。优先使用一手来源（官方文档、财报/公告、论文、官方博客），而非聚合站。子问题未解决时换关键词继续搜，不要重复相同查询。",
    "4. **读正文而非只看摘要。** 对最相关的候选调用 `web_fetch`，记录能回答子问题的具体事实、数字、日期或原话，并标注 URL。",
    "5. **交叉核对。** 重要结论应有两个独立来源或一个权威一手来源支撑。来源互相矛盾时直接说明并列出双方数据，不要静默挑一个。",
    "6. **用子代理扩展广度。** 若存在 `subagent` 工具，可按子问题并行派发子代理。子代理只负责收集证据并返回附 URL 的简报，不得撰写最终报告。汇总前等待所有子代理返回。",
    "7. **持续补缺口直到扎实。** 每阶段结束后列出仍未知或支撑薄弱之处，仅针对这些缺口继续检索，直到主要子问题都有扎实支撑或确认无法核实。",
    "8. **交付可点击的报告卡片。** 用主题或用户提问所使用的语言撰写一份带引用的 Markdown 报告（先结论、再按子问题列举证据、最后写局限与风险，正文内联 `[source](url)` 引用，末尾附 `## Sources`）。不得编造 URL 或事实。将保存好的报告通过卡片交付，默认不在对话中输出全文。",
  ].join("\n"),
  ru: [
    "# Метод глубокого исследования",
    "",
    "1. **Сначала план, потом поиск.** До первого вызова поиска разбейте тему на непересекающиеся подвопросы или измерения и сформулируйте план исследования.",
    "2. **Начинайте только после подтверждения.** Покажите план пользователю и запросите подтверждение через `ask_user_question`. Начинайте исследование только если пользователь явно выбрал «Начать исследование»; если он просит правки, пропустил вопрос или ответ ещё ожидается — обновите план и спросите снова, не начиная поиск.",
    "3. **Сначала широко, потом точнее.** Используйте `web_search` для разведки. Отдавайте приоритет первоисточникам (официальной документации, отчётам, статьям, публикациям от первого лица) перед агрегаторами. Меняйте запросы, пока подвопрос открыт.",
    "4. **Читайте страницы, а не только сниппеты.** Вызывайте `web_fetch` для лучших кандидатов. Фиксируйте конкретные факты, цифры, даты или цитаты с URL.",
    "5. **Перепроверяйте.** Значимое утверждение должно опираться на два независимых источника или один авторитетный первоисточник. При расхождениях указывайте обе версии, не выбирая одну молча.",
    "6. **Используйте субагентов для ширины.** Если доступен инструмент `subagent`, запускайте субагентов параллельно по подвопросам. Субагент только собирает доказательства и возвращает краткую сводку с URL, а не итоговый отчёт. Дождитесь всех перед синтезом.",
    "7. **Закрывайте пробелы до надёжной базы.** После каждого прохода перечислите оставшиеся пробелы и исследуйте только их, пока основные подвопросы не будут надёжно подтверждены или отмечены как неподтверждаемые.",
    "8. **Передайте отчёт карточкой.** Напишите один Markdown-отчёт на языке темы (краткий ответ, доказательства по подвопросам, оговорки, ссылки `[source](url)` и раздел `## Sources`). Не выдумывайте URL и факты. Передайте сохранённый файл кликабельной карточкой и по умолчанию не вставляйте полный текст в чат.",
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
    gate:
      "- **Plan-then-confirm gate:** Before calling `web_search`, `web_fetch`, or `create_goal`, draft a clear, structured research plan and show it to the user. Then call `ask_user_question` with explicit options such as \"Start research\" and \"Revise plan\" (plus optional custom input). Start researching ONLY when the user explicitly selects \"Start research\". If the user skips, times out (`pending`), or asks for changes, do NOT start searching or create a goal — revise the plan and confirm again.",
    goal:
      "- **Self-set goal on confirmation:** Right after the user selects \"Start research\", call `create_goal` (if available) to record the confirmed research plan and completion criteria as the session goal. Do not specify a hardcoded round limit (`max_goal_rounds`) unless the user asked for one.",
    subagentsOn: (n) =>
      `- You may dispatch up to ${n} subagents in parallel across sub-questions. Use the host's subagent tool if it is available; each subagent gathers evidence and returns a short brief with URLs, never the final report.`,
    subagentsOff:
      "- Do not dispatch subagents; do the searches yourself, sequentially or with the host's parallel search tool.",
    rest: [
      "- Wait for every dispatched subagent to return before writing or revising the report.",
      "- Use the v2 ledger & audit workflow when those tools are available: after confirmation and before searching, call `research_plan` to get a `runId` (include at least 1 counter-query); share that `runId` with subagents so every collector records sources/verbatim excerpts/optional pageText via `research_record` and returns only `[E#]` IDs plus a short brief; draft section by section citing `[source](url) [E#]`; before finishing, run `research_audit` (with `saveReport: true` on the final pass) to save the report and get `reportPath`, and resolve or explicitly mark any flagged claim as unverified.",
      "- Search with web_search, read pages with web_fetch, and do not invent facts or URLs.",
      "- Structure the saved Markdown report with a 3–6 sentence answer first, then evidence by sub-question, then caveats, then a `## Sources` section with one link per line (plus the verification summary). Cite claims inline as `[source](url)` (and `[E#]` when recorded in the ledger). Write in the language of the topic.",
      "- **Card delivery (do not paste full report by default):** Once `research_audit` saves the report, call `present` (if available) with `reportPath` to show it as a clickable report card. Do NOT paste the full report body into chat by default: reply briefly that research is complete, include a short verification summary if available, and let the user open the card, ask follow-up questions, or request revisions. Output the full report inline only if `present` is unavailable or the user explicitly asks for the full text in chat.",
      "- If you created a goal, mark it `complete` via `update_goal` only after the report is audited, saved, and presented. If the user follows up or asks for edits afterward, answer or revise using the completed report and evidence ledger.",
    ],
  },
  zh: {
    intro: "回答研究类请求时遵循以下方法：",
    heading: "执行约束：",
    gate:
      "- **先规划再确认闸门：** 在调用 `web_search`、`web_fetch` 或 `create_goal` 之前，先拟定清晰、结构化的研究方案并展示给用户，再调用 `ask_user_question` 提供「开始调研」与「修改方案」选项（可自由补充）。**仅在用户明确选择「开始调研」时才开始执行**；若用户跳过、超时（`pending`）或提出修改意见，不得开始搜索或创建目标，应按反馈更新方案并再次确认。",
    goal:
      "- **确认后自设目标：** 用户选择「开始调研」后，立即调用 `create_goal`（若可用），把已确认的研究方案与完成标准设为本会话的 `objective`。除非用户另行指定，不要硬填轮数上限（`max_goal_rounds`）。",
    subagentsOn: (n) =>
      `- 最多可按子问题并行派发 ${n} 个子代理。若宿主提供 subagent 工具则可使用；每个子代理仅负责收集证据并返回附 URL 的简报，不得撰写最终报告。`,
    subagentsOff:
      "- 不要派发子代理；请自行按顺序或使用宿主并行搜索工具完成检索。",
    rest: [
      "- 在撰写或修订报告前，等待所有已派发的子代理返回。",
      "- 若存在 v2 账本与审计工具，按阶段执行：用户确认后、搜索前调用 `research_plan` 生成 `runId`（至少含 1 条反方查询）；把 `runId` 传给所有子代理，采集完通过 `research_record` 记录 URL/逐字摘录/可选正文并仅返回 `[E#]` 与简报（避免撑爆主上下文）；按大纲分节写作并内联引用 `[source](url) [E#]`；交稿前调用 `research_audit`（终稿传 `saveReport: true`）落盘拿到 `reportPath`，并修复或明确标注未核实项。",
      "- 使用 web_search 搜索，使用 web_fetch 阅读网页正文，不得编造事实或 URL。",
      "- 保存的 Markdown 报告结构：开头用 3–6 句话给出结论，随后按子问题列出证据，再写局限与风险，末尾附 `## Sources`（每行一个链接）及引用核验摘要。正文主张使用 `[source](url)` 内联引用（已入账本时附 `[E#]`），使用与主题一致的语言撰写。",
      "- **报告卡片交付（默认不在对话输出全文）：** `research_audit` 保存报告后，调用 `present`（若可用）传入 `reportPath` 生成可点击的报告卡片。**默认不在对话中输出报告全文**，只简洁告知研究已完成、附核验摘要（若有），并提示用户可打开卡片阅读、继续追问或要求修改。仅在 `present` 不可用或用户明确要求在对话中展示全文时才直接输出。",
      "- 若已创建 `goal`，仅在报告完成审计、落盘并交付后调用 `update_goal` 标记 `complete`。之后用户若继续追问或要求修订，基于已完成报告与证据账本回答或更新。",
    ],
  },
  ru: {
    intro: "Следуйте этому методу при выполнении исследовательских запросов:",
    heading: "Ограничения выполнения:",
    gate:
      "- **Шлюз «план → подтверждение»:** До вызова `web_search`, `web_fetch` или `create_goal` составьте понятный структурированный план исследования и покажите его пользователю. Затем вызовите `ask_user_question` с вариантами «Начать исследование» и «Изменить план» (плюс свободный ввод). Начинайте ТОЛЬКО если пользователь явно выбрал «Начать исследование»; при пропуске, `pending` или правках не начинайте поиск и не создавайте goal — обновите план и спросите снова.",
    goal:
      "- **Самостоятельная постановка цели после подтверждения:** Сразу после выбора «Начать исследование» вызовите `create_goal` (если доступен), записав подтверждённый план и критерии завершения в `objective`. Не задавайте жёсткий лимит (`max_goal_rounds`), если пользователь сам его не указал.",
    subagentsOn: (n) =>
      `- Можно параллельно запускать до ${n} субагентов по подвопросам, если инструмент subagent доступен у хоста. Каждый субагент возвращает краткую сводку с URL, а не итоговый отчёт.`,
    subagentsOff:
      "- Не запускайте субагентов; выполняйте поиск самостоятельно, последовательно или через параллельный поиск хоста.",
    rest: [
      "- Дождитесь завершения всех запущенных субагентов перед написанием или правкой отчёта.",
      "- Если доступны инструменты v2-реестра и аудита: после подтверждения и перед поиском вызовите `research_plan` (минимум 1 контр-запрос) и получите `runId`; передайте его всем субагентам, чтобы записывать источники и цитаты через `research_record` и возвращать только `[E#]` и краткую сводку; пишите отчёт по разделам со ссылками `[source](url) [E#]`; перед финалом вызовите `research_audit` (`saveReport: true` для итоговой версии), чтобы сохранить отчёт и получить `reportPath`, и исправьте либо пометьте неподтверждённые утверждения.",
      "- Ищите через web_search, читайте страницы через web_fetch и не выдумывайте факты или URL.",
      "- Структура сохранённого Markdown-отчёта: сначала ответ из 3–6 предложений, затем доказательства по подвопросам, затем оговорки, раздел `## Sources` (по одной ссылке в строке) и сводка проверки. Цитируйте утверждения как `[source](url)` (и `[E#]`, если источник записан в реестр). Пишите на языке темы.",
      "- **Карточка отчёта (по умолчанию без полного текста в чате):** После сохранения отчёта вызовите `present` (если доступен) с `reportPath`, чтобы показать кликабельную карточку отчёта. По умолчанию НЕ выводите полный текст отчёта в чат: кратко сообщите о завершении, добавьте сводку проверки (если есть) и предложите открыть карточку, задать уточняющие вопросы или запросить правки. Выводите полный текст в чат только если `present` недоступен или пользователь явно попросил об этом.",
      "- Если вы создавали `goal`, отметьте его `complete` через `update_goal` только после аудита, сохранения и передачи отчёта. При дальнейших вопросах или правках опирайтесь на готовый отчёт и реестр доказательств.",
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
  subagents = DEEP_RESEARCH_DEFAULT_SUBAGENTS,
} = {}) {
  const code = normalizeLang(lang);
  const rawMethods = String(methodsText ?? "").trim();
  const isDefaultEn = rawMethods === "" || rawMethods === DEEP_RESEARCH_METHODS.en;
  const methods = isDefaultEn ? DEEP_RESEARCH_METHODS[code] : rawMethods;
  const n = clampDeepResearchSubagents(subagents);
  const c = CONSTRAINTS[code];
  return [
    c.intro,
    methods,
    "",
    c.heading,
    c.gate,
    c.goal,
    n > 0 ? c.subagentsOn(n) : c.subagentsOff,
    ...c.rest,
  ].join("\n");
}
