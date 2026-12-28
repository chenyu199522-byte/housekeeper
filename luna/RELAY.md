# 跨机器传递签名镜像 · Signed mirror relay

**默认关闭，按次运行。** 已有可用的双端共享目录可直接使用 [MIRROR.md](MIRROR.md)。缺少共享挂载时，`relay.cjs` 可在本机镜像目录和用户已授权的专用中转目录之间传递签名镜像。它不安装服务、不配置账号、不访问账本、不代替最后的桌面接收和读回。两端都需要 Node 24 和同版本 Luna 工具。仅适用单向 v3 镜像。没有已授权的传输通道就停在本机。

## 一次手动发送与接收

1. 在云端和电脑各准备一个已存在、空白、私有的本机镜像目录，两边可以不同。另选一个双方都能访问的**独立空白**私人中转目录，每个空间专用一个。三个目录都不要选正式账本目录、完整备份目录、密钥所在目录或其他目录的上级。使用规范绝对路径，不使用符号链接。中转目录也可由用户手动搬运其中的 `.hko` 文件到另一端，不要搬运登录文件。
2. 先按 MIRROR.md 建立云端单向空间并核对范围。以下以已确认的 `finance` 为例，只传财务范围。更换范围须重新确认。首次有电脑独有数据时先预览差异、补齐并读回，在确认前保留两端的独立备份。
3. 通过可信的本机方式将同一个同步账号、口令和配对密钥交给各端。私有标准输入为单个 JSON 对象，字段为 `account`、`password`、`key`。推荐由密钥管理器通过管道传入。命令中的 `pairing.json` 仅代表受限权限的本机输入，必须远离所有共享目录和源码。不要把密钥发到聊天、环境变量、命令参数或日志。
4. 确认本次发送范围后，在发布端运行第一条命令。确认 `waiting` 为 false 且 `generation` 大于 0 后，再用第二条命令投递。首次发布时如果资料为空，请先停止。下方示例假设两端能访问同一私有中转目录，也可用后面的 rclone 方案。每台机器分别设置自己的 `LUNA_HOME`。下文的 `$cloudId` 和 `$pcId` 都是本端资料编号，不能填目录路径。

```bash
node luna.cjs sync run --user "$cloudId"
node relay.cjs push --folder "$cloudFolder" --remote "$privateHandoff" --scope finance < pairing.json
```

5. 在对端 `pull`，核对两边的 `generation` 与 `sha256`。Windows PowerShell 可用以下方式从私密文件提供标准输入，注意按账号字符选择 UTF-8。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Get-Content -LiteralPath $PairingFile -Raw -Encoding UTF8 |
  node relay.cjs pull --folder $LocalFolder --remote $PrivateHandoff --scope finance
```

6. Windows / Mac 桌面在**设置 → 自动备份与同步 → 跨设备同步 → 从 Dot 接收**选择 `$LocalFolder`（本机镜像目录），使用相同范围及凭据。首次加入后点立即更新；后续只需拉取、更新、读回。若是另一台 Luna，在完全隔离的资料先执行一次加入，然后使用 `sync run`。

```bash
node relay.cjs pull --folder "$pcFolder" --remote "$privateHandoff" --scope finance < pairing.json
node luna.cjs sync join --mirror --user "$pcId" --folder "$pcFolder" --scope finance < pairing.json
node luna.cjs sync run --user "$pcId"
```

## 将接收回执送回发布端

两端均升级到 1.0.8 后即可使用。仅拉取镜像还没有完成接收。接收端的应用成功处理当前版本且没有待核对的本地差异后，才会在本机镜像目录写入加密的 `.hkd` 回执。第一条命令在接收端运行，后两条在发布端运行。另有本地差异时，也需按下方步骤传递核对状态。

```bash
node relay.cjs receipt-push --folder "$pcFolder" --remote "$privateHandoff" --scope finance < pairing.json
node relay.cjs receipt-pull --folder "$cloudFolder" --remote "$privateHandoff" --scope finance < pairing.json
node luna.cjs sync receipts --user "$cloudId"
```

核对 `generation` 与发布版本是否相同，并在 `acknowledged` 中查找目标设备编号。回执只包含设备编号、版本及镜像内容摘要，和核对请求分开传输。回执命令不会上传电脑账目、授予覆盖权限或更新快照。发现 `receiptPending` 时，先检查接收端本机目录的可写性，恢复后重试接收。仅有旧版回执或仍有待核对项时，不应将该设备记为已收到新版。

## 可选的已授权 Google Drive

无需把网盘挂成盘符。使用受信任的 rclone 正式可执行文件和已单独配置好的 `drive` 类型 remote。双方都要能访问同一专用私有文件夹，并事先检查其访问权限。此工具不登录、不授权、不创建共享链接，不检查他人的访问权限。把上述 `--remote` 参数在各端替换为如下形式，`privateDrive` 是本机配置的别名，不能填链接、盘根目录、快捷方式或临时连接字符串。

```
--remote "privateDrive:Housekeeper/PrivateRelay" --rclone /usr/bin/rclone
--remote "privateDrive:Housekeeper/PrivateRelay" --rclone "C:\Tools\rclone.exe"
```

工具会查看 [remote 类型](https://rclone.org/commands/rclone_listremotes/)及[目录元数据](https://rclone.org/commands/rclone_lsjson/)，通过 [rcat](https://rclone.org/commands/rclone_rcat/) 上传随机临时名，读回核对后[提升为正式对象](https://rclone.org/commands/rclone_moveto/)并再次读回。只使用本机默认配置，不继承 `RCLONE_*` 覆盖，不提示登录。请注意网盘读回也消耗流量。本机镜像目录需要支持同目录硬链接和原子重命名。挂载的中转目录不支持硬链接时，仅对带摘要的不可变 `.hko` 文件使用独占复制，禁止覆盖。写完读回并校验，接收端也须完整验证后才可落地。中断后若出现摘要不符，先隔离损坏对象，核对原件后重新投递。**随包测试只运行离线替身，不能据此承诺真实 Drive 或跨机送达。**

## 异常、重试与隐私

- `sent` / `received` 只统计本次传输的签名快照，`markers` 统计本次传递的核对、批准或回执文件。重试相同版本为 0，`ledgerVerified:false` 表示仍须从目标应用核对笔数、金额、来源编号和版本。测时请分别记录云端发布完成、中转核验、电脑拉取成功、桌面同步检查和实际读回时间，并确认设备时钟一致。`elapsedMs` 仅指本次工具耗时。
- 发现本机独有变更，先保留并询问。需传核对请求时在电脑运行 `review-push`、云端运行 `review-pull`（参数与上方相同），传递加密的核对编号、设备编号、差异项数和版本。电脑上的记录内容不会随核对上传。
- **只查本机已有状态用 `sync status`。** 它不会刷新刚收到的核对请求。发布端 `sync run` 会刷新请求，有新内容时也会把新版本写入镜像目录。先确认用户允许本次发送，才能运行这一步。若版本变化，停止使用旧核对编号。经授权投递新版，电脑重新接收并发起核对。
- 只有用户明确同意替换对应设备的当前版本，才能按 [MIRROR.md](MIRROR.md) 批准，再依序 `push`、`pull`、桌面接收。电脑复核后再传一次核对状态供云端清除已完成的提示。
- 目录中只有密文帧和必要元数据。文件名暴露随机空间标识、版本、密文摘要、核对对象的匿名标识。镜像帧由四字节大端清单长度、加密配对清单和已签名加密快照组成，密钥单独提供。文件名中 SHA-256 覆盖整帧。版本追加，旧版本不会自动清理。需要用户单独规划中转容量和备份。相同版本出现不同内容、错账号、签名错误、版本倒退或目录混用都应暂停检查。
- 断网后对原目录重试原命令，不要重记。未完成的 `.hk-stage-*` 不参与接收。硬中断遗留 `.hk-relay.lock` 时先确认本机没有中转在运行，再仅移除该空锁目录。每个空间只有一个发布端，每个本地目录一次只运行一项中转。不要并发操作同一 Drive 目录。缺少云端最新版本时，首次接收者需要与发布者通过单独可信渠道核对回执。
- 隔离测试命令为 `node --test relay-test.cjs`。不访问现有配置、真实银行或云盘。

## English

Set `LUNA_HOME` to the local data directory on each endpoint. Use the local profile ID for `$cloudId` on the publisher and `$pcId` on a Luna receiver.

Run on demand with Node 24. Use **one private local mirror directory on each endpoint** and a separate, dedicated, user-authorized transport directory. For a preconfigured Google Drive remote, supply `--remote name:private/path --rclone /absolute/path/to/rclone` instead of a local transport path. Keep the JSON credentials (`account`, `password`, `key`) on each endpoint and pass them via private stdin. Never put pairing secrets in the relay. Select the same approved scope on both sides.

With permission to send the selected scope, run `sync run` on the publisher. Check that `waiting` is false and `generation` is positive before running `push`. At the receiver, `pull` and compare the generation and SHA-256, then join the local mirror once and run the app’s sync. Verify ledger entries inside the app. Repeat the original command after an outage. Local differences trigger a pause. To send the encrypted review only, run `review-push` on the computer and `review-pull` on the publisher.

Upgrade both ends to 1.0.8 before transferring receipts. After the receiver completes sync without pending local differences, run `receipt-push` there and `receipt-pull` on the publisher with the same relay options. Run `node luna.cjs sync receipts --user "$cloudId"` on the publisher. Check the current generation and the expected device ID in `acknowledged`. Each encrypted receipt contains the device ID, generation and snapshot digest. Receipt commands transfer no ledger entries and grant no replacement approval. If `receiptPending` appears, check that the receiver can write to its mirror folder and retry sync.

Use `sync status` for a read-only check of cached state. To refresh incoming reviews, obtain permission to publish first. Running `sync run` on the publisher may also write a new snapshot to the mirror folder. If the generation changes, discard the old review ID and have the receiver review the new generation after authorized delivery. Obtain explicit approval for the specific device and generation before replacing local entries. No schedule is created. Names disclose opaque space identifiers, object revisions and ciphertext hashes. Retained versions use storage. The included tests exercise synthetic profiles and a mock Drive transport only.
