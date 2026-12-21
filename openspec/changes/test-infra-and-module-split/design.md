## Context

见 `proposal.md` 的 Why。当前约束：

- 发布产物只有 `lib/index.js`（Node ESM，DSH 宿主 `exports["."]`）和 `lib/client.js`（浏览器端 `window.__ModuleLoader__.load` 工厂脚本，`exports["./client"]`），`package.json` 的 `files` 只包含 `lib/`、`cordis.patch.yml`、`bin/`、`LICENSE`。DSH 客户端模块系统只加载单个 `exports["./client"]` 产物，不会自动加载源码目录里的相对模块，因此客户端拆源必须经过打包。
- 现有 173 个离线断言中有 145 处直接读取 `lib/index.js` 文本、89 处直接读取 `lib/client.js` 文本做静态/正则断言；它们依赖产物中存在可读代码片段与缩进，不能简单改成压缩或不可读产物。
- `lib/index.js` 使用 `import.meta.url` 定位 `package.json`（第 266 行）和 profile 根目录（第 817 行）；拆源后构建产物仍位于 `lib/index.js` 才能保持这些路径语义。
- 测试脚本均为独立 Node 进程，临时文件使用 `mkdtempSync`、本地端口使用 `listen(0)`，活动记录落盘由 `DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST=1` 统一关闭，具备并行执行条件。
- 本机与 CI 没有保证预装 Playwright 浏览器；E2E 需要显式安装 Chromium。

## Goals / Non-Goals

**Goals:**
- 全量离线断言并行执行，显著缩短 `npm test` / pre-push / release 的等待时间，同时保持逐脚本独立、输出顺序稳定、失败汇总和退出码不变。
- 增加可在真实 Chromium 中运行的离线 E2E，直接加载发布产物 `lib/client.js`，覆盖真实 DOM/CSS 布局与交互（尤其嵌入插件页底栏贴底）。
- 将客户端与服务端源码拆成职责清晰、可独立阅读的模块，并保留单一发布入口 `lib/index.js` / `lib/client.js`。
- 构建可重复、可校验（产物与源码不漂移），发布脚本自动重建产物。

**Non-Goals:**
- 不改任何对外行为、配置项、工具 schema、设置页文案、迁移逻辑或依赖版本范围。
- 不在 E2E 中启动完整 DSH 桌面端/Web 宿主或访问真实搜索引擎；使用离线假宿主与模拟 bridge。
- 不重写设置页交互逻辑或把 `apply(ctx, config)` 的闭包状态大规模重构；优先拆出可独立成模块的数据、工具函数与组件。
- 不引入压缩、tree-shaking 或改变发布包文件清单（`files` 仍为 `lib/` 等，`src/` 不发布）。

## Decisions

### 1. 并行测试运行器

- 在 `tools/run-assertions.mjs` 内实现固定大小进程池（`spawn` 异步子进程），默认并发 `Math.min(4, Math.max(1, os.availableParallelism() - 1))`，支持 `DSH_TEST_JOBS` 环境变量覆盖；每个脚本独立 `spawnSync` 等价的子进程、300s 超时和 `DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST=1`。
- 结果按原文件名顺序缓冲输出：任一时刻只打印已连续完成的前缀，既保持日志确定性又允许并发。
- 将调度与汇总抽成可导出的纯函数（如 `runPool(tasks, limit)`、`summarize(results)`），入口用 `import.meta.url === pathToFileURL(process.argv[1]).href` 保护；新增 `tools/assert-test-runner.mjs` 用假任务验证并发上限、顺序输出、失败聚合与超时。
- 备选：按文件分片交给多个独立进程/CI matrix —— 改动更大且本地 `npm test` 不会变快，放弃。

### 2. Playwright 离线 E2E

- 新增 devDependency `playwright`（与已缓存 Chromium 兼容的版本，CI 用 `pnpm exec playwright install --with-deps chromium`）。
- `tools/e2e/run.mjs`：用 esbuild 把 `tools/e2e/harness.js` 与 `react`/`react-dom` 打成浏览器 bundle 到临时目录；启动仅监听 `127.0.0.1:0` 的静态服务器，提供 `index.html`、`harness.js` 和真实 `lib/client.js`；用 Playwright 启动 headless Chromium，逐场景在干净页面中执行并清理临时目录。
- 浏览器侧 harness：
  - 注册 `window.__ModuleLoader__.load` 捕获 `dsh-free-search` 工厂，`require("react" | "react-dom" | "react/jsx-runtime")` 返回预打包的 React 全局；调用真实 `apply(fakeCtx)` 挂载设置页。
  - 假宿主提供 `slots.inject/register`、`settings.describe/mutate/subscribe`、`commands.register`、`layout`、`sidebarRightTabs` 等最小服务；bridge fetch 返回固定配置并记录 mutate 请求；支持独立页与嵌入页（`.pageBody` 滚动容器 + `padding-bottom:48px`）两种挂载模式。
- 核心场景（`tools/e2e/specs/` 或单文件场景表）：
  1. 设置页保存：概览卡渲染、切换字段后保存按钮可用，点击后发出正确 mutate 并清除脏状态。
  2. 嵌入页底栏：滚动到中段/底部时 `.dshfs-footer` 的 `bottom` 与视口底部对齐（容差 1px），Star 条可见；独立页同样贴底。
  3. 三语切换：触发宿主 locale 变化 zh/en/ru，断言关键标题/按钮更新且无缺失 key。
  4. 扩展安装/卸载：模拟扩展列表，点击安装/卸载后发出预期 bridge 请求并更新状态。
  5. 热重载样式刷新：重复挂载/触发样式刷新后页面只保留最新样式且布局正常。
- 新增 `npm run test:e2e`；`.github/workflows/ci.yml` 增加独立 `e2e` job（Node 22 + pnpm install + chromium install + `pnpm run test:e2e`）；`npm test` 不包含 E2E，避免本地无浏览器时失败。
- 备选：启动完整 `dsh --profile web` 做 E2E —— 依赖宿主版本、profile 安装和网络，慢且脆弱，放弃；离线假宿主已经能覆盖布局与交互。

### 3. 源码模块化与构建

- 新增 devDependencies `rollup`（产物构建，仅开发/构建用，不进发布包）与 `esbuild`（仅 E2E harness 打包用）。选 Rollup 而非 esbuild：esbuild 会重排对象/函数格式导致大量静态断言失效，Rollup 基于 MagicString 基本保留源码行布局与 `const` 声明。
- 新增 `tools/build.mjs`，导出 `buildAll({ check })` 并可直接运行：
  - **客户端**：入口 `src/client/entry.js`，`format: "cjs"`、`exports: "named"`、`interop: "auto"`、`treeshake: false`，`external: ["react", "react-dom", "react/jsx-runtime"]`；插件把 `__PLUGIN_VERSION__` 替换为 `JSON.stringify(pkg.version)`。输出每行缩进 4 空格后包进现有 `window.__ModuleLoader__.load({ id: "dsh-free-search", factory: (require) => { var module = { exports: {} }; var exports = module.exports; ... return module.exports; } })` 外壳，外层提供 `react` / `react_dom` / `react_jsx_runtime` 三个宿主变量。
  - **服务端**：入口 `src/server/index.js`，`format: "esm"`、`exports: "named"`、`treeshake: false`；自定义 Rollup 插件把解析到 `src/server/` 之外的相对导入（`../../lib/...`）改写为相对 `lib/index.js` 的外部路径（`./...`），npm/Node 内置依赖保持 external，只打包 `src/server/**`。
  - `check: true` 时不写盘，比较内存输出与现有 `lib/index.js` / `lib/client.js`，不一致时打印提示并失败；`npm run build` 写盘。
  - 不压缩、不做 tree-shaking；构建输出保留 UTF-8 中文与可读代码，最大限度保持现有静态断言可匹配的代码文本与缩进。Rollup 会调整导入说明符顺序/引号与导出语句位置，相关静态断言已改为格式无关匹配（如按名称集合/可选引号/`(?:activity)?Alias` 检查）。
- 客户端源目录 `src/client/`（按职责拆分）：
  - `entry.js`：`inject`、`apply`、host 注册（sidebar/slash command/activity 控制器装配）。
  - `prompt.js`：`PROMPT_TEXT`、`composeBuiltinPrompt`、`multiResultCeiling` 等提示词相关。
  - `styles.js`：`css` 样式表与 style 标签注入/热重载。
  - `i18n.js`：`I18N`、`tt`、locale 解析与订阅。
  - `copy.js`：`RUNTIME_OUTPUT_COPY`、`TOOL_COPY`、`TOOL_TOGGLES`、`PLUGIN_VERSION`（由 `__PLUGIN_VERSION__` 注入）等。
  - `catalog.js`：`ENGINES`、引擎标签/徽章/能力、回退目录、语言池、失败分类、屏蔽域名解析等纯数据与纯函数。
  - `bridge.js`：`BRIDGE_PATH`、`bridgeUrl`、`NS`、设置读取缓存与失效。
  - `activity.js`：活动面板组件（`ActivityEngines/Sources/Current/Body/Title` 等）与活动文案。
  - `components.js`：`Dropdown`、`HintCard`、`FreeSearchPage`、`FreeSearchPanelIcon`、`FreeSearchSummary` 等通用组件。
  - `settings-page.js`：`FreeSearchCard` 设置表单主体（如仍超过约 2500 行，再按渲染区块拆出子组件/纯渲染函数，保持状态仍由外层持有）。
- 服务端源目录 `src/server/`：
  - `index.js`：插件入口、`Config`、`apply`、`inject` 与公开 re-export。
  - `uncertainty.js`：`assessUncertainty` 及相关常量。
  - `config.js`：配置归一化、路由/语言池/回退/缓存 key/失败分类/多 key 选择等纯函数。
  - `bridge.js`：bridge 鉴权/信任、`makeBridgeRoutes`、请求体/响应工具、版本与安装模式辅助函数。
  - `prompt.js`：`TOOL_IDS`、`composeInjectedPrompt`、`buildBlocksForLang`、`buildBuiltinPromptBlocks`。
  - `legacy-config.js`：旧配置解析/迁移（`KEY_REF_MAP`、`parseLegacy*`、`resolveConfig`、`changedConfigPaths` 等）。
  - `apply` 中强依赖闭包状态的 provider/工具注册主体保留在 `index.js`；本阶段不强行拆散闭包。
- 构建产物仍是 `lib/index.js`、`lib/client.js`，保持 DSH 加载方式、`import.meta.url` 相对路径、`package.json` 导出和现有测试读取路径不变。
- `tools/release.mjs`：更新版本后调用 `buildAll()` 重建客户端（并同步服务端产物），提交 `package.json`、`lib/index.js`、`lib/client.js`。
- 新增 `tools/assert-build-fresh.mjs`（`buildAll({ check: true })`），纳入 `npm test`；`assert-package-files.mjs` 继续验证发布清单，新增 `src/` 不在 `files` 中。
- 备选：不引入打包器、直接让 `lib/client.js` 用动态 `import()` 拆文件 —— DSH 客户端只组合 `exports["./client"]` 单个资源，无法加载额外相对模块，放弃。服务端若只拆文件不打包，则 145 处读取 `lib/index.js` 的静态断言需全部改读多文件，侵入面远大于加构建步骤，放弃。

## Risks / Trade-offs

- **[静态断言依赖旧格式]** 构建器重新打印代码后，部分正则/缩进/顺序断言可能失败 → 先保持非压缩、UTF-8、4 空格客户端缩进与 `treeShaking: false`；逐条修复确实依赖旧布局的断言，并在 `assert-build-fresh` 保证产物同步。
- **[构建产物成为提交物]** 每次改 `src/` 都要重新构建，否则 `assert-build-fresh` 失败 → 在 README/贡献说明和 `npm test` 中明确提示，release 自动构建。
- **[esbuild 版本/安装]** 新增 devDependency 会更新 `pnpm-lock.yaml`，CI 使用 `--frozen-lockfile` → 提交更新后的锁文件并跑 `pnpm install --frozen-lockfile` 验证。
- **[E2E 环境依赖]** Playwright 浏览器体积大、CI 需要下载 → 独立 `e2e` job，缓存 Playwright 浏览器；本地无浏览器时给出明确安装命令；E2E 不混入 `npm test`。
- **[并行测试资源竞争]** 个别测试可能隐式共享临时文件或全局状态 → 已确认临时目录用 `mkdtempSync`、端口用 0；先默认并发 4 跑全量并排查，必要时降并发或隔离问题脚本。
- **[拆分行为漂移]** 大规模搬移代码可能引入引用/初始化顺序错误 → 分批拆分（先纯数据/纯函数，再组件/服务端模块），每批后跑相关断言与全量测试；客户端保持 ESM 模块显式导入导出，服务端保持现有导出面。
- **[E2E 假宿主与真实宿主差异]** 假 ctx 可能漏掉宿主细节 → harness 尽量复用现有 `assert-ui-locale.mjs` 的宿主模拟行为，并对关键布局用真实 CSS/DOM 验证。

## Migration Plan

1. 先落地并行测试运行器与运行器断言，确认全量测试通过并记录耗时。
2. 落地 `tools/build.mjs` 与 `assert-build-fresh`，把现有 `lib/client.js` / `lib/index.js` 作为基线接入构建（可先 1:1 生成再拆模块），确保构建产物通过全量断言。
3. 分批迁移客户端与服务端源码到 `src/`，每批构建 + 跑相关断言，最后跑全量。
4. 落地 E2E harness 与场景，接入 `npm run test:e2e` 和 CI。
5. 更新 `tools/release.mjs`、README、`docs/tests.md` 测试计数；清理临时文件；跑全量测试、E2E、隐私扫描。

回滚：本变更只涉及测试/构建/源码布局；如出现问题可整体回退该提交，发布产物仍可由旧单文件恢复。

## Open Questions

（无）
