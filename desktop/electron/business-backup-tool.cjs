// With the app closed, run from the checkout before switching to rc.20 or
// earlier: node electron/business-backup-tool.cjs --restore <business-root>
// Run once for bank-import and once for assistant-entry. The command never
// touches the ledger, queues or cloud, and leaves shared blocks intact.
const path = require('node:path');
const {maintainBackups} = require('./business-backups.cjs');

async function main() {
  const [flag,root,...extra] = process.argv.slice(2);
  if (flag !== '--restore' || !root || extra.length || !path.isAbsolute(root) ||
      !['bank-import','assistant-entry'].includes(path.basename(root)))
    throw Error('需要指定业务备份根目录');
  const result = await maintainBackups(root,{mode:'restore',limit:Number.MAX_SAFE_INTEGER});
  console.log(JSON.stringify(result));
  if (result.failed || result.remaining) process.exitCode = 1;
}

if (require.main === module) main().catch(() => {
  console.error('无法完成业务备份解包，停止回退并检查目录和完整性。');
  process.exitCode = 1;
});
