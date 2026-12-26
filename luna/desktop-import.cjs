'use strict';
// First migration only. Never merge a backup into a live profile or post transactions.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const runtime=require('./runtime.cjs');
const {readDesktop}=require('./desktop-reader.cjs');
const recordKey='luna_desktop_import_v1';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false});
const hash=s=>createHash('sha256').update(s).digest('hex');

function summarize(data,canonical) {
  const counts={},digests={};
  for(const [key,rows] of Object.entries(data)){
    check(Array.isArray(rows),'迁移集合无效。');
    counts[key]=rows.length;
    digests[key]=hash(canonical(rows));
  }
  const totals={incomeCents:0,expenseCents:0};
  for(const tx of data.transactions){
    const field=tx.type==='income'?'incomeCents':'expenseCents';
    const cents=Math.round(tx.amount*100);
    check(['income','expense'].includes(tx.type)&&Number.isSafeInteger(cents)&&cents>=0&&
      Number.isSafeInteger(totals[field]+cents),'流水汇总超过精确范围。');
    totals[field]+=cents;
  }
  const [p]=data.users;
  const n=list=>Array.isArray(list)?list.length:0;
  const nested={accounts:n(p.financeAccounts),transfers:n(p.financeAccountTransfers),
    walletCards:n(p.cardFlow?.walletProfiles),bankRecords:n(p.bankImport?.records),
    rewardAccounts:n(p.rewardAssets?.accounts),rewardChanges:n(p.rewardAssets?.changes),
    assistantEntries:n(p.assistantEntries),workDays:data.ubLedger.reduce((sum,row)=>sum+n(row.daily),0)};
  return {counts,nested,totals,currency:p.currency??'USD',digests,dataSha256:hash(canonical(digests))};
}
function compare(summary,actual,canonical) {
  const mismatches=Object.keys(summary.digests).filter(k=>summary.digests[k]!==actual.digests[k]);
  check(!mismatches.length && canonical(summary)===canonical(actual),
    '逐项核对失败或导入后资料已有变化。没有覆盖记录。差异集合 '+mismatches.join(', '));
}
async function readBack(db,id,expected,canonical) {
  check(runtime.validate(db)===id,'资料归属不符。');
  const rt=runtime.attach(db,false,id,runtime.verifiedBridge());
  try{
    const data=await rt.bridge.exportLunaDesktop();
    compare(expected,summarize(data,canonical),canonical);
    const saved=JSON.parse(rt.kv.getItem(recordKey));
    check(saved?.userId===id&&saved.dataSha256===expected.dataSha256,'迁移回执校验失败。');
    return saved;
  }finally{rt.detach()}
}
function checkTarget() {
  check(process.env.LUNA_HOME&&path.isAbsolute(process.env.LUNA_HOME)&&runtime.root!==path.parse(runtime.root).root,
    '请显式指定新的私有目录 LUNA_HOME（绝对路径）。请勿先 init。');
}
async function stage(source,id,canonical,zone,file) {
  const db=file?runtime.connect(file,true):new DatabaseSync(':memory:',{allowExtension:false});
  let summary,receipt;
  try{
    if(!file)db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE');
    runtime.seedDatabase(db,id);
    const rt=runtime.attach(db,true,id,runtime.verifiedBridge());
    try{
      const prepared=await rt.bridge.prepareLunaDesktop(source.payload,id);
      check(prepared.userId===id,'迁移资料不一致。');
      summary=summarize(prepared.data,canonical);
      const imported=await rt.bridge.importLunaDesktop(source.payload,id);
      check(imported.userId===id,'写入归属不一致。');
      compare(summary,summarize(imported.data,canonical),canonical);
      receipt={userId:id,sha256:source.sha256,...summary,omitted:prepared.omitted,timeZone:zone};
      rt.kv.setItem(recordKey,JSON.stringify(receipt));
      if(zone)rt.kv.setItem('luna_local_zone_v1',zone);
      db.prepare('UPDATE identity SET sha=? WHERE id=1').run(runtime.checksum(db));
      db.exec('COMMIT');
    }finally{rt.detach()}
    if(!file)await readBack(db,id,summary,canonical);
  }finally{db.close()}
  if(file){
    // Verify through a new connection, including SQLite integrity, owner and each business field.
    const reopened=runtime.connect(file,false);
    try{await readBack(reopened,id,summary,canonical)}finally{reopened.close()}
  }
  return receipt;
}
async function installed(source,id,canonical,mode,zone) {
  const result=await runtime.withRuntime({},async rt=>{
    const receipt=JSON.parse(rt.kv.getItem(recordKey));
    check(rt.userId===id&&receipt?.userId===id&&receipt.sha256===source.sha256,
      '目标目录已有其他资料或不同版本的备份。请保留原库，另选空目录。');
    check(!zone||receipt.timeZone===zone,'已迁移资料的时区不同。请单独核对时区。');
    const prepared=await rt.bridge.prepareLunaDesktop(source.payload,id);
    const summary=summarize(prepared.data,canonical);
    check(summary.dataSha256===receipt.dataSha256,'与原迁移回执不匹配。请保留原资料。');
    const actual=summarize(await rt.bridge.exportLunaDesktop(),canonical);
    if(mode==='verify')compare(summary,actual,canonical);
    return {profiles:[receipt],verified:actual.dataSha256===receipt.dataSha256,
      changedSinceImport:actual.dataSha256!==receipt.dataSha256};
  });
  return {...result,userId:id,written:0,replayed:mode==='apply'};
}
function syncDirectory(dir){
  if(process.platform==='win32')return;
  const fd=fs.openSync(dir,'r');
  try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
}
async function desktopImport(argv,take,input){
  const args=[...argv],mode=args.shift();
  const file=take(args,'--file'),id=take(args,'--user'),digest=take(args,'--sha256');
  const confirm=take(args,'--confirm',true),zone=take(args,'--zone');
  check(!args.length && ['preview','apply','verify'].includes(mode) && !!file&&path.isAbsolute(file),
    '请使用 desktop-import preview|apply|verify --file <完整备份 JSON 绝对路径>。');
  check((mode==='apply')===confirm,'仅写入时需要确认 --confirm。');
  if(mode!=='preview'){
    checkTarget();
    check(runtime.validOwner(id)&&/^[0-9a-f]{64}$/.test(digest||''),'请先预览并指定 --user 和 --sha256。');
  }
  if(zone){
    check(/^[A-Za-z][\w/+-]{0,79}$/.test(zone),'无效时区。');
    try{new Intl.DateTimeFormat('en',{timeZone:zone})}catch{throw Error('请选择有效的 IANA 时区。')}
  }
  const body=await input();
  check(Object.keys(body).every(k=>k==='password')&&
    (body.password===undefined||typeof body.password==='string'),'仅支持通过私有标准输入传入备份密码。');
  const source=await readDesktop(file,body.password);
  check(!digest||digest===source.sha256,'文件与预览不同，请重新核对原件。');
  const {canonical}=await import('./backup-format.mjs');
  const owners=source.payload.data.users.map(p=>p.id);
  check(!id||owners.includes(id),'备份中没有指定的个人资料。');
  const common={mode,sha256:source.sha256,protected:source.protected,sourceVersion:source.payload.appVersion,
    profileCount:owners.length,sourceScope:source.payload.scope};
  if(mode==='preview'){
    const profiles=[];
    for(const owner of id?[id]:owners){
      profiles.push(await stage(source,owner,canonical,zone||null));
    }
    return {...common,profiles,written:0,replayed:false,verified:true,
      needsSelection:!id&&owners.length>1,previewOnly:true};
  }
  if(mode==='verify'||stat(runtime.primary)){
    return {...common,...await installed(source,id,canonical,mode,zone)};
  }
  runtime.folder(runtime.root,true);
  check(fs.readdirSync(runtime.root).length===0,'导入仅允许使用全新空目录，不能合并或替换现有资料。');
  const tmp=runtime.temporary(runtime.root);
  let receipt;
  try{
    receipt=await stage(source,id,canonical,zone||null,tmp);
    check(fs.readdirSync(runtime.root).every(name=>name===path.basename(tmp)),
      '目标目录发生变化，已停止。请核对其他操作。');
    // Atomic, no-clobber publication. No partly loaded ledger is ever active.
    fs.linkSync(tmp,runtime.primary);
  }finally{fs.unlinkSync(tmp)}
  syncDirectory(runtime.root);
  const result={...common,userId:id,profiles:[receipt],written:1,replayed:false,verified:true,
    syncEnabled:false,cloudEnabled:false,alertsEnabled:false};
  try{
    const backup=await require('./secure-backup.cjs').autoBackup(id);
    result.backup={ok:backup.files.length>0,copies:backup.files.length};
  }catch{
    result.backup={ok:false,error:'迁移已完成，首次加密备份失败。请检查 secure-backup status，再单独运行 secure-backup run。'};
  }
  return result;
}
module.exports={desktopImport};
