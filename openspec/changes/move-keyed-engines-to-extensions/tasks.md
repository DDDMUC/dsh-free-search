## 1. 扩展包

- [x] 1.1 新增 7 个扩展包目录与 manifest（`packages/<id>-engine/package.json`，包含 `dsh.freeSearch` 与 `dsh-free-search-engine-<id>` 包名），验证每个包的 `node --check` 通过且入口能导出合法 `freeSearchEngine`
- [x] 1.2 将 `lib/engines/{brave,outcrawl,tinyfish,jina,baidu,kimi,aliyun}.js` 的实现迁移到对应扩展包，补齐所需本地小工具，验证 7 个引擎的 URL/请求/解析/时间过滤/错误路径断言通过
- [x] 1.3 为 7 个扩展包补充 README（安装、凭据、行为、卸载），验证包内文件不依赖核心 `lib/` 且 `npm pack --dry-run` 文件清单只含该包内容

## 2. 核心移除与安装接入

- [x] 2.1 从 `lib/engine_meta.js` 移除 7 个内置定义，从 `lib/index.js` 移除 import、runner、凭据注册与相关旧引用，验证 `ALL_ENGINES` / `KEY_REQUIRED_ENGINES` / `TIME_ENGINES` 不再包含这 7 个 id 且其余引擎不变
- [x] 2.2 从 `lib/client.js` 的 `ENGINES`、文案/配置项和 `lib/prompt_i18n.js` 移除 7 个内置条目，验证客户端提示词预览与服务端工具行文案测试通过且不出现 `undefined`
- [x] 2.3 在 `lib/external_engines.js` 的 `INSTALLABLE_ENGINES` 添加 7 个包的白名单元数据，并在核心外部引擎凭据解析中加入旧字段兼容映射（7 个 env → 旧 settings 字段），验证设置页扩展接口返回 7 个可安装项且旧 key 仍能解析
- [x] 2.4 清理/迁移 `lib/engines` 中已搬走的 7 个文件及核心测试引用，验证核心不再导入已删除模块且无死代码残留

## 3. 测试

- [x] 3.1 更新引擎/路由/策略/提示词/客户端断言，使全量 `npm test` 通过并验证未安装扩展时 7 个引擎不在核心目录
- [x] 3.2 新增扩展包测试：逐个加载 7 个扩展包、通过 mock `fetch` 校验搜索行为、时间过滤、缺 key 跳过、非法响应处理，验证扩展协议 v1 契约测试通过
- [x] 3.3 新增核心扩展集成测试：模拟 profile `node_modules` 安装扩展包→发现/注册→设置页可安装列表→卸载清理，以及旧配置字段回退解析，验证新增断言全部通过
- [ ] 3.4 运行全量测试和隐私扫描，验证 `npm test` 全部通过、隐私扫描无阻塞命中

## 4. 文档与验证

- [ ] 4.1 更新中英文 README：核心安装命令、7 个扩展包的单独安装与一条命令同时安装示例、设置页安装方式、旧 key 兼容与升级后需安装扩展的说明，验证文档中包名/命令与实际产物一致
- [ ] 4.2 验证核心包发布文件不包含 `packages/` 内容（`npm pack --dry-run`），并验证一条命令安装核心 + 两个扩展的流程（临时 profile 或脚本模拟）
