开关状态查询及监听
无障碍支持监听和查询屏幕朗读开关和触摸浏览状态，接口及对应功能参考表6和表7。

表6 监听查询屏幕朗读开关状态

方法	功能
accessibility.on('screenReaderStateChange')	监听屏幕朗读功能启用状态变化事件。
accessibility.off('screenReaderStateChange')	取消监听屏幕朗读功能启用状态变化事件。
accessibility.isScreenReaderOpenSync(): boolean	同步检测当前是否开启屏幕朗读模式。
表7 监听查询触摸浏览开关状态

方案	功能
accessibility.on('touchGuideStateChange')	监听触摸浏览功能启用状态变化事件。
accessibility.off('touchGuideStateChange')	取消监听触摸浏览功能启用状态变化事件。
accessibility.isOpenTouchGuideSync()	同步检测当前是否开启触摸浏览模式。

