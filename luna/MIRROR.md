# 从 Dot 接收 · Receive from Dot

**安装后默认不同步。** 如果只想在一台设备使用，无需配对。单向配对只建立连接，新配对的自动发送和自动接收默认都关闭。既有设置保留。

| 希望怎么使用 | Dot 自动发送 | 电脑自动接收 |
| --- | --- | --- |
| 我说“同步到电脑”时才更新 | 关。说一次就发送一次 | 开 |
| 每次记完都更新 | 开 | 开 |
| 发送和接收都由我决定 | 关。说“同步到电脑”才发 | 关。点「立即更新」才收 |

发送的是所选范围的最新版本，含之前已存的记录。关闭开关不会撤回已经发出的版本。电脑不会把本地账目传回 Dot。

**本地有改动时先保留。** 电脑保留当前记录，在所选范围内有本地差异时发一条加密的核对请求，不带本地账目内容。Dot 下次检查共享目录时能看到。想先留着就不批准。明确选择用云端覆盖后，电脑在下一次接收时保存操作前备份并更新。如果此间任一边又发生变化，旧同意无效。若需把某笔本地记录也留到云端，先告诉 Dot 具体内容，核对是否已经记过，再确认当前版本。

**银行设置另行保护。** 选择 `finance` 时，日记和习惯留在各自设备。电脑沿用本机银行导入和自动发现开关，还没有银行设置的设备首次接收时两个开关都关闭。若已配置的绑定（含明确清空的列表）、商家或奖励规则、上一版规则不一致，或绑定账户将被删除、停用或改变类型，接收会暂停。即使已同意覆盖账目，也需先分别核对两端的银行设置，再重试接收。不要靠删除本机设置、重复录入或同时启动两端导入来解决差异。

## 只在第一次设置

1. 在 Dot 的持久私有目录中部署 Luna。工作库留在本机私有目录，单独选一个两边都能读写、能传文件的私人共享文件夹。两台机器上的路径可以不同。安装软件、登录 ChatGPT 或能在浏览器看网盘都不会自动建立这个通道。
2. 确认范围。只要账本、工作和卡夹就选 `finance`。只要日记和心情选 `journal`。日记、财务、日程和习惯等都要再选 `all`。范围外内容及设备设置留在本机。需要两边都编辑时另见 [双向同步](SYNC.md)。本模式需要新版两端及专用空间，不从旧配对无提示切换。
3. 由云端创建，下方命令仅供部署者。Windows 或 Mac 的配套新版中，进入 **设置 → 自动备份与同步 → 跨设备同步 → 从 Dot 接收**，选择同一私有共享目录、同一范围，输入同步账号、口令和配对密钥。不同账号、错误密钥或错误范围会被拒绝。首次如果本机已有不同的记录，也会先让你决定。
4. 电脑开着、应用已解锁且自动接收打开时，大约每分钟检查一次。电脑关机不影响已部署的 Dot 记账，开机后打开应用、解锁，等共享文件到达即可一次接收最新版本。传输时间取决于共享目录。关闭自动接收后可手动更新。真正的跨机送达需要在对端检查。

## 给部署者和助手

```bash
node luna.cjs guide
node luna.cjs sync create --mirror --user "$profile" --folder "$exchange" --scope finance < account.json
node luna.cjs sync status --user "$profile"
```

沿用 [账户说明](SYNC.md) 的私有标准输入与凭据。账号 JSON 只有 account、password。配对输出中的 key 属于密钥，只交给本人，助手不要把返回值整段转发到聊天或日志。请在受信任环境保管密钥，避免把凭据文件放入共享目录。另一台 Luna 模拟接收端可用包含 account、password、key 的私有 JSON。

```bash
node luna.cjs sync join --mirror --user "$other" --folder "$exchange" --scope finance < pairing.json
node luna.cjs sync status --user "$other"
```

- 用户要求同步一次时用 `node luna.cjs sync run --user "$profile"`，该操作不改变开关。单向模式在创建端发送，在接收端取回。仅查本地状态用 `sync status`。不要用 `sync run` 轮询手动模式。
- 按用户选择在各端分别使用 `sync auto off` 或 `sync auto on`，都要带 --user 和资料 ID。首次配对明确加 `--automatic` 会立即尝试传输并开启以后的自动处理。只有创建端发出账本。自动模式下写完尝试发布。离线时本机记录仍在，恢复后重试同步，不要再记同一笔。Luna 是退出式程序，未运行时需要由外部任务调用。
- 检查 `role`、`generation`、`waiting`、`localReview` 和 `localReviews`。发布成功只能说明已写入交换目录。收到核对请求时，先询问对应设备的用户，数量代表底层差异项，不能说是几笔消费。标记为 approved 的请求正在等待电脑接收，不要重复提问。noticePending 代表核对提示还未发出。只有用户同意本次覆盖时，才用本次核对编号执行以下命令。未收到批准、版本过期、来源不明时，停止覆盖。
- 加密备份单独保留。只接收单向镜像不能用来恢复发布端密钥或替代完整备份。提醒和个人偏好由云端单独管理。请勿将密钥、API 设置和真实账单粘贴到聊天。

```bash
node luna.cjs sync accept --user "$profile" --review-id "$reviewId" --confirm
```

## English

The `finance` scope keeps journals and habits on their own devices. Bank import and automatic discovery switches stay local. Both start off on a receiver with no bank settings. A mismatch in existing account bindings (including an explicitly empty list), merchant or reward rules, or previous rules blocks receipt even after ledger replacement is approved. Removing, disabling or changing the type of a bound account also pauses receipt. Compare the bank settings on both devices before retrying. Keep just one bank importer active.

New pairings default to manual on both ends. For “send only when I ask”, leave automatic publishing off on Dot and switch **Receive automatically** on at the computer. A one-time `sync run` sends the latest selected scope without changing that preference. Only use `sync status` for a status check. Explicit `--automatic` at pairing requests an initial exchange as well as automatic updates.

Set up a private shared folder and a new mirror space on Luna. Pick the same scope and sign in with the same sync credentials and pairing key on each receiver. Only the creator publishes. On the desktop choose **Receive from Dot**. The unlocked app checks roughly once a minute while automatic reception is enabled. A folder handoff does not confirm delivery to another computer. A local edit pauses replacement and sends a review request without the record contents. Keep it paused or explicitly approve that revision. Never reuse approval for a different revision. A cloud assistant must run a check to see pending requests. No outbound service or scheduler is provisioned by these commands.
