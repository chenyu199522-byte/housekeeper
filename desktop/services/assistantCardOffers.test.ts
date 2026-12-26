import {randomUUID,webcrypto} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {User} from '../types';
import {createAssistantControl} from '../electron/assistant-entry-ipc.cjs';
import {sealBackup,verifyBackup} from '../electron/backup-format.mjs';
import {writeAIPackage} from '../electron/ai-package.mjs';
import {db} from './db';
import {handleAssistantCommand} from './assistantEntryBridge';
import {queryAssistantRecords} from './assistantQuery';

const day='2026-12-19';
const comparison={module:'walletCards',date:day,merchant:' Walmart ',channel:'store',amountCents:10000};
const offer={id:'import-private-card-private-offer',merchant:'Walmart',title:'Walmart 10%',channel:'store',rateBps:1000,
  minCents:7500,capCents:700,status:'enrolled',start:'2026-12-01',end:'2026-12-31',
  terms:'private-terms',source:{card:'private-card',offer:'private-source',at:'2026-12-01T00:00:00Z'},
  importedAt:'2026-12-01T00:00:00Z',raw:'private-raw',key:'private-secret',url:'https://example.test/private-link'} as const;
const profile={
  id:'test-wallet',name:'合成资料',currency:'USD',
  financeAccounts:[
    {id:'card',name:'样例信用卡 · 8742',accountType:'credit',active:true},
    {id:'pending',name:'未确认关联',accountType:'credit',active:true,bankSynced:true,walletReviewRequested:true},
  ],
  cardFlow:{
    nodes:['plain','archived','deleted','flow'].map(id=>({id,name:id,cardType:'信用卡',active:true,stage:'off',inLibrary:id!=='flow'})),
    edges:[],records:[],hiddenAccountIds:[],libraryArchivedIds:['archived'],libraryDeletedIds:['deleted'],
    walletProfiles:[
      {nodeId:'account:card',revision:4,memo:'private-memo',last4:'8742',offers:[offer]},
      ...['account:pending','archived','deleted','flow'].map(nodeId=>({nodeId,revision:1,offers:[{...offer,title:'hidden-'+nodeId}]})),
    ],
  },
} as unknown as User;

beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  localStorage.setItem('chronos_current_user',JSON.stringify(profile));
  localStorage.setItem('chronos_users',JSON.stringify([profile,{...profile,id:'other-wallet',cardFlow:{nodes:[]}}]));
});
afterEach(()=>{
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('read-only wallet offer queries',()=>{
  it('uses the file control, lock gate, active profile, capabilities and revision readback',async()=>{
    const root=await mkdtemp(join(tmpdir(),'housekeeper-offer-test-'));
    const before=JSON.stringify(localStorage);
    let unlocked=true;
    const execute=vi.fn(command=>handleAssistantCommand(profile.id,command));
    const control=createAssistantControl(root,{execute,currentUser:()=>profile.id,externalAllowed:()=>unlocked,onRejected:vi.fn()});
    async function send(action:string,query?:unknown,expectedUserId=profile.id) {
      const id=randomUUID();
      const command={version:1,id,action,payload:{expectedUserId,query},expiresAt:new Date(Date.now()+60000).toISOString()};
      await writeFile(join(control.folders.requests,id+'.json'),JSON.stringify(command));
      await control.scan();
      return JSON.parse(await readFile(join(control.folders.responses,id+'.json'),'utf8'));
    }
    try {
      await mkdir(control.folders.requests,{recursive:true});
      const caps=await send('capabilities');
      expect(caps.ok,caps.error).toBe(true);
      expect(caps.result.queryModules.walletCards).toMatchObject({
        filters:expect.arrayContaining(['merchant','amountCents','channel','date']),
        fields:expect.arrayContaining(['offers','offerMatches']),
        offerComparison:{readOnly:true,fields:expect.arrayContaining(['eligible','savingsCents','reason'])},
      });
      expect(caps.result.mutations.walletCards).toBeUndefined();
      expect(caps.result.mutations.flowNodes.setWalletProfile.fields).not.toContain('offers');
      const reply=await send('query',comparison);
      expect(reply.ok,reply.error).toBe(true);
      expect(reply.result.revision).toMatch(/^[a-f0-9]{64}$/);
      expect(reply.result.total).toBe(2);
      expect(reply.result.records).toContainEqual(expect.objectContaining({
        id:'account:card',date:day,offerMatches:[expect.objectContaining({eligible:true,savingsCents:700,state:'enrolled'})],
      }));
      expect(reply.result.records).toContainEqual(expect.objectContaining({
        id:'plain',offerMatches:[expect.objectContaining({eligible:false})],
      }));
      expect(JSON.stringify(reply.result)).not.toMatch(/private-|hidden-|8742|benefits|officialSources|accountId|terms/);
      expect((await send('query',comparison)).result).toEqual(reply.result);
      expect((await send('query',comparison,'other-wallet')).errorCode).toBe('profile_mismatch');
      unlocked=false;
      const blocked=await send('query',comparison);
      expect(blocked.errorCode).toBe('external_locked');
      expect(blocked.result).toBeUndefined();
      expect(execute).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(localStorage)).toBe(before);
    } finally {
      await rm(root,{recursive:true,force:true});
    }
  });

  it('keeps ordinary benefit queries and card visibility, omitting source and private fields',()=>{
    const q={module:'walletCards',date:day};
    const result=queryAssistantRecords(profile,{...q,id:'account:card'});
    expect(result.records[0]).toMatchObject({revision:4,benefits:[],offers:[
      {merchant:'Walmart',state:'enrolled',rateBps:1000,minCents:7500,capCents:700,end:'2026-12-31'},
    ]});
    expect(JSON.stringify(result)).not.toMatch(/private-|8742/);
    expect(queryAssistantRecords(profile,{...q,query:'private-source'}).total).toBe(0);
    expect(queryAssistantRecords(profile,{...q,archived:true}).records.map(r=>r.id)).toEqual(['archived']);
    expect(queryAssistantRecords(profile,{...comparison,accountId:'card'}).records.map(r=>r.id)).toEqual(['account:card']);
    expect(queryAssistantRecords(profile,{...comparison,limit:1,offset:1}).records).toHaveLength(1);
    for (const id of ['archived','deleted','account:pending','flow']) {
      expect(queryAssistantRecords(profile,{...comparison,id}).total).toBe(0);
    }
  });

  it('does not leak card numbers, links or credential text hidden in imported labels',()=>{
    const user=structuredClone(profile);
    Object.assign(user.cardFlow.walletProfiles[0].offers[0],{
      title:'Walmart 4111 1111 1111 1111',category:'https://example.test/?token=abc',merchant:'Bearer private-credential',
    });
    const result=queryAssistantRecords(user,{module:'walletCards',id:'account:card',date:day});
    expect(JSON.stringify(result)).not.toMatch(/4111|1111|token|example.test|credential|private-/);
  });

  it('redacts full readings, historical copies and AI exports without dropping original backup evidence',async()=>{
    const user=structuredClone(profile);
    user.cardFlow.walletProfiles[0].offers.push({id:'local-offer',title:'旧版优惠',end:'2026-12-31'});
    const stored={...user,assistantEntries:[{changes:[{collection:'cardFlow',before:user.cardFlow,after:user.cardFlow}]}]};
    localStorage.setItem('chronos_users',JSON.stringify([stored]));
    localStorage.setItem('chronos_current_user',JSON.stringify(stored));
    const blocked=/private-(?:source|card|offer|terms|secret|raw|link)|importedAt/;
    const response=await handleAssistantCommand(profile.id,{action:'read',version:1,id:randomUUID(),
      expiresAt:new Date(Date.now()+60000).toISOString(),payload:{expectedUserId:profile.id}});
    expect(JSON.stringify(response)).not.toMatch(blocked);
    expect(JSON.stringify(response)).toContain('local-offer');
    const backup=await sealBackup(db.createUserBackupPayload(profile.id),'test');
    await verifyBackup(backup,{requireSeal:true});
    expect(backup.data.users[0].cardFlow.walletProfiles[0].offers[0]).toEqual(offer);
    expect(JSON.stringify(backup.aiReadable)).not.toMatch(blocked);
    const root=await mkdtemp(join(tmpdir(),'housekeeper-offer-export-'));
    try {
      const result=await writeAIPackage(backup,root);
      expect(await readFile(result.readingPath,'utf8')).not.toMatch(blocked);
      const json=await readFile(join(result.folderPath,'AI-完整数据.json'),'utf8');
      expect(json).not.toMatch(blocked);
      expect(json).toContain('Walmart 10%');
    } finally {
      await rm(root,{recursive:true,force:true});
    }
  });

  it('keeps date, minimum spend and channel semantics consistent with the wallet comparison',()=>{
    for (const change of [{date:'2027-01-01'},{date:'2026-11-30'},{amountCents:7499},{channel:'online'}]) {
      const result=queryAssistantRecords(profile,{...comparison,id:'account:card',...change});
      expect(result.records[0].offerMatches.some(m=>m.eligible)).toBe(false);
    }
  });

  it('compares a $70 purchase without letting a missing channel outrank either explicit channel',()=>{
    const user=structuredClone(profile);
    const cards=user.cardFlow.walletProfiles;
    const base={merchant:'Market',title:'Cash back',status:'enrolled',minCents:5000} as const;
    const offline={...base,id:'store',channel:'store',rewardCents:1500} as const;
    const online={...base,id:'online',channel:'online',rateBps:2000,capCents:1200} as const;
    const missing={...base,id:'unknown',rewardCents:2000};
    cards[0].offers=[offline,missing];
    cards.push({nodeId:'plain',revision:1,offers:[online]});
    const compare=(channel:string)=>queryAssistantRecords(user,{...comparison,merchant:'Market',amountCents:7000,channel}).records;
    expect(compare('store')[0]).toMatchObject({id:'account:card',offerMatches:[{eligible:true,savingsCents:1500}]});
    expect(compare('online')[0]).toMatchObject({id:'plain',offerMatches:[{eligible:true,savingsCents:1200}]});
    cards[0].offers=[missing];
    for(const channel of ['store','online']){
      const row=compare(channel).find(r=>r.id==='account:card').offerMatches[0];
      expect(row).toMatchObject({eligible:false,channel:'unknown',state:'enrolled',reason:'适用渠道待核实'});
      expect(row).not.toHaveProperty('savingsCents');
    }
    cards[0].offers=[{...missing,channel:'both'}];
    for(const channel of ['store','online'])expect(compare(channel)[0]).toMatchObject({
      id:'account:card',offerMatches:[{eligible:true,channel:'both',savingsCents:2000}],
    });
  });

  it('omits online-only awards at a store, clips a 10% award to $2, and recomputes online',()=>{
    const user=structuredClone(profile);
    const cards=user.cardFlow.walletProfiles;
    const base={merchant:'Market',title:'Cash back',status:'enrolled',minCents:0} as const;
    cards[0].offers=[{...base,id:'cap',channel:'both',rateBps:1000,capCents:1000,
      usageRule:{mode:'ongoing',rateBps:1000,capCents:1000,minCents:0},
      uses:[{id:'used',usedOn:'2026-12-18',spendCents:8000,receivedOn:day,receivedCents:800}]}];
    cards.push({nodeId:'plain',revision:1,offers:[
      {...base,id:'online',channel:'online',rewardCents:2000},
      {...base,id:'store',channel:'store',rewardCents:500},
    ]});
    const compare=(channel:string)=>queryAssistantRecords(user,{...comparison,merchant:'Market',channel}).records;
    expect(compare('store')).toMatchObject([
      {id:'plain',offerMatches:[{eligible:true,channel:'store',savingsCents:500}]},
      {id:'account:card',offerMatches:[{eligible:true,state:'enrolled',minCents:0,channel:'both',
        rateBps:1000,capCents:1000,remainingCents:200,savingsCents:200}]},
    ]);
    expect(compare('online')).toMatchObject([
      {id:'plain',offerMatches:[{eligible:true,channel:'online',savingsCents:2000}]},
      {id:'account:card',offerMatches:[{eligible:true,remainingCents:200,savingsCents:200}]},
    ]);
  });

  it('flags missing spending thresholds, unverified states and indeterminate remaining credit',()=>{
    for(const [patch,reason] of [
      [{minCents:undefined},'消费门槛待核实'],
      [{status:undefined},'领取状态待核实'],
      [{status:'unknown'},'领取状态待核实'],
      [{capCents:undefined},'剩余返现待核实'],
      [{usedOn:day},'剩余次数待核实'],
      [{usedOn:day,usageRule:{mode:'ongoing',rateBps:1000,capCents:700,minCents:7500}},'剩余返现待核实'],
    ] as const){
      const user=structuredClone(profile);
      Object.assign(user.cardFlow.walletProfiles[0].offers[0],patch);
      const [row]=queryAssistantRecords(user,{...comparison,id:'account:card'}).records[0].offerMatches;
      expect(row).toMatchObject({eligible:false,reviewReason:reason,reason});
      expect(row).not.toHaveProperty('savingsCents');
    }
  });

  it('ranks by savings before paging, never stacking or treating available offers as enrolled',()=>{
    const user=structuredClone(profile);
    user.cardFlow.walletProfiles.push({nodeId:'plain',revision:1,offers:[
      {...offer,id:'best',capCents:900},
      {...offer,id:'other',capCents:800},
      {...offer,id:'available',status:'available',capCents:1000},
    ]});
    const [first]=queryAssistantRecords(user,{...comparison,limit:1}).records;
    expect(first).toMatchObject({id:'plain',offerMatches:[{eligible:true,savingsCents:900}]});
    expect(queryAssistantRecords(user,{...comparison,limit:1,offset:1}).records[0].id).toBe('account:card');
  });

  it('lists every unarchived candidate and returns only opaque usage handles when the purchase is unspecified',async()=>{
    const user=structuredClone(profile);
    user.cardFlow.walletProfiles[0].offers.push(
      {...offer,id:'private-online',channel:'online'},
      {...offer,id:'private-no-channel',channel:undefined,category:undefined},
      {...offer,id:'private-archived',archived:true},
      {...offer,id:'private-other',merchant:'Other shop'},
    );
    localStorage.setItem('chronos_current_user',JSON.stringify(user));
    localStorage.setItem('chronos_users',JSON.stringify([user]));
    const send=(query:unknown)=>handleAssistantCommand(user.id,{action:'query',version:1,id:randomUUID(),
      expiresAt:new Date(Date.now()+60000).toISOString(),payload:{expectedUserId:user.id,query}});
    const before=JSON.stringify(localStorage);
    for(const extra of [{},{channel:'online'},{amountCents:7000}]){
      const reply=await send({module:'walletCards',merchant:'Walmart',date:day,...extra});
      expect(reply).toMatchObject({candidateOnly:true,notice:'以下为全部候选，实际优惠以条款为准。'});
      expect(JSON.stringify(reply)).not.toMatch(/private-|hidden-|8742|terms/);
      if(!('records' in reply))throw Error('Expected a wallet query response');
      const [card]=reply.records;
      expect(card.id).toBe('account:card');
      expect(card.offerMatches.map(m=>m.channel)).toEqual(['store','online','unknown']);
      for(const row of card.offerMatches){
        expect(row.eligible).toBe(false);
        expect(row).not.toHaveProperty('savingsCents');
        expect(row.cardOfferId).toMatch(/^offer:[0-9a-f]{64}$/);
      }
      expect(new Set(card.offerMatches.map(m=>m.cardOfferId)).size).toBe(3);
      const id=card.offerMatches[2].cardOfferId;
      const usage=await send({module:'walletOfferUsage',nodeId:card.id,id,date:day});
      expect(card.revision).toBe(4);
      expect(usage).toMatchObject({total:1,cardRevision:card.revision,records:[{id,merchant:'Walmart',status:'enrolled'}]});
    }
    expect(JSON.stringify(localStorage)).toBe(before);
  });

  it('does not invent earnings for a recorded use without an amount',()=>{
    const user=structuredClone(profile);
    Object.assign(user.cardFlow.walletProfiles[0].offers[0],{
      usageRule:{mode:'ongoing',rateBps:1000,capCents:700,minCents:7500},
      uses:[{id:'confirmed',usedOn:day,factOnly:true}],
    });
    const [row]=queryAssistantRecords(user,{...comparison,id:'account:card'}).records[0].offerMatches;
    expect(row).toMatchObject({eligible:false,reviewReason:'剩余返现待核实'});
    expect(row).not.toHaveProperty('savingsCents');
    expect(row).not.toHaveProperty('remainingCents');
  });

  it('fails closed on malformed, archived, write or unrelated module requests',()=>{
    for (const change of [{merchant:''},{merchant:'a'.repeat(81)},{merchant:null},{merchant:undefined},
      {channel:'both'},{channel:null},{amountCents:0},{amountCents:1.5},{amountCents:1000000000},
      {amountCents:'10000'},{amountCents:null},{archived:true},{offers:[offer]},{module:'flowNodes'}]) {
      expect(()=>queryAssistantRecords(profile,{...comparison,...change})).toThrow();
    }
  });
});
