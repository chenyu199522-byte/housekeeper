# Housekeeper for Windows, Mac and Linux

[简体中文](README.md) · [1.0.2 Stable](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.2) · [Desktop source](desktop/) · [Extension source](extension/)

See what you owe, follow a purchase back to the card you used, and check which credits you can still use this month. Housekeeper combines a personal ledger with a card wallet, a rewards tracker and tools for organizing everyday work.

**Windows x64 · macOS (preview) · English and Simplified Chinese**

Use the language switch in the sidebar. Open **Demo mode** to explore a sample profile. All screenshots show simulated accounts, transactions, offers and dates. Select an image to see it at full size.

## 1.0.4 release candidate for Windows, Mac and Luna

[Release notes](docs/releases/v1.0.4.md) · [Run Luna on Linux](luna/) · [Receive from Dot](luna/MIRROR.md) · [Encrypted backups](luna/BACKUP.md)

You can use the desktop app entirely offline. An authorized assistant with command access can run Luna on Linux with Node.js 24. Sync is off by default and new pairings start in manual mode. To send only when you ask, leave Dot on manual and enable automatic reception on the computer. [Two-way sync](luna/SYNC.md) is available for editing on multiple devices. Sync requires a private shared folder and matching builds. The earlier releases below predate this feature.

## Cross-platform preview 1.0.3

[Windows installer, Mac disk images, shared source and checksums](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.3) · [Automated tests](https://github.com/chenyu199522-byte/housekeeper/actions/workflows/desktop.yml)

Open Apple menu → About This Mac. Choose **arm64** for Apple silicon or **x64** for Intel. Drag Housekeeper from the disk image into Applications. This preview has an ad hoc signature only. It has no Developer ID signature or Apple notarization, so macOS may block it. Leave system security protections enabled.

Both platforms use the same desktop sources on `main`, version, database schema and backup format. Back up both computers first. Export a complete JSON backup, then open Settings → Auto Backup → Restore from file on the destination. A full restore replaces existing profiles. Try an empty profile first and reconfigure credentials and backup folders locally. [Migration and tests](docs/desktop.md)

## Stable downloads

| Product | Install | Source code | Documentation |
| --- | --- | --- | --- |
| Housekeeper 1.0.2 | [Windows x64 installer](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Housekeeper-1.0.2-Windows-x64.exe) | [Desktop ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Housekeeper-1.0.2-source.zip) | [Build instructions](desktop/README.md) |
| Card Offers 1.2.6 | [Chrome extension ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Card-Offers-1.2.6.zip) | [Extension ZIP with tests](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/Card-Offers-1.2.6-source.zip) | [Extension guide in Chinese](extension/README.md) |

The extension is optional. The Windows installer is unsigned. To verify your download, run `Get-FileHash .\Housekeeper-1.0.2-Windows-x64.exe` in PowerShell and compare the result with the [SHA-256 checksums](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.2/SHA256SUMS.txt).

## License update in 1.0.2

You may use Claude, Claude Code or any other AI tool to read, install, debug and modify the code. Personal trials, personal use and noncommercial modifications require no separate declaration or permission. See the [license](LICENSE) for sharing, attribution and commercial use terms.

## Unified backups in 1.0.1

Open **Settings → Auto Backup → Folder backups**. Choose a local folder, a synced Google Drive or OneDrive folder, or a folder on a removable drive. Back up all profiles or just the current user every 1–168 hours and keep 1–100 copies. You can pause the schedule, back up now, or restore a copy from history.

**Your existing local schedule is preserved.** The previous cloud delivery service is disabled. Pending backups will not upload automatically. Use **Save latest copy** to save the most recent pending backup manually. Housekeeper writes to the selected folder. Set up sync in your cloud client and check there that each file has uploaded.

## Wallet

**How much is due this month?** The example below has $8,960.00 in cash across ten accounts and $2,508.60 in outstanding debt across three credit cards. The net balance is $6,451.40. The two statements due total $744.60, shown separately at the top right.

[![Wallet with cash balances, outstanding debt and payment dates](docs/images/wallet-en.png)](docs/images/wallet-en.png)

## Cash flow

**Where did the money go?** Follow the green income and red expense lines to the net amount. Switch between daily, weekly, monthly and yearly views. Click a card with an arrow to expand its categories. Double-click the card image or name to inspect transactions. Rewards estimates appear alongside spending.

[![Cash flow by account and category with estimated purchase rewards](docs/images/cash-flow-en.png)](docs/images/cash-flow-en.png)

## Card benefits

**Which credits can you still use?** The demo card has a $10 monthly dining credit. With $6.50 used, $3.50 remains. You can also compare confirmed savings with the annual fee and track purchase rewards, card benefits and merchant offers separately.

[![Dining credit usage, card benefits and annual fee progress](docs/images/benefits-en.png)](docs/images/benefits-en.png)

### More to explore

The following links open screenshots of the Chinese interface.

- [Purchase rewards](docs/images/earn-rates.png) lets you try a purchase amount and compare rates by category.
- [Points & Miles](docs/images/points.png) tracks bank, hotel and airline balances, including standalone loyalty accounts.
- [Expenses](docs/images/expenses.png) shows individual entries alongside recurring subscriptions and upcoming payments.
- [Applications](docs/images/planner.png) uses your own records and rules to estimate when you might be eligible to apply again or receive another welcome bonus.
- [Bank bonuses](docs/images/bank-offers.png) tracks deadlines, deposit requirements and payouts. Confirm terms and eligibility with the issuer.

Housekeeper also includes work income, reminders, a calendar, a journal, habits, a bookshelf and archives. Personalization settings let you change the local display name and icon.

## Card Offers for Chrome

Organize merchant offers in a side panel and export them to a specific card in Housekeeper. Supported U.S. offer pages include selected views from Chase, American Express, Bank of America, Citi, Wells Fargo and U.S. Bank. The extension interface is in Chinese. Page layouts and supported actions vary by provider.

<p align="center">
  <a href="docs/images/card-offers.png"><img src="docs/images/card-offers.png" width="39%" alt="Sample merchant offers"></a>
  <a href="docs/images/card-offers-detail.png"><img src="docs/images/card-offers-detail.png" width="39%" alt="Supported providers in the extension"></a>
</p>

1. Extract the extension ZIP to a permanent folder. In Chrome 116 or later, open `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select the folder containing `manifest.json`.
2. Open Card Offers from the toolbar and choose **演示** for sample data. For live offers, sign in to the bank yourself and open the offers list for a single card.
3. Verify the selected card and terms. Choose **收录已领** to save existing offers. **一键领取 submits real activation requests on the provider’s website.** You cannot retract requests already sent. Verify the outcome with the provider.
4. Select **导出优惠** to export the offers. In Housekeeper, open the matching card in Wallet, then Card offers. Import the file or paste the JSON, review the changes and confirm. Repeat the export and import to update offers later.

Review the [usage rules](extension/rules.html) and [privacy information](extension/PRIVACY.md). Redact names, account numbers, transaction details and sign-in information before sharing a bug report.

## Credits and license

**YU** develops and maintains Housekeeper with **OpenAI Codex** as AI co-author. The desktop app builds on [KatanOS 1.0.9](https://github.com/Katania91/KatanOS/tree/b4baa77851d393690b8671cda9770de52329e2d8) by Kevin Ricchiuto (Katania91). This independent project has no affiliation with or endorsement from the listed banks or merchants.

YU’s original contributions are source-available under the [YU Noncommercial Use Rules and License](LICENSE). You may use, modify and share them for free for noncommercial purposes. Keep attribution and notices, identify changes and do not misrepresent authorship. You may use any AI tool for personal trials, personal use or noncommercial modifications without a separate declaration or permission. Upstream and third-party works retain their own licenses.

[Upstream license](desktop/LICENSE-KatanOS) · [Notice](desktop/NOTICE) · [Changes](desktop/HOUSEKEEPER-CHANGES.txt) · [Third-party notices](desktop/THIRD_PARTY_NOTICES.md) · [Extension credits](extension/NOTICE.md) · [FFmpeg and Opus source and build information](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.0/Housekeeper-1.0.0-FFmpeg-source-Electron-39.8.10.zip)

## Support development

If you find Housekeeper useful, you can [support YU on Ko-fi](https://ko-fi.com/chenyu2027). Sponsorship is optional and unlocks no extra features.

<a href="https://ko-fi.com/chenyu2027"><img src="desktop/assets/sponsor/ko-fi.webp" width="142" alt="YU’s Ko-fi QR code"></a>
