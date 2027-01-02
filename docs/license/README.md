# 2.0.0 切换 Apache-2.0 操作清单

仓库计划自 **`dsh-free-search@2.0.0`** 起将开源协议从 `MITNC-1.0` 切换为标准 OSI 协议 **`Apache-2.0`**（`1.x` 历史版本与标签继续保留原有协议）。贡献者授权追踪见 [Issue #269](https://github.com/DDDMUC/dsh-free-search/issues/269)。

## 1. 协议时间线与需确认范围

- `5c98712`（`2026-12-20`）之前：标准 **MIT License**（允许再授权至 `Apache-2.0`，但须保留原版权行与完整 MIT 许可声明正文）。
- `5c98712` 及之后：`MITNC-1.0`（`5c98712` 本身由仓库维护者 `DDDMUC` 提交）。
- 经核对 `5c98712..HEAD` 的 Author 与 `Co-authored-by` / `Signed-off-by` / `Acked-by` / `Reviewed-by` trailer，仅 6 位外部贡献者需要确认重新授权：
  - `@tom613951` — `906c858`
  - `@qzhengpyuan` — `8f25eed`
  - `@ToBeUnkn0wn` — `27a1d98`
  - `@elexstra` — `cd7f1f2`, `18bfd81`, `6887892`, `3e930db`, `96cc31e`, `584bea6`
  - `@AstrumPine` — `efc0a6e`
  - `@gezi-wen` — `711cc69`

## 2. 失联或未同意贡献者的处理方式

1. 先用 `git show --stat <sha>` 和 `git show <sha>` 判断改动体量。
2. 仅涉及几字符的 typo 或明显唯一解的小修复，通常不涉及可版权化的独创性表达。
3. 涉及实质逻辑的部分，在 `2.0.0` 发布前按需求/行为**独立重写**替换（避免照着原代码改写或仅重命名变量），确保代码库授权清晰。

## 3. `NOTICE` 文件写法（完整保留原 MIT 声明）

MIT 原文要求在副本或主要部分中保留原有版权声明和许可声明正文（`"The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software."`），仅写一句 `"originally licensed under the MIT License"` 不足以构成严格闭环。

切换 `2.0.0` 时，在仓库根目录新增 `NOTICE`，先说明 `5c98712` 之前代码的协议来源，并**原样附上 `5c98712~1:LICENSE` 全文**：

```text
dsh-free-search

Portions of this project contributed prior to commit 5c98712 (2026-12-20)
were originally licensed under the MIT License:

MIT License

Copyright (c) 2026 dsh-free-search contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 4. `2.0.0` 切换检查项

- [ ] 确认 [Issue #269](https://github.com/DDDMUC/dsh-free-search/issues/269) 中 6 位贡献者均已同意，或已按第 2 节处理完毕。
- [ ] 根目录 `LICENSE` 替换为标准 Apache License 2.0 全文，并新增上述 `NOTICE`（同时确认 `package.json` 的 `files` 包含 `LICENSE` 与 `NOTICE`）。
- [ ] 根目录 `package.json` 将 `"license"` 从 `"SEE LICENSE IN LICENSE"` 改为 `"Apache-2.0"`。
- [ ] `README.md` 移除 `mitncpulse` 徽章，将 `## License` 更新为 `Apache-2.0`。
- [ ] 同步更新 `packages/*` 下全部 17 个子包的 `LICENSE`（与 `NOTICE`）及各自 `package.json` 中的 `"license": "Apache-2.0"`。
- [ ] 发布前检查 `assert-package-files.mjs` 与打包产物（`npm pack --dry-run`），确保 `LICENSE` / `NOTICE` 完整入包。
