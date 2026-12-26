# 个人管家 Housekeeper

[English](README.en.md) · [1.0.5 正式版](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.5) · [桌面源码](desktop/) · [Luna 源码](luna/) · [插件源码](extension/)

**说一遍今天做了什么，让你的 AI 助手分开记好。** Housekeeper 把收支、卡片福利、工作收入、日记和习惯放在一起。你可以直接用 Windows 或 Mac，也可以把无界面的 **Luna** 部署到 AI 助手能操作的 Linux 电脑上，平时用对话记录，需要时回到大屏看明细。

> 今天仓库干了 3 小时，便利店也干了 3 小时。晚上跑了 3 小时 Uber，挣了 70 美元，开了 42 英里。帮我给「工作满 8 小时」打卡，日记写「事情太多，有点累。」

设好工作和习惯后，助手可以分别登记两份时薪、Uber 收入和里程，完成一次打卡，并把原话写进日记。预计工资和实际到账分开算。第一次缺少时薪就问时薪，两张卡都有同一张优惠券就问用了哪张。你可以随时调整[个人规则](luna/PREFERENCES.md)。

## 下载 1.0.5

**已经在电脑上记过账？** 在 Windows 或 Mac 的「设置 → 自动备份 → 文件夹备份」导出「当前用户」的完整 JSON。按[迁移指南](luna/DESKTOP-IMPORT.md)先预览，确认后迁入空目录，记新账前核对笔数和金额。仅升级桌面版可跳过此步骤。

| 用在哪里 | 下载 | 第一次使用 |
| --- | --- | --- |
| Windows x64 | [安装包 EXE](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/Housekeeper-1.0.5-Windows-x64.exe) | 打开侧栏「预览模式」，用模拟资料试一遍 |
| Mac · Apple 芯片 | [arm64 安装包 DMG](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/Housekeeper-1.0.5-macOS-arm64.dmg) | 苹果菜单 → 关于本机，确认芯片后拖入「应用程序」 |
| Mac · Intel | [x64 安装包 DMG](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/Housekeeper-1.0.5-macOS-x64.dmg) | 同上 |
| Linux x64 · AI 助手 | [Luna ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/Housekeeper-1.0.5-Luna-Linux-x64.zip) | 需要 Node.js 24 和命令执行权限，[使用指南](luna/README.md) |
| Chrome · 可选 | [Card Offers 1.2.7](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/Card-Offers-1.2.7.zip) | 解压后[加载扩展程序](extension/README.md) |

[完整源码](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/Housekeeper-1.0.5-source.zip) · [插件独立源码](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/Card-Offers-1.2.7-source.zip) · [SHA-256 校验清单](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.5/SHA256SUMS.txt) · [更新说明](docs/releases/v1.0.5.md)

桌面版支持简体中文和英文。Windows 安装包未签名。Mac 使用临时签名，尚无 Developer ID 签名和 Apple 公证，系统可能阻止打开。请核对下载来源与校验值，保留系统安全设置。

## 让 AI 助手帮你部署

使用 Dot、Moose 或其他 AI 助手时，可以直接把这段话发给它。

> 请在你有权限操作的 Linux x64 电脑上部署个人管家 Luna。先检查 Node.js 24、命令执行权限和持久私有存储。从 https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.5 下载 Luna ZIP 和 SHA256SUMS.txt，核对后解压。运行 `node luna.cjs guide`，用独立模拟资料执行 `node guide-acceptance.cjs`。先问我要新建还是从桌面迁入。迁入时读 DESKTOP-IMPORT.md，在空目录先做离线预览，等我确认，不执行 init。新建时确认资料目录、时区和币种后再初始化并读回。先别开同步、外部备份或主动通知。

助手可以代办下载、校验、初始化和日常记录。定时提醒需要平台能按时唤醒助手。**Dot 已在 Debian 上用模拟资料实测。Moose 尚未独立验证。** 具体能自动完成哪些步骤取决于平台权限。Luna 不会自行登录银行或发起真实交易。

## 什么时候同步，由你决定

- **只在本机使用**。安装后默认关闭同步，无需配对。
- **我说同步才发送**。在「设置 → 自动备份 → 跨设备同步 → 从 Dot 接收」配对，只开电脑的自动接收。平时数据留在 Luna。你说「同步到电脑」后，助手发送一次所选范围的最新记录。之后新增的内容等下次再发。
- **每次记完都更新**。再打开助手端自动发送。电脑打开并解锁时会定期检查。如果本地另有改动，先保留并请你核对。需要在多端编辑时可选[每 24 小时双向同步](luna/SYNC.md)。

[单向接收](luna/MIRROR.md)需要相同的同步账号、配对密钥、资料范围和双方都能读写的私有共享文件夹。可选财务、日记或全部。设备间传输由你选用的同步工具完成，登录同一 AI 账号不会自动建立连接。请勿把运行中的数据库直接放入共享目录。

## 升级与备份

升级前请先备份。Windows 和 Mac 可以互相恢复[桌面完整备份](docs/desktop.md)。完整恢复会覆盖目标资料，请先在空白环境核对。从 Luna 1.0.4 升级的用户请注意，1.0.5 首次支持[桌面备份迁入 Luna](luna/DESKTOP-IMPORT.md)，仅能迁入全新目录。另见 [Luna 加密备份与恢复](luna/BACKUP.md)。

在「设置 → 自动备份 → 文件夹备份」选择本地目录、网盘同步目录或可移动盘，可选全部资料或当前用户，每 1–168 小时备份一次，保留 1–100 份。写入本地目录后，请在网盘客户端确认是否上传成功。

以下截图均来自演示资料，点击图片可放大。

## 我的卡夹

**这个月还有多少账单要还？** 这份示例有 10 个借记卡或钱包账户和 3 张信用卡。现金余额为 $8,960.00，信用卡欠款为 $2,508.60，扣除后净额为 $6,451.40。右上角单独列出本期还需支付的 $744.60，方便安排还款。

[![卡片资产、待还账单和还款日历](docs/images/wallet.png)](docs/images/wallet.png)

## 收支流向

**钱从哪里来，又花在了哪里？** 绿色曲线汇总收入，红色曲线汇总支出。切换日、周、月、年查看不同周期。单击带箭头的卡片展开分类，双击卡图或卡名查看该卡的流水。消费旁边还能看到按规则估算的奖励。

[![收入和支出从不同卡片按分类汇入本月结余](docs/images/cash-flow.png)](docs/images/cash-flow.png)

## 信用卡福利

**月底前还能用多少抵扣？** 这张演示卡本月餐饮抵扣上限为 $10，已用 $6.50，还剩 $3.50。卡片页把消费奖励、卡片福利、专属优惠分开列出，也能对照年费查看实际确认的收益。

[![信用卡福利、餐饮抵扣和年度收益](docs/images/benefits.png)](docs/images/benefits.png)

## 更多细节

| 消费奖励 | 积分与里程 |
| --- | --- |
| 输入一笔模拟消费，按类别查看倍率和预计积分。 | 分开管理银行积分、酒店积分和航空里程，也可以添加独立会员账户。 |
| [![消费奖励试算](docs/images/earn-rates.png)](docs/images/earn-rates.png) | [![积分与里程账户](docs/images/points.png)](docs/images/points.png) |
| **支出明细** | **申请规划** |
| 查看逐笔支出和长期订阅，区分已记账支出与尚未扣款的订阅。 | 根据登记的开关卡历史和规则，分别试算再次申请和获得开卡奖励的日期。 |
| [![支出明细与长期订阅](docs/images/expenses.png)](docs/images/expenses.png) | [![卡片历史和冷却期](docs/images/planner.png)](docs/images/planner.png) |

<details>
<summary><strong>自助餐 · 银行开户奖励与长期活动</strong></summary>

记录活动期限、合格入账要求和奖励进度。把已到账、进行中和需要核对的项目分开查看。实际资格、活动条件和奖励以银行确认为准。

[![银行活动与到账进度](docs/images/bank-offers.png)](docs/images/bank-offers.png)

</details>

除了财务，桌面版还有工作收入、提醒事项、日程、日记、习惯、书架和档案。在「设置 → 个性化 → 应用名称与图标」可以给自己的管家改名、换图标。

## Card Offers 浏览器插件

在 Chrome 侧栏整理商家优惠，按卡片导入个人管家。支持识别 Chase、American Express、Bank of America、Citi、Wells Fargo 和 U.S. Bank 的部分美区优惠页面。更多来源和各自可用操作见[支持范围](extension/README.md)。

<p align="center">
  <a href="docs/images/card-offers.png"><img src="docs/images/card-offers.png" alt="演示卡的商家优惠列表" width="39%"></a>
  <a href="docs/images/card-offers-detail.png"><img src="docs/images/card-offers-detail.png" alt="领取中心的银行、钱包与超市入口" width="39%"></a>
</p>

1. 解压插件 ZIP。在 Chrome 116 或更高版本打开 `chrome://extensions`，开启「开发者模式」，选择「加载已解压的扩展程序」，选中直接包含 `manifest.json` 的文件夹。
2. 点击工具栏的 Card Offers，先点「演示」熟悉界面。实际使用时请自行登录银行，在指定卡的优惠列表打开插件并读取页面。
3. 核对卡片及条款。只整理现有优惠时选择「收录已领」。**点击「一键领取」会在银行页面提交真实操作。** 已发送的请求无法撤回，状态以银行页面为准。
4. 在插件中「导出优惠」，然后在个人管家打开「我的卡夹 → 对应卡片 → 专属优惠 → 导入优惠」，核对预览后确认。两端通过文件或 JSON 传递，后续更新也需要重新导入。

银行网页可能发生变化。请先阅读[插件使用守则](extension/rules.html)和[隐私说明](extension/PRIVACY.md)。反馈问题时请遮盖姓名、账户号码、交易详情及登录信息。

## 作者与许可

**YU** 负责开发与维护，**OpenAI Codex** 为 AI 联合作者。桌面版基于 Kevin Ricchiuto（Katania91）的 [KatanOS 1.0.9](https://github.com/Katania91/KatanOS/tree/b4baa77851d393690b8671cda9770de52329e2d8) 修改。项目独立维护，与所列银行及商家无隶属或背书关系。

本项目公开源码。YU 自有部分适用[非商业使用守则与许可](LICENSE)，允许个人自用、修改和免费分享。分享时需保留署名和声明，改版须标明来源与修改。禁止未经许可商用或冒充原创。个人试用、自用和非商业修改可使用任意 AI 工具，无需另行声明用途或申请许可。上游与第三方作品分别保留原许可。

[上游许可](desktop/LICENSE-KatanOS) · [原始声明](desktop/NOTICE) · [修改说明](desktop/HOUSEKEEPER-CHANGES.txt) · [第三方声明](desktop/THIRD_PARTY_NOTICES.md) · [插件来源](extension/NOTICE.md) · [FFmpeg 与 Opus 对应源码及构建说明](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.0/Housekeeper-1.0.0-FFmpeg-source-Electron-39.8.10.zip)

## 支持开发

喜欢这款工具，可以在 [Ko-fi 上支持 YU](https://ko-fi.com/chenyu2027)。赞助完全自愿，所有功能均可免费使用。

<a href="https://ko-fi.com/chenyu2027"><img src="desktop/assets/sponsor/ko-fi.webp" width="142" alt="YU 的 Ko-fi 赞助二维码"></a>
