## Why

`openai`、`gemini`、`claude` 是模型内置付费搜索，默认只在显式选中时按次计费调用，却仍随核心打包、在设置页与工具 schema 中占据位置。它们与 1.3.0 拆出的 7 个 keyed 引擎一样不适合常驻核心；同时它们有自定义 model / Base URL、Gemini key 别名、显式专用策略等额外能力，需要在拆分时保持兼容。

## What Changes

- 新增 3 个独立扩展包：`dsh-free-search-engine-openai`、`dsh-free-search-engine-gemini`、`dsh-free-search-engine-claude`，每个包用现有 v1 契约导出 `freeSearchEngine`。
- 扩展协议补充可选元数据与上下文：
  - `explicitOnly: true`：即使扩展已安装且启用，也不进默认回退链、Auto 路由、语言池或自动 fan-out，必须显式选择。
  - `options` 声明：核心只按固定非敏感白名单透传 model / Base URL 配置（插件设置与 MCP 的 `MCP_*_MODEL` / `MCP_*_BASE_URL` 环境变量），不暴露其他凭据。
  - 凭据别名/回退：Gemini 支持 `GEMINI_API_KEY` 或 `GOOGLE_API_KEY`；OpenAI、Claude、Gemini 的旧设置字段（`openaiApiKey` / `geminiApiKey` / `claudeApiKey`）继续生效。
- 从核心引擎目录、runner、schema/提示词、客户端引擎列表、MCP server 内置引擎中移除 `openai`、`gemini`、`claude`，并删除 `lib/engines/{openai,gemini,claude}.js`。
- 设置页与 MCP 通过扩展发现/安装这 3 个引擎；设置页显示为模型内置付费扩展（保留“按次计费、仅显式选用”提示）。
- `lib/engine_migrations.json` 增加这 3 个引擎的迁移条目，`movedIn` 为发布该变更的小版本；已配置对应 key 的用户在插件内从 1.3.2 升级时会自动安装扩展。
- 更新文档、README、额度分层说明与测试；核心内置引擎数从 39 降到 36（18 免 key + 18 需 key）。

## Capabilities

### New Capabilities

- `model-engine-extensions`: 模型内置搜索 `openai` / `gemini` / `claude` 的扩展包契约、显式专用/可选配置/凭据别名协议，以及升级自动迁移与 MCP 兼容。

### Modified Capabilities

（无已归档的 OpenSpec 主能力；行为变化由上面的新能力描述。）

## Impact

- 核心：`lib/engine_meta.js`、`lib/index.js`、`lib/client.js`、`lib/prompt_i18n.js`、`lib/external_engines.js`、`lib/multi_policy.js`、`lib/mcp_engines.js`、`lib/mcp_server.js`、`lib/engine_migrations.json`。
- 新包：`packages/openai-engine/`、`packages/gemini-engine/`、`packages/claude-engine/`。
- 删除：`lib/engines/openai.js`、`lib/engines/gemini.js`、`lib/engines/claude.js`。
- 测试与文档：引擎目录/模块/迁移/MCP/客户端/提示词断言与 README、docs/{engines,settings,mcp,tests}.md。
