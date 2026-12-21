## 1. 并行测试运行器

- [x] 1.1 重构 `tools/run-assertions.mjs` 为有限并发进程池：默认并发 `Math.min(4, Math.max(1, os.availableParallelism() - 1))`、支持 `DSH_TEST_JOBS`、保持逐脚本独立进程/300s 超时/`DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST=1`/原汇总格式与退出码，并按文件顺序缓冲输出；验证 `node tools/run-assertions.mjs` 全量通过且耗时明显低于串行基线（175 scripts / 2406 checks，约 2 分钟）
- [x] 1.2 新增 `tools/assert-test-runner.mjs`，覆盖并发上限、结果按序输出、失败聚合、超时/非零退出与 `OK: N` 汇总；验证 `node tools/assert-test-runner.mjs` 通过
- [x] 1.3 将运行器纯函数从 CLI 入口分离（`tools/assertions_runner.mjs`）并验证 `DSH_TEST_JOBS=2 node tools/run-assertions.mjs` 仍全量通过（175 scripts / 2406 checks）

## 2. 构建管线与源码模块化

- [x] 2.1 在 `package.json` 增加 devDependencies `esbuild`、`rollup`、`playwright` 与 `react-dom`，新增 scripts `build`、`test:e2e`；更新 `pnpm-lock.yaml` 并验证 `pnpm install --frozen-lockfile` 成功、`npm pack --dry-run` 不含 `src/`/测试依赖
- [x] 2.2 实现 `tools/build.mjs`：客户端 `src/client/entry.js` → `lib/client.js`（Rollup CJS + React external + 不压缩 + 不 tree-shake + 4 空格缩进 + `window.__ModuleLoader__.load` 包装 + `__PLUGIN_VERSION__` 注入），服务端 `src/server/index.js` → `lib/index.js`（Rollup ESM + npm/Node external + `src/server` 外相对导入改写为相对 `lib/` 的外部路径），并支持 `--check`；验证 `node tools/build.mjs --check` 通过
- [x] 2.3 将当前 `lib/client.js` 与 `lib/index.js` 1:1 迁入 `src/client/entry.js` 与 `src/server/index.js`（先不拆模块），生成产物并跑全量 `node tools/run-assertions.mjs`，修复因构建格式差异导致的静态断言问题
- [x] 2.4 新增 `tools/assert-build-fresh.mjs` 调用 `buildAll({ check: true })` 验证产物与源码同步，并确认 `npm test` 包含且通过
- [x] 2.5 拆分服务端源码：将 `uncertainty`、`config`、`bridge`、`prompt`、`legacy-config` 相关纯函数/常量迁到 `src/server/*.js`，`src/server/index.js` 保留 `apply`/`inject`/公开 re-export；构建后验证相关断言与全量 `node tools/run-assertions.mjs` 通过
- [x] 2.6 拆分客户端源码：按设计拆为 `entry.js`、`prompt.js`、`styles.js`、`i18n.js`、`copy.js`、`catalog.js`、`bridge.js`、`components.js`、`activity.js`、`settings.js`、`state.js`，保持导出/行为不变；构建后验证 `node tools/assert-build-fresh.mjs` 与全量 `node tools/run-assertions.mjs` 通过，修正依赖旧单文件格式的断言
- [x] 2.7 更新 `tools/release.mjs`：版本更新后调用 `buildAll()` 重建并提交 `lib/index.js`、`lib/client.js`；验证 `node tools/build.mjs --check` 与 `node --check tools/release.mjs` 通过

## 3. Playwright 离线 E2E

- [x] 3.1 实现 `tools/e2e/harness.js`、`tools/e2e/run.mjs`、`tools/e2e/vendor.js`：esbuild 打包 React harness 到临时目录、本地 `127.0.0.1:0` 静态服务器加载真实 `lib/client.js`、假宿主挂载独立页/嵌入页并记录 bridge 请求；验证 `node tools/e2e/run.mjs` 能启动 Chromium 完成冒烟渲染并清理临时目录
- [x] 3.2 添加核心场景：设置页保存（概览卡 + 脏状态 + mutate）、嵌入页底栏贴底（滚动中段/底部 `footer.bottom` 与视口底部误差 ≤2px（卡片边框/亚像素），独立页同样贴底；同时修复滚到底时卡片底边受宿主 48px padding 限制的问题）、三语切换、扩展安装/卸载请求流、热重载样式刷新；验证 `npm run test:e2e` 全部通过
- [x] 3.3 更新 `.github/workflows/ci.yml` 增加独立 `e2e` job（安装依赖、缓存并安装 Chromium、运行 `pnpm run test:e2e`）

## 4. 文档、验证与收尾

- [x] 4.1 更新 `README.md`（测试命令与计数、`build`/`test:e2e` 说明）与 `docs/tests.md`（并行运行器、E2E、构建产物与源码布局说明），验证相关断言通过
- [x] 4.2 跑完整验证：`node tools/build.mjs --check`、`node tools/run-assertions.mjs`（并行及 `DSH_TEST_JOBS=2`）、`npm run test:e2e`、`npm pack --dry-run`，确认全绿且无临时文件/调试残留
