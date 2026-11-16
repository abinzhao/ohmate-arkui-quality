# 反模式与替代做法

| 反模式 | 问题 | 替代做法 |
| --- | --- | --- |
| 缺少 `entry/` 目录就判定工程非法，或凭空补建 `entry` | 误判官方多产品分层工程 | 以根 `build-profile.json5` 的 `modules[].srcPath` 为事实来源 |
| 按页面数量机械拆 HAR/HSP | 增加构建与依赖成本，无业务收益 | 按业务边界、部署单元、复用关系与团队所有权拆分 |
| 为对齐参考工程强行重构无关模块 | 扩大回归面 | 只在新代码与本次目标范围内对齐；差异记录在交付说明 |
| 直接照抄参考工程的 V1 装饰器 | 违反状态管理 V2 基线 | 借鉴结构与命名，装饰器按 V2 重写；存量迁移走 `hmos-arkui-statemgt-migration` |
| 用 `@ohos.router` 或页面内自建 `NavPathStack` | 多套导航并存、状态不一致 | 统一 `PageContext` + `PageEnum` + `router_map.json` |
| 路由名字符串散落、`buildFunction` 与 `@Builder` 名不一致 | 注册失败或跳转不到 | 三处（`name`/`buildFunction`/枚举）同步维护 |
| 路由参数用宽泛 `object` 且不校验 | 字段错位与运行期崩溃 | 具名 `interface`/`class`，接收端先校验 |
| 入口 Ability 直接写业务逻辑 | 多形态复制编排，难以统一改 | 下沉到 Ability 辅助类，多形态共用 |
| 在 `onWindowStageCreate` 里做非首屏必要工作 | 启动变慢 | 延后或并行化，先确认首屏数据依赖 |
| 监听、定时器、埋点只注册不注销 | 泄漏与非预期回调 | 注册/注销、start/stop、init/off 成对设计并在销毁路径释放 |
| 全局状态键写成裸字符串 | 跨模块冲突、改名漏改 | 集中为 `StorageKey` 常量枚举（新代码用 `AppStorageV2`） |
| UI 或 VM 直连网络、直读 `rawfile` | 边界混乱、难以测试与替换 | 统一 Service 层 + 具名请求/返回类型 + `mockdata/<deviceType>` |
| 环境地址、开关按 target 写死在业务代码 | 环境差异无法配置化 | 由 target 绑定资源目录承载 |
| 未探测直接调用新材质/新 UI 能力 | 低版本或低端设备崩溃/异常显示 | 版本与 SysCap 门控 + `CommonModifier` / `BlurStyle` 回退 |
| 安全区在多个页面各自计算并叠加 | 重复避让、布局跳动 | 启动阶段集中获取并缓存为全局模型，页面复用 |
| 直接用 `console.*` 或散落 `hilog` | 日志不可控、无法统一采集 | 统一 Logger 单例 + 稳定 `TAG` |
| 在 `build()` 中上报埋点 | 重复上报、阻塞渲染 | 可见性回调或用户事件回调中上报 |
| 只做静态阅读就声明完成 | 无验证证据 | 运行 `.trae/scripts/verify-hmos.mjs` 并附证据表 |
| 把 test target 构建成功表述为测试通过 | 误导交付 | 测试执行结果单独报告用例数与通过/失败 |
