## 1. 外部引擎协议扩展

- [x] 1.1 在 `lib/external_engines.js` 支持并校验可选的 `explicitOnly`、`options`（固定非敏感字段与 `MCP_*` 变量白名单）、`keyFallbacks`；`searchContext` 接收并透传 `options`，现有扩展包行为不变
- [x] 1.2 在插件 runner / `setExternalEngines` / `multi_policy` 接入 external explicitOnly 与 key fallback：显式-only 外部引擎不进默认链、Auto、语言池、自动 multi；Gemini 别名可用；旧凭据字段映射扩展三条
- [x] 1.3 在 MCP 扩展加载与 `doctor` 接入 external options/keyFallbacks/explicitOnly；删除 MCP 内置 openai/gemini/claude 的 import、switch、id/keyed/credential 表与自动候选

## 2. 扩展包与核心移除

- [x] 2.1 新增 `packages/openai-engine`、`packages/gemini-engine`、`packages/claude-engine`（package.json `dsh.freeSearch`、README、独立 `lib/*.js`），保留原请求/解析/错误分类逻辑与默认模型
- [x] 2.2 从核心 Catalog/runner/Config 默认读取/提示词/客户端内置 `ENGINES`/MCP 中移除 `openai`、`gemini`、`claude` 内置实现并删除 `lib/engines/{openai,gemini,claude}.js`；核心引擎数降到 36（18 免 key + 18 keyed）
- [x] 2.3 将三个包加入 `INSTALLABLE_ENGINES`；设置页把已安装的 `explicitOnly` 扩展按模型内置付费引擎展示（扩展徽标、key 输入、显式/按次计费提示），并移除旧的三个内置 key 状态

## 3. 升级自动迁移

- [x] 3.1 更新 `lib/engine_migrations.json`，为 openai/gemini/claude 添加条目（`movedIn` 为本发布版本、legacy 字段映射、Gemini 同时列出两个凭据触发环境名）；验证 1.3.2 升级自动安装判断
- [x] 3.2 更新 `assert-engine-migrations.mjs` 覆盖三个新条目在配置 key / 未配置 key 时的自动安装行为，不破坏既有空清单场景

## 4. 测试、文档与验证

- [x] 4.1 新增 `assert-model-extensions.mjs` 覆盖三个包契约、请求/解析/错误、options、Gemini key 别名、缺失 key、legacy 字段；更新 `assert-engine-modules.mjs`、`assert-engines.mjs`、`assert-keyed-extensions.mjs`、`assert-mcp*.mjs`、`assert-prompt-*`、`assert-ui-locale.mjs` 等计数/列表断言
- [x] 4.2 更新 README.md、README.en.md、docs/{engines,settings,mcp,tests}.md 与 package.json description：扩展安装/npx、旧 key 兼容、自动迁移、MCP 环境变量与显式专用说明
- [x] 4.3 运行全量 `npm test` 与 `npm pack --dry-run`，确认所有断言通过、包内包含 `lib/engine_migrations.json` 且不包含已删除的 3 个核心引擎文件
- [x] 4.4 运行 `openspec validate move-model-search-engines-to-extensions --strict`，确认提案与实现一致
