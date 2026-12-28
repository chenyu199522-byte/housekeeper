# Card Offers 更新路径 · Card Offers updates

当前仓库提供 Manifest V3 源码。此次开发只打包和测试，在任何商店均未执行提交。桌面更新开关只管理个人管家自身，无法改变浏览器策略。

| 安装方式 | 用户如何更新 | 发布者流程 |
| --- | --- | --- |
| Chrome 网上应用店 | 浏览器自行检查。完成当前领取或导出，关闭扩展侧栏和弹窗，等待空闲安装。 | 在同一商店条目上传递增版本的 ZIP，确认权限变动并完成审核。需要兼容性检查时才调用 `runtime.requestUpdateCheck()`。见 [Chrome 更新周期](https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle)。 |
| Microsoft Edge 加载项 | 由 Edge 获取商店批准的更新。组织管理的设备遵循管理员策略。 | 在 [Partner Center 原条目](https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/update-extension) 提交更高版本并等待认证。 |
| 开发者模式，已解压 | 下载 GitHub Release 中的 Card Offers ZIP，核对签名和 SHA-256。备份旧文件，完成操作并关闭侧栏。保持原目录和浏览器资料不变，替换原目录的程序文件，在扩展管理页点「重新加载」。检查版本、卡片和保存的优惠。 | 保留原目录和扩展 ID，避免先卸载。失败时还原旧目录并重新加载。目录备份不含浏览器内部数据，测试前另做可用的导出。 |
| 企业托管 | 由组织管理员管理签名、策略与更新服务。 | Windows 和 macOS 上 Chrome 的自托管安装受[企业分发限制](https://developer.chrome.com/docs/extensions/how-to/distribute)。本项目没有设置企业策略、`update_url` 或远程代码加载。 |

**版本规则**　当前扩展版本为 1.2.8，高于桌面 1.0.6。发布工作流将桌面 `A.B.C` 映射为扩展 `2.A.B.C`，避免扩展降级。打包脚本只改临时包，源码版本与已安装扩展不变。[Chrome 版本规范](https://developer.chrome.com/docs/extensions/reference/manifest/version) 允许四段整数。扩展商店上架、真实账号数据保留和旧版恢复还需独立验收。

## English

Chrome Web Store and Edge Add-ons installs use their respective store channels. Publish a higher version under the existing listing and wait for approval. Finish any outstanding enrollments or exports before closing the side panel for a browser update. Housekeeper's desktop toggle does not control browser updates.

For a developer-mode installation, verify the release archive, export what you need, and keep a copy of the previous program files. Replace the unpacked files in their existing directory, keep the same browser profile, then choose Reload in the extensions manager. Check the extension ID, version and saved cards. The archive does not contain browser storage. Switching IDs or uninstalling can disrupt access to saved records.

CI packages Card Offers as `2.A.B.C` for desktop `A.B.C`. This preserves version ordering above 1.2.8 and uses no additional permissions. No store submission or store-to-device upgrade was performed.
