# 安全策略：出站网络统一守卫

所有由用户输入或搜索结果驱动的出站 URL 抓取，统一经过 `lib/net_guard.js`（底层为 `lib/ssrf.js` 与 `lib/proxy.js`）：

- **URL 校验**：仅允许 `http(s)`，拒绝带凭据的 URL，拒绝 loopback / 私网 / link-local / 云元数据 / 保留地址；`allowFakeIpCidrs` 仅显式放行透明代理 fake-ip 网段，loopback/私网/元数据始终硬屏蔽。
- **连接固定**：直连使用 `makeSafeLookup()` 作为 `lookup`，让「校验的地址」就是「建连的地址」，防止 DNS rebinding。
- **代理预检**：配置了 HTTP/HTTPS 代理隧道时，先通过同一个 safe lookup 校验目标主机，再打开隧道。
- **逐跳校验**：重定向每一跳重新走 `guard.route()`，协议、凭据与私网地址都会被重新检查。

## 路径矩阵

| 路径 | 入口 | 统一守卫 |
|---|---|---|
| `web_fetch` T1 直连 | `lib/fetch_provider.js` → `httpsGetFollow` | 通过 `net_guard` 校验初始 URL 与每一跳重定向；直连 lookup 固定，代理先预检 |
| `web_fetch` T1.5 无头浏览器 | `lib/fetch_provider.js` → `lib/browser_guard.js` | 临时本地 HTTP/CONNECT 守卫代理复用 `net_guard` 的 `lookup`/`checkHost`；`--proxy-bypass-list=<-loopback>` 强制 loopback 也走代理；错误页不当作正文 |
| `web_fetch` T0/T2/T3/T4/Parallel 云端层 | `lib/fetch_provider.js` → `lib/fetch_upstream.js` | 目标 URL 在进入任何层之前先过 `net_guard`；云端层由远端服务抓取，重定向不在本机网络内 |
| `scholar_fulltext` PDF 下载 | `lib/scholar_fulltext.js` → `downloadBinary` | `net_guard.route()` 校验每一跳（含重定向）并固定 lookup / 代理预检 |
| `research` 抓取层 | `lib/research.js` → `fetchTiered` | 平台 `ctx.web.fetch` 与 exa/firecrawl/crawl4ai 之前先过 `net_guard.assertUrl()`；`allowFakeIpCidrs` 由配置传入 |
| `parallel_fetch` 兜底 | `lib/parallel_fetch_tool.js` | 先过 `net_guard.assertUrl()`，且必须经用户批准才把 URL 发给 Parallel |
| MCP server | `lib/mcp_server.js` | 复用 `createFetchProvider` 与 research 抓取链，继承同一守卫 |
| 搜索/学术 API 固定端点 | `lib/engines/*`、`lib/proxy_fetch.js`、`lib/fetch_upstream.js` | 固定上游端点或用户显式配置的网关地址；用户配置的本地网关（如 `http://127.0.0.1:3000`）按信任配置处理 |
| GitHub 前缀代理（#249） | `lib/github_prefix.js` → `searchGithub` / `github_releases` / `web_fetch` T1 | 默认关闭、仅用户显式配置的 HTTPS 前缀；仅重写 `api.github.com` / `raw.githubusercontent.com` / `github.com` 三个 host；`web_fetch` T1 仍经 `net_guard` 校验前缀代理主机与每一跳重定向，GitHub 查询/发布接口把前缀当作用户显式配置的可信上游；T1.5 浏览器层不走前缀；不带凭据；结果 URL 还原为原始 GitHub 地址 |
| 扩展引擎 / 扩展研究包 (extension packages) | `lib/external_engines.js`、`lib/external_research.js` | 安装的 npm 扩展包属于用户显式信任的可执行代码，插件只传查询参数、不传用户 URL；安装前应自行审查包来源 |

## 已知边界与残余风险

- **代理侧 DNS**：走隧道代理时主机名最终由代理解析；本机预检只能降低风险，不能像直连 lookup 那样把解析结果固定到连接。对严格内网隔离场景应使用可信代理或直连。
- **云端抓取层**：exa/firecrawl/crawl4ai/Parallel 由第三方服务抓取目标 URL，重定向由第三方处理；本机守卫只保证不把私网/本机 URL 发出去。
- **用户配置的本地端点**：`deepseekFetchBaseUrl`、自定义搜索引擎 base URL 等属于用户显式配置，允许指向本机；它们不接受来自不可信网页的重定向。
- **GitHub 前缀代理**：`githubPrefix` 是用户显式配置的第三方转发点，会看到经它转发的 GitHub 请求 URL、查询串与响应；只对三个 GitHub host 生效，不能当作任意 host 的前缀代理。重写前先校验原始 URL；`web_fetch` T1 仍由 `net_guard` 校验前缀代理主机与每一跳重定向，GitHub API 查询（`platform_search` / `github_releases`）把前缀当作用户显式配置的可信上游；不要在 URL 中携带凭据，也不要把它与 `allowFakeIpCidrs` 之外的私网地址混用。
- **扩展包**：扩展引擎以普通 npm 包运行在宿主进程内，无法用本插件的守卫沙箱限制其自身网络行为；只安装可信扩展。

## 回归测试

- `tools/assert-security-matrix.mjs`：统一守卫行为（URL 校验、fake-ip 白名单、代理预检、重定向逐跳）与路径矩阵静态检查、`docs/security.md` 覆盖检查。
- `tools/assert-ssrf-hardening.mjs`：`scholar_fulltext` 下载 lookup 与浏览器守卫代理的 I#231/#232 回归。
- `tools/assert-fetch-ssrf.mjs`、`tools/assert-fetch-ssrf-wiring.mjs`、`tools/assert-proxy-wiring.mjs`：`web_fetch` 与搜索代理接线回归。
