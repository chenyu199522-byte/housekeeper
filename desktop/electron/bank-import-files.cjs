const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {atomicJson, readJson} = require('./backup-files.cjs');
const {appVersionDefault,errorCode}=require('./control-errors.cjs');

const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const MAX_BYTES = 20 * 1024 * 1024;

/** File transport only; not enabled by the app until the producer adapter and
 * account bindings are verified. The consumer must commit the idempotency key,
 * ledger mutation AND result in one transaction, returning that result on replay.
 * File-system receipts cannot provide exactly-once accounting on their own.
 */
function createBankImportQueue(root, {validate, backup, verifyBackup, consume, transaction, checkReceipt, appVersion=appVersionDefault, now = () => new Date().toISOString(), stableMs = 1000}) {
  if (!path.isAbsolute(root)) throw new Error('Import root must be absolute');
  for (const fn of transaction ? [validate,transaction] : [validate,backup,verifyBackup,consume]) if (typeof fn !== 'function') throw new Error('Missing import consumer contract');
  const folders = Object.fromEntries(['inbox','processing','processed','failed','receipts','jobs','backups'].map(name => [name,path.join(root,name)]));
  let serial = Promise.resolve(), running = false;
  const observations = new Map();
  const init = async () => {
    for (const folder of [root,...Object.values(folders)]) {
      await fs.mkdir(folder,{recursive:true});
      if ((await fs.lstat(folder)).isSymbolicLink()) throw new Error('Import directories must not be links');
    }
  };
  const list = async folder => (await fs.readdir(folder,{withFileTypes:true}))
    .filter(entry => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.json'))
    .map(entry => entry.name).sort();
  const safeRead = async file => {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Input must be a regular file');
    if (info.size > MAX_BYTES) throw new Error('Import exceeds 20 MB');
    const handle=await fs.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{
      const opened=await handle.stat();
      if(!opened.isFile()||opened.dev!==info.dev||opened.ino!==info.ino)throw new Error('Input changed before reading');
      const bytes=await handle.readFile();
      if(bytes.length>MAX_BYTES)throw new Error('Import exceeds 20 MB');
      return bytes;
    }finally{await handle.close();}
  };
  const move = (file, folder) => fs.rename(file,path.join(folder,path.basename(file)));
  const finalizeSuccess = async receipt => {
    if (receipt.status !== 'completed') return;
    const file = path.join(root,'last-success.json'), prior = await readJson(file,null);
    if (!prior || prior.at < receipt.at) await atomicJson(file,{fileDigest:receipt.fileDigest,batchId:receipt.batchId,at:receipt.at});
  };
  const run = async () => {
    await init();
    // Rename claims a completed file before parsing. Leftover claims are always
    // scanned first after restart; producers publish with .tmp -> .json rename.
    for (const name of await list(folders.inbox)) {
      const file = path.join(folders.inbox,name), info = await fs.stat(file);
      const signature = `${info.size}:${info.mtimeMs}`, prior = observations.get(name);
      if (!prior || prior.signature !== signature) { observations.set(name,{signature,at:Date.now()}); if(stableMs > 0) continue; }
      else if (Date.now()-prior.at < stableMs) continue;
      await fs.rename(file,path.join(folders.processing,`${crypto.randomUUID()}.json`));
      observations.delete(name);
    }
    const results = [];
    for (const name of await list(folders.processing)) {
      const file = path.join(folders.processing,name);
      let key = `invalid-${name.slice(0,-5)}`, batch, bytes;
      try {
        bytes = await safeRead(file);
        key = digest(bytes);
        batch = await validate(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')));
      } catch (error) {
        if(errorCode(error)==='unavailable'||errorCode(error)==='profile_mismatch'){
          const priorJob=await readJson(path.join(folders.jobs,`${key}.json`),{});
          const retry={...priorJob,fileDigest:key,appVersion,status:'retryable',stage:'validation',lastAttemptAt:now(),errorCode:errorCode(error),lastError:String(error.message||error)};
          await atomicJson(path.join(folders.jobs,`${key}.json`),retry);results.push({...retry,error:retry.lastError});continue;
        }
        const previous=await readJson(path.join(folders.receipts,`${key}.json`),null);
        if(previous&&['completed','needs_review'].includes(previous.status)){
          // A validator change cannot erase a previously acknowledged commit of the same bytes.
          await move(file,folders.failed);results.push({fileDigest:key,appVersion,status:'rejected',errorCode:'validation_failed',error:String(error.message||error)});continue;
        }
        const prior=await readJson(path.join(folders.jobs,`${key}.json`),null);
        if(prior?.attempts>0){
          // A past commit may have lost its acknowledgement. New validation failure cannot disprove it.
          const retry={...prior,fileDigest:key,appVersion,status:'retryable',stage:'validation',lastAttemptAt:now(),errorCode:'revalidation_failed',lastError:String(error.message||error)};
          await atomicJson(path.join(folders.jobs,`${key}.json`),retry);results.push({...retry,error:retry.lastError});continue;
        }
        const receipt = {fileDigest:key,appVersion,status:'rejected',at:now(),errorCode:'invalid_source',error:String(error.message || error),ledgerChanged:false};
        await atomicJson(path.join(folders.receipts,`${key}.json`),receipt);
        if(prior)await atomicJson(path.join(folders.jobs,`${key}.json`),{...prior,...receipt});
        await move(file,folders.failed);
        results.push(receipt);
        continue;
      }
      const jobFile = path.join(folders.jobs,`${key}.json`);
      const receiptFile = path.join(folders.receipts,`${key}.json`);
      let job = await readJson(jobFile,{attempts:0,status:'queued'});
      const completed = await readJson(receiptFile,null);
      if (completed && ['completed','needs_review'].includes(completed.status) && (!checkReceipt || await checkReceipt(key))) {
        await atomicJson(jobFile,{...job,status:completed.status,lastError:null});
        await finalizeSuccess(completed);
        await move(file,folders.processed);
        const {replayedBankResult}=await import('./bank-replay.mjs');
        results.push(replayedBankResult(completed));
        continue;
      }
      job = {...job,fileDigest:key,batchId:batch.batchId,appVersion,attempts:(job.attempts||0)+1,status:'processing',stage:'commit',lastAttemptAt:now()};
      await atomicJson(jobFile,job);
      try {
        // A retry may be recovering a committed ledger operation. Its original
        // verified pre-import backup must remain associated with that operation.
        if (!transaction && !job.backup) {
          const evidence = await backup({key,batch,folder:folders.backups});
          await verifyBackup(evidence);
          job = {...job,backup:evidence};
          await atomicJson(jobFile,job);
        } else if (!transaction) await verifyBackup(job.backup);
        if (digest(await safeRead(file)) !== key) throw new Error('Claimed file changed; producer must publish immutable files');
        // Production coordinates snapshot+commit inside the renderer's existing
        // finance write queue. The standalone consumer contract is also testable.
        const result = transaction ? await transaction({key,batch}) : await consume({key,batch,backup:job.backup});
        if (!result || !['completed','needs_review'].includes(result.status)) throw new Error('Consumer did not return a durable import result');
        for (const name of ['added','updated','skipped','failed','pending','review'])
          if (!Number.isSafeInteger(result[name]) || result[name]<0) throw new Error('Consumer counts are invalid');
        if (['added','updated','skipped','failed','pending','review'].reduce((sum,name)=>sum+result[name],0) !== batch.transactions.length) throw new Error('Consumer counts do not cover the full batch');
        if (result.status === 'completed' && (result.failed || result.pending || result.review)) throw new Error('Incomplete batch cannot be reported as completed');
        const {replayed, ...committed} = result;
        const receipt = {...committed,appVersion,fileDigest:key,batchId:batch.batchId,at:now(),attempts:job.attempts};
        await atomicJson(receiptFile,receipt);
        await atomicJson(jobFile,{...job,status:result.status,lastError:null});
        await finalizeSuccess(receipt);
        await move(file,folders.processed);
        results.push(replayed ? (await import('./bank-replay.mjs')).replayedBankResult(receipt) : receipt);
      } catch (error) {
        // Keep the claimed original. Never mark success or discard a committed
        // operation just because writing its acknowledgement failed.
        job = {...job,status:'retryable',errorCode:errorCode(error),lastError:String(error.message || error)};
        await atomicJson(jobFile,job);
        results.push({fileDigest:key,batchId:batch.batchId,appVersion,status:'retryable',errorCode:job.errorCode,error:job.lastError});
      }
    }
    return results;
  };
  return {
    folders,
    async result(key) {
      if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw new Error('需要完整的小写 SHA-256 文件摘要');
      await init();
      async function exact(folder){
        try {
          const data=JSON.parse((await safeRead(path.join(folder,`${key}.json`))).toString('utf8'));
          if(data.fileDigest!==key)throw new Error('银行回执文件摘要不一致');
          return data;
        }catch(error){if(error.code==='ENOENT')return null;throw error;}
      }
      const receipt=await exact(folders.receipts),job=await exact(folders.jobs);
      if(receipt&&['completed','needs_review'].includes(receipt.status)){
        if(checkReceipt&&!(await checkReceipt(key)))return {fileDigest:key,status:'unverified',ledgerStatus:'unknown'};
        return {fileDigest:key,status:receipt.status,ledgerStatus:'committed',receipt};
      }
      if(job&&['retryable','processing'].includes(job.status))return {fileDigest:key,status:job.status,ledgerStatus:'unknown',
        appVersion:job.appVersion,attempts:job.attempts,lastAttemptAt:job.lastAttemptAt,error:job.lastError,errorCode:job.errorCode};
      if(receipt?.status==='rejected')return {fileDigest:key,status:'rejected',ledgerStatus:'rejected_before_commit',receipt};
      return {fileDigest:key,status:'not_found',ledgerStatus:'unknown'};
    },
    scan() {
      const operation=serial.catch(()=>{}).then(async()=>{
        running=true;
        try { return await run(); } finally { running=false; }
      });
      serial=operation;
      return operation;
    },
    async status({history=false}={}) {
      await init();
      const extra=history?await require('./bank-import-status.cjs').bankFileHistory(folders,list,safeRead):{};
      return {root,...extra,running,lastSuccess:await readJson(path.join(root,'last-success.json'),null),
        waiting:(await list(folders.inbox)).length,processing:(await list(folders.processing)).length};
    },
  };
}

module.exports = {createBankImportQueue};
