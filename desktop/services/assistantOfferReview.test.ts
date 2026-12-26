import {randomUUID,webcrypto} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createAssistantControl} from '../electron/assistant-entry-ipc.cjs';
import {main as cli} from '../scripts/assistant-control.cjs';
import {handleAssistantCommand} from './assistantEntryBridge';
import {installAssistantEntryBridge} from './assistantListener';
import {previewAssistantEntry} from './assistantEntry';
import {applyOfferReview} from './offerTransfer';
import {getAgentRecords} from './aiAgentRecords';
import {previewToolActions,undoToolBatch} from './aiToolActions';
import {localDateKey} from './localDate';
import {assistantReceiptItems} from './assistantReceipt';
import {annualValue} from './cardOffers';

const owner='synthetic-offers',nodeId='account:card';
const query={module:'walletOfferReview',nodeId};
const offer=(n:number,extra={})=>({
  id:'import-private-pair-'+n,merchant:'Sample Cafe',title:'Cafe credit',status:'enrolled',
  channel:'store',terms:'Spend $50, get $10 back.',rewardCents:1000,minCents:5000,
  source:{card:'private-pair',offer:'private-offer-'+n,at:'2026-12-01T00:00:00Z'},...extra,
});
const offers=[
  offer(1,{translationZh:'消费 $50 可返 $10。',translationOrigin:'chrome'}),
  offer(2,{merchant:'Other Store',terms:'Earn 10% back, up to $20.'}),
  offer(3,{archived:true}),offer(4,{terms:'Use card ending in 1234.'}),
  offer(5,{terms:'Call private@example.com.'}),offer(6,{terms:'Bearer token-123456'}),
  offer(7,{terms:'Your card 4111 1111 1111 1111.'}),
  offer(8,{merchant:'Local Shop',translationZh:'密钥为 private-key',corrected:true}),
  offer(9,{terms:'Card 4111—1111—1111—1111'}),
  offer(10,{terms:'Your card ending in 6789 can earn $5.'}),
];
const first='消费满 $50，返还 $10。',second='返现 10%，最高 $20。';
const current=()=>JSON.parse(localStorage.getItem('chronos_current_user')!);
const batch=(rows:unknown,expectedRevision=7,id=nodeId)=>({version:1,batchId:randomUUID(),operations:[
  {module:'flowNodes',action:'reviewOfferTranslations',id,data:{rows,expectedRevision}},
]});
const envelope=(action:string,payload={})=>({action,id:randomUUID(),version:1,expiresAt:new Date(Date.now()+60000).toISOString(),
  payload:{expectedUserId:owner,...payload}});
const backup=vi.fn(async()=>({fileName:'synthetic',digest:'verified'}));
let send:(action:string,payload?:any)=>Promise<any>,locked:boolean,stop:()=>void,root:string;
let scan:()=>Promise<unknown>;

beforeEach(async()=>{
  vi.stubGlobal('crypto',webcrypto);
  locked=false;
  const data={id:owner,name:'合成资料',currency:'USD',
    financeAccounts:['card','other','deleted','archived','pending'].map(id=>({id,name:'测试信用卡',active:true,accountType:'credit',
      ...(id==='pending'&&{bankSynced:true,walletReviewRequested:true})})),
    cardFlow:{nodes:[],edges:[],records:[],hiddenAccountIds:[],libraryArchivedIds:['account:archived'],libraryDeletedIds:['account:deleted'],
      walletProfiles:['card','other','deleted','archived','pending'].map(id=>({
        nodeId:'account:'+id,revision:7,last4:'8742',memo:'private-memo',offers,
      }))}};
  localStorage.setItem('chronos_users',JSON.stringify([data,{id:'foreign',name:'other owner'}]));
  localStorage.setItem('chronos_current_user',JSON.stringify(data));
  localStorage.setItem('chronos_transactions',JSON.stringify([{id:'t1',userId:owner,amount:44,type:'expense'}]));
  root=await mkdtemp(join(tmpdir(),'hk-review-test-'));
  let callback:any,reply:any;
  vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true),
    onAssistantEntryRequest:(cb:any)=>{callback=cb;return ()=>{}},assistantEntryReady:async()=>{},
    assistantEntryReply:async(data:any)=>{reply=data}});
  stop=installAssistantEntryBridge(owner);
  const control=createAssistantControl(root,{currentUser:()=>owner,externalAllowed:()=>!locked,onRejected:vi.fn(),
    execute:async command=>{
      reply=undefined;
      await callback({userId:owner,id:command.id,command});
      if(!reply||reply.id!==command.id||reply.error)throw Error(reply?.error??'No reply');
      return reply.result;
    }});
  scan=control.scan;
  await mkdir(control.folders.requests,{recursive:true});
  send=async(action,payload={})=>{
    const cmd=envelope(action,payload);
    await writeFile(join(control.folders.requests,cmd.id+'.json'),JSON.stringify(cmd));
    await control.scan();
    return JSON.parse(await readFile(join(control.folders.responses,cmd.id+'.json'),'utf8'));
  };
});
afterEach(async()=>{
  stop();localStorage.clear();backup.mockClear();vi.unstubAllGlobals();
  await rm(root,{recursive:true,force:true});
});
const success=async(action:string,payload={})=>{
  const reply=await send(action,payload);
  expect(reply.ok,reply.error).toBe(true);
  return reply.result;
};
const read=async(fields={})=>success('query',{query:{...query,...fields}});
const stamp=(raw:unknown,plan:any)=>({raw,baseRevision:plan.baseRevision,planDigest:plan.planDigest});
const changes=async()=>{
  const {records:[a,b]}=await read();
  return [{id:a.id,terms:a.terms,zh:first},{id:b.id,terms:b.terms,zh:second}];
};
describe('external card offer translation review',()=>{
  it('passes a real isolated CLI query, preview, commit and scoped readback through the file protocol',async()=>{
    const file=join(root,'request.json'),out=join(root,'reply.json');
    const poll=setInterval(()=>void scan(),70);
    const run=async(action:string,request:unknown,extra:string[]=[])=>{
      await writeFile(file,JSON.stringify(request));
      await cli([action,'--root',root,'--user',owner,'--file',file,'--out',out,'--wait-seconds','4',...extra],{quiet:true});
      const reply=JSON.parse(await readFile(out,'utf8'));
      expect(reply.ok,reply.error).toBe(true);
      return reply.result;
    };
    try{
      const page=await run('query',{...query,needs:'translation'});
      const {id,terms}=page.records[0];
      const raw=batch([{id,terms,zh:second}],page.cardRevision);
      const preview=await run('preview',raw);
      const result=await run('commit',raw,['--revision',preview.baseRevision,'--digest',preview.planDigest]);
      expect(result.applied).toBe(1);
      expect((await run('query',{...query,id})).records).toMatchObject([{id,terms,translationZh:second,translationOrigin:'dot'}]);
    }finally{clearInterval(poll);await scan();}
  },20000);
  it('keeps default views, the in-app model and the paste-in tool unprivileged',async()=>{
    const caps=await success('capabilities');
    expect(caps.queryModules.walletOfferReview.required).toEqual(['nodeId']);
    expect(caps.mutations.flowNodes.reviewOfferTranslations.required).toEqual(['expectedRevision','rows']);
    const local:any=await handleAssistantCommand(owner,envelope('capabilities'));
    expect(local.queryModules.walletOfferReview).toBeUndefined();
    expect(local.mutations.flowNodes.reviewOfferTranslations).toBeUndefined();
    await expect(handleAssistantCommand(owner,envelope('query',{query,origin:'external'}))).rejects.toThrow();
    const raw=batch(await changes());
    await expect(handleAssistantCommand(owner,envelope('preview',{raw,origin:'external'}))).rejects.toThrow();
    await expect(previewAssistantEntry(owner,raw)).rejects.toThrow();
    const wallet=await success('query',{query:{module:'walletCards',id:nodeId}});
    expect(JSON.stringify(wallet)).not.toMatch(/private-|translationZh|terms|"8742"|Spend/);
    expect(backup).not.toHaveBeenCalled();
  });
  it('filters by merchant and exact opaque ID, with no pairing metadata or sensitive values',async()=>{
    const page=await read();
    expect(page).toMatchObject({cardRevision:7,total:3});
    expect(page.records[0]).toMatchObject({id:expect.stringMatching(/^offer:[a-f0-9]{64}$/),merchant:'Sample Cafe',
      terms:offers[0].terms,translationZh:'消费 $50 可返 $10。',translationOrigin:'chrome',editable:true});
    expect(page.records[2]).toMatchObject({editable:false});
    expect(page.records[2].translationZh).toBeUndefined();
    expect(JSON.stringify(page)).not.toMatch(/private|1234\.|4111 1111|@example|token-|"8742"|source|account:card/);
    expect((await read({query:' CaFe '})).total).toBe(1);
    expect((await read({offset:1,limit:1})).records).toEqual([page.records[1]]);
    expect((await read({needs:'translation'})).records).toEqual([page.records[1]]);
    expect((await read({needs:'channel'})).total).toBe(0);
    expect((await read({needs:'either'})).total).toBe(1);
    expect((await read({id:page.records[0].id})).records).toEqual([page.records[0]]);
    expect((await read({id:page.records[0].id,nodeId:'account:other'})).total).toBe(0);
    for(const patch of [{nodeId:undefined},{nodeId:'account:deleted'},{nodeId:'account:archived'},
      {nodeId:'account:pending'},{id:offers[0].id},{includeRaw:true},{limit:101},{needs:'all'}]){
      expect((await send('query',{query:{...query,...patch}})).ok).toBe(false);
    }
    expect((await send('query',{query,expectedUserId:'foreign'})).errorCode).toBe('profile_mismatch');
    locked=true;
    expect((await send('query',{query})).errorCode).toBe('external_locked');
  });
  it('previews, commits, verifies, safely replays and undoes a two-row translation-only change',async()=>{
    const before=current(),ledger=localStorage.getItem('chronos_transactions');
    const rows=await changes(),raw=batch(rows);
    const plan=await success('preview',{raw});
    expect(plan.moneyDelta).toEqual({incomeCents:0,expenseCents:0});
    expect(plan.operations[0].after).toEqual({reviewed:2,changed:2,revision:8});
    expect(current()).toEqual(before);
    const confirm=stamp(raw,plan);
    expect((await success('commit',confirm)).applied).toBe(1);
    expect((await success('commit',confirm)).skipped).toBe(1);
    expect(backup).toHaveBeenCalledTimes(1);
    expect((await send('commit',stamp({...raw,operations:batch(rows.slice(0,1)).operations},plan))).ok).toBe(false);
    const result=await success('result',{batchId:raw.batchId});
    expect(result.batch.targets[0].offerReview).toEqual({reviewed:2,changed:2,priorRevision:7,revision:8});
    expect(JSON.stringify([result,plan])).not.toMatch(/private-|"8742"/);
    const after=await read();
    expect(after.cardRevision).toBe(8);
    rows.forEach((row,i)=>expect(after.records[i]).toMatchObject({id:row.id,terms:row.terms,translationOrigin:'dot',translationZh:row.zh}));
    expect((await success('preview',{raw:batch(rows,8)})).skipped).toBe(1);
    const preserved=current().cardFlow.walletProfiles.find((p:any)=>p.nodeId===nodeId);
    const expected=before.cardFlow.walletProfiles[0];
    expect(preserved).toEqual({...expected,revision:8,offers:expected.offers.map((o:any,i:number)=>i<2?
      {...o,translationZh:rows[i].zh,translationOrigin:'dot'}:o)});
    expect(current().cardFlow.walletProfiles.filter((p:any)=>p.nodeId!==nodeId)).toEqual(before.cardFlow.walletProfiles.slice(1));
    expect(JSON.parse(localStorage.getItem('chronos_users')!)[1]).toEqual({id:'foreign',name:'other owner'});
    expect(localStorage.getItem('chronos_transactions')).toBe(ledger);
    expect(()=>applyOfferReview(current(),nodeId,[{...rows[0],id:offers[0].id}],8,'api')).toThrow();
    const undo={batchId:raw.batchId,reason:'测试撤销译文'};
    const preview=await success('undo-preview',{undo});
    expect(JSON.stringify(preview)).not.toMatch(/private-|"8742"/);
    await success('undo-commit',{undo,baseRevision:preview.baseRevision,planDigest:preview.planDigest});
    expect(current().cardFlow).toEqual(before.cardFlow);
    expect(localStorage.getItem('chronos_transactions')).toBe(ledger);
  });
  it('accepts channel-only and joint corrections using exact original evidence and protects existing fields',async()=>{
    const data=current(),offers=data.cardFlow.walletProfiles[0].offers;
    const evidence='Online purchases only.',inStore='In-store purchases only.';
    offers[0].terms+=' '+evidence;
    offers[1].terms+=' '+inStore;
    delete offers[0].channel;
    delete offers[1].channel;
    localStorage.setItem('chronos_current_user',JSON.stringify(data));
    localStorage.setItem('chronos_users',JSON.stringify([data]));
    const {records:[a,b]}=await read({needs:'channel'});
    const online={id:a.id,terms:a.terms,channel:'online',evidence};
    const store={id:b.id,terms:b.terms,zh:second+' 仅限店内购物。',channel:'store',evidence:inStore};
    for(const bad of [{channel:'both'},{channel:'unknown'},{evidence:'online purchases only.'},
      {evidence:undefined},{channel:undefined},{channel:undefined,evidence:undefined},
      {evidence:'Spend $50'},{channel:'store'},{channelOrigin:'manual'}]){
      expect((await send('preview',{raw:batch([store,{...online,...bad}])})).ok).toBe(false);
    }
    expect(current()).toEqual(data);
    const raw=batch([online,store]),plan=await success('preview',{raw});
    expect(plan.moneyDelta).toEqual({incomeCents:0,expenseCents:0});
    expect(plan.operations[0].after.changed).toBe(2);
    expect((await success('commit',stamp(raw,plan))).applied).toBe(1);
    expect((await success('commit',stamp(raw,plan))).skipped).toBe(1);
    const {records}=await read();
    expect(records[0]).toMatchObject({...a,channel:'online',channelOrigin:'dot',channelEvidence:evidence});
    expect(records[1]).toMatchObject({...b,channel:'store',channelOrigin:'dot',channelEvidence:inStore,translationZh:store.zh,translationOrigin:'dot'});
    expect((await read({needs:'either'})).total).toBe(0);
    expect((await send('preview',{raw:batch([{...online,channel:'store'}],8)})).ok).toBe(false);
    expect(await read({id:a.id})).toMatchObject({total:1,records:[{channel:'online',channelOrigin:'dot'}]});
    expect((await read()).cardRevision).toBe(8);
    expect(backup).toHaveBeenCalledTimes(1);
  });
  it('rejects tampering, stale terms, mixed actions and protected cards atomically',async()=>{
    const before=current(),[a,b]=await changes();
    const mixed=batch([a]);
    mixed.operations.push({...batch([b],7,'account:other').operations[0]});
    for(const raw of [batch([a,a]),batch([a,b],6),batch([a],7,'account:other'),batch([a],7,'account:archived'),mixed,
      batch([a,{...b,terms:b.terms+' '}]),batch([a,{...b,zh:'返现 50%，最高 $20。'}]),batch([{...a,id:offers[0].id}]),
      batch([{...a,receivedCents:1000}]),batch([{...a,zh:first+' 密钥 abc'}]),batch([]),batch(Array(101).fill(a))]){
      expect((await send('preview',{raw})).ok).toBe(false);
    }
    const raw=batch([a,b]),plan=await success('preview',{raw});
    expect((await send('commit',{...stamp(raw,plan),planDigest:'invalid'})).ok).toBe(false);
    locked=true;
    expect((await send('commit',stamp(raw,plan))).errorCode).toBe('external_locked');
    locked=false;
    expect((await send('commit',{...stamp(raw,plan),expectedUserId:'foreign'})).errorCode).toBe('profile_mismatch');
    expect(current()).toEqual(before);
    const changed=current();
    changed.cardFlow.walletProfiles[0].offers[1].terms+=' updated';
    localStorage.setItem('chronos_current_user',JSON.stringify(changed));
    localStorage.setItem('chronos_users',JSON.stringify([changed]));
    expect((await send('commit',stamp(raw,plan))).ok).toBe(false);
    expect(current()).toEqual(changed);
    expect(backup).not.toHaveBeenCalled();
  });
});

describe('record a purchase against a particular card offer',()=>{
  const usedOn='2025-01-04';
  const usage=(fields={})=>success('query',{query:{module:'walletOfferUsage',nodeId,...fields}});
  const operation=(cardOfferId:string,changes={},id=nodeId)=>({module:'flowNodes',action:'recordOfferUse',id,
    data:{expectedRevision:7,cardOfferId,usedOn,spendCents:5000,ownerConfirmed:true,...changes}});
  const raw=(...operations:unknown[])=>({version:1,batchId:randomUUID(),operations});
  const seed=(patch={},ambiguous=false)=>{
    const data=current();
    if(!ambiguous)data.financeAccounts[0].name='出行金卡';
    data.cardFlow.walletProfiles[0].offers[0]=offer(1,{merchant:'Simply Blooms',title:'Flower promotion',channel:undefined,
      terms:'Spend $50 or more, earn $10 back, up to 2 times (total of $20).',end:'2026-12-31',...patch});
    localStorage.setItem('chronos_current_user',JSON.stringify(data));
    localStorage.setItem('chronos_users',JSON.stringify([data]));
    return current();
  };
  it('offers scoped, searchable progress without private fields, channel requirement, or implicit receipt',async()=>{
    const before=seed(),ledger=localStorage.getItem('chronos_transactions');
    const caps=await success('capabilities');
    expect(caps.mutations.flowNodes.recordOfferUse.required).toContain('ownerConfirmed');
    expect(caps.queryModules.walletOfferUsage.required).toEqual(['nodeId']);
    const a=await usage({query:'简约花坊'});
    expect(a.total).toBe(1);
    const {id}=a.records[0];
    expect(a.records[0]).toMatchObject({id:expect.stringMatching(/^offer:[0-9a-f]{64}$/),cardRevision:7,
      merchant:'Simply Blooms',progress:{rule:{mode:'repeat',maxUses:2},used:0,remainingUses:2}});
    expect((await usage({query:'simplyblooms'})).records).toEqual(a.records);
    expect((await usage({nodeId:'account:other',id})).total).toBe(0);
    const input=raw(operation(id)),plan=await success('preview',{raw:input});
    expect(plan.moneyDelta).toEqual({incomeCents:0,expenseCents:0});
    expect(plan.operations[0].after).toMatchObject({revision:8,progress:{used:1,remainingUses:1,pending:1,cashCents:1000}});
    expect(current()).toEqual(before);
    expect((await success('commit',stamp(input,plan))).applied).toBe(1);
    expect((await success('commit',stamp(input,plan))).skipped).toBe(1);
    const {batch}=await success('result',{batchId:input.batchId});
    expect(batch.targets[0].offerUse).toEqual({cardOfferId:id,priorRevision:7,revision:8,spendCents:5000,usedOn});
    const readback=await usage({id});
    expect(readback.records[0].progress).toEqual(plan.operations[0].after.progress);
    expect(JSON.stringify([plan,readback,batch])).not.toMatch(/private-|8742|Spend|pair|translationZh|"rows"/);
    const saved=current().cardFlow.walletProfiles.find((p:any)=>p.nodeId===nodeId).offers[0];
    expect(saved.uses).toEqual([{id:expect.any(String),usedOn,spendCents:5000}]);
    expect(saved.source).toEqual(before.cardFlow.walletProfiles[0].offers[0].source);
    expect(saved.receivedOn).toBeUndefined();
    expect(saved.channel).toBeUndefined();
    expect(saved.corrected).toBeUndefined();
    expect((await send('preview',{raw:raw(operation(id,{expectedRevision:8}))})).ok).toBe(false);
    expect(backup).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('chronos_transactions')).toBe(ledger);
    const undo={batchId:input.batchId,reason:'撤销合成消费'};
    const preview=await success('undo-preview',{undo});
    expect(JSON.stringify(preview)).not.toMatch(/private-|8742|Spend/);
    await success('undo-commit',{undo,baseRevision:preview.baseRevision,planDigest:preview.planDigest});
    expect(current().cardFlow).toEqual(before.cardFlow);
    expect(localStorage.getItem('chronos_transactions')).toBe(ledger);
  });
  it('records a confirmed use without a spend or channel, protects payments and rejects a same-day retry with a new source',async()=>{
    const payment={id:'confirmed',usedOn:'2025-01-01',spendCents:7800,receivedOn:'2025-01-02',receivedCents:850};
    const before=seed({uses:[payment]}),ledger=localStorage.getItem('chronos_transactions');
    const {id}=(await usage()).records[0];
    const caps=await success('capabilities');
    expect(caps.mutations.flowNodes.recordOfferUse.required).not.toContain('spendCents');
    const input=raw(operation(id,{spendCents:undefined})),plan=await success('preview',{raw:input});
    expect(plan.moneyDelta).toEqual({incomeCents:0,expenseCents:0});
    expect(plan.warnings).toEqual([]);
    const after=plan.operations[0].after;
    expect(after).toMatchObject({factOnly:true,reviewReason:'消费金额未填',progress:{used:2,pending:1,unverified:1,cashCents:850,points:0}});
    expect(after.spendCents).toBeUndefined();
    expect(after.progress.spendCents).toBeUndefined();
    expect(after.progress.remainingCents).toBeUndefined();
    expect(current()).toEqual(before);
    expect((await success('commit',stamp(input,plan))).applied).toBe(1);
    expect((await success('commit',stamp(input,plan))).skipped).toBe(1);
    const {batch}=await success('result',{batchId:input.batchId});
    expect(batch.targets[0].offerUse).toMatchObject({cardOfferId:id,factOnly:true,usedOn,reviewReason:'消费金额未填'});
    expect(assistantReceiptItems(batch)[0].detail).not.toMatch(/NaN|\$0/);
    const saved=current().cardFlow.walletProfiles.find((p:any)=>p.nodeId===nodeId);
    expect(saved.offers[0].uses).toEqual([payment,{id:expect.any(String),usedOn,factOnly:true}]);
    expect(annualValue(saved,'2025','无').offers).toBe(850);
    expect((await usage({id,date:usedOn})).records[0].progress).toEqual(after.progress);
    expect(localStorage.getItem('chronos_transactions')).toBe(ledger);
    for(const spendCents of [undefined,7200]){
      expect((await send('preview',{raw:raw(operation(id,{spendCents,expectedRevision:8}))})).ok).toBe(false);
    }
    const undo={batchId:input.batchId,reason:'撤销使用确认'};
    const {baseRevision,planDigest}=await success('undo-preview',{undo});
    await success('undo-commit',{undo,baseRevision,planDigest});
    expect(current().cardFlow).toEqual(before.cardFlow);
    expect(localStorage.getItem('chronos_transactions')).toBe(ledger);
  });
  it.each([
    [{status:'unknown'},'领取状态待核实'],[{status:'available'},'当前未领取'],[{status:undefined},'领取状态待核实'],
    [{end:undefined},'优惠截止日待核实'],[{start:'2025-02-10'},'有效期不符'],
    [{end:'2025-01-02'},'有效期不符'],
  ] as const)('does not infer receipts or enrollment when facts conflict with %j',async(patch,reason)=>{
    const before=seed(patch),{id}=(await usage()).records[0];
    const input=raw(operation(id)),plan=await success('preview',{raw:input});
    expect(plan.operations[0].after).toMatchObject({factOnly:true,spendCents:5000,reviewReason:expect.stringContaining(reason),
      progress:{cashCents:0,points:0,unverified:1,used:1}});
    expect((await success('commit',stamp(input,plan))).applied).toBe(1);
    const {uses,...saved}=current().cardFlow.walletProfiles.find((p:any)=>p.nodeId===nodeId).offers[0];
    expect(saved).toEqual(before.cardFlow.walletProfiles[0].offers[0]);
    expect(uses).toEqual([{id:expect.any(String),usedOn,spendCents:5000,factOnly:true}]);
  });
  it('rejects stale, ambiguous, malformed, unconfirmed, mixed or unauthorized writes',async()=>{
    const before=seed();
    const {id}=(await usage()).records[0];
    const op=operation(id);
    for(const patch of [{ownerConfirmed:false},{ownerConfirmed:undefined},{spendCents:0},{spendCents:1.5},{spendCents:null},{factOnly:true},
      {spendCents:4999},{expectedRevision:6},{receivedCents:1000},{points:230},{usedOn:'2025-02-29'},
      {usedOn:'2999-09-01'},{cardOfferId:'Simply Blooms'},{cardOfferId:offers[0].id}])
      expect((await send('preview',{raw:raw(operation(id,patch))})).ok,JSON.stringify(patch)).toBe(false);
    for(const input of [raw(op,op),raw(operation(id,{},'account:other')),raw(operation(id,{},'account:pending')),
      raw(operation(id,{},'account:archived')),raw(operation(id,{},'account:deleted'))])
      expect((await send('preview',{raw:input})).ok).toBe(false);
    const input=raw(op),plan=await success('preview',{raw:input});
    locked=true;
    expect((await send('commit',stamp(input,plan))).errorCode).toBe('external_locked');
    locked=false;
    expect((await send('commit',{...stamp(input,plan),expectedUserId:'foreign'})).ok).toBe(false);
    expect((await send('commit',stamp({...input,operations:[operation(id,{spendCents:5100})]},plan))).ok).toBe(false);
    expect(current()).toEqual(before);
    const changed=seed({status:'available'});
    expect((await send('commit',stamp(input,plan))).ok).toBe(false);
    expect(current()).toEqual(changed);
    expect(backup).not.toHaveBeenCalled();
  });
  it('projects only totals for points and annual periods, including a manually created offer with no raw terms',async()=>{
    seed({terms:undefined,source:undefined,rewardCents:undefined,minCents:undefined,
      usageRule:{mode:'ongoing',period:'year',pointsPerDollar:4,pointsCap:300},
      uses:[{id:'private-use',usedOn:'2024-12-31',spendCents:5000}]});
    const {records:[o]}=await usage({date:'2024-12-31'});
    expect(o.progress).toMatchObject({points:200,remainingPoints:100,used:1,cashCents:0});
    expect(o.progress.rows).toBeUndefined();
    expect((await usage({date:usedOn,id:o.id})).records[0].progress).toMatchObject({points:0,remainingPoints:300,used:0});
    const plan=await success('preview',{raw:raw(operation(o.id))});
    expect(plan.operations[0].after.progress).toMatchObject({points:200,pending:1,remainingPoints:100,cashCents:0});
    expect(JSON.stringify(plan)).not.toContain('private-use');
    expect((await send('query',{query:{module:'walletOfferUsage',nodeId,date:'2025-02-29'}})).ok).toBe(false);
    expect(backup).not.toHaveBeenCalled();
  });
  it('the AI client refuses duplicate card names and manually recorded same-day spending',async()=>{
    const user=seed({},true),day=localDateKey();
    const {id}=(await usage()).records[0];
    await expect(previewToolActions(user,'我用测试信用卡在简约花坊消费 $50',[operation(id)],day)).rejects.toThrow(/不唯一/);
    seed({uses:[{id:'manual',usedOn,spendCents:5000}]});
    expect((await send('preview',{raw:raw(operation(id))})).ok).toBe(false);
    expect(backup).not.toHaveBeenCalled();
  });
  it('local AI resolves only query-issued references and requires a human confirmation',async()=>{
    const user=seed(),day=localDateKey();
    const db=await getAgentRecords(user,day,new AbortController().signal);
    const [cards]:any=await db.query([{module:'walletCards',fields:['name'],filters:{query:'出行金卡'}}]);
    const card=cards.rows[0].id;
    const [offers]:any=await db.query([{module:'walletOfferUsage',filters:{nodeId:card,query:'简约花坊'}}]);
    const id=offers.rows[0].id;
    expect(id).toMatch(/^@r/);
    expect(()=>db.prepare([operation(card,{},card)])).toThrow();
    const ops=db.prepare([operation(id,{},card)]);
    await expect(previewToolActions(user,'假设我在简约花坊消费 $50',ops,day,db.revision)).rejects.toThrow();
    await expect(previewToolActions(user,'我在简约花坊消费 $51',ops,day,db.revision)).rejects.toThrow();
    const plan=await previewToolActions(user,'2025-01-04 我用出行金卡在简约花坊消费 $50',ops,day,db.revision);
    expect(plan.metadata.auto).toBe(false);
    expect(plan.summary).toContain('简约花坊');
    expect(plan.summary).not.toMatch(/private-|8742/);
    expect(current()).toEqual(user);
    expect(await plan.commit()).toContain('写入 1 项');
    expect((await usage()).records[0].progress.used).toBe(1);
    await undoToolBatch(owner,plan.metadata.undo!.batchId);
    expect(current().cardFlow).toEqual(user.cardFlow);
  });
});
