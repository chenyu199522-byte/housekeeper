# 添加卡片 / Add a card

卡片命令只在本地建立卡夹条目和对应的记账账户。它不会申请信用卡、连接银行、导入历史账单或领取优惠。

This command creates a local wallet entry and a linked ledger account. It does not apply for credit, link a bank, import statements or enroll in offers.

## 预览和保存 / Preview and save

在 Luna 包目录运行命令。首次使用先运行 `node luna.cjs init`。用 `status` 查看当前用户，把以下命令中的 `USER_ID` 换成该用户的 `userId`。每个新请求选一个独立的 `--source`。确认预览中的名称、卡种和具体版本后，使用相同参数加 `--apply`。

Run these commands from the Luna package directory. For a new profile, run `node luna.cjs init` first. Replace `USER_ID` with the current `userId` from `status`. Give each new request a unique source. Check the product and card type in the preview, then repeat the same command with `--apply`.

```sh
node luna.cjs status
node luna.cjs card add --user USER_ID --source request-001 --name "加一张大通蓝宝石 Preferred"
node luna.cjs card add --user USER_ID --source request-001 --name "加一张大通蓝宝石 Preferred" --apply
```

下列命令仅预览。These commands only preview changes.

```sh
node luna.cjs card add --user USER_ID --source request-002 --name "Add my American Express Gold Card"
node luna.cjs card add --user USER_ID --source request-003 --name "大通商业蓝宝石卡"
node luna.cjs card add --user USER_ID --source request-004 --name "Uber Pro Card"
node luna.cjs card add --user USER_ID --source request-005 --name "Example Credit Union" --type debit
```

## 识别和重试 / Matching and retries

- 新加个人运通金卡也可写 `Amex 金卡` 或 `运通 Gold`。只说“运通”或“金卡”时先确认产品。商业版和联名版保留完整名称，不套用个人版权益。旧版未关联产品的混写卡保持原样，遇到可能重复的卡先核对原卡和归档。

- 每次只提供一张卡的公开名称或简短指令。不要输入卡号、密码、验证码或账户资料。只说「蓝宝石」时，请说明 Preferred、个人 Reserve 或商业版。资料库没有收录的产品须明确卡种，可用 `--type credit` 或 `--type debit`，权益留空。
- 同一请求重试时保留相同的 `--source`，即使跨日也会沿用首次建账日期。已写入时返回 `applied: 0`。同一编号换成另一张卡，或换编号重复添加已登记的同款卡，都会被拒绝。先核对已有卡片和归档记录。
- Give one public product name or short request at a time. Keep card numbers, passwords, verification codes and account details out of the command. Specify which Sapphire variant you mean. For an unmatched product, specify `--type credit` or `--type debit`. Unverified rewards and benefits stay empty.
- Retry the same request with the original source. A successful replay returns `applied: 0` and preserves the original start date across days. A source cannot be reassigned to a different card. Check existing and archived cards if a new source would create a duplicate.

## 读回 / Readback

保存成功返回 `applied: 1`。Luna 从 `walletCards` 和 `accounts` 读回并核对关联。可核对 `card.id`、`card.accountId`、`card.type` 和 `card.product`。记账起日 `openingDate` 使用本地当天。实际开卡日 `opened`、余额、额度、账单日和个人奖励等级均等待补充。

A successful write returns `applied: 1`. Luna reads back the wallet card and account and checks the link. Inspect `card.id`, `card.accountId`, `card.type` and `card.product`. The first local bookkeeping date is `openingDate`. The actual opening date `opened`, balance, credit limit, statement date and personal rewards tier remain unknown.

`rewards`、`benefits` 和 `officialSources` 来自随包资料库。`verified` 是历史查证日期，`onlineLookup: false` 表示本次没有联网。奖励以发卡行适用条款为准。专属优惠另见 [OFFERS.md](OFFERS.md)。

The bundled catalog supplies `rewards`, `benefits` and `officialSources`. The `verified` date is historical. `onlineLookup: false` means Luna made no live lookup. Check current issuer terms before relying on the rewards. See [OFFERS.md](OFFERS.md) for targeted offers.
