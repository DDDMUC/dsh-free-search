## Context

现有外部引擎扩展点位于 `lib/external_engines.js`：核心扫描 profile 的 `node_modules` 顶层，读取带 `dsh.freeSearch` 的包并加载 `freeSearchEngine`（`apiVersion: 1`）。扩展协议已支持单/多凭据声明、`time` 标记、`search({ query, maxResults, timeRange, key, keys, fetch, signal })`，设置页扩展区通过 `INSTALLABLE_ENGINES` 白名单安装/卸载，安装后 `rescan` 会重新发现并注册 runner。当前核心的 7 个目标引擎实现均在 `lib/engines/<id>.js`，只依赖单个 API key、`query/maxResults/timeRange/fetch/signal`，不依赖 `cfg` 中的额外设置，且都不是 `explicitOnly` 或默认链成员。

## Goals / Non-Goals

**Goals:**
- 将 `brave`、`outcrawl`、`tinyfish`、`jina`、`baidu`、`kimi`、`aliyun` 以每引擎一个独立扩展包发布并在核心中移除。
- 复用现有外部引擎协议，不引入新的协议版本；保持现有 Webz 扩展与 deepresearch 扩展兼容。
- 老用户旧配置字段中的 key 继续可用；设置页可安装/卸载、可填 key、可测试。
- 一条命令可同时安装核心与任意扩展包。

**Non-Goals:**
- 不迁移其他 keyed/免 key 引擎，不扩展 `explicitOnly`、多引擎单包、`lang`/`safeSearch` 上下文等协议能力。
- 不改变搜索路由算法、默认回退顺序、免 key 引擎集合。
- 不在本次代码变更中自动发布 npm 包；发布另行明确指令后执行。

## Decisions

1. **每引擎一个包**：新增 7 个 `packages/<id>-engine/`，包名统一 `dsh-free-search-engine-<id>`，版本从 `0.1.0` 起始，入口导出 `freeSearchEngine`。沿用 `packages/webz-engine` 的文件布局和 README 结构，引擎实现代码从 `lib/engines/<id>.js` 移入包内并只保留该引擎自身逻辑和共享的小工具（必要时复制或内联，不反向依赖核心包）。
   - 备选：一个包导出多引擎；现有协议只识别 `freeSearchEngine` 单导出，改动协议与设置页安装粒度，收益不大。

2. **协议保持 v1，不改 `searchContext`**：7 个引擎均不需要 `lang`/`safeSearch`/额外 settings；时间过滤通过现有 `timeRange` 传入。迁移后的引擎 `time` 与 `engine_meta.js` 原值一致。
   - 备选：升级协议同时迁移需要 `lang` 的引擎；会扩大本次范围，留待第二批。

3. **核心移除与设置页白名单**：从 `engine_meta.js`、`lib/index.js`（imports/runners/凭据映射）、`lib/client.js`（ENGINES/labels/配置项）和 `lib/prompt_i18n.js` 中删除 7 个内置定义；在 `INSTALLABLE_ENGINES` 中为 7 个包添加元数据。设置页已有外部引擎 key 输入和安装/卸载流程直接复用。
   - 备选：保留核心实现但默认禁用；无法真正减轻核心、也达不到可选扩展目标。

4. **旧凭据兼容**：在核心保留一份受限的“迁移引擎兼容字段”映射（仅 7 个已知 env → 旧 config 字段），外部引擎 runner 解析凭据时使用 `resolveApiKey(env, legacySettingsKey)`；不把 `cfg` 暴露给扩展包。这样现有 `braveApiKey` 等旧配置不会被丢弃，新写入仍走设置页已有的凭据中心流程。
   - 备选：让扩展自行读取 config；会破坏“扩展包只拿自己声明凭据”的安全边界。

5. **测试与发布边界**：迁移后，原 `lib/engines/<id>.js` 的单元测试改为直接 import 扩展包入口或保留为扩展包测试；核心测试断言 7 个 id 不在内置目录、扩展安装/发现/卸载和旧 key 兼容行为正常。扩展包各自带 `package.json`，不加入根 `files` 白名单；发布脚本保持核心包发布流程，扩展包另行按包发布（本次不自动发布）。

## Risks / Trade-offs

- [老用户升级后看不到原引擎] → README/release notes 明确说明需要安装对应扩展包；未安装时不报错，扩展安装后引擎重新出现；旧 key 兼容避免重新配置。
- [外部引擎 runner 的凭据解析与内置版本不完全等价] → 只迁移只依赖单一 key、无额外配置的 7 个引擎；通过测试覆盖 key 解析、缺 key 跳过、时间过滤、`free_search_test` 和 `multi_search` 显式路径。
- [扩展包代码与核心共享工具重复] → 每个扩展包保持自包含（仅依赖 Node 标准库和传入的 `fetch`），避免从核心包内部反向导入；共用的小函数按扩展包需要内联。
- [设置页安装白名单扩大后卡片变多] → 扩展区已有 engine/research 分组和滚动布局，沿用现有渲染；只新增 7 条元数据。
- [一条命令安装扩展包时 DSH 提示无 `dsh.bundle` 警告] → 文档说明扩展包是普通依赖而非 profile layer，警告无害；不改扩展包声明（它们不应成为 profile layer）。

## Migration Plan

1. 在 `packages/` 新增 7 个扩展包并迁移引擎实现与测试。
2. 从核心移除 7 个内置引擎定义、runner、凭据映射和客户端/提示词条目，并加入设置页白名单与旧凭据兼容映射。
3. 更新核心与扩展测试、README（安装命令、扩展列表、旧 key 兼容、升级说明）。
4. 运行全量断言与隐私扫描；发布核心与扩展包时按包名分别发布，先校验核心包不包含扩展包文件。
5. 回滚策略：如发现迁移问题，可回退核心发布提交；扩展包为新增产物，不影响旧核心包行为。

## Open Questions

无阻塞问题。后续若需要迁移依赖 `lang`/`safeSearch`/额外配置或 `explicitOnly` 的引擎，再单独扩展协议与设计。
