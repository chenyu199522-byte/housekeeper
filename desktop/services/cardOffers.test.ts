import {describe,it,expect} from 'vitest';
import type {User} from '../types';
import {annualValue,archiveOffer,compareOffers,getOffers,offerState,quoteOffer,saveOffer,validateOffer,type CardOffer} from './cardOffers';
import {profileOf,setWalletProfile} from './walletBenefits';
import {commitImport,previewImport,parsePacket,saveTranslations,applyOfferReview} from './offerTransfer';

const day='2026-12-19',node='account:a';
function seed(){
  return {id:'demo',financeAccounts:[
    {id:'a',name:'Chase Sapphire Preferred',accountType:'credit',active:true},
    {id:'b',name:'American Express Gold',accountType:'credit',active:true},
    {id:'c',name:'Chase Sapphire Preferred',accountType:'credit',active:true},
    {id:'d',name:'Chase',accountType:'debit',active:true},
  ]} as User;
}
const blue:CardOffer={id:'blue',merchant:'Walmart',title:'门店消费',channel:'store',minCents:6000,rateBps:1000,capCents:2000,status:'enrolled',end:day};
const gold:CardOffer={id:'gold',merchant:'Walmart',title:'消费立减',channel:'both',minCents:7500,rewardCents:500,status:'enrolled'};
const ref='db44fd57-a6cf-4f7a-b30b-e52f552bd21c',id='cd5c57b2-9ec2-4063-996f-35c50a11ea7d';
const packet=(o:object={},t='2025-12-10')=>JSON.stringify({format:'housekeeper.card-offers',version:1,card:{product:'sapphire',label:'蓝宝石',ref},generatedAt:t+'T00:00:00.000Z',offers:[{...blue,id,...o}]});
describe('专属优惠 · 卡片与门槛',()=>{
  it('rounds in cents and enforces caps and threshold boundaries',()=>{
    expect(quoteOffer(blue,5999)).toBe(0);
    expect(quoteOffer(blue,6005)).toBe(601);
    expect(quoteOffer(blue,100000)).toBe(2000);
    expect(quoteOffer(gold,7500)).toBe(500);
    expect(quoteOffer({id:'old',title:'旧优惠'},7500)).toBeUndefined();
  });
  it('compares each active credit card once and skips archived cards, pending and used offers',()=>{
    const u=seed();
    saveOffer(u,node,blue,0,day);saveOffer(u,'account:b',gold,0,day);
    saveOffer(u,node,{...blue,id:'online',channel:'online',rateBps:1300,status:'available'},1,day);
    const find=(m='  WALMART  ',c:'online'|'store'='store')=>compareOffers(u,m,10000,c,day);
    expect(find().map(o=>o.savingsCents)).toEqual([1000,500,undefined]);
    expect(find('Walmart','online')[0].savingsCents).toBe(500);
    expect(find('Walmart.com').some(o=>o.eligible)).toBe(false);
    saveOffer(u,node,{...blue,usedOn:day},2,day);
    expect(find()[0].node.id).toBe('account:b');
    u.cardFlow!.libraryArchivedIds=['account:b'];
    expect(find().some(o=>o.eligible)).toBe(false);
  });
  it('keeps old title-only records, does not infer terms or enrollment',()=>{
    const u=seed();const old={id:'old',title:'电子券返现 10%'};
    setWalletProfile(u,node,{offers:[old]},0);
    expect(offerState(getOffers(u,node)[0],day)).toBe('unknown');
    saveOffer(u,node,blue,1,day);expect(getOffers(u,node)[0]).toEqual(old);
    expect(offerState(blue,'2026-12-20')).toBe('expired');
    expect(offerState({...blue,start:day},'2026-12-18')).toBe('upcoming');
  });
  it('rejects invalid, sensitive or inconsistent inputs',()=>{
    for(const invalid of [{rewardCents:100},{rateBps:10001},{rateBps:-30},{minCents:-1},{capCents:2.22},{merchant:'4111 1111 1111 1111'},{start:'2026-02-29'}])
      expect(()=>validateOffer({...blue,...invalid})).toThrow();
    for(const invalid of [{usedOn:'2026-12-20'},{receivedCents:200},{usedOn:day,status:'unknown' as const},{usedOn:day,receivedOn:day},{usedOn:day,receivedOn:'2026-12-18',receivedCents:200}])
      expect(()=>saveOffer(seed(),node,{...blue,...invalid},0,day)).toThrow();
  });
});
describe('年费与收益',()=>{
  it('separates use and cash receipt, corrects in place, respects calendar year and keeps history after archive',()=>{
    const u=seed(),nextYear='2027-01-02';
    const value=(year='2027')=>annualValue(profileOf(u,node),year,'$95');
    saveOffer(u,node,{...blue,usedOn:day},0,day);
    expect(value().hasOffers).toBe(false);
    const paid={...blue,usedOn:day,receivedOn:nextYear,receivedCents:1250};
    saveOffer(u,node,paid,1,nextYear);
    expect(value('2026').offers).toBe(0);expect(value().offers).toBe(1250);
    saveOffer(u,node,{...paid,receivedCents:1100},2,nextYear);
    profileOf(u,node)!.usage=[{id:'hotel',period:'account-cycle',date:nextYear,origin:'manual',amountCents:9000}];
    expect(value()).toMatchObject({total:10100,net:600});
    archiveOffer(u,node,blue.id,true,3);expect(value().net).toBe(600);
    archiveOffer(u,node,blue.id,false,4);
    saveOffer(u,node,{...blue,usedOn:day,receivedOn:nextYear,receivedCents:0},5,nextYear);
    expect(value()).toMatchObject({offers:0,hasOffers:true,net:-500});
    saveOffer(u,node,blue,6,nextYear);expect(value().hasOffers).toBe(false);
  });
});
describe('单卡导入',()=>{
  it('previews without writing, deduplicates by stable key, disallows stale saves and cross-card binding',()=>{
    const user=seed();const t=packet({status:'available'});
    expect(previewImport(user,node,t).added).toBe(1);expect(user.cardFlow).toBeUndefined();
    commitImport(user,node,t,0);const one=JSON.stringify(user);
    expect(commitImport(user,node,t,1).skipped).toBe(1);expect(JSON.stringify(user)).toBe(one);
    expect(()=>commitImport(user,'account:c',t,0)).toThrow();
    expect(()=>commitImport(user,'account:b',t,0)).toThrow();
    const newer=packet({},'2025-12-11');
    expect(()=>commitImport(user,node,newer,0)).toThrow();
    expect(commitImport(user,node,newer,1).updated).toBe(1);
    expect(commitImport(user,node,t,2).protectedCount).toBe(1);
    expect(getOffers(user,node)).toHaveLength(1);
  });
  it('never overwrites local edits, usage and confirmed receipt or archives missing offers',()=>{
    const user=seed();commitImport(user,node,packet(),0);
    const local={...getOffers(user,node)[0],merchant:'自定义',usedOn:day,receivedOn:day,receivedCents:560};
    saveOffer(user,node,local,1,day);
    const saved=JSON.stringify(user);
    expect(commitImport(user,node,packet({title:'更新'},'2025-12-13'),2).protectedCount).toBe(1);
    expect(getOffers(user,node)[0]).toMatchObject({...local,source:{card:ref,offer:id}});
    expect(getOffers(user,node)[0].title).toBe(JSON.parse(saved).cardFlow.walletProfiles[0].offers[0].title);
  });
  it('rejects forged credit, secrets, duplicates, unexpected fields and unsupported formats atomically',()=>{
    const u=seed(),p=JSON.parse(packet());
    for(const t of [packet({receivedCents:500}),packet({terms:'4111111111111111'}),packet({url:'http://invalid'}),packet({id:'bad'}),
       JSON.stringify({...p,version:2}),JSON.stringify({...p,offers:[...p.offers,...p.offers]}),'null','[]','x']){
      expect(()=>parsePacket(t)).toThrow();expect(()=>commitImport(u,node,t,0)).toThrow();
    }
    expect(u.cardFlow).toBeUndefined();
  });
});


describe('快照顺序和跨版本重试',()=>{
  it('compares the final snapshot instead of the order of entries',()=>{
    const u=seed();
    const pair=(first:number,last:number,at:string)=>{
      const p=JSON.parse(packet({rateBps:first},at));
      p.offers.push({...p.offers[0],id:ref,rateBps:last});
      return JSON.stringify(p);
    };
    commitImport(u,node,pair(1000,2000,'2025-11-10'),0);
    const newer=pair(2000,3000,'2025-11-11');
    expect(commitImport(u,node,newer,1).updated).toBe(2);
    const snapshot=JSON.stringify(u);
    expect(commitImport(u,node,newer,2).updated).toBe(0);
    expect(JSON.stringify(u)).toBe(snapshot);
    expect(getOffers(u,node).map(o=>o.rateBps)).toEqual([2000,3000]);
  });
  it('rejects an out-of-order snapshot after a later identical file is accepted',()=>{
    const u=seed();
    commitImport(u,node,packet(),0);
    commitImport(u,node,packet({},'2025-12-12'),1);
    const late=commitImport(u,node,packet({rateBps:8000},'2025-12-11'),2);
    expect(late.protectedCount).toBe(1);expect(getOffers(u,node)[0].rateBps).toBe(1000);
  });
  it('allows first product assignment for a previously unclassified card',()=>{
    const u=seed();u.financeAccounts![0].name='个人信用卡';
    const p=JSON.parse(packet());p.card.product='other';
    commitImport(u,node,JSON.stringify(p),0);
    setWalletProfile(u,node,{product:'amex'},1);
    expect(()=>setWalletProfile(u,node,{product:'sapphire'},2)).toThrow();
  });
});


describe('导入运通已领优惠，不要求先填渠道',()=>{
  const incoming={channel:undefined,terms:'Spend $60, get 10% back.'};
  it('keeps the receipt and its identity through import, restart, verification and re-import',()=>{
    const user=seed(), text=packet(incoming);
    expect(previewImport(user,node,text)).toMatchObject({reviewCount:1,added:1});
    expect(user.cardFlow).toBeUndefined();
    commitImport(user,node,text,0);
    const u=JSON.parse(JSON.stringify(user));
    const receipt=getOffers(u,node)[0];
    expect(receipt.channel).toBeUndefined();
    expect(receipt.status).toBe('enrolled');
    expect(quoteOffer(receipt,10000)).toBe(1000);
    for(const ch of ['store','online'] as const)
      expect(compareOffers(u,'Walmart',10000,ch,day).find(r=>r.offer)).toMatchObject({
        eligible:false,needsReview:true,reason:'适用渠道待核实',
      });
    expect(()=>saveOffer(structuredClone(u),node,{...receipt,usedOn:day},1,day)).not.toThrow();
    expect(annualValue(profileOf(u,node),'2026','$95').offers).toBe(0);
    expect(commitImport(u,node,text,1)).toMatchObject({added:0,updated:0,reviewCount:0});
    expect(commitImport(u,node,packet({...incoming,channel:'online'},'2025-12-11'),1)).toMatchObject({added:0,updated:1,reviewCount:0});
    expect(getOffers(u,node)[0]).toMatchObject({id:receipt.id,channel:'online'});
    expect(compareOffers(u,'Walmart',10000,'online',day)[0].eligible).toBe(true);
    expect(commitImport(u,node,packet(incoming,'2025-12-12'),2).protectedCount).toBe(1);
    expect(getOffers(u,node)).toHaveLength(1);
    expect(getOffers(u,node)[0].channel).toBe('online');
  });
  it('accepts 98 distinct receipt IDs, keeps separate hidden conditions, protects manual edits',()=>{
    const u=seed(),p=JSON.parse(packet(incoming));
    p.offers=Array.from({length:98},(_,i)=>({...p.offers[0],id:crypto.randomUUID(),terms:'Terms '+i,rateBps:undefined}));
    const text=JSON.stringify(p);
    expect(commitImport(u,node,text,0)).toMatchObject({reviewCount:98,added:98});
    const [entry]=getOffers(u,node);
    saveOffer(u,node,{...entry,channel:'store',title:'核对过的优惠'},1,day);
    p.generatedAt='2025-12-14T00:00:00.000Z';p.offers[0].channel='both';
    expect(commitImport(u,node,JSON.stringify(p),2).protectedCount).toBe(1);
    expect(getOffers(u,node)[0].title).toBe('核对过的优惠');
    expect(getOffers(u,node)).toHaveLength(98);
  });
  it('allows omitted channels and categories but still rejects forged settlement fields and invalid channels',()=>{
    for(const patch of [{terms:''},{terms:'  '},{channel:null},{channel:'any'},{usedOn:day},{receivedCents:10}])
      expect(()=>parsePacket(packet({...incoming,...patch}))).toThrow();
    for(const status of ['unknown','available','enrolled']){
      for(const channel of ['unknown',undefined]){
        const [row]=parsePacket(packet({channel,category:'',status})).offers;
        expect(row.status).toBe(status);
        expect(row.channel).toBeUndefined();
        expect(row.category).toBeUndefined();
      }
    }
    expect(()=>validateOffer({...blue,...incoming})).not.toThrow();
  });
  it('preserves a previous category on sparse updates and lets a subsequent confirmed channel complete the same offer',()=>{
    const user=seed();
    commitImport(user,node,packet({channel:undefined,category:'Groceries'}),0);
    const original=getOffers(user,node)[0];
    commitImport(user,node,packet({channel:'online',category:''},'2025-12-11'),1);
    expect(getOffers(user,node)).toMatchObject([{id:original.id,channel:'online',category:'Groceries'}]);
    expect(compareOffers(user,'Walmart',10000,'online',day)[0].eligible).toBe(true);
  });
});

describe('同一规则处理多张卡与增量收录',()=>{
  it('merges successive snapshots, preserves edits, and scopes matching merchants by source card',()=>{
    const u=seed(),p=JSON.parse(packet({},'2026-11-01'));
    const all=Array.from({length:268},(_,i)=>({...blue,id:crypto.randomUUID(),channel:undefined,terms:'Reward terms '+i}));
    p.offers=all.slice(0,98);
    commitImport(u,node,JSON.stringify(p),0);
    const current=getOffers(u,node)[0];
    saveOffer(u,node,{...current,channel:'store',title:'已人工确认'},1,day);
    p.offers=all;p.generatedAt='2026-12-01T00:00:00.000Z';
    expect(commitImport(u,node,JSON.stringify(p),2)).toMatchObject({added:170,skipped:97,protectedCount:1,reviewCount:170});
    expect(getOffers(u,node)).toHaveLength(268);
    expect(getOffers(u,node)[0].title).toBe('已人工确认');
    expect(commitImport(u,node,JSON.stringify(p),3).added).toBe(0);
    expect(()=>commitImport(u,'account:b',JSON.stringify(p),0)).toThrow();
    p.card={ref:crypto.randomUUID(),product:'amex',label:'金卡'};
    expect(commitImport(u,'account:b',JSON.stringify(p),0)).toMatchObject({added:268,reviewCount:268});
    expect(getOffers(u,node)[0].id).not.toBe(getOffers(u,'account:b')[0].id);
    expect(getOffers(u,'account:b')[0].channel).toBeUndefined();
    expect(getOffers(u,node)[0].channel).toBe('store');
  });
});

describe('读取银行原文时自动识别渠道和中文摘要',()=>{
  it('keeps original terms, known channels and currency apart from inferred labels',()=>{
    const u=seed(), p=JSON.parse(packet());
    const offer=(terms:string,extra:object={})=>({...blue,id:crypto.randomUUID(),title:'Walmart 优惠',channel:undefined,terms,...extra});
    p.offers=[
      offer('Walmart\nSpend $60, earn 10% back. Online only.'),
      offer('Walmart\nSpend $60, earn 10% back. In store only.'),
      offer('Walmart\nSpend $60, earn 10% back in-store and online.'),
      offer('Walmart\nSpend $60, earn 10% back. See www.example.com'),
      offer('Only online. Earn +6 Membership Rewards® points per eligible dollar spent, up to 5,000 points',
        {category:'积分',rateBps:undefined,minCents:undefined,capCents:undefined}),
      offer('Only online. Earn 4X points',{category:'积分',rateBps:undefined,minCents:undefined,capCents:undefined}),
      offer('Only online. Earn 3X points',{channel:'store',category:'积分',rateBps:undefined,minCents:undefined,capCents:undefined}),
    ];
    const text=JSON.stringify(p);
    const plan=previewImport(u,node,text);
    expect(plan.rows.map(o=>o.channel)).toEqual(['online','store','both',undefined,'online','online','store']);
    expect(plan.rows[4].summary).toContain('6 会员积分');
    expect(plan.rows[4].summary).toContain('5,000 积分');
    expect(plan.reviewCount).toBe(1);
    expect(u.cardFlow).toBeUndefined();
    commitImport(u,node,text,0);
    const records=getOffers(u,node);
    expect(records.map(o=>o.terms)).toEqual(p.offers.map((o:CardOffer)=>o.terms));
    expect(records.every(o=>!('summary' in o))).toBe(true);
    expect(quoteOffer(records[3],10000)).toBe(1000);
    for(const o of records.slice(4))expect(quoteOffer(o,10000)).toBeUndefined();
    expect(commitImport(u,node,text,1)).toMatchObject({added:0,updated:0,skipped:7});
  });
});

describe('译文只供阅读，绑定原文和预览版本',()=>{
  const terms='Spend $60 get 10% back. Online only.',zh='仅限线上，满 $60 返 10%。';
  it('saves a translation only on approval, keeps eligibility unchanged and expires it with the original',()=>{
    const u=seed(), text=packet({terms,channel:undefined});
    const preview=previewImport(u,node,text), key=preview.targets[0].id;
    expect(u.cardFlow).toBeUndefined();
    const map=new Map([[key,{terms,zh}]]);
    expect(()=>commitImport(u,node,text,0,new Map([[key,{terms:'different',zh}]]))).toThrow();
    expect(()=>commitImport(u,node,text,0,new Map([['wrong-card',{terms,zh}]]))).toThrow();
    expect(u.cardFlow).toBeUndefined();
    commitImport(u,node,text,0,map);
    const offer=getOffers(u,node)[0];expect(offer).toMatchObject({translationZh:zh,channel:'online',terms});
    expect(compareOffers(u,'Walmart',10000,'store',day).find(r=>r.offer)?.eligible).toBe(false);
    expect(commitImport(u,node,text,1)).toMatchObject({added:0,updated:0});
    expect(getOffers(u,node)[0].translationZh).toEqual(zh);
    commitImport(u,node,packet({channel:'online',terms,end:'2026-12-30'},'2025-12-11'),1);
    expect(getOffers(u,node)[0].translationZh).toEqual(zh);
    commitImport(u,node,packet({channel:'online',terms:terms+' Expiration may vary.'},'2025-12-12'),2);
    expect(getOffers(u,node)[0].translationZh).toBeUndefined();
    expect(()=>parsePacket(packet({translationZh:'不应接纳'}))).toThrow();
  });
  it('can fill existing imported text, no channel, cash, correction or other financial edits',()=>{
    const u=seed(), raw='Earn +4 Membership Rewards points per dollar spent';
    const plan=commitImport(u,node,packet({terms:raw,channel:undefined,rateBps:undefined,minCents:undefined,capCents:undefined}),0);
    const target=plan.targets[0],translations=new Map([[target.id,{terms:raw,zh:'每消费一美元额外获得 4 积分'}]]);
    expect(()=>saveTranslations(u,node,translations,0)).toThrow();
    saveTranslations(u,node,translations,1);
    const offer=getOffers(u,node)[0];
    expect(offer).toEqual({...target,translationOrigin:'api',translationZh:translations.get(target.id)?.zh});
    expect(offer.channel).toBeUndefined();expect(quoteOffer(offer,10000)).toBeUndefined();
    saveOffer(u,node,{...offer,terms:'new rule',channel:'online'},2,day);
    expect(getOffers(u,node)[0].translationZh).toBeUndefined();
  });
});

describe('Chrome 双语与外部核译',()=>{
  const raw='Spend $60, get $8 back. Expires 12/31/27',zh='消费满 60 美元，返 8 美元。有效期至 12/31/27';
  const details={terms:raw,channel:undefined,rateBps:undefined,rewardCents:800,capCents:undefined};
  it('preserves English, upgrades same file once, and protects reviewed translations',()=>{
    const u=seed(),src=packet({...details,chromeZh:zh});
    const original=commitImport(u,node,packet(details),0).next[0];
    const result=commitImport(u,node,src,1);
    expect(result.updated).toBe(1);expect(result.next[0]).toMatchObject({...original,translationZh:zh,translationOrigin:'chrome'});
    expect(commitImport(u,node,src,2).updated).toBe(0);
    const rows=[{id:original.id,terms:raw,zh:'消费满 $60 返 $8。到期日 12/31/27'}];
    expect(applyOfferReview(u,node,rows,2,'dot')).toBe(1);
    expect(applyOfferReview(u,node,rows,2,'dot')).toBe(0);
    expect(()=>applyOfferReview(u,node,rows,3,'api')).toThrow();
    expect(()=>applyOfferReview(u,node,[{...rows[0],zh:'消费满 $60 返 $800。到期日 12/31/27'}],3,'dot')).toThrow();
    expect(()=>applyOfferReview(u,node,[{...rows[0],terms:raw+' ' }],3,'dot')).toThrow();
    expect(()=>applyOfferReview(u,node,[...rows,...rows],3,'dot')).toThrow();
    expect(()=>applyOfferReview(u,'account:b',rows,0,'dot')).toThrow();
    const r=commitImport(u,node,packet({...details,chromeZh:zh},'2025-12-12'),3);
    expect(r.next[0]).toMatchObject({id:original.id,terms:raw,translationOrigin:'dot',translationZh:rows[0].zh});
    expect(r.next[0].channel).toBeUndefined();
    expect(r.next[0].receivedOn).toBeUndefined();
  });
  it('discards altered numerals and never writes machine translation as financial data',()=>{
    const plan=previewImport(seed(),node,packet({...details,chromeZh:'消费满 $60 返 $88。到期日 12/31/27'}));
    expect(plan.skippedTranslations).toBe(1);expect(plan.next[0].translationZh).toBeUndefined();
    expect(plan.next[0].rewardCents).toEqual(800);
  });
  it('allows explicit API review of a machine translation but cannot rewrite the source',()=>{
    const u=seed(),src=packet({...details,chromeZh:zh});
    const o=previewImport(u,node,src).next[0];
    const checked='消费满 $60 返 $8，截止 12/31/27';
    const plan=commitImport(u,node,src,0,new Map([[o.id,{terms:raw,zh:checked}]]));
    expect(plan.next[0]).toMatchObject({terms:raw,translationZh:checked,translationOrigin:'api'});
  });
});

describe('商家译名与条款独立导入',()=>{
  const terms='Walmart\nSpend $50 or more, earn $25 back\nExpires 12/19/26';
  const chromeZh='沃尔玛\n消费满 50 美元，返 25 美元\n到期日 2026 年 12 月 19 日';
  const details={terms,channel:undefined,rateBps:undefined,minCents:5000,rewardCents:2500,capCents:undefined};
  const merchantZh='沃尔玛';
  it('keeps both translations and the exact originals across preview, commit and reload',()=>{
    const user=seed(), text=packet({...details,merchantZh,chromeZh});
    const plan=previewImport(user,node,text);
    expect(plan.rows[0]).toMatchObject({merchant:'Walmart',merchantZh,terms,translationZh:chromeZh,origin:'chrome'});
    expect(user.cardFlow).toBeUndefined();
    commitImport(user,node,text,0);
    const u=JSON.parse(JSON.stringify(user));
    expect(getOffers(u,node)[0]).toMatchObject({merchant:'Walmart',merchantZh,terms,translationZh:chromeZh,translationOrigin:'chrome'});
    expect(getOffers(u,node)[0].channel).toBeUndefined();
    expect(commitImport(u,node,text,1)).toMatchObject({added:0,updated:0,skipped:1,reviewCount:0});
    expect(getOffers(u,node)).toHaveLength(1);
    expect(compareOffers(u,merchantZh,10000,'store',day).some(o=>o.offer)).toBe(false);
  });
  it('fills each missing field once without erasing Dot work or re-running channel classification',()=>{
    const u=seed(),original=commitImport(u,node,packet(details),0).next[0];
    const zh='消费满 $50 返 $25。到期日 12/19/26';
    applyOfferReview(u,node,[{id:original.id,terms,zh}],1,'dot');
    const older=packet({...details,merchantZh,chromeZh},'2025-12-09');
    const plan=commitImport(u,node,older,2);
    expect(plan).toMatchObject({added:0,updated:1,reviewCount:0,reviewTargets:[]});
    expect(plan.next[0]).toMatchObject({...original,merchantZh,translationOrigin:'dot',translationZh:zh});
    expect(commitImport(u,node,older,3).updated).toBe(0);
    const newer=packet({...details,merchantZh:'其他译名',chromeZh},'2025-12-11');
    expect(commitImport(u,node,newer,3).next[0]).toMatchObject({merchantZh,translationOrigin:'dot',translationZh:zh});
  });
  it('retains a translated merchant through a terms change, drops it on rename and protects manual records',()=>{
    const u=seed();commitImport(u,node,packet({...details,merchantZh,chromeZh}),0);
    const next=commitImport(u,node,packet({...details,terms:terms+' Exclusions apply.'},'2025-12-12'),1);
    expect(next.reviewCount).toBe(1);
    const current=next.next[0];expect(current.merchantZh).toBe(merchantZh);
    expect(current.translationZh).toBeUndefined();
    saveOffer(u,node,{...current,channel:'online',merchantZh:undefined},2,day);
    const same=getOffers(u,node)[0];expect(same.merchantZh).toBe(merchantZh);
    saveOffer(u,node,{...same,merchant:'Local Store'},3,day);
    expect(getOffers(u,node)[0].merchantZh).toBeUndefined();
    commitImport(u,node,packet({...details,merchantZh},'2025-12-13'),4);
    expect(getOffers(u,node)[0].merchantZh).toBeUndefined();
  });
  it('handles mixed new and display-only updates without stale source fields',()=>{
    const u=seed();commitImport(u,node,packet({...details,merchantZh}),0);
    const file=JSON.parse(packet({...details,chromeZh},'2025-12-11'));
    file.offers.push({...file.offers[0],id:ref,merchant:'Another Store',terms:'Spend $5, get $1 back.',chromeZh:undefined});
    const plan=commitImport(u,node,JSON.stringify(file),1);
    expect(plan).toMatchObject({added:1,updated:1,reviewCount:1});
    expect(plan.reviewTargets.map(o=>o.source?.offer)).toEqual([ref]);
    expect(plan.next[0]).toMatchObject({merchantZh,translationZh:chromeZh});
    const rename=commitImport(u,node,packet({...details,merchant:'New Merchant',terms:'NEW'},'2025-12-12'),2);
    expect(rename.next[0].merchantZh).toBeUndefined();
  });
  it('drops unsafe names independently and never treats a name or summary as a full translation',()=>{
    for(const name of ['Walmart','沃尔玛 2','沃尔玛\n新优惠','沃尔玛 <br>','沃尔玛\u200b','沃尔玛 www.example.com','沃尔玛 4111111111111111']){
      const bad=previewImport(seed(),node,packet({...details,merchantZh:name,chromeZh}));
      expect(bad.skippedMerchantTranslations).toBe(1);
      expect(bad.next[0].merchantZh).toBeUndefined();
      expect(bad.next[0].translationZh).toBe(chromeZh);
    }
    for(const short of [merchantZh,'满 $50 返 $25',chromeZh.replace('25','250'),chromeZh.replace('19 日','18 日')]){
      const bad=previewImport(seed(),node,packet({...details,merchantZh,chromeZh:short}));
      expect(bad.skippedTranslations).toBe(1);
      expect(bad.next[0].merchantZh).toBe(merchantZh);
      expect(bad.next[0].translationZh).toBeUndefined();
    }
    for(const name of [null,{},'译'.repeat(161)])expect(()=>parsePacket(packet({...details,merchantZh:name}))).toThrow();
  });
  it('enriches a 240-row legacy export at the same timestamp without replacing reviewed rows or adding duplicates',()=>{
    const u=seed(),file=JSON.parse(packet(details));
    const offers=Array.from({length:240},(_,i)=>({...file.offers[0],id:crypto.randomUUID(),
      merchant:'Store '+i,title:'Store '+i,terms:terms.replace('Walmart','Store '+i),
      chromeZh:i<31?chromeZh.replace('沃尔玛','商店 '+i):undefined}));
    const text=()=>JSON.stringify({...file,offers});
    const before=commitImport(u,node,text(),0).next;
    expect(before.filter(o=>o.translationZh)).toHaveLength(31);
    const enriched=offers.map((o,i)=>({...o,merchantZh:'商店 '+i,chromeZh:chromeZh.replace('沃尔玛','商店 '+i)}));
    const sameTime=JSON.stringify({...file,offers:enriched});
    const plan=commitImport(u,node,sameTime,1);
    expect(plan).toMatchObject({updated:240,added:0,reviewCount:0,advance:false});
    expect(plan.next.map(o=>o.id)).toEqual(before.map(o=>o.id));
    expect(plan.next.every((o,i)=>o.terms===offers[i].terms&&o.merchantZh===enriched[i].merchantZh&&o.translationZh===enriched[i].chromeZh)).toBe(true);
    const after=JSON.stringify(u);
    expect(commitImport(u,node,sameTime,2)).toMatchObject({added:0,updated:0,skipped:240});
    expect(commitImport(u,node,text(),2)).toMatchObject({added:0,updated:0,skipped:240});
    expect(JSON.stringify(u)).toEqual(after);
    const repeated=JSON.stringify({...file,offers:[...enriched,enriched[0]]});
    expect(()=>commitImport(u,node,repeated,2)).toThrow('编号');
    expect(JSON.stringify(u)).toEqual(after);
  });
  it('does not attach stale names or translations if the source changed, is archived or is ambiguous',()=>{
    const u=seed(),before=commitImport(u,node,packet(details),0).next[0];
    const incoming=packet({...details,merchantZh,chromeZh});
    const other=packet({...details,merchantZh,chromeZh,rewardCents:1200},'2025-12-08');
    expect(commitImport(u,node,other,1)).toMatchObject({updated:0,protectedCount:1});
    expect(getOffers(u,node)[0]).toEqual(before);
    archiveOffer(u,node,before.id,true,1);
    expect(commitImport(u,node,incoming,2).updated).toBe(0);
    expect(getOffers(u,node)[0]).toEqual({...before,archived:true});
    setWalletProfile(u,node,{offers:[before,{...before,id:'other'}]},2);
    expect(()=>commitImport(u,node,incoming,3)).toThrow('来源编号重复');
  });
});
