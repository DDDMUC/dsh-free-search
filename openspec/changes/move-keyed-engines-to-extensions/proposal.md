## Why

核心包目前内置全部 46 个引擎，其中 7 个简单的单 key 引擎（`brave`、`outcrawl`、`tinyfish`、`jina`、`baidu`、`kimi`、`aliyun`）需要 API key、且不在默认回退链中。把它们改为可选扩展包，可以缩小核心职责、让需要的人按需安装，同时保留所有免 key 免费引擎在核心内。

## What Changes

- 将 7 个引擎拆为独立扩展包：`dsh-free-search-engine-brave`、`dsh-free-search-engine-outcrawl`、`dsh-free-search-engine-tinyfish`、`dsh-free-search-engine-jina`、`dsh-free-search-engine-baidu`、`dsh-free-search-engine-kimi`、`dsh-free-search-engine-aliyun`，每个包通过 `dsh.freeSearch` 导出 `freeSearchEngine`（apiVersion 1）。
- 从核心引擎目录、runner、凭据映射、客户端引擎列表/文案、测试与文档中移除这 7 个内置引擎。
- 把这 7 个包加入设置页「扩展」区的可安装白名单，支持设置页安装/卸载，也支持一条 `dsh plugin --profile <profile> add dsh-free-search dsh-free-search-engine-...` 命令同时安装核心与多个扩展。
- 保留老用户兼容：这些引擎迁移前的旧凭据配置字段（如 `braveApiKey`、`baiduApiKey`）在外部引擎解析凭据时仍能生效，不需要用户重新填 key；扩展安装后引擎重新出现在目录中并可正常启用。
- **BREAKING**：升级到该版本后，这 7 个引擎默认不再存在；需要安装对应扩展包后才重新出现。
- 保持全部免 key 引擎、其余需要 key 的引擎以及现有 7 个引擎以外的行为不变。

## Capabilities

### New Capabilities

- `engine-extensions`: 可选 keyed 引擎扩展包的契约、安装方式、凭据解析兼容与核心引擎边界。

### Modified Capabilities

（无现有 OpenSpec 能力；变更行为由上面的新能力描述。）

## Impact

- 核心代码：`lib/engine_meta.js`、`lib/index.js`、`lib/client.js`、`lib/prompt_i18n.js`、`lib/external_engines.js`、设置页扩展白名单与凭据兼容映射。
- 新包：`packages/brave-engine`、`packages/outcrawl-engine`、`packages/tinyfish-engine`、`packages/jina-engine`、`packages/baidu-engine`、`packages/kimi-engine`、`packages/aliyun-engine`（对应 npm 包名如 `dsh-free-search-engine-brave`）。
- 测试与文档：引擎相关断言、扩展/凭据/提示词/客户端测试、README 中英文安装与引擎说明；发布时新增 7 个扩展包的发布产物。
