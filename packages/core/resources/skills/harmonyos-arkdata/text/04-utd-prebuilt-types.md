# UTD 预置类型索引

## 分类

原文将预置 UTD 分为三类：

1. **基础类型**：以 `general.xxx` 为主，适合跨应用、跨设备和跨平台识别。
2. **系统关联类型**：以 `openharmony.xxx` 或系统/平台标识开头，描述 HarmonyOS 或其他平台关联的数据。
3. **应用定义类型**：以 `com.xxx`、`org.xxx` 等标识开头，依赖特定应用或组织识别。

## 基础类型层级

常用根节点和中间节点包括：

| 类型 | 含义 |
| --- | --- |
| `general.entity` | 物理存储类型根节点 |
| `general.object` | 逻辑内容类型根节点 |
| `general.file` | 文件基类型 |
| `general.directory` | 目录基类型 |
| `general.media` | 媒体基类型 |
| `general.image` | 图片基类型 |
| `general.video` | 视频基类型 |
| `general.audio` | 音频基类型 |
| `general.text` | 文本基类型 |
| `general.archive` | 归档基类型 |
| `general.composite-object` | 组合内容基类型 |
| `general.calendar` | 日程类数据基类型 |
| `general.navigation` | 导航类数据基类型 |
| `general.database` | 数据库文件基类型 |

## 常用具体类型

原文预置表覆盖图片、视频、音频、文本、脚本、压缩包、数据库、字体、文档、导航和系统包等类型。常见示例：

| UTD | 归属 | 示例后缀/MIME |
| --- | --- | --- |
| `general.png` | `general.image` | `.png` / `image/png` |
| `general.jpeg` | `general.image` | `.jpg`、`.jpeg` / `image/jpeg` |
| `general.gif` | `general.image` | `.gif` / `image/gif` |
| `general.mpeg-4` | `general.video` | `.mp4` / `video/mp4` |
| `general.mp3` | `general.audio` | `.mp3` / `audio/mp3` |
| `general.plain-text` | `general.text` | `.txt` / `text/plain` |
| `general.html` | `general.text` | `.html` / `text/html` |
| `general.json` | `general.script` | `.json` / `application/json` |
| `general.zip-archive` | `general.archive` | `.zip` / `application/zip` |
| `com.adobe.pdf` | `general.composite-object` | `.pdf` / `application/pdf` |
| `org.sqlite.database` | `general.database` | `.sqlite`、`.db` / `application/vnd.sqlite3` |

## 系统关联类型

原文列出的系统关联类型包括：

- `openharmony.form`
- `openharmony.app-item`
- `openharmony.want`
- `openharmony.atomic-service`
- `openharmony.package`
- `openharmony.hap`
- `openharmony.app`
- `openharmony.hsp`
- `openharmony.har`
- `openharmony.pixel-map`
- `openharmony.dlp`

部分类型带有 HarmonyOS 6.0.2 或 6.1.0 起支持的版本标记，使用前必须按原文版本信息核对。

## 选择规则

- 已知文件后缀时使用 `getUniformDataTypesByFilenameExtension`。
- 已知 MIME 时使用 `getUniformDataTypesByMIMEType`。
- 需要判断图片、媒体、文件等上层兼容关系时使用 `belongsTo` 或层级判断。
- 不要只比较后缀或 MIME 字符串；不同描述可能对应同一 UTD 层级。
- 预置列表用于类型识别，不代表目标应用一定支持对应文件内容的解析。

## 完整表的处理边界

原文包含较大的预置类型表。本切片保留其分类、层级和代表性类型；新增实现需要具体类型 ID 时，应继续以源文档的完整预置表和 `uniformTypeDescriptor` 查询结果为准，不凭示例扩展未定义类型。

