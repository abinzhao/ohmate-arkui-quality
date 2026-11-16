# 媒体、rawfile 与 Symbol 资源

## 媒体与 Drawable

- `getMediaContent*`、`getMediaByName*`、`getMedia*` 读取媒体字节；可按资源 ID、名称或 `Resource` 调用。
- `getMediaContentBase64*`、`getMediaBase64*`、`getMediaBase64*` 返回 Base64 表示。
- `getDrawableDescriptor*` 按 ID、名称或 `Resource` 获取 `DrawableDescriptor`，可指定密度和类型。
- 媒体读取与图像组件展示不同：图片组件 API 转 `harmonyos-image-skill`。

## rawfile

- `getRawFileContent*` / `getRawFile*` 读取 rawfile 内容，`getRawFileList*` 获取目录列表。
- `getRawFd*` 或 `getRawFileDescriptor*` 获取文件描述符信息；对应 `closeRawFd*` 或 `closeRawFileDescriptor*` 必须按实际接口关闭。
- rawfile 路径相对 `resources/rawfile`，不以 `/` 开头。路径无效时原文错误码为 `9001005`。
- `isRawDir(path)` 判断相对路径是否为 rawfile 下目录。
- `RawFileDescriptor` 包含 `fd`、`offset`、`length`；不能把它当作通用文件读写 API。

## Symbol

- `getSymbol(resId)`、`getSymbolByName(resName)` 与 `getSymbol(resource)` 返回 Symbol 字符的 Unicode 十进制码。
- Symbol 展示与排版转 `harmonyos-text-skill`，本切片只限定资源读取。

## 限制

- `rawfile` 和 `resfile` 目录不能被资源 overlay 覆盖。
- 资源 ID、资源名称和资源类型错误分别按资源管理错误码排查，不能把任意读取失败统一重试。
