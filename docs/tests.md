# 测试与离线自检

所有离线断言都在 `tools/assert-*.mjs` 中，无网络依赖：

```sh
npm test          # 离线断言（并行进程池，全量）
npm run test:changed # 只运行受当前 git 改动影响的断言（本地开发；push/发版前仍跑 npm test）
npm run test:e2e  # Playwright 离线浏览器 E2E（需 Chromium）
npm run build     # 从 src/ 重新生成 lib/client.js 与 lib/index.js
```

`test:changed` 根据改动文件与断言脚本的依赖关系选择脚本（直接引用路径、`join/resolve`、basename 读取、import 传递闭包、`readdirSync` 目录扫描）；import 传递闭包在生成的入口 bundle（`lib/index.js` / `lib/client.js`）处停止，避免「import 整包」把无关 lib 改动放大；自包含断言可在文件顶部加 `// changed-deps: self-only` 只依赖自身。改动 `src/**` 或客户端共享模块时先自动 `npm run build`，并把 `lib/client.js` / `lib/index.js` 作为受影响产物。想看会跑哪些脚本而不执行：`node tools/run-assertions.mjs --changed --list`。

当前全量：**222 个脚本，2883 项检查**（master）。

`npm test` 实际执行 `node tools/run-assertions.mjs`，会按文件名顺序**并行**运行 `tools/assert-*.mjs` 并按原顺序输出汇总；默认并发 `min(8, CPU 数 - 1)`（至少 1），可用 `DSH_TEST_JOBS=<n>` 覆盖。单个文件也可以直接跑：

```sh
node tools/assert-keyed-extensions.mjs
node tools/assert-mcp-extensions.mjs
node tools/assert-parallel-ask.mjs
```

## 覆盖范围

- **引擎目录与路由**：内置 42 个引擎、21 个免 key 引擎、10 个扩展引擎（含 `openai` / `gemini` / `claude` 模型内置搜索）的边界；语言池、Auto 路由、意图重排、回退顺序、冷却与失败分类。
- **各引擎实现**：`assert-engines.mjs`、`assert-brave.mjs`、`assert-baidu.mjs`、`assert-zhipu.mjs`、`assert-zhipu-coding.mjs`、`assert-kimi-global.mjs`、`assert-stepfun.mjs`、`assert-minimax-plan.mjs`、`assert-yandex.mjs`、`assert-yuanbao.mjs`、`assert-serp-engines.mjs`、`assert-searchapi.mjs`、`assert-serpapi.mjs`、`assert-tapline.mjs`、`assert-youcom.mjs` 等。
- **扩展引擎**：
  - `assert-external-engines.mjs`：发现规则、manifest 校验、入口越界保护、坏包隔离、结果归一化；
  - `assert-webz-engine.mjs`：Webz 扩展包契约与请求/解析；
  - `assert-keyed-extensions.mjs`（16 条）：7 个 keyed 扩展包的 manifest、id/label/time/requiresKey、核心移除、安装白名单、profile 发现/卸载清理、旧凭据字段映射；
  - `assert-model-extensions.mjs`（9 条）：`openai` / `gemini` / `claude` 扩展包契约、请求/解析、非敏感 options、Gemini key 别名、显式专用路由、旧 key、MCP 扩展加载；
  - `assert-engine-migrations.mjs`：升级迁移清单、版本边界、凭据探测、幂等、失败兜底与自动安装结果；
  - `assert-extension-updates.mjs`（8 条）：扩展版本比较、已安装引擎/研究扩展目标去重与非法包名过滤、npm registry 最新版本查询与失败降级、核心升级时自动更新全部已安装扩展及失败/无变化回传、`startUpdate` 校验及 `@latest` 目标、bridge 路由与设置页行内更新按钮接线；
  - `assert-mcp-extensions.mjs`（6 条）：MCP 从目录发现扩展、schema enum、实际调用、缺 key、doctor、`MCP_EXTENSIONS_DIR`。
- **MCP**：`assert-mcp.mjs`（协议协商、16 工具 schema、显式付费引擎、错误处理）、`assert-mcp-response-cap.mjs`、`assert-parallel-mcp.mjs`、`assert-mcp-extensions.mjs`。
- **图片搜索（image_search）**：`assert-image-search.mjs`（16 条：JPEG/PNG/GIF/WebP 文件头与尺寸识别、图片 URL/本地文件/base64 输入校验、`region` 相对坐标校验、`text_to_image` / `image_to_image` 请求体组装与 count 夹取、响应图片字段与图文 `content` 映射、HTTP 401/402/429/503/400（内容审核）错误分类、DSH 工具注册/提示词/工具箱与三语文案、MCP 暴露与路由）；`assert-image-engines.mjs`（16 条：图片引擎目录与别名、百度识图 `window.cardData` 括号解析与同源/相似结果映射、multipart 上传体、URL/本地文件两种上传流程与失败分类、trace.moe 去重映射/字节 POST 与 URL GET/配额与错误、`auto` 有 key 用 DeepSeek、无 key 走百度识图兜底、DeepSeek 401/402/429 回退并附注而 5xx 不回退、以文搜图与 `region`/`need_content` 必须有 key、显式引擎能力校验、`tracemoe` 仅显式选中、三语工具文案与 MCP engine enum）。
- **本地文件搜索**：`assert-local-file-search.mjs`（8 条：只读遍历、忽略隐藏/依赖/敏感/二进制/超大文件、glob、正则/大小写、上下文、条数截断与取消）；`assert-mcp.mjs` 覆盖 MCP 调用。
- **额度面板**：`assert-quota-status.mjs`（6 条：已配置引擎的只读额度接口与归一化、未配置跳过、5 分钟缓存/强制刷新/换 Key 失效、错误脱敏不泄露 Key、Parallel Account API OAuth Bearer 余额与后付费处理、Parallel `client_id:client_secret` 换 token 与裸 secret 提示、bridge/右栏页签接线）。
- **抓取与安全**：`assert-fetch-*.mjs`、`assert-fetch-ssrf*.mjs`、`assert-fetch-proxy*.mjs`、`assert-fetch-pdf.mjs`、`assert-fetch-chain.mjs`、`assert-fetch-cache.mjs`（7 条：`web_fetch` 成功抓取写入共享正文缓存并记录请求/最终 URL、失败与过短页面不写、缓存写失败不影响抓取、短 TTL 读缓存复用普通页面并跳过查询串/凭据 URL、TTL 0 关闭与上限 5 分钟、DSH 与 MCP 接线）、`assert-parallel-ask.mjs`（9 条）、`assert-parallel-fetch.mjs`（11 条）、`assert-github-prefix.mjs`（5 条：GitHub 前缀白名单/重写/还原、配置与设置页接线）、`assert-moli-browser.mjs`（19 条：T1 短正文回退不受 Parallel 开关拦截、Moli 启动参数/守卫代理防绕过/profile 与 TMP 清理/超时与取消、backend 接线）、`assert-engine-attempt-timeout.mjs`（10 条：单引擎超时上限自动/显式值、假死无视 signal 时按预算内超时回退下一引擎并短冷却、冷却恢复、总预算耗尽与调用方取消不误记冷却、`fallbackOn` 拦截、设置接线）。
- **学术**：`assert-scholar-*.mjs`、`assert-dblp-challenge.mjs`、`assert-domain-*.mjs`、`assert-vertical.mjs`。
- **设置页与提示词**：`assert-prompt-*.mjs`、`assert-tool-language.mjs`、`assert-tool-detail-preview.mjs`、`assert-ui-locale.mjs`、`assert-mobile-layout.mjs`、`assert-multikey-layout.mjs` 等。
- **宿主契约与架构（P0）**：`assert-host-contract.mjs`（6 条：纯 JS 无宿主导入、HostAdapter 必填能力校验、凭据请求归一化、通用/遗留扩展声明解析、DSH/Pi Roam/MCP 能力矩阵完整、`./host-contract` 导出）。
- **核心包（P1）**：`assert-core-package.mjs`（6 条：`packages/core` 导出与兼容 re-export、core 源文件无 DSH/Node 导入、搜索模式优先级、单/多引擎链与时间过滤/禁用/degoog 规划、冷却过滤与 preferred 失败归因、DSH adapter 已委托 core）。
- **跨宿主安装器**：`assert-mcp-installer.mjs`（15 条：Windows/macOS/Linux 客户端配置路径、POSIX `npx` 与 Windows `cmd /c npx` 条目及扩展参数顺序、客户端检测、JSON 合并/备份/幂等/冲突保留/`--force`、非法 JSON 不覆盖、OpenCode JSONC 与 local `mcp` 条目、Pi Roam agents `mcp.json`、Codex TOML 追加/替换/幂等、容器类型校验、`--all`/`--dry-run`、客户端 id 与参数校验、CLI `--list`/写入/错误退出、DSH 原生插件提示、bin 独立性与接线）。
- **来源分层与引用审计**：`assert-source-tier.mjs`（5 条：core `source_tier` 分类器与 `lib/` 兼容导出、来源注解不改原对象、合并排序对官方/学术来源做有界加权且不丢结果、确定性引用编号与缓存头、深研报告审计未通过时保存报告的警示横幅）。
- **搜索洞察**：`assert-search-insights.mjs`（5 条：多引擎共识判定、DSH/MCP 多引擎结果共识字段与渲染、搜索动态 Markdown 导出、多引擎来源共识徽标、导出按钮与三语文案）。
- **自定义语言池**：`assert-custom-language-pools.mjs`（9 条：规则归一化/默认值与引擎去重、关键词与正则匹配和无效正则容错、空池跳过与计费引擎策略过滤、`languagePool`/`routeEngines` 优先使用自定义池、`buildCacheKey` 随自定义池变化、core `planSearchChain` 透传、服务端 schema 与多引擎接线、设置页新建/编辑/删除/排序/校验/保存接线与三语文案）。
- **精简默认配置**：`assert-trim-defaults.mjs`（9 条：`toolbox: true`、`enginePromptMode: compact`、默认抓取/字符/摘要上限 4/24000/6000 与显式 0 不限、`normalizeEnginePromptMode`、`full`/`compact`/`off` 三种引擎清单提示、计费提示精简、设置页加载/保存与三语文案接线；独立单引擎/并发档位归一化与按模式解析、服务端双档位接线与点击档位不切换默认搜索模式）。
- **单引擎延迟对冲**：`assert-hedge-request.mjs`（8 条：`normalizeHedgeDelayMs` 归一化与 0.5–10s 夹逼、快首源零补发、慢首源触发补发且快备源胜出并取消首源不误冷却、慢首源仍可胜出、首源早失败立即返回、未通过质量门控时由备源接手、外部取消同步中止双方、schema / 计费源排除 / trace `hedged` / 单引擎卡片 UI 接线）。
- **DSH 原生图片搜索适配**：`assert-web-image-provider.mjs`（10 条：DSH `WebImageSearchRequest` 的 URL/bytes 图片、query 与 `maxResults` 转换、`region` 坐标映射、空请求与非法输入拒绝、`WebImageSearchResult` 来源/图片字段映射与契约外字段剔除、无图片字段来源跳过、截断与 `truncated` 标记、孤立代理字符清理、`provider.searchImages` 与 `runImageSearch`/活动记录接线）。
- **打包与发布**：`assert-package-files.mjs` 检查 `files` 白名单不会漏掉被 import 的模块；`assert-upgrade-version.mjs`、`assert-upgrade-version.mjs`、`tools/release.mjs` 覆盖版本升级。

## 浏览器 E2E

`npm run test:e2e` 运行 `tools/e2e/run.mjs`：用 esbuild 打包 React harness，本地静态服务器加载真实的 `lib/client.js`，在 headless Chromium 中通过假 DSH 宿主（`tools/e2e/harness.js`）验证设置页保存、嵌入插件详情页底栏贴底、三语切换、扩展安装/卸载、诊断导出、目录跳转、会话排除设置的三语与保存、右栏 Free Search 面板的搜索动态/搜索设置切换与手动排除、「模型收到的」页的完整正文/折叠展开/随结果注入的上下文、外部抽取三档与参数数组保存，以及热重载样式复用。E2E 还覆盖检查更新返回已安装扩展新版本后在行内显示更新按钮并触发 `extensions-update`。E2E 不访问真实宿主或网络，CI 中作为独立 `e2e` job 运行。

沙箱只允许写 workspace 时，本地跑 e2e 前先把 `TEMP`/`TMP`/`TMPDIR` 指到仓库或工单内目录，否则 esbuild 写默认 `%TEMP%` 会报 `error: Failed to write to output file: open …\vendor.js: Access is denied.`，看起来像代码失败（2026-12-22 实测：默认 `%TEMP%` exit=1，指向工作区目录后 11 项全过）。CI 不受影响，runner 的临时目录可写。注意先创建目标目录，`tools/e2e/run.mjs` 的 `fs.mkdtempSync` 不会自动创建父目录：

```powershell
New-Item -ItemType Directory -Force .tmp-e2e | Out-Null
$env:TEMP=$env:TMP=$env:TMPDIR="$PWD\.tmp-e2e"; pnpm test:e2e
```

## 源码与构建产物

- 源码位于 `src/client/**`（客户端，拆为 styles / i18n / copy / catalog / bridge / components / activity / settings / state / entry）与 `src/server/**`（服务端，拆为 uncertainty / config / prompt / legacy-config / bridge / index）。
- `npm run build`（`tools/build.mjs`）用 Rollup 生成发布产物 `lib/client.js`（保留 DSH `window.__ModuleLoader__.load` 包装与 React 外部依赖）和 `lib/index.js`（保留其它 `lib/*.js` 模块为外部引用）；`__PLUGIN_VERSION__` 从 `package.json` 注入。
- `tools/assert-build-fresh.mjs` 纳入 `npm test`，源码改了但没重新构建会直接失败；`tools/release.mjs` 在发布提交前自动重建并提交两份产物。

## 诊断导出与 issue 模板

设置页底部的「导出诊断」调用 `POST /api/dsh-free-search-settings/diagnostics`，下载 `dsh-free-search-diagnostics-<version>.txt`：包含插件版本、DSH 版本、Node/系统信息、启用引擎与 key 是否已配置（只列环境变量名，不含 key 值）、冷却/最近失败分类与迁移清单；本机 `DSH_HOME` 路径会被替换为 `~/.dsh`，冷却原因会再经 `redactSecrets` 脱敏。`.github/ISSUE_TEMPLATE/` 提供 bug 报告与功能请求模板，bug 模板要求粘贴该诊断文件并提醒不要粘贴任何 API key。

## 出站网络安全矩阵

`lib/net_guard.js` 统一了 URL 校验（http/https、拒绝凭据、私网/loopback/元数据屏蔽、`allowFakeIpCidrs` 白名单）、`makeSafeLookup` 连接固定、代理预检和重定向逐跳校验；`web_fetch`（直连/浏览器/云端层）、`scholar_fulltext` PDF、`research`、`parallel_fetch` 与 MCP 抓取链都经由它。路径矩阵、残余风险与扩展包信任边界见 [security.md](./security.md)，回归断言为 `tools/assert-security-matrix.mjs`。

## 首次运行标记

`lib/install_state.js` 在 `DSH_HOME/free-search-install.json` 记录本地首次运行时间与首次/最近版本（`firstRunAt` / `firstVersion` / `lastVersion` / `lastRunAt`，原子写、`0600`、不上报任何地方）。`apply()` 首次启动时写入，之后每次更新 `lastVersion` / `lastRunAt`；设置页 `describe` 响应里的 `install` 字段会返回 `{ firstRun, firstRunAt, firstVersion, ... }`。升级自旧版本的用户通过已有 `free-search-activity.json` / `free-search-cooldowns.json` 或 `legacyYamlMigrated` 判为老用户（`firstRun: false, inferred: true`），不会被误判为首次安装。回归断言为 `tools/assert-first-run.mjs`。

## 数据安全

- 测试使用临时目录/临时文件；`lib/write_guard.js` 限制断言进程只写系统临时目录。
- 涉及活动记录的测试通过 `DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST=1` 关闭落盘。
- 发布前运行全量测试。

## 扩展包自检

每个扩展包都可以独立打包检查：

```sh
cd packages/brave-engine && npm pack --dry-run
```

包内只有 `lib/<id>.js`、`README.md`、`package.json`，不包含核心 `lib/` 其他内容。
