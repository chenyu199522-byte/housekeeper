# 个人管家 Housekeeper 1.0.6 · 正式版

由 YU 独立维护，基于 Kevin Ricchiuto（Katania91）的 [KatanOS 1.0.9](https://github.com/Katania91/KatanOS/tree/b4baa77851d393690b8671cda9770de52329e2d8) 修改。与原项目及所列金融机构无隶属或背书关系。

YU 原创部分按[使用守则与许可](LICENSE)提供源码，限非商业用途，署名及其他限制见守则。应用内可在「设置 → 关于与赞助 → 使用守则与许可」展开中英双语全文。KatanOS 和第三方作品继续适用各自许可。

「设置 → 个性化 → 应用名称与图标」可更换本机显示名称和图标。点「应用更改」保存，点「重置名称与图标」恢复。安装标识、数据路径和原有署名保持不变。

侧栏「赞助开发」和「设置 → 关于与赞助」提供 [YU 的 Ko-fi 主页](https://ko-fi.com/chenyu2027) 和本地二维码。新资料在窗口获得焦点并可见时累计使用两小时后，自动显示一次自愿赞助提示。已有资料和体验模式不自动提示。仅在本机保存进度，打开赞助窗口不会自动访问 Ko-fi。

YU’s original contributions are available under the [noncommercial use rules and license](LICENSE). See Settings → About & support → Usage rules & license. Upstream and third-party licenses remain in effect.

## Housekeeper 1.0.6 · Stable release

Housekeeper is a bilingual Windows and macOS app for managing cards, income, spending, work and daily plans. The first public version starts at 1.0.0. Older 2.x entries in the change log describe private development builds. Switch between English and Simplified Chinese from the sidebar. Open Preview for an isolated sample profile. Personalization changes the local name and icon. The optional Ko-fi reminder appears once after two hours of foreground use on new profiles.

For Windows x64, use Node.js 24, npm and .NET Framework 4.x. Run the commands below from this directory. Use `npm run build:installer` for the bilingual installer. Keep all notices. Read the [distribution checklist](docs/RELEASE-CHECKLIST-YU.md) before redistributing binaries.

### Folder backups

Open **Settings → Auto Backup & Sync → Folder backups** and select **Choose folder**. Use a local folder, a folder synced by Google Drive or OneDrive, or a folder on a removable drive. Choose all profiles or the current user, set the interval to 1–168 hours and keep 1–100 copies. Select **Save Changes**. Pause the schedule when needed, use **Back up now**, or restore a previous copy from history or a file.

Upgrading preserves your local schedule. The old cloud delivery service is disabled and pending backups will not upload automatically. **Save latest copy** lets you save the newest pending file manually. Housekeeper writes files locally. Configure sync and verify uploads in your cloud client.

## macOS · Apple 芯片和 Intel

Apple 芯片用 arm64，Intel 用 x64。打开 DMG，拖入 Applications，再推出映像。当前版本只有本地临时签名，尚无 Developer ID 签名和 Apple 公证，系统可能阻止运行。请勿关闭系统安全保护。先用预览数据测试，见[安装说明](distribution/ReadMe-mac.txt)。

Both systems use the same desktop sources, version, database and backup format. Build on a native Mac with Node.js 22 or 24 and Xcode command line tools. From this folder run `npm ci`, `npm run typecheck`, `npm test`, `npm run build:mac` and `npm run test:mac`. The disk image and its checksum are in `release-mac/`. The Mac build is ad hoc signed and has not been notarized.

迁移前请单独备份目标电脑上的资料。在原电脑导出完整 JSON，在另一端「设置 → 自动备份」从文件恢复。完整恢复会替换目标资料。不要直接复制运行中的数据库文件夹。设备上的密钥和备份目录需要重新配置。不要公开分享个人备份。

Back up the destination first. Export a complete JSON backup, then use Settings → Auto Backup & Sync to restore the file on the other system. A full restore replaces destination profiles. Keep the file private and set up local credentials and backup folders again.

## Windows 用户

本仓库提供源码。自行构建 Windows x64 便携包后，保留整个目录。先双击「体验模式.cmd」查看独立示例。日常使用启动 Housekeeper.exe，资料以当前 Windows 用户为单位保存。使用和备份说明见 [开始使用](distribution/开始使用.txt)。无需提供作者的账号或服务凭据。

### 文件夹备份

1. 打开「设置 → 自动备份与同步 → 文件夹备份」，点「选择文件夹」。可以用本地文件夹、Google Drive 或 OneDrive 的同步文件夹，也可以用可移动盘上的文件夹。
2. 选择全部资料或当前用户，设置备份间隔（1–168 小时）和保留份数（1–100 份），点「保存更改」。
3. 需要时可以暂停定时备份，或点「立即备份」。要找回旧记录，可从备份历史中选一份恢复，也可以点「从文件恢复」。

升级会保留原有的本地定时设置。旧版云端自动交付已停用，待交付的文件不会自动补传。可点「另存最新备份」手动保存最新一份。管家只负责写入文件，云同步需自行设置，并在网盘客户端检查上传结果。

## 专属优惠与最佳用卡

从「财务 → 资产 → 我的卡夹」打开一张信用卡，在「专属优惠」手动添加，或预览并导入独立 Card Offers 扩展导出的单卡文件。请核对卡片、有效期、渠道及排除条款。扩展独立运行，管家无需安装扩展。登记领取状态没有向银行发送请求。

「最佳用卡」按相同商家名称比较在用信用卡，考虑已领取状态、日期、消费方式、单笔门槛和返现上限。每张卡只比较一项最优匹配，未计算常规积分、其他叠加或自由文本里的限制。「已使用」可以等待到账，只有实际确认的优惠金额按到账自然年计入年费对比。常规福利按填报使用日汇总。这里不创建收支记录，同一笔优惠请勿再当作常规福利录入。

## 窗口适配

按窗口内的可用空间排版。信息较多时允许纵向滚动，窄窗可改用上下分区，保留字号、间距与解释。编辑时确保输入框、取消、保存及最后一项始终可达。测试短窗口、中等窗口、宽屏、键盘和长列表，避免通过缩小整页适应高度。

## 从本目录构建

推荐 Windows x64、Node.js 24 与 npm。需安装 .NET Framework 4.x（包括系统 C# 编译器和 System.Speech）。资源编辑工具使用 electron-builder 的 winCodeSign 缓存或设置环境变量 KATANOS_RCEDIT 指向 [rcedit-x64.exe](https://github.com/electron/rcedit/releases)。在 PowerShell 运行以下命令。首次安装需要从 npm 及 Electron 官方渠道取得依赖。

```powershell
npm ci
npm run typecheck
npm test
npm run check:licenses
npm run build:portable
```

构建双语安装包可执行 `npm run build:installer`。便携版输出目录为 release-portable-1.0.6/win-unpacked，重复打包请提供新的空位置，例如 `node scripts/build-portable.cjs ./release-next`。本地构建不会自动准备 FFmpeg 对应源码。分发 Windows 二进制前请先完成[分发核查](docs/RELEASE-CHECKLIST-YU.md)，并保留整个目录和许可文件。生成的程序没有数字签名。开发调试可运行 `npm run electron:dev`，建议先将 KATANOS_DATA_DIR 指向单独的空目录（绝对路径）。本快照仅附合成样例的基础回归测试，不含维护方机器上的集成测试、维护工具、环境变量或历史数据。

## 独立素材包

「设置 → 个性化 → 素材包」可导入、切换和移除本机素材。默认包随应用提供，用户素材只保存在程序目录外。制作方式、稳定标识和更新规则见 [素材包规范](docs/artwork/README.md)。打包自动运行兼容性检查，并检查输出包未捆绑外部素材。

## 许可与贡献

参见 [KatanOS 的 Apache 2.0 许可](LICENSE-KatanOS)、[原始声明](NOTICE)、[原作者](AUTHORS)、[修改说明](HOUSEKEEPER-CHANGES.txt)、[第三方声明](THIRD_PARTY_NOTICES.md)及[分发核查清单](docs/RELEASE-CHECKLIST-YU.md)。保留适用的署名、许可与声明，在修改过的上游文件标明改动。第三方内容遵循各自条款。产品名称用于识别。请勿将私人资料、密钥或无权使用的品牌素材提交到公开代码库。
