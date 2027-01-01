# 设置、配置与抓取

### 注入的系统提示词分四段

设置页第七段「提示词」管理本插件注册的系统提示词，分成四段：状态、工具、约束、结果展示。每段都有自己的翻页器，页 1 是内置英文、页 2 是内置中文、页 3 是内置俄语，都按当前配置实时生成，不入盘，不能删也不能改；页 4 起是你自己加的页。发送时每段取你当前停的那一页，拼起来就是注入内容；四段都空则整段不注入。

alt="提示词四段：状态 / 工具 / 约束 / 结果展示"
▲ 提示词四段：状态 / 工具 / 约束 / 结果展示；页 2 是内置中文页，工具行只读

「工具」那一段是每个工具一行：前面的勾选框决定这个工具给不给模型，后面的框里是写给模型的那句话，只读，跟插件更新走，不能改。这一段的右上角有中英切换，一下切换全部工具；工具列表最上面是一个「全选」勾选框，勾上就是全部交给模型，取消就是全部不交，只勾一部分时它显示为半选。取消勾选的工具不再交给模型，工具说明也一并从请求里去掉，那一段里也不会再列出它。想加自己的要求，写在「约束」那一段的自定义页里。

### 分区链接契约（与 dsh-url-router 对接）

规则见 `dsh-url-router/docs/panel-sections.md`（数量不限，当前 7 段：engines / fallback / pools / behavior / fetch / performance / prompt）：

- 页面根发布**恰好一个** `data-dsh-panel-section="<id>"` = 读者正在看的那一节（跟着滚动走，不做“到底=最后一节”的猜测）
- 每个分区容器带 `data-dsh-section="<id>"`（滚动目标）
- 侧栏每项是 `<a data-dsh-section="<id>" href="#/panel/plugins/dsh-free-search/<id>">`
- 本插件**不写 URL**：`location.hash` / `history.pushState` / `replaceState` 一律不碰，地址栏唯一写者是 dsh-url-router；地址栏里出现本页分区链接时（`hashchange`）插件负责把它滚进视野

加新分区只需三步：容器加 `data-dsh-section="<新id>"`、`NAV_ITEMS` 加一条（侧栏锚点自动生成，href 由 `item.id` 拼）、`assert-rail-section` 的 id 列表加一项。

### 使用

#### 网页设置（推荐）

安装后打开配置页（DSH 0.2.1-rc.2+）：

- 左侧 **插件** 页 → **已安装** 分组 → `free-search` → 点击组件行 `web-search-free`（行内"配置"入口）

配置页提供：

- **Search engine**：下拉框切换引擎，保存即生效
- **API keys**：为 Exa / Tavily / Keenable / Firecrawl / Parallel / Perplexity / DeepSeek / SerpBase / Serply / Outcrawl / SpecStream / Tapline / SearchApi / SerpApi / Google CSE / Metaso / Yandex / Yuanbao / You.com 填写 key（密码框，保存后只显示"已配置"；Exa / Tavily / Keenable / Firecrawl / Parallel / You.com 不填也可免 key 使用）
  - **推荐**：付费引擎 key 建议写入 harness 凭据中心 `~/.dsh/.credentials.yaml`（如 `DEEPSEEK_API_KEY: sk-...`，与官方 LLM provider 一致，一处管理所有 key）。插件读取优先级：凭据中心 > 设置页 > 环境变量，设置页填的 key 仅作为遗留兼容。
- **Test engine**：直测当前引擎可用性（不走回退链，付费引擎无 key 会明确报错）
- **Use Bing default**：把当前搜索引擎切回稳定的免费 Bing；`Discard` 只撤销尚未保存的编辑
- **Platform search**：勾选启用 GitHub / V2EX / Bilibili / Reddit / Hacker News / Stack Overflow / 维基百科 / npm / YouTube / Vimeo / 掘金 / 豆瓣 / Qiita / X (Twitter) 平台搜索（`platform_search` 工具按此过滤）
- **界面语言 / Interface language**：选择「跟随应用 / Follow app」、English 或中文。默认（`uiLang` 未设置、空字符串或 `auto`）实时跟随 DSH 当前界面语言；已有 `en` / `zh` 设置继续固定语言。卡片预览不丢失未保存编辑，保存后侧栏、插件摘要和斜杠命令文案使用该设置，撤销则恢复已保存值。界面文案只有中英两套（其它语言回落英文），标题保留已有多语言翻译。旧宿主没有 locale 服务时回落浏览器语言，再回落英文；服务稍后可用时自动接入。不会修改搜索 `lang`、Bing 市场、provider 或提示词语言。

<table align="center" style="border: none; border-collapse: collapse;">
  <tr style="border: none;">
    <td align="center" width="50%" style="border: none; padding: 6px;">
      <a href="https://raw.githubusercontent.com/DDDMUC/dsh-free-search/master/assets/ui-engines.png">
        <img src="https://raw.githubusercontent.com/DDDMUC/dsh-free-search/master/assets/ui-engines.png" alt="引擎与白名单" width="100%" />
      </a>
      <br>
      <sub>▲ <b>引擎与白名单</b>（绿色 FREE / 橙色 API KEY 徽章）</sub>
    </td>
    <td align="center" width="50%" style="border: none; padding: 6px;">
      <a href="https://raw.githubusercontent.com/DDDMUC/dsh-free-search/master/assets/ui-apikeys.png">
        <img src="https://raw.githubusercontent.com/DDDMUC/dsh-free-search/master/assets/ui-apikeys.png" alt="回退优先级与 API key" width="100%" />
      </a>
      <br>
      <sub>▲ <b>回退优先级与 API key</b>（逐引擎填写，已配置会脱敏）</sub>
    </td>
  </tr>
</table>

#### 聊天框切换引擎（/free-search-engine）

不用进设置页也能切换引擎：在聊天框输入 `/free-search-engine`，**弹出引擎选择窗口**（和 `/model` 选模型一样的交互），点选即切换，当前引擎会标记出来。等效于设置页切换 + 保存，且界面语言跟随设置页（中文/英文）。

命令只改首选引擎配置，搜索仍走 `web_search` + 统一回退链：即使首选引擎挂了也会自动换其他引擎，永不直接失败。系统提示词同步刷新。

#### 引擎开关、回退优先级与 Multi 模式

设置页有这些块（都会保存进条目 config）：

- **全局启用的搜索引擎（n/m）**：`n` 是已勾选数量、`m` 是当前版本引擎总数（不含 Auto / Multi），标题会随勾选实时变化。这就是启用白名单本身，勾选即启用、取消即禁用；未启用的引擎会从普通 `web_search` 回退链、Auto 智能路由、`advanced_search`、`multi_search` 和引擎测试中**全局排除**。引擎按凭据档位分组（免 KEY / 选 KEY / 需 KEY / 模型内置 / 生成摘要 / 网页抓取），外部扩展并入对应档位，只保留 `EXT` 角标，不再单独分组。至少要保留一个引擎，新版本新增的引擎默认不启用。
- **按次计费引擎入池（#152）**：语言池默认只接受普通引擎，按次计费的 10 个引擎（OpenAI / Gemini / Claude / Metaso / Yandex / Yuanbao / SpecStream / Tapline / SearchApi / SerpApi）既不出现也不生效。设置页可切三档：`off`（默认，保持现状）/ `auto`（只允许 Auto 路由使用，每次最多挑一个、计费一次）/ `multi`（Auto 与 Multi 都允许，Multi 会并发整池，每次搜索每个引擎各计费一次）。非 `off` 档会显示按次计费提示。
- **全局回退优先级**：用 ↑↓ 调整先后顺序，下方的下拉框可以把**任意引擎**（含 HTML 家族和按次计费的 OpenAI / Gemini / Claude / Metaso / Yandex / Yuanbao / SpecStream / Tapline / SearchApi / SerpApi）加进链里，每行右侧的 − 可以移出（至少保留一个）。已保存的顺序就是权威链，删掉的引擎不会被默认链自动补回。首选引擎仍先尝试；Auto 保留"语言/时间"路由规则，但自定义后同一分组内及后续回退按此顺序。被禁用的引擎保留在列表里（标记「已禁用」）但不执行；「恢复默认顺序」一键还原。
- **中文查询池（zhPool）/ 英文查询池（enPool）**：Auto 路由的起始组，也是 Multi 模式的并发池。按查询语言自动二选一（检测到中日韩文字走中文池，其余走英文池）；两池都可用 ↑↓ 排序、下拉添加引擎、「−」移除（**每池最低 2 个引擎，无上限**）。默认中文池 `bing / baidu / aliyun / anysearch`，默认英文池 `bing / exa / tavily`；禁用/冷却/缺 key 的引擎运行时自动跳过。
- **搜索引擎下拉里的 `Multi Search`**：选中后 `web_search` 会并发查询**查询语言对应池的全部**已启用引擎（不再是前 3 个），URL 去重合并、跨源命中的结果排前面。注意整池并发会成倍消耗额度（池里含按额度计费引擎时尤其注意）；Multi 失败时会自动退回普通单引擎回退链并在结果里注明。

#### 失败分类与引擎冷却（Failure-aware fallback）

回退链不再把所有失败一视同仁，而是先给失败分类（issue #36）：

- **`quota`（额度/预算耗尽，HTTP 402 / `NO_MORE_CREDITS` / SerpBase 免费额度用尽）**：立即切换，并把该引擎**在本进程内冷却**——后续搜索不再尝试它，避免反复撞墙；
- **`auth`（401/403、key 无效或未配置）**：同上，冷却到本会话结束（改好 key 重载插件即恢复）；
- **`bot-wall`（如 DDG 反爬挑战）**：冷却一小段（默认 60s）后再自动放回链中；
- **`transient`（超时 / 5xx / 网络 / 429 限流）**：**同一引擎重试一次**再回退，避免一次抖动就丢掉好引擎；
- **`invalid-response`（解析失败 / 结构变化 / 返回 0 结果）**：照常回退，但归类为插件侧问题，不冷却引擎。

回退结果的 `Note:` 现在会给出具体类别，例如 `Note: exa is out of quota, using doubao.`、`Note: perplexity is misconfigured (API key rejected), using doubao.`、`Note: bing failed (transient), using doubao.`。`free_search_test` 也会为每个失败引擎附上类别（`failureClass`）。

冷却只作用于本进程（重载插件或重启即清空），且**对配置的首选引擎同样适用**：若它正在冷却，本轮会跳过并回退，结果里注明 `is cooling down`；冷却中的引擎一旦成功即自动解冻。

`fallbackOn` 控制哪些失败类别**允许**触发回退：默认勾选全部六类，即当前的「搜索永不直接失败」；取消某类后，遇到该类失败会**停下并把该引擎的错误报出**，不再换引擎（例如去掉 `invalid-response`：首选引擎返回空/解析失败时直接报错，而不是静默退回低质引擎）。设为空数组 `[]` 则任何失败都立即中止。注意**缺 key、被禁用、不支持时间过滤不算失败**，无论怎样都照常换引擎。设置页有对应勾选框，也可在 config 写 `fallbackOn: [quota, auth, bot-wall, transient, invalid-response, unknown]`。

#### 安全搜索（safeSearch）

`safeSearch` 控制内置来源是否额外套一层安全过滤，默认 `off`（不加参数，保持引擎自身默认行为）：

| 值 | 含义 |
|---|---|
| `off`（默认） | 不加过滤参数，保持引擎默认行为 |
| `moderate` | 过滤成人内容 |
| `strict` | 最严格过滤 |

作用于 **Bing**（`adlt`）、**DuckDuckGo HTML**（`adlt`）、**DuckDuckGo Lite**（`adlt`）；其它引擎没有对应参数，不受影响。设置页有下拉框，也可直接在 config 里写 `safeSearch: moderate`。

#### fetch provider 接管（与其它 fetch 插件冲突）

插件运行时会尝试接管 `web.fetchProvider`：

- 未设置、仍是出厂默认 `http`、或是 DSH 搜索开关写出的 `deepseek-fetch-api`（搜索侧是官方默认、未设置或本插件自己）→ 接管为 `fs-quality-fetch`（DeepSeek 兼容抓取端点（可选）→ 直连 → exa contents → firecrawl → crawl4ai）；
- 已被**显式指向其它 provider**（例如 `playwright`）→ **不抢占**，只记一条日志（进程内只打一次）。

如果你同时装了也会注册 fetch provider 的插件（例如 `dsh-web-fetch-playwright`、`dsh-chatgpt-subscription`），**请在 profile 的 `cordis.patch.yml` 里明确让一方退出**：

```yaml
- id: web
  config:
    fetchProvider: playwright   # 用别人的 fetch；本插件只接管 search
```

否则启动阶段可能出现「互相写 `web` config → web 服务重建 → 插件重复 apply」的循环（见 issue #82）。

如果你**特意** pin 了 `fetchProvider: http`（只想要内置抓取），把 `fetchProviderTakeover` 设为 `false` 即可：本插件不再把 `http` 当成「出厂默认」去接管，但仍会在完全未设置时补上。

DSH 的搜索开关会把 `fetchProvider` 写成 `deepseek-fetch-api`；这属于搜索开关的副作用，默认按上面的出厂默认情形接管。只有在搜索侧也被显式指向了其它 provider 时才让路，此时打开 `fetchProviderForce`（设置页「抓取」段的「强制接管」）：它忽略上面那条判据，保存后立即把 `web.fetchProvider` 写回 `fs-quality-fetch`。

`searchProvider` 的规则相同：未设置或仍是当前版本的官方默认（`deepseek-search-api` / `deepseek-official`）时接管，显式指定其它 provider 时不抢占。

微信公众号文章（`mp.weixin.qq.com`）的正文容器 `#js_content` 在直连返回的 HTML 里带有 `visibility: hidden; opacity: 0`（等页面脚本执行后再显示），而宿主把 HTML 转 Markdown 时会丢弃不可见元素。抓取层在返回前只对这个站点的 `#js_content` 去掉隐藏样式和 `hidden` 属性；其它站点和元素的隐藏样式保持原样，避免把防爬用的隐藏文本带进来（#225）。

#### 配置文件

从 DSH 0.1.7-rc.1 起（当前版本要求 0.2.1-rc.2+），配置跟随 profile 的插件条目保存：设置页与 `/free-search-engine` 都会写入当前 profile 的 `cordis.patch.yml` 中 `web-search-free`（`dsh-free-search`）条目的 `config`。

旧版 `~/.dsh/settings.yaml` 的 `free-search:` 段**不会被 DSH 核心自动导入**（核心的 `importLegacyDocument` 只为 `ui-developer-tools` / `ui-onboarding` / `shell` 三个段提供了映射），原文件在导入其它段后会被改名为 `settings.yaml.imported`，该段的值只留在那里。插件会在启动时检测 `settings.yaml.imported`（或仍存在的 `settings.yaml`）中的 `free-search:` 段，把可识别的字段**一次性补种**进当前 profile 的条目 `config`（写一次后不再重复，可在启动日志看到 `free-search: migrated N field(s)…`）。如果你想手动处理，也可以照着 `settings.yaml.imported` 里的值在插件页行配置中填一遍。

```yaml
# profiles/<profile>/cordis.patch.yml 中该条目的 config：
provider:                   # 留空 = 地区默认（不是 Auto 路由；中国出口 bing，其它 parallel）；也可写 ddg / bing / auto / multi 等
fallbackOn: [quota, auth, bot-wall, transient, invalid-response, unknown]   # 允许触发回退的失败类别；[] = 任何失败都立即中止（默认全部）
quotaKeyFailover: true      # true = 配额耗尽时冷却单把 key 并在同一请求内换下一把；false = 不按 key 轮换，整台引擎冷却后走普通回退
lang: zh                    # 搜索语言池/本地化（zh / en / ru …，不再被设置页强行改写）
#   lang 决定：Bing 的 mkt/Accept-Language、Wikipedia 子域（ja → ja.wikipedia.org）、地理编码语言；
#   我们自己渲染的文案只有中文/英文两套，其它语言（ja/ru/de…）一律走英文，避免回答前先塞一段中文（#92）；
#   weather 例外，另有日文（ja 得到日文天气，ru/de… 仍走英文）。
#   web_fetch（fs-quality-fetch）的 Accept-Language 同样跟随 lang，不再固定中文（#92）。
uiLang: ""                  # 界面语言（zh / en）；未设置、空字符串或 auto 跟随 DSH 界面语言
promptLanguage: en          # 注入给模型的系统提示词与工具描述语言（en / zh）；只翻叙述文字，工具名/参数/枚举保持英文
# 提示词分四段：状态 / 工具 / 约束 / 结果展示。每段页 1 是内置英文、页 2 是内置中文、页 3 是内置俄语（都不入盘），页 4 起是你写的。
promptStatePages: []
promptStateIndex: 0
promptToolsPages: []
promptToolsIndex: 0
promptConstraintsPages: []
promptConstraintsIndex: 0
promptDisplayPages: []       # 第四段「结果展示」的用户页；页 1/2/3 是内置英文/中文/俄语
promptDisplayIndex: 0        # 当前注入第几页（0 = 内置英文，1 = 内置中文，2 = 内置俄语，3+ = 你的页）
promptToolsLang: ""          # the language of the tool lines, zh or en; empty follows promptLanguage
promptToolsLang: ""          # 工具段那句话的语言，zh 或 en；留空跟随 promptLanguage
disabledTools: []           # 关掉的工具不再注册（例如 [domain_search]），schema 一并从上下文消失
toolbox: true               # 默认开启；false = 长尾工具逐个声明。开启时收进一个 extra_search 工具（volatile：保存后即时重注册，无需重启插件）
enginePromptMode: compact   # 系统提示里的引擎清单：full（完整列表）/ compact（默认，一行路由说明）/ off（省略引擎信息）
sessionEnginePolicy:        # #248：会话/来源级引擎硬排除（volatile，保存即生效）
  scheduled:
    disabledEngines: []     # 定时调度（source.kind=schedule）轮次默认排除的引擎，如 [yuanbao]；随后由人类发言的轮次不受影响
  rules:                    # 每条规则里非空字段取 AND；三项全空的规则不匹配；条件匹配时可与 scheduled 同时叠加
    - enabled: true
      sessionId: ""         # 精确匹配会话 id（留空不限）
      cwd: ""               # 匹配工作区路径（Windows 下忽略大小写与斜杠方向差异）
      agentPreset: ""       # 匹配会话 header 的 agentPreset（留空不限）
      disabledEngines: []   # 该规则命中的会话要排除的引擎（如 [yuanbao]）
# 硬排除含义：不发起请求、不设冷却、不计费、回退/补跑不捡回，显式点名 engine=yuanbao 也跳过；
# 缓存 key 含生效禁用集合，定时会话不会命中交互会话用元宝写下的缓存。
# 右侧栏 Free Search 面板「本会话」页还可按 sessionId 设置内存级临时排除（重启失效，只加不减）。
bingMarket: zh-CN           # Bing 市场；留空 = 自动（不发送 mkt）
fetchProviderTakeover: true # false = 保留你显式 pin 的 fetchProvider: http
fetchProviderForce: false # true = 连 DSH 搜索开关写进来的 deepseek-fetch-api 也接管（#142）
browserFetch: true           # 直连失败时用系统浏览器无头渲染
allowFakeIpCidrs: []          # 显式放行的保留网段，例如 Clash/mihomo fake-ip 的 198.18.0.0/15
fetchPrefer: exa             # exa | firecrawl —— 两者都失败后先试哪个 keyed 抓取层
parallelFetch: ask           # off | ask | keyless | keyed（默认每次询问；仅在其他抓取方式都失败时兜底，不会自动发送）
fetchCacheTtl: 0             # web_fetch 短 TTL 读缓存（分钟，0–5，默认 0 关闭；仅对无查询串的普通页面生效）
githubPrefix: ""             # #249：可选 GitHub 专用 URL 前缀代理（仅 https，例如 https://gh-proxy.org/）；留空关闭
deepseekFetchBaseUrl: ""    # 可选：DeepSeek 抓取端点。官方填 https://api.deepseek.com/v1/tools（代码补 /fetch；只写 https://api.deepseek.com 也会自动补成官方路径）；自建网关填 http://127.0.0.1:3000/v1 或完整 …/fetch。留空不启用；失败自动回落直连 / exa / firecrawl
deepseekFetchApiKey: ...     # 可选：只给这个抓取端点用；留空依次复用工具 key、DEEPSEEK_API_KEY
region: cn-zh               # DuckDuckGo 区域（可选）
searxngInstances:           # 自定义 SearXNG 实例（可选）
  - https://your-instance.example
searxngBearerToken: ...      # 可选：发送 Authorization: Bearer <token>（设置页「SearXNG Bearer Token」同款）
degoogInstances:            # 自建 degoog 实例（可选，例如 https://search.example.com）
  - https://search.example.com
degoogApiKey: ...           # 可选：实例开启 API Key 时使用的 Bearer 密钥
safeSearch: off              # 安全搜索：off（默认）/ moderate / strict，作用于 bing / ddg / ddg-lite
blockedDomains:              # 域名黑名单（可选）：命中的域名不会进入结果
  - spam-example.com
allowedEngines: [...ALL]      # 唯一启用列表；默认全部当前引擎，升级新增的引擎需手动加入
searchProfile: off           # 搜索档位：off 跟随 provider；fast 单引擎 1/1 8s；balanced 多引擎 3/1 15s；deep 多引擎 6/2 30s
searchBudgetMs: 0            # 搜索总预算（毫秒存储）；0 = 跟随搜索档位，显式 1000-120000（设置页按秒显示，最低 1 秒，步长 0.5 秒）
multiMaxEngines: 0           # multi 并发上限（0 = 跟随搜索档位；off 时 0 = 不限，跑完整语言池）
multiMinSources: 0           # multi 目标成功源数（0 = 跟随搜索档位：deep 2、其余 1；只用于触发补跑，不是硬下限）
multiMaxResults: 20          # multi 合并去重后的结果上限（1-100）
exaApiKey: ...              # 或通过设置页填写
tavilyApiKey: ...           # 或通过设置页填写
keenableApiKey: ...         # 或通过设置页填写
firecrawlApiKey: ...        # 或通过设置页填写
parallelApiKey: ...         # 或通过设置页填写
perplexityApiKey: ...
serpbaseApiKey: ...         # 或通过设置页填写
serplyApiKey: ...           # 或通过设置页填写
outcrawlApiKey: ...         # 或通过设置页填写
specstreamApiKey: ...       # 或通过设置页填写
taplineApiKey: ...          # 或通过设置页填写
searchapiApiKey: ...        # 或通过设置页填写
serpapiApiKey: ...          # 或通过设置页填写
googleCseApiKey: ...        # Google Custom Search API key
googleCseId: "..."         # Programmable Search Engine 的 cx
metasoApiKey: ...          # Metaso API key (metaso.cn/api)
metasoScope: webpage       # webpage | document | scholar
yandexApiKey: ...          # Yandex Search API key (AI Studio)
yandexFolderId: "..."      # folder the key was created in
yandexSearchType: auto     # auto | ru | tr | com | kk | be | uz
deepseekApiKey: ...
deepseekToolsApiKey: ...   # optional key for the custom endpoint
deepseekToolsBaseUrl: ""    # custom /v1/tools/search endpoint or base; empty = api.deepseek.com
```

### 抓取正文抽取（可选）

`web_fetch` / `research` 的 T1 直连与 T1.5 浏览器拿到的是整页 HTML：导航、侧栏、页脚、评论区都会一起交给宿主转 Markdown，既占 token，也可能把正文尾部挤出截断预算。

设置页 **「抓取时提取正文」** 三选一（`extract`，默认 `off`）：

- `off`：只做 `slimHtml()`，行为与之前一致。
- `simple`：零依赖内置启发式（`lib/html_extract.js`）。`slimHtml()` 之后再做一次正文识别：
  - 优先 `<article>` / `<main>`，没有就退回 `<body>`；剔除导航、侧栏、页脚、评论、推荐位
  - 解析器是栈式的，不是在 HTML 字符串上跑正则 —— 嵌套容器不会漏删，也不会留下残标签
  - 抽出来不足 300 字符、结构异常或抛错 → 原样返回未抽取的内容，最坏等于没开
- `cli`：调用本机外部命令，读取两个配套设置：
  - `extractCommand`（默认空）：命令名或可执行路径；空＝未启用外部抽取，直接回退内置抽取
  - `extractArgs`（默认 `[]`）：字符串数组；设置页里每行一个参数，不需要加引号

  `cli` 只在 T1 / T1.5 拿到 HTML 且原文 ≥ 300 字符时触发；PDF 与非 HTML 不调用外部程序。它把 `slimHtml()` 之后的 HTML（微信页面保留现有隐藏样式清洗）从 stdin 写入子进程，不传 URL、不写临时文件；用 `execFile(extractCommand, extractArgs)` 原样传参，不经过 shell。子进程只继承 `PATH`、`TEMP`/`TMP`/`TMPDIR`、`HOME`/`USERPROFILE`、`SystemRoot`/`ComSpec`/`PATHEXT`、`LANG`/`LC_ALL` 等最小环境变量，看不到 API key、代理凭据，stderr 不进入正文。超时 15 秒、stdout 上限 8MB、支持取消；退出码 0 且 stdout 去掉首尾空白后 ≥ 300 字符才采用，返回 `body.kind = "text"` 并保留原状态码与 `truncated: false`。命令为空、找不到、非 0 退出、超时、输出过短或超限时，回退到内置 `simple` 抽取（`simple` 也失败则回退 slim 结果），不抛错、不中断后续抓取。

  `cli` 的每次抽取结果来源（`cli` / `simple` / `slim`）与外部失败原因会写入插件日志（`off` 模式不写这条日志），格式为 `free-search: extract source=… · mode=… · chars=… · cli=… · <url>`。

`simple` 与 `cli` 都在 T1 / T1.5 两个返回点生效，与浏览器开关无关；代理与 SSRF 策略不变。核心保持零依赖，不新增 npm 依赖。**默认关闭**，论坛、多栏布局、需要完整结构的页面建议保持关闭；外部程序只在用户显式选择 `cli` 且配置了命令时运行。

配置示例：

```yaml
extract: cli
extractCommand: trafilatura   # 或可执行文件绝对路径
extractArgs:
  - --markdown
```

示例命令仅示意传参方式；插件不自动探测或安装 trafilatura，也不内置针对某个工具的分支。

### 代理说明（国内用户）
本插件有两条独立的出网路径，代理由两处设置分别控制：

1. **搜索**（`web_search` / `multi_search` / `advanced_search` / `platform_search` / `video_search` 等）走 `globalThis.fetch`（undici），是否代理由 undici 的全局 dispatcher 决定 → 设置页 **搜索代理**（`searchProxy`），支持 `http` / `https` / `socks5`。知乎 MCP（`zhihu_global` / `zhihu_site`）同样跟随搜索代理；未配置 `searchProxy` 时跟随 `HTTP(S)_PROXY` / `NO_PROXY` 环境代理（回环地址与 `no_proxy` 命中项直连，直连仍用 `node:https`）。
2. **抓取正文**（`web_fetch` 与 `research` 的 T1 直连、T1.5 无头浏览器，以及 exa / firecrawl / crawl4ai 的云端调用）用 `node:https` 与子进程，走 HTTP `CONNECT` 隧道 → 设置页 **抓取代理**（`fetchProxy`）。**这一层看不到 `searchProxy`** —— 两边是两套传输，undici 的 dispatcher 管不到 `node:https`（#197）。

抓取层按这个顺序取代理：

1. `fetchProxy` 有值 → 用它
2. 否则勾选了「抓取层沿用搜索代理」→ 用 `searchProxy`
3. 否则 → 代理环境变量（`http_proxy` / `https_proxy` / `all_proxy` / `no_proxy`）

「沿用」默认**关**：搜索走代理、抓取直连是一种合理部署，插件不替你改。容器里不导出全局代理、只想在设置页配一处时，填 `fetchProxy` 或把这个开关打开即可，不需要再 `export`。

环境变量方式（上面两步都留空时生效）：

```sh
export HTTPS_PROXY=http://127.0.0.1:7897   # 你的代理地址
export HTTP_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1,::1    # 可选
```

- 抓取层只支持 `http://` / `https://` 代理（可带 Basic 认证）。它的隧道没有 SOCKS 客户端，所以 `socks5://` 在抓取层**会明确报错并说明原因**，不会静默降级成直连（这正是 #197 里最难查的那种情况）。
- **无头浏览器（T1.5）固定经过本地守卫代理**（#232）：每次浏览器抓取都会在 `127.0.0.1` 起一个临时 HTTP/CONNECT 代理，所有 HTTP 请求、HTTPS 隧道、重定向和子资源都经过它；每个目标主机连接前都用 `makeSafeLookup` 校验解析结果并直接用于建连，私有 / 回环 / 元数据地址和 `ERR_*` 浏览器错误页会被拒绝，不再只校验初始 URL。设置页的「浏览器层的代理」只决定守卫代理的上游出口：**跟随系统环境变量代理**（默认）/ **强制直连** / **跟随抓取代理**（没配就直连）。浏览器不再直接读取桌面代理设置；需要桌面代理时可通过环境变量或选「跟随抓取代理」。
- 浏览器的上游出口按每个目标 URL 选择，遵循 `no_proxy`（`proxyForTarget`）；守卫代理本身不跟随浏览器内的重定向。
- `http://` 目标同样走代理：隧道建立后直接用明文 socket，不会对不支持 TLS 的站点叠一层 TLS 握手。
- loopback 地址（`localhost`、`127.0.0.1`、`::1`、`127.0.0.0/8`）恒直连；`no_proxy` 对设置页填的代理同样生效。
- `NO_PROXY` 支持逗号分隔的域名、`host:port` 与 `*`。
- 走代理时域名由代理端解析，`lookup` 钩子失效；因此重定向的每一跳都会先显式过一遍 SSRF 校验，`allowFakeIpCidrs` 等设置继续生效。
- 抓取全挂时的报错会把两层分开写：`fetch proxy: none` 是抓取层没走代理，`browser egress: system` 表示浏览器层跟随系统环境变量代理，`direct (forced)` 则是被设置强制直连（两者都仍经过本地守卫代理）。凭据一律打码。
- 代理不可达时按原有逻辑降级到云端 tier，错误信息里会带 `proxy <host> refused CONNECT ...` 之类的具体原因。
- 不依赖 Node 24 的 `NODE_USE_ENV_PROXY`，Node ≥ 22 即可；该变量只影响 undici 那条路径。

Windows 用户：桌面快捷方式已内置 `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY`（`set NODE_USE_ENV_PROXY=1&& set HTTPS_PROXY=...`）。

#### GitHub 前缀代理（可选，默认关闭）

有些网络环境用 URL 前缀型 GitHub 加速代理（例如 `https://gh-proxy.org/`）访问 GitHub。设置页的 **GitHub 前缀代理**（`githubPrefix`）支持这种代理，而不是通用 URL 转发器：

- 只对三个 HTTPS host 生效：`api.github.com`、`raw.githubusercontent.com`、`github.com`；非 GitHub host 与子域名（如 `gist.github.com`）保持直连。
- 只接受干净的 `https://` 前缀（不能带用户名密码、查询串或 `#`）；末尾 `/` 会自动补全。留空（默认）或不合法时按直连处理。
- 覆盖 `platform_search` 的 GitHub 查询、`domain_search` 的 `github_releases`，以及 `web_fetch` 的 **T1 直连层**；返回结果仍保留原始 GitHub URL。**T1.5 无头浏览器**、T0 自定义抓取端点和 T2/T3/T4/Parallel 云端抓取层不走前缀代理。
- 例：`githubPrefix: https://gh-proxy.org/` 时，`https://api.github.com/search/repositories?q=foo` 会请求 `https://gh-proxy.org/https://api.github.com/search/repositories?q=foo`，结果里的链接仍是原始 GitHub 地址。
- 前缀代理会看到请求 URL（含查询串）和响应内容，请只在信任该代理时启用；不要把它用于携带凭据的地址。`web_fetch` T1 重写后的请求仍经过 `net_guard` 校验前缀代理主机与每一跳重定向；GitHub 查询/发布接口把前缀当作你显式配置的可信上游。

### 插件内升级与引擎扩展自动迁移

设置页底部的一键升级除了把 `dsh-free-search` 升到 registry 最新版，还会读取新装核心包里的 `lib/engine_migrations.json` 迁移清单：

- 清单条目声明某个内置引擎在 `movedIn` 版本被移到哪个 `dsh-free-search-engine-*` 扩展包、需要哪些凭据环境变量（`requiresKey`）以及旧设置字段映射（`legacyConfigFields`）。
- 仅当本次升级跨过 `movedIn`（旧版本早于它、新版本不早于它）、扩展尚未安装，且用户在凭据中心、旧设置字段或环境变量中已经配置了该引擎的 key 时，才会在当前 profile 自动执行 `pnpm add <扩展包>`。
- 自动安装按包逐个执行；某个扩展安装失败不会把核心升级判为失败，升级结果会分别列出已安装/失败的扩展，可在扩展区手动安装。迁移触发的版本边界只经过一次，用户之后主动卸载不会被再次装回。
- 升级后旧 key 继续通过扩展的旧字段映射生效；重启 DSH 后新扩展才会加载。1.3.2 已发布通用迁移逻辑；1.3.3 起迁移清单包含 `openai` / `gemini` / `claude` 三条记录，后续搬引擎的版本只需继续补清单和扩展包。
- 「诊断与维护 → 检查更新」同时查询已安装扩展（引擎与深度研究）在 npm 的最新版本；有新版时在对应扩展行显示「更新到 vX.Y.Z」按钮，点击执行 `pnpm add <包名>@latest` 并重新扫描扩展，不需要等核心插件升级。
- 核心插件升级成功后会继续检查并**自动更新全部已安装扩展**（扩展区手动「检查更新」按钮仍保留）；单个扩展自动更新失败不影响核心升级，结果会分别列出已更新/失败的扩展。更新使用显式 `--config.minimumReleaseAge=0` 绕过 pnpm 24 小时冷却并校验版本确实变化。
