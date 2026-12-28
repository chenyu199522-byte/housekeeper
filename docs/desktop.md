# Windows ↔ macOS

[简体中文](#换电脑) · [English](#moving-to-another-computer) · [自动构建 / CI](../.github/workflows/desktop.yml)

## 换电脑

**先备份两台电脑。** 完整恢复会覆盖目标资料。先在空白资料上试用，保留原机备份直到你确认迁移成功。

1. 原电脑打开「设置 → 自动备份与同步 → 文件夹备份」，选择一个能写入的文件夹。范围选「所有资料」，点「保存更改」，再点「立即备份」。
2. 确认备份历史中有刚才的文件。将该 JSON 文件私下传到另一台电脑。如果用了云盘，请先确认同步完成。文件可能包含个人资料、财务明细、图片和路径，请勿上传到公开仓库。
3. 目标电脑打开「设置 → 自动备份与同步 → 备份历史 → 从文件恢复」。核对用户、时间、范围和校验结果，再点「确认覆盖并恢复」。受保护的备份需要创建时的密码。
4. 重启后核对资料数量、卡片尾号、最近一笔收支、积分余额、日记和待办。在新电脑重新设置密钥、资料保护、备份位置和计划。连接外部服务前检查账户绑定和授权。外部文件、链接指向的内容及系统权限需要单独处理。

两端共用数据库结构和备份格式。磁盘上的运行目录还含有系统专用文件，迁移时请使用备份。两台电脑独立保存数据，同步备份文件不会把两份账本合并。

## Moving to another computer

**Back up both computers first.** A full restore replaces the destination profiles. Try it with an empty profile and keep the original backup until you have checked your records.

1. On the source, go to **Settings → Auto Backup & Sync → Folder backups → Choose folder**. Select **All profiles**, save changes and choose **Back up now**.
2. Check the latest entry in Backup history. Transfer the JSON file privately. If using a synced folder, verify that the transfer completed. Backups may include private records, images and paths.
3. On the destination, select **Settings → Auto Backup & Sync → Backup history → Restore from file**. Check the date, profiles, scope and checksum before confirming replacement. Protected backups require the original password.
4. Restart and compare your profiles, cards, latest transactions, points, journal and tasks. Configure local secrets, protection and backup schedules again. Check external account permissions, linked files and bindings before resuming imports.

Use backups for migration. The running profile directories include system-specific files. A synced backup folder does not merge two live databases.

## 系统差异 / Platform details

| | Windows x64 | macOS |
| --- | --- | --- |
| 安装 / Install | EXE | Apple silicon arm64 or Intel x64 DMG → Applications |
| 本地资料 / Local data | `%LOCALAPPDATA%\Housekeeper\data` | `~/Library/Application Support/Housekeeper/data` |
| 语音输入 / Voice | Windows speech helper | macOS Dictation in the text field |
| 助手 / Assistant | `assistant/scripts/housekeeper.cjs` | `Housekeeper.app/Contents/Resources/assistant/scripts/housekeeper.cjs` |

外部助手命令行需要 Node.js。普通桌面应用自带运行环境。Mac 版尚未通过 Apple 公证。请勿关闭系统安全保护。

Only the external assistant CLI needs a separate Node.js installation. The Mac build is ad hoc signed, without Apple notarization. Keep system security enabled.

## 自动验证 / Automated checks

`main` is the shared development branch. The desktop version comes from [package.json](../desktop/package.json). [Desktop](../.github/workflows/desktop.yml) exchanges synthetic JSON files between Windows and macOS, builds each package on its native platform and tests a fresh, isolated profile. Checks include opening the app from the unpacked installer or mounted image, switching languages, navigating, reading licenses, querying assistant capabilities, restoring data through Settings and checking it again after restart.

The release check compares two profiles, an embedded image, a debit account, credit card, account bindings, rewards, bilingual journal and task data, and a $1,234.56 income with a $41.69 expense. The expected net is $1,192.87. A modified amount must fail integrity verification. A second restore uses a protected file. The test submits an incorrect password first, checks that the destination is untouched, then restores with the correct password. No live bank, cloud account or private ledger is needed.

Manual checks before wider distribution include first opening a downloaded build on a separate Mac, macOS permissions, screen scaling across displays, sleep and wake, login items, keychain access, Windows installer dialogs, and optional external integrations. These require separate testing on the intended machines.
