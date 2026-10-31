# 标题栏入口与输入框外观验证

宿主为 DevEco Studio 26.0.0.821 / DS-261.23567.138.36.2600821，候选版本0.1.0。仅使用独立临时工程副本验证。

任务历史、新会话、组件文档、设置四个入口持续显示。此前四个动作仍在代码中注册，但DevEco新UI在工具窗口失焦、鼠标未悬停时隐藏标题栏按钮；OHMate组件现设置宿主 `DONT_HIDE_TOOLBAR_IN_HEADER`，不改变其他工具窗口或IDE全局设置。

新增、设置、文档、返回、关闭使用宿主标准图标，发送使用白色向上箭头。输入框采用更柔和的底色、圆角和留白，移除内部横线，模型选择器紧凑右对齐。输入框获取焦点后显示蓝色边缘，切到模型选择或发送仍保持焦点提示，离开后恢复；焦点不改变布局尺寸。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 六个宽度260/360/520/800/801/1200px、无悬停四入口常显、原生四按钮跳转、深浅、150%/200%缩放 | 通过 | [12组专项记录](../../evidence/b2529d9f361c9fabc57e805387eed233287669c1e4633c6787e2d8a88fd8e716.json.gz) |
| 焦点边框渲染、模型选择器打开/关闭 | 通过 | 同上，`focus-style`仅作绘制验证 |
| 正式面板回归：引用移除与迟到拒绝、五Tab表单、文档换行、主题与缩放 | 通过 | [正式面板记录](../../evidence/4ceeca0e15482663f8c3ecb33df8ccf0923cf346b0020283771d37401beeb6fa.json.gz) |
| Kotlin行为测试 | 55/55通过 | `pnpm test:ide`；焦点回归先取得失败再实现 |
| 类型与依赖边界、构建与安装 | 通过 | `pnpm check`、`pnpm build:ide`、`pnpm install:ide` |
| 用户安装文件、隔离JAR、内置Core与ZIP及manifest一致 | 通过 | [包核验](./package-result.json) |

截图：[原生标题栏](./screenshots/toolbar.png)、[焦点边框渲染](./screenshots/input-focus-rendering.png)、[未聚焦](./screenshots/input-rest-rendering.png)、[浅色](./screenshots/input-light-rest.png)、[260px](./screenshots/home-260.png)。

独立窗口无法取得真实前台焦点：Computer Use返回隐藏窗口和菜单，宿主 `hostActive=false`、`commandFocused=false`。焦点边框截图由验收插件投递FocusEvent取得，不能作为真实鼠标聚焦或键盘候选通过证据。行为测试确认焦点提示在输入区内部迁移时保留、离开时清除。中文布局、读屏器和最低宿主未在本轮复验。

临时隔离配置初次打开时出现宿主 `DarculaTabbedPaneUI.ensureSelectedTabIsVisible` 递归错误，鼠标移开后可继续；未修改该无关宿主实现。正式回归期间未扩大对该既有问题的结论。

新版已安装到DevEco用户插件目录，旧插件备份在plugins之外。正常用户实例需要重启加载，隔离宿主已验证同一JAR。总任务状态和旧候选全量验收身份保留原范围。
