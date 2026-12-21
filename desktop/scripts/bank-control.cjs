const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {executable,requestRoot,requestDirectory,backgroundOptions}=require('./assistant-paths.cjs');
const {parseVersion}=require('../electron/control-version.cjs');
const {bankReceipt,writeReceipt,localServiceEvidence,checkGuardResponse}=require('./control-diagnostics.cjs');
async function main(){
  const [action,...args]=process.argv.slice(2),option=n=>{const i=args.indexOf(n);return i<0?undefined:args[i+1];};
  const allowed=action==='receipt'?['--id','--user','--digest','--root','--out']:['--file','--out','--root','--user','--digest','--start','--min-version','--wait-seconds'];
  const seen=new Set();
  for(let i=0;i<args.length;i++){
    const k=args[i];if(!allowed.includes(k)||seen.has(k))throw new Error('Unknown or repeated option: '+k);
    seen.add(k);if(k!=='--start'&&(!args[++i]||args[i].startsWith('--')))throw new Error(k+' requires a value');
  }
  const root=requestRoot('bank-import',option('--root'),args.includes('--start'));
  if(action==='receipt'){
    const {value,bytes}=await bankReceipt(root,option('--id'),option('--user'),option('--digest'));
    if(option('--out')){
      const responseFile=await writeReceipt(bytes||JSON.stringify(value,null,2),option('--out'));
      console.log(JSON.stringify({id:value.id,ok:value.ok,appVersion:value.appVersion,errorCode:value.errorCode,status:value.status,responseFile}));
    }else console.log(JSON.stringify(value,null,2));
    if(value.ok===false)process.exitCode=1;
    return;
  }
  const actions=['status','preview','configure','scan','result','review-list','review-preview','review-commit','accounts-preview','accounts-sync','card-flow-read','classification-status','classification-trial','classification-preview','classification-commit','records-query','weekly-deposits'];
  if(!actions.includes(action))throw new Error('Usage: node scripts/bank-control.cjs '+actions.join('|')+' [--file input.json] [--out response.json] [--start] [--root import-root]');
  if(args.includes('--out')&&(!option('--out')||option('--out').startsWith('--')))throw new Error('--out requires a response file path');
  const payload=option('--file')?JSON.parse((await fs.readFile(option('--file'),'utf8')).replace(/^\uFEFF/,'')):{};
  if(option('--user')){
    if(payload.userId&&payload.userId!==option('--user'))throw new Error('文件与 --user 的目标资料不一致');
    payload.userId=option('--user');
  }
  if(option('--digest')){
    if(action!=='result'||!/^[a-f0-9]{64}$/.test(option('--digest'))||payload.fileDigest&&payload.fileDigest!==option('--digest'))throw new Error('文件摘要不一致或无效');
    payload.fileDigest=option('--digest');
  }
  if(option('--min-version')&&!parseVersion(option('--min-version')))throw new Error('最低应用版本格式无效');
  const seconds=Number(option('--wait-seconds')||180);
  if(!Number.isInteger(seconds)||seconds<1||seconds>300)throw new Error('--wait-seconds 应为 1 至 300');
  if(payload.sourceFile){payload.raw=JSON.parse((await fs.readFile(payload.sourceFile,'utf8')).replace(/^\uFEFF/,''));delete payload.sourceFile;}
  const id=crypto.randomUUID(),command={version:1,id,action,payload,expiresAt:new Date(Date.now()+5*60000).toISOString()};
  // Older processors reject envelope v2 before invoking even an existing write action.
  if(option('--min-version')){command.version=2;command.minAppVersion=option('--min-version');}
  const requestDir=await requestDirectory(root),response=path.join(root,'control','responses',`${id}.json`);
  const temp=path.join(requestDir,`${id}.tmp`);await fs.writeFile(temp,JSON.stringify(command),{flag:'wx'});await fs.rename(temp,path.join(requestDir,`${id}.json`));
  if(args.includes('--start')){
    const child=spawn(executable,['--bank-import-background'],backgroundOptions());child.on('error',e=>console.error(e.message));child.unref();
  }
  for(let i=0;i<seconds;i++){
    try{
      const bytes=await fs.readFile(response),stored=JSON.parse(bytes.toString('utf8'));
      const expected=crypto.createHash('sha256').update(JSON.stringify(command)).digest('hex');
      if(stored.id!==id||stored.digest!==expected)throw new Error('Control response identity mismatch');
      const result=checkGuardResponse(command,stored);
      if(option('--out')){
        const output=path.resolve(option('--out'));
        await fs.mkdir(path.dirname(output),{recursive:true});
        if(output!==path.resolve(response)){
          const tempOut=`${output}.${crypto.randomUUID()}.tmp`;
          try{await fs.writeFile(tempOut,result===stored?bytes:JSON.stringify(result),{flag:'wx'});await fs.rename(tempOut,output);}
          finally{await fs.unlink(tempOut).catch(()=>{});}
        }
        console.log(JSON.stringify({id,ok:result.ok,appVersion:result.appVersion,errorCode:result.errorCode,responseFile:output}));
      }else console.log(JSON.stringify(result,null,2));
      if(!result.ok)process.exitCode=1;return;
    }
    catch(e){if(e.code!=='ENOENT')throw e;}
    await new Promise(r=>setTimeout(r,1000));
  }
  console.log(JSON.stringify({id,digest:crypto.createHash('sha256').update(JSON.stringify(command)).digest('hex'),status:'awaiting_acknowledgement',
    acknowledged:false,ledgerStatus:'unknown',...await localServiceEvidence(!option('--root')),lookup:'bank receipt --id '+id}));
  process.exitCode=2;
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
