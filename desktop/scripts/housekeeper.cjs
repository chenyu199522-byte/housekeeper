// Local entry point shared by desktop and remote assistants. The application owns all writes.
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const {main: assistant} = require('./assistant-control.cjs');
const {assistantReceipt,localServiceEvidence} = require('./control-diagnostics.cjs');
const {requestRoot} = require('./assistant-paths.cjs');

const usage = {
  runtime: 'runtime [--root assistant-root]',
  receipt: 'receipt --id UUID --user ID [--digest request-SHA256] [--root assistant-root]',
  status: 'status [--start]',
  primary: 'primary --user ID [--device DEVICE_ID|self|off --space SPACE_ID|local --revision REV --confirm]',
  capabilities: 'capabilities [--start]',
  schema: 'schema',
  query: 'query --user ID --file query.json',
  apply: 'apply --user ID --file batch.json [--revision query-revision]',
  preview: 'preview --user ID --file batch.json',
  commit: 'commit --user ID --file batch.json --revision REV --digest DIGEST',
  result: 'result --user ID [--batch-id batchId]',
  'undo-preview': 'undo-preview --user ID --file undo.json',
  'undo-commit': 'undo-commit --user ID --file undo.json --revision REV --digest DIGEST',
  bank: 'bank status|preview|configure|scan|result|receipt|records-query|weekly-deposits|review-list|review-preview|review-commit|accounts-preview|accounts-sync|card-flow-read|classification-status|classification-trial|classification-preview|classification-commit [bank options]',
};

async function run(argv, send = assistant) {
  const [action, ...options] = argv;
  if (!action || action === 'help' || action === '--help') return usage;
  if (!Object.hasOwn(usage, action)) throw new Error('未知操作。运行 housekeeper.cjs help 查看入口。');
  if (action === 'schema') return (await import('../electron/assistant-protocol.mjs')).ASSISTANT_ENTRY_PROTOCOL;
  if (action === 'runtime' || action === 'receipt') {
    const allowed = action === 'runtime' ? ['--root'] : ['--root','--user','--id','--digest'];
    const args = new Map();
    for(let i=0;i<options.length;i+=2) {
      const flag = options[i], value = options[i+1];
      if (!allowed.includes(flag) || args.has(flag) || !value?.trim() || value.startsWith('--')) throw new Error(usage[action]);
      args.set(flag,value);
    }
    if (action === 'runtime') return localServiceEvidence(!args.has('--root'));
    return assistantReceipt(requestRoot('assistant-entry',args.get('--root')),args.get('--id'),args.get('--user'),args.get('--digest'));
  }
  if (action === 'bank') {
    const child = spawnSync(process.execPath, [path.join(__dirname, 'bank-control.cjs'), ...options],
      {stdio: 'inherit', windowsHide: true});
    if (child.error) throw child.error;
    if (child.status !== 0) process.exitCode=child.status??1;
    return;
  }
  async function request(args) {
    const receipt = await send(args, {quiet: true});
    if (!receipt.ok) throw Object.assign(new Error(receipt.error || 'Housekeeper 拒绝了请求'),{receipt:{id:receipt.id,digest:receipt.digest,appVersion:receipt.appVersion,errorCode:receipt.errorCode}});
    if (['commit','undo-commit'].includes(args[0]))
      return {...receipt.result,requestId:receipt.id,requestDigest:receipt.digest,appVersion:receipt.appVersion};
    return receipt.result;
  }
  if (action !== 'apply') return request(argv);
  // Freeze the input for both steps. In particular an edited input file must never select
  // a different historical batch during a retry between preview and commit.
  const values = new Map();
  for (let i = 0; i < options.length;) {
    const name = options[i++];
    if (!['--user','--file','--root','--revision','--start','--min-version','--wait-seconds'].includes(name) || values.has(name)) throw new Error(usage.apply);
    const value = name === '--start' ? true : options[i++];
    if (!value || (typeof value === 'string' && value.startsWith('--'))) throw new Error(usage.apply);
    values.set(name, value);
  }
  if (!values.get('--file') || !values.get('--user')) throw new Error(usage.apply);
  const file = values.get('--file');
  if ((await fs.stat(file)).size > 9 * 1024 * 1024) throw new Error('助手批次超过大小限制。');
  const frozen = path.join(require('node:os').tmpdir(), 'housekeeper-batch-' + crypto.randomUUID() + '.json');
  await fs.copyFile(file, frozen, require('node:fs').constants.COPYFILE_EXCL);
  try {
    const common = ['--user', values.get('--user'), '--file', frozen];
    for(const option of ['--root','--min-version','--wait-seconds'])if(values.has(option))common.push(option,values.get(option));
    const preview = await request(['preview', ...common, ...(values.has('--start') ? ['--start'] : [])]);
    if (!preview.alreadyApplied) {
      if (values.has('--revision') && values.get('--revision') !== preview.baseRevision)
        throw new Error('定位记录后资料有变化。请重新查询，再核对要修改的记录。');
      if (preview.warnings.length) return {
        status: 'needs_review', batchId: preview.batchId, warnings: preview.warnings,
        baseRevision: preview.baseRevision, planDigest: preview.planDigest, applied: 0,
      };
    }
    const result = await request(['commit', ...common, '--revision', preview.baseRevision, '--digest', preview.planDigest]);
    const replayed = preview.alreadyApplied || (result.applied === 0 && result.skipped > 0);
    return {...result, userId: values.get('--user'), status: replayed ? 'already_applied' : 'committed',
      records: preview.operations.map(({module, action, id}) => ({module, action, id}))};
  } finally { await fs.unlink(frozen); }
}

if (require.main === module) run(process.argv.slice(2)).then(value => {
  if (value !== undefined) console.log(typeof value === 'string' ? value : JSON.stringify(value));
  if (process.argv[2] === 'receipt' && value?.ok === false) process.exitCode=1;
}).catch(error => { console.error(JSON.stringify({error: error.message,...error.receipt})); process.exitCode = 1; });
module.exports = {run};
