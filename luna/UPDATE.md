# Luna 更新 / Luna updates

保持原来的安装路径和 LUNA_HOME。需 Node 24、tar、用户专用的可写安装目录和父目录。更新命令只联系固定的 GitHub Releases 来源。不要发送账本或配对密钥。首次从不含更新入口的 1.0.6 升级时，先将受信任、有更新入口的发行包解压到新目录，并将 LUNA_HOME 指向原私有资料目录。若原本没有显式设置，该目录为旧安装目录内的 data。请勿重新 init 或导入。

~~~sh
node luna.cjs update check
node luna.cjs update download
node luna.cjs update install --version X.Y.Z --confirm
node luna.cjs status
node luna.cjs update rollback --confirm
~~~

- 检查后核实 latest、notes 和 available。下载可省略。安装时把 X.Y.Z 替换成确认的准确版本。最后一行只在需要退回上一版时使用。
- 运行中的监控进程仍用原版代码，升级后请重启它们。每条新命令通过原来的 luna.cjs 入口选择当前版本。不要直接运行内部目录的程序。
- 仅使用经过内置公钥验证的发行包。未预置正式公钥时返回 unconfigured。签名、哈希、架构、版本或数据库格式不符时停止。断网或中断后重试原命令，客户端会核实已下载内容。
- 切换前检查 SQLite 完整性、资料身份和校验值，在 snapshots 中留下已验证副本。新进程在副本上试读，通过后才提交版本选择。失败或提交前关机仍指向旧版。回退只切换程序，不恢复旧账本。当前协议仅接受数据库版本 1。
- 使用者须能写入安装目录和父目录，保留 .luna-updates 与同级的 .luna-cache-*。空间不足时先释放无关文件，不要删除安装目录、资料目录或活动版本。若版本选择库损坏，使用新的受信任安装和原 LUNA_HOME 恢复。

## English

Keep Node 24, tar, the original private LUNA_HOME, and a private writable installation and parent directory. When starting with the original 1.0.6 without an updater, unpack a trusted update-enabled build separately and point LUNA_HOME at the old home (by default the old installation's data directory). Never initialize or import the ledger again.

Use the commands above. Review the latest version and notes. Download is optional. Replace X.Y.Z with the approved version. Use the last command only to revert the application. Restart existing watchers after activation. Continue calling the original luna.cjs path. Luna checks for releases only on explicit request.

The signed GitHub Releases feed requires a pinned key. Unconfigured builds fail closed. Retry after an interruption or insufficient disk space. The installer verifies SQLite identity, integrity, checksum and schema 1. It saves a verified snapshot and probes the candidate in a fresh process against a copy. The SQLite selector commits only after success. A failed check or interrupted transaction leaves the previous release selected. Rollback never replaces the live ledger. Retain .luna-updates and the sibling .luna-cache-* directory. If the selector itself is damaged, use a fresh trusted installation with the same LUNA_HOME.
