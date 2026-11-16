# 标准化数据结构与内容卡片

## UDS 概念

Unified Data Structure（UDS）针对部分 UTD 类型定义统一的数据内容结构。应用间使用同一 UDS 交互时，接收方可以按统一字段解析，常用于跨应用、跨设备和拖拽。

原文列出的 ArkTS 标准结构包括：

- `PlainText`：`general.plain-text`
- `Hyperlink`：`general.hyperlink`
- `HTML`：`general.html`
- `OpenHarmonyAppItem`：`openharmony.app-item`
- `ContentForm`：`general.content-form`

## ArkTS 统一数据对象

导入：

```ts
import { uniformDataStruct, uniformDataChannel, uniformTypeDescriptor } from '@kit.ArkData';
```

典型流程：

1. 创建标准结构对象，例如 `PlainText` 或 `Hyperlink`。
2. 使用 `UnifiedRecord` 关联 UTD 类型和结构对象。
3. 使用 `UnifiedData` 组织一条或多条记录。
4. 通过 `addRecord` 添加记录。
5. 使用 `getRecords` 读取记录。
6. 根据记录类型取得对应结构并解析字段。

标准结构可能包含 `uniformDataType`、文本内容、摘要、链接、描述和扩展 `details` 等字段；具体字段必须按对应结构定义使用。

## C/C++ UDS

原文要求链接：

- `libudmf.so`
- `libhilog_ndk.z.so`

常见头文件：

```cpp
#include <database/udmf/uds.h>
#include <database/udmf/udmf.h>
#include <database/udmf/udmf_meta.h>
#include <database/udmf/udmf_err_code.h>
```

原文示例覆盖：

- `OH_UdmfData_Create` / `OH_UdmfData_Destroy`
- `OH_UdmfRecord_Create` / `OH_UdmfRecord_Destroy`
- `OH_UdsPlainText_Create` / `OH_UdsPlainText_Destroy`
- `OH_UdsPlainText_SetContent` / `OH_UdsPlainText_GetContent`
- `OH_UdmfRecord_AddPlainText` / `OH_UdmfRecord_GetPlainText`
- `OH_UdsFileUri_Create` / `OH_UdsFileUri_Destroy`
- `OH_UdsFileUri_SetFileUri` / `OH_UdsFileUri_SetFileType`
- `OH_UdmfRecord_AddFileUri` / `OH_UdmfRecord_GetFileUri`
- `OH_UdmfData_AddRecord`

C/C++ 使用完成后必须销毁结构体、记录和统一数据对象。

## ContentFormCard

`UdmfComponents` 从 API version 20 起提供内容卡片组件，用于展示 `ContentForm` 标准数据。

原文定义的主要入参：

- `contentFormData`：内容卡片数据。
- `formType`：卡片类型。
- `formWidth`、`formHeight`：可选尺寸。
- `handleOnClick`：点击回调。

卡片可展示标题、描述、应用图标、应用名称、跳转链接和缩略图。该组件不是 HDS 组件，页面承载仍必须执行 HDS 优先、设计和 UX 校验。

## 边界

- UDS 负责统一结构，不负责文件内容解析。
- UTD 类型识别见 `03-utd-and-custom-types.md` 和 `04-utd-prebuilt-types.md`。
- UDMF 写入、查询、更新、删除和生命周期见 `17-udmf-channel.md`。
- 未定义的标准结构、字段和卡片行为不实现。
