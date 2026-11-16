# 构建、依赖、混淆与验证

## 一、依赖版本统一

参考工程根 `VersionFile.json5`：

```
{
  version: "1.0.0",
  "dependencies": {
    "hypium-version": "1.0.19",
    "hamock-version": "1.0.0",
    "imageknife-version": "3.2.8",
  }
}
```

模块 `oh-package.json5` 通过 `parameterFile` 引用占位符：

```
{
  "version": "1.0.0",
  "parameterFile": "../VersionFile.json5",
  "dependencies": {
    "@ohos/imageknife": "@param:dependencies.imageknife-version"
  }
}
```

- 新增三方依赖必须走同一机制，禁止在单个模块内锁定与其它模块不一致的版本。
- 局部依赖（同仓库模块）用 `file:` 相对路径（如 `"@ohos/common": "file:../../common"`）；模块间依赖方向必须向下。
- 新增依赖前说明必要性、体积、维护状态、许可证、兼容版本与 Native 影响。

## 二、包体与构建选项

- 入口 HAP 可通过 `buildOption.arkOptions.runtimeOnly.packages` 把确定为运行期依赖的 HAR 标记出来，减少编译期解析与包体开销（参考工程标记了公共模块）；仅对已验证安全的能力模块开启，不得用于绕过类型检查。

```
"buildOption": {
  "arkOptions": {
    "runtimeOnly": {
      "packages": ["@ohos/common", "@ohos/commonbusiness"]
    }
  }
}
```

- 多产品/多 target 工程必须显式声明 product 与 target 后再构建与验证。

## 三、混淆与保留

- 每个模块维护 `obfuscation-rules.txt`（自身混淆规则）与 `consumer-rules.txt`（对外保留规则），在模块 `build-profile.json5` 的 release 构建选项中启用。
- 公开 API、资源 key、序列化字段、持久化结构、反射与动态调用目标必须 `-keep`；混淆规则变更必须回归直接消费者。
- Release 前验证混淆影响：包体、启动、关键路径与持久化迁移。
- 混淆规则细节（`-keep-*`、`nameCache`、字节码混淆）转 `arkts-arkguard-skill`。

## 四、Code Linter 前置

`devecocli check lint` 依赖工程根 `code-linter.json5`。工程缺少该文件时 lint 不可直接执行，必须先由 DevEco 生成或项目提供，并在验证报告中标注为环境前置问题，不能与本次回归失败混报。

## 五、验证入口

统一使用本仓库脚本输出证据表，禁止只做静态阅读：

```
# 只跑快速检查（preflight + ArkTS 静态检查 + lint）
node .trae/scripts/verify-hmos.mjs --project <工程绝对路径> \
  --files <本次改动的 .ets 文件...> --steps preflight,arkts,lint

# 版本敏感的接口改动，追加兼容性检查
node .trae/scripts/verify-hmos.mjs --project <工程绝对路径> \
  --files <改动文件...> --steps preflight,compat,arkts,lint

# 结构性改动，追加模块构建
node .trae/scripts/verify-hmos.mjs --project <工程绝对路径> \
  --module phone@default --build-mode debug --steps preflight,lint,build
```

脚本会打印 SDK 基线与"命令 | 验证目标 | 退出码 | 结论"证据表，并区分"失败"与"未执行（环境前置）"。

分层验证要求：

| 改动类型 | 最低验证 |
| --- | --- |
| 目录、导出、路由、依赖结构 | lint + 受影响模块 build + 直接消费者 build |
| 纯逻辑、类型、模型、服务 | `check arkts` + lint + 受影响模块 build |
| 版本敏感 API | `check compat` + 专项技能版本切片核对 |
| UI、导航、状态交互 | lint + build + 唯一模拟器 run + UI layout + 错误日志 |
| 测试代码 | 对应 target build；测试执行结果单独报告 |

- 恰好一个模拟器时可自动选择；多个模拟器必须询问；无模拟器时降级为 lint/build 并标注运行与 UI 未验证。
- 不自动执行卸载、签名、clean、发布、上传等高风险操作。

## 六、检查清单

- [ ] 依赖版本集中声明，无模块间版本漂移。
- [ ] `runtimeOnly` 只用于已验证安全的模块。
- [ ] 模块级混淆与保留规则存在，公开契约已 keep。
- [ ] `code-linter.json5` 存在或已标注为环境前置问题。
- [ ] 交付附验证证据表，含命令、目标、退出码、结论与未验证项。
