# Luna 加密备份 · Encrypted backups

`secure-backup` 保存整份 Luna 账本。成功录入、撤销或同步收到更新后，Luna 在本机生成加密快照。没有新内容时跳过生成，已有备份仍可重新交付到所选目录。Luna 按命令运行，没有常驻上传进程。

旧命令 `backup` 和 `restore` 用于**本机明文独立副本**。导出到外部介质或云盘请用 `secure-backup` 的 `.lunabak` 文件。不要把整个 `LUNA_HOME` 目录放进同步盘，其中包含明文主库、本地恢复副本和密钥。

本机数据库内另保留最近两次写入前的安全快照和最新状态镜像。只有下一次成功写入新的安全快照才轮换，单独的操作回执和手动备份不受轮换影响。

## 首次使用

以下是 Bash 示例。先查看并核对本机资料 ID。若启用了账户登录，请先登录。

```bash
node luna.cjs status
profile='这里替换成实际 userId'
node luna.cjs secure-backup run --user "$profile"
node luna.cjs secure-backup status --user "$profile"
```

`files` 从新到旧列出已验证文件的绝对路径和生成时间，保留最近两份内容不同的备份。若仅录入过一种状态，只有一份。保留历史版本前会核验新文件能否解密、数据库是否完整、资料归属和记录摘要是否一致。无法验证的文件不参与正常轮换，`unreadable` 会显示其数量。备份和另一个进程同时运行时可能需要等待。

**第一次备份后请单独保管恢复密钥和原资料 ID。** 在自己控制的私密终端执行下列命令，把输出 JSON 保存在离线安全介质或密码管理器里。请确保目标位置为私人目录，文件名尚未使用。不要发给助手、写进命令参数、公开日志或放进云盘备份文件夹。

```bash
umask 077
set -C
node luna.cjs secure-backup export-key --user "$profile" > "$HOME/luna-key-private.json"
```

`export-key` 是唯一返回明文密钥的命令。日常状态和自动备份结果不含密钥。Luna 把随机密钥存放在 `LUNA_HOME/secure-backup/recovery.key`，在 Unix 上权限为 0600，在 Windows 上请使用本人独享的账户目录。密钥不同于登入密码和跨设备配对密钥。若本机文件丢失但备份控制记录仍在，使用原先导出的 JSON 补回同一把密钥。

```bash
node luna.cjs secure-backup import-key --user "$profile" < "$HOME/luna-key-private.json"
node luna.cjs secure-backup run --user "$profile"
```

丢失密钥时不会自动换一把新密钥覆盖旧备份。没有任何一份原密钥就无法解密旧文件。若主库仍可用，请保留原资料并检查本机存储。收到 `backup.ok=false` 时，**已保存的业务操作不要再提交一次**。先用 `result` 或 `query` 核对记录，处理密钥、权限或空间问题后重跑 `secure-backup run`。

## 可选的云盘目录交付

默认关闭。先由用户通过云盘客户端或系统挂载专用目录，并确认账户和路径。路径必须已存在且与 Luna 的本地资料目录互不包含。示例中的路径需替换。

```bash
node luna.cjs secure-backup cloud on --folder "/mnt/my-drive/LunaBackup" --user "$profile"
node luna.cjs secure-backup status --user "$profile"
node luna.cjs secure-backup cloud off --user "$profile"
```

开启时交付已有的最近两份快照，以后成功备份时继续更新。每个选定目录下创建单独的随机 `Luna-…` 子目录。只写加密文件，只轮换本机有交付记录且内容通过核对的文件。停用保留原文件。目录丢失或身份变化会暂停交付，避免写到另一个挂载点。恢复原挂载后执行 `secure-backup run`，或选择新的独立目录重新开启。

**`cloud.delivered=true` 仅表示写入所选目录并回读成功。** Luna 没有连接云盘 API，`cloudVerified=false` 表示仍需到云盘客户端检查上传结果。云端版本历史、回收站与服务商保留策略独立于本地轮换。若 `cloud.delivered=false`，本机已验证备份仍然保留。

## 用备份恢复到独立副本

在原机或另一台装有 Luna 的电脑上，准备一份 `.lunabak`、原资料 ID 和单独保存的恢复 JSON。建议用新的私有 `LUNA_HOME`，无需先创建新主库。恢复不会创建或替换 `ledger.sqlite`，也不会将输入密钥保存到目标设备。

```bash
export LUNA_HOME="$HOME/luna-recovery"
profile='备份所属的原 userId'
node luna.cjs secure-backup restore --user "$profile" --copy review1 \
  --file "/mnt/private/luna-替换为备份文件名.lunabak" < "$HOME/luna-key-private.json"
node luna.cjs status --copy review1
echo '{"query":{"module":"todos"}}' | node luna.cjs query --copy review1 --user "$profile"
```

副本位于 `restored/review1.sqlite`。这是包含原资料的**本机明文数据库**，Luna 只允许以只读命令打开。已有同名副本不会被覆盖。日常核对后回到原库继续录入。若需换机，请先按 [换机恢复](CONTINUITY.md) 在空目录核对副本、再用 `secure-backup activate` 启用。新目录不要提前运行 `init`。本功能只处理完整 SQLite 数据，其他外部文件、同步配对目录与恢复密钥需另行妥善保管。

## Operations in English

For a replacement device, skip `init`. Check a restored copy in an empty home, then follow [activation](CONTINUITY.md) with the verified checksum. Sign in again and review local settings.

Run `secure-backup run` and save the original user ID with a separate offline copy of the JSON returned by `export-key`. The encrypted files use AES-256-GCM. Keep the private Luna directory out of the cloud. The older `backup` and `restore` commands create unencrypted local copies. A failed automatic backup does not undo a committed record. Retry the backup itself. Delivery verifies the selected local mount only. Check the cloud client separately. Encrypted restore reads the saved JSON on stdin and creates an independent read-only copy without replacing your live database.

## 隔离验收

在构建完成的 Luna 目录运行 `node backup-acceptance.cjs`。脚本使用临时模拟资料和本地模拟挂载目录，不会连接真实云盘。测试覆盖并发写入、两份轮换、重复录入、密钥丢失和补回、错误密钥、错误资料、文件损坏、挂载变化及跨目录恢复。
