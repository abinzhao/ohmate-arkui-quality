# 分布式数据对象

## 能力定义

分布式数据对象把内存对象封装为可在同一应用多个设备间协同的对象，系统负责对象属性同步和状态通知。

导入：

```ts
import { distributedDataObject } from '@kit.ArkData';
```

原文说明该能力主要用于跨端迁移和通过跨设备 Call 实现的多端协同。

## 生命周期

- 未初始化：对象未创建或已销毁。
- 本地数据对象：已创建本地数据表，尚未建立同步关系。
- 分布式数据对象：设备在线，且同一 Session 中至少有多个设备对象。
- 设备掉线或清空 Session 后，退化为本地数据对象。

## 关键 API

- `create(context, source)`
- `genSessionId()`
- `setSessionId(sessionId, callback?)`
- `setSessionId(callback?)`：退出已加入的 Session。
- `on('change', callback)`
- `off('change', callback?)`
- `on('status', callback)`
- `off('status', callback?)`
- `save(deviceId, callback)`
- `revokeSave(callback)`
- `bindAssetStore(assetKey, bindInfo, callback)`
- `setAsset(assetKey, uri)`
- `setAssets(assetKey, uris)`

## 数据同步规则

- 设备间对象通过相同 `sessionId` 建立同步关系。
- 一个设备在同一同步关系中只能有一个对象加入。
- 同步最小单位是对象的根属性。
- 基础类型支持数字、布尔、字符串；复杂类型包括数组和基本类型嵌套。
- 复杂类型只支持修改根属性，不支持直接修改下级属性。
- 对象加入 Session 时，如果需要以 Session 数据覆盖本地数据，应按原文将业务属性初始化为 `undefined`。

## 大小和实例限制

- 跨端迁移场景：每个对象不超过 150 KB。
- 多端协同场景：每个对象不超过 500 KB。
- 单个应用最多创建 16 个对象实例。
- 原文建议多端协同设备不超过 3 个。
- 支持 JS/ArkTS 接口之间互通，不与其他语言接口互通。

## 资产同步

- Asset 可以表示本地文件、图片或视频等实体资产。
- API version 20 前只支持单个资产；多个资产需要拆分为多个根属性。
- API version 20 起支持 Assets 数组。
- 资产 URI 必须满足分布式文件目录要求；非分布式目录文件需要先复制或移动。
- 资产属性的初始化和下级属性修改规则与普通复杂对象不同，按原文资产章节处理。

## 跨端迁移流程

发起端：

1. 创建对象。
2. 生成 Session ID 并写入 Want 参数。
3. 设置 Session。
4. 使用目标设备 ID 调用 `save`。

接收端：

1. 在 `onCreate` 或 `onNewWant` 创建对象。
2. 对业务数据设置恢复所需的初始值。
3. 注册 `status` 恢复监听。
4. 从 Want 参数取得 Session ID 并加入。

迁移场景还需要检查 `continuable`、`onWindowStageRestore` 和 Want 参数命名，具体应用接续流程进入 `harmonyos-free-flow`。

## 多端协同流程

1. 调用端生成 Session ID 和远端设备 ID。
2. 通过 `startAbilityByCall` 拉起远端 Ability。
3. 两端创建对象并注册数据变化监听。
4. 两端设置相同 Session ID。

## 边界

- 分布式数据库同步进入 `11-device-sync-and-schema.md`。
- 设备发现、`networkId` 和跨设备 Ability 进入对应分布式/Ability skill。
- 文档未定义通用消息队列、任意设备数量、对象冲突算法和跨语言互通，不实现。
