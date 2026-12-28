# 桌面完整备份迁入 Luna · Desktop migration

适用于包含 `desktop-import` 命令的 Luna 1.0.5 及兼容版本。Luna 1.0.4 没有此入口。旧版 Windows 2.4.29 和桌面 1.0.4 可直接导出。先保留电脑上的原件。Windows 和 Mac 都不用先加入双向同步。

## 给 Dot 的一句话

> 请在我的电脑本地，先对我指定的个人管家完整备份试迁移。告诉我是否通过、漏掉什么、是否有多份个人资料。已经有账本就保留原样。我确认导入后再在单独的空目录写入、逐项读回、恢复一份加密副本验证。不要逐笔重建或自动发送。先别打开银行、同步、通知和云盘。

## 第一步　准备一份私有备份

旧版的「自动备份与同步」叫「自动备份」。在原桌面点「设置 → 自动备份与同步 → 文件夹备份」。选择本机私有目录，按需选「当前用户」或「所有资料」。如有修改先保存，点「立即备份」。用备份历史中的新 JSON。无需打开自动备份。不要使用 `users.json`、`meta.json`、`ai-reading.json`、内部资料目录或正在使用的数据库。保存前提交编辑，迁移期间暂停两边新增记录。

支持带校验的格式 1、schema 2.0、档案 2、最大 256 MiB。文件必须是单独的本机普通文件。可使用桌面备份密码保护。不要在聊天、命令行参数、公开仓库或共享文件夹中放入明文备份、口令或密钥。向另一台机器传资料前先取得本人对目的地与范围的许可，使用可信的私有传输，确认对方可持久保存。含多份资料的备份在传输前应另行导出为「当前用户」。

## 第二步　在新目录试迁移和核对

在解压目录用 Node.js 24。下面是 Bash 示例。把路径、资料编号和时区换成自己的值。目标必须是新的绝对路径，**不要先 init**。电脑原目录和已有 Luna 账本都不能当作目标。命令回执仅在本人设备查看。程序不使用备份中的说明文本作为命令。

```bash
export LUNA_HOME="$HOME/private/housekeeper-import-01"
file="$HOME/private/desktop-backup.json"
zone=America/Los_Angeles
node luna.cjs desktop-import preview --file "$file" --zone "$zone"
```

预览在内存中试写 SQLite 并读回，不生成账本。选择 `profiles[].userId`，核对资料数、时区、币种、各类数量和 `omitted`。收入和支出以分汇总原流水，不另加内部转账、积分、司机日报或待核对的银行来源。使用顶层 `sha256`，它是文件字节摘要。多份资料要分别指定编号、分别迁入独立空目录。时区未指定时沿用运行环境。

```bash
profile='REPLACE_WITH_USER_ID'
digest='REPLACE_WITH_SHA256'
node luna.cjs desktop-import apply --user "$profile" --file "$file" --zone "$zone" --sha256 "$digest" --confirm
node luna.cjs desktop-import verify --user "$profile" --file "$file" --zone "$zone" --sha256 "$digest"
node luna.cjs status --user "$profile"
node luna.cjs secure-backup status --user "$profile"
```

有密码时，以上每次 `desktop-import` 需通过私有标准输入提供 JSON 对象，其唯一字段为 `password`。让本地密码管理器或受信任的本机程序提供。不要在助手对话里发送。打不开、证据不足或校验失败就保留原件，核对原因，不修改文件绕过校验。

- 第一次成功会返回 `written: 1`（一份资料）。已存在不同资料、文件变化、用户不匹配或重复来源均停止。原文件和同一目录重试为 `written: 0`。导入后记过新账会提示 `changedSinceImport`，原备份不会覆盖新账。请在继续记账前做 verify。
- 检查 `verified` 及各集合摘要。核对最近一笔消费、账户余额、积分、日记、习惯和工作。旧账行保留编号，待核对项目保持待核对。若 `backup.ok` 为假，保留迁入成果并单独重试加密备份。按 [备份说明](BACKUP.md) 单独保管恢复密钥并试恢复。不要在未验证前删除原资料。
- 保留可移植的业务数据和已嵌入的图片。外部文件仍需另行保存。旧保险库按原有加密记录保留，不提供解锁功能。桌面密码、锁、备份路径和设备附加设置不会启用，应用 API 密钥须另行设置。Luna 本机数据库是明文，请保护操作系统账号和磁盘。
- 一次性搬家与日常同步分开。核对完毕后才可在 Luna 创建[单向空间](MIRROR.md)。新部署时双方使用包含旧银行编号映射的兼容版本。遇到旧版接收端报编号冲突请暂停，别清账重试。两台设备应使用各自的私有目录，接收端先用空资料试验。通过本机核对不代表远端已收到。

## English

Use Node.js 24 and a private, sealed Windows or macOS backup. This command first appears in Luna 1.0.5. On older versions look for **Auto Backup**. Use **Settings → Auto Backup & Sync → Folder backups → Back up now**. Prefer **Current profile**. Keep the original. A live database or a folder of internal files is unsuitable. The file limit is 256 MiB. Use a new absolute `LUNA_HOME` without running init. The Bash commands above preview in memory, import one selected profile with explicit consent and verify it against the same file. Use the original user ID and file SHA-256. For protected files pass a JSON object containing only the password field via private stdin.

Compare counts, cents, per-collection digests and readbacks. Activation preserves ledger IDs and skips device credentials, local backup settings and platform extras. External file links remain links. Protect the plaintext local database. An exact retry writes zero and cannot roll back later changes. Check the encrypted backup separately and test recovery before retiring the old copy. Sync, bank jobs, cloud uploads and alerts remain off. Authorize private transfers separately. Local checks cannot confirm delivery to another device.
