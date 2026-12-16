## 1. 迁移清单与纯逻辑

- [x] 1.1 新增 `lib/engine_migrations.json`（`version: 1`，空 `migrations` 数组）并验证 `npm pack --dry-run` 包含该文件
- [x] 1.2 新增 `lib/engine_migrations.js`：读取/校验核心包内迁移清单、校验条目字段（engine、官方扩展包前缀、合法包名、semver `movedIn`、`requiresKey`、`legacyConfigFields`），缺失/坏 JSON 返回空列表且不抛错
- [x] 1.3 实现迁移筛选：`previous < movedIn <= installed`、扩展未安装、凭据已配置（credential center / 旧配置字段 / 环境变量）才选中；新增 `assert-engine-migrations.mjs` 覆盖版本边界、已安装/未配置/坏条目跳过与幂等

## 2. 升级流程接线

- [x] 2.1 在 `updatePlugin()` 核心升级并校验版本成功后，读取新装包内 `lib/engine_migrations.json`，调用迁移筛选并按当前 profile 调用 `startInstall` 自动安装选中的扩展；不调用旧进程的扩展 rescan
- [x] 2.2 扩展安装失败不改变核心升级成功状态；升级响应新增 `extensions.installed / failed / skipped`，并覆盖多扩展部分失败的结果结构
- [x] 2.3 在 `makeBridgeRoutes` / apply 接线中提供 `resolveApiKey(..., true)` 探测与已安装检查回调；验证只接受清单中通过包名校验的 `dsh-free-search-engine-*` 包

## 3. 设置页反馈

- [x] 3.1 `lib/client.js` 的 `runUpdate` 保存扩展迁移结果；升级成功时显示已自动安装的扩展，部分失败时显示警告并提示到扩展区手动安装；补齐 en/zh/ru 文案键
- [x] 3.2 更新客户端断言（toolbox/updater/UI locale 相关测试），验证 `assert-updater.mjs`、`assert-upgrade-version.mjs`、`assert-i18n-keys.mjs` 通过

## 4. 文档与全量验证

- [x] 4.1 更新 README.md、README.en.md、docs/settings.md 或 docs/engines.md，说明插件内升级自动安装扩展、迁移清单字段及后续搬引擎的发布顺序
- [x] 4.2 运行 `npm test` 全量断言与 `npm pack --dry-run`，确认全部通过且包内含迁移清单
- [x] 4.3 运行 `openspec validate auto-install-migrated-extensions --strict`，确认提案与实现一致
