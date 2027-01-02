# Housekeeper Luna · 1.0.14 正式版

**Plaid JSON · Luna 1.0.14**　需要直接导入 Plaid 时，请使用文件名带 `Plaid` 的签名补丁包，手动切换程序并沿用原 `LUNA_HOME`，不要重新初始化。支持 [GET 与 SYNC 文件导入 / Offline import](BANK.md)。For Plaid, install the ZIP marked Plaid manually and keep the existing ledger path. The original ZIP and same-version update checks do not include this patch.

**额外收益**　按原平台查询 `rewardOffers` 和 `rewardTasks`。长期活动记实际收益，兼职按净额入账。查看[项目与到账操作手册](../desktop/docs/assistant-entry/housekeeper-records/SKILL.md)。

[通过 AI 或 CLI 更新 Luna / Update Luna with AI or CLI](UPDATE.md)

**两边都记过账？** 先做[首次财务对账](CUTOVER.md)。没有共享文件夹时，可手动[中转已加密的镜像](RELAY.md)。默认不传送。

**告诉 Dot 用哪本账**　双向配对后，告诉 Dot “以后以 Windows 为主”，或在 Windows、Mac 设置里选择主账本。三端共用[同一账户和同步空间的选择](SYNC.md)。设置主账本不改交易，也不会把其他设备改成只读。

**Already have records on both devices?** Review the [one-time finance intake](CUTOVER.md#english) before switching. [Transfer encrypted snapshots](RELAY.md#english) on demand if there is no shared folder.

Luna 让 Dot、脚本和其他已获授权的助手在没有桌面界面的电脑上记录资料。它复用个人管家桌面版的助手协议、预览、查询、提交和撤销逻辑。通常每条命令执行完即退出。只有手动运行的 `alerts watch` 会在前台持续扫描，退出后就停止。登记消费、转账或积分兑换只会改变本地记录，不能操作银行或会员账户。

**Linux x64 · Node.js 24.x**　[从 Windows 或 Mac 迁移](DESKTOP-IMPORT.md) · [加密备份](BACKUP.md)

解压后可直接用 Node.js 运行，无需 Electron 或 npm。请先用模拟资料体验。下载源码的用户请先看下方构建步骤。

## 交给 AI 助手部署

如果你使用 Dot、Moose 或其他助手，先确认它能在你授权的 Linux 环境中下载文件、执行命令并保存私有数据。把下面这段话复制给它即可。

> 请从 https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.14 下载 Luna ZIP 和 SHA256SUMS.txt，核对校验值后在独立目录解压，运行 `node luna.cjs guide` 和 `node desktop-import-acceptance.cjs`。如我打算从桌面迁入，请先读 DESKTOP-IMPORT.md，确认时区，只做试迁移。确认迁入前不要初始化目录、覆盖旧库、连接银行或开启上传和同步。

助手的权限和存储条件决定可以自动完成哪些步骤。无法确认数据会保留时，只做模拟体验。

## 给 Dot 或全新助手

请能运行本地命令的助手在解压目录执行 `node luna.cjs guide`，核对当前资料后读取个人规则。支持 Skill 的助手可加载同一份[中文操作规范](skills/housekeeper-luna/SKILL.md)。助手负责理解文字或语音转写，Luna 负责校验和执行。安装包不自动注册工具或接收语音。

第一次只需说明眼前要办的事。助手会核对当前资料、时区、币种和可用入口，集中问清缺少的必要信息。以后可以一次说几件事。

> 今天仓库上了八小时，Uber 跑了三小时半，行驶 42 英里，赚了 70。散步打卡。日记写“傍晚有风。”外卖金卡实扣 18.20，本月首次用金卡 Uber Cash 10。

已有工作、习惯和卡片时，助手分别记报工、平台日报、打卡、日记、实扣和月度权益。遇到重名只暂停相关项，重试沿用原编号，按回执补缺。可在解压目录运行 `node guide-acceptance.cjs`，用全新模拟资料复验这些操作和中断重试。脚本验证转换后的命令。

- 核对 `status` 后运行 `node luna.cjs guide --user "$profile"`。用户能随时改动、撤销[个人规则](PREFERENCES.md)，升级不需要改动随包文件。用 `profile set-zone --user ID --zone America/Los_Angeles` 可单独指定此资料的时区。提醒时区在提醒设置中单独选择。
- [加卡](CARDS.md)会匹配产品并核对原始来源编号。[专属优惠](OFFERS.md)可按商家查，渠道、分类都可留空。“这张券用了”可只登记已用，不写支出或到账。插件文件导入要核对目标和变更。
- [银行文件](BANK.md)支持 Finances 和 Plaid Transactions GET / SYNC 的美元交易 JSON。通过 `bank preview` 预览，核对账户与变动后再提交、查询。旧命令 `bank-preview` 仍只做内存预演。两种功能均不连接银行。
- [分段接单、主设备、规则同步和异机恢复](CONTINUITY.md)支持选择主设备、单独选择规则共享和提醒分工。旧客户端需要先升级。

## 第一次使用

**从桌面迁入？** 请直接按[迁移指南](DESKTOP-IMPORT.md)操作，跳过下方的 `init`。以下步骤用于从零新建资料。

在解压目录运行以下 Bash 示例。默认数据库保存在程序旁的 `data/ledger.sqlite`。也可以把 `LUNA_HOME` 指向自己的本机私有目录，方便更新程序。每台设备使用独立目录。工作数据库、操作前快照和手动生成的本机 SQLite 副本均为明文。写入后的两份自动备份为加密文件，请保护文件权限，避免把目录放进共享盘、网盘或 Git 仓库。

```bash
export LUNA_HOME="$HOME/.housekeeper-luna"
node luna.cjs init
node luna.cjs status
profile=$(node luna.cjs status | node -pe "JSON.parse(require('node:fs').readFileSync(0,'utf8')).userId")
node luna.cjs action task --user "$profile" --source task-001 --text '取干洗'
```

最后一行只预览。核对内容、资料编号和授权后，给原命令加 `--apply` 保存。相同指令重试须保留原始来源编号 `--source` 和参数。同一来源的内容冲突会被拒绝。遇到警告请检查预览，经确认后使用标准 `commit` 接口。

```bash
node luna.cjs action task --user "$profile" --source task-001 --text '取干洗' --apply
printf '%s' '{"query":{"module":"todos"}}' | node luna.cjs query --user "$profile"
node luna.cjs capabilities
```

首次 `init` 创建独立的空白用户，重复执行会核对已有资料。后续会话先用 `status` 确认目录、用户和时区。如果原资料突然找不到，请先检查 `LUNA_HOME`，避免在其他目录误建新库。日期以资料的时区为准，未设置时沿用运行环境时区。

## 工作和提醒

- [多份工作、班次与到账核对](PAYROLL.md)支持同一天登记多个时薪岗位、月薪、经营收支和平台日报。按岗位查工资，按工作日看明细。排班模板不代表出勤，预计应发和实际到账分开显示。
- [账单和提醒](ALERTS.md)默认关闭。先用 `alerts scan` 查看候选，授权后用 `alerts due` 或前台 `alerts watch` 取得待发记录。实际通知由调用方发送并回执。
- 更新所有参与薪资同步的客户端后再配对。旧版无法解读一笔到账关联多个班次。首次验收请用全新目录和模拟数据。

## 助手协议

见[动作与 JSON 示例](actions.md)。通过标准输入传入单个 JSON 对象，成功时标准输出为一行 JSON，失败时标准错误输出包含错误并返回非零退出码。读取或修改个人资料时，须通过 `--user` 或 JSON 的 `expectedUserId` 指定用户，二者同时提供时必须相符。敏感内容请走标准输入，避免留在终端历史。

| 命令 | 用法 |
| --- | --- |
| `status`、`capabilities` | 获取当前用户、修订号、时区、支持的模块及字段 |
| `query`、`read` | 单模块传入 `{"query":{"module":"todos"}}`。综合阅读用 `read --user <id>` |
| `preview` | 传入 `{"raw":{"version":1,"batchId":"唯一编号","operations":[...]}}`，核对记录和金额变化 |
| `commit` | 传入确认过的 `raw`、`baseRevision`、`planDigest`，资料变化后须重新预览 |
| `result` | 传入 `{"batchId":"原编号"}` 核对回执。省略编号查看上次操作 |
| `undo-preview`、`undo-commit` | 先传入 `{"undo":{"batchId":"原编号","reason":"原因"}}`，确认后附上撤销预览的 `baseRevision` 与 `planDigest` |

## 加密备份与只读恢复

保存资料后自动保留最近两份不同内容的加密备份。执行 `node luna.cjs secure-backup status` 检查备份。请妥善保管独立恢复密钥，密钥丢失无法从云盘找回。导出或交付到自选云盘请使用 [secure-backup](BACKUP.md)。

下方旧命令只用于手动创建明文的本机独立副本，不受自动保留两份的规则管理，不能放在共享目录。

```bash
node luna.cjs backup before --user "$profile"
node luna.cjs restore before checked --user "$profile"
node luna.cjs status --copy checked
printf '%s' '{"query":{"module":"todos"}}' | node luna.cjs query --copy checked --user "$profile"
```

快照和校验文件位于 `snapshots/`。恢复只创建新的 `restored/<名称>.sqlite` 只读副本，保留主库和已有副本。名称使用小写字母开头，后接小写字母、数字、下划线或连字符，最长 40 个字符。校验和用于识别损坏，不能证明备份来源可信。只恢复自己保管的文件。

## 可选设备同步

默认关闭。只让 Dot 记账、电脑跟着看时用[单向接收](MIRROR.md)。想说“同步到电脑”时才发送，就让 Dot 保持手动发送，电脑打开自动接收。也可以让 Dot 每次记完自动发送。两端都由你选择，电脑另有改动时先保留，等你决定。

需要双向同步时见[配对、冲突和停用说明](SYNC.md)。两台设备各自运行 `status` 核对本机用户。以下命令中的 `$exchange` 指向专用的交换文件夹，必须与本机数据库目录分开。

```bash
node luna.cjs sync status
node luna.cjs sync scope
# 以下示范仅财务。选择 journal 仅日记，或在确认全部范围后选 all。各端须一致。
# 首台设备使用私有输入流提供 account 和 password
node luna.cjs sync create --user "$profile" --folder "$exchange" --scope finance < account.json
# 另一台设备使用它自己的 profile。仅通过标准输入提供同一 account、password 和 key。
node luna.cjs sync join --user "$profile" --folder "$exchange" --scope finance < pairing.json
node luna.cjs sync run --user "$profile"
node luna.cjs sync primary --user "$profile"
node luna.cjs sync auto on --user "$profile"
node luna.cjs sync due
```

只在本人同意后创建或加入同步。请妥善保管密钥，切勿将含密钥的文件放进交换目录。开启双向自动模式后，成功写入立即尝试同步。空闲时需由 Dot 或调度器调用 `sync due`，距上次成功 60 秒后可再次运行。同步故障不回滚已提交的本机记录。

## 构建与验收

在仓库根目录使用桌面端锁定的构建依赖，输出目录应为空。仅使用现成分发包时，在解压目录直接运行下方测试脚本即可。验收使用临时目录中的合成数据。

```bash
npm ci --prefix desktop --ignore-scripts --no-audit --no-fund
node luna/build.cjs ../luna-package
cd ../luna-package
node acceptance.cjs
node core-acceptance.cjs
node sync-acceptance.cjs
node primary-acceptance.cjs
node backup-acceptance.cjs
node payroll-acceptance.cjs
node alerts-acceptance.cjs
node guide-acceptance.cjs
node cards-acceptance.cjs
node offer-acceptance.cjs
node bank-acceptance.cjs
node bank-file-acceptance.cjs
node plaid-acceptance.cjs
node continuity-acceptance.cjs
node handoff-acceptance.cjs
node clock-acceptance.cjs
node mirror-acceptance.cjs
```

使用与分享前请阅读包内 `LICENSE`、`LICENSE-KatanOS`、`NOTICE` 和第三方声明。

## English quick start

Download [Luna 1.0.14 and SHA256SUMS.txt](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.14). For [desktop migration](DESKTOP-IMPORT.md#english), skip `init`. Check the ZIP digest and run `node desktop-import-acceptance.cjs` in a private directory before importing. Use Node.js 24 on Linux x64.

For [two-way sync](SYNC.md), ask Dot to prefer Windows, Mac or Luna. The desktop selector and `sync primary --user ID` share the same setting in each paired space. All devices can contribute changes. With automatic sync on, Luna tries to sync after successful writes. A host can invoke `sync due` every minute when idle. [Receive from Dot](MIRROR.md) remains a separate, one-way option.

Luna runs the Housekeeper assistant protocol on Node.js 24 without a GUI. Start in a private local folder with synthetic data. For a blank profile only, run `node luna.cjs init` once, then `node luna.cjs status` to verify your profile and time zone. The examples above use Bash. Supply the local user ID, keep the same source ID when retrying, and review the preview before applying a change. See [actions](actions.md), [payroll](PAYROLL.md), [reminders](ALERTS.md) and [optional synchronization](SYNC.md). Update all participants before syncing payroll. Reminders are off by default. The caller must deliver pending items, deduplicate by notice ID and acknowledge delivery.

Read the built-in defaults with `node luna.cjs guide` and the current user’s own preferences with `guide --user ID`. The caller translates the user’s words into CLI requests. Offers can be listed or marked used without a channel or category. Choose the sync scope explicitly on each device.

The live ledger and manual SQLite snapshots are plaintext. Automatic backups are encrypted and retain two distinct versions. See [backup and recovery](BACKUP.md). Keep them outside shared folders. Recovery creates a separate read-only copy. See [continuity](CONTINUITY.md) for activation in an empty recovery home, device roles, timed sessions and multiple platform sessions. [Bank file import](BANK.md) is offline. Sync is opt-in. Automatic checks run after successful writes, or a scheduler can invoke `node luna.cjs sync due`. Recording a transaction or redemption does not submit it to an institution.
