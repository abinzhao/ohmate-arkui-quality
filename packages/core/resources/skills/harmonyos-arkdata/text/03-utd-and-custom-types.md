# UTD 标准化数据类型与自定义类型

## 能力定义

Uniform Type Descriptor（UTD）用于统一描述数据类型，解决文件后缀、MIME Type 等描述方式不一致的问题。UTD 适合文件预览、文件分享、拖拽和跨应用/跨设备数据识别场景。

UTD 类型按层级关系组织：

- `general.entity`：物理存储类型，如文件和目录。
- `general.object`：逻辑内容类型，如图片、网页和日历。
- 一个类型可以同时归属于多个上层类型。
- 类型层级不能形成环形依赖。

## TypeDescriptor 属性

原文定义的主要属性：

| 属性 | 含义 |
| --- | --- |
| `typeId` | 类型唯一标识 |
| `belongingToTypes` | 归属的上层类型列表 |
| `description` | 类型简要说明 |
| `referenceURL` | 类型参考链接 |
| `iconFile` | 默认图标路径，可为空 |
| `filenameExtensions` | 关联文件后缀列表 |
| `mimeTypes` | 关联 MIME 类型列表 |

## 应用自定义类型

- 自定义类型可以继承预置 UTD 或其他已存在的自定义类型。
- `TypeId` 应由应用或组织标识和具体类型名组成，原文示例使用 `com.company.xxx` 形式。
- `BelongingToTypes` 可以配置多个已存在类型，但不能指向自身，也不能形成环形依赖。
- 自定义类型注册后，其他应用可以通过引用配置使用；引用应用需要在自己的配置文件中声明被引用的类型。

## `utd.json5` 约束

- 文件放置在 `entry/src/main/resources/rawfile/arkdata/utd/utd.json5`。
- 文件应配置在类型为 `entry` 的 HAP 中。
- 发布方使用 `UniformDataTypeDeclarations`。
- 引用其他应用类型使用 `ReferenceUniformDataTypeDeclarations`。
- 自定义类型的后缀以 `.` 开头；原文给出后缀、MIME、描述和链接的长度限制，写入时必须按 API 版本文档核对。
- DevEco Studio 可对配置字段进行格式校验，但不能替代类型层级和依赖关系检查。

## ArkTS 关键 API

模块导入：

```ts
import { uniformTypeDescriptor } from '@kit.ArkData';
```

原文给出的常用能力：

- `getTypeDescriptor(typeId)`：获取类型描述对象。
- `getUniformDataTypesByFilenameExtension(extension, belongsTo?)`：按文件后缀查询类型 ID。
- `getUniformDataTypesByMIMEType(mimeType, belongsTo?)`：按 MIME 查询类型 ID。
- `equals()`：判断两个类型描述是否相等。
- `belongsTo(type)`：判断归属关系。
- `isLowerLevelType(type)`：判断是否为低层级类型。
- `isHigherLevelType(type)`：判断是否为高层级类型。

## C/C++ 关键 API

原文 UTD NDK API 包括：

- `OH_Utd_Create`、`OH_Utd_Destroy`
- `OH_Utd_GetTypesByFilenameExtension`
- `OH_Utd_GetTypesByMimeType`
- `OH_Utd_Equals`
- `OH_Utd_BelongsTo`
- `OH_Utd_IsLower`
- `OH_Utd_IsHigher`
- `OH_Utd_DestroyStringList`

使用 C/C++ API 时需要链接 `libudmf.so`，并按文档销毁 UTD 对象和字符串列表。

## 查询流程

1. 根据文件后缀或 MIME 查询类型 ID。
2. 使用类型 ID 获取 `TypeDescriptor`。
3. 读取类型属性。
4. 使用 `equals`、`belongsTo`、层级判断 API 校验关系。
5. C/C++ 使用完成后销毁对象和字符串列表。

## 边界

- UTD 只描述和识别类型，不负责读取文件内容或执行文件转换。
- 预置类型列表和版本差异见 `04-utd-prebuilt-types.md`。
- UDS 数据内容结构见 `05-uds-and-content-components.md`。
- 文档未定义的自定义类型分发、版本迁移和自动校验工具，当前 skill 不实现。
