'use strict';
// A single, additive intake of a frozen Windows finance projection. No deletes.
// Financial rows and work reports form one transaction, including AI receipts.
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {mergeBank}=require('./cutover-bank.cjs');
const {canonical}=require('./backup-format.mjs');
const hash=x=>createHash('sha256').update(canonical(x)).digest('hex');
const stamp=pairs=>hash([...pairs].sort(([a],[b])=>a<b?-1:a>b?1:0));
const tx='c/transactions/', dayKey='c/ubLedger/%40', batch='u/assistantEntries/';
const without=(o,...fields)=>Object.fromEntries(Object.entries(o).filter(([k])=>!fields.includes(k)));
const facts=o=>without(o,'createdAt','updatedAt');
function need(condition,reason,key){
  if(!condition)throw Object.assign(Error('请先核对差异 / Review before cutover: '+reason),
    {code:'CUTOVER_CONFLICT',reason,ref:key?hash(key).slice(0,16):undefined});
}
const ledger=map=>[...map].filter(([k])=>k.startsWith(tx)).map(([,v])=>v);
function totals(map){
  const rows=ledger(map);
  let expenseCents=0,incomeCents=0;
  for(const r of rows){
    const cents=Math.round(r.amount*100);
    need(Number.isSafeInteger(cents)&&['income','expense'].includes(r.type),'invalid-money',r.id);
    if(r.type==='income')incomeCents+=cents;else expenseCents+=cents;
  }
  need(Number.isSafeInteger(incomeCents)&&Number.isSafeInteger(expenseCents),'money-overflow');
  return {transactions:rows.length,expenseCents,incomeCents,daily:map.get(dayKey)?.daily.length||0};
}
function dailyIndex(state){
  const ids=new Map(),slots=new Map();
  for(const r of state?.daily??[]){
    const slot=JSON.stringify([r.platform||'uber',r.date]);
    need(Number.isSafeInteger(r.id)&&r.id>0&&!ids.has(r.id)&&!slots.has(slot),'ambiguous-work-day',slot);
    ids.set(r.id,r);slots.set(slot,r);
  }
  return {ids,slots};
}
function reports(out,incoming,counts){
  const state=out.get(dayKey), desk=incoming.get(dayKey),ids=new Map();
  if(!desk)return ids;
  incoming.delete(dayKey);
  const b=dailyIndex(desk);
  if(!state){
    out.set(dayKey,desk);counts.daysAdded=desk.daily.length;
    for(const id of b.ids.keys())ids.set(String(id),String(id));
    return ids;
  }
  const a=dailyIndex(state);
  const rest=s=>without(s,'daily','nextIds','revision');
  need(equal(rest(state),rest(desk))&&equal(without(state.nextIds,'daily'),without(desk.nextIds,'daily')),
    'work-vehicle-settings-or-settlements');
  const result=structuredClone(state);
  let next=Math.max(1,state.nextIds.daily||1,desk.nextIds.daily||1);
  for(const id of [...a.ids.keys(),...b.ids.keys()])next=Math.max(next,id+1);
  for(const [slot,r] of b.slots){
    const old=a.slots.get(slot);
    if(old){
      need(equal(without(facts(old),'id'),without(facts(r),'id')),'different-same-work-day',slot);
      ids.set(String(r.id),String(old.id));counts.daysMatched++;
    }else{
      const id=a.ids.has(r.id)?next++:r.id;
      need(Number.isSafeInteger(id)&&Number.isSafeInteger(next),'work-id-limit');
      ids.set(String(r.id),String(id));counts.daysAdded++;
      result.daily.push({...r,id});
    }
  }
  if([...ids].some(([a,b])=>a!==b)){
    need(!(desk.settlements?.length||desk.archivedSettlements?.length||desk.timeUsage||
      Object.keys(desk.importMaps??{}).length),'work-linked-identities');
  }
  if(counts.daysAdded){
    result.nextIds.daily=next;
    result.revision=Math.max(state.revision,desk.revision)+1;
    out.set(dayKey,result);
  }
  return ids;
}
function validateDays(map){
  const {ids}=dailyIndex(map.get(dayKey)), evidence=new Set();
  for(const row of ledger(map)){
    if(row.sourceType!=='uber_daily')continue;
    const match=/^([1-9]\d*)(:cash)?$/.exec(row.sourceId);
    const daily=match&&ids.get(Number(match[1]));
    need(daily&&row.date===daily.date&&(row.platform||'uber')===(daily.platform||'uber')&&
      row.type==='income'&&!evidence.has(row.sourceId),'orphan-or-duplicate-work-income',row.id);
    const cash=daily.cashTipIncome||0;
    const amount=match[2]?cash:(daily.totalIncome??daily.income)-cash;
    need(Math.round((row.originalAmount??row.amount)*100)===Math.round(amount*100),'work-amount',row.id);
    evidence.add(row.sourceId);
  }
  for(const [id,r] of ids){
    const cash=r.cashTipIncome||0;
    if((r.totalIncome??r.income)>cash)need(evidence.has(String(id)),'missing-work-income',String(id));
    if(cash>0)need(evidence.has(id+':cash'),'missing-cash-tips',String(id));
  }
}
// Transfer only explicitly linked IDs. Never rewrite a free text value or a raw bank payload.
function linkIds(value,days,transactions){
  if(!value||typeof value!=='object')return value;
  if(Array.isArray(value))return value.map(v=>linkIds(v,days,transactions));
  return Object.fromEntries(Object.entries(value).map(([k,v])=>{
    if(k==='raw')return [k,v];
    if(typeof v==='string'&&(/transactionId$/i.test(k)||(k==='id'&&value.module==='transactions')))
      return [k,transactions.get(v)??v];
    if(k==='id'&&value.module==='workIncome')return [k,days.get(v)??v];
    if((k==='dailyId'||k==='dailyRecordId')&&typeof v==='number')return [k,Number(days.get(String(v))??v)];
    return [k,linkIds(v,days,transactions)];
  }));
}
function source(r){return r.sourceId?JSON.stringify([r.sourceType,r.sourceId]):undefined}
const bankRow=x=>x.statementLines?.length||x.sourceType==='statement_import';
function shapeKeys(r,range=0){
  const keys=new Set();
  const add=(date,cents)=>{
    const day=Date.parse(date.slice(0,10))/86400000;
    need(Number.isInteger(day),'invalid-ledger-date',r.id);
    for(let n=-range;n<=range;n++)keys.add(JSON.stringify([r.type,day+n,cents,r.assetAccountId||null]));
  };
  add(r.date,Math.round(r.amount*100));
  if(r.assetDate)add(r.assetDate,Math.round(r.amount*100));
  for(const line of r.statementLines||[])add(line.date,line.amountCents);
  return keys;
}
function plan(cloudPairs,desktopPairs){
  const original=new Map(cloudPairs),input=new Map(desktopPairs);
  const before=totals(original),windows=totals(input);
  need(original.get('p/currency')&&input.get('p/currency')===original.get('p/currency'),'currency');
  const merged=mergeBank(cloudPairs,desktopPairs);
  const out=new Map(merged.cloud), incoming=new Map(merged.desktop);
  const counts={...merged.counts,daysAdded:0,daysMatched:0,ordinaryAdded:0,platformAdded:0,remapped:0};
  const days=reports(out,incoming,counts);
  const refs=new Map(),origins=new Map(),shapes=new Map();
  const remember=(r,existing=false)=>{
    const src=source(r);
    if(src){need(!origins.has(src),'multiple-source',src);origins.set(src,r)}
    if(!existing)return;
    for(const key of shapeKeys(r)){
      if(!shapes.has(key))shapes.set(key,[]);
      shapes.get(key).push(r);
    }
  };
  for(const r of ledger(out))remember(r,original.has(tx+encodeURIComponent(r.id)));
  const checkSimilar=r=>{
    const label=x=>x.description?.normalize('NFKC').trim().toLowerCase();
    const exact=shapeKeys(r);
    for(const key of shapeKeys(r,3))for(const other of shapes.get(key)??[]){
      if(r.id===other.id||source(r)&&source(other)&&r.sourceType===other.sourceType)continue;
      if(bankRow(r)||bankRow(other))need(false,'possible-manual-duplicate',r.id);
      if(exact.has(key))need(label(r)!==label(other),'possible-manual-duplicate',r.id);
    }
  };
  for(const r of ledger(out))if(!original.has(tx+encodeURIComponent(r.id)))checkSimilar(r);
  const additions=[];
  for(const [k,item] of incoming){
    if(!k.startsWith(tx))continue;
    incoming.delete(k);
    let row=item;
    if(row.sourceType==='uber_daily'){
      const m=/^(\d+)(:cash)?$/.exec(row.sourceId);
      need(m&&days.has(m[1]),'missing-work-day',k);
      row={...row,sourceId:days.get(m[1])+(m[2]||'')};
    }
    const old=origins.get(source(row));
    if(old){
      need(equal(without(facts(old),'id'),without(facts(row),'id')),'different-source-facts',k);
      refs.set(item.id,old.id);continue;
    }
    const collision=out.get(k);
    if(collision&&equal(facts(collision),facts(row))&&!/^\d+$/.test(row.id))continue;
    if(collision||row.sourceType==='uber_daily'&&row.sourceId!==item.sourceId){
      need(!row.statementLines?.length&&(row.sourceType==='uber_daily'||(/^\d+$/.test(row.id)&&
        (!row.sourceType||row.sourceType==='manual')&&collision.date!==row.date)),'transaction-identity',k);
      row={...row,id:'cutover:'+hash([row.id,row.date,row.sourceId??null])};counts.remapped++;
    }
    checkSimilar(row);
    const key=tx+encodeURIComponent(row.id);
    need(!out.has(key),'transaction-identity',key);
    refs.set(item.id,row.id);out.set(key,row);remember(row);additions.push(key);
    if(row.sourceType==='uber_daily')counts.platformAdded++;else counts.ordinaryAdded++;
  }
  for(const k of additions)out.set(k,linkIds(out.get(k),days,refs));
  const transferKey=r=>JSON.stringify([r.fromAccountId,r.toAccountId,r.amountCents]);
  const dates=r=>[r.date,r.fromDate,r.toDate].filter(Boolean).map(d=>Date.parse(d));
  const transfers=new Map(),legs=new Set();
  for(const [k,r] of original)if(k.startsWith('u/financeAccountTransfers/')){
    const key=transferKey(r);
    if(!transfers.has(key))transfers.set(key,[]);
    transfers.get(key).push(r);
    for(const id of r.sourceKeys||[])legs.add(id);
  }
  for(const [k,value] of incoming){
    const item=linkIds(value,days,refs);
    if(k.startsWith('u/financeAccountTransfers/')&&!out.has(k)){
      need(!item.sourceKeys?.some(id=>legs.has(id)),'duplicate-transfer-source',k);
      for(const old of transfers.get(transferKey(item))??[]){
        const margin=old.sourceKeys?.length||item.sourceKeys?.length?3*86400000:0;
        need(!dates(old).some(d=>dates(item).some(other=>Math.abs(d-other)<=margin)),'possible-duplicate-payment',k);
      }
    }
    if(!out.has(k)){out.set(k,item);continue}
    const prior=out.get(k);
    if(equal(prior,item))continue;
    if(k.startsWith(batch)&&equal(without(prior,'createdAt'),without(item,'createdAt')))continue;
    need(false,k.startsWith(batch)?'same-command-different-result':'different-'+k.split('/')[1],k);
  }
  validateDays(out);
  const changes=[...out].filter(([k,v])=>!equal(v,original.get(k)));
  const byModule={};
  for(const [k] of changes){
    const module=k.split('/')[1];
    byModule[module]=(byModule[module]||0)+1;
  }
  return {changes,output:stamp(out),report:{before,windows,after:totals(out),counts,byModule,
    currency:out.get('p/currency'),wouldWrite:changes.length}};
}
module.exports={plan,stamp,hash,totals};
