# 提示词卡片 UI 约定（只读 vs 开放编辑）

本仓库「工具与提示词」设置页中的所有提示词卡片，严格按**是否开放编辑**分为两种交互形态，新增或改造卡片时必须遵守，不得混用：

## 1. 只读卡片 → 三语切换按钮 `[中] [EN] [RU]`

- **适用场景**：运行时提示、拦截文案、会话提醒等不开放用户编辑的内置文案（例如「工具调用预算拦截」「会话切换提醒」）。
- **交互形态**：卡片右上角放置三语切换按钮（`runtimeLangButtons()`），点击切换 `zh` / `en` / `ru` 预览；内容只读，无增删页按钮。
- **数据来源**：跟随 `promptLanguage`（用户在卡片内手动切换后只影响预览展示，不落盘覆盖）。

## 2. 开放编辑卡片 → 翻页器 `[‹] 2 / 3 [›] [+] [−]` + `<textarea>`

- **适用场景**：允许用户自定义内容并实际注入的系统提示词段（例如「当前状态」「约束规则」「结果展示」「深度研究预设提示词」）。
- **交互形态**：
  - 卡片右上角使用 `dshfs-pager` 翻页器（`‹` / `当前页 / 总页数` / `›` / `+` / `−`）。
  - **第 1–4 页（索引 `0` / `1` / `2` / `3`）固定为内置 `zh`（简）/ `zh-TW`（繁）/ `en`（英）/ `ru`（俄）**，`textarea` 设 `readOnly: true` **不可编辑**，`−` 按钮禁用；默认索引 `0` 注入简体中文。内置页由实时配置生成、不写入配置文件，随插件更新自动同步。
  - **第 5 页及后续（索引 `4+`）为用户自定义页**：点击 `+` 新增空白页，点击 `−` 删除当前自定义页，`textarea` 可自由编辑并随设置保存。
  - **生效规则**：**当前停留的页码（`index`）直接决定实际注入的提示词**；停留在空页面表示该段不注入。
- **实现复用**：统一复用 [prompt_i18n.js](../../lib/prompt_i18n.js) 导出的：
  - `PROMPT_BUILTIN_LANGS` (`["zh", "zh-TW", "en", "ru"]`)
  - `normalizePromptPages(pages)`
  - `promptPageCount(pages)`
  - `normalizePromptPageIndex(index, pageCount)`
  - `promptPageKind(index, pages)`
  - `promptPageText(pages, index, builtins)`
  - `effectivePromptText({ builtins, pages, index })`
- **配置字段命名**：成对使用 `<prefix>Pages: string[]` 与 `<prefix>Index: number`（外层均标 `.volatile()`），例如：
  - `promptStatePages` / `promptStateIndex`
  - `promptConstraintsPages` / `promptConstraintsIndex`
  - `promptDisplayPages` / `promptDisplayIndex`
  - `deepResearchPromptPages` / `deepResearchPromptIndex`
- **UI 组件与排布**：所有开放编辑卡片统一直接复用 `src/client/settings.js` 的 `renderPromptSegment(segment)` 与 `renderPromptPager(segment)`，统一排在页面上半部的可编辑区（`当前状态` / `工具清单` / `约束规则` / `结果展示`），与下半部的只读 `[中][EN][RU]` 卡片分区排布。常规卡片保持常驻展开（不加折叠按钮）；仅条件显隐的扩展预设卡片（如仅在安装深度研究扩展后出现的「深度研究预设提示词」）通过 `segment.fold` 支持默认折叠。

## 禁忌

- 不要给**开放编辑**的卡片放 `[中] [EN] [RU]` 按钮，也不要直接把第 1–3 页内置语言做成可编辑覆盖框（避免用户改写后无法随插件更新获得新版默认文案）。
- 不要给**只读**卡片放 `+` / `−` 或翻页器。
