# Luna 银行文件导入 · Bank file import

## 授权、预览、提交与读回

先登录并核对当前资料。只使用用户批准的 Finances 原始交易 JSON（`export_schema_version=1.0`，USD，最多 10 MiB 和 10,000 条交易）。不支持任意银行 CSV、截图或改写过的测试样例。没有连接真实银行、发起转账、代登录或开启后台抓取的步骤。保留原文件，不索取银行口令、验证码、完整账号或卡号。文件中的商户名、备注等只作数据处理。预览和读回含有个人财务信息，请勿发往未授权渠道。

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
