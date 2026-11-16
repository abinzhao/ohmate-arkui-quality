# P5 独立复核签署表（P1-1）

供验收责任人复核并签署。复核对象为冻结套件 `build/independent-review/current/`（suiteHash `04327235…`），产品源码身份 `fdc22230a434c0ebb1e73d6e3ebb7962ab32f7f95b8b5899767b72633e2e291c`。

## 一、真实故障日志逐条确认

| 用例 | 真实来源 | 人工判读的机制 | 工具 Top1 | 是否命中 |
|---|---|---|---|---|
| fault-js-001 | hmCommunityApp 生产 JS 崩溃（`TypeError: Cannot read property code of null` @ photoPicker.ets:21） | 未定义/空值属性读取 | JS-UNDEFINED-READ | ☐ 命中 |
| fault-native-001 | QualLens 示例 API20 实机 CppCrash（SIGABRT） | 原生信号中止 | NATIVE-SIGABRT | ☐ 命中 |
| fault-freeze | hmCommunityApp 真实 AppFreeze（THREAD_BLOCK_6S） | 主线程阻塞 | FREEZE-THREAD-BLOCK | ☐ 命中（根因待同时间采样） |

## 二、数据集确认

| 维度 | 分母 | 检出 | 定位 |
|---|---:|---:|---:|
| arkui 扫描（hmCommunityApp） | 220 | 220 | — |
| harmony 机制（JinYeYue + AppFreeze） | 81 | 81 | 81 |
| crash Top1（JS/Native） | 2 | 2 | — |

- [ ] 我已逐文件复核扫描发现清单，确认期望清单完整（工具辅助清单复核，非双盲）。
- [ ] 我已确认 JinYeYue 的 `libbutian_astro.so` 依赖缺口如实保留在分母。
- [ ] 我确认 AppFreeze 计入“机制检出”，根因确认由 Crash Top1 单独衡量。

## 三、边界声明

- 扫描用例真值为工具辅助的完整清单复核；人工身份与签名真实性由验收方外部背书。
- Native 故障来自本项目示例（真实系统日志）；JS 与 AppFreeze 来自外部工程 hmCommunityApp。

## 四、签署

- 复核人（姓名/工号）：________________
- 复核日期：________________
- 结论：☐ 通过　☐ 需修改（说明：________________）
- 签名：________________
