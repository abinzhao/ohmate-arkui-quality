# 仓库维护与产物生成

适用于本仓库开发者、插件安装者与HAR接入方。仓库根是Node/Gradle工具工作区；`packages/OHMateDebugKit`和`tests/fixtures/OHMateIdeFixture`才是真实HarmonyOS工程。正式方案、任务状态和有效验收证据属于源码资料，不能当作构建缓存删除。

## 开发与构建

在仓库根执行：

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm test:ide
pnpm build:dist
pnpm verify:repro
```

需要Node22+、pnpm8.15.9、本机DevEco261 SDK、官方`devecocli`及API26工具链。`DEVECO_HOME`指向DevEco安装的`Contents`目录，macOS默认`/Applications/DevEco-Studio.app/Contents`；Gradle默认使用其中的JBR，编译目标JVM21。Gradle Wrapper、Kotlin和Node依赖版本由仓库文件锁定。

知识资料由`OHMATE_SKILLS_ROOT`指定，默认上一级工作区`.trae/skills`，构建时还读取`docs/acceptance/IDE-expansion-20261031/official`内已核对的官方正文。该资料根是构建前提，SDK与模型均不随包分发。首次构建需要可用的依赖下载源；`verify:repro`使用锁定离线依赖，需先完成正常安装/构建。

| 命令 | 作用 |
| --- | --- |
| `pnpm check` / `pnpm check:repo` | 类型与包边界检查；文档本地链接、命令入口和归档原文哈希检查 |
| `pnpm test` | 全部Node行为测试、Kit同源逻辑测试、知识构建与仓库维护测试；先构建Core/HAR |
| `pnpm test:ide` | Kotlin插件单元/行为测试；不启动或安装宿主 |
| `pnpm test:build` | 独立执行知识构建、清理、证据归档和打包边界测试 |
| `pnpm build:node` | 生成Core/Bridge、知识资料、独立官方HAR与接入manifest |
| `pnpm build:ide` | 生成Core后打包插件ZIP，原位置仍在`adapters/deveco/build/distributions` |
| `pnpm build:dist` / `pnpm package:dist` | 构建并整理发行文件；后者仅校验与整理已构建输出 |
| `pnpm verify:repro` | 从无构建输出的源码副本离线重建，对比原manifest及全部编译内容 |
| `pnpm verify:ide` | 核对包身份、历史证据与36项任务状态；缺证据或身份不符时退出1 |

单独测试入口`test:contracts/core/bridge/agent/crash/kit/integration`继续可用。`test:integration`会先构建Core/HAR。安装是独立操作：`pnpm install:ide`会写入本机插件目录，重启DevEco后加载；构建与打包不执行安装。

重新构建可能产生新的ZIP/HAR原始哈希。历史UI、安装、接入包与重建证据仍绑定当时的包，`verify:ide`会报告身份不符；`verify:repro`用于验证本轮重建的编译内容。确认新包的完整验收需重新采集对应专项证据，不能修改旧哈希来消除失败。

## 发行文件

`pnpm build:dist`生成以下目录，版本来自根`package.json`：

```text
dist/ohmate-0.1.0/
  ohmate-deveco-plugin-0.1.0.zip
  ohmate-debug-kit-0.1.0.har
  ohmate-integration-0.1.0.zip
  checksums.json
  SHA256SUMS
```

插件ZIP用于DevEco从磁盘安装；HAR供独立API26工程消费；接入ZIP包含`bridge.mjs`、`hvigor-plugin.cjs`、`restore.mjs`、知识资料、HAR、许可证及manifest。解包后`node restore.mjs <工程根> apply <product>`只预览接入，末尾增加`--apply`才应用；Kit模块参数、撤销与恢复见[README](../README.md#验证)。

打包先核对Core的七文件集合、原始哈希、HAR版本/API、实际插件ZIP及JAR内嵌Core。损坏、缺失或多余文件会阻止整理，不把旧输出混入发行包。临时打包目录在成功和失败时回收，只有全部检查通过才替换本版本`dist`目录。清单提供三个产物的原始SHA-256及字节数，可在发行目录执行：

```bash
shasum -a 256 -c SHA256SUMS
```

`build:node`每次重建清空自身输出；发行HAR在独立源码副本调用官方CLI，缓存身份包含源码、CLI版本、Hvigor包及构建脚本。`verify:repro`只复制构建所需输入与官方知识正文，结束后回收整个副本，保留命令日志和`build/repro-verification/result.json`。官方HAR归档元数据与SourceMap键顺序可变，验证仍核对原manifest、字节码、资源、声明与全部SourceMap数据，不承诺ZIP原始字节相同。

## 清理边界

```bash
pnpm clean --dry-run
pnpm clean
pnpm clean --dependencies
pnpm clean --dist
```

| 目录或文件 | 处理 |
| --- | --- |
| 根`build`、`coverage`，插件`build/.gradle/.kotlin` | 可重建输出及缓存，默认清理 |
| Kit与固定fixture内`build/.hvigor/.preview/.test`、生成的`BuildProfile.ets`、`.ohmate/reports` | 构建/测试输出，默认清理 |
| 固定工程内`.DS_Store` | Finder缓存，默认清理 |
| `node_modules`与固定工程`oh_modules` | 默认保留；`--dependencies`删除，之后重新安装 |
| `dist` | 默认保留；`--dist`删除全部最终产物 |
| 源码、资源、锁文件、官方正文、测试输入、验收证据、`.ohmate/recovery.json` | 保留 |

清理按固定路径执行，不跟随符号链接，不访问外部用户工程，不清理系统pnpm/Gradle/ohpm缓存或用户IDE配置。清理后历史报告中的`build`产物链接可能暂不可打开，仓库检查将它们识别为按需重建位置；有效源码/证据链接仍必须存在。重建过程产生的新日志和构建输出由下一次`clean`回收，`dist`不作为Git源码提交。

## 验收证据

`pnpm archive:evidence`将验收与UI记录中大于256KiB的JSON无损gzip压缩，以原始SHA-256命名并去重存入`docs/evidence`。官方构建输入、独立样本、ZIP测试输入和小型JSON保持原样。映射`docs/evidence-archives.json`保存每个原逻辑路径、归档路径、原SHA和原字节数；可点击的Markdown链接迁移到实际gzip文件，原证据内的路径与哈希保持原值。

运行脚本会先校验既有归档，再写入新归档、映射和链接，确认解压内容逐字节一致后才移除大JSON。重复执行不会复制已经归档的证据。需要读取旧逻辑路径时：

```bash
node scripts/evidence.mjs docs/acceptance/IDE-host/ui-result.json > /tmp/ohmate-ui-result.json
pnpm check:repo
```

`readEvidence(root, logicalPath)`返回校验过的原始字节，`verify:ide`使用该入口继续核对原始身份。gzip下载也可用标准工具解压，不需要重采宿主证据。归档不能改变成功/失败状态、性能预算或任何历史包身份。

## 专项验证工具

下列脚本仍有可复用用途，需按各自前提单独运行；不纳入默认构建或测试：

| 入口 | 用途与前提 |
| --- | --- |
| `node scripts/prepare-real-performance.mjs <真实工程根>` | 校验真实工程标记，复制只读源码到新的性能fixture；不运行原业务工程 |
| `pnpm exec tsx scripts/prepare-issue-fixtures.mts --check` | 校验原生Kit问题包fixture与保留的Crash ZIP原文一致；不带`--check`会重新生成测试输入 |
| `node scripts/prepare-device-crash.mjs` | 从固定fixture准备隔离崩溃测试工程；后续构建/设备验证另行执行 |
| `pnpm exec tsx scripts/prepare-signed-har-consumer.mts` | 使用`OHMATE_DEVICE_PROJECT`的已有签名信息准备独立HAR消费测试工程 |
| `pnpm exec tsx scripts/prepare-independent-candidates.mts <输出目录>` | 获取独立评测候选，候选不等于已审批、冻结的真值集；涉及外部下载 |
| `node scripts/verify-host-*.mjs` | 真实宿主专项检查；需独立Harness及明确临时工程，前提见[宿主验收](acceptance/IDE-host/README.md) |
| `pnpm verify:kit-device` / `pnpm verify:kit-ui <suite>` | 已签名、同源码的`OHMATE_DEVICE_PROJECT`及设备；可能安装、重启或操作测试Demo，前提见[设备记录](acceptance/IDE-expansion-20261030/runtime-device/README.md) |
| `pnpm evaluate <manifest.json>` / `pnpm evaluate:prepare` | 运行前冻结评测及准备输入，见[协议](evaluation-protocol.md) |

当前完整验收仍未通过，历史门禁为19/20项、33/36任务。前台输入法、Heap成功导出、Profiler、最低宿主、独立扫描/Crash双80%和完整设备矩阵等缺口见[候选报告](acceptance/IDE-expansion-20261031/candidate-report.md)及[最终验证索引](acceptance/IDE-expansion-20261030/final-verification/README.md)。维护、构建和自动测试通过不能替代这些专项证据。
