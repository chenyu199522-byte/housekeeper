# Luna 银行文件导入 · Bank file import

## Plaid JSON · 1.0.14 Luna 专用补丁 / Luna-only patch

下载文件名带 `Plaid` 的 Luna 包。解压到新的程序目录，沿用原来的绝对路径 `LUNA_HOME`。如果以前使用默认目录，把它设为旧程序目录下的 `data` 的绝对路径。先用 `node luna.cjs bank status --user "$profile"` 核对原资料，已有账本请勿重新执行 `init`。保留旧程序供回退。同版本补丁需手动安装。

已有 [Plaid Transactions](https://plaid.com/docs/api/products/transactions/) 响应时，直接把响应正文送入下列命令。无需 API 密钥，不发起抓取。一次选一个已核对的本地账户和文件中的 `account_id`。同一本地账户已有其他来源绑定时请先核对，不可通过改名或新建重复账户绕过。

```sh
node luna.cjs bank preview --user "$profile" --account "$local" --source-account "$source" < plaid.json
# 核对 changes.source、changes.details 和 summary，确认后填入预览返回的原值
node luna.cjs bank commit --user "$profile" --account "$local" --source-account "$source" --revision "$baseRevision" --digest "$planDigest" < plaid.json
node luna.cjs bank status --user "$profile" --account "$local"
```

- GET 提供 `accounts`、`transactions` 和相符的 `total_transactions`。SYNC 提供 `accounts`、`added`、`modified`、`removed`、`next_cursor` 和 `has_more:false`。只用已取全的响应。分页时须由导出工具先汇集同一轮的全部页面，切勿只导入最后一页。离线文件不能证明游标连续，也不会推进 Finances 的拉取进度。
- 只导入美元交易，不覆盖余额。按账户和交易 ID 去重。已过账交易使用 `date` 作为入账日，保留原始交易。没有抓取时间的文件使用本地排序时间；它不代表银行余额的更新时间。空增量预览显示 `noChanges`，无需提交。没有分类规则的流水可能进入待核对，按下方规则和逐笔确认流程处理。
- 后继交易明确引用待入账编号时替换暂计。已过账记录的实质更正或撤销会显示 `plaidChange` 和适用的 `proposedCents` 等字段，原账保持不变，暂停按旧凭据关联。若缺失历史、来源不符或存在多项冲突，保留原文件并核对来源，不能凭同额另记一笔。请勿上传原文件、银行凭据或游标。

**English** · Use the Plaid ZIP in a new program folder with the same absolute `LUNA_HOME`. If you used the default, point it to the old program's `data` directory. Check your existing profile before writing. Do not initialize another ledger. The commands above accept complete USD GET responses or a consolidated SYNC response for one cursor interval. Fetch every page first. Luna cannot detect missing earlier pages, connect to Plaid or advance a cursor. It imports transactions only and leaves balances alone. Use raw response bodies without credentials or SDK wrappers. Confirm the preview, then commit the identical file with both proofs. A no-change preview requires no commit. Unclassified rows await review. Changes or removals to prior postings are flagged for review without automatically deleting or rewriting ledger entries. Run `node plaid-acceptance.cjs` for an isolated check.

## 银行拉取范围（1.0.12）

先核对当前资料与所选设备。桌面端读取原生 `bank status` 回执中的 `result.fetchPlan`，Luna 读取 `node luna.cjs bank status --user "$profile" [--account "$local"]` 的 `fetchPlan`。状态只读，建议范围仅影响下一次向来源查询的日期。原定时任务、启用开关、资料权限和本机历史查询保持原样。状态和待查编号仅在本机授权范围使用。

- `timeZone` 为 `America/Los_Angeles`。用 `startDate` 和 `endDate` 按原银行 `date` 查询，两端都包含，取完全部页。保留原始来源、账户、交易、抓取时间与真实覆盖范围。每次提交一个完整连续区间，仍走原预览、导入、回执、读回流程。
- `reason=initial` 时从可恢复的最早历史或绑定起始日读取。没有可靠界线时 `startDate=null`，取来源允许的全部历史，不能自行改为今天或最近七天。实际原始导出必须包含有效的起止日期。
- `reason=rolling` 默认含加州今天共 7 天。`reason=catch_up` 从上次完整覆盖日 `lastCompleteDate` 起向前保留同样天数的重叠，再连续补到今天。多个来源按当前参与完整查询的来源组中进度最慢的一方计算。历史绑定保留用于月度对账。日常范围不会早于 `historyStartDate`。
- `reason=monthly` 从 `historyStartDate` 重查到今天。每个加州自然月完成一次全历史覆盖后恢复日常范围。以已提交、完整且成功的来源覆盖为准，保留待核对或待入账项。预览、人工逐笔核对、失败、不完整分页、缺席账户和仅更新余额不会单独推进该来源的拉取进度。
- `olderPending` 按原始来源账户和银行编号去重，列出主区间前需要补查的 `{sourceAccountId,transactionId,date}`。已有同来源唯一明确正式后继的本机待核对项保留原状态，跳过外查。对名单中的每一项，在同一来源账户按 `transaction_id` 及 `pending_transaction_id` 精确补查。仅在新发现明确正式后继、本机尚未保存且原始 `date` 早于主区间时，把本次连续区间的起点扩到最早所需日期，重新取完整导出。不要拼接查询结果或改写覆盖范围。找不到对应项时保留原暂计，继续日常范围。不得凭金额、商户、日期、查无结果推断对应或结清。

桌面端在「银行自动导入 → 账户与设置 → 银行拉取范围」调整日常回看天数（1–365 的整数）及每月对账，按「保存设置」生效。原 `preview` 与 `configure` 也可带 `fetchSettings`，例如 `{"windowDays":14,"monthlyReconciliation":true}`，省略则保留已有设置。该设置不会自动登录银行、启动新任务或删减历史。

## Bank import range

Read `result.fetchPlan` on the desktop or `fetchPlan` in Luna bank status before fetching. Use the inclusive Pacific calendar dates and complete pagination. A null initial start means all available history. Daily imports default to seven days including today. After missed dates, the range overlaps the last complete import. The first complete monthly reconciliation covers the original history. Check `olderPending` separately by exact account and transaction ID, including the bank's pending reference. Widen this run’s single continuous export only for a newly confirmed out-of-range posting absent from the local records. Leave unresolved holds untouched. Local history remains searchable in full.

## Luna 逐笔纠错

在 `bank status --user "$profile" --account "$local"` 的 `records` 中核对 `sourceAccountId`、`sourceId`、`evidenceDigest` 和原始金额、日期、描述。每次使用单个对象，固定传 `requestId`、`action`、`reason`、`sourceId` 和 `evidenceDigest`。使用本人已确认的事实，不以金额相同推断重复。以下字段按对应操作添加。

| 操作 | 另需字段 | 结果 |
| --- | --- | --- |
| `confirm-distinct` | `confirmedKind` 按银行方向填 `expense` 或 `income`，另给 `category`、`projectId` | 将明确独立的待核对收支记入账本，保留其他同额记录 |
| `mark-duplicate` | `counterpartSourceId`、`counterpartEvidenceDigest` 取自同一来源账户需保留的另一笔已入账记录 | 原 `sourceId` 指需排除的重复项。保留原银行记录，已入账的独立重复行可撤回 |
| `undo-duplicate` | 无 | 恢复到排除前状态，包括原账目 ID 或原待核对状态 |
| `edit-bank-entry` | 按需提供 `businessDate`（YYYY-MM-DD）、`description`（1–120 字）、`category`、`projectId`、`ledgerCents`（正整数美分）、`ledgerType`（`income` 或 `expense`）。改方向须给类别和项目 | 原位调整个人账本，银行原始金额、方向、业务凭据和过账日期保留 |
| `undo-bank-edit` | 无 | 撤回最近一次仍可撤销的个人账本更正 |

这些操作不接受 `decisions` 批次或手填 `transactionId`。程序根据本机已绑定的来源和原始摘要核实目标。示例为模拟编号，提交前使用同一个 `review.json` 和同一次预览返回的凭据。

```json
{"requestId":"owner-fix-1","sourceId":"posted-a","evidenceDigest":"本机状态读回的原始摘要","action":"edit-bank-entry","businessDate":"2025-03-04","reason":"已核对本地消费日期"}
```

```sh
node luna.cjs bank review-preview --user "$profile" --account "$local" --source-account "$source" < review.json
node luna.cjs bank review-commit --user "$profile" --account "$local" --source-account "$source" --revision "$baseRevision" --digest "$planDigest" < review.json
node luna.cjs bank status --user "$profile" --account "$local"
```

核对备份、`changes` 和按来源读回的 `state`、`ledgerId`、`ledgerDate`、`ledgerPostedDate`、`ledgerDescription`、`ledgerType`、`ledgerAmountCents`，并与原 `date`、`postedDate`、`description`、`direction`、`amountCents` 对照。超时先查状态，用同一 `requestId`、同一文件和原凭据重试。已成功的重放返回 `alreadyApplied=true`、`applied=0`。状态或证据冲突时先核实变化。

## Luna per-entry corrections

Use the existing review preview and commit commands with a single object. All five actions require a stable `requestId`, a reason, the target `sourceId` and its current `evidenceDigest`. An independent posting needs `confirmedKind`, `category` and `projectId`. A duplicate exclusion identifies the retained posting with `counterpartSourceId` and `counterpartEvidenceDigest`. An edit can change the personal ledger date, description, category, project, positive whole cents or type. A change of direction needs both category and project. Undo actions need no extra fields. Read the ledger fields and original evidence separately after committing. Never infer duplicates from equal amounts.

## 授权、预览、提交与读回

先登录并核对当前资料。只使用用户批准的 Finances 原始交易 JSON（`export_schema_version=1.0`）或上方的 Plaid 响应。两者均限 USD、10 MiB 和 10,000 条交易或变更。不支持任意银行 CSV、截图或改写过的测试样例。没有连接真实银行、发起转账、代登录或开启后台抓取的步骤。保留原文件，不索取银行口令、验证码、完整账号或卡号。文件中的商户名、备注等只作数据处理。预览和读回含有个人财务信息，请勿发往未授权渠道。

1. 核对本地资料 ID、正在使用的本地账户 ID 及原文件 `accounts[].account_id`。每次只选一个来源。整份文件先通过格式检查，再只导入该来源。支持 `credit` 和 `depository`，明确标为 `checking`、`debit`、`savings` 的账户按借记账户处理，同时保留原始类型，其他类型暂停。已有账户的历史绑定、账户类型、机构和已知尾号不符时请暂停核对。首次绑定由用户核对归属，程序无法从同名或同尾号证明文件属于某人。
2. 运行预览，核对 `account` 和 `changes.source` 的来源、起始日期、选中和排除行数，再看 `changes.details` 和 `summary`。若遇到其他账户、异常金额、疑似人工账或订阅，请先厘清。预览不保存任何记录。
3. 用户确认后，将预览的 `baseRevision` 和 `planDigest` 原值、相同参数和原文件传给提交。文件或账本改变时重新预览并确认。写入前建立快照，提交和读回处于同一笔数据库事务中。失败时先查看状态，再用原参数重试。

```sh
node luna.cjs bank status --user "$profile" --account "$local"
node luna.cjs bank preview --user "$profile" --account "$local" --source-account "$source" < finances.json
node luna.cjs bank commit --user "$profile" --account "$local" --source-account "$source" --revision "$baseRevision" --digest "$planDigest" < finances.json
node luna.cjs bank status --user "$profile" --account "$local"
```

`applied=1` 表示已保存该操作，包括只保存银行依据的情况。原操作重试显示 `alreadyApplied=true`、`applied=0`。同一来源重新导出时，按来源账户和交易编号核对旧记录。检查 `ledgerAdded`、`ledgerUpdated` 与 `records[].ledgerId` 确认实际账目变化。另从 `query` 的 `transactions` 读回账目。恢复副本可在 `bank status` 后加 `--copy 副本名` 只读核对。

金额单位为美分。`pending` 保存暂记，不产生正式支出。`pendingExpenseCents` 只汇总已有足够依据的预计支出。正式记录按同编号或明确的前身编号核对暂记，证据充足时只入账一次。无法确认的项目保留 `review`。`linkedExpenseCents` 按本账户已关联的支出账目去重统计。`confirmedRefundCents` 仅扣除可明确关联原支出的正式退款，`netExpenseCents` 为扣减后的金额。退款在银行证据中保留，可仍显示需核对，不单独增加收入。这些是累计核对数字，不能当作账户余额或整月结算额。不要手工重复录入暂记、退款、还款或转账。

## 关联人工账、更正分类和调整规则

沿用上面的资料、目标账户、来源账户及预览确认步骤。操作文件每次只含一个对象。`requestId` 取原始指令的稳定编号，同一操作重试保留原编号，新指令使用新编号。分类、项目、银行交易及本地账目均使用实际读回的 ID。遇到歧义时只问需要确认的事实。

```sh
node luna.cjs bank review-preview --user "$profile" --account "$local" --source-account "$source" < review.json
node luna.cjs bank review-commit --user "$profile" --account "$local" --source-account "$source" --revision "$baseRevision" --digest "$planDigest" < review.json
```

`review.json` 的示例适用于已核实的同账户、同方向、同额人工记录。

```json
{"requestId":"manual-1","action":"link","sourceId":"posted2","transactionId":"local-transaction-id","reason":"已核对原始小票"}
```

没有对应人工账、且为可核实的未分类正式收支时，可将 `action` 改为 `apply` 并用 `category` 和 `projectId` 取代 `transactionId`。更正已有银行支出分类使用 `correct-expense-category` 及上述两个分类字段。撤回更正使用 `undo-expense-correction`，仅附上新操作编号、原 `sourceId` 和 `reason`。金额、方向、归属或转账性质存在冲突时，停止并核查原始凭据。

用户希望以后按自己的规则归类时，使用相同参数，将上述两个子命令换成 `rules-preview` 和 `rules-commit`，输入下列格式。映射限于已绑定的来源账户、原始细分类和资金方向。可更新或移除，不追溯改写已入账记录。移除时使用新操作编号，去掉 `category` 和 `projectId`，加上 `"remove":true`。

```json
{"requestId":"choose-rule","sourceCategory":"dining_drinks_restaurants","direction":"outflow","category":"food","projectId":"project:personal"}
```

## English

Sign in and select one authorized local profile, local account and source account per import. Supply an original Finances transaction export (schema 1.0, USD, up to 10 MiB and 10,000 transactions). Keep files and receipts private. No live banking, CSV conversion or automatic fetch is performed. Confirm ownership and the preview before using the commit command above. Supply the same file and the exact revision and digest. Check status after a timeout and retry with the original proof. Inspect `ledgerAdded`, `ledgerUpdated`, and ledger IDs to distinguish saved bank evidence from actual ledger entries. Pending amounts are estimates. Confirmed refunds offset their linked expenses separately and do not create income. All amounts use cents.

Use the review commands to link a verified manual entry, apply an unclassified posting or correct a category. Rules use the same two steps for a specific source, category and direction. Keep each request ID stable across retries. Stop and ask when the matching entry or account is unclear. Run `node bank-file-acceptance.cjs` for isolated synthetic imports and `node bank-acceptance.cjs` for the separate simulation below.

## 银行暂记预演 · Offline bank preview

`bank-preview` 仅在内存验证银行暂记和正式记录的关联。不会连接银行、写入账本、保存待入账流水或生成积分。普通 `expense` 是正式支出，请勿拿它代记银行暂记。此命令没有提交选项。

This command simulates bank evidence in memory. It never contacts a bank, posts to your ledger, records a pending transaction for later use or awards points. An ordinary `expense` is a posted local record. Do not use it to stand in for an authorization hold.

```sh
node luna.cjs bank-preview --user "$profile" < batches.json
node bank-acceptance.cjs
```

第一行在已登录的资料中读取 UTF-8 JSON。第二行使用一次性资料和模拟数据运行测试。每次预演从空账本开始，需在同一请求内提供各阶段数据。

- 输入为 `{"batches":[…]}`，仅限 1–12 份 Finances 1.0 交易导出，按 `fetched_at` 先后排列。最多 16 个独立来源账户、250 行 USD 交易、10 MiB。保留原有文件校验，拒绝不允许导入、抽样或脱敏标记。测试只用程序生成的模拟资料。请勿删改任何保护标记。
- 每个来源独立绑定临时卡，复用桌面版的身份匹配、暂记替换和去重规则。采用个人项目和餐饮、洗车、车辆服务三类模拟分类。没有本人的历史交易、订阅和自定义规则。结果不能代替正式账本核对。
- 输出 `simulation: true`、`persisted: false`。每步 `steps` 中，`pending` 是暂记条数，`posted` 是模拟账本行数，`review` 是待核对条数。`pendingExpenseCents` 仅汇总可暂计的消费，`postedExpenseCents` 仅汇总已模拟入账的支出。不要把每步累计数再相加。
- `records` 保留来源账户、交易编号、前身编号和状态摘要。`settlement.pendingReplaced` 和 `actualAdded` 是本步变化。来源编号属于敏感资料，请勿公开输出。
- 例如一笔已结算的模拟消费 41.69 美元，收到同卡 `amount: -8.25`、`pending: false`、含入账日期并以 `refund_of_transaction_id` 指向原正式交易的退款。桌面规则核对后，`postedExpenseCents` 仍为 4169，`refundCount` 为 1，`confirmedRefundCents` 为 825，`netExpenseCents` 为 3344。重复读取同一来源不重复抵扣。退款只用于估算模拟净支出，原银行记录仍可能处于待核对状态。未匹配、暂记或超额退款不抵扣。

Send 1–12 Finances v1.0 transaction exports as the only field `batches`, ordered by `fetched_at` (16 independent source accounts, 250 USD rows and 10 MiB total). Keep original evidence and all import restrictions intact. Include the hold and the posted observation in the same request. Each call starts with an empty ledger, isolated cards and a personal project with dining, car wash and auto services categories. It cannot account for your actual history or subscriptions.

Each step reports cumulative counts, provisional and posted expenses in cents, and per-source status. Only eligible pending purchases contribute to `pendingExpenseCents`. Use `settlement` for changes within a step. Keep source identifiers private. Run `node bank-acceptance.cjs` in a built distribution for an isolated CLI check with generated data.

Posted credits use negative amounts. For example, a validated $8.25 credit linked via `refund_of_transaction_id` to a settled $41.69 purchase changes the estimated `netExpenseCents` to 3344 and `confirmedRefundCents` to 825. The gross posted amount remains 4169. Replaying the same credit does not increase `refundCount`. Only refunds matched to simulated ledger purchases reduce net spend. The source credit may still need review. No refund or payment is issued.

## 本人逐笔确认的待分类正式流水（R1 和 R2）

运行 `node luna.cjs bank status --user ID --account LOCAL`。在 `records` 中核实每笔的来源账户、来源编号、金额、日期和原始凭据。仅处理 `state=review`、`reviewCause=unclassified` 的正式流水。须先取得本人对每笔消费或资金循环的明确确认。复制各自的 `evidenceDigest`，在 `reason` 中写明确认依据。以下示例使用模拟编号。

~~~json
{"requestId":"demo-review-001","decisions":[
 {"sourceId":"buy","evidenceDigest":"替换为第一笔摘要","action":"apply","confirmedKind":"expense","category":"food","projectId":"project:personal","reason":"本人已确认咖啡店小票"},
 {"sourceId":"cycle","evidenceDigest":"替换为第二笔摘要","action":"ignore","confirmedCycle":true,"reason":"本人已确认资金循环，对端未知"}
]}
~~~

每批 1 到 100 项，共用一个已绑定的来源和一个稳定的 `requestId`。单笔可以把 `requestId` 和该笔字段写在同一层。任一项无效会停止整批操作。

- 仅将本人确认的 `unknown` 流出记为实际消费，保留银行原始性质。必须指定有效分类和项目。
- 本人确认的资金循环可来自 `unknown`、`transfer`，或银行标成 `expense` 的流出，包括 `shopping_superstores`。每笔都要填写 `confirmedCycle: true`。只保存来源及确认理由，保留银行原文和性质，不推测对端，不创建转账、收支或商家规则。
- 已关联账目、附近同额账目、退款、冲正、身份待核实、风险标记和证据冲突均须另行核对。银行暂记仍走原有流程，依据明确时计入预计支出，收到同源正式入账后替换一次。

~~~sh
node luna.cjs bank review-preview --user ID --account LOCAL --source-account SOURCE < review.json
node luna.cjs bank review-commit --user ID --account LOCAL --source-account SOURCE --revision BASE --digest PLAN < review.json
node luna.cjs bank status --user ID --account LOCAL
~~~

核对预览中的 `changes`、`ledgerAdded` 和 `ledgerUpdated`。纯资金循环批次须满足 `changes.counts.ignored` 等于确认笔数，`transferred`、新增和更新账目均为 0。BASE 和 PLAN 分别取自 `baseRevision`、`planDigest`。使用同一份输入提交，检查 `backup.ok`。逐笔读回原 `kind` 和摘要。确认的消费应有 `confirmedKind=expense` 及对应账目。资金循环应为 `state=ignored`，`resolution` 保留本人确认理由，无 `ledgerId`。重试用同一编号、输入和凭据，`alreadyApplied=true`、`applied=0` 即完成。凭据过期或证据变化须重新核对，禁止自动换编号重试。运行 `node review-test.cjs` 可在隔离临时库使用模拟资料验收。

### Owner-confirmed reviews

Use the status and review commands above with one bound account, one stable request ID and 1–100 individually confirmed decisions. Verify the original evidence, date, amount and source IDs of each unclassified posting. Copy its own `evidenceDigest` and document the owner's reason. One invalid item blocks the entire request.

Use `confirmedKind: "expense"` with a category and project for a verified unknown outflow. Use `action: "ignore"` and `confirmedCycle: true` only for a confirmed funds cycle classified as unknown, transfer or an expense debit. The original bank evidence stays intact. No counterpart, transfer, income, expense or merchant rule is created for a cycle. Stop for linked or conflicting entries, possible duplicates, refunds, reversals or risk flags. Eligible pending estimates are replaced once by a matching posting.

For a cycle-only preview, verify the ignored count and zero added, updated or transferred entries. Commit the same input with the exact revision and digest. Check the backup and read back each ignored item's reason, unchanged kind, matching evidence digest and absent ledger ID. A retry with identical proof must return `alreadyApplied=true` and `applied=0`. Review any changed evidence before proceeding.
