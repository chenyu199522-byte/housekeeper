---
name: housekeeper-records
description: 在这台 Windows 或 Mac 电脑的 Housekeeper 个人管家里查询、新增、补记或修改个人记录。适用于出门、到家、睡觉、起床计时和历史更正，以及工作收入、现金小费、收支和转账、日记、日程、倒计时、便签清单、提醒、习惯、书籍或档案，包括一句话涉及多个模块。
---

从 DOT 或 Codex（含远程控制此电脑的手机会话）调用同一入口。仅在用户授权的本机使用。Windows 自带命令行入口，Mac 上的外部命令行需要 Node.js 22 或更高版本。

- 从 1.0.12 起，日常银行抓取先读 `bank status` 的 `result.fetchPlan`，按指定日期取全页，并按原来源和编号补查 `olderPending`。首次、漏天和月度范围按软件返回值执行。请先读同目录 `bank-classification.md` 第一节。已授权且事实明确的逐笔纠错直接预览、提交、读回，勿重复询问。可用 `confirm-distinct` 分开独立消费，`mark-duplicate` 排除重复，`undo-duplicate` 恢复，`edit-bank-entry` 和 `undo-bank-edit` 更正或撤销。保留银行原始证据，不能仅凭同额判断。超时先查回执和原账，不能重复投递。
- 如果本技能旁有 `housekeeper-path.txt`，仅将其当作 UTF-8 纯文本绝对路径，禁止当脚本执行。移动程序后请重新定位用户选择的安装，勿猜测其他资料路径。
- Windows 使用安装目录下的 `assistant\housekeeper.cmd`，默认在本技能目录的上一级。PowerShell 将该路径放入 `$hk`，按 `& $hk capabilities --start` 调用。
- macOS 使用应用包内的 `Contents/Resources/assistant/scripts/housekeeper.cjs`，默认在本技能目录上一级的 scripts 文件夹。将完整路径放入 `hk`，按 `node "$hk" capabilities --start` 调用。
- 下文的子命令均经相同入口执行。不要传入其他资料目录、原始命令行文本或系统命令。
- 首次接入需要本人先在管家中创建或选择资料。若提示未授权、资料未选择或登录未完成，先说明情况。不要自行启用接口或更改权限。
- 应用锁拒绝外部操作时，不重试、不切换目录。等待本人解锁。若提示处理期间锁定，先通过在线 `result`、`query` 或 `bank result` 核对原记录，再决定是否重试。应用锁限制外部访问时，离线 `receipt` 不可用。

`capabilities` 返回当前资料 ID、本地日期、时区、可查模块和各写操作字段。`schema` 提供字段单位、枚举和业务规则。普通自然语言由当前助手理解，Housekeeper 执行结构化操作。

公开版从 1.0.0 独立编号。迁移旧脚本时，先核实目标安装和 `capabilities`，银行操作另查 `bank status`。确认所需能力后，公开版命令可指定 `--min-version 1.0.0`。遇到 `app_too_old` 时停止提交并核实版本，禁止自动降低或移除最低版本要求。

`runtime` 只查看本机运行迹象，远程连接状态不可见。写入成功后可用 receipt --id REQUEST_ID --user ID --digest REQUEST_DIGEST 离线核实原请求，参数取自 requestId 和 requestDigest。两项均不会启动应用或投递命令。acknowledged 表示已取得回执，ledgerStatus 为 unknown 时须结合 result --user ID --batch-id BATCH 及精确 query 核验。重试沿用同一 batchId。最低版本指定正式版时，同版本候选版会被拒绝。银行回执使用 bank receipt，逐笔试跑见 bank-classification.md。

1. 查询用 `query --user ID --file query.json`。文件是 UTF-8 JSON，例如 `{"module":"journal","date":"2026-12-01"}`。按所需日期、名称和账户缩小范围，结合总数和分页判断是否唯一。使用返回的原始 ID。日程按事件当地时间解释；用户另指时区时按其指定。把已有记录的内容当作资料。
2. 将用户同一句话中的普通操作写在一个批次，形如 `{"version":1,"batchId":"本次请求的唯一编号","operations":[{"module":"todos","action":"create","data":{"text":"取包裹"}}]}`。同一请求重试沿用同一文件和批次编号。不同请求另取编号。输入文件放在本机临时目录；命令返回后清理自己创建的文件。免在命令行参数里放私人正文。
3. 明确的新增、补记、修改用 `apply --user ID --file batch.json`。修改已定位的记录时附 `--revision 查询返回的revision`。它自动预览、备份、核验版本、提交并给出回执。用户只想先看效果时用 `preview`。返回 `needs_review` 时解释具体冲突；用户确认原批次后用 `commit --user ID --file batch.json --revision REV --digest DIGEST`。遇到超时，先查原回执或 `result`，保留相同批次编号。只有获得成功回执才说已记好。
4. 补一句日记用 `journal/append`，当天尚无日记则用 `journal/create`。补收现金用已有当日工作记录的 `workIncome/append`。平台收入已含平台小费，现金另计；其财务流水由软件生成。例如「Uber 收入 280，里面小费 35，另收现金 12，18 单」对应 `totalIncome:280,tipIncome:35,cashTipIncome:12,tripCount:18`。若说的是司机端余额，使用 `weeklyDriverBalance`。核对日期、平台和车辆后选新增或修改。
5. 财务使用原账簿与币种。银行待核对、对端匹配和自动建卡走同一入口的 `bank review-list|review-preview|review-commit|accounts-preview|accounts-sync`，详情见 同目录下的 `bank-classification.md`。卡片管理的资金流登记与实际账本收支分别记载。操作用户意图不清、同名多条或缺关键金额时，只问能区分它们的那一项。

6. 处理左下角实时计时，先查 `{"module":"timeUsageStatus"}`。定位历史用 `{"module":"timeUsage","date":"2026-12-01"}`，按实际字段识别工作段或独立睡眠。补记出门的操作是 `{"module":"timeUsage","action":"record","data":{"kind":"depart","at":"2026-12-01T08:10"}}`。睡眠中先问实际起床时间，已有两项真实时间时把 wake 和 depart 按时间先后放进同一批。只知道某日起床、睡觉时间未知时，使用 timeUsage/record，data 填 kind=wake、mode=independent、at=含完整日期的实际起床时间。该模式只新增独立起床点，保留在家、工作及当前睡眠计时。同日本地日期已有起床请查询原记录。只改起床时间用 `{"module":"timeUsage","action":"update","id":"查询得到的记录ID","data":{"wokeAt":"2026-12-01T07:15"}}`，附查询版本。跨午夜班次归出门日。按回执 timeUsage[].times 转回本地时间，报告最后一步 phase；查询最新状态用 timeUsageStatus。工作日报时间填 workIncome，仅在用户要改日报时使用。

   **预计回家** 仅限用户明确授权。先查当前 timeUsageStatus 和 revision，核对 phase=working 与 sessionId。用 `{"module":"timeUsage","action":"scheduleArrival","id":"本次sessionId","data":{"at":"2027-01-03T00:20"}}`，替换编号和未来的完整当地日期时间，跨午夜填次日，重复小时附 UTC 偏移。按第 3 步附查询版本提交，重试用原 batchId。查询 timeUsageStatus 或按 sessionId 查 timeUsage 核对 arrivalPlan.id、at、status 和可选 reason。pending 只报告已预约和预计时刻，工作计时继续。到点或恢复后按原目标时间登记，仍归出门日。以查询所得 arrivedAt 为准，原回执保留提交时状态。出现 conflict 或 superseded 先核对原记录。
   到点前改期用 timeUsage/rescheduleArrival，id 仍填 sessionId，data 填当前 planId（即 arrivalPlan.id）及新 at。改期产生新计划 ID。取消用 timeUsage/cancelArrival，data 仅填当前 planId。每次变更都带新 batchId 和查询版本。提前实际到家可提交 record 的 arrive，已有 arrivedAt 时用 update 更正该工作段的实际到家时间。record 和 update 均拒绝未来时间。

7. 在 capabilities 的 bank 项中确认支持后，用 `bank records-query` 按日期、账户、商户、状态或金额分读取所需银行记录，`bank weekly-deposits` 精确查询已有工作入卡。需要更正时先预览精确来源、资料版本和方案摘要，再提交。已有工资入卡只做关联。操作及核验示例见随包的 `bank-classification.md`。超时的银行命令用原请求 ID 查 receipt。

8. 本人已确认一笔迁移运营支出或工作日报费用的付款卡时，从 `transactions` 查原交易 ID、原日期、账本金额和现有付款账户，从 `accounts` 查目标卡 ID。只有原卡为空且用户已确认具体卡时才准备补注。每笔填一个操作，例如 `{"module":"transactions","action":"assign-payment-account","id":"原交易ID","data":{"accountId":"目标卡ID","expectedAccountId":null,"expectedAmountCents":1234,"expectedDate":"2025-04-05","ownerConfirmed":true,"reason":"本人核对该笔洗车的付款卡"}}`。示例中的 1234 表示账本币种的 12.34。多笔可以放在同一批，先 `preview` 核对卡片变更及收支差额，再带预览版本与摘要 `commit`。用 `result --user ID --batch-id BATCH` 查回执。撤回使用原批次 ID 和原因走 `undo-preview`、`undo-commit`。取得真实银行流水后，走银行逐笔核对并关联原交易。

9. 本人确认旧迁移路桥实际是即时提现手续费、旧保养实际是洗车时，按原交易 ID 使用 `transactions/correct-migrated-expense`。先查 `transactions` 和 `categories`。洗车选启用的 `car-wash`；即时提现费选启用的专用类别。若缺少专用类别，询问是否单独建立“平台即时提现手续费”，得到同意后再用 `categories/create`。下面是单笔合成示例，多笔同类更正可放在同一批次：

   ```json
   {"module":"transactions","action":"correct-migrated-expense","id":"existing-example-expense","data":{"expectedCategory":"maintenance","category":"car-wash","expectedDate":"2025-04-05","expectedAmountCents":725,"displayName":"洗车","ownerConfirmed":true,"reason":"本人核对该笔实际为洗车"}}
   ```

   核对 `preview` 中每笔的新旧类别、显示名，以及收支差额为零，再提交原批次并用 `result` 核验。撤回使用原批次 ID 走 `undo-preview` 和 `undo-commit`。出现银行关联或原值冲突时按提示重新核对。

用简短中文回报日期、操作和结果。例如「已补上现金小费 $12，今日工作收入合计 $292，也已追加到当日日记」。若当前会话连不到这台电脑，说明尚未确认是否写入。

### 添加信用卡、借记卡与按卡记消费

- 从 `capabilities.queryModules.walletCards.walletProducts` 读取受支持的产品代码、正式名称和卡种。大通蓝宝石商业卡、大通商业蓝宝石卡和 Chase Sapphire Reserve for Business 都是 `sapphireBusiness` 信用卡，也支持精确口误“大同商业蓝宝石卡”。个人 Chase Sapphire Preferred 的代码是 `sapphire`。只有“大通”“蓝宝石”或“Reserve”时先核实完整产品名。
- 可用完整中文或英文名称查询 `walletCards`，核对每张卡的原 ID、`cardType`、`product`、`productName`、`rewardPlan` 和 `productMatch`。其中 `name` 表示按原名识别，`specified` 表示已有明确设置。旧卡按名称识别后无需重建，也不要为匹配而覆盖已有产品。确认需要给别名卡指定商业版时，用原 ID 和 `flowNodes/setWalletProfile`，按下方要求传入 `walletProduct: "sapphireBusiness"`、版本、授权与原因，提交后读回同一张卡复核。

- 先查 walletCards、accounts、flowNodes 和归档，核实卡名、卡种和是否已有记录。单独添加一张信用卡或借记卡用 flowNodes/create，填 name、cardType（credit card 为信用卡，debit card 为借记卡）、stage="off"、inLibrary=true、active=true 和 color。没有精确产品也能正常显示。用户明确要同时建资金账户时才用 accounts/create，期初未知要标记为未知。
- 指定已有卡片登记消费，查询 walletCards，确认唯一付款卡。按实际日期、分类、币种和金额预览 transactions/create，data 中用 type="expense"、amount（主币单位）、category、description、date 和 walletCardId（原卡 id）。若直接指定资产账户，用 assetAccountId。不得同时填写两者，不得丢掉用户指定的付款卡。
- 首次用独立卡记账会保留原卡并开通手动记账。仅加卡、询问、预估、查询及测试不应自动登记消费。无法区分同名卡或银行待确认卡时先核实。预览后核对原卡、金额、关联、重复提醒，按同一批次提交，回读 walletCards 当前 id、accountId 与 transactions.assetAccountId 一致。后续使用返回的当前 id，不再创建同名卡。按原批次核实重试，银行已有正式或暂记流水先核对来源。

### 从我的卡夹收起或恢复卡片

先查 capabilities，确认存在 walletCards 和 flowNodes/setLibraryArchived。用 `{"module":"walletCards"}` 查询可见卡片，`{"module":"walletCards","archived":true}` 只查已归档。结合 query、accountId 和卡片原 ID 区分同名卡。断连、余额未知或闲置均不构成关户依据。

仅对用户指定的卡片预览并提交 `{"module":"flowNodes","action":"setLibraryArchived","id":"account:example","data":{"archived":true}}`。恢复时传 false 并保留原 ID。核对前后 libraryArchived、零收支差额和批次回执，再按原 ID 查询 flowNodes。只从卡夹收起，不删除账户及交易。禁止用流程节点 archive、restore、移除、修改 active 或 inLibrary 替代。

### 银行账户与卡夹关联

银行新发现的借记卡、信用卡先在 flowNodes 显示 walletLinkPending=true。账户正常同步，卡夹暂不增加卡片。查询 walletCards 取得现有手动卡片原 ID 和 revision，结合本人明确指定的银行账户核实。不要仅凭同名、尾号或金额合并，不在卡名或卡种里添加号码。尾号只有用户在卡片详情里可以自行填写。

- 确认同一张卡后，单独预览 flowNodes/linkWalletAccount。id 填原独立卡片 ID，data 填 accountId（不带 account: 前缀）、expectedRevision、ownerConfirmed=true 和 reason。保留原卡面与全部福利资料。存在目标资料冲突时先核实，禁止清空资料重试。
- 本人确认是另一张卡才用 flowNodes/confirmWalletCard，id 填 account:<账户 ID>，data 只填 accountId、ownerConfirmed=true 和 reason。
- 核对金额变化均为零和原始 ID，再按同一预览提交。通过 result 的 targets[].linkedNodeId 和 walletCards 读回；重试沿用原批次。不要新建财务账户。

### 登记本人实际使用的卡夹专属优惠

先确认 `capabilities` 提供 `walletOfferUsage` 和 `flowNodes/recordOfferUse`。只有本人明确授权登记已经发生的消费才继续。仅询价、示例、假设、计划、网页条款、银行消费流水都不能当作已使用优惠或真实到账的证据。

1. 从 `walletCards` 确定唯一付款卡。查询 `{"module":"walletOfferUsage","nodeId":"account:example","query":"Cafe","date":"2025-01-04"}`。中英文商家名只作筛选，日期选择消费所属周期。核对原卡、唯一的已领优惠、有效期、`progress.rule` 和剩余额度。缺失规则不推断，未给渠道可登记。没有明确商家、卡、实际金额、日期或优惠不唯一时先核实。
2. 单笔独立操作 `{"module":"flowNodes","action":"recordOfferUse","id":"account:example","data":{"expectedRevision":7,"cardOfferId":"替换为该卡记录的完整 id","usedOn":"2025-01-04","spendCents":5000,"ownerConfirmed":true}}`。卡片的 `cardRevision` 填入 `expectedRevision`。消费金额是美元整数美分。只有本人确认了实际消费及对应优惠才能使用 `ownerConfirmed`。
3. 预览核对商家、消费日、金额、进度和 `moneyDelta` 均符合要求。账本收支差额必须为零。按原协议提交并核对 `result` 的 `targets[].offerUse`。按原卡、优惠 `id` 和原 `date` 查询读回。重试只用原批次，同日同额另一笔请本人核实。
4. `used` 是达标次数，`remainingUses` 是剩余次数，`qualifyingCents` 是累计未达标金额。`remainingPoints` 和 `remainingCents` 分别是积分和现金奖励剩余额度。`pending` 表示待核实到账笔数。估算不等于到账。不要自动新增收支、到账记录或代领。需要撤回时依次执行 `undo-preview` 与 `undo-commit`。

### 只读比较卡夹专属优惠

先在 `capabilities` 确认 `queryModules.walletCards.offerComparison`。例如本人要在 Walmart 门店消费 100 美元，使用 `query` 传入 `{"module":"walletCards","merchant":"Walmart","amountCents":10000,"channel":"store"}`。商家用卡夹中的名称，金额填整数美分，门店用 `store`，线上用 `online`，三项一起提供。可加 `date` 指定消费日期，默认本机当天。单独查看某卡已登记的优惠时用 `{"module":"walletCards","id":"卡片原 ID"}` 的 `offers`。其中 `rateBps` 为基点，100 表示 1%。

比较仅覆盖当前可用信用卡，按预计优惠排序。查看每张卡的 `offerMatches[0]`，只将 `eligible=true` 的 `savingsCents` 作为预计优惠，说明门槛和上限。同卡只取一项，不叠加。其他卡按 `reason` 提示领取、核实或不适用。无匹配只说明本机没有匹配记录。不能据此声称银行已返款、自动领取、更新使用状态或记账。需要核对时用相同条件加卡片原 ID 查询并核对 `revision`。

### 查询、登记和更正卡片权益

1. 从 capabilities 确认支持 `flowNodes/setBenefit`，再用 `{"module":"walletCards","id":"account:example","date":"2026-03-09"}` 查实际卡和使用日期。省略日期按本地当天。归档卡加 `archived:true`，已删除卡不能登记。按 `officialSources` 核对条款，从 `benefits` 复制目标的 `id`、`period`，核对 `kind`、`detail`、`limitCents`、`origin` 和已记录来源 `sources`。金额或状态缺失时保持未知。
2. 本人明确指定卡种和开卡日，先查原卡，已有卡用 `flowNodes/setWalletProfile`，例如 `{"walletProduct":"amex","opened":"2026-03-09","expectedRevision":0,"ownerConfirmed":true,"reason":"本人确认个人金卡型号和开卡日"}`。仅新增独立卡夹卡片时可用 `flowNodes/create` 提供 `name`、`stage`、`cardType`、`walletProduct`、`opened`。不要重复创建财务账户。
3. 本人确认某项本期累计抵扣时，提交形如 `{"module":"flowNodes","action":"setBenefit","id":"account:example","data":{"product":"amex","benefitId":"dining","date":"2026-03-09","period":"2026-03","expectedRevision":0,"amountCents":327,"ownerConfirmed":true,"reason":"本人确认本月累计抵扣 3.27 美元"}}`。金额按实际总额填写美分，状态类改用 `used:true` 或 `used:false`，本人要求清空时改用 `clear:true`。三种值互斥。不能自行假设本人确认。
4. 有独立银行抵扣凭证时，查询 `bank records-query`，用原键 `sourceKey` 或账本 `transactionId` 二选一，去掉 `ownerConfirmed`。日期按该卡账单入账日，金额填单笔美分。只核验已入账、同账户、有明确返还证据的记录。不同原键自动累加，同键避免重复。普通消费、仅同额同商户、待入账、跨卡、重连、已改或缺失记录不足以证明使用。出现冲突先停下，不要替用户用口述模式绕开，也不要创建流水。
5. `expectedRevision` 取目标卡记录内的整数 `revision`。每张卡每批一项，权益和资料各用独立批次。先核对 `preview` 的变动、零收支差额，再用 `baseRevision` 与 `planDigest` 提交。超时按原批次查 `result`，同一请求重试保持原 batchId 和内容。核对 `targets[].wallet`、`priorWallet`、`unchanged`，按原日期查询读回。撤回依原批次走 `undo-preview` 和 `undo-commit`，资料版本变化后不要覆盖。

### 维护每天使用的收款卡

查询 `accounts` 和 `flowNodes`，用账户 ID 识别同名卡，商户的 `outgoing` 表示已设置的去向，`disabledPayoutChannels` 是已停用的去向。对已有账户，向商户节点提交 `flowNodes/setPayoutChannel`，数据为 `{"channelId":"account:example-ally","enabled":true}`；现金支票等独立节点直接使用其节点 ID。将 `enabled` 改为 `false` 可停用这个商户的收款渠道，历史记录可查。

添加卡片前按卡名、产品和原 ID 核对现有 `accounts`、`walletCards`、`flowNodes` 及归档。需要记消费或账单时用 `accounts/create`，可带已确认的 `walletProduct`、`opened`，不要再建同一张卡夹卡。只有用户仅要展示时用 `flowNodes/create`。已有卡片每月账单日、每月还款日或 Uber 等级用 `flowNodes/setWalletProfile` 修改 `bill`、`due`、`uberTier`，先核对卡种、revision 并获取本人确认。

修改账单先看 `accounts` 的 `dueDate`、`remainingDueCents`、`billSource`、`debtCents`。用原 ID 执行 `accounts/update`，账单剩余应还与当前消费欠款独立，换期须核对还款日期和金额。银行来源优先，禁止覆盖银行值。更正手工消费请查原 `transactions` 记录并按原 ID 更新。账单设置及开卡活动的预览应显示无收支变化，确认后按原 ID 查询核对。

新卡可在同一批次中先 `accounts/create` 指定新 ID，再连接商户。信用卡的 openingBalanceCents 表示期初可用额度，单位为分。例，额度 $3,000 且期初全额可用，creditLimitCents 和 openingBalanceCents 均填 300000。仅知道总额度时不得推算可用额度。卡片尚无已核实期初余额或可用额度时填写 `openingBalanceKnown:false, openingBalanceCents:0` 并给出建档日期。遇到账单里的新账户，优先复用银行导入绑定的本地账户。核实当天实际渠道后，可用 `cardFlow/record` 录入同一商户的多笔分配；如果已经存在银行支出凭证，从 `flowActivity` 取得其 ID，每一分笔使用同一 `bankActivityId`，金额合计到分必须与原凭证一致。只增加渠道登记，不增加收益或支出。常规使用预览、提交和批次回执。

## 额外收益与兼职（1.0.13）

先从已授权的主账本读 `capabilities`。只对被选中的资料操作。使用 Windows 或 macOS 的助手入口，Luna 使用同版本的 `query`、`preview`、`apply` 和 `result`。金额为整数分，日期为当地 YYYY-MM-DD。平台、项目和财务收支有各自的 ID。

1. 先查平台。例如 `{"module":"rewardOffers","query":"示例平台"}`。核对名称、币种、是否归档和 ID。已登记的平台用原 ID。新增平台用 `rewardOffers/create`，传 bankName、productName、currency。开户活动的 activityType 为 one_time。其余用 long_term，另设 activityGroup 为 long_term（快速记收益）或 jobs（兼职）。将已有长期平台移入兼职只更新 activityGroup，保留旧收益和存取记录。
2. 收款账户先按 `accounts` 查询个人有效账户的 ID。如需核对银行，按 `bank status` 的 bindings 和 sourceAccounts 核实同一账户。平台的 payoutAccountId 可由具体项目覆盖。payoutKeyword 写银行摘要里有辨识度的实际名称。账户不明时留空，不凭金额代选。
3. “今天已经赚到 8 美元”用 `rewardEntries/create`，传 offerId、kind=earning、date、amountCents=800。不需要来源、二次提现或另建普通收入。仅平台余额或尚未到账的奖励不要录成 earning。查询历史按 `rewardEntries` 加 offerId。保留原有 deposit 和 withdrawal 历史，不计收益。
4. 兼职先查 `{"module":"rewardTasks","offerId":"平台ID"}`，按订单 reference、名称和实际交易确认是否已有记录。更新时传项目原 ID。到账前只录 expectedCents（未知用 null）和预计日期 payoutDate（可省略）。确认窗口可写 stages，日期待定用 timing=unknown，确定日期用 fixed 和 date，区间用 range、date、endDate。试用结束或返现确认都不是实收。已成交转售自动进入待到账，其他项目实际满足条件后才设 qualified=true。
5. 转售用 resale，面值 faceValueCents，实际买价 costCents，另付手续费 feeCents，预期售价 expectedCents。优惠已经抵扣买价时不再单算。购物返现用 cashback，原订单金额 purchaseCents 只作计算依据。订阅用 subscription，costCents 为单期实付成本，periods 为期数。未确认成本时不填 0。项目还支持 referral、other。
6. 单笔结算用 settlementMode=single。季度合并用 quarterly，同平台、同收款账户、同预计到账日且收款关键词相同的合格项目汇总核对。正式到账由原银行导入流程按绑定账户、方向、币种、关键词、日期窗口和精确金额关联。只认唯一证据，待入账或存在歧义时不代为确认。季度实收需与分摊合计相等。不同项目不可仅按金额相同合并。
7. 已明确到账可 `rewardTasks/update` 传 receivedOn 和 receivedCents（实际回款总额）。若有精确银行凭证，links 为完整分配列表，每项含 transactionId、role（payout 或 cost）、cents。季度打款拆给多个项目须在同一批次分摊。同一买入金额不能又作费用。实际购买流水可用 costAccountId、costKeyword、costDate 匹配。只关联核实属于项目的款项。
8. 查询原项目的 receivedOn、receivedCents、links、earningId 和 earningCents。收支流向和税表管理中心的收入只计到账净收益，按到账日归属月份和年度。已关联的回款及成本均不重复计入。原银行金额不变。净额为零不生成收益，成本未知先补资料。税表中心已有人工更正保留，按年度查 taxAnnual 的 amountCents、adjusted、changed。不要再创建第二笔财务收入或税表补录。
9. 纠错用项目原 ID 更新成本或手续费。已有独立手工收益只有在同平台、日期、净额和身份全部核实后才指定 entryId。需撤销无银行关联的手工到账时同时传 status=active、receivedOn=null、receivedCents=null。已关联普通流水时核实后用 links=[] 解除，原交易 ID 自动进入 excludedIds，防止误关联回来。只有直接绑定原始奖励来源的项目才用银行审核 unlink-existing-reward，核对该笔及整个季度分摊后再操作，保留银行原件。超时按相同 batchId 先查 result 和项目原 ID，成功不再投递。

以下是虚构示例。用实际查询得到的 ID 替换占位值。先 preview 核对新增项与旧记录，再按同一请求 apply，按回执中的项目 ID 读回。

```json
{"version":1,"batchId":"demo-job-001","operations":[{"module":"rewardTasks","action":"create","data":{"offerId":"PLATFORM_ID","title":"示例礼品卡","kind":"resale","reference":"demo-001","startedOn":"2026-01-03","faceValueCents":5000,"costCents":3600,"expectedCents":4100,"feeCents":100,"payoutDate":"2026-01-17"}}]}
```

若实际收到 4100 分，提交到账更新后应读回净收益 400 分。

```json
{"version":1,"batchId":"demo-job-paid-001","operations":[{"module":"rewardTasks","action":"update","id":"TASK_ID","data":{"receivedOn":"2026-01-17","receivedCents":4100}}]}
```

## 银行开户的分项奖励

用户说想做某银行开户奖励时，先查 `rewardOffers` 和已登记的 `rewardRules`。缺条件先问具体产品、活动原文或公开链接。仅登记活动时不建立账户、不推算到账、不写收支。本人明确已开户并给出实际开户日时，新增一次性活动可在 `rewardOffers/create` 的 data 附 `opening:{openedOn,ownerConfirmed:true,name?,promoRedeemedOn?}`。这会同时登记首个活动账户，按 offerId 读回即可。已有活动按原 ID 登记 `rewardAccounts` 和已实际发生的进度。

每期直存、借记消费、信用消费分别用 `ddAmountCents`、`cycleDebitCents`、`cycleCreditCents`。连续考核用 `rewardCycleCount` 和 `cycleBasis`，不与 `ddCount` 混用。`rewardDd.kind` 区分 `dd`、`debit`、`credit`。按实际日期及凭据录入，按账户读回 `periods`。合格交易目标用 `transactionGoal`，实际交易用 `qualifyingTransactions` 逐项追加或按原项 id 修改。重复资格和冷却规则用 `rewardRules`，仅在本人核实后填写人工结论。

先检查 capabilities。按原活动 ID 精确查询 rewardOffers，用 `{"module":"rewardAccounts","offerId":"原活动ID"}` 确认关联账户。多条或缺失时先核实。已有活动只用原 ID 更新，保留未改字段，不要重复建活动或账户。金额单位是分。

在 rewardOffers/update 同时提交分项条件和金额。rewardMode 选 separate。ddBonusCents 和 depositBonusCents 的合计是奖励上限。累计 DD 使用 ddAmountMode=total，ddAmountCents 为门槛，只有条款要求笔数时才填 ddCount。deadlineDays 从开户起算，ddTargetDays 是个人目标，不改变官方截止。存款用 depositGoalCents 和 depositDeadlineDays。按兑码日算选 depositDeadlineAnchor=redemption，按开户算选 opening。depositHoldBasis=funded 时从符合条件的资金达标日起算 depositHoldDays。depositRequiresDd=true 时两项可以并行，额外奖励资格还要求 DD 达标，无需等其到账。

在 rewardAccounts/update 按原账户 ID 填 promoRedeemedOn，仅填写实际兑用日期。日期不明时保留未知，不能填申请、收到优惠码或开户的日期代替。depositBalances 仅录入有依据的合格余额，每项含固定 id、date、amountCents，可附 note。按 ID 合并，每日一条。用 rewardDd 单列已确认的合格 DD。普通转账和账户总余额不能直接推定为合格金额。

查询账户的 componentProgress.dd 和 componentProgress.deposit。qualified 表示按已记证据计算的资格，receipt 是实际到账。按凭证分别提交 `{"componentReceipts":{"dd":{"date":"2026-08-31","cents":30000}}}` 或 `{"componentReceipts":{"deposit":{"date":"2026-11-25","cents":15000}}}`（合成示例）。不要同时提交合计到账字段或另建财务收入。已有凭证冲突时先核实，按原记录更正。每次预览后用原文件、baseRevision 和 planDigest 提交，再按原 ID 查询。重试必须沿用相同文件和 batchId。

## 既有 ALLY300 的首期规则

先查 capabilities 中的 `rewardOffers/update` 支持 cycleAnchor、`rewardAccounts` 查询含 ally300。按原活动 ID 核对 Ally Spending Account 的 ALLY300 条款、原账户和原 DD 凭证。先查询 rewardOffers.cycleAnchor，已启用时无需再次提交。若证据冲突，停止迁移并核实。其他 Ally 产品不能套用。

仅用单独批次提交一条 `{"module":"rewardOffers","action":"update","id":"原活动ID","data":{"cycleAnchor":"ally300_first_qualified_month"}}`。先 preview，核对仅该活动的规则和发放期限变化、账目差额为零，再用原文件、baseRevision 和 planDigest 提交。超时先查 result，重试保持原 batchId 和内容。已迁移时直接读回，不能重建活动、账户、入账明细或改写原证据。

按 offerId 查 rewardAccounts 的 ally300。anchorMonth 为空表示首期月份尚未确定，查看 firstDeadline 和当月合格金额 thisMonthCents，不跨月合计。达标后查看 periods 里每期的 metOn、payoutBy 和整体的 brokenIndex。otherConditionsPending 为 true 时还须核实其他条件。发放期限不代表已收到奖励。

按 accountId 查 rewardDd。确有合格直存实际入账凭证时，录入 kind="dd"、qualifiedDirectDeposit=true、实际日期、金额分值和说明证据的非空 sourceNote。已有记录按原 ID 更新。更改日期、金额或凭证时重新核实，证据失效则明确将 qualifiedDirectDeposit 改为 false。普通转账、试存、开户入金或奖励到账不能当作直存。未确认的记录不参与此活动达标计算。

## 指定银行暂记转正
银行预览不会投递文件。仅授权部分正式消费时，查 bank status 后按 bank-classification.md 的 settle-pending 逐笔核对，禁止直接补一笔普通支出。暂记的预计积分仅供显示。消费转正后按登记卡片规则自动计入估算，不手动重复添加。

## 积分与里程

逐笔登记已发生的积分兑换用 pointRedemptions。先 query pointAccounts 核实账户、单位与 points，再按 accountId 和 date 查询 pointRedemptions 避免重复。示例 {"module":"pointRedemptions","action":"create","data":{"accountId":"从 pointAccounts.id 取值","date":"实际兑换日","points":300,"expectedPoints":1200,"ownerConfirmed":true}}。仅本人已确认时填写 true，数量填正数，预计积分不能用于扣减。独立预览与提交，重试沿用同一 batchId，回查明细 delta=-300 及余额 900。误记用 undo-preview 和 undo-commit。无现金收支，不操作银行或会员平台，不用余额校准代替兑换。

## 信用卡申请与历史

年度税表 taxAnnual 按 date 所属自然年查询。amountCents 已合并自动来源和手动核对金额，禁止再加流水。仅补录本人确认、系统中没有的年度收入。已有同年同类来源请在税表管理中心核对原行。补录不创建流水，不计算应缴税。
先 query {"module":"taxAnnual","date":"2025-01-01"}，按实际纳税年度替换示例日期。只提交一条 create，不传 id。示例操作 {"module":"taxAnnual","action":"create","data":{"date":"2025-01-01","kind":"利息","name":"Example Bank","amountCents":1250,"currency":"USD","ownerConfirmed":true}}。金额为非负整数分，币种须匹配当前账本。kind 可选 银行奖励、工资、平台收入、利息、活动奖励、返现、其他收入。name 最多 90 字。
可选 form（待确认、W-2、1099-INT、1099-K、1099-NEC、1099-MISC、1099-DIV、其他、不适用）、status（已收到、未收到、待核对、不适用）、treatment（report、review、rebate）、note（最多 200 字）。禁止填写证件号、纳税识别号、银行账号。未填字段沿用界面补录默认值。预览确认收支变动为零后按授权提交。用 result 的 targets[0].id 和原 date 查询同一行，核对类别、金额、币种及 linked=false。工资及其他收入隐藏来源名，备注不回传。重试沿用原批次。
cardEligibility 按 date 试算申请和开卡奖励冷却期，记录缺失时保留待核实，不推断已获批。

申请规划每次只操作一条本人核实的本地记录。先查询防重。create 不填 id。update 填原 id 与 data.expectedDate 原记录日期。data.ownerConfirmed=true 须本人确认，preview 后按授权提交并按 result 的 id 回查。不会提交申请、向银行发起查询、生成交易或奖励。
cardPlans 填 name、date、status（plan 计划、pending 审批中、approved 获批、declined 拒绝），可加 bank。计划转申请须明确实际申请日期，审批结果日期 resultDate 可选。计划或获批不能推断已开卡。
cardInquiries 填 name、date、kind。credit 支持 bureau=Experian、Equifax、TransUnion 和 method=hard、soft、unknown。bank 支持 bureau=ChexSystems、Early Warning Services，不填 method。未知机构省略。
cardHistory 按 cardEligibility.id 准确选同一张信用卡，填 data.cardId、date 和 kind=apply/approve/decline/open/close/replace/upgrade/downgrade/product/limit/fee/refund/retention/upgradeAward/bonus。只在升降级或转换时填 product。金额 amount 按美元。修改时 id 用 cardHistory.id，kind 保持原值。实际开卡同步卡夹日期，关卡移入已关卡，保留原账户和欠款。不要改动或猜测 5/24 统计设置和资格。

## 每日简报

在 capabilities 确认存在 dailyClose 后，使用 query 查询。例如 `{"module":"dailyClose","date":"2026-12-11"}` 读取指定洛杉矶业务日的本机汇总。日期取记录对应日，checkedAt 表示汇总时间。open 为 true 时仍有未闭合时段。review 和 pending 是汇总时存量。local 仅代表本机生成，complete 才表示收到联网解读。只读结果不含解读正文、密钥、请求令牌或个人明细。无记录时不要把空缺当作零，也不要自行启用联网或补记交易。
