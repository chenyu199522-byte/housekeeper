# Third-party attribution

The root LICENSE applies to YU-controlled contributions only. The upstream
KatanOS license is preserved in LICENSE-KatanOS. Third-party works retain
their own licenses, including the components described below.

The bank reward module's date-only, month-clamping, offer/account/event separation,
historical eligibility, and actual-receipt logic was adapted and substantially
extended from Bank Bonus Tracker (commit 42de84e):
https://github.com/pumpkinperson996/bank-bonus-tracker

The complete upstream MIT license is in docs/bank-rewards/Bank-Bonus-Tracker-LICENSE
(source) or LICENSE-Bank-Bonus-Tracker (Windows).
Changes: native KatanOS IndexedDB integration; atomic income synchronization;
Chinese lifecycle UI; integer-cent amounts; calendar duration formatting; rules
aggregation; manual rule verification; and account history handling.

KatanOS is the upstream project under Apache-2.0. Its license, NOTICE
and attribution are preserved. The new module reuses the host's navigation,
DatePicker and ModalPortal without introducing another application runtime.


## 跑单账本 / UBER

Business rules, compatibility normalization and reference tests are adapted from
跑单账本 (paodan-ledger) at commit
`91875f48feb356686a060f7ee0b7e94121e8ed1b` (package version 1.0.1, declared
license MIT, author 跑单账本). The referenced checkout has no standalone root
LICENSE or NOTICE; its package license declaration is recorded here without
inventing an upstream copyright holder or license file. The standard MIT terms
are provided in docs/distribution-licenses/other/paodan-ledger-MIT.txt in source
and licenses/other/paodan-ledger-MIT.txt in the Windows bundle.

Adapted files live in services/ub-ledger. Changes include IndexedDB persistence,
atomic Finance synchronization, cash-date expense migration, settlement matching,
Chinese KatanOS components, validation and import safety. The separate development test tree
retains the original SQLite implementation as a test oracle; it is not shipped
as a second application or used to store business data.

## sql.js

vendor/sql.js includes the [sql.js 1.14.1 runtime](https://registry.npmjs.org/sql.js/-/sql.js-1.14.1.tgz),
its MIT license (vendor/sql.js/LICENSE) and author list (vendor/sql.js/AUTHORS).
It is used only for read-only,
in-memory decoding of a manually selected SQLite backup and for synthetic
reference tests. It does not create a second production business database.
The Windows directory includes LICENSE-sql-js.txt and AUTHORS-sql-js.txt.

The declaration file vendor/sql.js/sql-wasm.d.ts is index.d.ts from
[@types/sql.js 1.4.11](https://registry.npmjs.org/@types/sql.js/-/sql.js-1.4.11.tgz).
Copyright (c) Microsoft Corporation. Its separate MIT license is included as
vendor/sql.js/LICENSE-types-sql.js.txt (source) or LICENSE-types-sql.js.txt
(Windows).

## Shared offer helpers

Housekeeper and Card Offers share services/merchant-names.mjs and
services/offer-phrases.mjs for search, display, and amount and rate matching
only. The YU license grants no rights to third-party marks, underlying offer
text or user imports.

## Housekeeper visual identity

The application mark, night sky and orbital horizon are local artwork for
Housekeeper. The desktop app uses product artwork for card identification and
geometric designs as fallbacks. The source tree lists the issuer imagery,
landscape adaptations and checksums in desktop/assets/cards/catalog.json.
Rights to third-party designs and marks remain with their respective owners.
Product names identify compatible accounts or services. No affiliation or
endorsement is implied. User screenshots and private artwork packs are excluded.

## Bundled licenses and interface assets

The upstream copyright notice is reproduced unchanged in NOTICE-KatanOS.
See HOUSEKEEPER-CHANGES.txt for the scope of the independent Housekeeper
adaptation by YU. The licenses directory contains notices, full license texts
and source references for the distributed fonts and runtime components.
See licenses/INDEX.md in the Windows package (docs/distribution-licenses/INDEX.md
in source). Unicode emoji are rendered by the system. The Apple emoji image
sheet is not bundled. All third-party names, logos and artwork remain the
property of their respective owners. Sponsorship benefits Housekeeper only.

The Ko-fi QR code (assets/sponsor/ko-fi.webp) was supplied by YU to link to
YU's voluntary support page. Ko-fi branding belongs to its respective owner.
OpenAI Codex is credited for AI-assisted development. Contributions go to YU.

