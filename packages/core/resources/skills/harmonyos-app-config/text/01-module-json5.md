## module.json5 配置文件

模块级配置文件包含模块基本配置、UIAbility/ExtensionAbility组件信息和运行时权限。

### 完整示例

```json5
{
  "module": {
    "name": "entry",
    "type": "entry",
    "description": "$string:module_desc",
    "mainElement": "EntryAbility",
    "deviceTypes": [
      "tv",
      "tablet"
    ],
    "deliveryWithInstall": true,
    "pages": "$profile:main_pages",
    "appStartup": "$profile:app_startup_config",
    "metadata": [
      {
        "name": "string",
        "value": "string",
        "resource": "$profile:distributionFilter_config"
      }
    ],
    "abilities": [
      {
        "name": "EntryAbility",
        "srcEntry": "./ets/entryability/EntryAbility.ets",
        "description": "$string:EntryAbility_desc",
        "icon": "$media:layered_image",
        "label": "$string:EntryAbility_label",
        "startWindow": "$profile:start_window",
        "startWindowIcon": "$media:icon",
        "startWindowBackground": "$color:start_window_background",
        "exported": true,
        "skills": [
          {
            "entities": [
              "entity.system.home"
            ],
            "actions": [
              "ohos.want.action.home"
            ]
          }
        ],
        "continueType": [
          "continueType1"
        ],
        "continueBundleName": [
          "com.example.myapplication1",
          "com.example.myapplication2"
        ]
      }
    ],
    "requestPermissions": [
      {
        "name": "ohos.permission.ACCESS_BLUETOOTH",
        "reason": "$string:reason",
        "usedScene": {
          "abilities": [
            "EntryAbility"
          ],
          "when": "inuse"
        }
      }
    ],
    "querySchemes": [
      "app1Scheme",
      "app2Scheme"
    ],
    "routerMap": "$profile:router_map",
    "appEnvironments": [
      {
        "name": "name1",
        "value": "value1"
      }
    ],
    "fileContextMenu": "$profile:menu",
    "crossAppSharedConfig": "$profile:shared_config"
  }
}
```

### 字段说明

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 是 | 模块名称，在应用中唯一。仅允许字母、数字和下划线，必须以字母开头。最大128字节（DevEco Studio中为31） |
| type | String | 是 | 模块类型：entry（主模块）、feature（动态特性模块）、har（静态共享包）、shared（动态共享包） |
| srcEntry | String | 否 | AbilityStage组件代码路径，最大127字节 |
| description | String | 否 | 模块描述，最大255字节。可以是资源索引 |
| mainElement | String | 否 | 入口UIAbility名称，最大255字节。如果存在多个入口UIAbility，此字段决定桌面图标、名称和启动入口 |
| deviceTypes | Array | 是 | 支持的设备类型：phone、tablet、2in1、tv、wearable、car、default |
| deliveryWithInstall | Boolean | 是* | 模块是否随应用一起安装。true表示随应用安装，false表示按需分发。HAP/HSP必填 |
| installationFree | Boolean | 否 | 模块是否支持免安装特性。根据bundleType自动生成 |
| virtualMachine | String | 否 | 云端分发的目标虚拟机类型。自动生成 |
| pages | String | 否 | 页面信息的profile资源，最大255字节 |
| metadata | Array | 否 | 模块、UIAbility或ExtensionAbility的自定义元数据 |
| abilities | Array | 否 | UIAbility组件配置数组 |
| extensionAbilities | Array | 否 | ExtensionAbility组件配置数组 |
| requestPermissions | Array | 否 | 应用运行时需要的权限集合 |
| testRunner | Object | 否 | 测试框架配置 |
| atomicService | Object | 否 | 元服务配置（当bundleType为atomicService时） |
| dependencies | Array | 否 | 运行时依赖的共享库列表。自动生成 |
| targetModuleName | String | 否 | 覆盖HSP的目标模块名称。最大128字节，不支持中文 |
| targetPriority | Number | 否 | 模块优先级（1-100），需要配置targetModuleName。默认值：1 |
| proxyData | Array | 否 | 数据代理列表 |
| isolationMode | String | 否 | 多进程配置：nonisolationFirst、isolationFirst、isolationOnly、nonisolationOnly。默认值：nonisolationFirst |
| generateBuildHash | Boolean | 否 | 是否为HAP/HSP生成哈希值（仅系统应用，当app.json5的generateBuildHash为false时）。默认值：false |
| compressNativeLibs | Boolean | 否 | 在HAP中压缩native库。默认值：false |
| extractNativeLibs | Boolean | 否 | 安装时是否解压native库（API 20+）。默认值：true |
| libIsolation | Boolean | 否 | 在libs目录下以模块名称目录存储.so文件。默认值：false |
| fileContextMenu | String | 否 | 右键菜单配置profile（PC/2in1，仅entry） |
| querySchemes | Array | 否 | 用于跳转查询的URL schemes（仅entry，API 21+最多200个，API 20-最多50个） |
| routerMap | String | 否 | 路由表配置路径，最大255字节 |
| appEnvironments | Array | 否 | 模块级应用环境变量（仅entry和feature） |
| appStartup | String | 否 | 启动框架配置路径（entry、HSP、HAR、feature API 20+） |
| hnpPackages | Array | 否 | Native软件包信息（仅entry） |
| systemTheme | String | 否 | 系统主题配置（仅entry，API 20+） |
| abilitySrcEntryDelegator | String | 否 | 重定向目标UIAbility名称（API 17+） |
| abilityStageSrcEntryDelegator | String | 否 | 重定向目标模块名称（API 17+） |
| crossAppSharedConfig | String | 否 | 跨应用共享配置文件名（API 20+） |
| shareFiles | String | 否 | Core File Kit 共享目录配置 profile；`share_files.json` 的路径、权限与捐献目录取值限制转 `harmonyos-core-file-kit`。 |
| formWidgetModule | String | 否 | 独立卡片包的应用包模块名称（API 20+） |
| formExtensionModule | String | 否 | 独立卡片包的应用包模块名称（API 20+） |
| requiredDeviceFeatures | Object | 否 | 运行时需要的特定设备特性（API 19+） |

性能场景补充：
- 含有 so 库且需要减小包体积时，可在模块配置中将 `compressNativeLibs` 配置为 `true`；该字段只表示打包压缩 native 库，不代表运行时性能必然提升。
- ohpm `overrides` 需要配置在项目级 `oh-package.json5`，配置在模块级不会生效；依赖替换细节仍以 ohpm 文档和项目配置为准。

### deviceTypes 字段

支持的设备类型：

| 类型 | 说明 |
|------|-------------|
| phone | 手机 |
| tablet | 平板 |
| 2in1 | PC/2in1设备 |
| tv | 智慧屏 |
| wearable | 智能手表 |
| car | 车机 |
| default | 默认设备（无法发布上架，建议使用phone替代） |

示例：
```json5
"deviceTypes": [
  "tv",
  "tablet"
]
```

### pages 字段

页面信息profile。在`resources/base/profile/`下创建main_pages.json。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| src | Array | 是 | 页面路由信息数组。路径相对于`src/main/ets` |
| window | Object | 否 | 显示窗口配置 |

window子字段：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| designWidth | Number | 否 | 页面设计参考宽度（像素）。默认值：720 |
| autoDesignWidth | Boolean | 否 | 自动计算设计宽度。默认值：false |

示例：
```json5
{
  "src": [
    "pages/Index"
  ],
  "window": {
    "designWidth": 720,
    "autoDesignWidth": false
  }
}
```

### metadata 字段

模块、UIAbility或ExtensionAbility的自定义元数据。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 否 | 数据项名称，最大255字节 |
| value | String | 否 | 数据项值，最大255字节 |
| resource | String | 否 | 资源索引（例如：`$profile:shortcuts_config`），最大255字节 |

示例：
```json5
"metadata": [
  {
    "name": "pageConfig",
    "value": "main page config of application",
    "resource": "$profile:main_pages"
  }
]
```

跳转配置边界：
- `querySchemes` 仅表示调用方允许进行跳转查询的 URL schemes；具体 `canOpenLink()`、`openLink()` 和 `StartOptions/OpenLinkOptions` 运行时语义转 `harmonyos-ability-kit-stage`。
- App Linking 的域名校验、`applinking.json`、直达应用市场和延迟链接转 `harmonyos-app-linking-kit`。
- XEngine 控显分离使用名称为 `XEngineKit_ControlDisplaySeparation`、值为 `"true"` 的 metadata；本技能只负责 metadata 结构，支持检测、全局监听、使能和折叠屏渲染行为转 `harmonyos-gpu-acceleration`。

### abilities 字段

UIAbility组件配置数组。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 是 | UIAbility名称，在应用中唯一。最大127字节，以字母开头，可包含字母、数字、下划线或点号 |
| srcEntry | String | 是 | UIAbility代码路径，最大127字节 |
| launchType | String | 否 | 启动模式：multiton（多实例）、singleton（单实例）、specified（指定实例）、standard（旧版多实例）。默认值：singleton |
| description | String | 否 | UIAbility描述，最大255字节。可以是资源索引 |
| icon | String | 否 | UIAbility图标资源索引 |
| label | String | 否 | UIAbility显示名称资源索引，最大255字节 |
| permissions | Array | 否 | 其他应用访问此UIAbility所需的权限 |
| metadata | Array | 否 | UIAbility元数据 |
| exported | Boolean | 否 | 其他应用是否可以启动此UIAbility。默认值：false |
| continuable | Boolean | 否 | UIAbility是否支持跨端迁移。默认值：false |
| skills | Array | 否 | UIAbility能够接收的Want特征集 |
| backgroundModes | Array | 否 | 长时任务类型 |
| startWindow | String | 否 | 启动页面profile资源（API 19+） |
| startWindowIcon | String | 是 | 启动页面图标资源索引，最大255字节 |
| startWindowBackground | String | 是 | 启动页面背景颜色资源索引，最大255字节（例如：`$color:red`） |
| removeMissionAfterTerminate | Boolean | 否 | 销毁后是否从任务列表中移除任务。默认值：false |
| orientation | String | 否 | 启动方向：unspecified、landscape、portrait、follow_recent、landscape_inverted、portrait_inverted、auto_rotation、auto_rotation_landscape、auto_rotation_portrait、auto_rotation_restricted、auto_rotation_landscape_restricted、auto_rotation_portrait_restricted、locked、auto_rotation_unspecified、follow_desktop或资源索引（API 14+）。默认值：unspecified |
| supportWindowMode | Array | 否 | 支持的窗口模式：fullscreen、split、floating。默认值：全部三种 |
| maxWindowRatio | Number | 否 | 支持的最大宽高比。默认值：平台最大值 |
| minWindowRatio | Number | 否 | 支持的最小宽高比。默认值：平台最小值 |
| maxWindowWidth | Number | 否 | 支持的最大窗口宽度（vp） |
| minWindowWidth | Number | 否 | 支持的最小窗口宽度（vp） |
| maxWindowHeight | Number | 否 | 支持的最大窗口高度（vp） |
| minWindowHeight | Number | 否 | 支持的最小窗口高度（vp） |
| recoverable | Boolean | 否 | UIAbility是否支持在检测到故障后恢复到原界面。默认值：false |
| isolationProcess | Boolean | 否 | 组件能否运行在独立进程中（仅2in1和tablet）。默认值：false |
| excludeFromDock | Boolean | 否 | 是否在dock区域隐藏图标。默认值：false（不生效） |
| preferMultiWindowOrientation | String | 否 | 多窗口布局方向：default、portrait、landscape或landscape_auto。默认值：default |
| continueType | Array | 否 | 跨端迁移类型。默认值：组件名称 |
| continueBundleName | Array | 否 | 支持跨端迁移的其他应用bundle名称列表（API 13+） |
| process | String | 否 | 进程名称（仅PC/2in1和tablet，API 14+） |

示例：
```json5
"abilities": [
  {
    "name": "EntryAbility",
    "srcEntry": "./ets/entryability/EntryAbility.ets",
    "launchType": "singleton",
    "description": "$string:description_main_ability",
    "icon": "$media:layered_image",
    "label": "$string:EntryAbility_label",
    "permissions": [],
    "metadata": [],
    "exported": true,
    "continuable": true,
    "skills": [
      {
        "actions": [
          "ohos.want.action.home"
        ],
        "entities": [
          "entity.system.home"
        ],
        "uris": []
      }
    ],
    "backgroundModes": [
      "dataTransfer"
    ],
    "startWindowIcon": "$media:icon",
    "startWindowBackground": "$color:red",
    "removeMissionAfterTerminate": true,
    "orientation": "$string:orientation",
    "supportWindowMode": [
      "fullscreen",
      "split",
      "floating"
    ],
    "maxWindowRatio": 3.5,
    "minWindowRatio": 0.5,
    "maxWindowWidth": 2560,
    "minWindowWidth": 1400,
    "maxWindowHeight": 300,
    "minWindowHeight": 200,
    "excludeFromMissions": false,
    "preferMultiWindowOrientation": "default",
    "isolationProcess": false,
    "continueType": [
      "continueType1",
      "continueType2"
    ],
    "continueBundleName": [
      "com.example.myapplication1",
      "com.example.myapplication2"
    ],
    "process": ":processTag"
  }
]
```

### skills 字段

UIAbility或ExtensionAbility能够接收的Want特征。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| actions | Array | 否 | 组件能够接收的Action值集合 |
| entities | Array | 否 | 组件能够接收的Entity值集合 |
| uris | Array | 否 | URI匹配集合 |
| permissions | Array | 否 | 访问此组件所需的权限 |
| domainVerify | Boolean | 否 | 是否开启域名校验。默认值：false |

uris子字段（字符串字段不支持资源索引）：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| scheme | String | 否* | URI协议（http、https、file、ftp等）。除非仅配置type，否则必填 |
| host | String | 否 | URI主机（域名或IP）。需要配置scheme |
| port | String | 否 | URI端口。需要配置scheme和host |
| path | String | 否 | URI路径（完全匹配）。与pathStartWith和pathRegex互斥。需要配置scheme和host |
| pathStartWith | String | 否 | URI路径前缀匹配。与path和pathRegex互斥。需要配置scheme和host |
| pathRegex | String | 否 | URI路径正则匹配。与path和pathStartWith互斥。需要配置scheme和host |
| type | String | 否 | MIME类型或UniformDataType |
| utd | String | 否 | 用于分享场景的标准化数据类型 |
| maxFileSupported | Number | 否 | 用于分享场景的最大文件数，需要配置utd。默认值：0 |
| linkFeature | String | 否 | 链接功能类型（文件打开、分享、导航等），最大127字节，不支持中文。每个bundle最多150个 |

示例：
```json5
"skills": [
  {
    "actions": [
      "ohos.want.action.home"
    ],
    "entities": [
      "entity.system.home"
    ],
    "uris": [
      {
        "scheme": "http",
        "host": "example.com",
        "port": "80",
        "path": "path",
        "type": "text/*",
        "linkFeature": "Login"
      }
    ],
    "permissions": [],
    "domainVerify": false
  }
]
```

### extensionAbilities 字段

ExtensionAbility组件配置数组。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 是 | ExtensionAbility名称，在应用中唯一。最大127字节 |
| srcEntry | String | 是 | ExtensionAbility代码路径，最大127字节 |
| description | String | 否 | ExtensionAbility描述，最大255字节。可以是资源索引 |
| icon | String | 否 | ExtensionAbility图标资源索引 |
| label | String | 否 | ExtensionAbility显示名称资源索引，最大255字节 |
| type | String | 是 | ExtensionAbility类型：form、workScheduler、inputMethod、share、accessibility、fileShare、sysPicker/camera、vpn、wallpaper、backup、enterpriseAdmin、thumbnail、preview、print、push、driver、remoteNotification、remoteLocation、voip、action、embeddedUI、insightIntentUI、ads、photoEditor、appAccountAuthorization、autoFill/password、hms/account、autoFill/smart、statusBarView、liveViewLockScreen、recentPhoto、fence、callerInfoQuery、assetAcceleration、formEdit、distributed、liveForm（API 20+）、appService（API 20+）、webNativeMessaging（API 21+）、faultLog（API 21+）、notificationSubscriber（API 22+）、crypto（API 22+）、agent（API 24+）、modularObject（API 26+） |
| permissions | Array | 否 | 其他应用访问此ExtensionAbility所需的权限 |
| appIdentifierAllowList | Array | 否 | 允许启动此ExtensionAbility的应用程序列表（仅appService类型，API 20+） |
| readPermission | String | 否 | 读取此ExtensionAbility组件数据所需的权限（仅dataShare类型的系统应用生效） |
| writePermission | String | 否 | 向此ExtensionAbility组件写数据所需的权限（仅dataShare类型的系统应用生效） |
| uri | String | 否 | 此ExtensionAbility组件提供的数据URI（dataShare类型时不可缺省） |
| skills | Array | 否 | 此ExtensionAbility组件能够接收的Want特征集 |
| metadata | Array | 否 | 此ExtensionAbility组件的元信息（form类型时不可缺省，且必须存在一个name为ohos.extension.form的对象值，其对应的resource值不可缺省） |
| exported | Boolean | 否 | 此ExtensionAbility组件是否可以被其他应用调用。默认值：false |
| extensionProcessMode | String | 否 | 此ExtensionAbility组件的多进程实例模型：instance（每个实例一个进程）、type（实例都运行在同一个进程里，与其他ExtensionAbility分离进程）、bundle（实例都运行在应用统一进程里，与其他配置了bundle模型的ExtensionAbility共进程）、runWithMainProcess（和应用主进程共进程，只有状态栏开放服务的ExtensionAbility可以配置） |
| dataGroupIds | Array | 否 | 此ExtensionAbility组件的dataGroupId集合 |
| process | String | 否 | 组件的进程名称（仅type为embeddedUI时可以配置该标签） |
| isolationProcess | Boolean | 否 | ExtensionAbility组件能否运行在独立的进程中（仅当ExtensionAbility组件的type配置为"sys/commonUI"时该标签配置生效，且仅支持由系统应用配置type为"sys/commonUI"）。默认值：false |

当 `extensionAbilities.type` 为 `assetAcceleration`，或需要声明 `ohos.permission.INTERNET`、`ohos.permission.ACCESS_GAME_BUDDY_SERVICE` 时，本技能只负责 `module.json5` 字段与权限项结构；`AssetAccelerationExtensionAbility`、资源包下载、启动加速、游戏伴随服务、版本设备和调用限制路由到 `harmonyos-graphics-accelerate-kit`，权限资格与授权决策再联动 `harmonyos-program-access-control-skill`。

当 `extensionAbilities.type` 为 `inputMethod`，或需要配置输入法 Extension 的 `srcEntry`、`metadata.name: "ohos.extension.input_method"`、`metadata.resource: "$profile:input_method_config"`、子类型 profile、`dataGroupIds` 与输入法共享沙箱时，输入法专属取值、调用方、安全模式与运行时约束路由到 `harmonyos-ime-kit`；本技能只维护配置文件字段语法与通用配置边界。

当 `extensionAbilities.type` 为 `crypto` 时，`srcEntry`、`name`、`exported` 与 `requestPermissions` 的字段语法仍由本技能维护；`CryptoExtensionAbility`、Provider、UKey 资源/PIN、`ohos.permission.CRYPTO_EXTENSION_REGISTER` 和外部密钥操作必须转 `harmonyos-universal-keystore-kit`，权限资格再联动 `harmonyos-program-access-control-skill`。

示例：
```json5
"extensionAbilities": [
  {
    "name": "FormName",
    "srcEntry": "./ets/form/MyForm.ets",
    "icon": "$media:icon",
    "label": "$string:extension_name",
    "description": "$string:form_description",
    "type": "form",
    "permissions": ["ohos.permission.ACCESS_BLUETOOTH"],
    "exported": true,
    "uri": "scheme://authority/path/query",
    "skills": [
      {
        "actions": [],
        "entities": [],
        "uris": [],
        "permissions": []
      }
    ],
    "metadata": [
      {
        "name": "ohos.extension.form",
        "resource": "$profile:form_config"
      }
    ],
    "extensionProcessMode": "instance",
    "dataGroupIds": [
      "testGroupId1"
    ]
  }
]
```

### shortcuts 字段

应用的快捷方式信息。在metadata中指定shortcut信息，其中：name指定shortcuts的名称，使用ohos.ability.shortcuts作为shortcuts信息的标识，resource指定shortcuts信息的资源位置。

边界补充：
- 文档说明快捷方式只允许跳转至某个具体的 UIAbility，无法直接跳转至非入口页面；如需到达具体页面，需要在 UIAbility 中解析 `Want.parameters` 后再进行页面路由。
- 多 HAP 包场景与单 HAP 包步骤一致，均在 entry 文件夹下创建 `shortcuts_config.json` 并在 `module.json5` 配置。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| shortcutId | String | 是 | 快捷方式的ID，最大63字节。不支持通过资源索引的方式（$string）配置该标签 |
| label | String | 否 | 快捷方式的标签信息，即快捷方式对外显示的文字描述信息。最大255字节，可以是描述性内容，也可以是标识label的资源索引 |
| icon | String | 否 | 快捷方式的图标，取值为资源文件的索引。图标分为单层图标和分层图标，单层图标包含一个图片，分层图标包含前景图和背景图，推荐使用如下配置的分层图标：1.前景图：图标显示大小为450*450px，资源大小为1024*1024px的透明图层。2.背景图：大小为1024*1024px |
| visible | Boolean | 否 | 标识快捷方式是否显示，取值为true时显示快捷方式，取值为false时不显示快捷方式。从API version 20开始，支持该标签。默认值：true |
| wants | Array | 否 | 快捷方式内定义的目标wants信息集合，在调用launcherBundleManager的startShortcut接口时，会拉起wants标签里的第一个目标组件，推荐只配置一个wants元素 |

在/resources/base/profile/目录下配置shortcuts_config.json配置文件。

```json5
{
  "shortcuts": [
    {
      "shortcutId": "id_test1",
      "label": "$string:shortcut",
      "icon": "$media:aa_icon",
      "visible": true,
      "wants": [
        {
          "bundleName": "com.ohos.hello",
          "moduleName": "entry",
          "abilityName": "EntryAbility",
          "parameters": {
            "testKey": "testValue"
          }
        }
      ]
    }
  ]
}
```

在module.json5配置文件的abilities标签中，针对需要添加快捷方式的UIAbility进行配置metadata标签，使shortcut配置文件对该UIAbility生效。

```json5
"metadata": [
  {
    "name": "ohos.ability.shortcuts",
    "resource": "$profile:shortcuts_config"
  }
]
```

### distributionFilter 字段

该标签用于定义HAP对应的细分设备规格的分发策略，以便在应用市场进行云端分发应用包时做精准匹配。该标签从API10及以后版本开始生效，API9及以前版本使用distroFilter标签。

适用场景：当一个工程中存在多个Entry，且多个Entry配置的deviceTypes存在交集时，则需要通过该标签进行区分。比如下面的两个Entry都支持tablet类型，就需要通过该标签进行区分。

配置规则：该标签支持配置四个属性，包括屏幕形状（screenShape）、窗口分辨率（screenWindow）、屏幕像素密度（screenDensity）、设备所在国家与地区（countryCode）。详见下表。

在分发应用包时，通过deviceTypes与这四个属性的匹配关系，唯一确定一个用于分发到设备的HAP。

如果需要配置该标签，则至少包含一个属性。

如果一个Entry中配置了任意一个或多个属性，则其他Entry也必须包含相同的属性。

screenShape和screenWindow属性仅适用于轻量级智能穿戴设备。

配置方式：该标签需要配置在/resources/base/profile资源目录下，并在metadata的resource标签中引用。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| screenShape | Array | 否 | 标识屏幕形状的支持策略 |
| screenWindow | Array | 否 | 标识应用运行时的窗口分辨率的支持策略 |
| screenDensity | Array | 否 | 标识屏幕的像素密度（dpi：Dot Per Inch）的支持策略 |
| countryCode | Array | 否 | 标识国家与地区的支持策略，取值参考ISO-3166-1标准。支持多个国家和地区枚举定义 |

screenShape标签：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| policy | String | 是 | 标识条件属性的过滤规则。exclude：表示需要排除的value属性。include：表示需要包含的value属性 |
| value | Array | 是 | 支持的取值为circle（圆形）、rect（矩形）。例如，针对智能穿戴设备，可为圆形表盘和矩形表盘分别提供不同的HAP |

screenWindow标签：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| policy | String | 是 | 标识条件属性的过滤规则。当前取值仅支持"include"。include：表示需要包含的value属性 |
| value | Array | 是 | 单个字符串的取值格式为"宽 * 高"，取值为整数像素值，例如"454 * 454" |

screenDensity标签：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| policy | String | 是 | 标识条件属性的过滤规则。exclude：表示需要排除的value属性。include：表示需要包含的value属性 |
| value | Array | 是 | 标识屏幕的像素密度（dpi ：Dot Per Inch）。支持的取值如下：sdpi：表示小规模的屏幕密度（Small-scale Dots per Inch），适用于dpi取值为(0,120]的设备。mdpi：表示中规模的屏幕密度（Medium-scale Dots Per Inch），适用于dpi取值为(120,160]的设备。ldpi：表示大规模的屏幕密度（Large-scale Dots Per Inch），适用于dpi取值为(160,240]的设备。xldpi：表示大规模的屏幕密度（Extra Large-scale Dots Per Inch），适用于dpi取值为(240,320]的设备。xxldpi：表示大规模的屏幕密度（Extra Extra Large-scale Dots Per Inch），适用于dpi取值为(320，480]的设备。xxxldpi：表示大规模的屏幕密度（Extra Extra Extra Large-scale Dots Per Inch），适用于dpi取值为(480, 640]的设备 |

countryCode标签：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| policy | String | 是 | 标识条件属性的过滤规则。exclude：表示需要排除的value属性。include：表示需要包含的value属性 |
| value | Array | 是 | 标识应用需要分发的国家地区码 |

示例如下：

在开发视图的resources/base/profile下定义配置文件，文件名为distributionFilter_config.json，文件名可以自定义。

```json5
{
  "distributionFilter": {
    "screenShape": {
      "policy": "include",
      "value": [
        "circle",
        "rect"
      ]
    },
    "screenWindow": {
      "policy": "include",
      "value": [
        "454*454",
        "466*466"
      ]
    },
    "screenDensity": {
      "policy": "exclude",
      "value": [
        "ldpi",
        "xldpi"
      ]
    },
    "countryCode": {
      "policy": "include",
      "value": [
        "CN"
      ]
    }
  }
}
```

在module.json5配置文件的module标签中定义metadata信息。

```json5
"metadata": [
  {
    "name": "ohos.module.distribution",
    "resource": "$profile:distributionFilter_config"
  }
]
```

### testRunner 字段

此标签用于支持对测试框架的配置。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 是 | 标识测试框架对象名称，取值为长度不超过255字节的字符串 |
| srcPath | String | 是 | 标识测试框架代码路径，取值为长度不超过255字节的字符串 |

testRunner标签示例：

```json5
"testRunner": {
  "name": "myTestRunnerName",
  "srcPath": "etc/test/TestRunner.ts"
}
```

### atomicService 字段

此标签用于支持对元服务的配置。此标签仅在app.json中将bundleType设置为atomicService时生效。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| preloads | Array | 否 | 标识元服务中预加载列表 |
| resizeable | Boolean | 否 | 标识元服务是否支持自适应窗口大小显示。当标签配置成true时，平板横屏模式切换或者折叠屏展开关闭，会自适应屏幕窗口的宽高，使得屏幕显示正常。说明：1.从API version 20开始，支持该标签。2.如果已经适配了平板横屏及折叠屏展开态显示，建议将该标签设置为true。true：表示元服务可以自适应窗口大小。false：表示元服务不可以自适应窗口大小 |

preloads标签：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| moduleName | String | 是 | 标识元服务中当前模块被加载时，需预加载的模块名。不能配置自身modulename，且必须有对应的模块，取值为长度不超过31字节的字符串 |

atomicService标签示例：

```json5
"atomicService": {
  "preloads": [
    {
      "moduleName": "feature"
    }
  ],
  "resizeable": true
}
```

### dependencies 字段

此标签标识模块运行时依赖的共享库列表。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| bundleName | String | 否 | 标识当前模块依赖的共享包包名。取值为长度7~128字节的字符串 |
| moduleName | String | 是 | 标识当前模块依赖的共享包模块名。取值为长度不超过31字节的字符串 |
| versionCode | Number | 否 | 标识当前模块依赖的共享包的版本号。取值范围为0~2147483647 |

dependencies标签示例：

```json5
"dependencies": [
  {
    "bundleName": "com.share.library",
    "moduleName": "library",
    "versionCode": 10001
  }
]
```

### proxyData 字段

此标签标识模块提供的数据代理列表，仅限entry和feature配置。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| uri | String | 是 | 标识用于访问该数据代理的URI，不同的数据代理配置的URI不可重复，且需要满足datashareproxy://当前应用包名/xxx的格式。取值为长度不超过255字节的字符串 |
| requiredReadPermission | String | 否 | 标识从该数据代理中读取数据所需要的权限。若不配置，则其他应用无法使用该代理。非系统应用配置的权限的等级需为system_basic或system_core，系统应用配置的权限的等级没有限制。权限等级可以参考权限列表。取值为长度不超过255字节的字符串 |
| requiredWritePermission | String | 否 | 标识向该数据代理中写入数据所需要的权限。若不配置，则其他应用无法使用该代理。非系统应用配置的权限的等级需为system_basic或system_core，系统应用配置的权限的等级没有限制。权限等级可以参考权限列表。取值为长度不超过255字节的字符串 |
| metadata | Object | 否 | 标识该数据代理的元信息，只支持配置name和resource标签 |

proxyData标签示例：

```json5
"proxyData": [
  {
    "uri": "datashareproxy://ohos.app.hap.myapplication/event/Meeting",
    "requiredReadPermission": "ohos.permission.SYSTEM_FLOAT_WINDOW",
    "requiredWritePermission": "ohos.permission.SYSTEM_FLOAT_WINDOW",
    "metadata": {
      "name": "datashare_metadata",
      "resource": "$profile:datashare"
    }
  }
]
```

### routerMap 字段

此标签标识模块配置的路由表的路径。

routerMap配置文件描述模块的路由表信息，routerMap标签的值为数组类型。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 是 | 标识跳转页面的名称。取值为长度不超过1023字节的字符串 |
| pageSourceFile | String | 是 | 标识页面在模块内的路径。取值为长度不超过255字节的字符串 |
| buildFunction | String | 是 | 标识被@Builder修饰的函数，该函数描述页面的UI。取值为长度不超过1023字节的字符串 |
| data | String | 否 | 标识字符串类型的自定义数据，开发者自行扩展能力，可以通过HapModuleInfo对象中routerMap集合对象下的data获取标签内容，该标签已由系统解析，无需开发者自行解析。每个自定义数据字符串取值不超过128字节 |
| customData | Object | 否 | 标识任意类型的自定义数据，开发者自行扩展能力，可以通过HapModuleInfo对象中routerMap集合对象下的customData获取标签内容，开发者需要调用JSON.parse函数解析出具体内容。总长度不超过4096字节 |

示例如下：

在开发视图的resources/base/profile下面定义配置文件，文件名可以自定义，例如：router_map.json。

```json5
{
  "routerMap": [
    {
      "name": "DynamicPage1",
      "pageSourceFile": "src/main/ets/pages/pageOne.ets",
      "buildFunction": "myFunction",
      "customData": {
        "stringKey": "data1",
        "numberKey": 123,
        "booleanKey": true,
        "objectKey": {
          "name": "test"
        },
        "arrayKey": [
          {
            "id": 123
          }
        ]
      }
    },
    {
      "name": "DynamicPage2",
      "pageSourceFile": "src/main/ets/pages/pageTwo.ets",
      "buildFunction": "myBuilder",
      "data": {
        "key1": "data1",
        "key2": "data2"
      }
    }
  ]
}
```

在module.json5配置文件的module标签中定义routerMap标签，指向定义的路由表配置文件，例如："routerMap": "$profile:router_map"。

data标签：

此标签用于支持在路由表中配置自定义的字符串数据。

data标签示例：

```json5
{
  "routerMap": [
    {
      "name": "DynamicPage",
      "pageSourceFile": "src/main/ets/pages/pageOne.ets",
      "buildFunction": "myBuilder",
      "data": {
        "key1": "data1",
        "key2": "data2"
      }
    }
  ]
}
```

customData标签：

此标签用于支持在路由表中配置自定义数据。

customData对象内部，可以配置任意类型的自定义数据。

customData标签示例：

```json5
{
  "routerMap": [
    {
      "name": "DynamicPage",
      "pageSourceFile": "src/main/ets/pages/pageOne.ets",
      "buildFunction": "myBuilder",
      "customData": {
        "stringKey": "data1",
        "numberKey": 123,
        "booleanKey": true,
        "objectKey": {
          "name": "test"
        },
        "arrayKey": [
          {
            "id": 123
          }
        ]
      }
    }
  ]
}
```

### appEnvironments 字段

此标签标识模块配置的应用环境变量。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| name | String | 否 | 标识环境变量的变量名称。取值为长度不超过4096字节的字符串 |
| value | String | 否 | 标识环境变量的值。取值为长度不超过4096字节的字符串 |

appEnvironments标签示例：

```json5
{
  "module": {
    // ...
    "appEnvironments": [
      {
        "name": "name1",
        "value": "value1"
      }
    ],
    // ...
  }
}
```

### hnpPackages 字段

该标签标识应用包含的Native软件包信息。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| package | String | 是 | 标识Native软件包名称 |
| type | String | 是 | 标识Native软件包类型。支持的取值如下：public：公有类型。private：私有类型 |

hnpPackages标签示例：

```json5
{
  "module": {
    // ...
    "hnpPackages": [
      {
        "package": "hnpsample.hnp",
        "type": "public"
      }
    ],
    // ...
  },
}
```

### fileContextMenu 字段

该标签标识当前HAP的右键菜单配置项，是一个profile文件资源，用于指定描述应用注册右键菜单配置文件。仅在PC/2in1设备上生效。仅允许在entry类型模块中配置。

fileContextMenu标签示例：

```json5
{
  "module": {
    // ...
    "fileContextMenu": "$profile:menu", // 资源配置，指向profile下面定义的配置文件menu.json
    // ...
  }
}
```

在开发视图的resources/base/profile下面定义配置文件menu.json，其中文件名"menu.json"可自定义，需要和fileContextMenu标签指定的信息对应。配置文件中描述了当前应用注册的右键菜单的项目和响应行为。

配置文件根节点名称为fileContextMenu，为对象数组，标识当前module注册右键菜单的数量。（单模块和单应用注册数量不能超过5个，配置超过数量当前只解析随机5个）

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| abilityName | String | 是 | 表示当前右键菜单对应的需要拉起的ability名称 |
| menuItem | 资源id | 是 | 右键菜单显示的信息。命名建议：原则一：[动作]+[应用名]，中文示例：用{App}打开、用{App} （{Plugin}插件） 打开；英文示例：Open with {App}、Open with {App} ({Plugin})。原则二：[动作]+[目的]，示例：压缩为{文件名}、压缩至{路径}、用{App}转换为{格式} |
| menuHandler | String | 是 | 一个ability可以创建多个右键菜单， 该标签与右键菜单显示项一一对应，用于区分用户拉起的不同右键菜单项。开发者可自定义该标签取值，确保该标签在整个ability中唯一。在用户点击右键菜单拉起应用时，会作为参数传递给应用 |
| menuContext | Array | 是 | 定义展示该菜单项需要的上下文，可以支持多种情况，类型为数组 |

menuContext标签：

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| menuKind | Number | 是 | 表示单击如下类型时会触发右键菜单。取值范围如下：0：空白处。1：文件。2：文件夹。3：文件和文件夹 |
| menuRule | String | 否 | 表示采用什么方式选择文件或文件夹时，会触发右键菜单。取值范围如下：single：单选。multi：多选。both：单选或多选。仅当menuKind为1或2时，才会读取该标签，此时不可缺省 |
| fileSupportType | Array | 否 | 表示当选中的文件列表里包含指定的文件类型时，显示右键菜单。当该标签取值为["*"]时，将会读取fileNotSupportType标签。当该标签取值为[]时，将不做任何处理。仅当menuKind为1时，才会读取该标签，此时不可缺省 |
| fileNotSupportType | Array | 否 | 表示当选中的文件列表里包含这些文件类型时，不显示该右键菜单。仅当menuKind为1、且fileSupportType为["*"]时，才会读取该标签 |

resources/base/profile路径下的menu.json资源文件示例如下：

```json5
{
  "fileContextMenu": [
    {
      "abilityName": "EntryAbility",
      "menuItem": "$string:module_desc",
      "menuHandler": "openCompress",
      "menuContext": [
        {
          "menuKind": 0
        },
        {
          "menuKind": 1,
          "menuRule": "both",
          "fileSupportType": [
            ".rar",
            ".zip"
          ],
          "fileNotSupportType": [
            ""
          ]
        },
        {
          "menuKind": 2,
          "menuRule": "single"
        },
        {
          "menuKind": 3
        }
      ]
    }
  ]
}
```

响应行为：

应用进行右键扩展菜单注册后，在文件管理器通过右键操作拉起菜单，该菜单中会有"更多"选项。单击"更多"选项后，会出现注册后的menuItem列表，单击任意一个选项后，文件管理器默认通过startAbility的方式拉起三方应用，除了指定三方应用的包名和ability名之外，want中的parameter中，也会传入如下标签：

| 参数名 | 值 | 类型 |
|-----------|------|-------------|
| menuHandler | 对应注册配置文件中menuHandler的值 | 字符串 |
| uriList | 用户在具体文件上触发右键的uri值，如果空白处响应，此值为空，单个文件响应，数组长度1，多个文件响应则传入对应所有文件的uri值 | 字符串数组 |

### startWindow 字段

该标签指向一个profile文件资源，用于指定UIAbility组件启动页面的配置文件，在开发视图的resources/base/profile下面定义配置文件start_window.json，如果配置了该标签，startWindowIcon和startWindowBackground标签均不生效。

说明：从API version 19开始，支持使用该字段配置增强启动页。

图标与启动页补充：
- 应用图标可通过单层图标或分层图标配置；应用内展示图标时，HDS `hdsDrawable` 处理能力转 `harmonyos-ui-design-kit`。
- 动态切换应用图标属于 AppGallery Kit 的 `appInfoManager` 能力，转 `harmonyos-appgallery-kit`。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| startWindowType | String | 否 | 标识当前UIAbility组件是否隐藏启动页。当前仅支持在2in1设备或平板设备的自由多窗模式下使用。不同取值含义如下："REQUIRED_SHOW"：强制显示启动页。不受Ability管理服务（即StartOptions中hideStartWindow标签）的影响。"REQUIRED_HIDE"：强制隐藏启动页。不受Ability管理服务（即StartOptions中hideStartWindow标签）的影响。"OPTIONAL_SHOW"：可选显示，默认行为为显示启动页，如果Ability管理服务（即StartOptions中hideStartWindow标签）设置隐藏启动页，则隐藏启动页。如未配置该标签，默认取值为"REQUIRED_SHOW"，即强制显示启动页。从API version 20开始支持该标签 |
| startWindowAppIcon | String | 否 | 标识当前UIAbility组件启动页面图标资源文件的索引，取值为长度不超过255字节的字符串。从API version 19开始支持该字段 |
| startWindowIllustration | String | 否 | 标识当前UIAbility组件启动页面插画资源文件的索引，取值为长度不超过255字节的字符串。从API version 19开始支持该字段 |
| startWindowBrandingImage | String | 否 | 标识当前UIAbility组件启动页面品牌标识资源文件的索引，取值为长度不超过255字节的字符串。从API version 19开始支持该字段 |
| startWindowBackgroundColor | String | 是 | 标识当前UIAbility组件启动页面背景颜色资源文件的索引，取值为长度不超过255字节的字符串。从API version 19开始支持该字段 |
| startWindowBackgroundImage | String | 否 | 标识当前UIAbility组件启动页面背景图片资源文件的索引，取值为长度不超过255字节的字符串。从API version 19开始支持该字段 |
| startWindowBackgroundImageFit | String | 否 | 标识当前UIAbility组件启动页面背景图像适应方式，支持的取值如下：Contain：按照宽高比进行缩小或放大，图片完全显示在显示边界内。Cover：按照宽高比进行缩小或放大，图片两边都大于或等于显示边界。Auto：自适应显示。Fill：不按照宽高比进行放大或缩小，图片充满显示边界。ScaleDown：按照宽高比显示，图片缩小或保持不变。None：保持原有尺寸显示。从API version 19开始支持该字段。默认值：Cover |
| startWindowColorModeType | String | 否 | 标识当前UIAbility组件启动页深浅色模式，仅作用于同进程间拉起场景。不同取值含义如下："FOLLOW_SYSTEM"：启动页颜色模式跟随系统深浅色。"FOLLOW_APPLICATION"：启动页颜色模式跟随应用深浅色。如未配置该字段，默认取值为"FOLLOW_SYSTEM"，即启动页颜色模式跟随系统深浅色。从API version 20开始支持该字段。默认值：FOLLOW_SYSTEM |

resources/base/profile路径下的start_window.json资源文件示例如下：

```json5
{
  "startWindowType": "REQUIRED_SHOW",
  "startWindowColorModeType": "FOLLOW_SYSTEM",
  "startWindowAppIcon": "$media:start_window_app_icon",
  "startWindowIllustration": "$media:start_window_illustration",
  "startWindowBrandingImage": "$media:start_window_branding_image",
  "startWindowBackgroundColor": "$color:start_window_back_ground_color",
  "startWindowBackgroundImage": "$media:start_window_back_ground_image",
  "startWindowBackgroundImageFit": "Cover"
}
```

### systemTheme 字段

该标签指向一个profile文件资源，用于指定当前应用使用的系统主题配置文件。从API version 20开始，支持该标签。

systemTheme标签示例：

```json5
{
  "module": {
    // ...
    "systemTheme": "$profile:theme_config", // 资源配置，指向profile下面定义的配置文件theme_config.json
  }
}
```

在开发视图的resources/base/profile下面定义配置文件theme_config.json，其中文件名"theme_config.json"可自定义为"theme_config"开头文件名，例如"theme_config"、"theme_config_1"。需要和systemTheme标签指定的信息对应。配置文件中标识当前应用使用的系统主题。

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| systemTheme | String | 是 | 标识当前应用使用的系统主题，取值为引用系统主题名称的枚举。枚举支持的取值如下：$ohos:theme:ohos_theme 系统默认的主题 |

resources/base/profile路径下的theme_config.json资源文件示例如下：

```json5
{
  "systemTheme": "$ohos:theme:ohos_theme"
}
```

### requiredDeviceFeatures 字段

| 字段 | 类型 | 是否必填 | 说明 |
|-------|------|----------|-------------|
| phone | Array | 否 | 手机设备需要支持的设备特性，当前支持取值如下：large_screen：表示设备需要支持大屏横屏 |

requiredDeviceFeatures标签示例：

```json5
{
  "module": {
    "requiredDeviceFeatures": {
      "phone": [
        "large_screen"
      ]
    },
  }
}
```

---
