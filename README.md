# dsh-free-search

[![ci](https://github.com/DDDMUC/dsh-free-search/actions/workflows/ci.yml/badge.svg)](https://github.com/DDDMUC/dsh-free-search/actions/workflows/ci.yml)

**DeepSeek Harness 的多引擎网页搜索与抓取插件：免 key 免费引擎开箱即可用，也支持可选扩展引擎、学术检索和独立 MCP server。**

[中文](./README.md) · [English](./README.en.md)

![设置页总览](assets/ui-overview.png)

## 主要特性

- **核心内置 39 个引擎**：18 个免 key 引擎（DuckDuckGo HTML/Lite、Bing、SearXNG、Degoog、AnySearch、Exa、Tavily、Keenable、Firecrawl、Parallel、You.com、Antigravity CLI、5 个 HTML SERP 引擎等）和 21 个需要 key 的引擎。
- **7 个可选扩展引擎**：`brave`、`outcrawl`、`tinyfish`、`jina`、`baidu`、`kimi`、`aliyun` 按需安装，不再默认打进核心。
- **自动回退与冷却**：搜索失败会按失败类别（quota / auth / bot-wall / transient / invalid-response）分类，自动换下一个引擎并做进程内冷却；支持 `fallbackOn` 控制。
- **工具**：核心 `web_search` / `web_fetch`，插件提供 `advanced_search`、`multi_search`、`research`、`cache_search`、`domain_search`、`scholar_fulltext`、`scholar_citations`、`platform_search`、`video_search`、`weather`、`free_search_test`、`parallel_fetch`。
- **工具箱模式（toolbox）**：打开后长尾工具（weather、video_search、domain_search、multi_search、research、cache_search、platform_search、free_search_test、scholar_fulltext、scholar_citations）不再各自向模型声明 schema，改由一个 `extra_search({ mode, args })` 工具到达；调用仍由被映射工具自己的定义执行，行为不变。`advanced_search` 保持独立工具。详见 [docs/tools.md](./docs/tools.md)。
- **学术检索**：`domain_search engine=scholar` 跨源聚合（OpenAlex / Crossref / arXiv / Semantic Scholar / PubMed / Europe PMC / OpenAIRE / DOAJ / ChinaXiv 等）、OA 全文提取、参考文献与被引关系。详见 [docs/academic.md](./docs/academic.md)。
- **抓取质量链**：直连 → 浏览器 → Exa Firecrawl Crawl4AI → 可选 DeepSeek 兼容端点；`web_fetch` 支持 SSRF 校验、代理与 PDF。Parallel 兜底默认 `off`，可选 `ask` 模式（失败后由模型询问用户，同意才发送 URL）。
- **网页设置页**：引擎切换、API key、多 key、白名单/回退顺序、语言池、安全搜索、提示词四段分页、扩展安装/卸载、诊断与升级。
- **MCP server（stdio）**：独立 npx 运行，14 个工具，支持加载可选扩展引擎包，详见 [docs/mcp.md](./docs/mcp.md)。

## 安装

要求 **DSH 0.2.1-rc.2 到 0.3.x**（`engines.dsh` = `>=0.2.1-rc.2 <0.4.0-0`）。

```sh
# 从 npm 安装核心插件
dsh plugin --profile web add dsh-free-search

# 或者从本地 clone 安装
git clone https://github.com/DDDMUC/dsh-free-search.git
dsh plugin --profile web add /path/to/dsh-free-search
```

安装后重启：

```sh
dsh web
```

插件会对未设置或仍是官方默认的 `web.searchProvider` / `web.fetchProvider` 自动接管；如果你显式指定了其他 provider，它不会抢占。卸载前请清理 profile 里 `web` 条目的 provider 配置，详见 [docs/settings.md](./docs/settings.md)。

## 可选扩展引擎

以下 7 个 keyed 引擎以独立 npm 扩展包提供，可在设置页「扩展」区安装/卸载，也可以用一条命令装核心 + 多个扩展：

| id | 扩展包 | 需要凭据 | 时间过滤 |
|---|---|---|---|
| `brave` | `dsh-free-search-engine-brave` | `BRAVE_API_KEY` | 支持 |
| `outcrawl` | `dsh-free-search-engine-outcrawl` | `OUTCRAWL_API_KEY` | 不支持 |
| `tinyfish` | `dsh-free-search-engine-tinyfish` | `TINYFISH_API_KEY` | 支持 |
| `jina` | `dsh-free-search-engine-jina` | `JINA_API_KEY` | 不支持 |
| `baidu` | `dsh-free-search-engine-baidu` | `BAIDU_API_KEY` | 支持 |
| `kimi` | `dsh-free-search-engine-kimi` | `MOONSHOT_API_KEY` | 不支持 |
| `aliyun` | `dsh-free-search-engine-aliyun` | `DASHSCOPE_API_KEY` | 不支持 |

```sh
# 核心 + 单个扩展
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-brave

# 核心 + 多个扩展
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-brave dsh-free-search-engine-baidu dsh-free-search-engine-kimi
```

- 1.3.0 起这 7 个引擎默认不在核心中；安装对应扩展后自动发现，设置页显示 `EXT` 标记。
- **升级自动迁移**：后续版本把某个内置引擎移出核心时，只要新版包内的迁移清单声明了对应扩展，插件内一键升级会在核心升级成功后检查凭据中心 / 旧设置字段 / 环境变量：已为该引擎配置过 key 的，会自动在同一个 profile 安装对应扩展；安装失败不阻断核心升级，可在扩展区手动补装。迁移只在跨过该引擎的 `movedIn` 版本时触发一次，主动卸载后不会再被自动装回。
- **旧 key 兼容**：`BRAVE_API_KEY`→`braveApiKey`、`OUT`→`outcrawlApiKey`、`TINYFISH_API_KEY`→`tinyfishApiKey`、`JINA_API_KEY`→`jinaApiKey`、`BAIDU_API_KEY`→`baiduApiKey`、`MOONSHOT_API_KEY`→`kimiApiKey`、`DASHSCOPE_API_KEY`→`aliyunApiKey` 等旧配置字段仍会被外部引擎读取，无需重新填 key。
- 完整引擎列表、额度分层和扩展安装细节见 [docs/engines.md](./docs/engines.md)。

## MCP server（stdio）

同仓库自带独立 MCP server，不依赖 DSH 运行时：

```sh
npx -y -p dsh-free-search dsh-free-search-mcp
```

提供 14 个工具：`web_search`、`advanced_search`、`web_fetch`、`multi_search`、`domain_search`、`scholar_fulltext`、`scholar_citations`、`platform_search`、`video_search`、`research`、`cache_search`、`free_search_test`、`doctor`、`weather`。

### MCP 扩展引擎

MCP server 会从自身旁边的 `node_modules` 或 `MCP_EXTENSIONS_DIR` 发现带 `dsh.freeSearch` 的扩展包，并把扩展引擎加入工具 schema 和路由：

```sh
npx -y -p dsh-free-search -p dsh-free-search-engine-brave dsh-free-search-mcp
```

```sh
MCP_EXTENSIONS_DIR=/path/to/profile/node_modules npx -y -p dsh-free-search dsh-free-search-mcp
```

扩展引擎缺 key 时只报该引擎缺少凭据，不阻断其他引擎。Claude Desktop 配置、环境变量列表和扩展发现规则见 [docs/mcp.md](./docs/mcp.md)。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/engines.md](./docs/engines.md) | 内置与扩展引擎列表、额度分层、官网/key 链接 |
| [docs/settings.md](./docs/settings.md) | 设置页、配置文件、提示词分页、失败分类、抓取接管、正文抽取、代理 |
| [docs/tavily-key-failover.md](./docs/tavily-key-failover.md) | Tavily 配额错误分类、Key 冷却与同请求轮换 |
| [docs/search-console.md](./docs/search-console.md) | Search Console 设置页改版、Key 自动切换卡片与无障碍细节 |
| [docs/tools.md](./docs/tools.md) | 搜索/抓取/研究/平台/视频/缓存工具、时间过滤、本地切换工具 |
| [docs/academic.md](./docs/academic.md) | 学术源、`scholar` 聚合、`scholar_fulltext`、`scholar_citations` |
| [docs/mcp.md](./docs/mcp.md) | MCP server 工具、环境变量、扩展引擎加载 |
| [docs/tests.md](./docs/tests.md) | 离线断言、覆盖范围、数据安全 |
| [docs/engine-quota-tiers.md](./docs/engine-quota-tiers.md) | 逐引擎额度事实与默认池建议 |
| [docs/prompt-injection-preview.html](./docs/prompt-injection-preview.html) | 提示词注入预览 |

## 快速提示

- 初装默认优先免 key 引擎，无需任何 API key 即可搜索。
- 需要付费/模型内置引擎时在设置页填 key 或写入凭据中心 `~/.dsh/.credentials.yaml`；凭据优先级：凭据中心 > 设置页 > 环境变量。
- 修改 `web-search-free` 的配置请优先用设置页或 `/free-search-engine`，避免手改 YAML 出错。
- 测试：`npm test`（164 scripts, 2343 checks）；发布前会跑全量隐私扫描。

[![dshq](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/gh-pages/dshq.svg)](https://github.com/DDDMUC/dsh-free-search/actions/workflows/ci.yml)

## License

MIT
