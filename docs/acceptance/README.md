# 当前验收出口

当前版本见 [0.8.9 验收记录](0.8.9.md)，此前候选记录见 [0.8.9-rc.1 验收记录](0.8.9-rc.1.md)。当前公开正式版见 [0.8.8 验收记录](0.8.8.md)，历史预发行版见 [0.8.7-rc.1 验收记录](0.8.7-rc.1.md)。

[能力矩阵](STATUS.md) 和 [capabilities.json](capabilities.json) 按各自证据绑定的源码身份解释；[P4.json](P4.json) 保留其对应版本的源码证明。[DISTRIBUTION.json](DISTRIBUTION.json) 记录当前源码构建的四件套。公开分发状态查对应版本的发行记录；复核历史包时使用该标签的回执。

## 验收出口

| 出口 | 通过条件 |
|---|---|
| 当前验收出口与能力矩阵 | 15 项当前能力都有源码入口、逻辑/宿主/设备三层状态、证据范围和缺口；源码、产物与证据 hash 可核验；失效不得仍显示已验证 |
| 课题 4 证据 | 当前示例编译、双 80% 评测、Debug Kit 在 API20/API26 的设备业务、故障库构建态计数及 API20 实际运行证据齐备 |

矩阵准确表达未验收项，可以通过“矩阵一致性”出口；它不能让课题 4 证据缺口或 P0 总出口通过。独立复核与外部独立复核人已从发布流程移除，发布门禁不要求独立复核记录或外部复核人，但保留双 80% 评测指标要求（ArkUI 发现率与故障 Top1 正确率均不低于 80%），由当前自建验收评测报告 `p3-topic-accuracy` 证明。此次变更没有改变其他产品兼容承诺，也没有把已知功能缺口豁免为通过。

## 命令

```sh
pnpm acceptance:check
pnpm acceptance:refresh
pnpm run acceptance:status --write
pnpm acceptance:gate
pnpm release:check
pnpm release:readiness
pnpm run test acceptance-status.mjs
```

`release:check` 校验版本事实源、四件套产物、发行回执、P4 证据与能力矩阵是否指向同一源码；`release:receipt` 只重写回执，不替代矩阵刷新。`acceptance:check` 检查矩阵结构、完整性与产品源码身份，退出 0 表示矩阵有效。证据缺失/文件变化显示未验证，不自动重绑；产品源码变化使检查失败，旧证据成为历史。

`release:readiness` 是 C-REL 冻结前的只读准备检查，汇总目标版本冻结、发行一致性、REL-01 发行性能收据、验收矩阵、宿主/设备层级、宿主与模型证据、两条 CI 分线回执 7 项；全部就绪退出 0，存在缺证或未冻结项退出 2，存在失效/冲突证据退出 1。发布准备不再检查独立复核或外部复核人记录。

GitHub 成功作业的附件仅包含本次 `result.json`。GitCode 便携作业在日志的 `CI_RECEIPT_BEGIN` 和 `CI_RECEIPT_END` 之间保留原 JSON；提取时保留 JSON 末尾换行，并与同一作业的 `CI_RECEIPT_SHA256` 核对。将两个远端作业的原件按分线分别归档到 `.ci/evidence/<作业>/result.json`，再按最终提交运行就绪检查。

`acceptance:refresh` 从 [当前源码证明](P4.json) 和 [分发回执](DISTRIBUTION.json) 读取并核对当前四件套，再登记实际证据。可用 `--host-summary <相对路径> --host-acceptance <相对路径>` 成对登记 DevEco 收据，用 `--dsh-host <相对路径>` 登记 DSH 收据；省略时对应宿主保持未验证。刷新后运行 `pnpm run acceptance:status --write`。

`acceptance:gate` 要求矩阵有效且课题 4 证据齐备；缺证退出 2，矩阵或源码身份不一致退出 1。该命令不再接受或检查独立复核记录。

课题 4 的完整出口要求当前唯一工程和真实工程示例编译、Debug Kit 在 API20 和 API26 真正运行及故障库构建态计数证据，见[五条标准与证据](TOPIC-4.md)。配置调试签名后，运行 `node packages/QualLensDebugKit/validation/prepare-device.mjs <build下的新目录名>` 构建候选 HAP 和源码回执。安装该 HAP 后，使用 `device-switch.mjs --live-device --hap <已安装的候选HAP> --build-receipt <build-receipt.json> --output <已有目录>` 核对应用实际显示的构建 ID，所用 HAP 随 `acceptance-proof.mjs --api20-hap … --api26-hap …` 登记。缺少回执、跳过 Crash 或身份不符不会通过。

当前示例编译可复跑：

```sh
pnpm run test docs.mjs --live-build --production-compiler --export <已存在的私有输出目录>
pnpm run test docs.mjs --live-build --production-compiler --project <已有真实工程> --export <已存在的私有输出目录>
```

生产编译入口在临时副本登记示例，读取实际生效的页面表，并以真实生成的编译源码映射核对 Entry 示例参与情况。HAR 直接编译源码。两个入口均执行类型错误负向控制。未支持的契约保持 unsupported；已生成的示例不得残留 failed 或 unverified。

矩阵中历史宿主/设备结论只能按当前 artifact 与 evidence hash 核验；真实模型旧记录不会因为宿主记录重绑而升级。生成状态文件默认不执行模型、不操作设备、不写用户工程。

## 历史验收

- 正式版：[0.8.7](0.8.7.md)、[0.8.6](0.8.6.md)、[0.8.5](0.8.5.md)、[0.8.4](0.8.4.md)、[0.8.3](0.8.3.md)、[0.8.2](0.8.2.md)、[0.8.1](0.8.1.md)、[0.8.0](0.8.0.md)、[0.7.1 标签快照](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/v0.7.1/docs/acceptance/0.7.1.md)、[0.7.0 标签快照](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/v0.7.0/docs/acceptance/0.7.0.md)、[0.6.0](0.6.0.md)。
- 候选版：[0.8.7-rc.1](0.8.7-rc.1.md)、[0.8.6-rc.2](0.8.6-rc.2.md)、[0.8.6-rc.1](0.8.6-rc.1.md)、[0.8.5-rc.2](0.8.5-rc.2.md)、[0.8.5-rc.1](0.8.5-rc.1.md)、[0.8.2-rc.3](0.8.2-rc.3.md)、[0.8.2-rc.2](0.8.2-rc.2.md)、[0.8.2-rc.1](0.8.2-rc.1.md)。
