# 财务镜像自动收发 · Daily finance mirrors

升级沿用已有配对和开关。先在模拟资料确认整条链路，再切换唯一的导入端。只有发送端有权发布。请把账本、密钥及回退副本放在私有持久存储，重启和独立唤醒后再次检查。正式资料不可见时停止，不要初始化空账或恢复到原路径。

## 共享文件夹

按 [MIRROR.md](MIRROR.md) 在独立的私有共享目录配对。选择 finance，含工作。Luna 创建单向空间，关闭每次记账后发送。Windows 或 Mac 选择「从 Dot 接收」，核对首次差异后打开自动接收。交换目录不能包含账本、密钥或备份。

```sh
# Keep the same persistent LUNA_HOME and stable launcher across upgrades.
node luna.cjs sync daily --user "$profile"
node luna.cjs sync receipts --user "$profile"
```

用现有任务调度器在 America/Los_Angeles 每日 00:00 和主机恢复时调用第一条。先确认当天唯一的上游任务已完成且来源有效。可每 15 分钟重试，成功日期按加州日历计算，跨夏令时有效。首次调用立即发布当日最新版本，缺席多天只补最新一次，手动 sync run 保持可用。每天成功后返回 skipped 和 sent=0。未配对、账户不匹配、空白资料、非财务发布端或每次写入后自动发布已开启时拒绝执行。停止定时调用即可取消每日发送。

第二条只读检查经过验证的当前代。用 generation、digest 和 acknowledged 中预期接收端的 deviceId 对照，不凭发送成功推断送达。回执只表明持有配对凭据的客户端报告完成接收，不保证其当前在线、始终未再编辑或已完成独立数据审计。首次切换还要在接收端核对记录、原始流水和重试无新增。应用运行且已解锁时约每分钟检查。离线后接收最新代，本地差异会暂停并要求核对。如果绑定或规则不同，保留电脑设置，先核实差异再重试。不要自动批准覆盖。

## 只有私有中转目录时

两端先升级到 1.0.8，参考 [RELAY.md](RELAY.md) 准备独立的本地交换目录、同一私有中转和凭据。以下示例中的标准输入来自受限的本地密钥文件或密钥管理器。不可把凭据放在中转、命令参数或日志中。

```sh
# Publisher on scheduled wakes, including Pacific midnight
node luna.cjs relay-cycle publisher --user "$profile" --remote "$handoff" < pairing.json
# Receiver on startup and periodically while online
node luna.cjs relay-cycle receiver --folder "$localMirror" --remote "$handoff" < pairing.json
```

两条任选本机绝对路径或已配置的私有 Drive 中转（按 RELAY.md 指定 --rclone）。发送任务在当日已发布时仍重试传递、取回核对请求和接收回执。接收任务校验后落地，并回传上一次应用接收结果。第一次拉取后在桌面配对本机交换目录并开启自动接收。至少再跑一轮接收及发送任务才可在发布端看到回执。保持单个任务串行，传输中断后检查没有在途进程再按 RELAY.md 排查。软件不创建系统计划任务，不改现有银行任务。

## English

Use one persistent, backed-up Luna finance publisher with per-write publishing off. Pair the private folder as described in [MIRROR.md](MIRROR.md). Enable automatic reception only on the intended desktop. Schedule the first command at midnight in America/Los_Angeles after the sole upstream job succeeds, on recovery and on retries. The first invocation publishes immediately. A missed interval sends only the newest snapshot. Stop the scheduler to stop daily publishing. An unavailable profile must never be initialized as a replacement.

For separate local folders use both relay-cycle commands with private stdin and a dedicated transport. Run the publisher at midnight and on retries. Run the receiver periodically, including after login. Let the unlocked desktop apply the snapshot. Run the receiver again to return its encrypted receipt and the publisher again to collect it. Compare the expected device ID and current generation with sync receipts. A receipt records a paired client's report, not an independent audit. Validate records separately before switching the only writer. Local edits require review. A binding or rule mismatch preserves the local settings and blocks replacement. Test reboot persistence and offline recovery before production cutover. No scheduler or bank task is installed or modified by the upgrade.
