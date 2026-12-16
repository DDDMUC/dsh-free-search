## Purpose

定义可选的 keyed 搜索引擎扩展包及其与核心插件的边界：让需要 API key、且不在默认回退链中的引擎按需安装，同时保持凭据兼容、安装体验和现有免 key 能力不变。

## ADDED Requirements

### Requirement: Seven keyed engines are delivered as optional extension packages
核心包 SHALL 将这 7 个引擎移出内置目录，并分别以独立扩展包提供：`dsh-free-search-engine-brave`、`dsh-free-search-engine-outcrawl`、`dsh-free-search-engine-tinyfish`、`dsh-free-search-engine-jina`、`dsh-free-search-engine-baidu`、`dsh-free-search-engine-kimi`、`dsh-free-search-engine-aliyun`。每个扩展包 MUST 通过 `dsh.freeSearch` 指向入口模块，并导出 `freeSearchEngine`（`apiVersion: 1`），声明与迁移前一致的 `id`、`label`、`time`、`requiresKey`、`link` 和 `search`。

#### Scenario: Installing one extension package registers one engine
- **WHEN** 用户在 profile 中安装 `dsh-free-search-engine-brave`
- **THEN** 核心插件发现并注册 `brave` 外部引擎，其 id、显示名、时间过滤能力和需求凭据与迁移前一致

#### Scenario: Each engine keeps its original credential name and time capability
- **WHEN** 检查 7 个扩展包声明的 `requiresKey` 与 `time`
- **THEN** `brave` 使用 `BRAVE_API_KEY`（支持时间过滤）、`outcrawl` 使用 `OUTCRAWL_API_KEY`（不支持）、`tinyfish` 使用 `TINYFISH_API_KEY`（支持）、`jina` 使用 `JINA_API_KEY`（不支持）、`baidu` 使用 `BAIDU_API_KEY`（支持）、`kimi` 使用 `MOONSHOT_API_KEY`（不支持）、`aliyun` 使用 `DASHSCOPE_API_KEY`（不支持）

### Requirement: Core package no longer registers the seven engines as built-ins
核心插件 SHALL 从内置引擎目录、引擎 runner、内置凭据映射、客户端内置引擎目录和提示词/诊断文案中移除这 7 个引擎。核心 MUST NOT 在未安装对应扩展时把这些 id 当作已注册内置引擎运行或出现在引擎列表里。所有免 key 引擎和其余需要 key 的引擎 MUST 保持在核心中。

#### Scenario: Fresh install without extensions does not show the seven engines
- **WHEN** 新用户只安装 `dsh-free-search`，没有安装任何扩展包
- **THEN** 设置页和搜索路由中不包含这 7 个引擎，且默认回退链与免 key 搜索行为不变

#### Scenario: Core still contains all keyless engines and the other keyed engines
- **WHEN** 检查核心内置引擎目录
- **THEN** 所有免 key 引擎仍在核心，且除这 7 个之外的 keyed 引擎行为不变

### Requirement: Extension packages are installable and removable from the settings page
核心插件 SHALL 将 7 个扩展包加入设置页「扩展」区的可安装引擎白名单，返回它们对应的包名、引擎 id、显示名、描述、需要凭据和链接。设置页 MUST 能安装和卸载这些扩展包，并在安装/卸载后刷新引擎列表；卸载后该引擎从目录和运行路径中消失且不留下残留凭据映射。

#### Scenario: Install from settings page
- **WHEN** 用户在设置页「扩展」区点击安装 `dsh-free-search-engine-kimi`
- **THEN** 包被安装，`kimi` 引擎立即出现在外部引擎列表并可使用

#### Scenario: Uninstall from settings page
- **WHEN** 用户卸载 `dsh-free-search-engine-kimi`
- **THEN** `kimi` 不再出现在引擎目录或搜索结果中，相关的外部凭据映射被清理，且不影响其他引擎

### Requirement: Multiple core and extension packages can be installed with one command
安装流程 SHALL 支持在 profile 目录用一条 `dsh plugin --profile <profile> add` 命令同时安装核心包和任意一个或多个扩展包；核心插件在 DSH 启动或重新加载后完成发现并注册这些扩展引擎。

#### Scenario: One command installs core and extensions
- **WHEN** 用户执行 `dsh plugin --profile web add dsh-free-search dsh-free-search-engine-brave dsh-free-search-engine-baidu`
- **THEN** 重启 DSH 后核心插件同时发现并注册 `brave` 和 `baidu`，无需先启动核心插件再逐个安装扩展

### Requirement: Existing credentials remain usable after the move
核心插件 SHALL 在解析外部扩展引擎凭据时，继续支持迁移前保存的旧配置字段作为兼容回退：`BRAVE_API_KEY`→`braveApiKey`、`OUTCRAWL_API_KEY`→`outcrawlApiKey`、`TINYFISH_API_KEY`→`tinyfishApiKey`、`JINA_API_KEY`→`jinaApiKey`、`BAIDU_API_KEY`→`baiduApiKey`、`MOONSHOT_API_KEY`→`kimiApiKey`、`DASHSCOPE_API_KEY`→`aliyunApiKey`。凭据解析顺序 MUST 保持为凭据中心 → 旧配置字段/环境变量，并且扩展引擎只能拿到自己声明的凭据。

#### Scenario: Old config key still works after updating and installing the extension
- **WHEN** 老用户升级前在 `braveApiKey` 中保存过 key，升级后安装 `dsh-free-search-engine-brave` 且没有重新填写 key
- **THEN** `brave` 引擎仍能解析到该 key 并正常搜索

#### Scenario: Missing key skips only that engine
- **WHEN** 扩展已安装但对应环境变量和旧配置字段都没有配置 key
- **THEN** 该引擎返回需要配置对应环境变量的明确错误/跳过原因，不阻断其他引擎的回退

### Requirement: Installed extension engines behave like normal keyed engines
安装后的 7 个扩展引擎 SHALL 支持现有 keyed 引擎的常规路径：在允许列表和回退链中启用、显式调用、`free_search_test` 引擎测试和 `multi_search` 显式点名；支持时间过滤的引擎 MUST 在 `advanced_search`/`multi_search` 等入口接收时间过滤参数。它们 MUST NOT 改变其他引擎的默认启用状态或路由策略。

#### Scenario: Installed engine works through normal entry points
- **WHEN** 用户安装并启用 `dsh-free-search-engine-baidu`，配置 `BAIDU_API_KEY` 后调用搜索或 `free_search_test`
- **THEN** 搜索能够调用 `baidu` 引擎并返回规范化结果，`baidu` 的时间过滤参数也按原逻辑传递

#### Scenario: Installed engine defaults are opt-in to the extension installation
- **WHEN** 用户没有安装某个扩展包
- **THEN** 对应引擎不会进入默认引擎池或自动路由，也不会影响免 key 默认体验
