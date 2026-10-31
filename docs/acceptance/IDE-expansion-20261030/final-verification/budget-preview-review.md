# 原生 Preview 像素核对

候选 ZIP：`0b4a8457b5d80131b60de222ed071b3407037230d0beeae17cce079afe2c48a5`。

[实际画面](./budget-preview.png)由 DevEco Preview 内的浏览器通过 `CefDevToolsClient.Page.captureScreenshot` 获取，1264×1494，Canvas 为193×56。画面显示“质量状态”，与 `QualityCard` 默认参数及生成的 `Subject()` 调用一致；顶部路径对应 `ohmate_examples/OHMate_e9e7debd0430`。已直接打开 PNG 核对。

[运行记录](../../../evidence/3e35c5c0a8035ca79c526fef9918e11e676b7aabf4cbdbe1f6f84e6d5adb93c8.json.gz)保留示例源码、路径、DOM、PNG 哈希及四组通过项。隔离宿主使用软件渲染以避开锁屏期间的 Metal 队列等待；该证据验证原生 Preview 产物，不能替代桌面焦点、前台输入、默认渲染器或设备体验。
