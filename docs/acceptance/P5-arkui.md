# P5 ArkUI 扫描发现率来源

**工程**：hmCommunityApp（`/Users/bytedance/Documents/my-demo/HM/hmCommunityApp/Application`，其它作者维护的真实 ArkUI 工程）
**Git 基线**：`6b691be264fa2ad3bb4331d935476eb5c976b29f`
**产品**：target API 24 / compatible API 23；模块 `ArkTSEditorPreviewer`(har)、`entry`(entry)
**源码**：267 个文件，源码哈希 `015b32db7b8d14368c2b62a64653c1c53a284da282ac515c82d37cb2b2575508`
**扫描**：`completed`，223 条静态发现，0 缺失，0 错误

## 规则分布

| 规则 | 数量 |
|---|---:|
| ARKUI-NESTING-DEPTH | 87 |
| ARKUI-HARDCODED-COLOR | 32 |
| ARKTS-ASYNC-RETURN-TYPE | 26 |
| ARKUI-EAGER-DYNAMIC-LIST | 24 |
| ARKUI-FOREACH-MISSING-KEY | 15 |
| ARKUI-DEPRECATED-CLIP-MASK | 7 |
| ARKUI-SDK-MEMBER-VERSION | 7 |
| ARKTS-NO-ANY-UNKNOWN | 6 |
| ARKUI-STATE-FANOUT | 3 |
| ARKUI-PARAM-MUTATION | 3 |
| 其余 10 条规则 | 13 |

## 用例构造

按文件内容去重后逐文件扫描，共 266 个内容唯一的扫描用例（267 文件中含 1 组同内容文件）。每个用例的输入文本、内容哈希与逐文件发现清单保存在复核目录 `inputs/hmCommunityApp/` 与 `runs/` 下。期望发现清单由复核者在真值冻结后逐条确认，见 [P5](P5.md) 的方法说明。

来源 URL 与逐例 `sourceHash` 见 `build/independent-review/p5-v7/suite.json` 的 arkui 数据集。
