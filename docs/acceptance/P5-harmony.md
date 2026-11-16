# P5 问题机制来源

**工程**：JinYeYue（`/Users/bytedance/Documents/my-demo/HM/JinYeYue`，其它作者维护的真实 ArkUI 工程）
**Git 基线**：`18901f58a1992b80026c89704997e099f753c82e`
**产品**：target API 26 / compatible API 23
**源码**：139 个文件，源码哈希 `6704d8887fd2646cec01edfb0d9cda4bb168db7739848000e1867d5897643822`
**扫描**：`incomplete`（`libbutian_astro.so` 本地依赖 `file:./src/main/cpp/types/libbutian_astro` 无法解析，module-not-found），80 条静态发现

## 规则分布

| 规则 | 数量 |
|---|---:|
| ARKUI-HARDCODED-COLOR | 28 |
| ARKUI-STATE-FANOUT | 21 |
| ARKUI-NESTING-DEPTH | 18 |
| ARKUI-DISAPPEAR-STATE-WRITE | 5 |
| ARKUI-EAGER-DYNAMIC-LIST | 5 |
| ARKUI-DEPRECATED-CLIP-MASK | 2 |
| ARKUI-REDUNDANT-CONTAINER | 1 |

## 用例构造

139 个源文件逐文件审查，每个用例附带完整问题清单（mechanism、位置、证据 id）与运行原件。另有 1 个真实 AppFreeze 用例（API20 / appfreeze-thread-block），机制 `FREEZE-THREAD-BLOCK`，运行 incomplete 但机制计入检出（1/1），见 [P5-crash](P5-crash.md) 与 [P5](P5.md)。

扫描标记 incomplete 的本地依赖缺口被如实保留，未从分母剔除。
