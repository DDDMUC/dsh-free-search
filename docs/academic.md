# 学术检索

学术能力不依赖额外插件，核心的 `domain_search`、`scholar_fulltext`、`scholar_citations` 以及 MCP 的对应工具均可使用。

## 学术数据源

`domain_search` 的 `engine=scholar` 会并发查询多个公开学术源、按 DOI/标题去重并合并元数据（作者、venue、DOI、引用数、开放获取链接）：

- 默认源：OpenAlex、Crossref、arXiv、Semantic Scholar
- 生物医学查询自动追加：PubMed、Europe PMC
- 中文/CJK 查询自动追加：OpenAIRE
- 显式可选：DOAJ、ChinaXiv（`chinaxiv`）、OpenAIRE

各源也保留单独入口（如 `engine=openalex`、`engine=crossref`、`engine=arxiv`、`engine=s2`、`engine=pubmed`、`engine=europepmc`、`engine=dblp`、`engine=zenodo`、`engine=doaj`、`engine=chinaxiv`、`engine=openaire`）。

可选凭据：`OPENALEX_API_KEY`、`SEMANTIC_SCHOLAR_API_KEY`（设置页或凭据中心填写，不填也可用公开额度）。

排序与过滤：`sources`、`sort`（`relevance` / `citations` / `year` / `influence`）、`yearFrom`、`yearTo`、`maxResults`。结果带 `coverage`（queried / failed / skipped）；有 5 分钟结果缓存和 429 / Retry-After 冷却。

## scholar_fulltext

按 `doi`、`url` 或 `query` 获取开放获取全文：

1. 解析 OpenAlex / Europe PMC / arXiv 的 OA 位置；
2. 优先抓 Europe PMC JATS XML 与全文 HTML/XML，逐级回退 landing page；
3. 只有 PDF 时，本机有 `pdftotext` 就下载并抽取正文（25MB / 20s 限制，SSRF 校验）；没有则回退 Firecrawl 或返回 PDF 链接；
4. 正文默认最多 12000 字符，可通过 `maxChars` 调整到 30000。

## scholar_citations

按 `doi`（或 `query` 第一个带 DOI 的 scholar 结果）获取：

- `references`：参考文献
- `citations`：被引论文
- `direction`：`references` / `citations` / `both`（默认）
- `limit`：每个方向最多 25 条（默认 10）

优先 OpenAlex，解析不到时用 Semantic Scholar 兜底。

## MCP 对应

MCP server 的工具列表包含：

- `domain_search`（支持 `engine=scholar`、`sources`、`sort`、`year_from`、`year_to`、`max_results`）
- `scholar_fulltext`（`doi` / `url` / `query` / `max_chars`）
- `scholar_citations`（`doi` / `query` / `direction` / `limit`）

环境变量与插件侧一致：`OPENALEX_API_KEY`、`SEMANTIC_SCHOLAR_API_KEY`。详见 [MCP 说明](./mcp.md)。

## 为什么没有 CNKI / 万方 / 维普

这几家没有公开 API，直接抓取存在授权与反爬风险，因此不内置、不模拟登录；需要时请通过官方渠道或已授权的数据源访问。
