# UI 国际化、双向文本与镜像

## 依据与目标

本切片综合 `本地化开发服务.md` 的界面设计、镜像测试与 `ArkUI（方舟UI框架）- 指南04.md` 的 UI 国际化章节。目标是使文本、图标、操作顺序和布局符合 LTR 或 RTL 语言的阅读习惯。

## 设计要求

- 使用可随内容变化的弹性布局；若无法弹性调整，英文原文长度不超过 10 个字符时预留 100% 至 200% 空间，超过 71 个字符时预留 30%。
- 不假定所有语言的阅读顺序、数字分组符、日期顺序或单位表示相同。
- 有方向性的图标、页面顺序和滑动方向应随 RTL 适配；无方向性或表示真实物体的图标不应机械镜像。
- 混合文本的字符顺序由 Unicode 双向算法决定，不得自行倒序字符串。

## 方向与 Bidi

- `i18n.isRTL(locale)` 可判断区域是否为镜像语言。
- `Direction.Rtl` 强制 RTL；`Direction.Auto` 在系统语言为 RTL 时镜像。`Direction` 是文字方向，`TextAlign` 是文本在布局中的对齐位置，两者不可互换。
- 方向相关的边距、位置、边框和圆角应使用 `start` / `end`、`LocalizedEdges` 等方向语义，不以固定 `left` / `right` 代替。
- `I18NUtil.getUnicodeWrappedFilePath` 对 RTL 区域的路径加入方向控制，以保证路径展示正确。
- API 26.0.0 的 `I18NUtil.setUnicodeWrappedBidiDirection(text, 'RTL' | 'LTR')` 只为一段文本中的部分文本设置方向；对强方向字符不生效，且仅可在 Stage 模型使用。

## Canvas 与 XComponent

- Canvas 的绘制内容和坐标不会随系统语言自动镜像。
- Canvas 文本方向优先级为 `CanvasRenderingContext2D.direction`、Canvas 组件 `direction`、系统语言方向。系统语言切换后，应用需自行重新绘制。
- Canvas 文本方向对符号等文本生效，英文和数字不响应方向变化。
- XComponent 不支持组件镜像；不得据此推断 Native 绘制可自动镜像。

## 验证入口

- 翻译伪本地化使用 `en-XA`，检查截断、硬编码、字符串拼接和缺字形。
- 界面镜像伪本地化使用 `ar-XB`，检查布局、阅读方向、控件逻辑和关键操作是否符合 RTL。
- 测试区域切换属于系统应用能力；普通应用仅在系统已经切换后进行测试。

## 路由边界

- 布局组件的具体 `Localized*` / `DirectionalEdges` 类型和参数转 `harmonyos-arkui-layout-containers`。
- 文本组件和 `StyledString` 显示转 `harmonyos-text-skill`。
- HDS 组件设计转 `harmonyos-ui-design-kit`；本切片不定义 HDS 组件行为。
