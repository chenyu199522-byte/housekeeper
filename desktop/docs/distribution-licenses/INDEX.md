# Housekeeper 随附许可与来源

根目录 LICENSE 为 YU 原创部分的使用守则与许可。上游 KatanOS 仍适用 LICENSE-KatanOS。Windows 目录另附 Bank Bonus Tracker、sql.js、@types/sql.js、Electron 与 Chromium 声明。详细来源见 THIRD_PARTY_NOTICES.md。

## 字体及上游补充原件

| 字体文件或许可文件 | 本地原文 | 核对来源 |
| --- | --- | --- |
| inter-latin.woff2 | [OFL 1.1](fonts/Inter-OFL.txt) | [上游原件](https://raw.githubusercontent.com/rsms/inter/66647c0bbbe41a850d79d9c76fb13add3378940f/LICENSE.txt) |
| outfit-latin.woff2 | [OFL 1.1](fonts/Outfit-OFL.txt) | [上游原件](https://raw.githubusercontent.com/google/fonts/29e94d990c84a54f83644e7c43f42dfc9e1a4ac7/ofl/outfit/OFL.txt) |
| press-start-2p-latin.ttf | [OFL 1.1](fonts/PressStart2P-OFL.txt) | [上游原件](https://raw.githubusercontent.com/google/fonts/dbd72d6ef9ebea750d33c02c7189633e972d6a40/ofl/pressstart2p/OFL.txt) |
| discord-rpc.txt | [MIT](npm/discord-rpc.txt) | [上游原件](https://raw.githubusercontent.com/discordjs/RPC/9e7de2a6d917591f10a66389e62e1dc053c04fec/LICENSE) |
| tr46.txt | [MIT](npm/tr46.txt) | [上游原件](https://raw.githubusercontent.com/jsdom/tr46/feff5a1db5fbae23242c15efa4e64f71c9750af0/LICENSE.md) |
| discord-rpc-native.txt | [MIT](other/discord-rpc-native.txt) | [上游原件](https://raw.githubusercontent.com/discord/discord-rpc/aa79c70bf98c9ca96e445d5ea8db1da60e641f9b/LICENSE) |

三款字体均保留其上游版权和 OFL 1.1 许可。Inter 采用字体内标出的 4.001 版本提交。

discord-rpc 4.0.1 和 tr46 0.0.3 的 npm 包声明 MIT，发行包中没有单列许可文件。这里附上各项目后来补入的 MIT 原文。

锁文件中的可选依赖 register-scheme 0.0.2 声明 MIT，未找到单独的授权原件。此组件不纳入分发。其文档引用的 Discord 原生库许可单独列出，不能代替包装组件自己的版权说明。

## 图标与表情数据

银行卡图案及标识仅用于辨认产品，权利归原权利人。来源和横版适配见 assets/cards/catalog.json。随附 YU 提供的 Ko-fi 赞助二维码，标识权利归原权利人。界面图标使用 Lucide，表情按系统字形显示，emoji-datasource 的 MIT 声明只涵盖所用数据。原创图案与音效使用本地代码生成。

跑单账本（paodan-ledger 1.0.1）源包声明作者为跑单账本、许可为 MIT。分发时另附[原包声明及 MIT 标准许可条款](other/paodan-ledger-MIT.txt)。

## 运行库及构建资源

以下文本取自锁定版本的依赖包或上文注明的项目原件。Vite 的完整许可文件也包含它在构建时使用的库，不代表这些库全部在应用中运行。

| 名称与版本 | 用途 | 许可原文 |
| --- | --- | --- |
| @kurkle/color@0.3.4 | 间接依赖 | [MIT](npm/kurkle-color.txt) |
| bindings@1.5.0 | 间接依赖 | [MIT](npm/bindings.txt) |
| chart.js@4.5.1 | 直接依赖 | [MIT](npm/chart.js.txt) |
| cookie@1.1.1 | 间接依赖 | [MIT](npm/cookie.txt) |
| discord-rpc@4.0.1 | 直接依赖 | [MIT](npm/discord-rpc.txt) |
| emoji-datasource@15.1.2 | 构建与资源 | [MIT](npm/emoji-datasource.txt) |
| file-uri-to-path@1.0.0 | 间接依赖 | [MIT](npm/file-uri-to-path.txt) |
| lucide-react@0.562.0 | 直接依赖 | [ISC + Feather MIT](npm/lucide-react.txt) |
| node-addon-api@1.7.2 | 间接依赖 | [MIT](npm/node-addon-api.txt) |
| node-fetch@2.7.0 | 间接依赖 | [MIT](npm/node-fetch.txt) |
| react-dom@19.2.3 | 直接依赖 | [MIT](npm/react-dom.txt) |
| react-router-dom@7.18.7 | 直接依赖 | [MIT](npm/react-router-dom.txt) |
| react-router@7.18.7 | 间接依赖 | [MIT](npm/react-router.txt) |
| react@19.2.3 | 直接依赖 | [MIT](npm/react.txt) |
| scheduler@0.27.0 | 间接依赖 | [MIT](npm/scheduler.txt) |
| set-cookie-parser@2.7.3 | 间接依赖 | [MIT](npm/set-cookie-parser.txt) |
| tailwindcss@3.4.19 | 构建与资源 | [MIT](npm/tailwindcss.txt) |
| tr46@0.0.3 | 间接依赖 | [MIT](npm/tr46.txt) |
| uuid@13.0.2 | 直接依赖 | [MIT](npm/uuid.txt) |
| vite@6.4.6 | 构建与资源 | [MIT](npm/vite.txt) |
| webidl-conversions@3.0.1 | 间接依赖 | [BSD-2-Clause](npm/webidl-conversions.txt) |
| whatwg-url@5.0.0 | 间接依赖 | [MIT](npm/whatwg-url.txt) |
| ws@7.5.15 | 间接依赖 | [MIT](npm/ws.txt) |
