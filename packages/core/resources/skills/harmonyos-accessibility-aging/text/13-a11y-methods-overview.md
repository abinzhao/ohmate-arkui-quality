无障碍方法开发指导
无障碍方法主要为开发者提供两类核心能力，主要包括ArkUI组件提供的无障碍操作回调以及无障碍服务提供的状态查询方法。

本文中所有示例的效果验证，均需开启屏幕朗读后进行。

表5 无障碍方法主要功能

功能类别	方法/属性	说明
无障碍焦点状态回调	onAccessibilityFocus	监听组件获取或失去无障碍焦点的状态变化。
无障碍触屏事件回调	onAccessibilityHover	监听单指触摸（悬停）操作，在屏幕朗读模式下触发。
无障碍点击事件回调	onAccessibilityActionIntercept	无障碍点击操作回调，可以拦截消费该事件。
触摸浏览状态判断	on/off touchGuideStateChange	监听触摸浏览功能的启用/关闭状态变化。
主动聚焦	sendAccessibilityEvent('requestFocusForAccessibility')	触发焦点的主动聚焦。
主动播报	accessibility.sendAccessibilityEvent('announceForAccessibility')	触发焦点的主动播报。
