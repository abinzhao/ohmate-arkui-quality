# 代理提醒

## 能力定义

应用退后台或进程终止后，由系统代理发布定时提醒。支持倒计时、日历和闹钟三类提醒。

## 前置条件

- 申请 `ohos.permission.PUBLISH_AGENT_REMINDER`。
- 请求通知授权。
- 部分设备受代理提醒开放能力管控，需要在 AppGallery Connect 申请并重新签名。
- 代理提醒点击后只能跳转申请该提醒的本应用。

## 设备和场景

- 支持 Phone、Tablet、PC/2in1、TV、Wearable。
- Phone、Tablet、PC/2in1 可能受管控，TV 和 Wearable 文档说明无该管控。
- 仅工具、商务、效率、金融理财、教育、生活服务、旅游、医疗、运动健康、游戏等应用类型开放。
- 电商营销、红包、优惠券抢购、直播预约等营销场景不支持申请。
- 管控后可评估 Calendar Kit；文档未定义其他替代实现。

## 核心 API

- `publishReminder`
- `cancelReminder`
- `getValidReminders`
- `getAllValidReminders`
- `cancelAllReminders`
- `updateReminder`（API version 20）
- `addExcludeDate`、`deleteExcludeDates`、`getExcludeDates`
- `cancelReminderOnDisplay`、`subscribeReminderState`、`unsubscribeReminderState`（API version 23）
- `addNotificationSlot`、`removeNotificationSlot`

## 数量限制

- API version 26 起，单个普通应用有效/未过期提醒不超过 64 个。
- API version 25 及以下，单个普通应用不超过 30 个。
- API version 10 起，所有应用总和不超过 12000 个。
- API version 9 及以前，所有应用总和不超过 2000 个。
- 周期性提醒即使用户不点击关闭，也可能保持有效状态。

## 提醒类型

- `REMINDER_TYPE_TIMER`：倒计时。
- `REMINDER_TYPE_CALENDAR`：日历。
- `REMINDER_TYPE_ALARM`：闹钟。

代理提醒错误重点检查 `1700001`、`1700002`、`1700003`、`1700004` 和 `1700007`。

