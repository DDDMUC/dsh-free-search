## Why

全量离线断言（173 个脚本、2399 项检查）目前串行执行，完整跑一遍约 8–10 分钟；同时现有断言以源码静态匹配和模拟为主，最近嵌入页底栏不贴底这类真实浏览器布局回归抓不到。另一方面，`lib/client.js`（约 528KB、7973 行）和 `lib/index.js`（约 267KB、5377 行）都是单文件巨石，修改设置项或服务端逻辑需要在超长文件中定位，维护成本高。

## What Changes

- **测试运行器并行化**：`tools/run-assertions.mjs` 改为有限并发进程池（默认按 CPU 取 4 左右，可用 `DSH_TEST_JOBS` 覆盖），保持每个脚本独立进程、超时、汇总格式和退出码不变；输出按脚本原始顺序缓冲打印，避免日志交错。新增针对运行器调度/汇总的回归断言。
- **Playwright 核心 E2E**：新增 `tools/e2e/` 离线浏览器测试：本地静态服务器 + 假宿主加载真实 `lib/client.js`，用 Playwright 驱动 Chromium 覆盖设置页保存、嵌入插件页底栏贴底、三语切换、扩展安装/卸载、热重载样式刷新等主路径。新增 `npm run test:e2e`，CI 增加独立 E2E job；`npm test` 保持离线断言集合不变。
- **源码模块化 + 构建产物**：引入 `rollup`（产物构建，保留可读代码格式）与 `esbuild`（E2E harness 打包）作为开发依赖，新增 `tools/build.mjs`：
  - `src/server/**` 拆出独立模块，构建为 `lib/index.js`（其它 `lib/*.js` 模块保持外部引用）。
  - `src/client/**` 拆出 prompt / 样式 / i18n / 目录数据 / 活动面板 / 通用组件 / 设置页 / 入口等模块，构建为带 `window.__ModuleLoader__.load` 包装的 `lib/client.js`（React 保持宿主 `require` 外部依赖）。
  - 版本号由 `package.json` 注入，替代在 `lib/client.js` 中手改 `PLUGIN_VERSION`。
- **产物与发布流程**：提交生成后的 `lib/index.js`、`lib/client.js`；新增 `tools/assert-build-fresh.mjs` 防止源码与产物漂移；`tools/release.mjs` 发布前自动构建；更新测试计数与文档。
- **无行为变更**：插件对外导出、设置页行为、工具 schema、配置迁移、打包入口（`exports["."]`、`exports["./client"]`）和发布文件清单均保持不变。

## Capabilities

### New Capabilities

（无：本变更是测试工具链与纯源码结构重构，不改变对外行为；按 OpenSpec 规则在 `.openspec.yaml` 设置 `skip_specs: true`。）

### Modified Capabilities

（无）

## Impact

- 测试与 CI：`tools/run-assertions.mjs`、`tools/e2e/**`、`.github/workflows/ci.yml`、`package.json` scripts/devDependencies、`pnpm-lock.yaml`。
- 源码与产物：新增 `src/server/**`、`src/client/**`、`tools/build.mjs`、`tools/assert-build-fresh.mjs`；重新生成 `lib/index.js`、`lib/client.js`。
- 发布与文档：`tools/release.mjs`、`README.md`、`docs/tests.md`、新增/调整测试断言。
- 静态源码断言：部分直接读取 `lib/index.js` / `lib/client.js` 文本的断言可能依赖旧格式，需要随构建产物调整断言或保持等价输出。
