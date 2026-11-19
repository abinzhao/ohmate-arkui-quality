# 当前验收出口

本轮增强与实际证据见 [P1实施与验收](P1.md)、[P2实施与验收](P2.md)、[P4 脚本/CI/发行物](P4.md) 与 [P5 独立准确率](P5.md)。当前 `pnpm acceptance:check`、`pnpm acceptance:gate` 与 `pnpm release:check` 均退出 0；独立复核记录已由阿斌签署、TraeCode 复核并绑定 0.2.4 源码。

[当前能力矩阵](STATUS.md) 是当前状态入口，[capabilities.json](capabilities.json) 是机器可读事实源。历史验收报告用于追溯，不覆盖这里的当前身份和分层结论。

## 两个 P0 出口

| 出口 | 通过条件 |
|---|---|
| 当前验收出口与能力矩阵 | 15 项当前能力都有源码入口、逻辑/宿主/设备/独立四层状态、证据范围和缺口；源码、产物与证据 hash 可核验；失效不得仍显示已验证 |
| 独立真实工程评测 | 真实工程/故障日志、锁文件与源码身份、独立人工真值、冻结协议、持久开发曝光、逐例运行原件、完整人工复核及双80/双90门禁齐备 |

矩阵准确表达未验收项，可以通过“矩阵一致性”出口；它不能让“独立评测”或 P0 总出口通过。此次 P0 没有改变其他产品兼容承诺，也没有把已知功能缺口豁免为通过。

## 命令

```sh
pnpm acceptance:check
pnpm acceptance:refresh
pnpm run acceptance:status --write
pnpm acceptance:gate
pnpm release:check
pnpm run test acceptance-status.mjs
```

`release:check` 校验版本事实源、四件套产物、发行回执、P4 证据与能力矩阵是否指向同一源码；`release:receipt` 只重写回执，不替代矩阵刷新。`acceptance:check` 检查矩阵结构、完整性与产品源码身份，退出 0 表示矩阵有效。证据缺失/文件变化显示未验证，不自动重绑；产品源码变化使检查失败，旧证据成为历史。

`acceptance:refresh` 优先读取当前源码身份匹配的 P4.json，缺少时读取 P3.json，刷新产物 hash 并登记本轮实际证据；没有当前证明文件或源码已变化时拒绝。旧宿主、设备和模型记录保留原源码身份，不会随刷新自动升级。刷新后再执行 `acceptance:status --write` 生成状态页。本轮 Git、SDK 可选 CI 与额外规则验证见 [P4](P4.md)。

`acceptance:gate` 缺独立评测时退出 2。只有提供合格的 v2 人工复核记录并重新执行现有冻结评测器，资格和双80/双90均通过，才退出 0：

```sh
pnpm run acceptance:gate --record build/independent-review/<packet>/reviewer-record.json
```

v2 记录的 `evaluation` 必须提供 `productSourceHash`、相对记录目录的 `outcomesPath/knowledgePath` 及其 `outcomesHash/knowledgeHash`，真实开发工程 `developmentProject` 及实际持久账本文件的 `developmentExposureHash`。结果声明不能替换账本，手写“passed”文件不能替代重算。

课题 4 的完整出口还要求当前唯一工程和真实工程示例编译、Debug Kit/API20运行及故障库构建态计数证据，见[五条标准与证据](TOPIC-4.md)。独立准确率通过不能替代这些运行和编译证据。

当前示例编译可复跑：

```sh
pnpm run test docs.mjs --live-build --export <已存在的私有输出目录>
pnpm run test docs.mjs --live-build --project <已有真实工程> --export <已存在的私有输出目录>
```

真实工程入口不创建工程副本，临时示例与 Entry 页面登记在编译后逐字节恢复；HAR 源码直接编译，不伪造页面登记。两个入口均执行类型错误负向控制。未支持的契约保持 unsupported；已生成的示例不得残留 failed 或 unverified。

矩阵中历史宿主/设备结论只能按当前 artifact 与 evidence hash 核验；真实模型旧记录不会因为宿主记录重绑而升级。生成状态文件默认不执行模型、不操作设备、不写用户工程。

## 三个真实工程的本轮观察

输入工程由用户提供，已上架状态属于用户声明。本轮读取当前工作区，不等同于上架包源码；保留 Git 基线及实际源码/配置/锁文件 hash，没有构建、安装或修改工程。

| 工程 | target / compatible API | 源码文件 | 静态发现 | 扫描状态 |
|---|---|---:|---:|---|
| hmCommunityApp（Application） | 24 / 23 | 267 | 223 | completed |
| JinYeYue | 26 / 23 | 139 | 80 | incomplete |
| travelogueApp | 26 / 20 | 297 | 27 | completed |

703 份源码，共 330 项发现，三个工程均无解析错误。JinYeYue 的 `libbutian_astro.so=file:./src/main/cpp/types/libbutian_astro` 未被当前模块范围解析器纳入，保持两条覆盖缺口。发现数量不代表真实缺陷数量，也不能换算精确率；零 high 不代表质量通过。

私有报告及复核表位于忽略的 `build/real-project-evaluation-20261115-final/`，每个工程有 `input-manifest.json`、`scan.json`、`truth-review.json` 和 `review.json`。公开矩阵固定引用汇总 hash，原始源码、签名配置、凭据和设备标识不进入报告或版本库。

可按同一入口重跑到一个不存在的新目录：

```sh
pnpm evaluation:observe build/real-project-evaluation-<new-run> <project-root-1> <project-root-2> <project-root-3>
```

## 独立评测仍需的输入

1. 非 QualLens 实现作者的人工复核人及签署。先只提供无预测的 `truth-review.json` 和原始源码，逐文件标注完整真值，包括零发现文件；在看预测前冻结真值、分母和协议。
2. 三个真实工程的脱敏故障日志及可核验来源/运行环境。无日志时 Crash Top1 分母不能成立，不能制造崩溃样例替代。
3. 新的合格冻结套件和真实开发曝光账本；固定协议后进行新的计分运行。本次先行观察没有预先冻结真值，不能追认成独立验收结果。
4. 运行后对全部案例及实际报告复核，保留失败/拒答/超时和分歧；Harmony 异构报告还需独立解释、原件 hash 与 JSON Pointer。

历史自建 `suite.json` 原文未修改。即使其元数据声明 `independent=true`，`quallens.local/self-built` 来源、模型复核和缺少 real-project manifest 都不能通过新准入。

## 复核记录

```sh
pnpm review:prepare <frozen-suite.json> <new-private-output-directory>
pnpm review:audit <reviewer-record.json>
```

默认输出在 `build/independent-review/`，不再将一次性模板写入正式文档目录。模板保持未签署，逐例字段为空；v1 记录只作历史参考，新准入要求 v2、一一匹配的全部案例和真值身份。审计通过仅表示声明与文件结构合格，人员身份、签名真实性及语义仍由外部人工证明。
