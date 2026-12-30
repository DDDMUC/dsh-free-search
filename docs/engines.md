# 引擎列表与扩展

| id | 引擎 | 费用 | 免 key | 说明 |
|---|---|---|---|---|
| `auto` | Auto 智能路由 | 动态 | 视池 | **根据查询语言/时间条件自动选路**（含中文优先 Bing/Baidu/Aliyun/AnySearch，英文优先 Bing/Exa/Tavily；时间过滤优先支持引擎），末尾全量回退 |
| `ddg` | DuckDuckGo HTML | 免费 | 是 | 偶发限流（反爬），解封自动恢复 |
| `ddg-lite` | DuckDuckGo Lite | 免费 | 是 | 轻量版，同上 |
| `bing` | Bing | 免费 | 是 | 免 key，中文优化（zh-CN）；中国出口的自动默认 |
| `anysearch` | AnySearch AI | 免费 | 是 | AI 搜索，无 key（匿名额度） |
| `searxng` | SearXNG 元搜索 | 免费 | 是 | 多实例自动切换，支持自定义实例 |
| `degoog` | Degoog（自建聚合器） | 免费 | 是（需实例） | 需要自己的实例（`degoogInstances`），免 key；实例开启 API Key 时用 `degoogApiKey`（Bearer） |
| `exa` | Exa | 免费 | 可选 | **无 key 也可用**（MCP 匿名），配 key 提升额度 |
| `tavily` | Tavily | 免费 | 可选 | **无 key 也可用**（keyless 匿名），配 key 提升额度 |
| `keenable` | Keenable | 免费 | 可选 | **无 key 也可用**（MCP 匿名），配 key 提升额度 |
| `firecrawl` | Firecrawl | 免费 | 可选 | **无 key 也可用**（官方免 key 匿名额度），配 key 提升限额。注意：keyless 档按**出口 IP** 判定，VPN/代理出口会被 403 拒绝；插件会冷却 6 小时并说明原因（有 key 不受影响） |
| `parallel` | Parallel | 免费 | 可选 | **无 key 也可用**（官方 MCP 匿名额度），配 key 提升额度并支持精确时间过滤 |
| `zhipu` | 智谱搜索 | 付费（按次） | 否 | 需 `ZHIPU_API_KEY`；`search_std` ¥0.01/次、`search_pro` ¥0.03/次、搜狗/夸克 ¥0.05/次；支持 oneDay/oneWeek/oneMonth/oneYear 时间过滤 |
| `you` | You.com | 免费 | 可选 | **无 key 也可用**（官方免 key 档，每天 100 次），配 `YDC_API_KEY` 提升额度（旧名 `YOUCOM_API_KEY` 继续兼容） |
| `agy` | Antigravity CLI | 免费 | 是（需 CLI） | 需本机安装 [Antigravity](https://antigravity.google) 并登录，插件通过 `agy -p` 调用；免 key、免额度，默认在引擎列表里，没装 CLI 时自动跳过 |
| `perplexity` | Perplexity | 付费 | 否 | 需 `PERPLEXITY_API_KEY` |
| `serpbase` | SerpBase | 付费 | 否 | 需 `SERPBASE_API_KEY`（serpbase.dev，注册送 100 次免费额度） |
| `serper` | Serper.dev | 付费 | 是 | 需 `SERPER_API_KEY`（serper.dev，注册送 2,500 次免费额度）；`X-API-KEY` 鉴权，时间过滤走 Google `tbs` |
| `serply` | Serply | 付费 | 否 | 需 `SERPLY_API_KEY`（serply.io，新账户 30 天内 2,500 次免费额度）；Google 网页结果，按设置页语言本地化 |
| `google` | Google 自定义搜索 | 免费额度 | 否 | 需 `GOOGLE_CSE_API_KEY` 和 Programmable Search Engine ID（`googleCseId` / cx）；Google 官方 Custom Search JSON API，每天 100 次免费，按次计费超额；支持 `hl`、安全搜索和 `dateRestrict` 时间过滤 |
| `metaso` | 秘塔搜索 | 付费（点数） | 否 | 需 `METASO_API_KEY`（metaso.cn/api）；官方 AI 搜索 API，按点数计费（约 0.03 元/次，新用户有体验额度）；支持网页 / 文库 / 学术三种 `scope`，返回摘要和来源；不在默认回退顺序里，配 key 后显式选用 |
| `yandex` | Yandex 搜索 | 付费 | 否 | 需 `YANDEX_API_KEY` 和 `yandexFolderId`（AI Studio，按请求计费，需 billing account）；官方 Search API，`searchType` 支持 RU/TR/COM/KK/BE/UZ，响应为 Base64 XML；支持 day / 2 weeks / month 时间过滤；显式专用 |
| `yuanbao` | 腾讯元宝搜索 | 付费（有活动免费额度） | 否 | 需 `TENCENTCLOUD_WSA_APIKEY`（console.cloud.tencent.com/wsapi）；API key 网关，支持自然 / 权威 / 混合模式、站点限定、时间范围；活动页可领每日免费额度（限时）；显式专用 |
| `specstream` | SpecStream | 付费 | 否 | 需 `SPECSTREAM_API_KEY`（specstream.ai）；网页搜索结果（标题/链接/摘要/发布日期），单次最多 10 条；显式专用（不在默认回退链、Auto 路由或语言池里） |
| `tapline` | Tapline | 付费 | 否 | 需 `TAPLINE_API_KEY`（tapline.sh）；Brave 网页搜索结果（标题/链接/摘要/发布日期），单次最多 20 条，`freshness` 支持日/周/月/年与日期区间；显式专用（不在默认回退链、Auto 路由或语言池里） |
| `searchapi` | SearchApi | 付费 | 否 | 需 `SEARCHAPI_API_KEY`（searchapi.io）；Google 网页搜索结果（标题/链接/摘要/发布日期），单次最多 10 条，`hl`/`gl` 跟随 lang，`time_period` 支持日/周/月/年与起始日期；Google 的 `link_token` 跳转链会调免费的 Resolve API 还原成目标 URL，失败/未就绪时保留原链；显式专用（不在默认回退链、Auto 路由或语言池里） |
| `serpapi` | SerpApi | 免费额度 | 否 | 需 `SERPAPI_API_KEY`（serpapi.com）；Google 网页搜索结果（标题/链接/摘要/发布日期），每月 250 次免费、超出按次计费；单次请求 10 条（没有 `num` 参数，翻页是另一次计费请求），`hl`/`gl` 跟随 lang，`tbs` 支持日/周/月/年与起始日期；显式专用（不在默认回退链、Auto 路由或语言池里） |
| `aimlapi` | AI/ML API | 付费 | 否 | 需 `AIMLAPI_API_KEY`（aimlapi.com，与 AI/ML API 模型接口同一个 key）；调用 Toolbox 的 `web/search` 工具（`POST https://tools.aimlapi.com/v1/tools/run`），返回标题/链接/摘要/发布日期，单次最多 20 条；按次从 AI/ML API 余额扣费（每次附带 `max_cost_usd` 上限）；不支持时间过滤；排队中的任务会在同一主机上轮询结果；显式专用（不在默认回退链、Auto 路由或语言池里） |
| `deepseek-official` | DeepSeek 官方 | 付费 | 否 | 需 `DEEPSEEK_API_KEY`；走 Anthropic 兼容的 `web_search` 服务端工具，每次搜索是一整个模型轮次（慢、耗 token） |
| `deepseek-tools` | DeepSeek 原生搜索 API | 付费 | 否 | 需 `DEEPSEEK_API_KEY`（与上一档共用）；直接 `POST /v1/tools/search`，无模型参与，返回结构化 `results[]`（`title`/`url`/`summary`/`date`），同 query 实测 ~0.3s vs 上一档 ~5-6s；端点可通过 `deepseekToolsBaseUrl` 改成自定义网关（完整 URL 或 base；走 `/v1/search` 的网关请填完整 URL），key 可用 `deepseekToolsApiKey` 单独覆盖 |
| `doubao` | 火山引擎联网搜索（豆包搜索） | 免费额度 | 否 | 需 `DOUBAO_SEARCH_API_KEY`（联网搜索控制台开通，**每月 500 次免费**，超出按量付费）；中文时效内容强，支持时间/站点过滤，返回千字级摘要 |
| `zhihu_global` | 知乎全网搜索（开放平台 MCP） | 免费额度 | 否 | 需 `ZHIHU_API_KEY`；**每日 5,000 次试用额度**（试用结束需另行开通）；支持时间过滤（`publish_time`）；无 key 时自动跳过 |
| `zhihu_site` | 知乎站内搜索（开放平台 MCP） | 免费额度 | 否 | 需 `ZHIHU_API_KEY`；**每日 5,000 次试用额度**（与 `zhihu_global` 共享）；不支持时间过滤 |
| `baidu-html` | 百度网页（HTML） | 免费 | 是 | 中文网页结果最全的一档；连续请求 2–3 次容易触发验证码，触发后家族冷却 10 分钟。API 版百度见 `baidu`（千帆） |
| `so360` | 360 搜索 | 免费 | 是 | 中文网页；反爬最严，多数网络下直接返回验证码页，命中 `bot-wall` |
| `so360-baike` | 360 百科 | 免费 | 是 | `baike.so.com/search/`；提取 `baike.so.com/doc/*.html` 直链（自动去掉标题 `_360百科` 后缀），支持泛搜索百科词条 |
| `so360-image` | 360 图片 | 免费 | 是 | `image.so.com/j` JSON 通道（`sn=0` 首屏参数）；返回原图/缩略图直链与尺寸/大小/格式/来源站点元数据，结果 URL 按图片直链去重 |
| `so360-news` | 360 新闻 | 免费 | 是 | `news.so.com/ns`；从 `data-url` / 外部 `href` 取源站直链（排除 so.com 内部链接），标题取 `.g-txt-inner`、摘要取 `.summary` |
| `sogou` | 搜狗 | 免费 | 是 | 中文网页；`/link?url=…` 签名跳转链会解包成真实地址（一次 `redirect: manual`，不抓正文） |
| `wechat` | 微信文章（搜狗） | 免费 | 是 | 公众号文章；签名链**单次有效**，预取会跳反爬页，因此保留原链不解包 |
| `toutiao` | 今日头条 | 免费 | 是 | 走页面内嵌 JSON 的 `article_url`；聚合内容多，建议对结论做二次核对 |

- **默认引擎自动选**：`provider` 留空时按出口地区选一次——中国大陆出口用 `bing`（不依赖代理），其它地区用 `parallel`（免 key 的官方 MCP，官方文档命中率更高）；探测失败一律退回 `bing`。也可用 `DSH_FREE_SEARCH_DEFAULT=bing` 或 `=parallel` 指定，设置页选过引擎则以你的选择为准。
- **自动回退**：任何引擎失败（免费限流/反爬，付费缺 key/无效/网络错误）都会自动轮流尝试下一个引擎——先试其他已配 key 的付费引擎，再试免费引擎（Bing/AnySearch 等），并在结果中附带回退提示——搜索不会因引擎问题直接失败。
- **设置页有官网链接**：免费引擎显示"访问官网 →"，付费引擎显示"获取 API Key →"（新标签页打开）：
  - Exa：<https://dashboard.exa.ai/api-keys>
  - Tavily：<https://app.tavily.com/home>
  - Keenable：<https://keenable.ai/login>
  - Parallel：<https://platform.parallel.ai>
  - Brave：<https://api-dashboard.search.brave.com>（API 文档：<https://api-dashboard.search.brave.com/app/documentation>）
  - 智谱：<https://bigmodel.cn/apikey/platform>（API 文档：<https://docs.bigmodel.cn/cn/guide/tools/web-search>）
  - Perplexity：<https://www.perplexity.ai/settings/api>
  - SerpBase：<https://serpbase.dev>
  - Serply：<https://serply.io>（API 文档：<https://serply.io/docs>）
  - Outcrawl：<https://outcrawl.ai>（API 文档：<https://outcrawl.ai/docs>）
  - SpecStream：<https://specstream.ai/signup?src=dsh-free-search>（API 文档：<https://specstream.ai/agents.md>；`?src=dsh-free-search` 仅用于来源归因统计，不含任何返佣或推广分成）
  - Tapline：<https://tapline.sh>（API 文档：<https://api.tapline.sh/openapi.json>）
  - SearchApi：<https://www.searchapi.io>（API 文档：<https://www.searchapi.io/docs>）
  - SerpApi：<https://serpapi.com>（API 文档：<https://serpapi.com/search-api>）
  - AI/ML API：<https://aimlapi.com/app/keys>（Toolbox 文档：<https://docs.aimlapi.com/quickstart/toolbox>）
  - DeepSeek：<https://platform.deepseek.com/api_keys>
  - 豆包搜索（火山联网搜索）：<https://console.volcengine.com/search-infinity/web-search>
  - You.com：<https://you.com/platform/api-keys>

#### 可选扩展引擎（需安装）

以下 10 个需要 key 的引擎已移出核心，按需安装对应扩展包后才会出现在引擎列表和 MCP 中。未安装时核心仍保留全部 21 个免 key 引擎及其余 19 个内置引擎（共 40 个）。

| id | 扩展包 | 需要凭据 | 时间过滤 | 说明 |
|---|---|---|---|---|
| `brave` | `dsh-free-search-engine-brave` | `BRAVE_API_KEY` | 支持 | Brave 官方 Search API |
| `outcrawl` | `dsh-free-search-engine-outcrawl` | `OUTCRAWL_API_KEY` | 不支持 | Outcrawl 网页搜索 |
| `tinyfish` | `dsh-free-search-engine-tinyfish` | `TINYFISH_API_KEY` | 支持 | TinyFish 搜索 |
| `jina` | `dsh-free-search-engine-jina` | `JINA_API_KEY` | 不支持 | Jina Search |
| `baidu` | `dsh-free-search-engine-baidu` | `BAIDU_API_KEY` | 支持 | 百度千帆 AI 搜索 |
| `kimi` | `dsh-free-search-engine-kimi` | `MOONSHOT_API_KEY` | 不支持 | Kimi（Moonshot）搜索 |
| `aliyun` | `dsh-free-search-engine-aliyun` | `DASHSCOPE_API_KEY` | 不支持 | 阿里云百炼 EnhancedSearch |
| `openai` | `dsh-free-search-engine-openai` | `OPENAI_API_KEY` | 不支持 | OpenAI Responses `web_search`，按次计费，显式专用 |
| `gemini` | `dsh-free-search-engine-gemini` | `GEMINI_API_KEY`（兼容 `GOOGLE_API_KEY`） | 不支持 | Gemini Grounding with Google Search，按次计费，显式专用 |
| `claude` | `dsh-free-search-engine-claude` | `ANTHROPIC_API_KEY` | 不支持 | Claude 服务端 `web_search`，按次计费，显式专用 |

安装方式：

```sh
# 设置页「扩展」区也可以直接安装 / 卸载

# 核心 + 单个扩展
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-brave

# 核心 + 多个扩展
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-brave dsh-free-search-engine-baidu dsh-free-search-engine-kimi
```

升级说明：

- 1.3.0 起这 7 个引擎不再内置于核心；`openai`、`gemini`、`claude` 从 1.3.3 起也不再内置于核心，均需要安装对应扩展包。安装后模块会被自动发现并进入设置页引擎列表（带 `EXT` 标记）。
- **模型内置搜索扩展**：`openai` / `gemini` / `claude` 以 `explicitOnly: true` 扩展加载，即使安装也不进默认回退链、Auto 路由、语言池或自动 Multi，必须显式选择；按次计费提示仍保留。扩展协议支持非敏感的 `options`（`openaiModel` / `openaiBaseUrl` 等插件配置字段，以及 `MCP_OPENAI_MODEL` / `MCP_OPENAI_BASE_URL` 等 MCP 环境变量）和 `keyFallbacks`（Gemini 的 `GEMINI_API_KEY` → `GOOGLE_API_KEY`）。
- **后续搬引擎的升级迁移**：核心包内含 `lib/engine_migrations.json` 清单，1.3.3 已包含 `openai` / `gemini` / `claude` 三条 `movedIn: "1.3.3"` 条目。条目字段为 `engine`、`packageName`（必须是 `dsh-free-search-engine-*`）、`movedIn`（x.y.z）、`requiresKey`（凭据环境变量名数组）、`legacyConfigFields`（env→旧配置字段映射）。插件内升级会读取**新装核心包**里的清单；当升级跨过 `movedIn`、扩展尚未安装且用户已配置对应 key 时，自动在当前 profile 安装该扩展。搬引擎版本需先/同时发布扩展包，并保留旧凭据映射；通用迁移逻辑已在 1.3.2 先行发布。
- 兼容旧凭据配置字段：`BRAVE_API_KEY`→`braveApiKey`、`OUTCRAWL_API_KEY`→`outcrawlApiKey`、`TINYFISH_API_KEY`→`tinyfishApiKey`、`JINA_API_KEY`→`jinaApiKey`、`BAIDU_API_KEY`→`baiduApiKey`、`MOONSHOT_API_KEY`→`kimiApiKey`、`DASHSCOPE_API_KEY`→`aliyunApiKey`、`OPENAI_API_KEY`→`openaiApiKey`、`GEMINI_API_KEY`→`geminiApiKey`、`ANTHROPIC_API_KEY`→`claudeApiKey`；之前保存过 key 的用户无需重新填写。
- 独立 MCP server 同样支持这些扩展包，详见 [MCP 说明](./mcp.md)。

#### 引擎额度分层

「免费 / 付费」二分不足以决定**谁该进默认池**——真正的约束是额度模型：有没有免费量、有多少、用超了怎么算。按这个口径分五档（配置并发池时按这档选，能避免整池并发时额度翻倍）：

| 档位 | 引擎 | 超出后 |
|---|---|---|
| ① 无限免 key | `ddg` / `ddg-lite` / `bing` / `searxng` / `anysearch` | — |
| ② 匿名额度（不配 key 也能跑） | `exa` / `tavily` / `keenable` / `firecrawl` / `parallel` / `you`（每天 100 次） | 配 key 提额 |
| ③ 免费额度（需 key） | `zhihu_global` / `zhihu_site`（每日 5,000 次试用）、`doubao`（每月 500 次）、`baidu`（每日 50 次）、`aliyun`（新用户 200 次包）、`brave`（每月 $5 额度 ≈ 1,000 次）、`serpapi`（每月 250 次，显式专用） | 按量后付费 |
| ④ 付费升级（需 key 才有产出） | `serpbase`（注册送 100 次）/ `serply`（30 天 2,500 次）/ `outcrawl`（每月 1,000 credits）/ `specstream`（显式专用）/ `tapline`（显式专用）/ `searchapi`（显式专用）/ `aimlapi`（显式专用）/ `perplexity` / `deepseek-official` / `deepseek-tools` / `kimi` | 按量 / 按次 |
| ⑤ 按次计费（模型内置扩展，显式-only） | `openai` / `gemini` / `claude`（需安装扩展包） | 按 token + 每次搜索 |

选默认池的经验：**① 打底 + ③ 打主力**；② 可以进但要知道它在烧匿名额度；④ 只在你确实需要该源时显式选用；⑤ 永不入池。完整的逐引擎额度事实与默认池提案见 [docs/engine-quota-tiers.md](./engine-quota-tiers.md)。

#### 为什么免费引擎不需要 key？

- **AnySearch**：其 `v1/search` REST 接口提供匿名的公共搜索额度，无需注册或 API key。额度有限流（适合日常搜索），但作为免费引擎之一，与其他免费引擎互相回退，体验稳定。
- **Exa**：公开 MCP 端点（`mcp.exa.ai/mcp`）支持匿名调用，不配 key 也能用；配置 `EXA_API_KEY` 后可获得更高额度。
- **Tavily**：通过 `x-tavily-access-mode: keyless` 头走 keyless 匿名额度，不配 key 即可用；配置 `TAVILY_API_KEY` 后走账号档，额度更高、结果质量更稳定。
- **Keenable**：无 key 时走其公开 MCP 端点（`api.keenable.ai/mcp`）匿名调用；配置 `KEENABLE_API_KEY` 后走 REST API（`api.keenable.ai/v1/search`），额度更高、按组织限流。
- **Firecrawl**：其 `/v2/search` 端点**无需 key** 即可使用（官方文档明确说明，有匿名限流）；配置 `FIRECRAWL_API_KEY` 后可提高限额。支持 `tbs` 时间过滤（`qdr:h/d/w/m/y` 与自定义日期区间）。
- **You.com**：无 key 时走官方免 key 档（`api.you.com/v1/agents/search`），每天 100 次免费搜索，无需注册；配置 `YDC_API_KEY`（旧名 `YOUCOM_API_KEY` 继续兼容）后走官方 Search API（`ydc-index.io/v1/search`），额度更高。
