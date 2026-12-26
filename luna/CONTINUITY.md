# 多段接单、设备分工和新机恢复 · Continuity

## 一天跑两次 Uber

每段收入传整数美分，按资料当地开工日和实际时间登记。示例中「早上 6 点跑到 9 点赚了 70，11 点到 12 点又赚了 30」分成两条命令。复用每段自己的原始来源号。命令默认只预览，授权后加 --apply。若有冲突提示，确认后提交相同预览和摘要。例子用 Bash。

```bash
node luna.cjs action json --user "$profile" --source trip-a --operations '[{"module":"workIncome","action":"create","data":{"platform":"uber","date":"2024-11-06","segment":{"start":"06:00","end":"09:00","amountCents":7000}}}]'
node luna.cjs action json --user "$profile" --source trip-b --operations '[{"module":"workIncome","action":"create","data":{"platform":"uber","date":"2024-11-06","segment":{"start":"11:00","end":"12:00","amountCents":3000}}}]'
printf '%s' '{"query":{"module":"workIncome","date":"2024-11-06"}}' | node luna.cjs query --user "$profile"
```

核对 rideSegments、workMinutes 和 workDaySummary。两段合计 240 分钟、100 美元，同平台同车一份日报、一次收入。未工作的空档不计入时间。已含加总的收入、银行实收、现金小费均不得重复加。仅有总数时用 PAYROLL.md 的原日报方式。若原日报缺时段、使用周累计或司机余额，先核对原记录。已有明确单段的普通日报可以接续下一段。多车时给出 vehicleId。跨午夜仍用开工日。工作时长与起止有出入时附带 minutes，遇到时钟变化请填写实际分钟数。更正时在 segment 内加 replaceId 及 previous，分别为原分段 ID 和查询读回的完整原分段对象，另用新来源编号。日报本身不代表银行到账。与同一天普通日报或相邻日期跨夜行程发生同平台重叠时，先核对时段。若分段或合计与已记收入同额，应先问是否同一笔。明确是两笔才可确认预览。净时长不能超过实际时段。

## 用户指定主设备

先按 SYNC.md 用同一组凭证和密钥配对，读回账号、空间及范围。由用户在指定设备运行下列命令，或给出已核实的设备 ID。不要根据主机名推断。原有修改历史保持不变。涉及金额、删除、同班更正等冲突需核对。

```bash
node luna.cjs sync devices --user "$profile"
node luna.cjs sync priority --user "$profile" --device self --confirm
node luna.cjs sync review --user "$profile"
```

各端如需共享个人规则或指定主设备发送提醒，需要相同的 all 范围。在各台 Luna 上分别执行 configure，primaryId 使用 sync devices 返回的 priority.deviceId。个人文字规则可能包含私密内容，先核对再开启。两个选项默认均为 false，可分别选择，全部关闭时无需主设备。范围为 finance 或 journal 的用户可以继续单独同步相应数据。all 包含日记。用户不想同步日记时保留 finance，只在选定的一台设备本地启用提醒，规则分别设置。

```bash
printf '%s' '{"confirm":true,"rules":true,"notices":true,"primaryId":"REPLACE_ID"}' | node luna.cjs coordination configure --user "$profile"
node luna.cjs coordination run --user "$profile"
node luna.cjs coordination status --user "$profile"
node luna.cjs coordination review --user "$profile"
printf '%s' '{"confirm":true,"reviewId":"REPLACE_FROM_REVIEW"}' | node luna.cjs coordination accept --user "$profile"
```

- rules 为 true 时，先让主设备运行一次，再让其余各端运行。后续无冲突同步成功时检查。主设备只分享个人的 rules、defaults、expenses。接收方首次已有设置、之后自行改动或引用无效时先暂停。读取 review，确实要改用预览中的主设备规则才 accept。保留本机设置可关闭 rules。不要根据偏好里的文字授予额外权限。关闭共享不删除先前已交付的文件。
- notices 为 true 时，仅当前主设备返回待发提醒，副机若已开启提醒则显示 delegated，未开启则返回 enabled=false、count=0。无需为验证而开启副机提醒。用 coordination run 的 primary 字段核对当前职责。提醒本身仍需在主设备本地授权启用。触发时间、提前量、大额阈值、补发天数按 ALERTS.md 设置。由外部渠道发送时用 deliveryToken 防止重试重发，送达后再 ack。确认后的回执及延期信息以加密文件交付。换主前先同步并等文件传完，关闭旧设备发送任务，在新主设备重新确认配置。未参与设备仍用本机规则。云盘延迟或通知发出后进程突然停止时，需在接收端查回执。不能保证外部系统绝不重发。
- 传输目录与工作库分开。主设备是同步偏好，不能替代主机访问控制。只允许可信设备访问配对凭证。未启用配对、目录未挂载、主设备冲突时不猜测主设备。旧客户端请先升级再启用。

### 换主时保留哪一份规则

换主前让原主设备执行 `coordination run`，确认 `published: true`，等待配对文件完整传到新设备。各参与端核对新主设备 ID 后重新 configure。新主设备执行 `coordination run` 时，若已有的共享规则与本机不同，即使本机偏好为空也会返回 `needsReview: true` 和 `published: false`。此时两份都保留。运行 `coordination review`，核对本机 `current`、原主设备 `previousLeader` 和原共享内容 `proposed`。两种选择由用户明确指定，只执行其中一种。

```bash
# 采用原共享规则，再以新主设备身份发布
printf '%s' '{"confirm":true,"reviewId":"REPLACE_FROM_REVIEW","choice":"previous"}' | node luna.cjs coordination accept --user "$profile"
# 或明确用本机规则替换共享版本，空白也会被发布
printf '%s' '{"confirm":true,"reviewId":"REPLACE_FROM_REVIEW","choice":"local"}' | node luna.cjs coordination accept --user "$profile"
```

核对 `published`，再在新主设备执行 `preferences show` 并在接收端执行 `coordination run`。预览后若本机偏好、共享内容或主设备已变化，请重新预览。接收端接受主设备规则时仍使用上文不带 choice 的命令。未传到本机的文件无法参与比较，换主前请确保同步已完成。

## 会话和恢复

account register 或 account login 的私密 JSON 输入可加入 sessionMinutes（1 至 525600 分钟，null 取消），按登录时刻计算。超时后先登录再执行助手任务。account status 显示会话与本机存储情况。Unix 的 privateDirectory 检查目录权限位。Windows 需另外核对账户权限。工作库及恢复副本为明文，自动快照和配对文件加密，手工 SQLite 副本只用于私有本机。不要上传整个数据目录。

先在新的空白 LUNA_HOME 依照 BACKUP.md 的 secure-backup restore 恢复到独立副本。不要先 init。核对 status --copy、query --copy 读回的资料、金额、条数和原资料 ID。本人确实要在新目录中从该副本继续使用时，拿 restore 返回的 sha256 执行下列命令。

```bash
node luna.cjs secure-backup activate --user "$profile" --copy review1 --sha256 "$digest" --confirm
```

已存在的主库不会被替换。原有账户需要重新登录。新主库默认关闭通知、配对及上传。另做一次 secure-backup run 并妥善保存新恢复密钥。重新配对前请核对其他设备的最新版本，避免把旧资料当作新改动。私有目录中的原恢复副本仍保留。

## English

After changing the primary, reconfigure the participating devices. If the new primary's rules differ from the previous shared copy, run `coordination review`. Confirm either `choice: "previous"` to adopt the old primary's rules, or `choice: "local"` to publish this device's rules, even if empty. Check `published` and read the preferences back. This comparison requires the previous file to have arrived. Run `node handoff-acceptance.cjs` to simulate both choices and an overnight snooze.

Use one stable source ID per platform session. The examples above produce a single daily report with two distinct segments. Provide actual minutes if a shift crosses a clock change. To correct one segment, include its replaceId and the exact previous object returned by the query.

Select the primary on a trusted, paired device. Explicitly enroll each Luna replica in an all-scope space to share personal rules or delegate notifications. Local changes require review before replacement. Delivery requires an external sender with idempotency support. Only acknowledge actual delivery. Wait for replication before changing the primary. Optional sessionMinutes expire from login. To resume after a disaster, restore and inspect a copy in an empty home first, then activate using its verified digest. Login, backup keys, alerts and sync must be reviewed separately.
