# 个人管家 · Housekeeper

[**English guide**](README.en.md) · [下载 / Downloads](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.14) · [桌面版 / Desktop](desktop/) · [Luna](luna/) · [插件 / Extension](extension/)

**把今天的事说一遍，交给 AI 助手分开记录。** 个人管家把收支、卡片福利、多份工作、日记和习惯放在一起。你可以直接用 Windows 或 Mac，也可以让有权限的 AI 助手在 Linux 上部署 Luna，通过对话记录，回到电脑看明细。

**Tell your AI assistant about your day in one message.** Housekeeper tracks spending, card benefits, income from multiple jobs, journal entries and habits. Use the Windows or Mac app on its own, or ask an authorized assistant to set up Luna on Linux and log entries through conversation.

## 1.0.14 · 横版卡面与收款日历 · Cards and payout calendars

在 Windows 和 Mac 上，卡夹采用完整横版卡面，选择收款账户时可以对照卡面、名称和尾号。额外收益的四个分类都能切换到日历，兼职页单列礼品卡转售占用的本金。Linux Luna 同步更新至 1.0.14。

On Windows and Mac, choose payout accounts by card image, name and last four digits. Switch any earnings category to calendar view and see capital tied up in gift card resales. Linux Luna also moves to 1.0.14.

[更新公告 / Release notes](docs/releases/v1.0.14.md)

## 额外收益 · Extra earnings

打开 **财务中心 → 额外收益**，一起看银行开户奖励、长期活动和兼职。示例中，4 笔待到账共 **\$460**，扣除两张礼品卡的 **\$115** 买入成本，预计净赚 **\$345**。点击图片可放大。

Open **Finance → Extra earnings** to see bank bonuses, recurring rewards and side gigs together. In this example, four payouts total **\$460**. The two gift cards cost **\$115**, leaving **\$345** in expected profit. Select a screenshot to enlarge it.

| 中文 · 全部活动 | English · All activities |
| --- | --- |
| [![全部活动按银行开户奖励、长期活动和兼职分组，右侧列出近期安排和最近收益](docs/images/extra-earnings.webp)](docs/images/extra-earnings.webp) | [![All activities grouped by type, with upcoming payouts and recent earnings](docs/images/extra-earnings-en.webp)](docs/images/extra-earnings-en.webp) |

[资金日历 / Funds calendar](#资金日历--funds-calendar) · [兼职 / Side gigs](#兼职--side-gigs) · [长期活动 / Recurring rewards](#长期活动--recurring-rewards) · [银行开户奖励 / Bank bonuses](#银行开户奖励--bank-bonuses) · [更新公告 / Release notes](docs/releases/v1.0.14.md)

## 下载 · Download 1.0.14

Windows 和 Mac 新增「设置 → 自动备份与同步 → 财务精简包」。可以导出加密的余额快照，或连同流水一起导出。仅资产包只供核对，含流水的包预览确认后才会合并。文件由你自行传递。详见[财务精简包说明](docs/finance-lite-v1.md)。

银行导入默认回看 7 天，漏天自动扩大范围。助手可逐笔纠正去重结果和账本内容，银行原始记录保留。详见[桌面操作手册](desktop/docs/bank-import/classification-164.md)和 [Luna 手册](luna/BANK.md)。

**从 1.0.7 至 1.0.12 升级**，在「设置 → 软件更新」检查新版。进入「设置 → 自动备份与同步 → 跨设备同步」，选定同一账号下的主账本。可以随时更换，[通过 Dot 切换](luna/SYNC.md)与桌面共用一项设置。未配对时可先选择「优先使用此设备」。

Housekeeper now suggests a daily bank import range, follows explicit bank posting references and lets authorized assistants correct a duplicate decision or edit ledger details. See the [desktop guide](desktop/docs/bank-import/classification-164.md) or [Luna guide](luna/BANK.md).

**On 1.0.7 through 1.0.12?** Open **Settings → Software update**. Pick your primary ledger in cross-device sync settings or ask Dot to switch the same [account preference](luna/SYNC.md). Before pairing, you can select **Prefer this device**.

**从 1.0.6 或更早版本升级**，先备份并手动安装一次 1.0.14。之后可在「设置 → 软件更新」查看新版、稍后安装、跳过版本或关闭自动更新。更新程序会验证 GitHub Releases 的 Ed25519 签名清单和下载文件的 SHA-256。Luna 请保留原 `LUNA_HOME`，按[命令行更新说明](luna/UPDATE.md)操作。

**Upgrading from 1.0.6 or earlier?** Back up and install 1.0.14 manually once. Then use **Settings → Software update** to check, defer installation, skip a version or disable automatic updates. The updater verifies the Ed25519 signature on the GitHub Releases manifest and the SHA-256 digest of each download. For Luna, keep the original `LUNA_HOME` and follow the [CLI guide](luna/UPDATE.md).

**电脑和 Luna 都有记录？** 先[只读对账](luna/CUTOVER.md)，确认保留哪些记录，再让电脑接收云端更新。没有共享文件夹时，可用已授权的私有通道[按次中转加密包](luna/RELAY.md)。只完成配对，文件还没有传过去。

**If both your computer and Luna have entries**, start with a [read-only comparison](luna/CUTOVER.md#english). Confirm what to retain before switching to one-way delivery. If you lack a shared folder, [transfer encrypted snapshots](luna/RELAY.md#english) on demand through an authorized private channel. Pairing alone does not deliver files.

| 平台 / Platform | 下载 / Download | 使用说明 / Getting started |
| --- | --- | --- |
| Windows x64 | [安装包 / Installer](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-Windows-x64.exe) | 预览模式提供模拟资料 · Try sample records in Demo mode |
| Mac · Apple 芯片 / Apple silicon | [arm64 DMG](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-macOS-arm64.dmg) | 拖到「应用程序」 · Drag into Applications |
| Mac · Intel | [x64 DMG](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-macOS-x64.dmg) | 在「关于本机」确认芯片 · Check About This Mac |
| Linux x64 · AI 助手 / AI assistant | [Luna ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-Luna-Linux-x64.zip) | Node.js 24 · [中文](luna/README.md) / [English](luna/README.md#english-quick-start) |
| Chrome · 可选 / Optional | [Card Offers 2.1.0.14](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Card-Offers-2.1.0.14.zip) | [加载解压后的插件 / Load unpacked](extension/README.md) |

[完整源码 / Source](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-source.zip) · [插件源码 / Extension source](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Card-Offers-2.1.0.14-source.zip) · [SHA-256](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/SHA256SUMS.txt) · [更新说明 / Release notes](docs/releases/v1.0.14.md)

桌面版支持简体中文和英文。Windows 安装包未签名，Mac 使用临时签名，尚无 Developer ID 签名和 Apple 公证。升级前请先备份并核对下载文件，保留系统安全设置。

The desktop app supports English and Simplified Chinese. Windows installers are unsigned. Mac builds use ad hoc signatures and lack Developer ID signing and Apple notarization. Back up first, verify downloads and keep system protections enabled.

## 一段话，三份工作 · Three jobs in one message

> 今天在仓库干了 3 小时，时薪 20 美元。便利店 3 小时，时薪 18 美元。晚上跑了 3 小时 Uber，约 60 英里，收入 90 美元，小费 15 美元。帮我给「工作满 8 小时」打卡，再记篇日记。
>
> I worked three hours at the warehouse at $20 an hour, then three at the corner store at $18 an hour. I drove for Uber for three hours, about 60 miles, and earned $90 with $15 in tips. Check off my eight-hour work goal and save a journal entry.

这次试用里，Dot 把三份工作分别记入 Luna 测试账本，合计 9 小时。它先按小费另计，暂记收入 $219，并提醒用户如果 $90 已含小费，合计应为 $204。助手另存了日记和打卡，等用户说清个人卡还是商务卡再加卡。

In this trial, Dot logged three jobs totaling nine hours in a separate Luna test ledger. The total was $219 if the $15 tip was extra, or $204 if it was already included in the $90. Dot saved the journal entry and habit check-in and asked which Platinum card to add.

[对话全文与英文翻译 / Read the English transcript](docs/dot-conversation.md) · [中文原图](docs/images/dot-conversation.png) · [English image](docs/images/dot-conversation-en.png)

<table>
  <tr><th width="61%">中文原图</th><th width="39%">English translation</th></tr>
  <tr>
    <td valign="top"><a href="docs/images/dot-conversation.png"><img src="docs/images/dot-conversation.png" alt="用一段话记三份工作、日记、习惯和用卡情况的中文对话"></a></td>
    <td valign="top"><a href="docs/images/dot-conversation-en.png"><img src="docs/images/dot-conversation-en.png" alt="English translation of the conversation with Dot about three jobs, a journal entry, a habit and a card benefit"></a></td>
  </tr>
</table>

英文图是原对话的精简译图。图中开户奖励仍在核对，未显示提醒已安排。<br>
The English image is a condensed translation. The bank bonuses were still under review when the chat ended. No reminder was confirmed.

## 界面展示 · Product tour

左侧中文，右侧英文。点击图片可放大。以下桌面图使用演示资料，部分示例名称和标签已翻译，实际界面措辞可能略有不同。<br>
Chinese on the left, English on the right. Select any image to enlarge it. The desktop views use sample data. Some names and labels were translated for this gallery. In-app wording may vary.

### 资金日历 · Funds calendar

在「全部活动」切到「日历」，点一天就能查看收款账户和预计利润。图中 5 月 14 日有一笔回款，16 日是订阅首扣，18 日要核对返现。预计金额不会提前计入收入。

Switch **All activities** to **Calendar** and pick a date to see the payout account and expected profit. A gift card payout is due May 14, a subscription starts billing May 16, and a cash back reward needs checking May 18. Scheduled payouts stay out of income until received.

| 中文 · 资金日历 | English · Funds calendar |
| --- | --- |
| [![5 月资金日历，选中 14 日查看礼品卡回款和收款账户](docs/images/earnings-calendar.webp)](docs/images/earnings-calendar.webp) | [![May calendar with the May 14 gift card payout and its destination account selected](docs/images/earnings-calendar-en.webp)](docs/images/earnings-calendar-en.webp) |

### 兼职 · Side gigs

礼品卡可以逐笔收款，购物返现可以按季度合并结算。图中 Brew 礼品卡买入 **\$75**，售出 **\$90**。到账后，收支流向和税表管理中心只计 **\$15** 净收益。银行回款能唯一匹配时自动关联，有歧义的留待核对。已关联的回款和成本不会重复计算。

Track individual gift card sales or group cash back into quarterly payouts. The Brew card cost **\$75** and sold for **\$90**. Once paid, only **\$15** counts as income in cash flow and annual tax records. Housekeeper automatically links a matching bank deposit when the match is unique. Ambiguous matches stay open for review. Linked deposits and costs are counted once.

| 中文 · 兼职 | English · Side gigs |
| --- | --- |
| [![展开礼品卡转售、季度返现和试用订阅，查看买入价、售出价和预计净利润](docs/images/side-projects.webp)](docs/images/side-projects.webp) | [![Expanded gift card sales, quarterly cash back and a trial subscription, with the resale margin shown](docs/images/side-projects-en.webp)](docs/images/side-projects-en.webp) |

### 长期活动 · Recurring rewards

推荐奖励或会员返现到手后，点平台旁的 **＋**，输入实收金额即可。图中正在登记今天收到的 **\$8**，无需再记一次提现。

When a referral bonus or reward arrives, select **＋** next to the platform and enter the amount received. Here, **\$8** goes straight into today’s earnings without a separate withdrawal entry.

| 中文 · 长期活动 | English · Recurring rewards |
| --- | --- |
| [![在平台旁点击加号，直接填写今天到账的 8 美元](docs/images/recurring-rewards.webp)](docs/images/recurring-rewards.webp) | [![Quick entry for an eight-dollar reward received today](docs/images/recurring-rewards-en.webp)](docs/images/recurring-rewards-en.webp) |

### 银行开户奖励 · Bank bonuses

展开开户奖励，逐期核对工资直存、借记卡消费和剩余条件。右侧显示已到账金额、持有期和收款账户。活动资格及条款以银行确认为准。

Expand a bonus to see direct deposits, debit card spending and remaining requirements for each period. The details show payouts received, the holding period and the payout account. Check eligibility and terms with the bank.

| 中文 · 银行开户奖励 | English · Bank bonuses |
| --- | --- |
| [![银行开户奖励分期进度和分笔到账核对](docs/images/bank-offers.webp)](docs/images/bank-offers.webp) | [![Bank bonus requirements by period and a partial payout under review](docs/images/bank-offers-en.webp)](docs/images/bank-offers-en.webp) |

### 我的卡夹 · Wallet

这个月还有多少账单要还？演示卡夹里有 10 个借记卡或钱包账户和 3 张信用卡。扣除欠款后还剩 $6,451.40，本期需要还款 $744.60。

How much is due this month? This demo wallet has ten debit or wallet accounts and three credit cards. The net balance is $6,451.40, with $744.60 due this period.

| 中文 · 我的卡夹 | English · Wallet |
| --- | --- |
| [![中文 · 我的卡夹](docs/images/wallet.png)](docs/images/wallet.png) | [![English · Wallet](docs/images/wallet-en.png)](docs/images/wallet-en.png) |

### 收支流向 · Cash flow

沿着绿色收入和红色支出看结余。单击带箭头的卡片展开分类，双击卡片查看每笔流水。预计奖励显示在消费旁。

Follow the green income and red expense lines to the net balance. Click a card with an arrow to expand categories. Double-click to see transactions and check the estimated rewards alongside spending.

| 中文 · 收支流向 | English · Cash flow |
| --- | --- |
| [![中文 · 收支流向](docs/images/cash-flow.png)](docs/images/cash-flow.png) | [![English · Cash flow](docs/images/cash-flow-en.png)](docs/images/cash-flow-en.png) |

### 信用卡福利 · Card benefits

每月 $10 的餐饮福利用了 $6.50，还能用 $3.50。消费奖励、卡片福利和专属优惠分别统计，方便对照年费。

A $10 monthly dining credit has $3.50 left after $6.50 in use. Compare confirmed savings against the annual fee and track rewards, credits and offers separately.

| 中文 · 信用卡福利 | English · Card benefits |
| --- | --- |
| [![中文 · 信用卡福利](docs/images/benefits.png)](docs/images/benefits.png) | [![English · Card benefits](docs/images/benefits-en.png)](docs/images/benefits-en.png) |

### 消费奖励 · Purchase rewards

输入一笔模拟消费，比较不同消费类别的积分倍率和预计奖励。

Try a purchase amount to compare earning rates and estimated rewards by category.

| 中文 · 消费奖励 | English · Purchase rewards |
| --- | --- |
| [![中文 · 消费奖励](docs/images/earn-rates.png)](docs/images/earn-rates.png) | [![English · Purchase rewards](docs/images/earn-rates-en.png)](docs/images/earn-rates-en.png) |

### 积分与里程 · Points and miles

分别记录银行积分、酒店积分和航空里程，也可以添加独立会员账户。

Track bank points, hotel points and airline miles, including standalone loyalty accounts.

| 中文 · 积分与里程 | English · Points and miles |
| --- | --- |
| [![中文 · 积分与里程](docs/images/points.png)](docs/images/points.png) | [![English · Points and miles](docs/images/points-en.png)](docs/images/points-en.png) |

### 支出明细与长期订阅 · Expenses and subscriptions

把已经扣款的支出和接下来要付的订阅分开看。

See which expenses have posted and which subscription payments are still ahead.

| 中文 · 支出明细与长期订阅 | English · Expenses and subscriptions |
| --- | --- |
| [![中文 · 支出明细与长期订阅](docs/images/expenses.png)](docs/images/expenses.png) | [![English · Expenses and subscriptions](docs/images/expenses-en.png)](docs/images/expenses-en.png) |

### 申请规划 · Card application planning

按开关卡历史和个人规则估算下次申请及获取开卡奖励的日期。

Use past opening and closing dates and your own rules to estimate when you might be eligible to apply again or receive a welcome bonus.

| 中文 · 申请规划 | English · Card application planning |
| --- | --- |
| [![中文 · 申请规划](docs/images/planner.png)](docs/images/planner.png) | [![English · Card application planning](docs/images/planner-en.png)](docs/images/planner-en.png) |

## 插件 · Card Offers for Chrome

在 Chrome 侧栏整理银行卡专属优惠，导出后在个人管家中选择对应卡片，核对预览再导入。部分美区页面支持 Chase、American Express、Bank of America、Citi、Wells Fargo 和 U.S. Bank。可用操作取决于银行页面。

Organize merchant offers in a Chrome side panel, export them and confirm the matching card in Housekeeper before importing. Supported U.S. pages include selected views from Chase, American Express, Bank of America, Citi, Wells Fargo and U.S. Bank. Actions vary by provider.

**插件 2.1.0.14 的操作界面为中文，右侧是英文说明译图。**<br>
**Card Offers 2.1.0.14 uses Chinese controls. The English panels are translations for reference.**

| 中文 · 商家优惠 | English translation · Merchant offers |
| --- | --- |
| [![中文 · 商家优惠](docs/images/card-offers.png)](docs/images/card-offers.png) | [![English translation · Merchant offers](docs/images/card-offers-en.png)](docs/images/card-offers-en.png) |

| 中文 · 领取中心 | English translation · Offer center |
| --- | --- |
| [![中文 · 领取中心](docs/images/card-offers-detail.png)](docs/images/card-offers-detail.png) | [![English translation · Offer center](docs/images/card-offers-detail-en.png)](docs/images/card-offers-detail-en.png) |

1. 在 Chrome 116 或更高版本的 `chrome://extensions` 开启开发者模式，加载含 `manifest.json` 的已解压目录。先点「演示」试用。<br>In Chrome 116 or later, enable Developer mode at `chrome://extensions`, choose **Load unpacked** and select the folder containing `manifest.json`. Try **演示** for sample data.
2. 自行登录银行并打开单卡优惠页。只整理现有优惠时选择「收录已领」。**「一键领取」会提交无法撤回的真实请求。**<br>Sign in to the bank yourself and open the offers for one card. Choose **收录已领** for existing offers. **一键领取 submits real activation requests that you cannot retract.**
3. 点「导出优惠」，打开「我的卡夹 → 对应卡片 → 专属优惠 → 导入优惠」，用文件或 JSON 预览、确认。更新时重新导入。<br>Choose **导出优惠**. In Wallet, open the card, go to Card offers and import the file or JSON. Review and confirm. Repeat to update.

[插件说明 / Extension guide](extension/README.md) · [守则 / Rules](extension/rules.html) · [隐私 / Privacy](extension/PRIVACY.md)

## 助手部署与迁移 · AI setup and migration

把下面任一段发给 Dot、Moose 或有命令执行权限的助手。Dot 已在 Debian 用模拟资料实测，Moose 尚未独立验证。定时提醒需要平台支持唤醒。Luna 不会自行登录银行或发起付款。

Send either request to Dot, Moose or another assistant with command access. Dot was tested on Debian with sample data. Moose has not been independently tested. Scheduled reminders require platform support. Luna does not sign in to banks or initiate payments.

> 请在你有权限操作的 Linux x64 电脑上部署个人管家 Luna。先检查 Node.js 24、命令执行权限和持久私有存储。从 https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.14 下载 Luna ZIP 和 SHA256SUMS.txt，核对后解压。运行 `node luna.cjs guide`，用独立模拟资料执行 `node guide-acceptance.cjs`。先问我要新建还是从桌面迁入。迁入时读 DESKTOP-IMPORT.md，在空目录先做离线预览，等我确认，不执行 init。新建时确认资料目录、时区和币种后再初始化并读回。先别开同步、外部备份或主动通知。

> Set up Housekeeper Luna on a Linux x64 computer you have permission to use. Check for Node.js 24, command access and private persistent storage. Get the Luna ZIP and SHA256SUMS.txt from https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.14 and verify the checksum before extracting. Run `node luna.cjs guide`, then `node guide-acceptance.cjs` with isolated sample data. Ask whether to start fresh or migrate. For migration, read DESKTOP-IMPORT.md, preview offline with an empty destination, skip `init` and wait for my confirmation. For a new profile, confirm my data directory, time zone and currency before initialization. Read back the result. Leave sync, external uploads and notifications off.

**已经在桌面记过账？** 从「设置 → 自动备份与同步 → 文件夹备份」导出当前用户的完整 JSON。按[迁移指南](luna/DESKTOP-IMPORT.md)预览，确认后迁入全新私有目录。不要先执行 `init`。在记新账前核对原记录、金额和备份。只更新桌面版可以跳过迁移。

**Already keeping records on desktop?** Export a full JSON backup for the current profile from Settings → Auto Backup & Sync → Folder backups. [Preview it offline](luna/DESKTOP-IMPORT.md#english) and confirm before importing into an empty private directory. Skip `init`. Check records, amounts and backups before adding entries. Desktop-only upgrades need no migration.

## 同步与备份 · Sync and backups

| 你想怎么用 | How it works |
| --- | --- |
| **只存在本机**　默认关闭同步，无需配对。 | **Local only**　Sync is off by default. No pairing is required. |
| **说了才同步**　在「设置 → 自动备份与同步 → 跨设备同步 → 从 Dot 接收」配对，只启用电脑端接收。每次要求助手发送，才会发一份所选范围的最新记录。 | **Send on request**　Pair under Settings → Auto Backup & Sync → Device sync → Receive from Dot. Enable automatic reception only. Ask the assistant to send the latest selected records when needed. |
| **每天发送一次财务记录**　在已配对的 Luna 单向财务发布端关闭每次写入后发送。由外部调度器在加州午夜调用 [`sync daily`](luna/DAILY.md)。离线后重试只补发最新一份。 | **Daily finance delivery**　Turn off per-entry sending on the paired one-way finance publisher. Schedule [`sync daily`](luna/DAILY.md) externally at California midnight. A retry after an outage sends only the latest snapshot. |
| **每次记录后发送**　另开 Luna 自动发送。电脑打开并解锁时检查更新。有本地修改先保留，等你核对。 | **Send after each entry**　Enable automatic sending on Luna too. An open, unlocked desktop checks for updates. Local changes pause replacement for review. |
| **多端编辑**　可选[每分钟检查双向同步](luna/SYNC.md)。 | **Edit on multiple devices**　Opt in to [two-way sync with one-minute desktop checks](luna/SYNC.md). |

[单向接收](luna/MIRROR.md)需要相同同步账号、配对密钥、范围和可用的私有传输通道。可选财务、日记或全部。请勿将运行中的数据库放到共享盘。使用同一个 AI 账号不会自动配对。使用[加密中转](luna/RELAY.md)时，需先在发送端执行 `push`、接收端执行 `pull`，再核对桌面账本。自动接收只检查本机文件夹，不会代为执行中转。

[One-way delivery](luna/MIRROR.md) requires a matching sync account, pairing key, scope and private transfer channel. Choose finance, journal or all supported data. Keep live databases out of the shared folder. Signing in to the same AI account does not pair devices. When using the [encrypted relay](luna/RELAY.md), send with `push` and fetch with `pull` before checking the desktop ledger. The automatic reception switch only checks the local folder. It does not run the relay.

切换前先用隔离资料验证无人值守传输、桌面读回和加密回执。保留现有备份和导入方式，验证通过后再切换。相同来源同时只运行一个银行导入任务。

Before switching, test unattended transfer, desktop readback and encrypted receipts with isolated data. Keep existing backups and the current importer in place until verified. Run only one importer per bank source.

Windows 和 Mac 可以互相恢复[桌面备份](docs/desktop.md)。整库恢复会替换目标资料，请先在空白环境核对。文件夹备份可选当前用户或全部资料，间隔 1–168 小时，保留 1–100 份。写入同步目录后请在云盘客户端确认送达。

Windows and Mac can [restore each other’s backups](docs/desktop.md). A full restore replaces the destination data. Verify a separate copy first. Back up one or all profiles every 1–168 hours and keep 1–100 copies. Confirm delivery in your cloud client.

[个人规则 / Personal rules](luna/PREFERENCES.md) · [加密备份与恢复 / Luna backup and recovery](luna/BACKUP.md)

## 作者与许可 · Credits and license

**YU** 负责开发与维护，**OpenAI Codex** 为 AI 联合作者。桌面版基于 Kevin Ricchiuto（Katania91）的 [KatanOS 1.0.9](https://github.com/Katania91/KatanOS/tree/b4baa77851d393690b8671cda9770de52329e2d8) 修改。项目独立维护，与所列银行及商家无隶属或背书关系。

本项目公开源码。YU 自有部分适用[非商业使用守则与许可](LICENSE)，允许个人自用、修改和免费分享。分享时需保留署名和声明，改版须标明来源与修改。禁止未经许可商用或冒充原创。个人试用、自用和非商业修改可使用任意 AI 工具，无需另行声明用途或申请许可。上游与第三方作品分别保留原许可。

**YU** develops and maintains Housekeeper with **OpenAI Codex** as AI co-author. The desktop app builds on [KatanOS 1.0.9](https://github.com/Katania91/KatanOS/tree/b4baa77851d393690b8671cda9770de52329e2d8) by Kevin Ricchiuto (Katania91). This independent project has no affiliation with or endorsement from the listed banks or merchants.

YU’s original contributions are source-available under the [YU Noncommercial Use Rules and License](LICENSE). You may use, modify and share them for free for noncommercial purposes. Keep attribution and notices, identify changes and do not misrepresent authorship. You may use any AI tool for personal trials, personal use or noncommercial modifications without a separate declaration or permission. Upstream and third-party works retain their own licenses.

[上游许可 / Upstream license](desktop/LICENSE-KatanOS) · [声明 / Notice](desktop/NOTICE) · [修改记录 / Changes](desktop/HOUSEKEEPER-CHANGES.txt) · [第三方声明 / Third-party notices](desktop/THIRD_PARTY_NOTICES.md) · [插件来源 / Extension credits](extension/NOTICE.md) · [FFmpeg & Opus source](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.0/Housekeeper-1.0.0-FFmpeg-source-Electron-39.8.10.zip)

## 支持开发 · Support development

喜欢个人管家，可以在 [Ko-fi](https://ko-fi.com/chenyu2027) 自愿支持 YU。所有功能均可免费使用。

You can [support YU on Ko-fi](https://ko-fi.com/chenyu2027). Sponsorship is optional. All features are free.

<a href="https://ko-fi.com/chenyu2027"><img src="desktop/assets/sponsor/ko-fi.webp" width="142" alt="YU’s Ko-fi QR code"></a>
