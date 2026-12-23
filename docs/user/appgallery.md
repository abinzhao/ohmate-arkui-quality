# QualLens 上架审核材料指南

审核自查使用六篇华为开发者论坛文章整理出的 49 条规则目录，并以当前构建产品为入口沿模块依赖链扫描实际代码、配置、资源与构建产物。默认排除 debug、test、mock、fixture 和 generated 模块；未找到构建产物时仍执行源码扫描，但 HAP 发布属性保持未核验。只有实际内容触发的规则进入检测结果；不会要求所有项目补齐账号、支付、广告或生成内容资质。同一规则内的人工核验也按具体场景触发：普通登录不要求 VIP/内网录屏，医疗提示不要求加速器提示，没有权限声明的模块不产生权限行为缺口。

## 目录

- [结果判定](#结果判定)
- [工程配置](#工程配置)
- [AGC 材料](#agc-材料)
- [同开发者应用清单](#同开发者应用清单)

## 结果判定

**政策依据与覆盖范围**：截至 2026-12-23，49 条本地规则均有明确的官方条款与适用范围。依据包括[应用审核指南](https://developer.huawei.com/consumer/cn/doc/doccenter-submission/50104?docScope=all)、[元服务审核指南](https://developer.huawei.com/consumer/cn/doc/doccenter-submission/50129?docScope=all)、[APP 备案指引](https://developer.huawei.com/consumer/cn/doc/doccenter-submission/50130?docScope=all)、[隐私标签说明](https://developer.huawei.com/consumer/cn/doc/doccenter-submission/privacy-label?docScope=all)及官方隐私常见问题。`appgallery rule <ID>` 返回条款、核对范围与已确认的页面更新时间；`verified: true` 只表示列出的范围已对照。例如截图尺寸上限、具体履约材料和单机声明的联网例外仍须另核。六篇论坛文章仅作解释辅证；采集时间和正文 SHA-256 标识离线快照，不是政策生效日期。

`evidencePlan` 按自动分析、材料比对和人工复核列出每条规则的子检查；它描述能检查什么，不代表本次已经执行。旧字段 `clause` 是专题分类，不能代替 `policy.clause`。

资质、年龄分级、特殊类型应用、知识产权及实时材料要求均未全章覆盖。提审前请查看[审核政策总览](https://developer.huawei.com/consumer/cn/doc/doccenter-submission/50000?docScope=all)与当前指南，并在**同渠道、同开发主体**的 AGC 记录回读应用、包名、版本、元数据和材料；本工具不登录 AGC，不将本地声明视为线上回读。

| 分类 | 含义 | 示例 |
| --- | --- | --- |
| 需整改 | 有可定位工程证据的确定性不符合项 | 权限用途无效；HAP 标记为 debug；提交名称不一致 |
| 待确认 | 启发式或 AI 发现，需要人工确认的候选 | 默认同意文本候选；入口存在 Web 容器 |
| 待人工/设备核验 | 需要运行、设备或商店现场证据的检查 | 举报入口可达；广告关闭行为；拒绝权限后的重试 |
| 材料缺口 | 没有提供对应材料或材料不足以证明通过 | 未提供截图；未提供隐私政策；名称权利待核验 |
| 已通过 | 仅所列本地校验点通过 | SDK 权限用途与 usedScene 匹配；名称长度符合本地规则 |
| 不适用 | 有证据表明该条件不适用于本次提审 | 未触发、未找到支付线索不能据此判定不适用 |
| 当前无法检测 / 政策未覆盖 | 工具缺少检测能力，或主政策尚无逐条对照 | 年龄分级全章、实时材料要求；均不计为通过 |

### 截图规格

`AG-INFO-02` 会按比例把截图分成手机（9:16）、平板（3:2）、电脑（16:9）三组，逐张核对最低分辨率（1080×1920 / 1920×1280 / 1920×1080）、文件大小 ≤5MB，并按组核对 3–10 张的数量与内容重复。比例无法归类的截图单独报出，不会静默跳过。截图内容（个人信息、第三方元素、机型外观、与功能不符）由视觉复核或人工确认。

### 视觉复核（需要模型）

上架预检默认不调用模型。IDE 的“本轮增加 AI 语义复核（仅文本）”和 CLI 的 `--ai` 都不授权发送原图。提供截图目录、抓取设备截图或配置支持图片的模型，只会让截图参与本地检查。IDE 不提供图片发送入口。

DevEco 的通用“重试”只重跑本地预检。要让当前模型再做一次文本复核，请回到表单重新勾选；切换模型不会沿用上一次授权。

视觉回包须逐张匹配三个唯一检查点。全部返回有效结论且无证据缺口才计入 `vision.reviewed`；响应无效、检查点缺失或证据不足会按图和检查点列出。单次超时不取消其他图片；取消整轮则停止发起新请求。要求 AI 但未完整复核时返回 `incomplete`，本地结果仍保留；整轮取消为 `cancelled`（CLI 退出 130）。

CLI 可单独选择本轮要发送的 1–3 个 PNG/JPEG 文件。先生成本地编辑页：

```sh
quallens appgallery prepare-images --output review
```

打开 `review/appgallery-image-editor.html`，用文件选择器挑选截图。可拖框裁剪或用实色遮盖，检查预览后导出 PNG 副本。页面离线处理，不上传、不覆盖源图；退出前未导出的编辑不保留。将导出的文件放入工程的截图目录，再明确点名准备发送的副本：

```sh
quallens appgallery check --screenshots review/shots --ai --ai-images review/shots/review-edited.png
```

`--ai-images` 用逗号分隔工程内的文件路径，不展开目录。已有截图材料时必须从中选择；未指定或配置截图材料时，点名的文件也是本地材料。终端列出用途、接收模型及端点、数量和路径；输入本次请求 ID 才批准发送这些文件的当前内容、相对路径和尺寸。若点名未经编辑的文件，就会按其原内容发送。视觉请求失败时可能对同图重试一次。拒绝只继续已授权的文本复核；批准前按 Ctrl-C 不发图并取消本轮。非交互调用不能批准，文件变化须重新确认。截图 Base64 不写入报告、证据或日志；远端副本按模型服务条款保留。

### 提审备注

`--output` 导出会额外生成 `appgallery-notes.md`，把已触发且需要人工解释的规则（审核访问方式、名称/主体差异、备案、单机声明、广告、生成式 AI 资质、隐私同意方式等）整理成可直接粘贴到 AGC 备注栏的草稿。草稿只含占位符，不保存账号、密码或证件号。

每项包含说明、整改建议、证据引用与来源。`certainty` 为 `confirmed`、`candidate` 或 `unverified`，分别表示所列本地事实已核对、候选待确认、证据不足。匹配客服字样只证明文本存在，不证明客服可用；缺少字样不证明运行时没有该功能。没有触发线索的规则不列为缺失，也不列为通过。

IDE 结果页按概览、需整改、待确认、待人工、材料缺口、已通过和规则与能力组织；搜索、维度与方法筛选放在“筛选与证据范围”折叠区。每个问题展示为什么需要处理、影响范围、工程证据、整改建议、验证方式和官方依据。长列表按批展开，覆盖统计与输入限制可折叠查看。人工项和材料缺口不会把整次扫描标成 `incomplete`；只有读取、解析、工具缺失或结果截断等扫描缺口才会。

IDE 首屏直接显示“扫描范围”和“开始审核当前工程”；材料放在“补充 AGC 材料与构建产物（可选）”折叠区，不是开始审核的前置条件。材料留空沿用工程审核配置，提交只作为本轮输入。权限静态校验会拒绝空白 `usedScene.abilities` 声明；有用途文字仍需核验实际行为。

**选择提审 HAP**：未指定文件时，只读取当前产品和唯一模块/target 的 Hvigor `intermediates/hap_metadata/<target>/output_metadata.json`，并核对同一构建目录 `outputs/<target>` 的 HAP。缺清单、多个候选（包括 signed/unsigned 并存）或身份不符时不自动选包。使用 `--product <产品> --artifact <工程内HAP路径>` 明确选择；已有文件的名称和清单的签名标记都不能证明签名有效。

只有 HAP 的发布标志、包名与版本身份可核对时才给出对应的本地通过项。报告记录实际文件的 SHA-256；可在元数据 `submission.release.artifactSha256` 中填写最终提审文件的 64 位十六进制 SHA-256，比对不符时列为材料缺口。相同版本号不代表相同文件；没有提审哈希时不能证明文件是最终包，即使哈希一致也不能证明已签名、已安装或已在 AGC 提交。

本地预检不依赖模型。IDE 需要已选择活动模型、开启任务 AI 辅助，并在本轮勾选文本复核。语义请求包含候选摘要、证据 ID、相关路径和内容哈希，以及已解析字符串的限长脱敏线索（每份最多 1600 字符）；可附已启用的规则与项目记忆，不发送整份源码。没有符合条件的候选时不发起语义复核。若另已启用自动记忆提取，AI 任务完成后还可能向同一模型发送限长的报告文本摘要。AI 判断不能证明实际行为或保证提审通过。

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
