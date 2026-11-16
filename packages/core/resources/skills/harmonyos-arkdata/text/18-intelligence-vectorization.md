# ArkData Intelligence 数据向量化

## 能力定义

ArkData Intelligence Platform（AIP）在应用进程内使用嵌入模型，将文本和图像转换为语义向量。原文说明数据不出应用，向量结果可写入向量数据库。

从 API version 15 起支持应用数据向量化。

## 支持能力

- 文本嵌入。
- 图像嵌入。
- 文本分块。
- 多模态语义空间，支持单模态和跨模态表征。
- 模型加载、推理和释放。

## ArkTS API

导入：

```ts
import { intelligence } from '@kit.ArkData';
```

文本模型：

- `getTextEmbeddingModel(config)`
- `loadModel()`
- `splitText(text, config)`
- `getEmbedding(text)`
- `getEmbedding(batchTexts)`
- `releaseModel()`

图像模型：

- `getImageEmbeddingModel(config)`
- `loadModel()`
- `getEmbedding(image)`
- `releaseModel()`

## 模型生命周期

1. 构造 `ModelConfig`。
2. 获取文本或图像嵌入模型。
3. 调用 `loadModel`。
4. 对文本/图像执行 `getEmbedding`。
5. 不再使用时调用 `releaseModel`。

模型加载或推理失败时必须保留 `BusinessError`，不能把设备不支持误报为业务数据为空。

## 文本分块

文本超过单次推理限制时，使用 `splitText`：

- `size`：分块大小。
- `overlapRatio`：重叠比例。
- 原文对该比例给出 `[0, 1]` 范围。

单次模型推理文本长度上限为 512 个字符，支持中英文。

## 图像限制

原文指南说明单次处理图像大小小于 20 MB。图像输入形式、URI 和具体版本行为必须按对应 API 签名核对，不用文本输入限制替代图像限制。

## 设备与版本差异

- 指南场景章节说明当前主要支持 2in1 设备。
- API 参考对部分接口给出 API version 26 前后差异：部分模型 API 从仅 PC/2in1 扩展到 Phone、Tablet 和 PC/2in1。
- 部分接口在不支持的设备上返回错误码 801。
- `isNpuAvailable` 表示是否使用 NPU；设备不支持 NPU 时加载模型可能返回 `31300000`。

因此，设备支持必须按具体接口和 API version 判断，不能写成所有 intelligence API 永久只支持 2in1。

## 路由边界

- RDB 向量字段、向量索引和距离查询进入 `09-vector-database.md`。
- Data Augmentation Kit 的 retrieval、知识加工、RAG 和 localChatModel 进入 `harmonyos-data-augmentation-kit`。
- 文档未定义自定义嵌入模型下载、模型版本选择策略、模型训练和跨设备向量同步，不实现。
