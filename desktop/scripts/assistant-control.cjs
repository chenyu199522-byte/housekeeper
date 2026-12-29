const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {executable, requestRoot, requestDirectory, backgroundOptions} = require('./assistant-paths.cjs');
const {parseVersion} = require('../electron/control-version.cjs');
const {localServiceEvidence,checkGuardResponse}=require('./control-diagnostics.cjs');

const USAGE = 'node scripts/assistant-control.cjs status|capabilities|primary|query|read|preview|commit|result|undo-preview|undo-commit [--user profile-id] [--file query-or-batch.json] [--batch-id batch-id] [--archive-cover photo.jpg] [--revision preview-revision --digest preview-digest] [--out result.json] [--start] [--root assistant-root]';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

async function prepareCommand(argv) {
  const [action, ...args] = argv;
  if (!['status', 'capabilities', 'primary', 'query', 'read', 'preview', 'commit', 'result','undo-preview','undo-commit'].includes(action)) throw new Error(USAGE);
  const allowed = new Set(['--user', '--file', '--revision', '--digest', '--out', '--root', '--start', '--archive-cover','--min-version','--wait-seconds',
    ...(action==='result'?['--batch-id']:[]),...(action==='primary'?['--space','--device','--confirm']:[])]);
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (!allowed.has(key) || options[key] !== undefined) throw new Error(`Unknown or repeated option: ${key}`);
    if (key === '--start'||key==='--confirm') options[key] = true;
    else {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing value: ${key}`);
      options[key] = args[++i];
    }
  }
  if (!['status','capabilities'].includes(action) && !options['--user']) throw new Error('Run status first, then provide its profile ID with --user.');
  if (options['--archive-cover'] && !['preview', 'commit'].includes(action)) throw new Error('--archive-cover is only supported with preview or commit.');
  const payload = options['--user'] ? {expectedUserId: options['--user']} : {};
  if(action==='primary') {
    if(options['--file']||options['--digest'])throw Error(USAGE);
    const target=options['--device'], space=options['--space'], revision=options['--revision'];
    if(target||space||revision||options['--confirm']){
      if(!options['--confirm']||!/^(self|off|[0-9a-f]{32})$/.test(target||'')||
         !(space==='local'?/^(self|off)$/.test(target)&&/^local-(on|off)$/.test(revision||''):
           /^[a-f0-9]{32}$/.test(space||'')&&/^[a-f0-9]{64}$/.test(revision||'')))
        throw Error('Read primary first, then specify --space, --revision, --device and --confirm.');
      payload.primary={space,revision,target,confirm:true};
    }
  }
  if(options['--batch-id']) {
    if(!/^[\w.-]{1,120}$/.test(options['--batch-id'])) throw new Error('批次编号格式无效。');
    payload.batchId=options['--batch-id'];
  }
  if(action==='undo-preview'||action==='undo-commit') {
    if(!options['--file'] || (await fs.stat(options['--file'])).size>4096) throw new Error('请提供撤回目标 JSON，最多 4096 字节。');
    payload.undo=JSON.parse((await fs.readFile(options['--file'],'utf8')).replace(/^\uFEFF/,''));
  }
  if (action === 'query') {
    if (!options['--file']) throw new Error('Provide the scoped query JSON with --file.');
    const file = options['--file'];
    if ((await fs.stat(file)).size > 65536) throw new Error('Query input exceeds 64 KB.');
    payload.query = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  }
  if (action === 'preview' || action === 'commit') {
    if (!options['--file']) throw new Error('Provide the assistant batch JSON with --file.');
    const source = await fs.readFile(options['--file'], 'utf8');
    if (Buffer.byteLength(source) > 9 * 1024 * 1024) throw new Error('Assistant input exceeds 9 MB.');
    payload.raw = JSON.parse(source.replace(/^\uFEFF/, ''));
    if (options['--archive-cover']) {
      const ops = payload.raw?.operations;
      if (!Array.isArray(ops) || ops.length !== 1 || ops[0]?.module !== 'archives' || !['create','update'].includes(ops[0].action) || !ops[0].data || 'cover' in ops[0].data)
        throw new Error('--archive-cover requires one archive create/update without a cover in its JSON.');
      const file = options['--archive-cover'];
      if ((await fs.stat(file)).size > 2 * 1024 * 1024) throw new Error('Use scripts/prepare-archive-cover.ps1 to make a cover under 2 MB.');
      const bytes = await fs.readFile(file);
      const mime = bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) ? 'png'
        : bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex')) ? 'jpeg'
        : bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP' ? 'webp' : null;
      if (!mime || bytes.length > 2 * 1024 * 1024) throw new Error('Expected a PNG, JPEG or WebP cover up to 2 MB.');
      ops[0].data.cover = 'data:image/' + mime + ';base64,' + bytes.toString('base64');
    }
  }
  if (action === 'commit'||action==='undo-commit') {
    if (!/^[a-f0-9]{64}$/.test(options['--revision'] || '') || !/^[a-f0-9]{64}$/.test(options['--digest'] || ''))
      throw new Error('Commit requires the exact --revision and --digest returned by preview.');
    payload.baseRevision = options['--revision']; payload.planDigest = options['--digest'];
  }
  const command = {version: 1, id: crypto.randomUUID(), action, payload, expiresAt: new Date(Date.now() + 5 * 60000).toISOString()};
  if(options['--min-version']){
    if(!parseVersion(options['--min-version']))throw new Error('最低应用版本格式无效');
    command.minAppVersion=options['--min-version'];
    command.version=2;
  }
  if(options['--wait-seconds']&&(!Number.isInteger(Number(options['--wait-seconds']))||Number(options['--wait-seconds'])<1||Number(options['--wait-seconds'])>300))throw new Error('等待时间须为 1 至 300 秒');
  return {command, options};
}

function publicSummary(response, action, out, responsePath) {
  const value = response.result || {};
  const summary = {id: response.id, digest:response.digest, ok: response.ok, action, responsePath,appVersion:response.appVersion,errorCode:response.errorCode, ...(out ? {out} : {})};
  if (!response.ok) return {...summary, error: response.error};
  // Personal record contents are written only to the chosen file or local receipt.
  if (action === 'status' || action === 'capabilities' || action === 'primary') return {...summary, ...value};
  if (action === 'query') return {...summary, userId:value.userId, module:value.module, total:value.total, offset:value.offset, limit:value.limit, revision:value.revision};
  for (const name of ['userId', 'baseRevision', 'planDigest', 'batchId', 'applied', 'skipped', 'alreadyApplied', 'undone'])
    if (value[name] !== undefined) summary[name] = value[name];
  if (Array.isArray(value.operations)) summary.operations = value.operations.length;
  if (Array.isArray(value.warnings)) summary.warningCount = value.warnings.length;
  const batch=value.batch??value.lastBatch;
  if (action === 'result' && batch) {
    summary.batchId = batch.batchId;
    summary.applied = batch.applied;
    summary.undone = !!batch.undoneAt;
  }
  if (action === 'read') summary.savedReading = true;
  return summary;
}

async function main(argv = process.argv.slice(2), {quiet=false} = {}) {
  const {command, options} = await prepareCommand(argv);
  const root = requestRoot('assistant-entry',options['--root'],options['--start']);
  const requestDir = await requestDirectory(root);
  const responsePath = path.join(root, 'control', 'responses', `${command.id}.json`);
  const bytes = JSON.stringify(command), expected = digest(bytes), temp = path.join(requestDir, `${command.id}.tmp`);
  await fs.writeFile(temp, bytes, {flag: 'wx'});
  await fs.rename(temp, path.join(requestDir, `${command.id}.json`));
  if (options['--start']) {
    const child = spawn(executable, ['--bank-import-background'], backgroundOptions());
    child.on('error', error => console.error(`Unable to open Housekeeper: ${error.message}`));
    child.unref();
  }
  for (let i = 0; i < Number(options['--wait-seconds']||180); i++) {
    let response;
    try { response = JSON.parse(await fs.readFile(responsePath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (response) {
      if (response.id !== command.id || response.digest !== expected) throw new Error('Assistant response identity or digest mismatch.');
      const verified=checkGuardResponse(command,response);
      let out;
      if (options['--out']) {
        out = path.resolve(options['--out']);
        await fs.mkdir(path.dirname(out), {recursive: true});
        const tempOut = `${out}.${crypto.randomUUID()}.tmp`;
        try {
          await fs.writeFile(tempOut, JSON.stringify(verified, null, 2), {flag: 'wx'});
          await fs.rename(tempOut, out);
        } finally { await fs.unlink(tempOut).catch(() => {}); }
      }
      if (!quiet) {
        console.log(JSON.stringify(publicSummary(verified, command.action, out, responsePath), null, 2));
        if (!verified.ok) process.exitCode = 1;
      }
      return verified;
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  const evidence=await localServiceEvidence(!options['--root']);
  throw Object.assign(new Error('未收到本地处理回执，请用原请求编号核验，勿重复提交'),{receipt:{id:command.id,digest:expected,status:'awaiting_acknowledgement',ledgerStatus:'unknown',responsePath,...evidence}});
}

if (require.main === module) main().catch(error => { console.error(JSON.stringify({error:error.message,...error.receipt})); process.exitCode = 1; });
module.exports = {prepareCommand, publicSummary, main};
