# 设置页 2026 改版：Search Console

在 v1.3.1（含本地 key failover 补丁）基础上重做 `Free Search` 设置页的视觉和
信息层级，不改任何已有字段的语义或 DOM 钩子。

## 新的信息层级

- **Hero 头部**：品牌图形标记、名称、`SEARCH CONSOLE` 眉题与一句话定位。
- **搜索概览**：四张配置概览卡——首选引擎 / 已启用引擎（带占比进度条）/
  Key 自动切换状态 / 结果缓存 TTL。第三张卡可点击，直接跳到容错卡片。
- **章首导航**：九个分区都有 `01`–`09` 编号章首、标题和说明；右侧浮动目录
  重新做成胶囊式 active 高亮。
- **回退与容错卡片**：新开关就放在「回退与容错」分区，位于回退触发条件之后、
  语言池之前。卡片用「配额耗尽 → 冷却该 Key → 立即换下一把」三步链和
  「自动容错」徽标说明行为。
- **全页视觉**：玻璃质感卡片、蓝青渐变、柔化分区线、移动端两列/单列响应、
  `prefers-reduced-motion` 降级、暗色主题专用变量。

## 新的开关：`quotaKeyFailover`

- UI：按钮 `role="switch"`，`aria-checked` 跟随状态；开启/关闭时状态文案与
  卡片强调色同步变化；改动进入现有 `dirty` 流程，由现有 Save 按钮原子保存。
- Config：`quotaKeyFailover: z.boolean().default(true).volatile()`。
- 读取：`v.quotaKeyFailover !== false`；保存：写入同名字段，仅在 diff 中
  实际变化时提交。
- 行为：开启 = 配额错误（含 Tavily HTTP 432）冷却这把 key 并在同一请求内换
  下一把 key，冷却持久化，到期后自动再探测；关闭 = 配额失败不碰 key 池，
  整台引擎进入正常配额冷却并走普通回退链。

## UX review 后落地的小修

- 统一主名称为「Key 自动切换」；去掉「自动接管 / 原版回退 / KEY POOL」等
  不一致的叫法，中文界面里的徽标改为「自动容错」。
- 概览卡第三张加「查看 →」可见提示、`aria-controls`，点击后把焦点送到开关
  （`id=dshfs-keyfailover-switch`），而不只是滚动。
- 开关切换后在卡片上就地显示「未保存」，不必回顶部找 dirty 徽标；关闭后卡片
  的蓝青渐变、左侧强调条和第三步高亮都会中性化。
- 吸底保存栏改为高不透明度底，不再让下方内容透出来。
- 概览标签/提示、状态文案提高字号；右侧目录 active 项改为更深渐变以提升
  白字对比度；开关用透明 `::before` 扩大点击热区（48×28 → 64×44 命中区）。
- 已修正一次 CSS `content` 引号转义失误（曾导致样式文本溢到开关旁）。

## 修改文件

- `lib/index.js`：`quotaKeyFailover` 配置项与两处 failover 判定门控。
- `lib/client.js`：`SETTINGS_EXPERIENCE_COPY`、hero、overview 指标卡、章首
  `sectionIntro()`、`dshfs-failoverCard`、append-only 设计覆盖 CSS；样式注入
  改为复用已有 `<style>` 并刷新 `textContent`，插件热重载后不再停留在旧 CSS。
- `tools/assert-tavily-quota-failover.mjs`：补开关关闭行为与 UI 接线断言。

## 验证

- `163 scripts, 2333 checks, all passed`（`node tools/run-assertions.mjs`）。
- `assert-ui-locale.mjs` 的 React render / 保存 diff / locale 切换测试通过，
  渲染无 key 警告。
- 真机视觉验证：在 DSH NEXT（Windows，1920×1020，浅色主题，中文界面）从左侧
  「免费搜索」打开页面并实际滚动。
  - [overview.png](screenshots/overview.png)：Hero、四张概览指标卡、`01 引擎与凭据`
    章首、胶囊式右侧目录。
  - [key-failover.png](screenshots/key-failover.png)：回退触发条件后的 Key 容灾
    卡片（图里为开启状态）。
  - 交互实测：概览「查看 →」跳到卡片并聚焦开关；关闭开关 → 卡片中性化并显示
    「已关闭 · 未保存」与关闭说明；点击「撤销」→ 回到「已开启」。`cordis.patch.yml` 未写入
    `quotaKeyFailover`，默认 true 保持生效。
  - 冷却到期后的真实搜索：耗尽的 key 自动再试一次 → 日志 `key rested` / `retrying
    with the next API key` → 活动记录 `tavily failed (quota)` 后 `tavily ok
    (authenticated)`；同一请求切到可用 key 成功，冷却时间重新记为 45 分钟。
- 验证限制：暗色主题仅按 CSS 规则和源码覆盖审查，未切换系统主题截图；未在窄屏
  做真机截图（移动端样式由既有 `assert-mobile-layout` 与其规则覆盖）。
