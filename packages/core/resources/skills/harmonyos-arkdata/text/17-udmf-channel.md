# UDMF 标准化数据通路

## 能力定义

统一数据管理框架（UDMF）提供多对多跨应用数据共享通路。应用将符合标准化数据定义的 `UnifiedData` 写入通路，其他应用按标准结构读取。

导入：

```ts
import { unifiedDataChannel } from '@kit.ArkData';
```

## 公共数据通路

公共数据通路支持：

- 应用写入统一数据。
- 写入方更新和删除自己写入的数据。
- 数据访问方按 key 或通路查询。
- UDMF 统一管理数据生命周期。

原文说明公共数据通路主要用于应用间过程数据，不适合传输沙箱目录下需要权限管控的文件；系统会定期清理存入时间超过一小时的数据。

统一数据 URI：

```text
udmf://intention/bundleName/groupId
```

## ArkTS API

- `insertData(options, data, callback)`：写入并返回 key。
- `updateData(options, data, callback)`：更新已写入数据。
- `queryData(options, callback)`：查询数据。
- `deleteData(options, callback)`：删除并返回删除数据。

关键参数：

- `intention`：数据通路类型。
- `key`：更新或删除指定数据时使用。
- `groupId`：分组管理标识。

限制：

- `insertData` 和 `queryData` 不支持将 `intention` 设置为 `DRAG`。
- `updateData` 和 `deleteData` 的 `intention` 仅支持 `DATA_HUB`。
- 标准化数据通路 API 不推荐多线程调用。
- `UnifiedData` 和 `UnifiedRecord` 的结构见 `05-uds-and-content-components.md`。

## 延迟数据

原文定义 `GetDelayData` 等延迟获取能力，并明确当前只支持同设备剪贴板场景。剪贴板主流程进入 `harmonyos-basic-services-kit`，其他延迟数据场景未定义时不实现。

## 拖拽 URI 授权

原文定义的授权层级：

1. 单条数据级别。
2. `UnifiedDataProperties` 级别。
3. 默认策略。

原文列出 `NONE`、`READ`、`WRITE`、`PERSIST` 等授权选项，并规定只有文档列出的组合生效。该能力从 API version 26.0.0 起支持，且要求 Stage 模型。

`setAppShareOptions` 重复设置已有拖拽通道会产生 UDMF 错误码 `20400001`，需要先调用 `removeAppShareOptions`。

## C/C++ API

原文覆盖：

- `OH_UdmfData_Create` / `OH_UdmfData_Destroy`
- `OH_UdmfRecord_Create` / `OH_UdmfRecord_Destroy`
- `OH_UdmfOptions_Create` / `OH_UdmfOptions_Destroy`
- `OH_UdmfOptions_SetIntention`
- `OH_UdmfOptions_SetKey`
- `OH_Udmf_SetUnifiedDataByOptions`
- `OH_Udmf_GetUnifiedDataByOptions`
- `OH_Udmf_UpdateUnifiedData`
- `OH_Udmf_DeleteUnifiedData`
- `OH_UdmfData_GetRecords`
- `OH_UdmfRecord_GetTypes`
- `OH_UdmfRecordProvider_Create`
- `OH_UdmfRecordProvider_SetData`
- `OH_UdmfRecord_SetProvider`

C/C++ 需要链接 `libudmf.so`，使用完成后销毁 Options、Data、Record、Provider 及返回数组。

## 边界

- UTD 类型定义进入 `03-utd-and-custom-types.md`。
- UDS 字段和标准结构进入 `05-uds-and-content-components.md`。
- UDMF 不替代 DataShare 一对多共享。
- 文档未定义任意文件权限代理、永久公共数据存储和跨账号共享，不实现。
