# 官方示例工程的 UI/UX 与功能实现对照

本清单把 `sample_in_harmonyos_master` 中已验证的实现映射到责任技能与规则门禁，用于"按官方做法实现同等功能"，避免自创结构与风格。落地时必须同时遵守 `harmonyos-general-design-assistant` 的默认设计系统与 `harmonyos-ux-standard-validator` 的体验标准。

## 一、页面与容器

| 参考实现 | 位置 | 责任技能 | 门禁 |
| --- | --- | --- | --- |
| 启动页（首启判断、预加载、跳转决策） | `features/abilitycommon/src/main/ets/view/SplashView.ets`、各形态 `page/SplashPage.ets` | 本技能 `03` + `harmonyos-ability-kit-stage` | 不放业务主流程；外部入口统一解析 |
| 主页与页签骨架 | `features/commonbusiness/src/main/ets/view/BaseHomeView.ets`、`model/TabBarModel.ets` | `harmonyos-ui-design-kit`（`HdsTabs`） | 页签优先 HDS；`freezeWhenInactive` 按需启用 |
| HDS 导航根容器 | 各形态 `page/*.ets` 使用 `HdsNavigation` | `harmonyos-ui-design-kit`、`harmonyos-navigation` | 不满足时回退 `Navigation` 并记录原因 |
| PC 侧边栏 | `products/pc/.../component/CustomSideBar.ets` | `harmonyos-ui-design-kit`（`HdsSideBar`） | 参考工程为自绘存量；新增宽屏导航优先 `HdsSideBar` |

## 二、列表、卡片与状态视图

| 参考实现 | 位置 | 责任技能 |
| --- | --- | --- |
| 列表卡片与卡片数据模型 | `features/commonbusiness/.../component/*Card.ets`、`model/CardData.ets` | `harmonyos-common-list-flows-skill`、`harmonyos-ui-design-kit` |
| 推荐列表 / 组件卡 / 代码实验室卡 | `features/componentlibrary/.../component/{RecommendList,ListCard,CodeLabCard}.ets` | `harmonyos-common-list-flows-skill` |
| 分组与滚动卡片 | `features/devpractices/.../component/{CategorySamples,SampleCard,SampleListCard,SampleScrollCard}.ets` | `harmonyos-common-list-flows-skill`、`harmonyos-waterflow-operations-skill` |
| Banner 轮播与进度指示 | `features/commonbusiness/.../component/{BannerCard,BannerItem,BannerProgress}.ets` | `harmonyos-swiper-skill` |
| 加载更多 / 无更多 | `common/.../component/{LoadingMore,NoMore}.ets` | `harmonyos-common-list-flows-skill` |
| 加载中 / 延迟加载 / 空态 / 失败 / 无网 | `common/.../view/{LoadingView,DelayedLoadingView,EmptyContentView,LoadingFailedView,NoNetworkView}.ets` | `harmonyos-general-design-assistant` 状态视图切片 + `harmonyos-ui-design-kit` |
| 图片预览 | `features/devpractices/.../view/ImagePreview.ets` | `harmonyos-image-skill`、`harmonyos-modal-skill` |

要求：

- 每个页面至少实现加载、内容、空态、失败、无网中实际适用的状态，并复用统一状态视图，不逐页自造。
- 长列表用稳定 key、分页与预取；列表项需要复用时用 `@Reusable` 并在 `aboutToReuse` 重置输入。

## 三、反馈与操作

| 参考实现 | 位置 | 责任技能 |
| --- | --- | --- |
| Toast | `common/.../component/Toast.ets` | `harmonyos-dialog-skill` |
| 弹窗 / 底部面板 / Web 面板 | `common/.../component/{AlertDialog,FeedbackSheet,WebSheet}.ets` | `harmonyos-dialog-skill`、`harmonyos-modal-skill` |
| 顶部导航视图 | `common/.../component/TopNavigationView.ets` | `harmonyos-ui-design-kit` |

要求：不可逆操作必须有确认或撤销；不得用 Toast 替代必要确认。

## 四、跨形态与响应式

| 参考实现 | 位置 | 责任技能 |
| --- | --- | --- |
| 断点取值 | `common/.../util/BreakpointSystem.ets`（`BreakpointType<T>.getValue(WidthBreakpoint)`） | `hmos-multidevice-screen-window-size`、`harmonyos-general-design-assistant` |
| 窗口与安全区 | `common/.../util/WindowUtil.ets` | `harmonyos-immersive-effects`、`hmos-multidevice-avoid-areas` |
| 形态差异（phone/pc/tv/wearable） | `products/<形态>` | 本技能 `01`、`hmos-multidevice-scenario-entry` |
| 卡片（服务卡片） | `features/widgetcommon`、各形态 `*formability` | `harmonyos-service-widget-skill` |
| 多设备 Mock 数据 | `resources/rawfile/mockdata/{phone,tablet,2in1}/*.json` | 本技能 `04` |

要求：响应式基于窗口尺寸/断点/交互方式，不按设备名写死分支；小窗、分屏、悬浮窗、横竖屏与折叠态需验证信息完整性。

## 五、主题、材料与媒体

| 参考实现 | 位置 | 责任技能 |
| --- | --- | --- |
| 应用级深浅色状态 | 启动阶段 `setColorMode` + 应用级状态订阅 | 本技能 `04`、`harmonyos-arkui-theme` |
| 材质门控与回退 | `common/.../util/{HdsUtil,MaterialUtil}.ets` | `harmonyos-ui-design-kit`、`harmonyos-arkui-immersive-material` |
| 图片加载与缓存 | `common/.../util/ImageKnifeUtil.ets`（`@ohos/imageknife`） | `harmonyos-image-skill`；新增三方依赖需按规则评估 |

## 六、交付前对照检查

- [ ] 页面状态视图复用统一组件，未逐页自造样式。
- [ ] 导航、页签、卡片、弹窗优先使用 HDS，回退有记录。
- [ ] 深浅色、多语言、RTL、大字体、无障碍语义已按 `harmonyos-accessibility-aging` 与体验标准校验。
- [ ] 断点与安全区来自统一工具，未在页面内重复计算。
- [ ] 每个页面在目标设备矩阵（含小窗/分屏/折叠）验证过关键路径。
- [ ] 设计校验与 UX 校验均已执行，并记录结论与未验证项。
