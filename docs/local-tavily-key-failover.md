# 本地补丁：Tavily 多 key 配额故障转移

基线：`DDDMUC/dsh-free-search` v1.3.1（commit `7a5edf0b`）。

## 问题

Tavily 免费额度耗尽时返回 HTTP 432
`This request exceeds your plan's set usage limit`。v1.3.1 的
`classifyFailure` 不识别这条错误，把它归为 `unknown`：

- `coolKeysForEngine` 只用 `credentialRequirement(engine)` 找 key 环；
  Tavily 是“可选 key”引擎，不在这张表里，所以配额耗尽后连 key 冷却都不会触发。
- 主搜索链路遇到 quota/auth/rate-limit 后直接进入下一个引擎，没有先试同一
  引擎的下一把 key。
- 重试次数和 `free_search_test` / multi 的 key 轮换按全局最长 key 环计算；
  Tavily 配 3 把 key 会让没有 key 的 SearXNG/You.com 也各重试 3 次。

## 补丁内容

改动集中在 `lib/index.js`：

1. `classifyFailure` 把 HTTP 432、`exceeds your plan's set usage limit` 等
   套餐额度错误归为 `quota`。
2. 给可选 key 引擎补上 `keyRingEnvsForEngine()`（Tavily / Exa / Keenable /
   Firecrawl / Parallel / AnySearch），`coolKeysForEngine()` 对这些引擎也会
   按 key 冷却。Tavily 这把 key 的冷却按配额错误处理，默认 45 分钟，并由插件
   原有的 cooldown store 持久化到 `~/.dsh/free-search-cooldowns.json`，只存
   key 指纹不存明文。冷却到期后会再次尝试；若仍耗尽会再次冷却，额度恢复后
   自然重新启用。
3. 主搜索链路（`provider.searchOnce`）在 key 级失败且同一引擎还有可用 key 时，
   立刻把同一引擎插回回退链下一项，换下一把 key 重试；全部用完才回退其他
   引擎。删除了外层“整条链按全局 key 环长度重试”的旧循环。
4. `attemptWithKeyRotation`（multi / free_search_test 路径）改用
   `keyRingLengthFor(engine)`（该引擎自己的 key 环长度），并同步给失败 key
   写冷却。
5. 活动面板的独立失败分类器（`lib/activity.js` 的 `failureClassOf`）也把
   HTTP 432 / plan usage limit 显示为 quota，避免日志说 quota 而面板说 unknown。

## 配置

desktop profile 的 `cordis.patch.yml` 中给该插件设置了：

```yaml
engineAccessPolicy:
  tavily: authOnly
```

这样三把 key 会直接用 keyed 档轮换，不再先试 keyless 档（否则每次 keyless
冷却结束都会先发一次匿名请求）。

## 验证

- 新增 `tools/assert-tavily-quota-failover.mjs`（9 项）：HTTP 432 分类、同
  请求内 key#1 → key#2、只冷却 key#1、冷却持久化、后续请求跳过冷却 key、
  三把全耗尽后引擎冷却不再发请求、multi 路径轮换。
- 全量：`node tools/run-assertions.mjs` → `163 scripts, 2330 checks, all passed`。

## 安装 / 恢复

从本目录打包出的 tarball 安装回 desktop profile 的 `dsh-free-search`；
升级上游前请先确认上游是否已包含同类修复，否则升级会覆盖本补丁。
恢复官方版可重新从 npm 安装 `dsh-free-search@1.3.1`。
