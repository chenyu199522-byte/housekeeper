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

  it('fails closed on partial, malformed, archived, write or unrelated module requests',()=>{
    for (const change of [{merchant:''},{merchant:'a'.repeat(81)},{merchant:null},{merchant:undefined},
      {channel:'both'},{channel:undefined},{amountCents:0},{amountCents:1.5},{amountCents:1000000000},
      {amountCents:'10000'},{amountCents:undefined},{archived:true},{offers:[offer]},{module:'flowNodes'}]) {
      expect(()=>queryAssistantRecords(profile,{...comparison,...change})).toThrow();
    }
  });
});
