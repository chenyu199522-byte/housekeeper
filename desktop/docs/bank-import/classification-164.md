# Housekeeper · 银行分类与历史纠正

公开版从 1.0.0 独立编号。迁移旧脚本时，先用 `bank status` 核实当前资料和所需能力，再为公开版命令设置 `--min-version 1.0.0`。遇到 `app_too_old` 时停止提交并核实目标安装、版本和能力，禁止自动降低或移除最低版本要求。

## 授权助手逐笔纠错 · 1.0.12

已获账本管理授权的助手可直接处理明确的日常账务、修改错误判断及撤销。已说清楚的业务事实沿用原指示。只有归属、资金性质或多笔关联仍有歧义时，才问能区分它们的那一项。授权仅在用户选定的资料内有效。仅向主账投递一次，离线先保留原请求。保留原始银行记录、正常写入备份、操作历史和防重复。单笔纠正不改变其他商家的默认规则。

### Windows 与 Mac 的实际步骤

下文 `bank` 前均加上本机助手入口。Windows 在 PowerShell 用 `& $hk`，Mac 用 `node "$hk"`。只在用户私有目录放 JSON，模板中的名称及摘要须用读回值替换。

1. 先运行 `bank status --min-version 1.0.12`，确认版本、选中的资料和能力。按下方拉取范围取完整原件，执行 `bank preview --user ID --file preview.json`。沿用已有的 `sourceFile`、账户绑定和规则。检查 `counts`、`details` 及 `projectedSettlement`。明确只改一笔时跳过全批投递。
2. 日常导入只投递同一完整原件一次，查原批次的 `bank result`、`ledgerStatus` 和 `settlement`。预览和排队只说明已检查或已送达。先读回有争议的来源，避免对已被自动转正的流水再次新增。只要账已存在就沿用原交易编号。
3. `bank records-query --user ID --file source-key.json` 的文件为 `{"filter":{"key":"精确来源键"}}`。分别查每笔，只接受唯一命中。从记录复制 `key`、`expectedFingerprint`、`accountId`（本地账户）、`amountCents`（正整数分）。查原文时在 filter 中加 `includeRaw:true`，原文仅在本机核对。指纹含原始信息，不要外发。
4. 用下表构造 `decisions`。执行 `bank review-preview --user ID --file review.json`。核对返回的 `changes` 与预计净变化。例子只把一笔个人消费改到实际业务日，金额仍按银行原始分值核对。

```json
{"decisions":[{"action":"edit-bank-entry","key":"SOURCE_KEY","expectedFingerprint":"EXACT_FINGERPRINT","expectedAccountId":"LOCAL_ACCOUNT_ID","expectedAmountCents":1530,"businessDate":"2026-05-03","reason":"收据显示消费发生在前一天"}]}
```

5. 复制同一份 JSON，顶层加入 `expectedRevision`（取预览的 `revision`）与 `planDigest`（原样复制返回值，如有），用 `bank review-commit --user ID --file commit.json` 提交。核对返回的备份凭据和变更，再按原键查 `state`、`transactionId`、`duplicateOf`、`duplicateHistory`、`receiptEdits` 以及 `query` 的 transactions 原行。超时或中断先查 `bank receipt`、原批次结果和原交易，未知时不要换新编号重记。版本、来源、分摊或原账有变化时重新读取并预览。重叠拉取预期新增为 0。

| 情况 | 操作及附加字段 | 核对结果 |
| --- | --- | --- |
| 同额却确实为不同交易 | `confirm-distinct`，加 `confirmedKind`（income 或 expense）、`category`、`projectId`，收入可加 `incomeType`。取当前资料的有效分类和项目 ID | 只处理无账、已正式过账、身份清楚的独立收支。原先另一笔保留 |
| 已知性质但银行标成转账等 | 先核对实际流向，符合逐笔核对条件时用 `apply` 加 `confirmedKind` 和分类、项目。已有工资或手工账优先关联，资金循环按已有 `ignore` 规则处理 | 不自动推断对端、税务性质或奖金资格 |
| 实际一笔出现两次 | `mark-duplicate` 的 key 为多余项，`counterpartKey` 和 `counterpartFingerprint` 取保留项。多余项已入账才附它的 `transactionId` | 同一来源账户、同方向、同额、独立正式来源。保留项须是完整已记的单笔账。多余项原文保留，最多撤下一条重复账 |
| 排除有误 | `undo-duplicate`，只用多余项的当前精确字段和理由 | 已入账的恢复原行和原编号，待核对的回到原状态。保留项不变 |
| 改日期、商家、分类、项目、金额或方向 | `edit-bank-entry`，按需加 `businessDate`、`description`、`category`、`projectId`、`ledgerCents`、`ledgerType`、`entryIncomeType`。改金额或方向同时明确分类和项目 | 只改个人账本，保留银行日期、原金额和方向。分摊、合并或已有复杂关联须先核对原关系 |
| 撤销逐笔编辑 | `undo-bank-edit` | 恢复最近一次仍有效的更正前状态。不会删除操作历史 |

同一原始账户中，银行明确给出唯一 `pending_transaction_id` 且前后证据一致时，软件沿用前身关系处理过账。未分类的收款仍需按已知业务性质记入。多重后继、跨账户、退款风险、已有冲突或仅金额相似时保留原账。检查 `pendingReplaced` 及实际账面净增，同一来源的暂记与正式金额只能计一次。

### 老版本分类恢复

原始 `personal_finance_category` 内的 primary、detailed、confidence_level 和同值扁平字段都可读取。保留银行原文，字段互相矛盾时按来源错误处理。桌面端首次符合条件的普通批次用上次导入前的自动备份核实既有处置、绑定、银行证据和原账。预览看 `counts.restoredProjections`，提交后查实际结果。恢复计数包含已入账状态及有证据的旧排除状态，不增加账本金额。出现 `projectionRepairUnavailable` 时缺少可靠旧备份，新导入仍可进行，无法证实的历史项继续待核对。实际已发生的金额、归属或身份变化不靠这项迁移解决。

## Desktop corrections

An authorized assistant can resolve distinct posted entries, exclude a proven duplicate, undo the exclusion and edit or undo ledger details. Query by exact source key, pin the local account, original cents and fingerprint, preview, commit with the returned revision and plan digest, then verify the ledger and both sources. A matching amount alone never proves a duplicate. Keep provider data private. The effective business date and ledger amount may differ from the original bank evidence. Reuse existing instructions for clear entries. Check ambiguous ownership or conflicting evidence with the owner.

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

### 信用卡账单与负余额

原生导入直接接收 `credit_statement`。银行给出的 `statement_balance`、`minimum_due` 和 `remaining_due` 独立保存为带符号的整数分。账单总额为正、最低还款额为负且未提供剩余应还时，账户仍可同步。保留原始字段，不把负值改成零，不推算剩余应还、已还清或收支。

- 同一账期省略金额字段时保留原观察值。显式 `null` 清除对应值，数字 `0` 代表银行明确报告为零。换期不继承上期金额。状态为 `null` 时按未知处理，原始数据仍保留。
- 若银行明确报告 `remaining_due` 为负，明细展示原值，汇总不生成负的还款义务，也不抵减其他来源的应还。仅有这类来源时，助手 `accounts` 返回 `billSource=bank`、`remainingDueCents=null`，`billNote` 说明银行原值为负。缺少剩余应还且没有其他有效依据时，来源为 `unknown`。
- 金额类型错误、超过两位小数、非有限数、金额溢出、负信用额度及相互矛盾的状态仍会报告错误。例如已结清却仍有正的剩余应还，或未结清却剩余应还为负。保留上次有效快照，后续有效抓取可更新原卡。
- 用现有 `preview` 检查 `counts.accountSync.issues`，或用 `accounts-preview` 检查快照。按正常流程导入后，用 `status` 的 `localAccounts[].bankSnapshots[].statement` 逐来源核对 `minimumDueCents`、`remainingDueCents` 和 `statementBalanceCents`。提交前不要补零、改符号或另建交易。

合成回归测试位于 `desktop/services/financeBankStatement.test.tsx`，覆盖助手和银行控制处理函数、导入提交、读回、重叠抓取、同批重放、无效后恢复及明细展开。测试使用隔离浏览器存储，模拟桌面备份与快照调用。

## 指定暂记转正

普通自动导入监听本机 bank-import/inbox。bank preview 仅读取原件，未投递时正式账不会变化。完整批次按既有流程投递后应查 bank result 的 ledgerStatus 和 settlement，再查询对应来源键、transactions 及 bankSpending 核对转正。若只授权指定流水，不要投递整个文件。

先用 bank status 核对 capabilities.pendingSettlement，使用完整原始导出在 bank preview 中确认 sourceStatus=posted、pendingReplaced=true、ledgerEffect=added。用 records-query 确认 pendingSourceKey 对应原暂记、卡片及方向。在本人已明确指定的范围内，用 bank review-preview 单独提交 sourceFile、userId 及 decisions。每项操作为 settle-pending，key 取正式来源键，pendingKey 取原暂记来源键，填写 expectedAccountId、expectedAmountCents、本人确认 ownerConfirmed=true 和 reason。每批最多 50 项。仅支持可自动对应的正式消费，不能用金额或商户相似度替代来源凭据。

核对 changes、counts 及账户后，原样附上 expectedRevision 和 planDigest 给 bank review-commit。仅选中流水和对应的暂记记录会改变，不覆盖其他来源或标记整批已处理。重复提交前先查原回执。银行消费入账后，积分按规则自动估算，禁止额外手工补一笔相同积分。

## 历史待核对界线

适用于既有和新启用的精确规则。以来源账户与交易编号为界，允许重复查询原日期区间。已经在待核对的来源即便命中精确规则，也不会因此自动新增、关联入卡或转为已处置。新来源继续正常处理。真实待入账按银行前身关联转正，缺少入账日期会单独记录尚未完成的关联。重连隔离、手改、删除、原有未命中路径仍有效。无需修改绑定日期或重新保存规则。

classification-status 的 compatibility.historical 为 retain-existing-review。规则预演和保存均报告 historicalHeld，导入回执 settlement.historicalHeld 统计本次保留数，逐条 historicalReview 给出前次观察时间、规则、版本及原建议。只可经下述选定来源流程补记。重投文件的本次效果为零，原始回执不变。


## 精确规则和原规则并行

| 证据 | rc.12 启用任一精确规则后 | rc.13 |
| --- | --- | --- |
| 已确认规则精确命中，保护通过 | 匹配该规则 | 匹配该规则 |
| 无关账户或商家，未命中精确规则 | 直接待核对 | 保留原分类路径，原规则无需迁移 |
| 规则冲突、身份隔离、手改、删除、缺少必要证据 | 保护或待核对 | 继续保护，禁止用旧规则绕过 |
| 银行仍在处理 | 仅保留来源 | 暂计可显示建议和原因，正式记账须再次校验 |

同日同额不能确认为同一笔。以来源账户、交易编号和可靠的待入账前身编号核实转正。records-query 返回来源状态和暂计证据。回执中 pendingReplaced 只统计本次转正。

## 只复核指定来源

1. 通过 bank records-query 取得本资料中已保存的准确 key。对已确认的普通商家支出，向 classification-status 传入 userId 和 sourceKey。确认 inspected 为正式支出。merchant-expense 要求指定已绑定 sourceAccountId 和 accountId，descriptionField 选 name 或 merchant_name，description 逐字复制对应银行原文，example 取 inspected.anchor，category 和 projectId 取有效目录。仅用于支出，不能凭同名推断其他账户、转账、退款或收入。
2. 按下面的步骤试跑并保存完整规则清单。保存不会处理历史账目。
3. 调用 `.\assistant\housekeeper.cmd bank classification-trial --file selected.json --min-version 1.0.0`。selected.json 形如 `{"userId":"<资料 ID>","sourceKeys":["<已保存的来源 key>"]}`。一次限 1 至 20 个唯一键，不接收替换原文或整批导出。counts.ready 表示可逐笔复核，existing 表示存在原账，conflict 表示仍待核对或受保护。试跑不改账。
4. 仅当有处理授权且已核实该笔时，将一条 ready 记录的原样 decision 放入 decisions 数组，携同 userId 发送 review-preview。核实金额和账户后，用同一输入加 expectedRevision 和 planDigest 发送 review-commit。提交前后校验凭证及规则，备份期间发生变化会拒绝。再用该 key 试跑应为 existing。其余来源留在原状态。

## 核对每批结果

scan 的 settlement 同时给出 actualAdded、updated、linked、duplicated、pendingReplaced 和 before/after/delta。review 是待核对总量，其原因按 identityHold、unclassified、insufficientEvidence、conflict、unspecified 分列。pending 为待银行确认，旧版本未记原因时保留 unspecified。complete 表示来源覆盖情况，closed 才表示该次已核清。重复文件返回 replayed 和本次新增 0，closed 为 null，原始回执不变。用 bank result 的 inventory 或 bank status 查看当前存量。preview 的 projectedSettlement 仅为预估。


## 在桌面试跑和启用

1. 在财务概览打开「更多筛选 → 自动导入 → 分类规则」。先在「账户与设置」核对银行来源与本地账户的绑定。首次打开规则版本为 v0，启用数为 0。
2. 选定绑定、用途、匹配字段、银行原文、账本分类及项目。按来源银行描述匹配时选择原始说明；银行提供的统一商户名可能缺少区分订阅所需的文字。对已核实的个别交易，选择具体来源记录。
3. 选择完整的 Finances 原始导出，点击「试跑草稿」。核对每条规则命中数、少量样例、预计新增、仅留来源和待核对原因。未选择文件时，页面只复查最近 200 条已保存的来源。选择文件试跑不会投递文件。
4. 确认试跑结果后保存。软件先验证完整备份，再保存规则版本。以后由同一原生银行导入入口处理新到达的批次。启用规则后，证据不足会进入待核对；既有手工分类、已记账、删除保护、身份隔离优先。银行原文和编号随来源保留。「导入记录」可展开查看具体行和处理结果。
5. 要停止新规则，点击「试跑全部停用」并保存；要恢复上次版本，选择「试跑撤回至 v…」并保存。全部停用后，仅沿用原先配置的银行导入规则。规则版本切换只写配置，已经生成的账目继续保留。需要暂停整个银行队列时，使用「账户与设置」的自动导入开关。

## Dot 和 Codex 的统一入口

在 Housekeeper.exe 所在目录使用相应版本自带的 `.\assistant\housekeeper.cmd bank`。以下为协议示例；用 `status` 取得当前资料编号，输入和回执文件留在本机。所有写入命令均针对已打开的目标资料。

```powershell
.\assistant\housekeeper.cmd bank classification-status --file profile.json --out rules.json
.\assistant\housekeeper.cmd bank classification-preview --file draft.json --out preview.json
.\assistant\housekeeper.cmd bank classification-commit --file confirmed.json --out saved.json
```

`profile.json` 只需 `userId`。状态回执含当前及上一版规则、可用预置、已有绑定与分类目录。创建新规则可从以下模板开始，用状态回执中的实际 ID 替换尖括号内容。下例展示一条规则；`replace` 需要提交完整清单，更新已有设置时先复制 `current.rules`。可用 `sourceFile` 指向完整 Finances JSON 只读试跑；不要使用验收清单。

```json
{
  "userId": "<当前资料 ID>",
  "change": {
    "action": "replace",
    "rules": [{
      "id": "x-weekly-cashback", "enabled": true, "preset": "x-cashback",
      "sourceAccountId": "<已确认的 X 银行来源 ID>", "accountId": "<绑定的本地卡 ID>",
      "description": "X Card Cashback Reward", "descriptionField": "name",
      "category": "<现有返现分类 ID>", "projectId": "<现有返现项目 ID>"
    }]
  }
}
```

将试跑输入完整复制到 `confirmed.json`，再从 `preview.json` 的 `result` 加入 `expectedRevision = revision` 和 `planDigest`。配置、试跑结果或来源变化时重新试跑。停用和撤回同样经过 preview、commit，将 `change` 分别设为 `{"action":"disable"}` 或 `{"action":"rollback"}`。切换后从 classification-status 读回版本。通过现有 `bank result` 按文件 SHA-256 查询本批真实回执，包括逐笔动作、关联、规则版本和异常原因。

逐笔规则可用 classification-status 的 `sourceKey` 获取 `inspected.anchor`。传 `sourceFile` 时在该文件中定位；省略时在已保存的银行记录中定位。使用已有来源键，不按金额、同名商户或日期拼猜。单笔锚只适用于该来源账户的原编号和指纹。

## 工资、转账和商家边界

| 来源 | 自动处理的依据 |
| --- | --- |
| X Money | 正式入账、描述精确且加州日期是周一才计指定周返现。利息单列。普通 Credit Transfer 需要对端证据。 |
| Uber Pro | 工资属于已有工作收入的入卡分配。按本人工作资料、卡、平台、入卡日和金额核对已有入卡记录，唯一匹配才关联。缺记录、同额多候选、卡或日期不清时保留待匹配。Reward 独立记录充电返现；充电扣款作为支出处理。 |
| Apple Cash、Current | 本人明确充值与返现分别处理。Current 推荐奖励使用明确奖励描述或具体已确认来源，其他来款待核对。 |
| Walmart | 柜台资金循环仅对证据充分且已绑定的记录适用。商户泛称和常见金额均不能决定资金性质。 |
| 本人互转、还信用卡、失败扣款退回 | 使用明确原始对端编号、方向、已绑定账户及金额一致性。未找到对应银行记录、有冲突或原扣款已计支时留待核对。 |
| 餐饮与订阅 | 已确认餐馆按账户和精确原文匹配；同店同价的独立来源分别入账。Google One 可归数字服务。泛 Apple 或 Tesla 需要更具体的证据。Tesla 车贷、充电、FSD、延保和玻璃保险分别处理。 |

## 演练已忽略支出的更正

以下案例全部使用合成资料。测试商户 Demo Supply 在 2030 年 4 月 9 日和 11 日分别产生两条已入账支出，金额为 7.35 和 19.62 美元。其余来源继续维持原处置。使用正式资料时，以获确认的原始证据和当前分类目录填写字段。

1. 用 `bank status` 确认资料及账户绑定。传给 `review-list` 的输入为 `{"userId":"<资料 ID>","state":"ignored","sourceAccountId":"<测试来源账户 ID>","from":"2030-04-09","to":"2030-04-11"}`。保存两项各自的 `key` 和 `expectedFingerprint`。
2. 为每一项填写对应的账号、分值、分类及确认依据。下面的占位符分别取自隔离测试资料。分值为整数分。

```json
{
  "userId": "<资料 ID>",
  "decisions": [
    {
      "action": "reopen-expense", "key": "<第一项来源键>",
      "expectedFingerprint": "<第一项指纹>",
      "expectedAccountId": "<测试账户 ID>", "expectedAmountCents": 735,
      "category": "<测试购物分类 ID>", "projectId": "<测试项目 ID>",
      "reason": "演练收据 A 和原流水已核对"
    },
    {
      "action": "reopen-expense", "key": "<第二项来源键>",
      "expectedFingerprint": "<第二项指纹>",
      "expectedAccountId": "<测试账户 ID>", "expectedAmountCents": 1962,
      "category": "<测试电子产品分类 ID>", "projectId": "<测试项目 ID>",
      "reason": "演练收据 B 和原流水已核对"
    }
  ]
}
```

3. 执行 `bank review-preview --file repair.json --out preview.json`。核对 `result.changes` 的原忽略原因、两条来源键、对应分值、分类，以及 `counts.added` 是否为 2。若命中既有账目、删除保护、重复嫌疑、重连、尚未入账或证据变化，整批拒绝。
4. 在同一输入中增加试跑返回的 `expectedRevision`（即 `result.revision`）和 `planDigest`，再执行 `bank review-commit --file repair-confirmed.json --out receipt.json`。核对备份、两条实际 transactionId 和回执，按原键读回。两项各绑定一笔支出，合计 26.97 美元。原忽略证据保存在 reopenedFrom。重复请求不会新增支出，其他来源保持原处置。

## 查单笔、改分类和撤回

以下命令均经 `.\assistant\housekeeper.cmd` 执行。传入的 JSON 指定当前 `userId`。先用 `capabilities` 查看可用的 bank 动作。对列表的日期使用 YYYY-MM-DD，金额以正整数分过滤，方向在返回的 direction 中。

| 命令 | 输入示例和结果 |
| --- | --- |
| `bank records-query --file search.json` | `{"userId":"<资料 ID>","filter":{"from":"2030-04-09","to":"2030-04-11","accountId":"<本地卡 ID>","merchant":"Demo Supply","bankStatus":"posted","state":"ignored","amountCents":735}}`。可按 limit/offset 分页。结果包含来源键、银行状态、处置原因和已关联账目。 |
| `bank records-query --file one.json` | 仅在需要原始凭证时传 `{"userId":"<资料 ID>","filter":{"key":"<精确来源键>","includeRaw":true}}`，返回单笔原文、指纹和更正历史。 |
| `bank weekly-deposits --file week.json` | `{"userId":"<资料 ID>","filter":{"week":"2026-12-07","platform":"uber","accountId":"<入卡账户 ID>","matched":false}}`。返回 entryId、日期、金额分、匹配状态及已关联来源。可用 date 查准确入卡日。 |

同一条独立的银行支出需要改分类时，用 `correct-expense-category`；撤回最近一次可逆更正时用 `undo-expense-correction`。两者都沿用上述 decisions、精确来源、账户、分值、指纹、原因及预览后提交的流程。更正类别需要有效的 category 和 projectId。撤回更正会恢复前一分类；撤回重开会取消由那次操作创建的唯一支出，并恢复原始忽略原因。发生人工修改、交叉关联、来源变化、身份隔离或缺少旧凭证时会拦截。每次用 records-query 按原键读回状态和账目。

`link-weekly-card` 沿用自动核对所需的证据，包括工资摘要、已指定的卡和唯一同日匹配。对于摘要笼统或跨日到账的旧入卡记录，可按下列步骤办理本人确认。

### 本人确认已有 Uber 工作入卡

1. 从 `.\assistant\housekeeper.cmd capabilities` 检查 `bank.confirmedWeeklyDeposit`。用 `bank weekly-deposits` 按工作日和平台查询，旧记录缺卡时省略账户筛选。已知工作记录 ID 时可传 `filter.entryId` 只读回该笔。用 `bank records-query` 定位银行流水，再按精确 `key` 读回原始指纹、绑定账户和金额分。出现同额候选时须核对具体的两个 ID。
2. 本人明确确认该笔银行入款就是指定的已有工作入卡后，构造单笔预览。以下均为占位符或合成数值。

```json
{
  "userId": "<资料 ID>",
  "decisions": [{
    "action": "confirm-weekly-card",
    "ownerConfirmed": true,
    "key": "<银行原始来源键>",
    "weeklyCardIncomeId": "<已有工作入卡 ID>",
    "expectedAccountId": "<确证的 Uber Pro 本地账户 ID>",
    "expectedFingerprint": "<按键查询所得的完整指纹>",
    "expectedAmountCents": 4532,
    "reason": "<本人核实这两条记录的依据>"
  }]
}
```

3. 使用 `bank review-preview --file plan.json --out preview.json`。核对 `result.changes[0]` 中的工作日 `workDate`、银行到账日 `postedDate`、原卡 `previousAccountId`、确认后的卡 `toAccountId` 与 `incomeDeltaCents`。允许到账日为工作日当天或之后三个自然日内，按加州日期比较。已选其他卡、金额不符、来源变动或占用时会拒绝。银行摘要 `Miscellaneous` 单独出现不会触发自动工资匹配。
4. 将同一份计划补上预览回执的 `result.revision`（提交字段 `expectedRevision`）和 `result.planDigest`，运行 `bank review-commit --file commit.json --out saved.json`。程序保留原入卡 ID 和工作日期，并关联确证的银行来源，缺卡时在同一事务补上卡。用 `bank receipt --id <回执 ID> --user <资料 ID>` 查原结果，再按银行键和工作日期分别读回。已有工资总额保持原值。
5. 撤销使用相同的两个 ID、账户、指纹和金额，把动作改为 `undo-confirm-weekly-card` 并写明撤销原因，重新预览和提交。还原原入卡的卡与来源，银行流水回到待核对。原卡为空会恢复为空。

计时用 `query` 查看 `timeUsageStatus` 或按日期查 `timeUsage`。普通写入口的 `timeUsage/record` 记录事实，`timeUsage/update` 只传需要更正的字段。若正在睡眠，只有出门时间时整批退回；有实际起床和出门时间时一批提交。写后核对 timeUsage 回执里的前后状态和时间。

## 查询原回执

- 命令返回 UUID。用 `bank receipt --id <命令UUID> --user <资料ID> --out receipt.json` 取回同一份持久回执。掌握命令原始摘要时可附加 `--digest <命令SHA256>`。尚在排队会返回 queued 或 processing。先查原编号，再决定是否重试。
- 用 `bank result --user <资料ID> --digest <银行文件SHA256>` 查询一批导入。文件摘要对应原始文件字节。识别 completed、needs_review、rejected、retryable 等状态，再核对实际新增、仅关联、规则排除和仍待处理的行。资料、来源或回执归属无法验证时，结果保留未知。
- 失败回执保留应用版本、错误码和具体原因。invalid_request 表示格式错误，app_too_old 表示客户端声明的最低版本较高，conflict 需要重查最新记录、重新预览，missing_evidence 需要补足指定事实。未及时应答时，客户端会区分可观测的本机应用状态与远端连通性；手机掉线和电脑休眠需在恢复连接后查原回执。

## rc.23 只读诊断与导入状态

先通过 `capabilities` 中的 `bank.reviewDiagnostics` 获取分组和筛选支持。以下查询均在当前资料下执行。

- `bank status` 返回 `run`。最近尝试、来源抓取和最近成功分别读 `lastAttemptAt`、`sourceFetchedAt` 和 `lastSuccessAt`。最近成功需要原文件摘要与当前资料作业回执吻合，可能仍有待核对。字段为空表示无法确认。
- `bank records-query` 的 `filter.state` 传 `formal_review` 只看正式待核对，传 `review` 还包括已忽略后凭证变化的冲突。银行待入账单独查 `pending`。统计不同状态时不要相加重复的记录。
- 用 `{"userId":"<资料 ID>","filter":{"state":"review","needsOwner":true,"limit":40}}` 只看需要本人判断的候选。也可传 `reviewGroup` 筛选分组。`reviewDiagnostics` 是分组筛选和分页前的汇总，筛选后的总条数见 `total`。按唯一原键查 `reviewDiagnostic` 的依据、解释来源和下一步。缺失的旧原因代码不会补写。只读清单不授权修改，仍需按原有逐笔预览和确认流程处理。
- 导入结果的 `uberDeposits` 以抓取时刻所在的加州工作周为准。区分已有周入卡数、已有匹配数与本批关联、保留、待核对和待银行确认。无法读取工作记录时，周存量为 null。原文件重投的本次效果为零，`inventoryAsOf` 指示存量来自原回执。跨日和歧义仍需核实两端原编号，不能按同额自动补工资。
