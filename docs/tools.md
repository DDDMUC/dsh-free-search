# 工具说明

#### 让 agent 测试所有引擎

对 agent 说"测试一下所有搜索引擎"，它会调用 `free_search_test` 工具，逐个测试并报告：

```
Search engine test:
- ddg: FAIL - DuckDuckGo is rate-limited right now (anti-bot challenge, usually temporary) - Bing works
- bing: OK (2 results, e.g. "DeepSeek Harness developer preview...")
- exa: FAIL - EXA_API_KEY not configured
```

#### 时间过滤（advanced_search）

让 agent 搜"最近一周的新闻"、"这个月的发布"、"最近 3 天的消息"、"7 月以来的更新"，它会调用 `advanced_search` 工具，带 `timeRange` 参数。该工具同样走统一回退链，且可显式指定 `engine`，返回结构同 `web_search`。

**timeRange 支持三种形式：**

| 形式 | 示例 | 含义 |
|---|---|---|
| 固定档 | `day` / `week` / `month` / `year` | 分别 = 1 / 7 / 30 / 365 天 |
| 自定义相对值 | `12h`、`3d`、`2mo`、`1y` | 最近 12 小时 / 3 天 / 2 个月 / 1 年 |
| 绝对日期 | `2026-07-01` | 该日期（含）之后发布的结果 |

**各引擎对 timeRange 的处理逻辑：**

| 引擎 | 参数 | 是否精确 | 说明 |
|---|---|---|---|
| Exa | `startPublishedDate` | ✅ 精确 | 自定义天数转成 ISO 日期（N 天前），绝对日期原样传入 |
| Keenable | `published_after` | ✅ 精确 | 相对值原样传（`12h/3d/2mo/1y`），绝对日期原样传 |
| Tavily | `time_range` | ⚠️ 近似 | 只认固定档，自定义天数自动映射到最近似档位 |
| Firecrawl | `tbs` | ⚠️ 近似 | 固定档映射到 `qdr:d/w/m/y`；绝对日期用 `cdr:1,cd_min:M/D/YYYY`（精确） |
| Parallel | `source_policy.after_date`（有 key 时精确）；无 key 走 MCP，无日期参数，改为把窗口写进 objective 作为新鲜度提示（软过滤） | ✅ 精确 / ⚠️ 软过滤 | 自定义天数转成 ISO 日期（N 天前），绝对日期原样传入 |
| SearXNG | `time_range` | ⚠️ 近似 | 同上 |
| DuckDuckGo / Lite | `df` | ⚠️ 近似 | 同上 |
| Bing / AnySearch | — | ❌ 忽略 | 无对应参数 |
| DeepSeek 原生搜索（`deepseek-tools`） | query 语法 `after:` | ✅ 精确 | 端点无独立时间字段，改为把 `after:YYYY-MM-DD` 拼进 query；相对天数按 N 天前折算 |

**"最近似档位"映射规则**：`≤2 天 → day`，`≤14 天 → week`，`≤90 天 → month`，否则 `year`。例如 `3d` 在 Tavily 上按 `day` 处理，`2mo` 按 `month` 处理。

**引擎链优先级**：当带 timeRange 搜索时，支持时间过滤的引擎（tavily / exa / keenable / firecrawl / parallel / searxng / ddg / ddg-lite / deepseek-tools）会排到引擎链前面，确保过滤真正生效——即使首选引擎是 bing（不支持过滤），也会先尝试支持过滤的引擎。

示例对话：*"帮我搜最近 3 天关于 DSH 的新闻"* → agent 调用 `advanced_search`，`timeRange: "3d"`。

#### 多源并发合并搜索（multi_search）

当需要对重要问题做**多源交叉验证**、避免单一引擎偏差或单源死锁时，可以让 agent 调用 `multi_search` 工具：

- **并发请求**：默认按查询语言并发**对应语言池的全部**引擎（不再是前 3 个；或显式传入 `engines` 列表），各引擎独立解析 API Key 与容错（缺 key 引擎自动跳过，不阻断其他引擎）。
- **三档强度**（设置页单选按钮，选完即写入配置）：

  | 档位 | 并发上限 | 目标成功源数 |
  |---|---|---|
  | `Fast · 1/1` | 1 | 1 |
  | `Balanced · 3/1` | 3 | 1 |
  | `Deep · 6/2` | 6 | 2 |

  手填下面的数字即为「自定义」，不会有档位按钮处于选中态。
- **并发上限**（`multiMaxEngines`，默认 `0` = **不限**，跑完整语言池）：这是**天花板**，不是下限——实际并发数取「上限」与「凭据合格引擎数」的较小值；凭据判定在截断**之前**完成，缺 key 的引擎不会白占名额（所以 3 个可用引擎 + 上限 6 仍然全部跑）。
- **目标成功源数**（`multiMinSources`，默认 `1`）：**不是硬下限**。只用来触发补跑——已返回源数不足时，按域名轮转顺序**串行补跑**剩余的合格引擎；补跑跑完或时间到就返回已有结果（拿不满不报错）。
- **总预算**：默认 30 秒；可用 `searchBudgetMs` 显式配置（1000–120000 毫秒），或设为 `0` 按 `searchProfile` 取默认（`fast` 8 秒、`balanced` 15 秒、`deep` / `off` 30 秒）。串行回退链与 multi 并发/补跑共用同一个 deadline，到点用取消信号中止剩余引擎并返回**已经拿到的结果**或明确超时错误，不会因为某个慢引擎把整次搜索拖死。
- **去重与合并**：按规范化 URL 去重（去掉结尾斜杠与已审计的 tracking 参数），多引擎共同命中的条目优先置顶并附带 `seenIn` 命中来源清单（如 `[seen in: bing, exa]`）；**同站判定用 eTLD+1**——`a.example.co.uk` 与 `b.example.co.uk` 视为同一站点，域外多样性轮转在**站点**粒度上做，不会被多个子域刷屏。
- **不可信边界与清洗**：严格遵守 `<untrusted-web-content>` 数据边界，正文 snippet 统一清洗。
- ⚠️ 注：多源并发会消耗更多 API 配额，建议在需要多角度核验时按需使用。

#### 输出契约（meta.uncertainty / 质量 / 可观测）

`advanced_search` 与 `multi_search` 的输出多了可选 `meta` 字段，用来告诉 agent「这次结果有多可信、走了哪条路」，不影响原有 `provider` / `content` / `sources`：

```json
{ "provider": "multi", "sources": [ ... ],
  "meta": {
    "uncertainty": { "level": "medium", "notes": ["只有 2 个来源"] },
    "quality": { "level": "high", "reasons": [] },
    "engineUsed": "bing",
    "latencyMs": 420,
    "degraded": false,
    "fallbackChain": ["bing"],
    "failureReason": "…",
    "resultCount": 2
  } }
```

- `uncertainty`：`level`（`high` / `medium` / `low`）+ `notes`，按来源数量、同站、时间过滤无日期、聚合站、引擎失败等启发式判定；渲染文本在非 `high` 时追加 `Confidence: …`。
- `quality`：结果质量门控（`high` / `medium` / `low` + `reasons`）。空结果、查询词覆盖率过低（`low-relevance`）、高度重复（`duplicate`）、全部命中明显垃圾域名（`spam`）会判为低置信；阈值保守，避免误杀。
- **低置信结果**：还有候选引擎且 `fallbackOn` 允许 `invalid-response` 时，当前引擎结果不返回，继续尝试下一个候选；全部候选都低置信时仍返回已拿到的结果，但附 `Note: low-confidence results (...)`，且**不写缓存**。命中缓存的旧结果也会带 `quality`。
- `engineUsed` / `latencyMs` / `degraded` / `fallbackChain` / `failureReason` / `resultCount`：统一观测字段；`degraded` 表示发生过回退、跳过、低置信或失败重试。宿主 `web_search` 的返回结构固定，这些信息只影响内部回退与活动面板（引擎记录带可选 `lowConfidence`），不改宿主 schema。

这是小步扩展：只新增字段，旧解析不受影响。
#### 抓取网页内容（web_fetch）

搜索到 URL 后，可以让 agent **读取网页全文**（如"打开第一个链接看看内容"）。`web_fetch` 工具已启用（官方 `dsh-web-fetch-http` provider）：

- 自动跟随重定向、解码正文（HTML 转文本）
- 支持超时和大小限制
- ⚠️ 注意：`web_fetch` 默认拒绝回环、私网、链路本地和云元数据地址。若使用 Clash / mihomo TUN 的 fake-ip DNS，请把对应网段（常见 `198.18.0.0/15`）加入设置页的「额外允许的网段」，否则所有被代理域名都会被判成私网而抓取失败；只放行 fake-ip 网段，不要放行 RFC1918；IPv6 fake-ip 常用 ULA（如 `fdfe:dcba:9876::/64`），需要显式加入才会放行。

**Parallel 兜底（DSH 插件默认 `ask` 每次询问；可设为 `off` 关闭，不会自动发送）**。在抓取设置里可以选择四种模式：

- `ask`（每次询问）：仅当直连、浏览器和已配置的服务都失败，且当前模型步骤有 `ask_user_question` 工具时，插件会在失败的 `web_fetch` 结果后附加一条提示，让模型先询问用户是否允许把这个 URL 发给 Parallel。只有用户明确选择“允许”后，模型才能调用 `parallel_fetch`；授权只对当前会话的这个 URL 生效。用户拒绝、跳过、超时、提问失败或 `ask_user_question` 不可用时不会发送，也不会重复询问同一 URL。
- `keyless`：仅当直连、浏览器和已配置的服务都失败时，使用此抓取链的 `web_fetch`、`research` 和 `scholar_fulltext` 自动把原始网址发给 `https://mcp.parallel.ai/mcp` 读取全文（含 PDF）。
- `keyed`：同上，但使用 `PARALLEL_API_KEY`，可能产生费用。

所有模式都跳过带查询参数、命中域名黑名单或返回 HTTP 401/407 的网址，并移除 `#` 片段；已有 HTML 但正文不足 300 字符时，可以用本地浏览器再试，仍然过短则保留原 HTML。DSH 插件默认是 `ask`，未经用户同意不会把任何 URL 发给 Parallel（可切换为 `off` 彻底关闭）。开启自动模式前请确认网址路径不含敏感信息；免 key 模式遇到限流也不会使用已保存的 key。插件尊重引擎启用列表和仅免 key / 仅用 key 的限制。独立 stdio 服务没有交互式回答者，用 `MCP_PARALLEL_FETCH` 设置 `off` / `keyless` / `keyed`，默认 `off`，付费模式读取 `PARALLEL_API_KEY`。

#### 平台搜索（platform_search）

让 agent 搜特定平台，如"在 GitHub 上搜 deepseek harness"、"看看 B站有什么相关视频"、"V2EX 上关于 dsh 的讨论"。`platform_search` 工具支持：

| 平台 | 用途 |
|---|---|
| `github` | GitHub 仓库搜索（API，免费无 key） |
| `v2ex` | V2EX 热门/相关主题 |
| `bilibili` | B站视频/内容搜索（公开接口） |
| `reddit` | Reddit 帖子/讨论搜索（公开 JSON API；部分网络环境可能被 Reddit 反爬拦截） |
| `hn` | Hacker News 技术社区讨论（Algolia 官方 API） |
| `stackoverflow` | Stack Overflow 技术问答（Stack Exchange 官方公开 API） |
| `wikipedia` | 维基百科词条（子域跟随 `lang`：zh → zh.wikipedia.org、ja → ja.wikipedia.org；不支持的语言回落 en.wikipedia.org） |
| `npm` | npm 包搜索（registry 官方 API） |
| `youtube` | YouTube 视频搜索（抓 results 页 `ytInitialData`，免 key） |
| `vimeo` | Vimeo 视频搜索（抓搜索页内嵌数据；抓不到时退回网页搜索 `site:vimeo.com`，免 key） |

公开 API 或免 key 抓取，零外部依赖、无需任何 key。`youtube` / `vimeo` 需要先在设置页「平台搜索」里勾选启用。

#### 视频搜索（video_search）

让 agent 找视频："找几个关于 X 的视频"、"有没有 Y 的教学视频"。`video_search` 跨站搜索：

| 源 | 说明 |
|---|---|
| `bing` | Bing Videos（抓 `bing.com/videos/search` 的 `vrhm` 元数据，免 key） |
| `ddg` | DuckDuckGo Videos（vqd + `v.js`，免 key） |

默认两个源都试、失败互相回退，返回 `url / title / snippet`（来源站点、时长等）。**免 key 抓取，对方改版可能失效**；要按站点搜（YouTube / Vimeo / B站）请用 `platform_search`。

#### 图片搜索（image_search）

`image_search` 统一调度图片搜索引擎，支持以图搜图、局部框选和以文搜图。`engine` 参数可选 `auto`（默认）/ `deepseek-image` / `baidu-shitu` / `tracemoe`：

| 引擎 | 类型 | 能力 | 说明 |
|---|---|---|---|
| `deepseek-image` | 有 key（按次计费） | 以文搜图、以图搜图、`region` 局部框选、`need_content`、文字 `query` 辅助 | DeepSeek Search API（`POST https://api.deepseek.com/v1/tools/search`），用 `DEEPSEEK_TOOLS_API_KEY` 或 `DEEPSEEK_API_KEY`；5 元 / 1000 次成功请求（文本与图片同价，无结果/失败不计费，`count` 不影响价格），QPS 100 |
| `baidu-shitu` | 免 key | 仅以图搜图（`image` 可为 URL / 本地文件 / base64） | 百度识图（graph.baidu.com）。`auto` 在没有 DeepSeek key（或 DeepSeek 返回 401/402/429）且是纯以图搜图时自动用它兜底；图片会被上传到百度；返回「图片来源（同源）」与「相似图片」；没有文字辅助、局部框选、摘要与质量分 |
| `tracemoe` | 免 key，显式专用 | 仅以图搜图，只认动漫截图 | trace.moe（`api.trace.moe`）。`auto` 永远不会选它，必须显式 `engine=tracemoe`；返回动画条目（AniList 链接）、集数、时间点、相似度与预览帧/预览视频；同动画同集只留最相似一条；免费配额按 IP 计（约 100 次/天） |

- **参数**：`engine`（默认 `auto`）、`image`（http(s) 图片地址、本地图片文件路径、`data:image/...` 或纯 base64）、`query`（搜索文本）、`region`（只搜图片中的一块区域，相对坐标 0–1：`{x_min, y_min, x_max, y_max}`，缺省 0/0/1/1）、`count`（1–50，默认 10）、`need_content`（同时返回来源页的图文内容，默认关）。
- **auto 规则**：有图且没有 `region` / `need_content` 时，有 DeepSeek key 先用 DeepSeek，鉴权/额度失败（401/402/429）自动改走百度识图并在结果里附注；没有 key 直接走百度识图。只有 `query`（以文搜图）或带 `region` / `need_content` 时必须 DeepSeek，没 key 会明确报错说明需要哪个 key（不会悄悄丢掉这些参数）。
- **显式 engine**：按该引擎能力校验参数（例如 `baidu-shitu` 只接受 `image`，`region`/`need_content` 只有 `deepseek-image` 支持），不做跨引擎回退；`baidu-shitu` / `tracemoe` 会忽略文字 `query` 辅助并在结果里附注。
- **返回**：来源页 `url / title / snippet`，图片字段 `imageUrl / thumbnailUrl / imageOriginUrl / imageAlt`，以及存在时的 `score / authority / site / publishedAt` 与图文 `content`；结果包在 `<untrusted-web-content>` 内。
- **图片限制（本地/ base64 先校验）**：JPEG / PNG / GIF（取首帧）/ WebP；解码后 ≤ 32 MiB；单边 10–8192 像素；URL ≤ 8192 字符且不能带账号密码。
- **活动面板**：每次调用记一条 `mode: "image"` 的记录，引擎栏显示实际使用的引擎（`deepseek-image` / `baidu-shitu` / `tracemoe`）。
- **工具箱**：`toolbox: true` 时收在 `extra_search` 的 `image` 模式下。

#### 一次调用完成研究（research）

`research` 让 agent 一次调用拿到带出处的证据包：多引擎并发搜索 → 候选重排 → 分层抓取正文 → 段落选窗 → Markdown 简报。适合"需要多源核验的问题"，可替代 agent 自己串联 `web_search` + `web_fetch`。

- **参数**：`question`（问题原文）、`depth`（抓取正文的篇数，1–5，默认 3；自动取整并夹到该区间）。
- **输出**：`sources` 检索结果、`documents` 抓到的正文（每条含 `kind`、`text_origin`、`tier`、`published`、`fetched_at`、`engine_hits` 等字段）、`notes` 执行注记、`estimatedTokens` 粗估 token。
- **共享预算**：全阶段共用 90 秒截止（`DEADLINE_MS`）与 12 次搜索调用上限（`SEARCH_REQUESTS_MAX`）；到点取消在途请求、排队任务不再启动，并返回已拿到的部分结果，在 `notes` 里记 `deadline_hit` 或 `budget_exhausted`。
- **降级**：重排、嵌入、决策模型任一失败即静默回退规则路径，不影响返回结果；抓取失败时退化为只用检索摘要（`snippets only`）。
- **不可信边界**：返回的简报包在 `<untrusted-web-content>` 内。

无 key 时的降级行为（**基本路径仍可用，不会因缺 key 中断**）：

| 未配置的 key | 影响 |
|---|---|
| `SILICONFLOW_RERANK_API_KEY` | 跳过候选重排与段落模型打分，改用轻筛排序；抓取前语义簇标记也跳过。`notes` 记录降级路径 |
| `DECISION_MODEL_API_KEY` / `DECISION_MODEL_URL` | 决策模型整体关闭（`decide()` 直接返回 null），意图判定、充分性闸门、改写挑选全部走规则版。两者需**同时**配置才生效 |
| `EXA_API_KEY` / `FIRECRAWL_API_KEY` / `CRAWL4AI_API_KEY` | 分层抓取自动跳过对应层，其余层照常 |

> 决策模型端点默认**关闭**（`DECISION_MODEL_URL` 默认为空串）：不配置就不会外呼第三方端点。需要时自行指定 `DECISION_MODEL_URL`。

#### 检索正文缓存（cache_search）

`cache_search` 全文检索 `research` 与 `web_fetch` 抓过的正文，用来"回头看之前查到什么"，不必重新抓取。

- **参数**：`query`（检索词）、`limit`（返回条数上限，默认 8，最大 20）。
- **返回**：`url` / `title` / `excerpt` / `fetched_at`，同样包在 `<untrusted-web-content>` 内。
- **写入来源**：`research` 抓取的正文、MCP research 的正文，以及 DSH / MCP 的 `web_fetch` 成功抓取且正文不少于 300 字的页面都会 best-effort 写入同一个缓存（同时按请求 URL 和最终 URL 记录）。失败、空正文、过短页面不写入；缓存写失败不影响抓取。
- **`web_fetch` 短 TTL 读缓存（默认关闭）**：设置页抓取选项 `fetchCacheTtl`（分钟，0–5，默认 0 = 关闭；MCP 用 `MCP_FETCH_CACHE_TTL_MIN`）打开后，`web_fetch` 会在联网前查同一份缓存：仅对 `http(s)`、**无查询串**、无内嵌账号密码的普通页面，且缓存未超过该 TTL（最多 5 分钟）时直接复用正文，返回结果带 `cached: true`（MCP 文本 `Status: 200 (cached)`）。带查询串、需要凭据、失败或过短的页面不会命中；关闭时 `web_fetch` 始终实时抓取。由于上限 5 分钟短于 `research` 的新鲜度窗口，不会绕过 `research` 自身的重新抓取判断。写入结果也可被 `research` 复用或被 `cache_search` 检索。
- **存储位置与清理**：默认写入 `~/.cache/dsh-free-search/research.db`，可用环境变量 `RESEARCH_CACHE_DIR` 换成别的目录（指向备份盘、或想随项目走时用）。**清理方式**：删除该目录即可，没有后台任务残留、没有注册表项。缓存 7 天后过期，查询时惰性清理，过期行不占检索结果。
- **`node:sqlite` 不可用时降级**：无法加载 `node:sqlite` 时缓存整体禁用（no-op）——`research` 正常运行，`cache_search` 返回空数组，插件不会因此报错。`node:sqlite` 自 v22.13.0 / v23.4.0 起免 flag；22.5–22.12 需以 `--experimental-sqlite` 启动，否则同样走 no-op。

#### 右栏额度面板（额度）

全局设置页新增顶级「额度」页签（右侧栏 Free Search 面板同款页签也可查看），只读查询已配置 Key 的引擎额度/余额接口：**SerpApi、SearchApi、SerpBase、Tavily、Firecrawl、You.com、Linkup**。面板显示剩余/上限、已用量、重置时间、方案与补充说明，每张卡片可直接填写并保存 Key（输入框不透出已有 Key），左侧显示成本标签、右侧提供控制台链接；查询失败显示错误。只在打开页签时查询一次，也可点「刷新额度」强制重查；服务端缓存 5 分钟，换 Key 自动失效。接口只读，不消耗搜索次数（SerpApi / SerpBase 官方明确免费；其余以平台说明为准），保存 Key 走凭据中心，Key 不会出现在界面或返回数据中。

#### 本地文件搜索（file_search）

`file_search` 在当前机器的本地目录里只读搜索文本文件，用来查项目代码、笔记或文档，不联网、不上传任何内容。

- **参数**：`query`（必填，关键词或正则）、`path`（目录或单个文件，默认当前工作目录，支持 `~`）、`glob`（文件名过滤，如 `*.md` 或 `**/*.ts`）、`regex`（把 query 当 JavaScript 正则，默认 false）、`caseSensitive`（区分大小写，默认 false）、`maxResults`（最多返回条数，1–50，默认 10）、`contextLines`（每条匹配附带的上下文行数，0–5，默认 1）。
- **返回**：相对路径、行号、匹配行文本及可选上下文；结果包在 `<untrusted-web-content>` 内，按不可信内容处理。
- **安全边界**：只读、仅遍历本地文件系统；自动跳过隐藏文件和隐藏目录、`node_modules` / `.git` / 常见构建产物目录、敏感凭据文件（`.env*`、`credentials.*`、`secrets.*`、`*.pem` / `*.key` 等）、二进制文件和超过 1 MB 的文件；单个文件直接指定时同样应用敏感文件检查；符号链接不跟随；最多扫描 10000 个文件后返回已收集结果并标记 truncated。搜索内容不会离开本机。

#### 工具箱模式（extra_search）

打开 `toolbox: true`（或在设置页「提示词管理 → 工具」勾选「合并为 extra_search 工具箱」）后，长尾工具不再各自向模型声明 schema，而是收进一个 `extra_search({ mode, args })` 工具：模型按 mode 选工具、把参数放进 `args`，调用由被映射工具自己的定义执行（execute / render / finalizeContent 原样复用，行为与独立工具一致）。`advanced_search` 不受影响，仍是独立工具；`deep_research`（装了深度研究扩展才注册）也不收进来。

- **mode 列表**（wire 顺序）：`weather`、`video`、`domain`、`multi`、`image`、`research`、`cache`、`file`、`platform`、`diagnose`、`paper`、`citations`，分别对应 weather、video_search、domain_search、multi_search、image_search、research、cache_search、file_search、platform_search、free_search_test、scholar_fulltext、scholar_citations。
- **参数校验**：`args` 先按被映射工具的 schema 校验（含未知键检查），不通过时把该 schema 一并返回，方便模型重试。
- **与 disabledTools 的互动**：被关掉的工具对应的 mode 从 enum 里消失；全部关掉时 `extra_search` 也不注册。
- **提示词**：工具段不再列出被收进来的工具，改为 `extra_search` 一行；「搜索与抓取」约束里的 research 一句改指向 `extra_search` 的 research 模式。
- **volatile**：`toolbox` 是 volatile 字段，设置页保存后通过 `settings/document-updated` 触发各工具重新注册，长尾工具在顶层与 `extra_search` 之间即时切换，无需重启插件。

### 本地引擎切换工具（tools/）

`tools/` 目录附带了一个本地切换小工具（零依赖）：

- **`启动搜索引擎切换器.cmd`**（Windows）——双击启动本地 Node 服务（`http://127.0.0.1:4789`）并自动打开浏览器选择页面
- **`switch-engine.html`** —— 选择页面：显示当前引擎，点选新引擎，一键写入配置
- **`server.mjs`** —— 本地服务，负责读写 `~/.dsh/profiles/web/cordis.patch.yml`
- **`switch-engine.ps1`** —— 无界面命令行版：`powershell -File tools/switch-engine.ps1 -Engine bing`

切换后重启 `dsh web` 生效。
