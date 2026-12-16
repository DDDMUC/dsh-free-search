# 设置页 2026 改版：Search Console

在 v1.3.1（含本地 key failover 补丁）基础上重做 `Free Search` 设置页的视觉和
信息层级，不改任何已有字段的语义或 DOM 钩子。

## 新的信息层级

- **Hero 头部**：品牌图形标记、名称、`SEARCH CONSOLE` 眉题与一句话定位。
- **搜索概览**：四张实时指标卡——首选引擎 / 已启用引擎（带占比进度条）/
  Key 故障转移状态 / 结果缓存 TTL。第三张卡可点击，直接跳到容灾卡片。
- **章首导航**：九个分区都有 `01`–`09` 编号章首、标题和说明；右侧浮动目录
  重新做成胶囊式 active 高亮。
- **回退与容灾卡片**：新开关就放在「回退与容灾」分区，位于回退触发条件之后、
  语言池之前。卡片用「配额耗尽 → 冷却该 Key → 立即换下一把」三步链和
  `KEY POOL` 徽标说明行为。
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

## 修改文件

- `lib/index.js`：`quotaKeyFailover` 配置项与两处 failover 判定门控。
- `lib/client.js`：`SETTINGS_EXPERIENCE_COPY`、hero、overview 指标卡、章首
  `sectionIntro()`、`dshfs-failoverCard`、append-only 设计覆盖 CSS。
- `tools/assert-tavily-quota-failover.mjs`：补开关关闭行为与 UI 接线断言。

## 验证

- `163 scripts, 2333 checks, all passed`（`node tools/run-assertions.mjs`）。
- `assert-ui-locale.mjs` 的 React render / 保存 diff / locale 切换测试通过，
  渲染无 key 警告。
- 视觉截图验证：见后续记录（若浏览器控制不可用，以 React 渲染测试 + 源码
  规则校验为准，不伪造截图）。
