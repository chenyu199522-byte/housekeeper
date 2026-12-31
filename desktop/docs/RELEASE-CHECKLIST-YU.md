# Housekeeper 公开分发核查

维护者 YU。本文用于复查源码和 Windows 便携包。源码与二进制请分别检查。

## 软件来源

- YU 原创部分适用[使用守则与许可](../LICENSE)，标识为 `LicenseRef-YU-NonCommercial-1.1`。保留署名和全部适用的许可文件。第三方权利及许可独立保留。

- 以 [KatanOS 1.0.9](https://github.com/Katania91/KatanOS/tree/b4baa77851d393690b8671cda9770de52329e2d8) 为上游基线，署名 Kevin Ricchiuto（Katania91）。保留 [AUTHORS](../AUTHORS)、[NOTICE](../NOTICE) 和 [LICENSE-KatanOS](../LICENSE-KatanOS) 原文。版本修改范围见 [HOUSEKEEPER-CHANGES.txt](../HOUSEKEEPER-CHANGES.txt)。
- 上游 KatanOS 的 [Apache 2.0 第 2、4、6 条](https://www.apache.org/licenses/LICENSE-2.0)允许修改、商用和再分发。分发时提供完整许可，保留适用的版权、专利、商标和归属声明以及上游 NOTICE 内容，在修改过的上游文件中显著标注改动。独立版本不能冒充上游官方版本。[商业使用说明](https://www.apache.org/foundation/license-faq.html)。
- 作者界面分列 YU 和上游作者。公开版使用 yu-housekeeper 和 app.yu.housekeeper。此源码包不含旧安装器及原机路径。独立发行身份也符合[上游分支建议](https://github.com/Katania91/KatanOS/blob/main/FORKING.md)。
- 按[第三方许可索引](distribution-licenses/INDEX.md)核对图标、字体、依赖项。另附 Bank Bonus Tracker、sql.js、Electron、Chromium 声明。跑单账本 1.0.1 的上游清单注明作者「跑单账本」及 MIT，未找到单独的许可原件。本包按声明附 MIT 标准条款，保留来源提交号。发布前核实该模块的权属和授权范围，保留原始声明。

## 构建与检查

1. 使用干净的依赖环境，在已备好 Electron、Windows 资源编辑工具和语音模块编译条件的 Windows x64 上执行 `npm run build:portable`。必须使用新输出目录。该入口设置公开版构建开关、使用独立程序标识，仅生成目录包。公开版以外部官网入口提供查书、天气和地图，保留本机录入。不要把旧版 NSIS 安装器用作对外安装器。
2. 构建自动运行 `node scripts/collect-licenses.cjs --check` 并对解包目录复核。在添加库、字体、图形、音频和第三方服务时，同时复查许可、授权范围、版本与署名。用上游原文更新清单。通过 `node scripts/build-brand-icons.cjs` 和 `node scripts/build-horizon.cjs` 可离线重新生成本项目图标及壁纸。
3. 公开分发时复制校验过的包，剔除私人维护脚本。使用独立演示入口、干净资料、无预置个人密钥的便携包。校验 ZIP 文件列表、解压内容与每份文件摘要，检查启动图、托盘、程序文件属性、官网链接、离线版权页和第三方许可。不要向用户分发测试目录、原始仓库、备份、个人目录、测试账号或验收日志。
4. 源码另行分发应从整理好的独立快照重新构建，检查修改标记和源文件许可。请从本版独立源码包开始，避免复制旧仓库、历史图像和开发目录。发布前仍要复查 README、个人路径、远端链接、历史图像及样例数据。
5. 保留设置中的「关于与赞助」。赞助页使用 YU 提供的 Ko-fi 原始二维码。发布时核实二维码与链接均指向 chenyu2027，保留标识归属说明。避免向使用者暗示上游、银行或品牌方提供担保或收款。

## Windows 二进制另行核查

Electron 39.8.10 的 Windows 运行环境包含 ffmpeg.dll。分发前对照实际构建的版本和选项核实 [FFmpeg 许可](https://ffmpeg.org/legal.html)，按适用条款提供对应源码、补丁、构建说明和获取方式。检查随包的 LICENSE.electron.txt 与 LICENSES.chromium.html，并确认 YU 使用守则不限制第三方组件原有权利。

版本核对起点为 [Electron DEPS](https://github.com/electron/electron/blob/v39.8.10/DEPS)、[Chromium DEPS](https://chromium.googlesource.com/chromium/src/+/refs/tags/142.0.7444.265/DEPS#520) 和 [Electron 补丁](https://github.com/electron/electron/tree/v39.8.10/patches/ffmpeg)。自动检查只核对文件和声明，未验证二进制与对应源码的一致性。

## 使用品牌图形的边界

桌面版使用产品卡面及横版适配图，未匹配时保留通用图案。发布前对照 [卡面来源清单](../assets/cards/catalog.json) 逐项核对来源、用途与校验值。银行及品牌标识仅用于辨认产品，权利归各权利人。不得随包分发个人卡片截图、用户素材包或账户资料。开源及免费分发本身不提供额外的品牌授权。参阅[美国版权局](https://www.copyright.gov/help/faq/faq-protect.html)、[美国专利商标局](https://www.uspto.gov/trademarks/search/likelihood-confusion)和[Apple 第三方指南](https://www.apple.com/legal/intellectual-property/guidelinesfor3rdparties.html)。

适用地域、具体标志和使用场景会影响法律结论。尚未进行名称及图形商标全面检索、跨市场法律评估或正式代码签名。
