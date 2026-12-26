# 我自己的使用习惯

安装包里的规范是起点。告诉助手“以后午饭用刚才那张卡”“日记只回已记，不复述正文”“查券先列出来，别问渠道”即可。你可以随时改变主意，也可以让助手在指定范围内根据反馈调整。一次性的要求只对当次生效。

## 助手如何读写

```sh
node luna.cjs guide --user "$profile"
node luna.cjs preferences show --user "$profile"
```

`guide` 不带用户时只显示通用规则。带当前资料 ID 时也会给出个人偏好，按“本次指令、个人偏好、随包默认”的顺序解释。重启、新对话或版本升级后先查 `status`，确认是同一份资料，再获取规则。个人规则保存在该资料本机数据库里，进入整库备份，默认仅本机使用。可按 CONTINUITY.md 在完整配对空间内另行授权，主设备共享给其他参与的 Luna。用户未授权时不上传。不要把密码、卡号、正文或访问密钥写进偏好。

`preferences set --user ID` 从标准输入接收 JSON。先读偏好，使用返回的 revision 作为 expectedRevision。仅提交有变化的键。下例从全新资料开始，账户值替换为 `accounts.id`，不是卡号。

```json
{
  "expectedRevision": 0,
  "rules": {
    "优惠": "只列有券的卡，没填渠道也列出来。",
    "日记": "保存成功只回复已记。"
  },
  "expenses": {
    "午饭": {"accountId": "实际账户ID", "category": "food"}
  }
}
```

- `rules` 的键由用户定义，适用于任何模块。每项最多 2,000 字，总计上限 64 KiB。文字供助手理解，Luna 不执行其中的命令。仅从用户请求或已同意的适应范围更新。未经授权不自动扫描历史或改变默认账户。
- `expenses` 按消费描述精确匹配。一个描述可以只指定 `category` 或 `accountId`，修改时发该描述完整的新配置。用 `categories` 和 `accounts` 查询有效 ID。CLI 在匹配失败时才尝试全局 `defaults.expenseAccountId`。当次明确的账户、卡片或分类优先。
- `defaults.habitId` 用于只说“打卡”时的习惯 ID。有标题或 ID 时按本次指令处理。默认记录不存在、已停用或删除时先核对，不随意替换。
- 其他模块由助手读取通用文字偏好，结合当前用户指令选择参数。授权、去重、真实到账和原始资料不会被偏好改写。涉及删除、外发、批量导入、启用同步仍要本人明确决定。
- 返回 `changed` 和已读回的 `preferences`。同一改动重试不会加版本。并发发生冲突时重新读，保留用户新改动。想取消某项时传 `null`，例如 `{"expectedRevision":1,"expenses":{"午饭":null}}`。全部恢复默认用 `preferences reset --user ID` 并从标准输入给出 `{"expectedRevision":2}`。恢复默认只改偏好，不动既有记录。

## Personal preferences

Use `guide --user ID` at the start of each session. The current request takes priority over this profile’s preferences, then the bundled defaults. An assistant interprets arbitrary text rules. The CLI directly resolves explicit spending and habit defaults. Read the revision before patching and check the returned preferences. Remove an entry with null or reset this profile’s preferences. These local settings are included in full backups. They grant no new permissions.
