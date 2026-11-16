# QualLens 上架审核材料指南

审核自查使用六篇华为开发者论坛文章整理出的 49 条规则目录，并以当前构建产品为入口沿模块依赖链扫描实际代码、配置、资源与构建产物。默认排除 debug、test、mock、fixture 和 generated 模块；未找到构建产物时仍执行源码扫描，但 HAP 发布属性保持未核验。只有实际内容触发的规则进入检测结果；不会要求所有项目补齐账号、支付、广告或生成内容资质。同一规则内的人工核验也按具体场景触发：普通登录不要求 VIP/内网录屏，医疗提示不要求加速器提示，没有权限声明的模块不产生权限行为缺口。

## 目录

- [结果判定](#结果判定)
- [工程配置](#工程配置)
- [AGC 材料](#agc-材料)
- [同开发者应用清单](#同开发者应用清单)

## 结果判定

| 分类 | 含义 | 示例 |
| --- | --- | --- |
| 需整改 | 有可定位工程证据的确定性不符合项 | 权限用途无效；HAP 标记为 debug；提交名称不一致 |
| 待确认 | 启发式或 AI 发现，需要人工确认的候选 | 默认同意文本候选；入口存在 Web 容器 |
| 待人工/设备核验 | 需要运行、设备或商店现场证据的检查 | 举报入口可达；广告关闭行为；拒绝权限后的重试 |
| 材料缺口 | 没有提供对应材料或材料不足以证明通过 | 未提供截图；未提供隐私政策；名称权利待核验 |
| 已通过 | 仅所列本地校验点通过 | SDK 权限用途与 usedScene 匹配；名称长度符合本地规则 |
| 不适用/无法检测 | 当前工程未触发或工具范围不支持 | 无支付能力；当前 SDK 无法核对某类字段 |

### 截图规格

`AG-INFO-02` 会按比例把截图分成手机（9:16）、平板（3:2）、电脑（16:9）三组，逐张核对最低分辨率（1080×1920 / 1920×1280 / 1920×1080）、文件大小 ≤5MB，并按组核对 3–10 张的数量与内容重复。比例无法归类的截图单独报出，不会静默跳过。截图内容（个人信息、第三方元素、机型外观、与功能不符）由视觉复核或人工确认。

### 视觉复核（需要模型）

勾选 AI 语义复核且当前模型支持图片输入时，最多 3 张截图会随候选一起发送给模型，检查个人信息、第三方元素与非华为机型外观、以及截图宣称与提交描述是否一致。视觉结论只作为候选，失败、超时或证据不足都保留本地结果并记录缺口；截图 Base64 只存在于本次请求，不写入报告、证据或日志。

### 提审备注

`--output` 导出会额外生成 `appgallery-notes.md`，把已触发且需要人工解释的规则（审核访问方式、名称/主体差异、备案、单机声明、广告、生成式 AI 资质、隐私同意方式等）整理成可直接粘贴到 AGC 备注栏的草稿。草稿只含占位符，不保存账号、密码或证件号。

每项包含说明、整改建议、证据引用与来源。`certainty` 为 `confirmed`、`candidate` 或 `unverified`，分别表示所列本地事实已核对、候选待确认、证据不足。匹配客服字样只证明文本存在，不证明客服可用；缺少字样不证明运行时没有该功能。没有触发线索的规则不列为缺失，也不列为通过。

IDE 结果页按概览、需整改、待确认、待人工、材料缺口、已通过和规则与能力组织；搜索、维度与方法筛选放在“筛选与证据范围”折叠区。每个问题展示为什么需要处理、影响范围、工程证据、整改建议、验证方式和官方依据。长列表按批展开，覆盖统计与输入限制可折叠查看。人工项和材料缺口不会把整次扫描标成 `incomplete`；只有读取、解析、工具缺失或结果截断等扫描缺口才会。

IDE 首屏直接显示“扫描范围”和“开始审核当前工程”；材料放在“补充 AGC 材料与构建产物（可选）”折叠区，不是开始审核的前置条件。构建产物留空时自动查找 `entry/build/default/outputs/default` 下的 HAP；材料留空沿用工程审核配置，提交只作为本轮输入。权限静态校验会拒绝空白 `usedScene.abilities` 声明；有用途文字仍需核验实际行为。

本地预检始终执行且不依赖模型。增加 AI 语义复核需要已选择活动模型、开启任务 AI 辅助，并勾选“本轮增加 AI 语义复核”。模型只接收可复核候选、证据 ID、内容哈希和相关已解析字符串的脱敏线索，每份文本线索最多 1600 字符；超限在报告中说明，不发送整份源码。未出现符合条件的候选时不调用模型。AI 的请求范围和逐项评估单独展示；响应必须匹配当前检查点及其证据引用，超时、无效回复或证据不足均保留本地结果并标注 AI 状态。AI 判断不能证明实际行为或保证提审通过。

## 工程配置

在工程根 `quallens.config.json5` 的现有配置旁增加 `appgallery`：

```json5
{
  appgallery: {
    enabled: false,
    metadata: "quallens.appgallery.json5",
    privacyPolicy: "docs/privacy.md",
    screenshots: ["docs/screenshots"],
    portfolio: "quallens.apps.json5",
    artifact: "entry/build/default/outputs/default/entry-default-signed.hap",
    includeDevelopmentModules: false,
    failOn: "none",
    ai: "none"
  }
}
```

这些路径作为检查默认值。`enabled` 只控制 Hvigor 是否把 `quallensAppGallery` 纳入质量任务，CLI 显式检查仍会执行。Hvigor 始终使用本地规则；`failOn: "blocker"` 仅阻断带可定位证据、置信度为 1 的高风险静态阻断发现，不把 AI、启发式候选或待人工缺口当作阻断。

## AGC 材料

全部字段可选。仅当当前业务触发必要核验，或已提供材料尚不能证明有效性时提示缺口。真实账号密码、证件、Token 和私钥不得放入审核材料。

```json5
{
  schemaVersion: "quallens.appgallery-metadata/1.0",
  submission: {
    developerName: "示例公司",
    appName: "示例指南",
    bundleName: "com.example.guide",
    category: "工具",
    tags: ["效率"],
    icon: "docs/submission-icon.png",
    description: "服务场景及主要功能说明",
    privacyPolicyUrl: "https://example.com/privacy",
    testAccount: { provided: true, vip: false },
    filing: { type: "app", entity: "示例公司", serverInMainland: true },
    privacyLabels: ["设备信息"],
    aiDeclaration: {
      generative: false,
      contentLabeling: false,
      algorithmFiling: "适用性需人工核验",
      securityAssessment: "适用性需人工核验"
    }
  },
  materials: {
    demoVideoProvided: false,
    privacyPolicySnapshot: "docs/privacy.md",
    qualificationProvided: false
  }
}
```

声明“已提供”只证明材料中的声明，不代表系统验证了账号、备案、隐私标签或资质。开发主体使用 `developerName`，不会把 app.json5 的 vendor 当作法律主体。

## 同开发者应用清单

```json5
{
  schemaVersion: "quallens.appgallery-portfolio/1.0",
  apps: [
    { name: "示例应用一", developerName: "示例公司", bundleName: "com.example.one", features: ["场景说明"] },
    { name: "示例应用二", developerName: "示例公司", bundleName: "com.example.two", features: ["差异说明"] }
  ]
}
```

最多 200 项，仅用于同主体相似场景候选比较，不联网获取或认证市场应用清单。命令与输出见 [CLI 使用指南](cli.md)。
