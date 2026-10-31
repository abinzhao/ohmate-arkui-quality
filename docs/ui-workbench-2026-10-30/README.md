# 工作台交互验收 · 2026-10-30

OHMate 0.1.0。当前安装并重启加载的 ZIP SHA-256：

`e6582b0edefcbf4d8b597a74fd6f6a2bca2a0ce41cf078ac0c0dd090c4eb22ae`

正常用户 DevEco 的前台输入与泛型/动态契约提示复验见 [最新证据](./foreground/README.md)，用户插件7文件与当前ZIP一致，见 [当前安装身份](./foreground/installation.json)。详情原有空示例正文遮蔽完整原因的问题已修正。

以下批次的原始结果对应先前候选 `e0619ba6955a04f8d9f3d85654673d0a400db7d9660b5dba3558c7e01d6df193`，保持原始身份。其用户与隔离插件7文件一致，见 [先前安装身份](./installation.json)；该批次结束时正常用户实例尚未重启。

| 验证 | 结果与证据 |
| --- | --- |
| 类型与模块边界 | `pnpm check` 通过 |
| Contracts / Core / Crash / Bridge / Integration / Kotlin | 4 / 22 / 12 / 4 / 4 / 29，共75项通过；[结果](./verification-result.json)、[日志](./verification.log) |
| 最终候选构建与 Kotlin 回归 | 通过；[构建日志](./build.log) |
| 原生页面与任务交互 | 7组通过；[原始结果](../evidence/57f03b2ed5a0638ff131926430e0ef6aaaeb05c33b04923fc95448a873204a73.json.gz) |
| 扩展 utils 真实 API26 编译 | 12个示例全部通过；[清单](./examples-result.json)、[编译日志](./examples-build.log) |
| 离线 HTML 浏览器验证 | 260 / 390 / 760 / 1440px无横向溢出，目录、参数、编译状态与锚点返回通过；[结果](./html-browser-result.json) |
| `/`、`@` 的前台输入候选 | 原隔离批次未验：[摘要](./completion-unverified.json)、[早期原始观察](../evidence/9de33da8ef144da658c4c9c658038f64f985c3b53495b68dc46420cb81d19cd4.json.gz)。当前正常用户实例补验通过，见 [前台输入与契约复验](./foreground/README.md) |

原生7组覆盖输入区和下拉布局、800px历史断点、草稿与确切任务取消、文档空生成/搜索/详情/预览/返回、文档进度/失败保留目录/恢复、二级设置与工具识别/多模型/记忆规则、未保存返回、深浅主题及100%–200%缩放。长代码行额外逐字符检查实际绘制位置，完整正文保持在阅读视口内。

HTML 目录使用真实浏览器点击；长页返回使用浏览器 DOM 链接 `click()`，CLI坐标点击未可靠命中。此验证证明离线文档展示与链接行为，不代表 ArkUI 组件运行时预览、读屏器或最低宿主兼容。模型仅验证配置和切换，独立生成质量尚未验收。泛型、动态成员、对象展开和外部重导出仍逐项保留不完整说明。

## 主要截图

- [360px输入区](./02-home-360-scale-1.png)、[1200px历史与对话](./07-home-1200-scale-1.png)、[200%缩放](./19-home-720-scale-2.png)。
- [文档空状态](./08-documents-420-scale-1.png)、[完整换行的契约详情](./09-documents-420-scale-1.png)、[失败提示与旧目录](./10-documents-420-scale-1.png)。
- [260px设置](./11-settings-260-scale-1.png)、[1200px设置](./13-settings-1200-scale-1.png)、[记忆规则](./14-settings-420-scale-1.png)。
- [HTML桌面](./html-1440.png)、[HTML手机](./html-390.png)、[实际生成的离线文档](./components.html)。

全部截图的原始宿主结果ID见 [截图索引](./screenshots.json)。

## 复验

使用独立验收插件及全新真实 fixture 副本；临时工程必须位于输出目录内，工程名遵循 `project-*`。初始化方式沿用 [宿主验收](../acceptance/IDE-host/README.md)。

```bash
node scripts/gradle.mjs hostVerificationJar
OHMATE_HOST_OUTPUT=<隔离输出目录> OHMATE_HOST_PROJECT=<全新fixture副本> \
  OHMATE_UI_SKIP_COMPLETIONS=1 node scripts/verify-host-ui.mjs
```

具备稳定前台焦点后，用 `OHMATE_UI_COMPLETIONS_ONLY=1` 单独验候选，或不传范围开关执行完整脚本。范围通过不能替代完整验收。

扩展编译使用真实 fixture 临时副本，将 [AdditionalUtils.ts](./AdditionalUtils.ts) 放入副本 `entry/src/main/ets/utils`，运行 `pnpm verify:examples <副本路径>`。浏览器验收要求本机已安装 agent-browser：

```bash
node docs/ui-workbench-2026-10-30/verify-docs-browser.mjs
```

此目录与先前 UI 参考改版、36项 IDE 整体验收各自记录范围和候选身份，不更新独立评测或最低宿主的未完成状态。
