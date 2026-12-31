# Housekeeper

[简体中文](README.md) · [1.0.14 stable release](https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.14) · [Desktop source](desktop/) · [Luna source](luna/) · [Extension source](extension/)

**Tell your assistant about your day in one message.** Housekeeper keeps track of spending, card benefits, income from multiple jobs, journal entries and habits. Use the Windows or Mac app on its own, or run **Luna**, the headless edition, on a Linux computer your assistant can access.

## New in 1.0.14 · Cards and payout calendars

On Windows and Mac, cards appear in full landscape view. Identify payout accounts by image, name and last four digits. Switch any earnings category to a calendar and see how much capital is tied up in gift card resales. Linux Luna also moves to 1.0.14.

[Release notes](docs/releases/v1.0.14.md)

## Extra earnings

Open **Finance → Extra earnings** to see bank bonuses, recurring rewards and side gigs together. In this example, four payouts total **\$460**. The two gift cards cost **\$115**, leaving **\$345** in expected profit. Select a screenshot to enlarge it.

[![All activities grouped by type, with upcoming payouts and recent earnings](docs/images/extra-earnings-en.webp)](docs/images/extra-earnings-en.webp)

[Funds calendar](#funds-calendar) · [Side gigs](#side-gigs) · [Recurring rewards](#recurring-rewards) · [Bank bonuses](#bank-bonuses) · [Release notes](docs/releases/v1.0.14.md)

## Download 1.0.14

On Windows and Mac, open **Settings → Automatic backup and sync** to export an encrypted finance file. You can review balances in a read-only snapshot or include transactions and preview a merge before confirming it. You choose how to transfer the file.

Housekeeper now suggests a daily bank import range, follows explicit bank posting references and lets authorized assistants correct a duplicate decision or edit ledger details. See the [desktop guide](desktop/docs/bank-import/classification-164.md) or [Luna guide](luna/BANK.md).

**On 1.0.7 through 1.0.12?** Open **Settings → Software update**. Pick your primary ledger in cross-device sync settings or ask Dot to switch the same [account preference](luna/SYNC.md). Before pairing, you can select **Prefer this device**.

**Upgrading from 1.0.6 or earlier?** Back up and install 1.0.14 manually once. Then use **Settings → Software update** to check, defer installation, skip a version or disable automatic updates. The updater verifies the Ed25519 signature on the GitHub Releases manifest and the SHA-256 digest of each download. For Luna, keep the original `LUNA_HOME` and follow the [CLI guide](luna/UPDATE.md).

**If both your computer and Luna have entries**, start with a [read-only comparison](luna/CUTOVER.md#english). Confirm what to retain before switching to one-way delivery. If you lack a shared folder, [transfer encrypted snapshots](luna/RELAY.md#english) on demand through an authorized private channel. Pairing alone does not deliver files.

**Already using the desktop app?** Export a full JSON backup for your current profile from Settings → Auto Backup & Sync → Folder backups. Follow the [migration guide](luna/DESKTOP-IMPORT.md#english) to preview it offline, import into an empty directory and verify counts and totals before adding records. Skip this if you only want to update the desktop app.

| Platform | Download | Getting started |
| --- | --- | --- |
| Windows x64 | [EXE installer](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-Windows-x64.exe) | Explore sample records in Demo mode |
| Mac with Apple silicon | [arm64 disk image](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-macOS-arm64.dmg) | Check About This Mac, then drag Housekeeper into Applications |
| Mac with Intel | [x64 disk image](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-macOS-x64.dmg) | Follow the same steps |
| Linux x64 for AI assistants | [Luna ZIP](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-Luna-Linux-x64.zip) | Requires Node.js 24 and command access. [Luna guide](luna/README.md#english-quick-start) |
| Chrome, optional | [Card Offers 2.1.0.14](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Card-Offers-2.1.0.14.zip) | Extract the ZIP and [load the unpacked extension](extension/README.md) |

[Complete source](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Housekeeper-1.0.14-source.zip) · [Extension source](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/Card-Offers-2.1.0.14-source.zip) · [SHA-256 checksums](https://github.com/chenyu199522-byte/housekeeper/releases/download/v1.0.14/SHA256SUMS.txt) · [Release notes](docs/releases/v1.0.14.md)

The desktop app supports English and Simplified Chinese. The Windows installer is unsigned. The Mac builds have an ad hoc signature only, without Developer ID signing or Apple notarization. Your system may block the app. Verify the download and keep system protections enabled.

## A day with Dot and Luna

> I worked three hours at the warehouse at $20 an hour, then three at the corner store at $18 an hour. I drove for Uber for three hours, about 60 miles, and earned $90 with $15 in tips. Check off my eight-hour work goal and save a journal entry.

Once you’ve set up your jobs and habits, your assistant can log both shifts, record earnings and mileage, check off the habit once and save your words. Estimated pay stays separate from deposits. The assistant can ask for a missing pay rate or clarify which card you used when two offers match. You can change your [personal rules](luna/PREFERENCES.md).

Three jobs, nine hours, a journal entry and a habit check-in in one message. Dot showed both possible totals, depending on whether the $90 included the $15 tip. The test ledger recorded estimated earnings without creating a bank deposit. The bank bonuses at the end still needed verification.

[Read the full English transcript](docs/dot-conversation.md) · [Original Chinese screenshot](docs/images/dot-conversation.png)

<a href="docs/images/dot-conversation-en.png"><img src="docs/images/dot-conversation-en.png" width="560" alt="Condensed English translation of a conversation about shifts, journaling, an Uber credit and card offers"></a>

## Ask an AI assistant to set up Luna

If you use Dot, Moose or another assistant, try sending it this request.

> Set up Housekeeper Luna on a Linux x64 computer you have permission to use. Check for Node.js 24, command access and private persistent storage. Get the Luna ZIP and SHA256SUMS.txt from https://github.com/chenyu199522-byte/housekeeper/releases/tag/v1.0.14 and verify the checksum before extracting. Run `node luna.cjs guide`, then `node guide-acceptance.cjs` with isolated sample data. Ask whether to start fresh or migrate. For migration, read DESKTOP-IMPORT.md, preview offline with an empty destination, skip `init` and wait for my confirmation. For a new profile, confirm my data directory, time zone and currency before initialization. Read back the result. Leave sync, external uploads and notifications off.

An assistant with the right permissions can handle setup and record entries. Scheduled reminders require a platform that can wake the assistant. **Dot was tested with sample data on Debian. Moose has not been independently verified.** Luna does not sign in to a bank or initiate payments.

## Choose when to sync

- **Keep it local.** Sync is off by default. No pairing is required.
- **Send only when asked.** In Settings → Auto Backup & Sync → Device sync → Receive from Dot, pair your computer and enable automatic reception only. Ask the assistant to send the latest records in your selected scope once. Later entries stay on Luna until your next request.
- **Send finance records daily.** On the paired one-way finance publisher, turn off per-entry sending. Use an external scheduler to run [`node luna.cjs sync daily --user ID`](luna/DAILY.md) at California midnight. After an outage, retry to send only the latest snapshot. Use `node luna.cjs sync receipts --user ID` to check encrypted receipts.
- **Update after each entry.** Also enable automatic sending on Luna. The desktop app checks for changes while open and unlocked. Local edits pause replacement for review. If you edit on multiple devices, consider [optional two-way sync with one-minute desktop checks](luna/SYNC.md).

[One-way delivery](luna/MIRROR.md) requires the same sync account, pairing key, scope and a private transfer channel. Choose finance, journal or all supported data. Your file sync tool handles delivery between computers. Signing in to the same AI account does not connect them. Keep the working database outside the shared directory. When using the [encrypted relay](luna/RELAY.md), send with `push` and fetch with `pull` before checking the desktop ledger. The automatic reception switch only checks the local folder. It does not run the relay.

Before switching, test unattended transfer, desktop readback and encrypted receipts with isolated data. Keep existing backups and the current importer in place until verified. Run only one importer per bank source.

## Upgrades and backups

Back up before upgrading. Windows and Mac can [restore each other’s desktop backups](docs/desktop.md). A full restore replaces the destination records. Verify a copy in a clean environment first. Version 1.0.5 introduced [offline desktop migration](luna/DESKTOP-IMPORT.md) for one selected profile in a fresh directory. See [Luna backup and recovery](luna/BACKUP.md).

Under Settings → Auto Backup & Sync → Folder backups, choose a local folder, a synced folder or removable storage. Back up one profile or all profiles every 1–168 hours and keep 1–100 copies. Check upload completion in your cloud client.

The desktop views below use sample records with some localized names and labels. Select an image to view it at full size.

## Funds calendar

Switch **All activities** to **Calendar** and pick a date to see the payout account and expected profit. A gift card payout is due May 14, a subscription starts billing May 16, and a cash back reward needs checking May 18. Scheduled payouts stay out of income until received.

[![May calendar with the May 14 gift card payout and its destination account selected](docs/images/earnings-calendar-en.webp)](docs/images/earnings-calendar-en.webp)

## Side gigs

Track individual gift card sales or group cash back into quarterly payouts. The Brew card cost **\$75** and sold for **\$90**. Once paid, only **\$15** counts as income in cash flow and annual tax records. Housekeeper automatically links a matching bank deposit when the match is unique. Ambiguous matches stay open for review. Linked deposits and costs are counted once.

[![Expanded gift card sales, quarterly cash back and a trial subscription, with the resale margin shown](docs/images/side-projects-en.webp)](docs/images/side-projects-en.webp)

## Recurring rewards

When a referral bonus or reward arrives, select **＋** next to the platform and enter the amount received. Here, **\$8** goes straight into today’s earnings without a separate withdrawal entry.

[![Quick entry for an eight-dollar reward received today](docs/images/recurring-rewards-en.webp)](docs/images/recurring-rewards-en.webp)

## Bank bonuses

Expand a bonus to see direct deposits, debit card spending and remaining requirements for each period. The details show payouts received, the holding period and the payout account. Check eligibility and terms with the bank.

[![Bank bonus requirements by period and a partial payout under review](docs/images/bank-offers-en.webp)](docs/images/bank-offers-en.webp)

## Wallet

**How much is due this month?** The example below has $8,960.00 in cash across ten accounts and $2,508.60 in outstanding debt across three credit cards. The net balance is $6,451.40. The two statements due total $744.60, shown separately at the top right.

[![Wallet with cash balances, outstanding debt and payment dates](docs/images/wallet-en.png)](docs/images/wallet-en.png)

## Cash flow

**Where did the money go?** Follow the green income and red expense lines to the net amount. Switch between daily, weekly, monthly and yearly views. Click a card with an arrow to expand its categories. Double-click the card image or name to inspect transactions. Rewards estimates appear alongside spending.

[![Cash flow by account and category with estimated purchase rewards](docs/images/cash-flow-en.png)](docs/images/cash-flow-en.png)

## Card benefits

**Which credits can you still use?** The demo card has a $10 monthly dining credit. With $6.50 used, $3.50 remains. You can also compare confirmed savings with the annual fee and track purchase rewards, card benefits and merchant offers separately.

[![Dining credit usage, card benefits and annual fee progress](docs/images/benefits-en.png)](docs/images/benefits-en.png)

## Purchase rewards

Try a purchase amount to compare earning rates and estimated rewards by category.

[![Purchase rewards](docs/images/earn-rates-en.png)](docs/images/earn-rates-en.png)

## Points and miles

Track bank points, hotel points and airline miles, including standalone loyalty accounts.

[![Points and miles](docs/images/points-en.png)](docs/images/points-en.png)

## Expenses and subscriptions

See which expenses have posted and which subscription payments are still ahead.

[![Expenses and subscriptions](docs/images/expenses-en.png)](docs/images/expenses-en.png)

## Card application planning

Use past opening and closing dates and your own rules to estimate when you might be eligible to apply again or receive a welcome bonus.

[![Card application planning](docs/images/planner-en.png)](docs/images/planner-en.png)

Housekeeper also includes work income, reminders, a calendar, a journal, habits, a bookshelf and archives. Personalization settings let you change the local display name and icon.

## Card Offers for Chrome

Organize merchant offers in a side panel and export them to a specific card in Housekeeper. Supported U.S. offer pages include selected views from Chase, American Express, Bank of America, Citi, Wells Fargo and U.S. Bank. **Card Offers 2.1.0.14 uses Chinese controls. The English panels below are translations for reference.** Page layouts and supported actions vary by provider.

<p align="center">
  <a href="docs/images/card-offers-en.png"><img src="docs/images/card-offers-en.png" width="39%" alt="Sample merchant offers"></a>
  <a href="docs/images/card-offers-detail-en.png"><img src="docs/images/card-offers-detail-en.png" width="39%" alt="Supported providers in the extension"></a>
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
