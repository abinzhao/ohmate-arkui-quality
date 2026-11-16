# 网页权限、隐私模式与运动方向传感器

## 网页权限处理原则

网页通过 W3C API 请求设备能力时，通常需要同时满足：

1. `module.json5` 声明对应系统权限；
2. 应用通过 Ability Kit 向用户申请权限；
3. Web 组件开启对应能力属性；
4. Web 组件通过 `onPermissionRequest` 或专用权限回调处理网页请求；
5. 用户拒绝、取消和重复授权均有明确回退。

不要因为应用已经获得系统权限，就直接默认允许所有网页来源；网页来源和应用业务授权仍需单独判断。

## 位置权限

从 API version 9 起，Web 组件支持 `GeolocationPermissions` 和 `onGeolocationShow` 管理网页位置权限。

应用配置可能涉及：

```json
{
  "requestPermissions": [
    {
      "name": "ohos.permission.LOCATION"
    },
    {
      "name": "ohos.permission.APPROXIMATELY_LOCATION"
    },
    {
      "name": "ohos.permission.LOCATION_IN_BACKGROUND"
    }
  ]
}
```

Web 组件：

- `geolocationAccess(true)` 允许 Web 使用位置能力，设置为 `false` 可禁止；
- `onGeolocationShow` 收到网页来源的授权请求；
- 回调中的 `event.geolocation.invoke(origin, allow, remember)` 决定当前来源是否允许以及是否记住选择。

`GeolocationPermissions` 提供：

- `allowGeolocation(origin[, incognito])`：允许指定来源；
- `getAccessibleGeolocation(origin[, callback, incognito])`：查询来源权限；
- `deleteGeolocation(origin[, incognito])`：删除来源权限。

位置权限的应用侧系统授权属于 Ability Kit 范围；本切片只规定其与 ArkWeb 的连接点。

## 运动和方向传感器

网页可通过 W3C 接口访问：

- `Accelerometer`；
- `Gyroscope`；
- `AbsoluteOrientationSensor`；
- `RelativeOrientationSensor`；
- `DeviceMotionEvent`；
- `DeviceOrientationEvent`。

使用加速度、陀螺仪和设备运动事件时，`module.json5` 需要声明：

```json
{
  "requestPermissions": [
    {
      "name": "ohos.permission.ACCELEROMETER"
    },
    {
      "name": "ohos.permission.GYROSCOPE"
    }
  ]
}
```

Web 组件需要配置 `onPermissionRequest`。当 `PermissionRequest.getAccessibleResource()` 表示 `TYPE_SENSOR` 时，应用处理传感器授权；具体系统权限申请使用 Ability Kit。

## 隐私模式

创建 Web 组件时设置 `incognitoMode: true` 开启隐私模式：

```typescript
Web({
  src: 'https://www.example.com',
  controller: this.controller,
  incognitoMode: true
})
```

隐私模式边界：

- Cookie、缓存等数据不写入本地持久化存储；
- Web 组件销毁后，隐私数据清除；
- `isIncognitoMode()` 查询当前 Web 实例是否为隐私模式；
- `GeolocationPermissions.allowGeolocation`、`deleteGeolocation`、`getAccessibleGeolocation` 可通过参数区分隐私和非隐私状态；
- `WebStorage.deleteAllData(true)` 可清除隐私模式下当前使用的 Web SQL 内存数据；但 API02 明确说明 M132 及以上内核因 Web SQL 被废弃，相关 Web SQL 管理能力失效；
- `WebCookieManager.fetchCookieSync`、`configCookieSync`、`existCookie`、`clearAllCookiesSync` 支持通过参数操作隐私或非隐私 Cookie。

隐私模式只约束 ArkWeb 数据保留，不替代应用隐私合规、权限最小化、用户告知和业务侧数据删除策略。

## 坚盾守护模式

坚盾守护模式是系统级高安全模式。开启后，ArkWeb 限制以下 HTML5 能力：

- WebAssembly；
- WebGL、WebGL2；
- PDF Viewer 预览；
- MathML；
- Web Speech API 语音识别和语音合成；
- `RTCDataChannel`；
- `MediaDevices.getUserMedia` 访问摄像头和麦克风；
- Service Worker；
- 非代理 UDP 流量；
- 即时编译（JIT）。

应用应在目标功能中评估这些限制的影响。设备安全模式查询属于 Device Security Kit；本切片只记录 ArkWeb 页面侧受限能力。

## 权限回调的用户体验

- 拒绝和取消都必须结束本次 Web 权限请求，不能让网页一直等待；
- 权限说明应使用资源文案，并明确“网页功能”和“系统权限”的关系；
- 位置、传感器、摄像头和麦克风属于高敏感能力，不能在未确认网页来源和业务目的时直接 `grant`；
- 权限回调中的 UI 弹窗、焦点、键盘和返回行为需要联动 Dialog、HDS、设计和 UX skill。
