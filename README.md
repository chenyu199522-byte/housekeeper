# 个人管家 Housekeeper

[English](README.en.md) · [1.0.2 正式版](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.2) · [桌面版源码](desktop/) · [插件源码](extension/)

把银行卡、日常收支和信用卡福利放在一起看。打开卡夹查本期要还多少，沿收支流向找到具体消费，再回到那张卡核对积分、返现和还没用完的抵扣。

**Windows x64 · macOS（测试版）· 简体中文 / English · 可用模拟数据体验**

第一次打开，点侧栏的「预览模式」就能试用。下方截图均来自演示资料，点击图片可放大。金额、卡号尾号、活动和日期都是示例。

## 1.0.4 发布候选版 · Windows、Mac 和 Luna

[版本说明](docs/releases/v1.0.4.md) · [Linux 上使用 Luna](luna/) · [从 Dot 接收](luna/MIRROR.md) · [加密备份与恢复](luna/BACKUP.md)

电脑单独使用时无需连接。把日常记账交给 Dot，可让有命令执行权限的助手通过 Node.js 24 调用 Luna。安装后默认不同步，新配对也默认手动。想说“同步到电脑”时才发送，让 Dot 保持手动发送，在电脑开启自动接收。两端都需要编辑时可选[双向同步](luna/SYNC.md)。这些功能需要新版和私有共享文件夹。下面的历史版本没有新入口。

## 跨平台测试版 1.0.3

[下载 Windows 和 Mac 测试版、源码及校验清单](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.3) · [查看自动测试](https://github.com/chenyu199522-byte/housekeeper/actions/workflows/desktop.yml)

在 Mac 上打开苹果菜单 → 关于本机。显示 Apple 芯片时选 **arm64**，显示 Intel 处理器时选 **x64**。将 DMG 里的 Housekeeper 拖入「应用程序」。测试版使用本地临时签名，尚未取得 Developer ID 签名和 Apple 公证，系统可能阻止打开。请保留系统安全设置。

两端共用 `main` 上的桌面源码、版本号、数据库结构与备份格式。换电脑前，先分别备份两台设备。在原电脑导出完整 JSON，在新电脑打开「设置 → 自动备份 → 从文件恢复」。完整恢复会替换目标资料，建议先用空白资料测试。密钥和备份目录需要在新电脑上重新设置。[迁移和测试说明](docs/desktop.md)

## 稳定版下载

| 项目 | 直接安装或加载 | 单独下载源码 | 使用与构建 |
| --- | --- | --- | --- |
| 个人管家 1.0.2 | [Windows x64 安装包 · EXE](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Housekeeper-1.0.2-Windows-x64.exe) | [桌面软件源码 · ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Housekeeper-1.0.2-source.zip) | [桌面版说明](desktop/README.md) |
| Card Offers 1.2.6 | [Chrome 插件 · ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Card-Offers-1.2.6.zip) | [插件源码及测试 · ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Card-Offers-1.2.6-source.zip) | [插件说明](extension/README.md) |

桌面版可以独立使用。安装包尚未进行数字签名，下载后可用 PowerShell 的 `Get-FileHash .\Housekeeper-1.0.2-Windows-x64.exe` 对照 [SHA-256 校验清单](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/SHA256SUMS.txt)。切换中英文只需点击侧栏的语言按钮。

## 1.0.2 使用许可更新

个人可以用 Claude、Claude Code 或其他 AI 工具阅读、安装、调试和修改代码。个人试用、自用和非商业修改无需另行声明用途或申请许可。分享、署名和商业使用条件见[许可全文](LICENSE)。

## 1.0.1 新增统一备份

打开 **设置 → 自动备份 → 文件夹备份**，选择本地文件夹、Google Drive 或 OneDrive 的同步文件夹，或可移动盘上的文件夹。可备份全部资料或当前用户的资料，每隔 1–168 小时备份一次，保留 1–100 份。你可以暂停定时备份、立即备份，或从历史记录恢复。

**升级会保留原有本地定时设置。** 旧版云端自动交付已停用，积压的备份不会自动补传。如有待交付文件，可点「另存最新备份」手动保存最新一份。管家只把文件写入所选文件夹，云同步由你配置并在网盘客户端核实。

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
