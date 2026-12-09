# QualLens Debug Kit

面向 HarmonyOS 应用调试的 byteCodeHar，提供应用内调试面板、环境与开关、Mock、网络与日志观察、问题包导出与崩溃前轨迹。

最低兼容 HarmonyOS 6.0.0（API20），推荐使用 API26 工具链。Debug Kit 只用于调试构建，生产构建应排除依赖或禁止初始化。

## 安装

在消费工程的 `oh-package.json5` 中声明依赖：

```json5
{
  "dependencies": {
    "@quallens/debug-kit": "^0.7.0"
  }
}
```

然后执行：

```sh
ohpm install @quallens/debug-kit
```

中心仓出现该版本后，可以使用 `ohpm install @quallens/debug-kit@0.7.0` 固定版本。

## 使用

在 UIAbility 或页面上下文中创建运行时并挂载悬浮面板，详见仓库 `docs/user/debug-kit-har.md`。网络、Web、存储和组件树能力需要宿主注册适配器或资源；未接入时面板不会自动产生数据。

## 隐私

调试数据保存在应用沙箱内，不上传。导出的问题包和抓图可能包含敏感信息，请在导出前确认。

## 许可

Apache-2.0，见包内 `LICENSE`。
