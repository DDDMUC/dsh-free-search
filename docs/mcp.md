# MCP server（stdio）

仓库自带独立 stdio MCP server，供 Claude Desktop、Cursor、Codex 等 MCP 客户端使用，不依赖 DSH 运行时：

```sh
npx -y -p dsh-free-search dsh-free-search-mcp
```

## 一键写入 MCP 配置

`dsh-free-search init` 会自动检测本机已安装的 MCP 客户端，把 `dsh-free-search` 服务合并进对应配置：

```sh
npx -y -p dsh-free-search dsh-free-search init
```

支持的客户端和配置位置：

| 客户端 | 配置文件 |
|---|---|
| Claude Desktop | Windows `%APPDATA%\Claude\claude_desktop_config.json`；macOS `~/Library/Application Support/Claude/claude_desktop_config.json`；Linux `~/.config/Claude/claude_desktop_config.json` |
| Claude Code | `~/.claude.json`（设置 `CLAUDE_CONFIG_DIR` 时写入该目录下的 `.claude.json`） |
| Cursor | `~/.cursor/mcp.json` |
| Codex | `$CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`），写入 `[mcp_servers.dsh-free-search]` |
| OpenCode | `$XDG_CONFIG_HOME/opencode/opencode.json`（默认 `~/.config/opencode/opencode.json`；已存在 `.jsonc` 且无 `.json` 时写入 `.jsonc`），在 `mcp` 下写入 local 条目 |
| Pi Roam（agents） | `~/.config/pi/mcp.json` |

行为与选项：

- 默认只写入已检测到的客户端；`--all` 写入全部客户端，`--client cursor,codex` 只写指定客户端；
- 保留文件中其它 MCP 服务器和设置；JSONC 文件会按 JSON 重写（注释不保留，备份中仍有原文）；
- 已存在且内容不同的 `dsh-free-search` 条目默认保留，只有 `--force` 才覆盖；
- 每次实际写入前备份为 `<配置文件>.bak-before-free-search-init`；
- Windows 下自动写成 `cmd /c npx ...`，避免部分客户端无法直接启动 `npx`；
- DSH 原生插件不使用 MCP 配置，`init` 只提示检测结果，不会修改 DSH profile；
- `--dry-run` 只预览不写入，`--list` 列出检测结果和各客户端配置路径；
- `--lang <lang>` 写入 `MCP_LANG`（默认 `zh`），`--engine <id>` 写入 `MCP_SEARCH_ENGINE`（默认 `auto`）；
- `--extensions <pkg,...>` 把扩展包加进 `npx -p ...` 参数。

手动配置时，Claude Desktop 配置示例：

```json
{
  "mcpServers": {
    "dsh-free-search": {
      "command": "npx",
      "args": ["-y", "-p", "dsh-free-search", "dsh-free-search-mcp"],
      "env": { "MCP_LANG": "zh", "MCP_SEARCH_ENGINE": "auto" }
    }
  }
}
```

Server 不监听端口，协议消息走 stdout，诊断日志走 stderr。

也可以作为库直接嵌入 Node 程序，不需要加载设置页前端 bundle：

```js
import { createMcpHandler } from "dsh-free-search/mcp";
```

## 工具

共 16 个工具：

| 工具 | 作用 |
|---|---|
| `web_search` | 搜索网页，返回标题、URL、摘要 |
| `advanced_search` | 带引擎/时间过滤的搜索（兼容别名） |
| `web_fetch` | 抓取单个公开 HTTP(S) 页面并提取正文（SSRF 校验） |
| `multi_search` | 多引擎并发合并、去重、标注来源 |
| `domain_search` | 直查垂直数据源（包、论文、CVE、财报、金融、法律等）；`engine=scholar` 跨源学术检索 |
| `scholar_fulltext` | 按 DOI/URL/query 抓开放获取全文 |
| `scholar_citations` | 按 DOI 取参考文献与被引论文 |
| `platform_search` | GitHub / HN / Reddit / npm / Wikipedia / Bilibili / V2EX / 掘金 / 豆瓣 / Qiita / YouTube / Vimeo / X |
| `video_search` | Bing Videos / DDG Videos |
| `image_search` | 图片搜索：`auto` 有 DeepSeek key 走 DeepSeek 图片搜索（以图搜图 / 局部框选 / 以文搜图，按成功请求计费），没 key 纯以图搜图走百度识图免 key 兜底；`engine=baidu-shitu` / `engine=tracemoe`（显式，仅动漫截图）可强制指定 |
| `research` | 轻量多引擎检索 + 抓取 + 证据摘要 |
| `cache_search` | 检索本地研究缓存 |
| `file_search` | 在本地目录中只读搜索文本文件（关键词/正则、glob、上下文；不联网） |
| `free_search_test` | 逐引擎探测 |
| `doctor` | 本地配置、凭据、缓存、工具诊断 |
| `weather` | 1–7 天天气 |

搜索结果统一视为不可信外部内容。

## 引擎

MCP 内置核心的 39 个引擎。`web_search` 默认只自动调用免 key 的 Bing / DuckDuckGo；`MCP_SEARCH_ENGINE` 或参数里显式点名时才会调用需要 key 或有额度限制的引擎。`anysearch` / `searxng` / `exa` / `tavily` / `keenable` / `firecrawl` / `parallel` / `you` 可显式选择，且有免 key 档；`degoog` 需要 `MCP_DEGOOG_INSTANCES`；`baidu-html` / `so360` / `so360-baike` / `so360-image` / `so360-news` / `sogou` / `wechat` / `toutiao` 是默认不进自动回退链的 HTML SERP 抓取引擎。

### 加载扩展引擎包

1.3.0 起 `brave`、`outcrawl`、`tinyfish`、`jina`、`baidu`、`kimi`、`aliyun` 移出核心，1.3.3 起 `openai`、`gemini`、`claude` 也改为独立扩展包提供（共 10 个可选扩展）。MCP server 支持在启动时发现这些扩展包：

- 与 `dsh-free-search` 同级的 `node_modules` 顶层（例如 npm/npx 同时安装的包）；
- `MCP_EXTENSIONS_DIR` 指定的目录（支持路径分隔符分隔多个路径；可以指向 profile 目录或 `node_modules` 目录）。

发现规则与 DSH 插件一致：读取包内 `package.json` 的 `dsh.freeSearch`，加载导出 `freeSearchEngine`（`apiVersion: 1`）的模块。发现成功后：

- `web_search` / `advanced_search` / `multi_search` / `free_search_test` / `doctor` 的引擎列表与 JSON Schema enum 会包含扩展引擎；
- `MCP_KEYED_ENGINES` / `doctor` 会按扩展声明的 `requiresKey`（含 `keyFallbacks` 别名，如 Gemini 的 `GOOGLE_API_KEY`）检查环境变量；
- 扩展声明的非敏感 `options` 只按白名单读取对应 `MCP_*` 环境变量并透传（例如 `MCP_OPENAI_MODEL` / `MCP_OPENAI_BASE_URL`、`MCP_GEMINI_MODEL` / `MCP_GEMINI_BASE_URL`、`MCP_CLAUDE_MODEL` / `MCP_CLAUDE_BASE_URL`）；
- `explicitOnly` 扩展（`openai` / `gemini` / `claude`）不会进入 `auto` 候选，必须显式指定引擎；
- 缺 key 只让该扩展引擎报错或被跳过，不阻断其他引擎。

一条 npx 命令同时带核心和扩展：

```sh
npx -y -p dsh-free-search -p dsh-free-search-engine-brave dsh-free-search-mcp
npx -y -p dsh-free-search -p dsh-free-search-engine-openai dsh-free-search-mcp
```

Claude Desktop 配置示例（核心 + Brave + 百度扩展）：

```json
{
  "mcpServers": {
    "dsh-free-search": {
      "command": "npx",
      "args": [
        "-y",
        "-p", "dsh-free-search",
        "-p", "dsh-free-search-engine-brave",
        "-p", "dsh-free-search-engine-baidu",
        "dsh-free-search-mcp"
      ],
      "env": { "BRAVE_API_KEY": "...", "BAIDU_API_KEY": "..." }
    }
  }
}
```

也可以把扩展包安装在某个目录，然后用 `MCP_EXTENSIONS_DIR` 指过去：

```sh
MCP_EXTENSIONS_DIR=/path/to/node_modules npx -y -p dsh-free-search dsh-free-search-mcp
```

扩展包只在 MCP 启动时扫描一次；新增/移除扩展包后重启 MCP server 进程。

## 环境变量

通用：

- `MCP_SEARCH_ENGINE`：默认 `auto`，也可指定任意内置/扩展引擎 id
- `MCP_MAX_RESULTS`：默认 8（1–20）
- `MCP_SAFE_SEARCH`：`off` / `moderate` / `strict`
- `MCP_LANG`：输出/提示语言，默认 `zh`
- `MCP_BING_MARKET`、`MCP_BROWSER_FETCH`、`MCP_ALLOW_FAKE_IP_CIDRS`、`MCP_DEEPSEEK_FETCH_URL`
- `MCP_PARALLEL_FETCH`：`off`（默认）/ `keyless` / `keyed`
- `MCP_FETCH_CACHE_TTL_MIN`：`web_fetch` 短 TTL 读缓存（分钟，0–5，默认 0 关闭；仅对无查询串的普通页面生效）
- `MCP_MAX_RESPONSE_CHARS` / `MCP_MAX_RESPONSE_BYTES`：stdout 单行响应上限
- `MCP_EXTENSIONS_DIR`：扩展包扫描目录（见上）

核心内置 keyed 引擎的凭据（也是扩展引擎声明的凭据名）：

- `GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_ID`
- `METASO_API_KEY` / `MCP_METASO_SCOPE`
- `YANDEX_API_KEY` + `YANDEX_FOLDER_ID`
- `TENCENTCLOUD_WSA_APIKEY` / `MCP_YUANBAO_MODE` / `MCP_YUANBAO_SITE`
- `DEEPSEEK_TOOLS_API_KEY` 或 `DEEPSEEK_API_KEY`
- `ZHIPU_API_KEY` / `MCP_ZHIPU_SEARCH_ENGINE`
- `PERPLEXITY_API_KEY` / `MCP_PERPLEXITY_BASE_URL` / `MCP_PERPLEXITY_MODEL`
- `SERPBASE_API_KEY`、`SERPER_API_KEY`、`SERPLY_API_KEY`
- `DOUBAO_SEARCH_API_KEY`、`ZHIHU_API_KEY`
- `SPECSTREAM_API_KEY`、`TAPLINE_API_KEY`、`SEARCHAPI_API_KEY`、`SERPAPI_API_KEY`
- `DEEPSEEK_API_KEY`
- `OPENALEX_API_KEY`、`SEMANTIC_SCHOLAR_API_KEY`（学术源可选）

扩展引擎凭据与选项：

- `BRAVE_API_KEY`、`OUTCRAWL_API_KEY`、`TINYFISH_API_KEY`、`JINA_API_KEY`
- `BAIDU_API_KEY`、`MOONSHOT_API_KEY`、`DASHSCOPE_API_KEY`
- `OPENAI_API_KEY` / `MCP_OPENAI_MODEL` / `MCP_OPENAI_BASE_URL`
- `GEMINI_API_KEY`（兼容 `GOOGLE_API_KEY`）/ `MCP_GEMINI_MODEL` / `MCP_GEMINI_BASE_URL`
- `ANTHROPIC_API_KEY` / `MCP_CLAUDE_MODEL` / `MCP_CLAUDE_BASE_URL`

免 key 档可选凭据：`ANYSEARCH_API_KEY`、`MCP_SEARXNG_INSTANCES` / `MCP_SEARXNG_BEARER_TOKEN`、`EXA_API_KEY`、`TAVILY_API_KEY`、`KEENABLE_API_KEY`、`FIRECRAWL_API_KEY`、`PARALLEL_API_KEY`、`YDC_API_KEY`（旧名 `YOUCOM_API_KEY` 亦可）。
