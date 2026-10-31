# 正常 DevEco 前台输入与契约提示

DevEco Studio 26.0.0.821，OHMate 0.1.0。安装、重启和7个发行文件核对通过：[安装身份](./installation.json)。ZIP SHA-256 为 `e6582b0edefcbf4d8b597a74fd6f6a2bca2a0ce41cf078ac0c0dd090c4eb22ae`。

仅修改 DocumentPanel：示例正文为空或空白时回退到完整 `reason`。Core、Bridge、Composer 保持先前候选的内容。

| 验证 | 可观察结果 |
| --- | --- |
| `/` 候选 | 显示白名单命令；[原生弹出窗口](./slash-screenshot.txt.png) |
| 过滤 | `/do` 只剩 `/docs`；[截图](./filter-candidate-final.txt.png)、[原生观察](./filter-candidate-final.txt) |
| Down / Up / Enter | 选择索引 0→2→1，再 Down+Enter 得到 `/docs`；[Down](./slash-down.txt)、[Up](./slash-up.txt) |
| Esc | 保留 `/do`，弹出窗口关闭，输入焦点保留；[观察](./slash-escape.txt)、[截图](./slash-escape.txt.png) |
| `@` 候选 | Shift+2 输入 `@` 后出现18个工程文件；[观察](./at-popup.txt)、[截图](./at-popup.txt.png) |
| 文件过滤与引用 | `@q` 只匹配 QualityCard / QualityMath；Down+Enter 插入 `@"entry/src/main/ets/utils/QualityMath.ets"` 并显示引用；[过滤](./at-filter.txt.png)、[引用](./reference-ax.jpg) |
| 泛型详情 | 完整显示“泛型调用不在示例支持矩阵中; value: T 无安全示例值”；[修复前](./generic-before.jpg)、[修复后](./generic-after.jpg) |
| 动态成员详情 | 显示“动态或非标识符成员仅提供源码契约”；[截图](./dynamic-after.jpg) |
| 整体状态 | 6个契约、2条 missing、`incomplete`；两项 `unsupported` 示例正文为空；[原始报告](./report.json)、[目录](./catalog.jpg) |
| HTML | 浏览器中的泛型、动态成员与完整性说明一致；[实际 HTML](./components.html)、[浏览器结果](./browser-result.json) |
| Kotlin / 构建 | `pnpm test:ide` 29/29，`pnpm build:ide` 退出0；[结果](./kotlin-result.json)、[日志](./build-and-test.log) |

泛型、动态成员测试输入仅在临时真实 API26 fixture 中加入，[源码](./IncompleteContracts.ts) 留档。报告是实际点击“生成组件文档”的产物；HTML 来自同一报告，未编造可编译调用。

输入使用 Computer Use `press_key`，JVM 探针读取真实焦点、原生候选列表与屏幕像素。独立重量级弹出窗口没有包含在主窗口截图中，使用实际屏幕区域截取补证。最终过滤验证前在已激活窗口用有界 `requestFocusInWindow` 获取实际输入焦点，没有通过设置 Swing 文本或 ActionMap 代替输入。鼠标独立获取焦点的全部路径不纳入本次通过结论。

原始失败观察仍保留，包括简体拼音预编辑、代理控件焦点与过期根错误；Robot 键盘和鼠标驱动尝试未取得可确认成功，不计通过。原始摘要见 [结果](./result.json)。输入源恢复为简体拼音，正常 DevEco 留在组件文档页。

本次仅补齐当前正常宿主的符号输入和不完整说明。最低宿主、读屏器、独立评测、真实 ArkUI 组件运行时，以及36项整体验收的剩余内容仍未验证。先前页面/缩放/示例编译批次的原始证据继续对应原候选。
