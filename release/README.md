# 个人管家更新发布流程 · Signed updates

## 维护者操作

配置签名后，只需在主分支递增 `desktop/package.json` 的 `version`。也可在仓库根运行 `node release/version.cjs A.B.C` 一并更新锁文件和随包说明。提交代码由维护者控制。版本必须比 GitHub 当前 Latest 正式版高。工作流仅在原仓库 main 收到版本文件修改或从该分支手动触发时准备草稿。

1. `update-draft.yml` 读取版本并在临时检出中同步锁文件、说明与信任锚，Windows、macOS 双架构和 Linux 分别测试构建。Luna 使用同一版本。[Card Offers](../extension/UPDATES.md) 单独打包，商店审核另行处理。
2. 默认采用平台签名模式。Windows x64 检查程序、语音助手和 NSIS 安装包的 Authenticode 签名、固定证书与时间戳。Mac Intel 和 Apple Silicon 分别对应用和 DMG 签名、公证、装订并检查。可在首次发行前明确选择下述社区模式。
3. 读取上一版完整归档，生成体积合适的差分包。无合适旧包时提供完整下载。清单和 SHA-256 文件使用 Ed25519 签名。社区模式可在本地签署。平台模式缺少签名凭据会停止。
4. 托管签名时 Actions 只创建 [Release 草稿](https://cli.github.com/manual/gh_release_create)。离线签名时 Actions 只生成待签名制品。核验提交、说明、普通用户升级和回滚记录，并复核[公开分发清单](../desktop/docs/RELEASE-CHECKLIST-YU.md)后，由维护者发布到 Latest 正式通道。旧版 1.0.6 没有更新客户端，需要先手动安装首个带更新功能的受信任版本。避免与旧的手动桌面预览流程共用一个标签。

## 一次性配置

**社区模式可免平台证书费用。** 在仓库 Variables 将 `HK_UPDATE_MODE` 设为小写 `community`，配置 `HK_UPDATE_PUBLIC_KEY`，私钥留在本地。Windows 程序无 Authenticode，Mac 应用仅本地临时签名、无 Apple 公证。系统可能警告或阻止运行。首次安装须通过独立可信渠道核实公钥与下载摘要，请勿关闭系统安全检查。已固定平台签名的旧客户端可能拒绝社区包。未设置此变量或设为 `platform` 时要求全部平台签名凭据，签名失败不会自动降级。

仅在首次创建发布身份时，在仓库和同步目录之外的全新私有目录中，用 OpenSSL 3 生成一次发布密钥。已有密钥请继续使用。以下命令使用 Unix shell，目录须只有维护者有权限访问。保留离线加密备份，禁止把私钥粘贴到聊天或构建日志。

```sh
umask 077
openssl genpkey -algorithm ED25519 -out private.pem
openssl pkey -in private.pem -pubout -out public.pem
```

| 位置 | 变量或密钥 |
| --- | --- |
| 仓库 Variables | `HK_UPDATE_PUBLIC_KEY` 为 Ed25519 SPKI PEM 公钥，`HK_WINDOWS_THUMBPRINT` 为与签名证书吻合的 40 位大写十六进制指纹，`HK_APPLE_TEAM_ID` 为 10 位团队标识。可用 `HK_UPDATE_NOTES_ZH`、`HK_UPDATE_NOTES_EN` 提供当次双语说明，未配置时引导查看 GitHub 变更记录。 |
| 受保护环境 release-build 的 Secrets | `HK_WINDOWS_PFX`、`HK_WINDOWS_PFX_PASSWORD`，`HK_MAC_P12`、`HK_MAC_P12_PASSWORD`，`HK_APPLE_ID`、`HK_APPLE_PASSWORD`。证书用 Base64 编码，Apple 密码用应用专用密码。当前 Windows 流程要求可在独立运行器导入的证书。若签名商仅允许硬件或云端签名，应接入该签名商并保留校验步骤。 |
| 受保护环境 release-sign 的 Secrets | 离线签名请确保所有作用域均未配置 `HK_UPDATE_PRIVATE_KEY`。仅在既有托管签名流程中使用与公钥匹配的 Ed25519 PKCS#8 PEM 私钥。配置了错误密钥会拒绝签署。 |

## 社区版离线签名

1. 先从受信任渠道确认本地 `desktop/electron/updates/public.pem` 与发布公钥一致，`signers.json` 为 `{"mode":"community"}`。在 main 递增版本即可触发构建。仅限社区模式且 GitHub 未配置私钥时，工作流上传 `offline-signing-v版本-提交哈希`，不创建 Release 或草稿。
2. 核实 Actions 仓库、受保护分支、提交、运行结果及制品摘要。将该制品单独解压到 `handoff`。其中 `housekeeper-updates.payload.json` 为待签名原文，`SHA256SUMS.pending.txt` 是传输校验表。两者均未签名，不能证明来源。核对更新内容、安装包及各平台测试记录。使用可信的相同提交检出执行以下命令，禁止从下载包内运行签名脚本。

```sh
node release/offline.cjs sign /private/handoff /private/final < /private/keys/private.pem
```

Windows PowerShell 可用以下方式传入 PEM 文本。

```powershell
Get-Content -Raw -LiteralPath 'D:\private\keys\private.pem' | node release/offline.cjs sign 'D:\private\handoff' 'D:\private\final'
```

3. 输出目录必须不存在。脚本检查版本、平台包、补丁、安装包和源码的摘要，核对私钥与固定公钥，签署原文并调用客户端逐平台验签，最后签署最终校验表。检查新目录中的 `housekeeper-updates.json`、`SHA256SUMS.txt` 和 `SHA256SUMS.txt.sig`。复核 Latest 仍为原基线，标签指向已验收提交。只将最终目录的全部文件随发布草稿上传，禁止上传私钥、待签文件、临时目录或未通过验收的制品。

限制上述环境只能由受保护的 main 部署并启用审批。严禁把私钥写进源码、配置示例、日志或制品。证书与公钥轮换前需预先设计新旧信任锚过渡，直接替换固定指纹会使旧客户端拒绝新包。正式切换前核验 [Windows 签名](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) 和 [Apple 公证](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) 结果。

手工验签时使用独立可信渠道取得的同一公钥。在下载目录中运行以下命令，第二条需要清单所列文件齐全。单文件可单独计算 SHA-256 对照已验签的清单。

```sh
openssl pkeyutl -verify -pubin -inkey public.pem -rawin -in SHA256SUMS.txt -sigfile SHA256SUMS.txt.sig
sha256sum -c SHA256SUMS.txt
```

## English

Increment `desktop/package.json` on main. The optional `node release/version.cjs A.B.C` helper also synchronizes local notices and lockfile versions. By default the draft workflow requires signed Windows x64 and notarized Intel and Apple Silicon packages, Linux x64 Luna, and a separate browser ZIP. It signs the manifest and checksum list. Previous compatible archives allow differential updates. A maintainer reviews the draft before publishing a stable Latest release. Clients predating the updater need one manual installation. Protect the signing environments, restrict them to reviewed main commits, and plan trust-anchor rotation before replacing certificates.

Set `HK_UPDATE_MODE=community` and `HK_UPDATE_PUBLIC_KEY` for community builds. Keep the matching private key offline. With no `HK_UPDATE_PRIVATE_KEY` secret, CI uploads only an unsigned handoff. Check its provenance, commit, archive digest and contents before signing. From an independent trusted checkout at that commit run the local signing command above. Upload only the final directory after verification. Existing hosted signing continues when a key is configured. Windows community files lack Authenticode and Mac apps have ad hoc signatures without notarization. Verify the bootstrap download independently and leave OS protections enabled.

Run the local regression suite with `node --test release/draft.test.cjs release/offline.test.cjs`. Tests use synthetic files and ephemeral keys. They do not establish successful store distribution, public signing, notarization or cross-platform upgrades.
