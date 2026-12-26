# Luna 命令速查 · Quick guide for Dot

在解压后的 Luna 目录运行 Node.js 24。首次使用 `init` 创建本机资料，后续先用 `status` 核对资料和时区。以下为 Bash 示例，`TZ` 使用实际用户所在时区。切换到另一份资料时重新核对 `userId`。

```bash
export TZ=America/New_York
node luna.cjs init
node luna.cjs status
profile='把这里换成刚查到的 userId'
node luna.cjs capabilities
node luna.cjs action task --user "$profile" --source dot-msg-301 --text '取干洗'
```

每次会话核对资料后用 `node luna.cjs guide --user "$profile"` 取得当前规则与[个人偏好](PREFERENCES.md)。加卡见 [CARDS.md](CARDS.md)。查券仅需商家，登记已用见 [OFFERS.md](OFFERS.md)。银行流水预演见 [BANK.md](BANK.md)。

**默认仅预览。** 用户明确授权且资料无歧义时，同一命令加 `--apply` 会重新预览并执行。若需严格按某次预览确认，使用下方 `preview` 与 `commit`。只登记个人管家本地记录，不向银行提交交易。个人内容可能留在终端历史里，敏感内容用标准输入交给 JSON 接口。

**One source ID per original instruction.** 用持久消息 ID 或外部事件 ID 当 `--source`，同一次重试保留原 ID 和原参数。不同操作、改期或纠错各用新 ID。不要用当前时间或每次新生成的随机数充当重试 ID。Luna 把来源 ID 映射成稳定的 `batchId`。同批同内容重放会跳过，内容冲突或已撤销会拒绝。超时先通过 `result` 核实，不能为了绕开冲突换号重提。跨午夜重试请沿用原始绝对日期或预览中的 `raw`。

## 快捷动作

所有命令均使用 `node luna.cjs action <动作> --user "$profile" --source <唯一编号> ...`。可选参数写在方括号内，实际命令不带方括号。

| 动作 / Action | 参数 / Arguments |
| --- | --- |
| 任务 `task` | `--text "..." [--color yellow]`，对应便签 todos |
| 任务状态 `task-set` | `--id ID --status done` 或 `open` |
| 提醒 `reminder` | `--date tomorrow --text "..."`，对应 reminders |
| 日程 `event` | `--title "..." --date 明天 --start 09:00 --end 10:00 [--location "..."] [--description "..."] [--type 类别ID] [--repeat weekly --count 4]` |
| 改期 `reschedule` | `--id ID --date 2027-01-06 --start 14:00 --end 14:30`，只改本次 |
| 习惯 `habit` | `--title "..."` |
| 打卡 / 更正打卡 `checkin` | `--id ID --date yesterday --status done`，也可用 `skipped`、`missed` 或 完成、跳过、未完成。同日更正移除旧状态，保留其余日期 |
| 日记 `journal` | `--date 今天 --content "..." [--mood happy]` |
| 补记 `journal-append` | `--id ID --content "..."`，追加到已有日记 |
| 图书 `book` | `--title "..." [--author "..."] [--status toread] [--notes "..."]` |
| 档案 `archive` | `--name "..." [--affiliation "..."] [--description "..."] [--email "..."] [--phone "..."] [--category ID]` |
| 账户 `account` | `--name "..." --type debit --date YYYY-MM-DD --balance 1000.00`。信用卡用 `credit`，`--balance` 为期初可用额度，`--limit` 为总额度。未知期初请明确写 `--balance unknown` |
| 分类 `category` | `--name "..."`，先查 categories，避免同类重复创建 |
| 消费 `expense` / 收入 `income` | `--date today --amount 18.20 --category ID --description "..." --account ID`。支出可改用 `--card ID`，两者互斥。金额使用账本币种的主单位，最多两位小数 |
| [并行工作](PAYROLL.md) `payroll` | `--name 仓库 --mode hourly --effective 2026-02-01 --rate 23 [--normal-hours 8 --factor 1.5] [--start 08:00 --end 16:30 --break 30] [--cycle biweekly]`。仅明确结束原岗位版本时加 `--replace 旧版本ID` |
| 固定薪资、经营、司机 `payroll` | `--mode salary --effective 2026-01-01 --salary 4000 --basis monthly --cycle monthly` 或 `--mode business --name 礼品卡 --effective 2026-01-01`。司机日报仍走 `workIncome` |
| 班次 `shift` | `[--job 仓库] [--date 今天] --hours 8 --overtime 3 --factor 1.5` 表示普通 8 小时另加班 3 小时。含加班的总净工时用 `--net-hours 11`。多份时薪明确指定名称或 `--id 工作版本ID` |
| 按时间报工 `shift` | `--start 09:00 --end 14:30 --break 30`，或本人确认照常上班后用 `--scheduled` 取对应模板。跨夜用开班日期 |
| 更正班次 `shift` | 从 `payrollShifts` 读回后用 `--id 工作版本ID --date 开班日 --shift-id 班次ID --revision 修订号 --overtime 2`。更正使用新来源号 |
| 经营明细 `business` | `--id 工作版本ID --date 2026-02-03 --gross 120 [--cost 100] [--note 备注]`。未提供成本时净额待核对 |
| 关联工资 `payroll-link` | `--id 工作版本ID --date 周期内日期 --transaction 收入流水ID --amount 125` |
| 每月还款提醒 `payment-day` | `--id 信用账户ID --day 27`，不能据此推断发卡行实际账单日 |
| 手填本期账单 `statement` | `--id 信用账户ID --date 2026-02-28 --remaining 123.45`，只登记已核对的截止日与剩余应还金额。已还清填 0。见[自动扫描与回执](ALERTS.md) |
| 动作 `json` | `--operations '[{"module":"books","action":"append","id":"实际ID","data":{"notes":"补充"}}]'`，1 到 200 条，仍须通过共享协议的校验 |

**工作核对。** 按日期查 `payroll` 获取有效岗位，`payrollShifts`、`businessEntries`、`workIncome` 分别保留各项明细。查 `workDaySummary` 读当日预计时薪、已记录平台收入及已知经营净额，固定薪资和实际到账单列。查 `payrollPeriods` 核对周期。缺时薪发薪周期照常登记，`groupingOnly` 表示仅按月归集。详见[工作记录](PAYROLL.md)。

**常用省略写法。** `journal`、`checkin`、`expense`、`income`、`transfer` 未填日期时按本机资料的今天处理。跨午夜重试请提供原日期。补记 `journal-append --date today --content "…"` 只追加到当天唯一一篇日记。`checkin --title "散步"` 查唯一同名习惯，默认完成。单次改期可用 `reschedule --title "例会" --on 原日期 --date 新日期 --start 10:00 --end 11:00`。午饭、早餐等明确的餐饮描述可不填分类，仍需账户或卡片。转账和信用卡还款用 `transfer --from 付款账户ID --to 收款账户ID --amount 27.40`，只在本地记账。

**日期与时区。** 可用 `YYYY-MM-DD`、`YYYY/MM/DD`、`2027年1月6日`，或 前天 / 昨天 / 今天 / 明天 / 后天，英文支持 day before yesterday / yesterday / today / tomorrow / day after tomorrow。时间可写 `下午3:30`、`3:30 PM`、`15:30`。周期可用 daily / weekly / monthly / yearly，须指定次数 1–366。跨午夜请省略 `--date`，为起止分别提供完整时刻。夏令时跳过的本地时间或重复小时会被拒绝，核实实际时刻后填写带偏移的 ISO 时间。计划跨时区或跨夏令时的周期日程时应核对每次发生时间。

```bash
node luna.cjs action event --user "$profile" --source dot-msg-302 --title "Night shift" \
  --start 2025-11-01T23:30-04:00 --end 2025-11-02T01:30-05:00
echo '{"query":{"module":"events","date":"2025-11-02"}}' | node luna.cjs query --user "$profile"
echo '{"query":{"module":"habits"}}' | node luna.cjs query --user "$profile"
node luna.cjs action 打卡 --user "$profile" --source dot-msg-303 --id 习惯ID --date 2025-11-02 --status 完成
node luna.cjs action checkin --user "$profile" --source dot-msg-304 --id 习惯ID --date 2025-11-02 --status skipped
```

## Dot 的读写流程 · Preview, commit and read back

1. 用 `status` 获取本机 `userId`，用 `capabilities` 查看支持的字段。按名称、日期查询实际 ID。遇到同名、缺金额、日期或账户不清时，先询问用户。不能将远端用户 ID 当成本机用户 ID。
2. 用 `query` 查询 `accounts`、`walletCards`、`categories` 等模块。核对返回的 `total` 和 `records`，按需用 `limit` 与 `offset` 翻页。修改一条记录时指定原 ID。
3. 以 JSON 走标准输入，`preview` 返回 `raw`、`baseRevision`、`planDigest`。核对 `warnings`、操作和金额后再提交。发现重复风险或资料已变化，停止并重新核对。不要把用户提供的文本拼成 shell 命令。
4. 提交后读 `result` 和目标模块的 `query`，比对 `targets` 中的 ID、实际金额或状态。错误时读取标准错误流 JSON，不能只看命令是否启动。撤销使用 `undo-preview` 和 `undo-commit`，请求里的 `undo` 包含原 `batchId` 和 `reason`，提交须带撤销预览中的版本和摘要。

```bash
echo '{"raw":{"version":1,"batchId":"dot-msg-305","operations":[{"module":"todos","action":"create","data":{"text":"演示任务"}}]}}' | node luna.cjs preview --user "$profile"
# 确认预览后，按返回值原样传入 raw、baseRevision 和 planDigest
node luna.cjs commit --user "$profile" < approved.json
echo '{"batchId":"dot-msg-305"}' | node luna.cjs result --user "$profile"
echo '{"query":{"module":"todos","id":"用回执的目标ID替换"}}' | node luna.cjs query --user "$profile"
```

## 隔离验收 · Synthetic acceptance

在已构建的分发包里执行 `node acceptance.cjs`。脚本临时指定独立的 `LUNA_HOME`，用多次真实 CLI 子进程验证跨进程读写、重试、冲突、日历、打卡、财务、撤销和备份副本。结束后移除本次临时目录。成功输出 `{"ok":true,...}`。此项不访问银行，也不代表三台设备已联机同步。
