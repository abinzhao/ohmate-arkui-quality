# 18 启动与资源性能

来源：`docs/关键场景示例.md` L4464-L7462

## 冷启动阶段

文档将应用冷启动划分为：

1. 应用进程创建与初始化。
2. Application 与 Ability 初始化。
3. Ability / AbilityStage 生命周期。
4. 加载并绘制首页。
5. 网络数据二次刷新。

冷启动排查应优先使用 DevEco Studio Profiler 的 Launch 场景分析，定位文件加载、文件执行、生命周期回调、首页布局和首帧耗时。

## 生命周期耗时约束

- `AbilityStage.onCreate`、`UIAbility.onCreate`、`onWindowStageCreate`、`onForeground`、自定义组件 `aboutToAppear` 等生命周期中，不建议执行复杂计算、同步文件读写或串行等待耗时任务。
- 不需要立即等待结果的任务应延迟、异步或放到 TaskPool / Worker 等并发能力中处理。
- 冷启动强相关文件与非冷启动强相关文件应拆分；避免首页静态导入二级页面或非首页重模块。

路由：生命周期 API 转 `harmonyos-ability-kit-stage`，启动配置转 `harmonyos-app-config`。

## 模块与导入

- 多层 `export *` 与统一出口文件可能导致冷启动阶段加载/执行非首页相关文件。
- 可通过拆分 HAR 导出文件，或首页导入冷启动所需文件时展开完整路径，减少冷启动阶段 `.ets` 文件执行耗时。
- 单 HAP 且没有按需加载诉求时，业务组件和公共组件建议使用 HAR；HSP 动态加载会增加启动阶段 IO 与运行耗时。多包场景下，HSP 可减少重复代码和资源拷贝，需结合包体积与启动耗时评估。

## 包体积

- `module.json5` 的 `compressNativeLibs` 可用于压缩 native so 库，减小包体积。
- ohpm 1.4.0 可在项目级 `oh-package.json5` 使用 `overrides` 替换依赖版本；配置在模块级不生效。
- 多包场景下，HSP 可共享代码和资源，减少多个 HAP/HSP 中重复 HAR 拷贝。

## 内存

- `onMemoryLevel()` 可在 `AbilityStage`、`UIAbility`、`EnvironmentCallback` 中监听系统内存变化，但后台已冻结应用的这些回调不可触发。
- 可使用 `util.LRUCache` 缓存图片、网络请求结果等频繁访问数据，并在内存紧张时清理缓存。
- 对象生命周期应明确：创建资源、订阅监听、打开文件或网络连接后，应在对应生命周期中释放。

## 图片资源加载

- 预置图片资源可通过纹理压缩减少运行时 CPU 解码和纹理生成开销，但会增加编译时间，并可能导致包体积变化。
- 对包体积敏感时，文档建议优先对 `.png` 图片做纹理压缩；`.jpg` / `.webp` 选择高频或关键帧资源处理。
- 非预置图片可在使用前进行尺寸压缩、GIF 降分辨率、CDN 参数优化，优先考虑 `.webp`。
- `Image.autoResize(true)` 可根据显示区域决定绘制图源尺寸，有利于减少内存占用。

## 不实现内容

- 不推断统一冷启动耗时阈值、包体积收益或所有设备上的纹理压缩效果。
- 不扩写 hvigor 纹理压缩字段全集；具体配置需按构建配置文档和项目现有结构处理。
