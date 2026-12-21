import type {StatementLine, Transaction, User} from '../types';
import {validateAccountLink} from './financeAccountModel';
import {bankSourceFingerprint,reconcileBankBatch, type BankRecord} from './bankImportState';

export interface VerifiedBankRestoreRows {fileName:string;digest:string;rows:Transaction[];}
export interface BankLinkRestoreDecision {
  key:string;additionalKeys?:string[];incomeIds?:string[];
  restoreEvidence?:{fileName:string;digest:string};
}
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const identity=(t:Transaction)=>[t.userId,t.id,t.type,t.sourceType,t.sourceId,t.amount,t.date,t.assetAccountId,t.assetDate];
const savedRows=(record:BankRecord)=>record.payoutGroup?.appliedRows||(record.applied?[record.applied]:[]);

/** Only restores absent allocations from a verified native backup and matching prior review evidence. */
export function restoreBankLinks(user:User,rows:Transaction[],decision:BankLinkRestoreDecision,evidence?:VerifiedBankRestoreRows) {
  const reference=decision.restoreEvidence,ids=decision.incomeIds||[],keys=[decision.key,...(decision.additionalKeys||[])];
  if(!reference||!evidence||reference.fileName!==evidence.fileName||reference.digest!==evidence.digest)
    throw new Error('恢复到账关联必须读取并校验原完整备份。');
  if(!ids.length||ids.length>100||keys.length>200||new Set(ids).size!==ids.length||new Set(keys).size!==keys.length)
    throw new Error('恢复范围为空、过大或重复。');
  const state=user.bankImport;
  const selected=keys.map(key=>state?.records.find(r=>r.key===key));
  if(selected.some(r=>!r||r.state!=='review'||r.source.pending))throw new Error('只恢复当前待核对的正式到账来源。');
  const records=selected as BankRecord[],expected=new Map<string,Map<string,StatementLine>>();
  for(const record of records){
    if(!record.payoutGroup){
      const line=record.applied?.statementLines?.find(l=>l.key===record.source.key);
      const binding=state!.bindings.find(b=>b.sourceAccountId===record.source.accountId);
      if(record.legacyKey||record.transactionId!==record.applied?.id||!line||line.fingerprint!==bankSourceFingerprint(record.source)||
        line.amountCents!==record.source.cents||line.date!==record.source.postedDate||line.accountId!==binding?.accountId)
        throw new Error('原来源指纹、金额、到账日期或绑定已变化，不能恢复。');
    }
    const snapshots=savedRows(record).filter(t=>t.userId===user.id&&t.sourceType==='uber_daily'&&t.statementLines?.length);
    if(!snapshots.length)throw new Error('来源缺少原已确认的运营到账分配。');
    for(const saved of snapshots){
      if(!ids.includes(saved.id))throw new Error('必须完整恢复所选来源关联的运营收入。');
      const current=rows.find(t=>t.id===saved.id&&t.userId===user.id);
      if(!current||!equal(identity(current),identity(saved)))throw new Error('原收入金额、日期、来源或账户已变化，不能恢复。');
      const lines=expected.get(saved.id)||new Map<string,StatementLine>();
      for(const line of saved.statementLines!){
        if(lines.has(line.key)&&!equal(lines.get(line.key),line))throw new Error('历史分配证据冲突，不能恢复。');
        lines.set(line.key,line);
      }
      expected.set(saved.id,lines);
    }
  }
  // A partially selected history cannot silently omit another posting for the same income.
  if(state!.records.some(r=>!keys.includes(r.key)&&savedRows(r).some(t=>t.userId===user.id&&ids.includes(t.id)&&t.statementLines?.length)))
    throw new Error('恢复计划未包含这些收入的全部原核对来源。');
  if(expected.size!==ids.length||evidence.rows.length!==ids.length||new Set(evidence.rows.map(t=>t.id)).size!==ids.length)
    throw new Error('备份与已核对来源的收入范围不一致。');
  let restoredLines=0;
  const restored=rows.map(current=>{
    if(current.userId!==user.id||!ids.includes(current.id))return current;
    const historic=evidence.rows.find(t=>t.id===current.id&&t.userId===user.id),lines=expected.get(current.id);
    if(!historic||historic.sourceType!=='uber_daily'||historic.type!=='income'||!lines||!equal(identity(current),identity(historic)))
      throw new Error('备份中的同一收入金额、日期、来源或账户不一致。');
    if(current.statementLines?.length)throw new Error('当前收入已有到账分配，不能覆盖或追加。');
    if(!historic.statementLines?.length||historic.statementLines.length!==lines.size||historic.statementLines.some(l=>!equal(l,lines.get(l.key))))
      throw new Error('完整备份与原核对记录的每笔到账分配不一致。');
    const next={...current,statementLines:structuredClone(historic.statementLines)};
    validateAccountLink(next,user);restoredLines+=historic.statementLines.length;return next;
  });
  const fetchedAt=records.reduce((latest,r)=>Date.parse(r.observedAt)>Date.parse(latest)?r.observedAt:latest,records[0].observedAt);
  const replay=reconcileBankBatch(user,restored,{batchId:'restore-links-validation',source:'finances',fetchedAt,
    coverage:{complete:true,from:records[0].source.date,to:records[0].source.date,freshness:state!.freshness||'unknown'},
    accounts:state!.accounts,transactions:records.map(r=>r.source)});
  if(replay.result.added||replay.result.updated||replay.result.review||replay.result.pending||replay.result.failed||
    replay.result.skipped!==records.length||!equal(replay.rows,restored)||keys.some(key=>replay.state.records.find(r=>r.key===key)?.state!=='applied'))
    throw new Error('来源、绑定或手续费已变化，无法确认原到账分配。');
  // Preserve source snapshots and timestamps; only close the successfully verified review flags.
  const restoredState=structuredClone(state!);
  for(const record of restoredState.records)if(keys.includes(record.key)){record.state='applied';delete record.reason;}
  return {rows:restored,state:restoredState,restoredRows:ids.length,restoredLines};
}
