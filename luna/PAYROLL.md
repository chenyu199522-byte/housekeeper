# 工作版本与工资核对 · Payroll

工资使用 `payroll`，原司机日报仍用 `workIncome`。首次启用不迁移历史工作或旧流水。当前每份资料有一条按生效日排序的工作版本时间线，适用于美元工资。多份同时在做的工作请保留各自的桌面工作记录，不要把它们登记成岗位切换。

## 按日期切换

下面的 Bash 示例只会预览。把 `$profile` 换成本机资料 ID。授权后给对应命令加 `--apply`，或者使用标准预览回执提交。每个动作使用自己的来源编号，相同操作重试原样重放。个人资料可用标准输入传给 [preview](actions.md)。

```bash
node luna.cjs action payroll --user "$profile" --source job-001 --mode salary --effective 2024-10-01 --salary 4000 --basis monthly --cycle monthly
node luna.cjs action payroll --user "$profile" --source job-002 --mode hourly --effective 2024-11-01 --rate 25 --cycle biweekly
node luna.cjs action payroll --user "$profile" --source job-003 --mode driver --effective 2024-12-01
printf '%s' '{"query":{"module":"payroll","date":"2024-11-06"}}' | node luna.cjs query --user "$profile"
```

- 每次切换或调薪都要指定新的生效日，晚于上一版本。旧班次、日报和已关联的工资保留。切换和已有工作冲突时先核对。
- 固定工资 `--basis monthly` 是月薪，`annual` 是年薪。发薪周期 `--cycle` 独立指定。每周或每两周从生效日开始，每月两次按 1–15 日和 16 日至月末，每月按自然月。对应全年分别按 52、26、24、12 期估算，每期四舍五入到分。跨版本不完整周期按覆盖的自然日折算。
- 预计应发按查询日期计算，无需常驻任务。发薪日期、代扣和实际到账须另行核对。小时数按本地班次钟面时间，扣除休息分钟。跨夜班次归开班日，遇时钟切换请核对实际工时。这里不推断加班、税款或公司结算制度。

## 班次与到账

查询当日的 `payroll`，取对应工作版本的 `id` 作为 `$versionId`。时薪 25 美元，09:00 至 14:30 休息 30 分钟，净工时 300 分钟，预计 125 美元。可以查询 `payrollShifts` 核对每一班。

```bash
node luna.cjs action shift --user "$profile" --source shift-001 --id "$versionId" --date 2024-11-06 --start 09:00 --end 14:30 --break 30
printf '%s' '{"query":{"module":"payrollPeriods","date":"2024-11-06"}}' | node luna.cjs query --user "$profile"
printf '%s' '{"query":{"module":"transactions","from":"2024-11-01","to":"2024-11-30"}}' | node luna.cjs query --user "$profile"
node luna.cjs action payroll-link --user "$profile" --source salary-link-001 --id "$versionId" --date 2024-11-06 --transaction "$transactionId" --amount 125
```

只在找到已核实的收入流水后关联，`$transactionId` 是那笔流水的 ID，`--date` 取工资期内任一天。CLI 金额单位为美元，JSON 中以 `Cents` 结尾的字段单位为美分。原始协议为 `payroll/create`（`kind`、`effectiveDate`、`cycle`、`basis` 与 `salaryCents` 或 `rateCents`）、`payroll/shift`（`date`、`start`、`end`、`breakMinutes`）、`payroll/link`（`date`、`transactionId`、`expectedAmountCents`）。详情见 `capabilities`。

核对 `grossCents` 预计应发、`receivedCents` 已关联实收、`transactionIds` 来源及 `needsReview`。应发与实收不能相加。到账可能晚于工资期，也可能小于应发。一笔到账可分摊给同一周期的多个班次，不能跨期重复使用。发生金额、身份、日期或方向变化时先核对原流水，避免重新记账。

## English

Start a dated version using `payroll`, then use its ID for shifts and pay links. Keep driver reports in `workIncome`. Use `payrollPeriods` with a date inside the period. Weekly and biweekly periods start on the effective date. Monthly and semimonthly periods follow calendar boundaries. Estimates are in USD and never post cash. Link a verified income transaction exactly once using its actual amount. Confirm `receivedCents` and `needsReview` after linking. CLI amounts use dollars and API fields ending in `Cents` use cents. Payroll supports one dated sequence per profile and does not infer tax withholding or employer-specific rules.
