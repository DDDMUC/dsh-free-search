# 测试与离线自检

所有断言都在 `tools/assert-*.mjs` 中，零外部测试框架、无网络依赖：

```sh
npm test
```

当前全量：**173 个脚本，2399 项检查**（1.3.8）。

`npm test` 实际执行 `node tools/run-assertions.mjs`，会按文件名顺序运行 `tools/assert-*.mjs` 并汇总。单个文件也可以直接跑：

```sh
node tools/assert-keyed-extensions.mjs
node tools/assert-mcp-extensions.mjs
node tools/assert-parallel-ask.mjs
```

## 覆盖范围

- **引擎目录与路由**：内置 36 个引擎、18 个免 key 引擎、10 个扩展引擎（含 `openai` / `gemini` / `claude` 模型内置搜索）的边界；语言池、Auto 路由、意图重排、回退顺序、冷却与失败分类。
- **各引擎实现**：`assert-engines.mjs`、`assert-brave.mjs`、`assert-baidu.mjs`、`assert-zhipu.mjs`、`assert-yandex.mjs`、`assert-yuanbao.mjs`、`assert-serp-engines.mjs`、`assert-searchapi.mjs`、`assert-serpapi.mjs`、`assert-tapline.mjs`、`assert-youcom.mjs` 等。
- **扩展引擎**：
  - `assert-external-engines.mjs`：发现规则、manifest 校验、入口越界保护、坏包隔离、结果归一化；
  - `assert-webz-engine.mjs`：Webz 扩展包契约与请求/解析；
  - `assert-keyed-extensions.mjs`（16 条）：7 个 keyed 扩展包的 manifest、id/label/time/requiresKey、核心移除、安装白名单、profile 发现/卸载清理、旧凭据字段映射；
  - `assert-model-extensions.mjs`（9 条）：`openai` / `gemini` / `claude` 扩展包契约、请求/解析、非敏感 options、Gemini key 别名、显式专用路由、旧 key、MCP 扩展加载；
  - `assert-engine-migrations.mjs`：升级迁移清单、版本边界、凭据探测、幂等、失败兜底与自动安装结果；
  - `assert-mcp-extensions.mjs`（6 条）：MCP 从目录发现扩展、schema enum、实际调用、缺 key、doctor、`MCP_EXTENSIONS_DIR`。
- **MCP**：`assert-mcp.mjs`（协议协商、14 工具 schema、显式付费引擎、错误处理）、`assert-mcp-response-cap.mjs`、`assert-parallel-mcp.mjs`、`assert-mcp-extensions.mjs`。
- **抓取与安全**：`assert-fetch-*.mjs`、`assert-fetch-ssrf*.mjs`、`assert-fetch-proxy*.mjs`、`assert-fetch-pdf.mjs`、`assert-fetch-chain.mjs`、`assert-parallel-ask.mjs`（9 条）、`assert-parallel-fetch.mjs`（11 条）。
- **学术**：`assert-scholar-*.mjs`、`assert-dblp-challenge.mjs`、`assert-domain-*.mjs`、`assert-vertical.mjs`。
- **设置页与提示词**：`assert-prompt-*.mjs`、`assert-tool-language.mjs`、`assert-tool-detail-preview.mjs`、`assert-ui-locale.mjs`、`assert-mobile-layout.mjs`、`assert-multikey-layout.mjs` 等。
- **打包与发布**：`assert-package-files.mjs` 检查 `files` 白名单不会漏掉被 import 的模块；`assert-upgrade-version.mjs`、`assert-upgrade-version.mjs`、`tools/release.mjs` 覆盖版本升级。

## 数据安全

- 测试使用临时目录/临时文件；`lib/write_guard.js` 限制断言进程只写系统临时目录。
- 涉及活动记录的测试通过 `DSH_FREE_SEARCH_ACTIVITY_NO_PERSIST=1` 关闭落盘。
- 发布前运行全量测试与隐私扫描；扫描命中会阻止推送/提交。

## 扩展包自检

每个扩展包都可以独立打包检查：

```sh
cd packages/brave-engine && npm pack --dry-run
```

包内只有 `lib/<id>.js`、`README.md`、`package.json`，不包含核心 `lib/` 其他内容。
