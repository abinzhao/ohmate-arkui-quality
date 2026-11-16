---
name: "harmonyos-app-config"
description: "提供关于鸿蒙应用配置文件（Stage模型）的全面指导，包括app.json5和module.json5。在用户编写鸿蒙应用、ArkUI组件、 ArkTS 代码、学习 HarmonyOS 开发指南时，调用此技能。当用户询问鸿蒙应用配置、配置文件结构或需要app.json5/module.json5设置帮助时调用此技能。"
---

# 鸿蒙应用配置指南（Stage模型）

本技能提供关于鸿蒙Stage模型应用配置文件的全面文档和指导，包括app.json5和module.json5配置文件。

## 概述

每个鸿蒙应用项目必须包含配置文件，向编译工具、操作系统和应用市场提供基本信息。在Stage模型中，每个应用项目包含：

- **app.json5**：应用级配置文件
- **module.json5**：模块级配置文件（每个项目一个或多个）

编译后，app.json5和module.json5的内容会合并到一个module.json文件中。

## 配置文件位置

- **app.json5**：`ProjectName/AppScope/app.json5`
- **module.json5**：`ProjectName/ModuleName/src/main/module.json5`

## 重要说明

- 文档中的配置示例直接复制可能无法编译，开发者需要根据需求进行配置
- 使用`$`符号引用的资源文件（例如`$media:icon`）必须在项目中存在或替换为实际资源文件
- 如果配置文件中某个字段出现多次，以最后一个配置为准

## 运行时能力边界

- Push Kit 的 UIAbility `skills.actions`、`remoteNotification` Extension、后台数据代理和相关 `module.json5` 字段由本技能核对 JSON5 结构；固定 Action、Extension 行为、Token、场景化消息、权限/权益与错误码转 `harmonyos-push-kit`。
- 本技能只负责 `app.json5`、`module.json5`、`resources/profile` 等配置文件的字段、结构、约束和资源引用。
- 配置生效后的通用 Ability Kit Stage 模型运行时 API 不在本技能实现范围内；涉及 `UIAbility`、`AbilityStage`、`AbilityConstant`、`StartOptions`、`OpenLinkOptions`、`UIExtensionContentSession`、`startupManager`、`StartupTask`、`ChildProcess`、`sendableContextManager`、`autoStartupManager` 时，应路由到 `harmonyos-ability-kit-stage`。
- `module.json5` 中的 `appStartup`、`extensionAbilities`、`abilities`、`requestPermissions` 等字段由本技能说明；权限名称选择、`reason`/`usedScene` 的业务语义、授权方式、运行时权限调用、设备行为差异和受限权限边界由 `harmonyos-program-access-control-skill` 核对，通用 Ability 生命周期仍由 `harmonyos-ability-kit-stage` 核对。
- Preview Kit 文件打开与扫描加速所需 `ohos.permission.PRELOAD_FILE` 的 `requestPermissions` JSON5 结构由本技能说明；该受限权限的资格和审批边界转 `harmonyos-program-access-control-skill`，具体 Native API 转 `harmonyos-preview-kit`。
- MDM 应用的 `extensionAbilities`、`type: "enterpriseAdmin"`、`srcEntry`、`exported` 和 `requestPermissions` 字段结构由本技能说明；SDA/DA/BDA 激活、Admin 回调、策略接口、证书/Profile 前提和 MDM 错误码转 `harmonyos-mdm-kit`，企业/MDM 权限资格转 `harmonyos-program-access-control-skill`。
- Network Kit 的 `src/main/resources/base/profile/network_config.json`、`module.json5` 中 `type: "vpn"` 的 VPN Extension 声明和 Network Kit 相关 `requestPermissions` 字段结构由本技能说明；HTTP/Socket/VPN/防火墙/EAP 的具体 API、版本、设备和限制转 `harmonyos-network-kit`，权限资格仍转 `harmonyos-program-access-control-skill`。
- Accessory Kit 关联唤醒所需 UIAbility 的 `abilities`、`launchType: "singleton"`、`exported`、`srcEntry` 和资源字段结构由本技能维护；`ohos.permission.ALLOW_ACCESSORY_ACCESS` 的资格由 `harmonyos-program-access-control-skill` 核对，`AccessoryKitWakeup`、配件关联、挂载和连接 API 由 `harmonyos-accessory-kit` 承接。
- Car Kit 的 `requestPermissions`、导航信息服务 `skills.actions`、`carHopCapability` / `hiCarCapability` metadata 与其可选值由本技能维护配置结构；导航流转、HiCar、超级桌面状态和接口级权限事实转 `harmonyos-car-kit`，权限资格仍由 `harmonyos-program-access-control-skill` 核对。
- Driver Development Kit 的 `type: "driver"` ExtensionAbility、`bus`、`desc`、`vendor`、`vid`、`pid`、`launchOnBind`、`ohos.permission.ACCESS_DDK_ALLOWED` metadata，以及驱动权限声明由本技能维护配置结构；`DriverExtensionAbility`、DDK API、ACL 和进程限制转 `harmonyos-driver-development-kit`，Native 链接配置转 `harmonyos-native-module-integration-skill`。
- Core File Kit 的 `app.cloudFileSyncEnabled`、`module.shareFiles`、`share_files.json`、`ohos.fileshare.supportPreservePersistentPermission` 与 `cloudkit_config.json` 由本技能维护配置结构；文件端云同步、共享目录和授权运行逻辑转 `harmonyos-core-file-kit`。
- 桌面快捷方式配置由本技能说明；快捷方式拉起后的 `Want` 解析、`onNewWant()` 处理和页面跳转逻辑转 `harmonyos-ability-kit-stage` / `harmonyos-navigation`。
- Native 跨 HAR/HSP、Node-API、CMake、so 链接、`build-profile.json5` 中 Native 互调相关配置转 `harmonyos-native-module-integration-skill`。
- `skillProfiles`、应用目录中的 `skills/<name>/SKILL.md` 和 `scriptManager` 对应的应用 Skill 配置转 `harmonyos-arkts-app-skill`。
- `type: "agent"` 的 ExtensionAbility、`ohos.extension.agent` metadata 和 `agent_config.json` 转 `harmonyos-end-side-a2a-kit`。
- `type: "modularObject"` 的 Native ExtensionAbility、`launchMode`、`processMode`、`threadMode`、`isDisabled` metadata 转 `harmonyos-modular-object-extension-kit`。
- `type: "contentEmbed"` 的 OE ExtensionAbility、`content_embed_config` metadata 和 `content_embed_config.json` 业务字段转 `harmonyos-content-embed-kit`；本技能只负责通用 `extensionAbilities`、权限和资源索引字段结构。
- Form Kit 的 `type: "form"`、`type: "formEdit"`、`type: "liveForm"`、`form_config.json`、`formWidgetModule` 和 `formExtensionModule` 字段转 `harmonyos-service-widget-skill`；本技能只负责通用配置文件结构。
- `type: "accessibility"` 的 ExtensionAbility 配置结构由本技能说明；`AccessibilityExtensionAbility`、`AccessibilityExtensionContext`、节点能力及其废弃边界转 `harmonyos-accessibility-kit`。
- API 26.0.0 起，独立关怀模式可在对应 module 的 `metadata` 中声明 `name: "senior_mode"`、`value: "independent_control"`；运行时查询、设置和监听转 `harmonyos-accessibility-kit`，应用侧体验转 `harmonyos-accessibility-aging`。

## 指南04配置交叉边界

历史文档快照（原文已下线，需按事实来源裁决链复核）中涉及以下配置时，由本技能承接配置结构，运行时行为转对应专项 skill：

- `app.json5` 的 `configuration` 字段及 `resources/base/profile/configuration.json` 中的 `fontSizeScale`、`fontSizeMaxScale`。
- `resources/dark/element/color.json` 和 `resources/dark/media` 的深色资源目录。
- `module.json5` 的 `metadata` 中 `configColorModeChangePerformanceInArkUI` 配置。
- `module.json5` 中 `orientation: "auto_rotation"` 的配置。
- 路由表 `router_map.json` 和 `module.json5` 的 `routerMap` 配置。

颜色模式监听、`onConfigurationUpdate` 和 Ability 生命周期转 `harmonyos-ability-kit-stage`；应用页面状态转 `arkts-state-management-v2`；HDS 组件的高性能深浅色支持转 `harmonyos-ui-design-kit`。

---

## app.json5 配置文件

应用级配置文件包含全局配置信息和特定设备类型的配置信息。

### 完整示例

```json5
{
  "app": {
    "bundleName": "com.application.myapplication",
    "vendor": "example",
    "versionCode": 1000000,
    "versionName": "1.0.0",
    "icon": "$media:layered_image",
    "label": "$string:app_name",
    "description": "$string:description_application",
    "minAPIVersion": 9,
    "targetAPIVersion": 9,
    "debug": false,
    "car": {
      "minAPIVersion": 8
    },
    "appEnvironments": [
      {
        "name":"name1",
        "value": "value1"
      }
    ],
    "maxChildProcess": 5,
    "multiAppMode": {
      "multiAppModeType": "appClone",
      "maxCount": 5
    },
    "hwasanEnabled": false,
    "ubsanEnabled": false,
    "cloudFileSyncEnabled": false,
    "cloudStructuredDataSyncEnabled": false,
    "configuration": "$profile:configuration",
    "assetAccessGroups": [
      "com.ohos.photos",
      "com.ohos.screenshot",
      "com.ohos.note"
    ],
    "startMode": "mainTask"
  }
}
```

### 字段说明

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| bundleName | String | 是 | 标识应用的Bundle名称，用于唯一标识应用。必须是以点号分隔的字符串，至少包含三段。每段只允许使用字母、数字和下划线。首段必须以字母开头，非首段必须以字母或数字开头，每段必须以字母或数字结尾。不允许连续出现点号。长度：7-128字节。推荐格式：反向域名（例如：com.example.demo） |
| bundleType | String | 否 | Bundle类型。值：app（应用）、atomicService（元服务）、shared（共享库，仅系统应用）、appService（系统级共享库，仅系统应用）、appPlugin（应用插件，API 19+）。默认值：app |
| debug | Boolean | 否 | 标识应用是否可调试。true表示开发阶段，false表示发布阶段。由DevEco Studio自动生成。默认值：false |
| icon | String | 是 | 应用图标资源索引。支持单层图标和分层图标 |
| label | String | 是 | 应用名称资源索引，用于多语言支持。最大63字节 |
| description | String | 否 | 应用描述，最大255字节。可以是字符串或资源索引 |
| vendor | String | 否 | 开发者/厂商描述，最大255字节 |
| versionCode | Number | 是 | 应用版本号（0-2147483647）。数值越大表示版本越新 |
| versionName | String | 是 | 向用户展示的版本号。最大127字节，推荐格式：A.B.C.D（主版本.次版本.特性.修订） |
| minCompatibleVersionCode | Number | 否 | 应用能够兼容的最低历史版本号，用于跨设备兼容性。默认值：与versionCode相同 |
| minAPIVersion | Number | 否 | 应用运行所需的最小SDK API版本。从build-profile.json5的compatibleSdkVersion自动生成 |
| targetAPIVersion | Number | 否 | 应用运行需要的API目标版本。从build-profile.json5的targetSdkVersion或compileSdkVersion自动生成 |
| apiReleaseType | String | 否 | API发布类型：CanaryN、BetaN或ReleaseN（N > 0）。自动生成 |
| accessible | Boolean | 否 | 标识应用是否能访问应用的安装目录（仅系统应用）。默认值：false |
| multiProjects | Boolean | 否 | 标识当前工程是否支持多个工程的联合开发。自动生成 |
| asanEnabled | Boolean | 否 | 标识应用程序是否开启ASAN检测，用于辅助定位buffer越界造成的crash问题。默认值：false |
| tablet | Object | 否 | 标识对tablet设备做的特殊配置（例如：minAPIVersion） |
| tv | Object | 否 | 标识对tv设备做的特殊配置 |
| wearable | Object | 否 | 标识对wearable设备做的特殊配置 |
| car | Object | 否 | 标识对car设备做的特殊配置 |
| default | Object | 否 | 标识对default设备做的特殊配置 |
| targetBundleName | String | 否 | 标识当前包所指定的目标应用，配置该标签的应用为具有overlay特征的应用 |
| targetPriority | Number | 否 | 标识当前应用的优先级（1-100），需要配置targetBundleName |
| generateBuildHash | Boolean | 否 | 标识当前应用的所有HAP和HSP是否由打包工具生成哈希值（仅预置应用）。默认值：false |
| GWPAsanEnabled | Boolean | 否 | 标识应用程序是否开启GWP-asan堆内存检测工具。默认值：false |
| appEnvironments | Array | 否 | 标识当前应用配置的应用环境变量 |
| maxChildProcess | Number | 否 | 标识当前应用自身可创建的子进程的最大个数（0-512，0表示不限制）。默认值：512 |
| multiAppMode | Object | 否 | 标识当前应用配置的多开模式 |
| hwasanEnabled | Boolean | 否 | 标识应用程序是否开启HWAsan检测（API 14+）。默认值：false |
| ubsanEnabled | Boolean | 否 | 标识应用程序是否开启UBsan检测（API 14+）。默认值：false |
| cloudFileSyncEnabled | Boolean | 否 | 标识当前应用是否启用端云文件同步能力。默认值：false |
| cloudStructuredDataSyncEnabled | Boolean | 否 | 标识当前应用是否启用端云结构化数据同步能力（API 20+）。默认值：false |
| configuration | String | 否 | 标识当前应用字体大小跟随系统配置的能力 |
| assetAccessGroups | Array | 否 | 配置应用的 Group ID 列表（API 18+）。用于 HUKS 群组密钥时，访问组语义、`HUKS_TAG_KEY_ACCESS_GROUP` 和支持操作必须转 `harmonyos-universal-keystore-kit` 核对。 |
| appPreloadPhase | String | 否 | 配置应用预加载到不同阶段：processCreated、abilityStageCreated或windowStageCreated（API 20+，仅PC/2in1设备） |
| startMode | String | 否 | 配置应用的启动模式：mainTask或recentTask（API 20+，仅单实例模式）。默认值：mainTask |

### appEnvironments 字段

标识当前应用配置的环境变量，用于三方库依赖。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 否 | 标识环境变量的变量名称，最大4096字节 |
| value | String | 否 | 标识环境变量的值，最大4096字节 |

示例：
```json5
"appEnvironments": [
  {
    "name": "name1",
    "value": "value1"
  }
]
```

### multiAppMode 字段

标识当前应用配置的多开模式。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| multiAppModeType | String | 是 | 类型：multiInstance（多实例，仅2in1设备）或appClone（应用分身） |
| maxCount | Number | 是 | 最大允许个数：multiInstance模式为1-10，appClone模式为1-5 |

示例：
```json5
"multiAppMode": {
  "multiAppModeType": "appClone",
  "maxCount": 5
}
```

### configuration 字段

标识当前应用字体大小跟随系统配置的能力。在`resources/base/profile/`下创建configuration.json。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| fontSizeScale | String | 否 | 应用字体大小是否跟随系统：followSystem或nonFollowSystem。默认值：nonFollowSystem |
| fontSizeMaxScale | String | 否 | 应用字体最大放大倍数：1、1.15、1.3、1.45、1.75、2或3.2。默认值：3.2 |

主题与字体补充：
- 深色模式资源适配需要在 `resources/base` 与 `resources/dark` 中定义同名颜色或媒体资源。
- `fontSizeScale` 为 `followSystem` 且文本字号使用 `fp` 单位时，字体大小会随系统设置变化。
- 如果需要不跟随系统字体大小，可不配置 `configuration`，或将 `fontSizeScale` 设为 `nonFollowSystem`；具体文本组件字号策略仍需联动文本和无障碍适老化 skill。

示例：
```json5
{
  "configuration": {
    "fontSizeScale": "followSystem",
    "fontSizeMaxScale": "3.2"
  }
}
```

---


`module.json5` 全量字段说明（deviceTypes / pages / metadata / abilities / skills / extensionAbilities / shortcuts / distributionFilter / atomicService / routerMap / startWindow 等）见 [01-module-json5.md](./text/01-module-json5.md)；修改具体字段前必须读取该切片。

## 最佳实践

1. **资源引用**：始终使用资源索引格式（例如：`$string:app_name`、`$media:icon`）来引用字符串、图标和颜色，以支持多语言和主题切换。

2. **版本管理**：始终为新版本递增`versionCode`，并更新`versionName`以反映更改。

3. **权限管理**：仅请求必要的权限，并为每个权限请求提供清晰的原因。

4. **设备兼容性**：使用`deviceTypes`和`distributionFilter`确保您的应用分发到正确的设备。

5. **模块组织**：保持entry模块最小化，并使用feature模块实现可选功能。

6. **配置验证**：在进行更改后始终验证配置文件，以确保它们正确编译。

7. **API版本**：设置适当的`minAPIVersion`和`targetAPIVersion`以平衡兼容性和新功能。

---

## 常见问题

1. **编译错误**：如果在复制配置示例后出现编译错误，请检查所有引用的资源是否存在于您的项目中。

2. **缺失图标**：在使用`$media:icon`引用时，确保图标文件存在于`resources/base/media`目录中。

3. **权限拒绝**：确保在`requestPermissions`中声明所有必需的权限，并提供适当的原因。

4. **设备不匹配**：验证`deviceTypes`包含您应用的所有目标设备类型。

5. **Bundle名称冲突**：确保`bundleName`是唯一的，并遵循反向域名命名约定。

---

## 额外资源

- 鸿蒙开发者文档
- 应用权限列表
- 长时任务类型
- 常见Actions和Entities
- 窗口大小限制
- DataGroupId申请流程
