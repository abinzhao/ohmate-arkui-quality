# 典型示例模式

## 触摸事件读取坐标

适用场景：
- 获取触摸类型。
- 获取触点相对组件、窗口、屏幕或全局坐标。
- 处理 `Cancel` 场景。

模式：

```ts
.onTouch((event?: TouchEvent): void => {
  if (!event) {
    return;
  }
  if (event.type === TouchType.Down) {
    // 处理按下
  }
  if (event.touches && event.touches.length > 0) {
    const touch: TouchObject = event.touches[0];
    const x: number = touch.x;
    const y: number = touch.y;
    const windowX: number = touch.windowX;
    const windowY: number = touch.windowY;
  }
})
```

注意：
- `touches` 使用前必须判断是否为空。
- 新代码不要使用已废弃的 `screenX/screenY`。

## 鼠标事件读取按键与坐标

适用场景：
- 处理左键、右键、移动、悬浮。
- 读取鼠标坐标和原始移动增量。

模式：

```ts
.onMouse((event: MouseEvent): void => {
  const button: MouseButton = event.button;
  const action: MouseAction = event.action;
  const x: number = event.x;
  const y: number = event.y;
  const windowX: number = event.windowX;
  const windowY: number = event.windowY;
})
```

注意：
- 外接鼠标场景才触发鼠标事件。
- `screenX/screenY` 已废弃，使用 `windowX/windowY`。

## 按键事件消费

适用场景：
- 组件获焦后处理键盘或遥控器按键。
- 拦截并消费特定按键。

模式：

```ts
.focusable(true)
.onKeyEvent((event: KeyEvent): boolean => {
  if (event.keyCode === 0) {
    return false;
  }
  return true;
})
```

注意：
- 默认不可获焦组件需要先设置 `focusable(true)`。
- 返回 `true` 表示事件已处理。
- 需要前置拦截输入法前按键时使用 `onKeyPreIme`。

## 拖拽数据设置与接收

适用场景：
- 组件作为拖起方设置拖拽数据。
- 组件作为落入方读取拖拽数据。

模式：

```ts
.draggable(true)
.onDragStart((event: DragEvent): void => {
  // 使用文档定义的 UnifiedData 设置拖拽数据
})
.allowDrop([])
.onDrop((event?: DragEvent): void => {
  if (!event) {
    return;
  }
  try {
    const data: UnifiedData = event.getData();
  } catch (error) {
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(String(error));
  }
})
```

注意：
- `getData()` 可能出现数据缺失或数据错误，需要处理错误码。
- `onDrop` 中应主动设置接收结果时，按文档使用 `setResult()`。
- 异步数据加载应使用 `startDataLoading()` 并处理取消和异常。

## 焦点与悬浮反馈

适用场景：
- PC/2in1、TV、键盘导航或鼠标悬浮反馈。

模式：

```ts
.focusable(true)
.onFocus((): void => {
  // 设置获焦态
})
.onBlur((): void => {
  // 恢复失焦态
})
.onHover((isHover: boolean, event: HoverEvent): void => {
  if (isHover) {
    // 设置悬浮态
  } else {
    // 恢复普通态
  }
})
```

注意：
- 焦点态和悬浮态应符合 UX 体验标准。
- 无障碍焦点与普通焦点不是同一概念。

## 区域和可见性监听

适用场景：
- 组件尺寸变化。
- 组件区域变化。
- 曝光统计、懒加载、可见性播放控制。

模式：

```ts
.onAreaChange((oldValue: Area, newValue: Area): void => {
  // 处理区域变化
})
.onSizeChange((oldValue: SizeOptions, newValue: SizeOptions): void => {
  // 处理尺寸变化
})
.onVisibleAreaChange([0.0, 1.0], (isVisible: boolean, currentRatio: number): void => {
  // 处理可见比例变化
})
```

注意：
- 可见区域回调可能频繁触发，不应执行耗时同步逻辑。
- 列表中使用时需结合列表复用和生命周期判断。

## 触摸热区设置

适用场景：
- 小按钮扩大热区。
- 调整鼠标或触摸响应范围。

模式：

```ts
.responseRegion({
  x: 0,
  y: 0,
  width: '100%',
  height: '100%'
} as Rectangle)
```

注意：
- 热区变化不应造成视觉与实际可点击区域严重不一致。
- 多节点重叠时应结合触摸测试控制。

## 安全区与沉浸式

适用场景：
- 页面或组件避让系统区域。
- 沉浸式背景扩展。

模式：

```ts
.expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
```

注意：
- 页面级复杂沉浸式方案转到 `harmonyos-immersive-effects`。
- `expandSafeArea` 与 `ignoreLayoutSafeArea` 效果不同，应按文档区分。

## 本地输入监听回调

适用场景：
- 在 UIContext 将事件分发给组件前，对鼠标、触摸或按键做轻量过滤。
- 当前 UIContext 内需要统一继续或阻断某类基础输入。

模式：

```ts
const listener: InputEventListener = (wrapper: RawInputEventWrapper): InputEventInterceptResult => {
  if (wrapper.isMouseEvent()) {
    const mouseEvent: MouseEvent | null = wrapper.asMouseEvent();
    if (mouseEvent !== null) {
      console.info(`Mouse: (${mouseEvent.windowX}, ${mouseEvent.windowY})`);
    }
  }
  return { action: InputEventInterceptAction.CONTINUE };
};
```

注意：
- `InputEventMonitor` 由 `UIContext.addLocalInputEventMonitor` 注册后返回，需保存该标识并调用 `removeLocalInputEventMonitor` 解除注册。
- 此能力从 API 26.0.0 起仅 Stage 模型可用，监听回调在 UI 线程同步执行。
- 监听阶段不应读取 `target`、组件相对坐标、历史点或阻止冒泡方法，原文明确这些字段或方法无有效值。

## API 26.0.0 属性分流

```ts
Button('操作')
  .enableClickSoundEffect(true)
  .inspectorLabel('primary_action')
```

注意：
- 该片段只说明通用属性入口，不代表组件已具备完整智慧手势、调测或多端体验方案。
- `smartGestureShortcut` 的完整接入转 `harmonyos-arkui-smart-gesture`；`inspectorLabel` 只用于节点调测。
- 新增页面状态必须使用状态管理 V2，不能照抄原始文档中的 V1 状态装饰器示例。

## 切片使用校验

- 示例仅表达 API04 中明确定义的调用形态，不替代对应专项 skill 的完整配置、权限、设备适配或生命周期方案。
- 生成实现前应确认目标 API 版本、Stage 模型、设备类型、元服务或卡片限制。
- 涉及 Popup、Menu、Sheet、无障碍、Modifier、复用、系统材质或页面沉浸式时，必须按本技能路由表联动相邻专项 skill。
