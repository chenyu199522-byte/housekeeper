# Luna 账户与跨设备同步 · Accounts and sync

**只想让电脑显示 Dot 记录的资料？** 跳到 [从 Dot 接收](MIRROR.md)。下面的双向同步适合在多个设备都需要编辑时使用。

本版用同一套个人管家数据模型。Windows、Mac、Luna 各自保留本机资料和设置，交换加密变更。测试请先建三份空白资料。使用自己的私有共享目录，确保每台设备能读写同一个文件夹，并把同步文件下载到本机。设备间的文件传输由你选择的同步工具负责。Luna 没有内置 Google 登录、远程账户服务器或邮箱找回。

## 先确认范围

运行 `node luna.cjs sync scope` 只读查看三个范围和当前绑定。加上 `--scope journal` 等可单独查看。创建和加入时都必须明确选择相同的范围，没有默认选项。

- `finance` 只同步财务及工作收入，包括账户、流水、银行卡奖励、积分、税务、订阅和财务提醒等。
- `journal` 只同步日记和心情。
- `all` 同步以上两项和日程、提醒、打卡、图书、档案等其他支持的记录。

各范围包含防重复所需的回执。单独授权时，纯本域批次只保留编号、摘要、时间、计数、撤销标记及本域目标 ID 和操作，不传正文或撤销快照。跨域批次仅保留防重编号与摘要，在其他设备重试会拒绝再次写入。不要把日记内容写入交易备注等已选记录。设备设置、密钥和 Luna 通知回执不随普通账本传输。个人规则和通知分工需在 all 空间中另行明确授权。

每份本机资料只能绑定一个范围固定的空间。退出、重连或恢复都不能更改范围。要换范围，请另建空白资料和同步空间，核对后再迁移。旧版未分范围的空间升级后会暂停。请先更新所有设备，仍保存密钥时可用 `sync export-key` 单独保存，再以原凭证选择 `--scope all` 重新加入。旧空间的历史仍包含此前同步的全部记录。旧客户端无法加入新空间。

## 登录与配对

1. 在 Luna 运行 `node luna.cjs init`，记下本机 userId。登录资料和云盘密钥请由用户在受信任的本机终端输入，别发给聊天机器人。密码要求 12–128 个字符。账户名 3–80 个字符，支持字母、数字、汉字、@、点、加号、下划线、连字符。账号归一化后不区分大小写。
2. 本地单机可直接使用。需要登录保护时，运行 `node luna.cjs account register --user "$profile"`，通过标准输入传入 JSON，字段为 `account` 和 `password`。首次配对也会建立本机登录保护。使用 `account status` 查看状态，`account logout --user "$profile"` 退出，`account login --user "$profile"` 重新登录。登录状态跨命令保存，退出会阻止该 CLI 访问主库、备份和同步。登录不替代操作系统文件权限。能读取主机文件的管理员也能直接读取 SQLite，请单独保护主机。
3. 只在一台设备创建同步空间。桌面在“设置 → 自动备份与同步 → 跨设备同步”创建。Luna 可用下方示例。把首次返回的配对密钥安全存放在密码管理器。它与备份恢复密钥不同。
4. 其他设备使用各自的本机 userId，选择同一个共享目录，用同一账户、密码和配对密钥登录加入。三个凭证缺一不可。已绑定的资料不能改绑其他账户。退出前务必留存密钥。使用独立的设备数据目录，共享目录与本机资料目录不能相互包含。请勿对已经包含不同人资料的设备进行首次配对。
5. 第一台设备先同步，等文件夹传输完成后其他设备再同步，最后回到第一台核对。先检查记录、金额和时区，确认后再开启自动模式。同步是双向的。已配对设备的单方修改或删除会传到其他设备。

以下 Bash 示例所用的 `$profile` 是本机资料 ID，`$exchange` 是本机能访问的共享目录绝对路径。命令中的 JSON 请使用私密输入流。示例中的文件如需暂存，应设为仅本人可读，放在共享目录以外，完成后安全移除。

```bash
node luna.cjs sync scope --user "$profile" --scope finance
# 第一台，输入只含 account 和 password
node luna.cjs sync create --user "$profile" --scope finance --folder "$exchange" < account.json
# 其他设备，输入含 account、password、key
node luna.cjs sync join --user "$profile" --scope finance --folder "$exchange" < join.json
node luna.cjs sync status
node luna.cjs sync run --user "$profile"
node luna.cjs sync auto on --user "$profile"
node luna.cjs sync due --user "$profile"
node luna.cjs sync auto off --user "$profile"
node luna.cjs sync disable --user "$profile"
```

## 双向自动同步

每台设备独立选择是否开启自动同步，默认关闭。开启后，桌面运行时定期检查，重新聚焦或联网时补检查。Luna 成功写入后立即尝试，空闲时可让 Dot 或系统定时任务调用上面的 `sync due`，距上次成功 60 秒后可再次运行。关机、退出账户、未挂载目录或云电脑未被唤醒时无法运行。云盘传输需要额外时间，命令不会自动安装常驻服务或定时任务。

`sync disable` 停止同步并移除本机保存的配对密钥，保留账户绑定、已同步的本机资料和共享历史。停用前仍可通过 `sync export-key --user "$profile"` 查看密钥。重新加入须使用原账户与密钥。若其他人已取得凭证和目录权限，单机停用无法撤销他们的访问，请同时管理存储权限。

## 告诉 Dot 选哪本账

在同一同步账户和配对空间中，Windows、Mac、Luna 都可以收发。用户可用桌面控件，也可告诉 Dot “以后以 Windows 为主”。选择会随加密文件同步。初次配对、设备权限和自动同步各自独立，主账本不改变这些设置。每个空间初始可不指定主设备。单次指定去向无需改变长期偏好。

```bash
node luna.cjs sync primary --user "$profile"
# 本人明确要求 Windows 优先后，用刚读到的 priority.revision 代入 REV
node luna.cjs sync primary --user "$profile" --device windows --confirm --revision "$REV"
# 在对端读回并核实同一 accountId、spaceId、priority.deviceId 和 revision
node luna.cjs sync primary --user "$profile"
```

可指定 `windows`、`mac`、`luna`、`self`、`off` 或已配对的设备编号。同类设备多于一台时用具体编号。旧版设备请先升级并同步，待设备类型可见后再按名称切换。原有 `sync devices` 和 `sync priority` 仍可用。

在 Windows 已授权的桌面助手目录执行 `housekeeper.cmd primary --user ID`。用户指定切换时，可用 `housekeeper.cmd primary --user ID --device DEVICE_ID --space SPACE_ID --revision REV --confirm`。传入这台电脑自己的资料 ID，以及刚读回的目标设备编号、空间和偏好版本。Mac 使用其原生助手的相同参数。在任一端写入一次，等待同步后到其他端读回，避免同时下发多个切换请求。

如返回 paired=false、spaceId=local，桌面尚未配对。本人要求以这台电脑为主时可先用 `--device self --space local --revision REV --confirm` 保存本机偏好。该电脑首次创建双向空间时会沿用偏好，加入已有空间时遵循该空间的选择。设置本机优先不会开启传输或自动创建云端资料。

每次记账前读回主账本。route.execution 为 local 时在当前 Luna 办理，remote 时使用对应设备的原生入口，pause 时核对 reason。确认目标、授权范围及其主账本设置一致。设备离线、资料缺失或状态未知时，保留原请求、记账日期和稳定批次，恢复后先查原批次再重试。路由命令始终返回 recorded=false、online=null，不能替代目标端确认和记录读回。选择 off 时由用户指定本次记账位置。拒绝用空库覆盖已有资料。

## 冲突核对

- `deviceId` 是本机编号。`devices` 包括本机和已经从配对空间看到的设备编号，不代表在线状态。没有同步过记录的新设备可以在该设备上用 `self` 指定。主设备偏好保存在加密的 `.hkp` 文件中。其他设备须等目录实际送达后再执行 `sync devices` 核对。已配对设备共享访问密钥，主设备优先只是冲突偏好，不提供设备身份认证或远程访问撤销。请只配对信任的设备。
- 有共同来源的同一记录，仅书籍进度或排序、便签颜色或位置、清单颜色、日历分类图标或颜色等展示字段发生分歧时，采用指定设备的值。两份原始变更仍保留。同步回执 `preferred` 列明自动处理的键。关闭优先后，新分歧照常暂停。
- 不同版本涉及金额、班次、工资约定、正文、打卡、删除或其他关键事实时，指定设备只作为优先核对的候选。用户未确认之前请勿替用户执行解决命令。若 `priority.conflicts` 大于 0，说明多端分别更改主设备，先检查最新 `sync devices` 后由用户选择，再给 `sync priority` 追加 `--revision` 和刚读到的 `priority.revision`。主设备变更后请重新核对通知分工及个人规则授权。

```bash
node luna.cjs sync run --user "$profile"
node luna.cjs sync review --user "$profile"
# 只需查看某一项的正文时，在可信本机指定上一步返回的精确键
node luna.cjs sync review --user "$profile" --key "$key"
# 用户逐项核对并授权之后提交。输入文件含 reviewId 与 choices。
node luna.cjs sync resolve --user "$profile" --confirm < choices.json
```

`review` 默认只给候选版本摘要，含设备编号、是否本地一致、是否首选及删除标记。`--key` 可能展示整份工资档案等私密内容，请勿将原文发到公开聊天。输入形如 `{"reviewId":"本次核对编号","choices":[{"key":"第一项键","versionId":"选中的版本编号"},{"key":"第二项键","versionId":"另一设备的版本编号"}]}`。每项恰选一次。工作档案、积分等有关联的组合记录按返回的整体键确认，不能从组合内随意拼接金额或班次。所有选择一并提交。核对后若收到新变更或原冲突资料被修改，须重新同步和核对。确认后逐端检查记录和回执。没有明确选择时，请向用户问清楚。

## 合并与恢复

- 日程、打卡、提醒、日记、书籍、档案、财务流水、账户、积分、银行活动及工作数据都可以同步。按记录合并，积分等复杂关联表整体比较。同一习惯的并发编辑可能需要人工核对。密码库、桌面登录配置、AI 密钥、银行任务开关、界面布局、外部文件本体和本机备份目录不随同步迁移。不要在日记或备注中保存密钥。
- 各端均需更新至 test.8 或更新版本。同一配对空间内，各端从空白工作资料各自新建不同岗位，可以连同未收款的班次或经营记录一起合并。已有相同基线的各端，也可以新增不同岗位或分别给不同岗位报工、更正。原有档案、条款和到账关联必须保持一致。同一时薪岗位不同开班日的班次也可合并。按周计加班时，跨端更改同一工资周的工时要先核对，包括调薪前后的同一岗位。新岗位重名、编号冲突、同岗同日、版本来源不同、删除记录或新增班次交叉时也暂停核对。确认前不应用部分数据。
- 每个来源事件始终沿用同一批次编号及原参数，不要用新编号重试。历史回执会一起同步，撤销需要在原提交设备操作。不同 ID 的离线交易若账户、日期、方向、金额和说明完全一致会暂停核对。仅凭商家或相同金额不能识别所有重复消费。银行流水、人工记账使用不同编号或不同说明时请核对来源关联。
- 合并前先保存并验证本机快照。摘要不符、历史文件缺失、币种不符或存在冲突时，暂停接收，不按时间戳覆盖。共享目录中可能已写入本机变更。请勿删除、更名或编辑其中的变更文件。新设备首次加入仍应核对完整性，尤其是尚在传输的文件。
- 用 `sync status` 核对冲突条目，在有正确版本的设备检查原始记录。只有明确希望采用该设备的全部冲突版本时，使用 `sync resolve-local --user "$profile" --confirm`，或在桌面确认采用本机版本。再让其他端同步。若版本已改变，请重新核对。疑似重复流水、同一批次指向不同记录时，先在来源设备更正或撤销错误记录，不允许强行合并。
- 同步与灾难恢复分开管理。请看 [两份加密备份](BACKUP.md)。恢复旧资料应先在独立副本比对，避免把过期状态传播到其他设备。不要用旧数据库文件直接替换正在配对的主库。

## English

Preview the scope with `node luna.cjs sync scope` before pairing. Create and join both require the same explicit selection. Choose `--scope finance` for financial records and work income, `--scope journal` for diaries and moods, or `--scope all` to include both plus supported calendar entries, reminders, habits, books and archives. Device settings, secrets and Luna alert acknowledgements stay local. Notes within selected records are included.

Restricted spaces use minimal in-scope receipts for retry protection. Mixed batches retain only their batch identity and fingerprint, so retries on other devices are rejected. Use a separate local profile and a new space to change scope. Legacy spaces pause on upgrade. Update all clients, save the pairing key while still available, then rejoin with the original credentials and explicit `--scope all`. Earlier history remains in the old space. Legacy clients cannot join new spaces.

Read `sync primary --user ID` before recording. After an explicit request, run `sync primary --user ID --device windows --confirm --revision REV` with the current priority revision. Use `mac`, `luna`, `self`, a specific device ID, or `off` as needed. A platform must match exactly one device. The desktop selector and Dot share this encrypted preference. All devices can still send and receive. Concurrent preferences require a new decision with the latest revision.

The result gives a route only. For `remote`, verify account, space, target device and revision with the intended device and use its native assistant. For `local`, use this Luna profile. For `pause`, review the reason. If the destination is unavailable, keep the original request, date and stable batch pending. Check existing results before retrying. Only a target receipt and matching record readback establish successful posting. Membership alone proves neither current availability nor authority.

Use `housekeeper.cmd primary --user ID` on Windows or the equivalent Mac launcher. An authorized switch adds `--device DEVICE_ID --space SPACE_ID --revision REV --confirm`. Use the local profile ID, the exact target device ID, and the space and revision just read. Change the preference once and verify it on the other devices after delivery.

On an unpaired desktop, `--device self --space local --revision REV --confirm` saves a local preference only. It carries into a new two-way space created from that profile. Joining an existing space preserves the shared selection. No data transfer starts with this command.

Only narrow presentation differences with a common parent, such as book progress or note position, can automatically prefer that device. Money, work, user text and deletions require review. Run `sync review --user ID` for a summary. Add `--key KEY` to view that private record locally. Supply `reviewId` and one `{key,versionId}` for every item as a `choices` array via private JSON input to `sync resolve --user ID --confirm`. The selection can mix devices. Linked aggregates such as the work profile remain one decision. Stale choices, suspicious duplicates and incompatible source IDs must be reviewed again.

Update every device to test.8 or later. Within one paired space, devices starting with empty work profiles can independently create distinct jobs, including their first unsettled shifts or business entries. Devices sharing an existing baseline can also append distinct jobs or report and correct separate jobs. Existing definitions, pay terms and payment links must agree. Duplicate job names or conflicting identifiers require review. Independent shifts of one hourly job on separate days can merge. Changes to the same day or the same overtime week, schedule overlaps between devices, deletions or differing parents remain subject to review. No job is chosen by amount or date.

Sync is off by default. Choose a private shared folder outside each local data directory. The folder must be independently available on all devices. Create one space, save its pairing key privately and join from each other device with the same account, password and key. The local profile ID is device-specific. Authentication is verified locally, with no central identity provider or email recovery. A name alone cannot grant access. Use a unique password and trusted devices.

Use the commands above with a private JSON input stream. Registration and login use the fields `account` and `password`. Joining a space also takes `key`. Use `account logout --user "$profile"` to lock the CLI and `account login --user "$profile"` to reauthenticate. The local database is readable by a host administrator. Store the backup recovery key and the sync key separately.

See [Continuity](CONTINUITY.md) for separate opt-ins to share personal rules or hand off notification receipts in a full space. A restricted scope cannot use those options.

Run a manual round trip before enabling automatic checks on each device. Luna tries to sync after successful writes. Schedule `sync due` on idle hosts for one-minute checks. It cannot wake a sleeping computer by itself. Incoming merges pause on conflicting edits, missing dependencies or suspected duplicates. Resolve only after checking both versions. Stable source IDs are required for reliable replay protection. Sync does not copy passwords, device settings, local automation credentials or external attachments. File delivery does not confirm remote storage. Keep independent [encrypted backups](BACKUP.md).
