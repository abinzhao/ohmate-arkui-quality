获取字体大小和粗细。

生命周期回调方法onConfigurationUpdated的config参数可接收字体大小（fontSizeScale）与字体粗细（fontWeightScale）。

注册系统环境变化的监听后，在系统环境变化时可触发回调。

应用冷启动查询系统字体大小档位。
let context = this.getUIContext().getHostContext() as common.UIAbilityContext;
let fontSizeScale: number = context.config?.fontSizeScale ?? 1;
