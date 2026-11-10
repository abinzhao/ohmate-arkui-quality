# QualLens 上架审核材料指南

审核自查使用六篇华为开发者论坛文章整理出的 49 条规则目录，对当前项目实际代码、配置与提供的材料进行定向分析。只有实际内容触发的规则进入检测结果；不会要求所有项目补齐账号、支付、广告或生成内容资质。同一规则内的人工核验也按具体场景触发：普通登录不要求 VIP/内网录屏，医疗提示不要求加速器提示，没有权限声明的模块不产生权限行为缺口。

## 结果判定

| 分类 | 含义 | 示例 |
| --- | --- | --- |
| 符合项 | 所列本地校验点与对应要求匹配 | SDK 权限用途与 usedScene 配置匹配；提交包名与本地包名一致 |
| 不符合项 | 已发现配置不匹配或需要人工确认的候选 | 权限用途无效；提交名称不一致；默认同意文本候选 |
| 缺失项 | 已存在能力或材料触发了必要校验，但缺少实现线索或核验记录 | 支付代码存在但未找到客服方式；名称已配置但尚未核验名称权利 |

每项包含说明、整改建议、证据引用与来源。`certainty` 为 `confirmed`、`candidate` 或 `unverified`，分别表示所列本地事实已核对、候选待确认、证据不足。匹配客服字样只证明文本存在，不证明客服可用；缺少字样不证明运行时没有该功能。没有触发线索的规则不列为缺失，也不列为通过。

IDE 结果页支持三类结果、搜索、维度与方法筛选；选择项目查看说明和建议。长列表按批展开，覆盖统计与输入限制可折叠查看。七维指标的分母仅包含已触发检查点，未触发维度显示“未触发”；统一报告的覆盖汇总也排除未触发维度。应用组合材料只触发清单实际命中的同质化类别。

IDE 表单将选填材料与检查方式分开展示，每项显示格式提示并支持选择工程内文件；截图可按行填写多个文件或目录。留空沿用工程审核配置，提交只作为本轮输入。权限静态校验会拒绝空白 `usedScene.abilities` 声明；有用途文字仍需核验实际行为。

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
