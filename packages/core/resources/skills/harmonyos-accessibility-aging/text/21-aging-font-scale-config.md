应用适配适老化大字体
开启路径

在“设置-辅助功能-关怀模式-放大显示”中开启。

各档位对应参数：

档位	字体大小	字体粗细
标准	1倍	1倍
大1档	1.15倍	1倍
大2档	1.3倍	1.1倍
大3档	1.45倍	1.1倍
大4档	1.75倍	1.25倍
大5档	2.0倍	1.25倍
大6档	3.2倍	1.25倍
适配方法

当前默认应用不跟随系统字体的变化。如需跟随系统字体变化，并设置最大跟随变化的倍数，请按以下步骤操作：

app.json5配置文件适配。

通过配置"configuration": "$profile:configuration"，指向base/profile/configuration.json文件；

{
  "app": {
    "bundleName": "com.example.myapplication",
    "vendor": "example",
    "versionCode": 1000000,
    "versionName": "1.0.0",
    "icon": "$media:app_icon",
    "label": "$string:app_name",
    "configuration": "$profile:configuration"
  }
}
在base文件目录下新增profile文件夹，并在此目录下新增 configuration.json 文件。

配置"fontSizeScale": "followSystem"表示该应用的字体大小将根据系统设置进行缩放，"fontSizeMaxScale": "1.3"表示应用字体大小随系统变化的最大缩放比例为1.3倍。

{
  "configuration": {
    "fontSizeScale": "followSystem",
    "fontSizeMaxScale": "1.3"
  }
}
若应用需适应系统字体大小的变化，最大应调整至1.75倍，但部分组件可调整至2倍。

首先需要按照上述步骤配置"fontSizeMaxScale"为1.75。

{
  "configuration": {
    "fontSizeScale": "followSystem",
    "fontSizeMaxScale": "1.75"
  }
}
然后，为Text添加maxFontScale属性，传递参数为2，表示该Text组件跟随系统字体大小变化的最大倍数为2倍。

Text('hello world!')
  .fontSize($r('sys.float.Body_M'))
  .maxFontScale(2)
  .fontColor($r('sys.color.font_secondary'))
当Text组件配置了maxFontScale属性时，将采用组件设置的最大放大倍数，而非系统默认的最大放大倍数。

若应用不需要跟随系统字体大小变化，无需配置。

