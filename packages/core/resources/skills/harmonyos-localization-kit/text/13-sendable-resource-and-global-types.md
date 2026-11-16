# 可发送资源与全局资源类型

## Resource 与 SendableResource

- global `Resource` 表示包名、模块名、资源 ID、资源类型和可选参数；可通过 `$r(...)` 获取。
- `SendableResource` 实现 `ISendable`，用于多线程场景的资源信息传递。
- `sendableResourceManager.resourceToSendableResource(resource)` 将 `Resource` 转为 `SendableResource`。
- `sendableResourceManager.sendableResourceToResource(resource)` 在线程侧转回 `Resource`，再作为资源管理接口参数。
- 转换接口 API 12 起支持，并按原文返回 `401` 处理参数类型或校验失败。

## 资源 ID 与类型

- 应用资源 ID 区间：`0x01000000` 至 `0x06FFFFFF`、`0x08000000` 至 `0xFFFFFFFF`。
- 系统资源 ID 区间：`0x07000000` 至 `0x07FFFFFF`。
- 资源类型：color `10001`、float `10002`、string `10003`、plural `10004`、boolean `10005`、intarray `10006`、integer `10007`、pattern `10008`、strarray `10009`、media `20000`、rawfile `30000`、symbol `40000`。
- `Resource.params` 可含资源名、格式化替换值或复数数量；`SendableResource.params` 为可发送的字符串或数字集合。

## 边界

- 该转换不创建资源副本、不读取资源内容，也不替代 TaskPool/Worker 的线程创建、任务提交或生命周期管理。
- `RawFileDescriptor` 只描述 rawfile 在 HAP 中的 `fd`、起始偏移和长度，不能跨用为 `Resource` 或通用文件描述符。
- 线程间传递完成后仍须在目标线程使用 ResourceManager 的合法接口读取资源。
