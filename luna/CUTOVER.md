# 云端和电脑都有账，第一次怎么合并？

[English](#english) · [传送加密包](RELAY.md) · [日常单向接收](MIRROR.md)

**只在两边都已经记过账时使用。** 只有电脑有资料，请改用[整份迁移](DESKTOP-IMPORT.md)。只想升级桌面版，无需迁移、同步或配对。

这是一次性的财务对账。它不会发送日记，不会配置银行任务，也不会启动日常同步。预览按账户和银行原始来源匹配，核对暂记和正式入账、账户快照、转账、平台日报及关联收入。同一平台同一天的不同日报、来源不清的同名账户、疑似重复的还款或支出、两套不同的工资设置等会暂停。不会按数字编号或金额自动合并，也不会在遇到不确定时只写一半。

## 第一步，保留两份独立备份

暂停两端录入，在各自私有目录留一份可恢复的备份，分别核对原始交易和日报。电脑用「设置 → 自动备份与同步 → 文件夹备份」导出当前资料的完整 JSON。按 [DESKTOP-IMPORT.md](DESKTOP-IMPORT.md) 在电脑上的**全新 Luna 临时目录**完成 preview、apply 和 verify，保留原件。不要把 Windows 的正式账本或这份完整导出放到共享目录。

## 第二步，从电脑发出一次财务快照

只在上述临时副本使用一个新的单向发送空间，选择 finance，不启用自动发送。该空间仅用于首次对账。以下是 Bash 命令，需 Node 24。每次都要明确设置 LUNA_HOME。account.json 代表私有标准输入，含同一个同步账户及口令。含 key 的回执必须保存在本机受限目录，不发到聊天或中转目录。

```bash
umask 077
export LUNA_HOME="$windowsCopy"
node luna.cjs sync create --user "$windowsId" --mirror --scope finance --folder "$oneTime" < account.json > private-result.json
node luna.cjs sync run --user "$windowsId"
```

通过独立安全渠道传递一次性配对材料。下方 intake.json 只含 account、password 和本次的 key。两台机器可使用同一个专用私有共享目录，也可按 [RELAY.md](RELAY.md) 先 push 再 pull。核对两端的版本、摘要和文件来源。尚未收到最新快照就停止。不要用同一个目录或配对密钥做日常回传。

## 第三步，先只读，再确认

在云端选择已有 Luna 资料。用 account status 确认已注册并登录同一同步账户。未注册时先按 [SYNC.md](SYNC.md) 注册。若已配对，必须是另一个手动、财务范围的云端单向发送空间。禁止边合并边自动更新。

```bash
export LUNA_HOME="$cloudProfile"
node luna.cjs account status
node luna.cjs cutover preview --user "$cloudId" --folder "$received" < intake.json
```

核对 before（云端）、windows（电脑）、after（预计合并后）的流水笔数、支出和收入分值、日报数，以及 counts、byModule。流水总额是原始收支分类合计，不是账户余额。预览时 `written` 始终为 0。可合并时看 `wouldWrite` 预计修改多少项，提交后看 `written` 实际写入多少项。这两项都包含关联资料，不能当作消费笔数。若 canApply 为 false，保留两端并逐项查清。必要时在副本中更正，重新发送并重新预览。确认没有需要保留的删除或修改后，使用该次预览的 sha256。

```bash
node luna.cjs cutover apply --user "$cloudId" --folder "$received" --sha256 "$previewHash" --confirm < intake.json
node luna.cjs cutover verify --user "$cloudId" --folder "$received" < intake.json
```

预览变化需重新核对。成功后对同一份重复提交写入 0，后续新增记录不会被旧包回滚。还要独立查询 transactions、transfers 和 workIncome，核对来源、平台、金额、日期和关联记录，确认日记未变。两端数字编号碰巧相同或日报重新编号时，相关流水可能获得以 `cutover:` 开头的新编号。查看 `counts.remapped` 数量，按上述信息逐笔核对。已写新账时 verify 不会再声称与切换时完全一致。

## 第四步，改为云端发、电脑收

首次提交后检查 `backup.ok`。程序会尝试创建仅限本机的加密快照。若失败，请保持原件，核对备份配置后单独补备份，切勿重新记账。手动 `secure-backup run` 可能向已授权的备份目录交付文件。先从最新快照恢复到独立副本，再确认记录齐全。

以上命令都不会自动回传。按 [MIRROR.md](MIRROR.md) 在云端使用单独的正式发送空间，先手动发布。按需传送加密包。桌面端用干净的隔离资料先验证「从 Dot 接收 → 立即更新」。第一次接收若发现独有记录，保留原状、核对差异并取得明确同意后再替换。重启再接收一次，检查没有重复、没有误报冲突。没有配置可用传输时，本地发布成功不代表另一台设备收到。不要定时重跑 cutover。

## English

Check `backup.ok` after applying. The first successful intake attempts a local encrypted snapshot. If backup failed, keep both originals, check the backup settings and retry the backup only. A manual `secure-backup run` may also deliver to a previously authorized backup directory. Verify an independent restore before replacing local data.

Use this **once for finance only** if both devices have entries. Back up and verify both originals first. Leave live databases, exports and credentials out of shared storage. Import a sealed desktop export into a new private Luna copy on that computer. Use a separate manual finance publisher on the copy, as shown above. Transfer only its signed encrypted mirror using a dedicated private folder or the [relay](RELAY.md). Deliver the disposable pairing credentials separately. Check the generation and hash against the sender.

Sign in on the existing cloud profile with the same account. Run the preview above with the received mirror. Compare transaction counts, income and expense in cents, work days, bank changes and transfers. Stop on conflict. Different reports for one platform and day, uncertain duplicate payments, incompatible payroll settings and unverified account matches need human review. Confirm only the exact preview hash. Apply once, verify and query the results. A replay writes nothing. Later edits invalidate the original equality check.

A preview always reports `written: 0`. Compare the proposed `wouldWrite` with `written` after applying. Both include related records. Check `counts.remapped` for reassigned IDs. Numeric ID collisions and reassigned work reports can give transactions a new `cutover:` ID. Verify their source, platform, amount, date and links to the original events. Verify that the journal is unchanged.

For ongoing use create a different [one-way mirror](MIRROR.md), this time published by Luna. Test delivery to an isolated desktop first. Check entries after restart and on a second pull. Ask before replacing any local differences. No external provider, transfer schedule, bank automation or journal sharing is enabled by these commands.
