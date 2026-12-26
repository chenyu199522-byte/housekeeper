# 多份工作与到账核对 · Payroll and daily work

一份资料可同时有多份时薪工作、固定工资、司机日报和个体经营。先查 `payroll` 看当天有效的岗位。个人偏好和已核实的工作档案可省去重复询问。工资模块使用美元。下列示例用模拟资料，CLI 金额以美元计，JSON 字段名以 `Cents` 结尾的金额以美分计。

在解压目录运行，`$profile` 表示已核实的资料 ID。示例默认预览，授权后才对相同命令加 `--apply`。每个动作使用自己的稳定来源号。超时查原 `result`，重试保留原编号、绝对日期和参数。重大更改先核对影响。

## 岗位可以并存

```bash
node luna.cjs action payroll --user "$profile" --source job-001 --name 仓库 --mode hourly --effective 2024-11-01 --rate 23 --normal-hours 8 --factor 1.5 --start 08:00 --end 16:30 --break 30
node luna.cjs action payroll --user "$profile" --source job-002 --name 前台 --mode hourly --effective 2024-11-01 --rate 23 --cycle biweekly
node luna.cjs action payroll --user "$profile" --source job-003 --name 办公室 --mode salary --effective 2024-11-01 --salary 4100 --basis monthly --cycle monthly
node luna.cjs action payroll --user "$profile" --source job-004 --name 礼品卡 --mode business --effective 2024-11-01
node luna.cjs action payroll --user "$profile" --source job-005 --mode driver --effective 2024-11-01
printf '%s' '{"query":{"module":"payroll","date":"2024-11-06"}}' | node luna.cjs query --user "$profile"
```

- “今天起仓库每小时 23 美元”只需名称、生效日和时薪。示例中的正常净工时、倍率、起止时间与休息都按本人明确提供的资料选填。未知发薪周期照常登记，读回 `cycle: null`、`groupingOnly: true` 表示按月汇总，不能承诺发薪日。班次模板不会自动生成出勤。
- 补充一份工作默认保留其他工作。明确调薪或切换时，创建新版本并用 `--replace 原版本ID` 指定被替换岗位，生效日晚于上一版本。其他岗位继续生效。先核对旧班次和已关联工资，遇冲突停止。
- “下周一仓库涨到 25，别的照旧”只更新仓库。给 `payroll --mode hourly --effective 生效日 --replace 仓库原版本ID --rate 25`，未填的发薪周期、普通工时、加班倍率和排班沿用原约定。本人明确要求取消原约定才用 `--reset-terms`，单独提供仍需保留的设置。
- `payroll` 返回每个版本的 `id`。不同日期查对应的有效版本。用 `--job` 精确匹配当天的岗位名称或用 `--id` 指定版本。不得从金额相同、时薪相同或显示顺序推断岗位。
- 固定工资 `--basis monthly` 是月薪，`annual` 是年薪。周期 `--cycle` 独立指定。每周或每两周从生效日开始，每月两次按 1–15 日和 16 日至月末，每月按自然月。对应全年分别按 52、26、24、12 期估算，每期四舍五入到分。跨版本不完整周期按覆盖的自然日折算。实际代扣与实收另行核对。

## 按岗位选择加班口径

这些设置按本人约定计算，不推定当地法定规则。先查生效日对应的 `payroll`。同一个人的不同门店、雇主和时薪岗位分别累计。日、周按资料当地开班日归属，跨夜不拆天，周累计独立于发薪周期。敏感金额改动须核对预览。

| 约定 | 参数 | 计算方式 |
| --- | --- | --- |
| 一班超过 8 小时 | `--overtime-mode shift --normal-hours 8 --factor 1.5` | 每班单独计算。旧岗位没有口径字段时保留原先单班算法 |
| 一天合计超过 8 小时 | `--overtime-mode daily --normal-hours 8 --factor 1.5` | 同一岗位当天先做 6 小时，再做 5 小时，后班包含 3 小时加班。新岗位提供正常工时而未另选口径时采用此项 |
| 周一开始累计，超过 40 小时 | `--overtime-mode weekly --week-start monday --weekly-hours 40 --factor 1.5` | 先确认周起始和阈值。周起始可用 0 周日至 6 周六、英文全称或简称。跨月、跨工资期和同一岗位调薪后继续计算当周已报净时长 |
| 只认本人报的加班 | `--overtime-mode manual` | 只用明确给出的加班时长，缺适用倍率时询问 |

- 未设阈值时不会自动推定每日 8 小时或每周 40 小时。日、周阈值只适用于总净工时、起止时刻和按排班登记的实际班次。本人明确给的普通工时 `--hours` 和加班时长 `--overtime` 优先，包括明确的 0 小时。累计仍计入此前全部净时长。需要同时套用多重阈值、不同档倍率或跨午夜按自然日拆分时，请按本人核对的加班时数和倍率手动登记。
- 同岗同日两段班次应提供各自起止。补记较早一段、修改休息或更正时长时，会重算受影响的自动班次。预览 `recalculated` 列明其编号、日期、旧金额和新金额，确认再提交。若需重算已关联的班次，操作会停止。只更正手工加班为自动时在原班次更正命令中用 `--overtime auto`，保持总净时长，取消此班手工覆盖。
- “下周起这份工作按周算，时薪照旧”用 `payroll --mode hourly --replace 旧版本ID --effective 生效日 --overtime-mode weekly --week-start monday --weekly-hours 40`。只在已核实这些参数时采用示例值。新口径不追溯改写旧班次。原倍率、时薪和排班未填时继续沿用。如要全部清除旧约定，请用 `--reset-terms` 并明确新时薪。

## 只登记已工作的时间

| 用户说 | 处理 |
| --- | --- |
| 今天仓库正常 8 小时，另加班 3 小时 | `shift --job 仓库 --hours 8 --overtime 3`。共 11 小时。只有时长时不补造上下班时间 |
| 仓库今天一共上了 11 小时 | `shift --job 仓库 --net-hours 11`，含加班。已设正常 8 小时时超出 3 小时。若用户明确给出其中 2 小时加班，带 `--overtime 2`，普通 9 小时 |
| 按排班上完了 | 先查工作和模板，明确出勤后 `shift --job 仓库 --scheduled`。实际时间或休息有变化就提供完整实况 |
| 昨晚 9 点半到凌晨 3 点，中间休息半小时 | 用当地开班日和 `--start 21:30 --end 03:00 --break 30`。净 300 分钟。按本地钟面时间算，遇夏令时切换需核对实际时长 |
| 今天加班 3 小时 | 先核对已有班次和个人约定。仅有加班信息时，不擅自再填普通 8 小时。若正常班已经登记，先分清是追加工时还是更正原总时长内的加班部分 |
| 今天上了 8 小时 | 只有一个生效时薪岗位时可省略岗位。仓库和前台同时生效且无法定位时只问“今天上的是仓库还是前台？” 等待回答期间写入零条 |

`--hours` 表示普通工时，`--net-hours` 表示已含加班的总净工时。两者、起止时间、使用模板四种形式只选一种。小数按小时输入，须能换算为整分钟。休息用分钟，只有按时刻登记时才扣减。明确提供的加班时长和倍率优先于岗位设置。缺适用倍率先询问。未约定加班规则时不自行套用 8 小时或 1.5 倍。缺日期取资料当地今天。以后才上的班只建排班模板或日程。

```bash
node luna.cjs action shift --user "$profile" --source shift-001 --job 仓库 --date 2024-11-06 --hours 8 --overtime 3 --factor 1.5
printf '%s' '{"query":{"module":"payrollShifts","date":"2024-11-06"}}' | node luna.cjs query --user "$profile"
```

示例普通 8 小时为 $184，加班 3 小时为 $103.50，预计税前 $287.50。核对 `regularMinutes`、`overtimeHours`、`overtimeMultiplier`、`regularCents`、`overtimeCents`、`grossCents`。

### 更正原班次

从最新的 `payrollShifts` 读取 `versionId`、`date`、班次 `id` 和 `revision`。更正用新来源编号，重试同一次更正沿用原编号和原修订号。修订号过期先读回，避免覆盖他人更正。只更正倍率用 `--factor`。只更正加班小时数时，按普通小时登记的班次保留普通工时，按总净工时或时刻登记的班次保留总时长。

```bash
node luna.cjs action shift --user "$profile" --source fix-001 --id "$versionId" --date 2024-11-06 --shift-id "$shiftId" --revision "$revision" --overtime 2
```

## 平台、经营、当日汇总

```bash
node luna.cjs action json --user "$profile" --source uber-001 --operations '[{"module":"workIncome","action":"create","data":{"platform":"uber","date":"2024-11-06","totalIncome":70,"workTime":"3.00","workTimeManuallyAdjusted":true}}]'
node luna.cjs action business --user "$profile" --source gift-001 --id "$businessVersionId" --date 2024-11-06 --gross 120 --cost 100 --note 礼品卡
printf '%s' '{"query":{"module":"workDaySummary","date":"2024-11-06"}}' | node luna.cjs query --user "$profile"
```

司机日报使用 `workIncome`，保留旧日报。时长 `3.00` 表示 3 小时，`3.30` 表示 3 小时 30 分钟。读回 `workMinutes` 和 `totalIncome`。系统会生成一条来源为 `uber_daily` 的收入记录，不能再手工添加一笔或当作银行已到账。按 `businessEntries` 核对营业额、成本和净额。未知成本保持待核对，不填零。仅有成本可用 `--gross 0 --cost 10`。

- 当日 `combinedCents` 只加时薪预计税前 `hourlyGrossCents`、平台已记 `platformRecordedCents` 和已知经营净额 `businessKnownNetCents`。未更正前仓库 $287.50 加 Uber $70 合计 $357.50，再计入礼品卡已知净额 $20 为 $377.50。任何经营记录缺成本时，`businessNetCents` 为 null，应说清合计仅含已知净额。
- 时薪工时 `hourlyMinutes` 和平台时长 `platformMinutes` 分开报告，时间可能重叠。固定工资 `salaryJobs` 单列。平台已记中已经包含现金小费，不能再加一次。平台未结算看 `platformOutstandingCents`，未知保持待核实。已核实工资到账看 `linkedPayReceivedCents`，按实际流水日期列。工作汇总不能当银行到账金额。

## 工资期和实际到账

```bash
printf '%s' '{"query":{"module":"payrollPeriods","date":"2024-11-06"}}' | node luna.cjs query --user "$profile"
printf '%s' '{"query":{"module":"transactions","date":"2024-11-15"}}' | node luna.cjs query --user "$profile"
node luna.cjs action payroll-link --user "$profile" --source link-001 --id "$versionId" --date 2024-11-06 --transaction "$transactionId" --amount 287.50
```

仅在已有可核实收入流水后关联，`--date` 取工资期内的日期，`--amount` 取原流水实收金额。实收可能晚于工资期或少于应发。一次到账可分摊给同一周期的多个班次。跨岗位、跨工资期时必须由本人或工资单明确分配，不能把原流水重复关联。按 `payrollPeriods` 核对 `grossCents`、`receivedCents`、`transactionIds` 和 `needsReview`。实收与应发不能相加。

例如一笔 $395 的银行到账，其中门店两期分别实收 $250、$75，收银岗位一期实收 $70。只核对并关联这笔已有收入一次。第一项对应命令中的工作版本和日期，各分项需明确到分。总额不符、相同岗位同周期重复分配、金额超出应发或找不到对应班次时整笔拒绝。

```bash
node luna.cjs action payroll-link --user "$profile" --source combined-1 --id store-id --date 2024-11-04 --transaction deposit-id --amount 395 --splits '[{"versionId":"store-id","date":"2024-11-04","amountCents":25000},{"versionId":"store-id","date":"2024-11-14","amountCents":7500},{"versionId":"other-id","date":"2024-11-12","amountCents":7000}]'
```

核对 `payrollPeriods` 的逐期实收和到账日 `workDaySummary.payReceipts` 的岗位分配。同一交易编号可能出现在多个岗位的分配明细中，银行收入只算一次。跨期分配前务必更新所有参与设备。

## 多岗位冲突和更正

- 各岗位按当地开班日独立计算。同岗位时段重叠会拒绝。当天只有总时长时，先更正原班次或补全起止，再区分同一岗位的多段工作。
- 不同岗位的时段交叉时，先看预览中的 `timeReview.overlaps`，只核对交叉部分。若时间错了则修正。本人确认确实兼任时，把原预览中的 `raw`、`baseRevision`、`planDigest` 交给 `commit`，保留两份报酬。重叠分钟只表示时段交集，休息位置可能未知。日汇总中的 `unverified` 表示只有时长等信息，不能据此断言没有冲突。各平台在线时长和时薪班次不可直接相加当作实际经过的时间。
- 登记司机日报后复查 `workDaySummary.timeReview`。双方给出起止时刻才能对照。标有 `includesPlatformWindow` 的时间交叉仅表示可能同时在线，不证明期间一直工作。分别保留收入，不扣工时或工资。助手可以只核对有疑问的时段。
- 同一配对空间内，空白工作资料可在各端分别新建不同岗位，也可以带上首批待收款班次和经营记录。各端已有相同基线时，分别新增不同岗位、给不同岗位报工或更正也可合并。新岗位重名或编号冲突时先核对。改到同一岗位、删除记录、修改档案、关联到账、更正基于不同版本或两端提供了交叉时段时，请核对冲突再处理。旧客户端要先更新。
- 当地时钟跳时或重复，改报实际净工时。用 `--net-hours` 明确总时长，避免夏令时多算或少算一小时。
- 同一张礼品卡的销售后来补成本时，按 `businessEntries` 查原记录，再用 `business --id 工作版本 --date 原日期 --entry-id 原记录 --revision 最新修订号 --cost 30`。更正用新的来源编号，重试沿用更正编号。

## JSON 与回执

用 `capabilities` 核对当前构建的接口。原始协议的模块为 `payroll`，除 `create` 外使用工作版本的 `id`。

| action | data |
| --- | --- |
| `create` | `kind`、`name`、`effectiveDate`，按岗位提供 `cycle`、`basis` 与 `salaryCents` 或 `rateCents`，可选 `replaces`、`normalMinutes`、`overtimeMultiplier`、`overtimeMode`、`weeklyMinutes`、`weekStart`、`schedule: { start, end, breakMinutes }`，重设原时薪约定时可用 `resetTerms: true` |
| `shift` | `date` 配 `regularHours`、`netHours`、`start/end/breakMinutes` 或 `useSchedule: true`。可选 `overtimeHours` 和 `overtimeMultiplier`。更正另带 `shiftId`、`expectedRevision`，可用 `autoOvertime: true` 撤回手工加班时长 |
| `business` | `date`、`grossCents`，可选 `costCents`、`note`，更正时带 `entryId` 和 `expectedRevision`，只传改变的字段 |
| `link` | `date`、`transactionId`、`expectedAmountCents`，多岗位或多期另填 `splits: [{versionId,date,amountCents}, …]` |

## English

A profile can have several hourly jobs, salaries, driver reports and business records at the same time. Use a dated `payroll` version per job. Use `--replace` only for an explicit change to one job. Hourly rate changes preserve other terms unless `--reset-terms` is explicitly requested. An unknown hourly pay cycle permits monthly grouping only. Never turn a schedule into attendance without confirmation.

For a worked shift select a unique `--job` or version `--id`. Ask which job if several match. Use `--hours 8 --overtime 3` for eleven hours in total, or `--net-hours 11` if the total already includes overtime. Apply only confirmed multipliers and rules. An overnight shift belongs to the start date. For corrections read the shift ID, version, date and revision from `payrollShifts`. Retry with the original source and arguments.

Use `workDaySummary` for hourly gross, platform reports including cash tips, and business profit with known costs. Salaries, unsettled balances and actual deposits are separate. Reconcile a verified deposit once with `payroll-link` and check `payrollPeriods`. Check timeReview for overlapping shifts across jobs. Confirm any overlap before committing the preview. Report actual net hours when clocks change. Update an existing sale with --entry-id and --revision. CLI amounts use dollars and fields ending in `Cents` use cents.

Overtime in test.8 is configurable per job. New jobs with a normal-hour threshold default to daily aggregation. Jobs saved without a mode retain the old per-shift behavior. Set `--overtime-mode shift|daily|weekly|manual`. Weekly policies require an explicit `--weekly-hours` and `--week-start` (0 = Sunday through 6 = Saturday). Report total hours with `--net-hours`. Explicit regular and overtime splits take priority. For a correction, use `--overtime auto` to clear the manual override. Review any recalculated later shifts before committing. Repricing an already linked shift is blocked.

A single verified payment can cover multiple jobs and periods. Use `payroll-link --splits` with the confirmed amounts per job and period in cents. Check every payroll period, the posted date totals, and the original transaction ID. Upgrade every paired device before using these features.

On test.7 or later, paired devices can start with empty work profiles and independently add distinct jobs with their first unsettled entries. For existing profiles, start from the same synchronized version. Review overlapping shifts, ambiguous names and concurrent changes to the same job before proceeding. Check each replica after sync.
