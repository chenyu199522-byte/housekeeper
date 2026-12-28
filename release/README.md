# 个人管家更新发布流程 · Signed updates

## 维护者操作

配置签名后，只需在主分支递增 `desktop/package.json` 的 `version`。也可在仓库根运行 `node release/version.cjs A.B.C` 一并更新锁文件和随包说明。提交代码由维护者控制。版本必须比 GitHub 当前 Latest 正式版高。工作流仅在原仓库 main 收到版本文件修改或从该分支手动触发时准备草稿。

1. `update-draft.yml` 读取版本并在临时检出中同步锁文件、说明与信任锚，Windows、macOS 双架构和 Linux 分别测试构建。Luna 使用同一版本。[Card Offers](../extension/UPDATES.md) 单独打包，商店审核另行处理。
2. Windows x64 检查程序、语音助手和 NSIS 安装包的 Authenticode 签名、固定证书与时间戳。Mac Intel 和 Apple Silicon 分别对应用和 DMG 签名、公证、装订并检查。面向更新的 ZIP 直接包含已签名的应用。
3. 读取上一版完整归档，生成体积合适的差分包。无合适旧包时提供完整下载。清单和 SHA-256 文件使用 Ed25519 签名。缺少凭据、平台包或验签失败时停止。
4. Actions 只创建 [Release 草稿](https://cli.github.com/manual/gh_release_create)。核验草稿的提交、说明、普通用户升级和回滚记录，并复核[公开分发清单](../desktop/docs/RELEASE-CHECKLIST-YU.md)后，由维护者发布到 Latest 正式通道。旧版 1.0.6 没有更新客户端，需要先手动安装首个带更新功能的受信任版本。避免与旧的手动桌面预览流程共用一个标签。

## 一次性配置

| 位置 | 变量或密钥 |
| --- | --- |
| 仓库 Variables | `HK_UPDATE_PUBLIC_KEY` 为 Ed25519 SPKI PEM 公钥，`HK_WINDOWS_THUMBPRINT` 为与签名证书吻合的 40 位大写十六进制指纹，`HK_APPLE_TEAM_ID` 为 10 位团队标识。可用 `HK_UPDATE_NOTES_ZH`、`HK_UPDATE_NOTES_EN` 提供当次双语说明，未配置时引导查看 GitHub 变更记录。 |
| 受保护环境 release-build 的 Secrets | `HK_WINDOWS_PFX`、`HK_WINDOWS_PFX_PASSWORD`，`HK_MAC_P12`、`HK_MAC_P12_PASSWORD`，`HK_APPLE_ID`、`HK_APPLE_PASSWORD`。证书用 Base64 编码，Apple 密码用应用专用密码。当前 Windows 流程要求可在独立运行器导入的证书。若签名商仅允许硬件或云端签名，应接入该签名商并保留校验步骤。 |
| 受保护环境 release-sign 的 Secrets | `HK_UPDATE_PRIVATE_KEY` 为与公钥匹配的 Ed25519 PKCS#8 PEM 私钥，仅在签署清单和摘要的步骤提供。 |

限制上述环境只能由受保护的 main 部署并启用审批。严禁把私钥写进源码、配置示例、日志或制品。证书与公钥轮换前需预先设计新旧信任锚过渡，直接替换固定指纹会使旧客户端拒绝新包。正式切换前核验 [Windows 签名](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) 和 [Apple 公证](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) 结果。

手工验签时使用独立可信渠道取得的同一公钥。在下载目录中运行以下命令，第二条需要清单所列文件齐全。单文件可单独计算 SHA-256 对照已验签的清单。

```sh
openssl pkeyutl -verify -pubin -inkey public.pem -rawin -in SHA256SUMS.txt -sigfile SHA256SUMS.txt.sig
sha256sum -c SHA256SUMS.txt
```

## English

Increment `desktop/package.json` on main. The optional `node release/version.cjs A.B.C` helper also synchronizes local notices and lockfile versions. The draft workflow builds signed Windows x64 and notarized Intel and Apple Silicon packages, Linux x64 Luna, and a separate browser ZIP. It signs the manifest and checksum list. Previous compatible archives allow differential updates. A maintainer reviews the draft before publishing a stable Latest release. Clients predating the updater need one manual installation. Protect the signing environments, restrict them to reviewed main commits, and plan trust-anchor rotation before replacing certificates.

Run the local regression suite with `node --test release/draft.test.cjs`. Tests use synthetic files and ephemeral keys. They do not establish successful store distribution, public signing, notarization or cross-platform upgrades.
