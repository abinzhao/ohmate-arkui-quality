/** 随产品提供的全局默认规则；名称与正文共同进入规则身份，变更后可被来源复核识别。 */
export const DEFAULT_GLOBAL_RULES_NAME = 'harmonyos-default.md';

export const DEFAULT_GLOBAL_RULES = `# HarmonyOS ArkTS 默认规则

- 使用 ArkTS 严格类型，显式声明组件、接口与返回值；不使用 any 或隐式断言绕过类型检查。
- 新代码使用状态管理 V2（@ComponentV2、@Local、@Param、@Monitor），不引入 V1 装饰器。
- @Entry 组件保持单一 build 根节点；长列表使用 LazyForEach 或 Repeat 并复用组件，避免在 build 内创建对象、函数或执行重计算。
- 定时器、监听、动画与系统句柄在 aboutToDisappear 或对应清理方法中成对释放；异步任务归属可取消的服务。
- 不在布局回调中执行同步 IO、大对象分配或全量刷新；耗时操作用 TaskPool 或 Worker。
- 图片声明明确尺寸并按需解码；避免无界缓存与整页级状态刷新。
- 权限按最小范围声明，调用前检查授权状态；敏感数据不写入日志、配置或提示词。
- 修改范围保持最小，不改变无关文件；新增依赖、权限或路由必须说明理由并给出验证方式。
`;
