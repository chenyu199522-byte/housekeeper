# Luna 银行暂记预演 · Offline bank preview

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
