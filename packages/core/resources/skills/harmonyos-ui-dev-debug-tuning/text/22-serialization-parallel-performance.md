# 22 序列化与并行化性能

来源：`docs/关键场景示例.md` L11254-L12049

## TurboTransJSON

- 文档将 TurboTransJSON 定位为高性能 JSON 序列化/反序列化方案。
- 其能力包括编译器代码生成、`@Serializable`、`@SerialName`、`@Required`、`@Transient`、与 Sendable / 状态管理协同、大 JSON 文件懒加载、JsonPointer 局部访问和 ArrayBuffer 直接读取。
- 大文件解析场景中，应使用异步接口避免主线程阻塞导致 AppFreeze。

边界：当前仓库没有独立 TurboTransJSON skill，本切片只记录选型和场景，不扩写插件配置、装饰器全集或 API 签名。

## TurboTransProtobuf

- 文档将 TurboTransProtobuf 定位为高性能 Protocol Buffers 解析方案。
- 它通过 Native 层优化与编译期代码生成，兼容 proto2 / proto3。
- 编译插件基于 `.proto` 文件生成 ArkTS 类型文件，并可配合 Sendable 用于线程间数据传输。
- 大数据解析应避免在主线程直接处理，优先在子线程中分片、重组、反序列化。

边界：当前仓库没有独立 TurboTransProtobuf skill，本切片只记录场景，不扩写插件使用细节。

## TaskPool 与 Sendable

- 并行化改造前需识别对象持有关系、线程边界和全局对象访问路径。
- 状态管理装饰器对象无法直接在子线程中执行；需要拆出可发送的数据模型或配置对象。
- Sendable 对象及其成员必须均为 Sendable 类型。
- 网络库配置、全局配置等跨线程访问数据，应抽取为 Sendable 类或可发送结构。
- 文档明确此类并行化和 Sendable 改造基于 ArkTS，不适用于特别底层的框架场景。

## 与状态管理 V2 的关系

- UI 状态仍由 V2 状态管理负责；需要跨线程处理的数据应转为 Sendable 或独立数据模型，避免把 UI 状态对象直接送入子线程。
- `@ObservedV2` / `@Trace` 负责 UI 观测语义，不等于 Sendable 跨线程语义。

## 不实现内容

- 不新增 TurboTransJSON / TurboTransProtobuf API 文档或示例代码。
- 不把普通对象跨线程传递包装成可行方案；未满足 Sendable 约束时必须说明不可直接跨线程。
- 不编造 Axios 或网络库在 ArkTS 子线程中的通用支持矩阵。
