# Luna 本地提醒 · Local alerts

提醒和大额支出监测默认都关闭。扫描使用当前 Luna 资料，已注册账户必须先在本机登录。退出登录后，扫描、配置、轮询和回执都会被拒绝。命令不会自动登录、联系银行、向外部发送消息或安装后台任务。通知中可能含有商户、金额和日程，请勿把输出贴到公共日志。

Alerts and the large-expense filter are off by default. A registered local account must already be signed in. Commands never log in for you or send notifications. Keep the output private. It can contain event names, merchant names and amounts.

可以按 CONTINUITY.md 在各端单独开启主设备通知。默认本机模式建议只让一台设备（例如 Dot）负责通知。默认仅在本机保留提醒配置、待发状态和回执。选择主设备通知后会交换加密的回执及稍后提醒状态，其他设备独立启用会分别通知。前台扫描遇到退出登录、资料变化或数据库错误会停止。重新启动前先检查当前资料和接收端的送达记录。

Use one delivery worker on one device. By default, alert preferences and receipts are local. For optional encrypted receipt handoff between paired devices, see [Continuity](CONTINUITY.md). Two independent devices can send separate notices for the same event.

## 使用 · Usage

从构建后的 Luna 目录执行。先用 `node luna.cjs status` 查看当前资料的 `userId`。以下是 PowerShell 示例，替换第一行的资料 ID。配置、回执和推迟使用标准输入接收 UTF-8 JSON。

Run in the built Luna directory. Get the active `userId` from `node luna.cjs status`. Replace the ID below. Configuration, receipts and snoozes take UTF-8 JSON on stdin.

```powershell
$uid = 'REPLACE_WITH_USER_ID'
node luna.cjs alerts status --user $uid
node luna.cjs alerts scan --user $uid
'{"enabled":true,"timeZone":"America/New_York","dueTime":"09:00","leadMinutes":60}' | node luna.cjs alerts configure --user $uid
node luna.cjs alerts due --user $uid
node luna.cjs alerts watch --user $uid --interval 60 --cycles 2
```

| 命令 | 行为 · Behavior |
|---|---|
| `status` | 只读设置。Read settings. Only this command allows omitting `--user`. |
| `scan` | 只读预览。Preview live candidates for the previous 7 local dates, today and next 31 dates, even when disabled. `ready` describes timing only. |
| `configure` | 仅修改指定设置。Patch settings. `{"enabled":false}` pauses delivery and keeps receipts. |
| `due` | 根据当前记录刷新待发队列。Pull currently eligible, unacknowledged `items`. Retries keep the same ID. An empty queue has `count: 0`. |
| `watch` | 前台轮询，Ctrl+C 停止。Foreground polling, 60 seconds by default. Omit `--cycles` to continue until stopped. One JSON line per new pending item, then a summary on normal completion. |
| `ack` | 成功送达后确认。Acknowledge actual delivery. Repeating a receipt is safe. |
| `snooze` | 推迟后保留 ID，改变 `notifyAt`。Keep the ID and change the next delivery time. |

日期型提醒使用 `timeZone` 指定的 IANA 时区和 `dueTime` 当地时间。未指定时使用本机时区、09:00 和资料里的提前分钟数（缺省 60）。`leadMinutes` 接受 0–43200 的整数。日历中有时区的时间按其绝对时刻处理，无时区时间按设置的时区解释。夏令时跳过的时间顺延，重复时刻取第一次。JSON 的 `date` 为当地日期，`dueAt` 和 `notifyAt` 都是 UTC，日期型提醒的 `dueAt` 只是提醒计算基准，不表示银行截止时刻。

Date-only records use the configured IANA time zone and local `dueTime`. Defaults are the machine time zone, 09:00 and the profile lead time or 60 minutes. `leadMinutes` is a whole number from 0 to 43200. Calendar offsets are respected. Wall-clock events without an offset use the configured zone. DST gaps move forward by the gap, folds use the earlier instant. `date` is local. `dueAt` and `notifyAt` are UTC. Date-only `dueAt` is a scheduling reference, never an issuer cutoff.

## 提醒来源 · Candidate sources

- `bank_statement` 使用发卡行同步成功的账单日期，已结清或剩余为零时抑制。单一来源未提供金额时，可沿用同日手填金额并标注 `amountSource: "manual"`。Uses the issuer date from successfully synced statements. If a single issuer omits an amount, only a manually entered balance for that date can fill the gap. Verify older figures with the issuer.
- `manual_statement` 使用手填账单日期及同一期剩余应还。A manually entered bill with zero remaining is suppressed. Account debt or a transfer alone cannot prove a bill has been paid.
- `monthly_plan` 仅为每月手填计划，没有账单金额。短月取月底。计划与账单在同月或相差不超过 7 天时，以账单为准。Monthly plans are clamped to month end and suppressed for a corresponding dated statement, including a paid one. A plan is never evidence of an issuer bill.
- `subscription` 使用桌面版周期与付款关联规则。Explicit verified payments reduce the scheduled expense. Fully covered occurrences are omitted. Future cycles are independent.
- `calendar` 和 `reminder` 使用日历事件及未完成的手工提醒。Rescheduling an event retires the old occurrence. Deleted or dismissed records stop appearing.
- `large_expense` 只在用户明确配置金额后监测本资料已记账支出，不使用提前量。Set `{"largeExpenseThreshold":250}` to include recorded expenses of 250 or more in ledger units. Use a positive number with at most two decimals. `{"largeExpenseThreshold":null}` disables this filter. No income or transfer alerts.

## 回执与重试 · Receipts and retries

下例中的 ID 和时间都要使用同一条 `due.items[]` 或 `watch` 的 `item` 返回值。只在外部渠道确认送达之后执行第一行。要延后时改用第二行。

Copy both values from the same `due.items[]` or `watch` item. Run the first command only after actual delivery. Use the second command instead to postpone.

```powershell
'{"id":"REPLACE_ID","notifyAt":"REPLACE_UTC_TIMESTAMP"}' | node luna.cjs alerts ack --user $uid
'{"id":"REPLACE_ID","notifyAt":"REPLACE_UTC_TIMESTAMP","minutes":60}' | node luna.cjs alerts snooze --user $uid
```

待发不代表送达。单次前台轮询按 `id` 和 `notifyAt` 去重。跨设备发送时用 `deliveryToken` 作为接收端的幂等标记。错过运行时默认补查近 7 个当地日期，可在 configure 里设置 catchUpDays 为 0 至 31。推迟可设 1–10080 分钟，最晚至原日期后第 14 天，延后补查窗口同样使用 catchUpDays。建议回传 `notifyAt`，以拒绝推迟前的旧回执。回执默认只影响本机提醒，不会变更账本或把账单标为已还。

启用主设备通知后，换主前先等记录和加密回执都传完。新主设备需重新确认分工并在本机启用提醒。请核对时区和监测阈值。使用 `due` 或 `watch` 读取共享回执。`scan` 只预览本机候选。例如 catchUpDays 为 0，昨晚推迟到今天的提醒会等到指定时间再出现，其他昨天的提醒不会随之补发。

Pending means awaiting delivery. A watch process suppresses repeated output for a continuously pending `id` and `notifyAt` pair. Use `deliveryToken` across devices. Catch-up defaults to seven previous local dates. Configure catchUpDays from 0 to 31. Snooze 1–10080 minutes up to 14 local dates after the original date. The same catch-up window applies after a snooze. Include `notifyAt` to reject stale receipts. By default, acknowledgment affects only this local queue. With delegated alerts, wait for replication before handoff. The new primary reads shared receipts in `due` and `watch`. The `scan` command stays local. No ledger entries, statement payments or external messages are created.

Run `node alerts-acceptance.cjs` in the built distribution for an isolated CLI simulation. It creates and removes a temporary profile.

