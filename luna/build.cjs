'use strict';
// Build from the same checked-out services and pinned compiler as the desktop.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {createRequire} = require('node:module');
const desktop = path.resolve(__dirname, '../desktop');
const esbuild = createRequire(path.join(desktop, 'package.json'))('esbuild');

function build(target) {
  if (!target) throw Error('Usage: node build.cjs <empty-output-directory>');
  const out = path.resolve(target);
  const {version} = require(path.join(desktop,'package.json'));
  if(!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a desktop release version.');
  fs.mkdirSync(out, {recursive:true});
  if (fs.lstatSync(out).isSymbolicLink() || fs.readdirSync(out).length) throw Error('Use an empty output directory.');
  const sync = fs.existsSync(path.join(desktop, 'services/syncReplica.ts'));
  const contents = "export {executeAssistantCommand} from './services/assistantEntryBridge';" +
    "export {recurringSchedule} from './services/recurringSchedule';" +
    "export {requiredSubscriptions} from './services/requiredSubscriptions';" +
    "export {accountBankState,accountSyncState} from './services/financeAccountModel';" +
    "export {lunaBankFile} from './services/lunaBankFile';" +
    "export {simulateLunaBankImport} from './services/lunaBankImport';" +
    "export {walletProducts} from './services/walletProducts';" +
    "export {prepareLunaDesktop,importLunaDesktop,exportLunaDesktop} from './services/lunaDesktop';" +
    "export {walletProductKey,inferWalletCardType} from './services/walletCardType';" +
    "export {walletProduct,termsForDate} from './services/walletBenefits';" +
    (sync ? "export {runSync,validateFinanceCutover} from './services/syncReplica';" : '');
  const result = esbuild.buildSync({
    absWorkingDir:desktop,
    stdin:{contents, resolveDir:desktop, loader:'ts'},
    write:false, bundle:true, platform:'node', target:'node24', format:'cjs',
    // The registry references lazy desktop pages. Their styles have no role in a CLI.
    loader:{'.css':'empty'},
    legalComments:'inline', define:{'import.meta.env.DEV':'false', 'import.meta.env.PROD':'true'},
  });
  const bytes = result.outputFiles[0].contents;
  const digest = createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(path.join(out,'bridge.cjs'),bytes,{flag:'wx'});
  fs.writeFileSync(path.join(out,'bridge.cjs.sha256'),digest+'  bridge.cjs\n',{flag:'wx'});
  fs.writeFileSync(path.join(out,'release.json'),JSON.stringify({version})+'\n',{flag:'wx'});
  function copy(from, name = path.basename(from)) {
    if (fs.lstatSync(from).isSymbolicLink()) throw Error('Unexpected link: '+name);
    fs.cpSync(from,path.join(out,name),{recursive:true,force:false,errorOnExist:true});
  }
  // Only named source files and attribution texts may enter the package.
  for (const file of ['luna.cjs','runtime.cjs','update.cjs','update-slots.cjs','UPDATE.md']) copy(path.join(__dirname,file));
  const updates=path.join(desktop,'electron','updates');
  for(const file of ['client.cjs','delta.cjs','public.pem']){
    if(file==='public.pem'&&!fs.existsSync(path.join(updates,file)))continue;
    copy(path.join(updates,file),'updates/'+file);
  }
  for (const file of ['cutover.cjs','cutover-plan.cjs','cutover-bank.cjs','cutover-bank-test.cjs',
    'cutover-acceptance.cjs','CUTOVER.md','relay.cjs','relay-test.cjs','RELAY.md'])
    copy(path.join(__dirname,file));
  for (const file of ['desktop-import.cjs','desktop-reader.cjs','desktop-import-acceptance.cjs','desktop-reader-test.cjs',
    'desktop-bank-acceptance.cjs','DESKTOP-IMPORT.md'])
    copy(path.join(__dirname,file));
  for (const file of ['backup-format.mjs','backup-constraints.mjs','backup-reading.mjs','profile-storage.mjs','protected-json.cjs'])
    copy(path.join(desktop,'electron',file));
  for (const file of ['actions.cjs','alerts.cjs','alerts-acceptance.cjs','ALERTS.md','payroll-acceptance.cjs','PAYROLL.md','acceptance.cjs','core-acceptance.cjs','sync-client.cjs',
    'sync-acceptance.cjs','primary-acceptance.cjs','account.cjs','coordination.cjs','CONTINUITY.md','continuity-acceptance.cjs','handoff-acceptance.cjs','clock-acceptance.cjs','mirror-acceptance.cjs','MIRROR.md','DAILY.md','secure-backup.cjs','backup-acceptance.cjs','BACKUP.md','README.md','actions.md','SYNC.md']) {
    copy(path.join(__dirname,file));
  }
  for(const file of ['offer-acceptance.cjs','OFFERS.md','bank-acceptance.cjs','bank.cjs','bank-file-acceptance.cjs','plaid-acceptance.cjs','review-test.cjs','BANK.md']) copy(path.join(__dirname,file));
  // Run the exact extension serializer against the CLI without loading a browser.
  for(const file of ['core.mjs','LICENSE','NOTICE.md']) copy(path.resolve(desktop,'../extension',file),'card-offers-'+file);
  for(const name of ['PREFERENCES.md','preferences.cjs','offer-use.cjs','cards.cjs','cards-acceptance.cjs','CARDS.md','skills/housekeeper-luna/SKILL.md','guide-acceptance.cjs']) {
    const src=path.join(__dirname,name);
    copy(src,name);
  }
  const syncFiles = path.join(desktop,'electron/sync-files.cjs');
  if (fs.existsSync(syncFiles)) copy(syncFiles);
  for (const file of ['LICENSE','LICENSE-KatanOS','NOTICE','THIRD_PARTY_NOTICES.md','AUTHORS',
    'HOUSEKEEPER-CHANGES.txt','docs/distribution-licenses','docs/bank-rewards/Bank-Bonus-Tracker-LICENSE']) {
    copy(path.join(desktop,file));
  }
  console.log(JSON.stringify({ok:true,bridge:digest,sync,files:fs.readdirSync(out)}));
}

if (require.main === module) build(process.argv[2]);
module.exports = {build};
