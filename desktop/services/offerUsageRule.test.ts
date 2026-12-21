import {describe,expect,it} from 'vitest';
import type {CardOffer} from './cardOffers';
import {translatePhrase} from './offer-phrases.mjs';
import {offerUsageRule,type OfferUsageRule} from './offerUsageRule';

const parse=(terms:string,extra:Partial<CardOffer>={})=>offerUsageRule({
  id:'test',merchant:'Demo Shop',title:'Demo Shop 优惠',terms,...extra,
});

describe('offer usage from bank terms',()=>{
  const cases:[string,OfferUsageRule][]=[
    ['Spend $50 or more, earn $25 back',{mode:'unknown',minCents:5000,rewardCents:2500}],
    ['Spend $175 or more, earn $35 back, up to 2 times (total of $70)',{mode:'repeat',maxUses:2,minCents:17500,rewardCents:3500,capCents:7000}],
    ['Spend $1,250.50 or more, earn $19.99 back at select locations in the US and Canada',{mode:'unknown',minCents:125050,rewardCents:1999}],
    ['Earn 7.5% back on purchases',{mode:'ongoing',rateBps:750}],
    ['Earn 12.25% back on purchases, up to a total of $100.10',{mode:'ongoing',rateBps:1225,capCents:10010}],
    ['Earn 50% back on a single purchase, up to a total of $30',{mode:'single',maxUses:1,rateBps:5000,capCents:3000}],
    ['Earn 10% back on qualifying concessions purchases, up to $20 per calendar year',{mode:'ongoing',rateBps:1000,capCents:2000,period:'year'}],
    ['Earn 20% back on qualifying food and beverage purchases, up to a total of $40',{mode:'ongoing',rateBps:2000,capCents:4000}],
    ['Earn +4 Membership Rewards® points per eligible dollar spent, up to 5,000 points',{mode:'ongoing',pointsPerDollar:4,pointsCap:5000}],
    ['Earn +6 Membership Rewards® points per eligible dollar spent, up to 10,000 pts',{mode:'ongoing',pointsPerDollar:6,pointsCap:10000}],
    ['Earn an additional 3 points per $1 spent, up to 1,200 points',{mode:'ongoing',pointsPerDollar:3,pointsCap:1200}],
    ['Spend $250 or more, earn 1,500 Membership Rewards® points',{mode:'unknown',minCents:25000,fixedPoints:1500}],
    ['Get a one-time $20 statement credit after you spend at least $80 in one or more purchases',
      {mode:'single',maxUses:1,minCents:8000,rewardCents:2000,cumulativeSpend:true}],
    ['Spend $120 in one or more eligible transactions, get $25 back',{mode:'unknown',minCents:12000,rewardCents:2500,cumulativeSpend:true}],
    ['Spend $75 in a single purchase, get $10 back, up to 3 times',{mode:'repeat',maxUses:3,minCents:7500,rewardCents:1000}],
    ['Earn 7.5% cash back with a $10.25 cash back maximum',{mode:'unknown',rateBps:750,capCents:1025}],
    ['Spend $20 and earn $5 back, up to 1 time',{mode:'single',maxUses:1,minCents:2000,rewardCents:500}],
    ['Get $5 back on every eligible purchase. Unlimited uses.',{mode:'ongoing',rewardCents:500}],
    ['Spend $75 or more, earn $10 back. Limit of 2 statement credits ($20 total).',
      {mode:'repeat',maxUses:2,minCents:7500,rewardCents:1000,capCents:2000}],
    ['Spend $100 and get a one-time 1,000 Membership Rewards™ points bonus',{mode:'single',maxUses:1,minCents:10000,fixedPoints:1000}],
    ['Earn 4 points for every eligible dollar spent, up to a total of 1,000 bonus points',
      {mode:'ongoing',pointsPerDollar:4,pointsCap:1000}],
    ['Earn 10% cash back on each eligible purchase. Limit one statement credit per Card.',
      {mode:'single',maxUses:1,rateBps:1000}],
    ['Spend $80 in one or more purchases online or in-store, earn 1,500 points up to 2 times (total of 3,000 points)',
      {mode:'repeat',maxUses:2,cumulativeSpend:true,minCents:8000,fixedPoints:1500,pointsCap:3000}],
    ['Earn +5 points per dollar, up to 5,000 points per enrolled card',
      {mode:'ongoing',pointsPerDollar:5,pointsCap:5000}],
  ];
  it.each(cases)('parses %s',(body,expected)=>{
    expect(parse('Demo Shop\n'+body+'\nExpires 12/19/26')).toEqual(expected);
  });
  it('agrees on 240 synthetic English and Chinese receipts using all local reward templates',()=>{
    const templates=cases.filter(([text])=>!!translatePhrase(text));
    expect(templates.length).toBeGreaterThanOrEqual(11);
    for(let i=0;i<240;i++){
      const [body,expected]=templates[i%templates.length];
      const zh=translatePhrase(body),merchant='Store '+(i+1);
      expect(zh).toBeTruthy();
      const title=merchant+(expected.fixedPoints||expected.pointsPerDollar?' · 积分奖励':' 优惠');
      expect(parse(merchant+'\n'+body+'\nExpires 12/19/26',{merchant,title})).toEqual(expected);
      expect(parse(merchant+'\n'+zh+'\n有效期至 12/19/26',{merchant,title})).toEqual(expected);
    }
  });
  it('uses a reward title with supporting conditions, never a translation or a merchant heading',()=>{
    expect(parse('Limit one per card.',{title:'Spend $30, get $6 back'})).toEqual({mode:'single',maxUses:1,minCents:3000,rewardCents:600});
    expect(parse('Only online.',{translationZh:'消费满 $50 返 $20，最多 3 次'})).toEqual({mode:'unknown'});
    expect(parse('Shop (Hotel Purchases)\nEarn 10% back\nExpires 03/01/27',{merchant:'Shop (Hotel Purchases)'}))
      .toEqual({mode:'unknown',rateBps:1000});
  });
  it('keeps structured values, respects corrections and never changes the input',()=>{
    const usageRule:OfferUsageRule={mode:'repeat',maxUses:5,fixedPoints:50};
    const o=Object.freeze({id:'id',title:'Earn 10% on a single purchase',usageRule});
    expect(offerUsageRule(o)).toEqual(usageRule);
    expect(parse('Spend $50 or more, earn $25 back',{corrected:true})).toEqual({mode:'unknown'});
    expect(parse('Spend $50 in one or more purchases, earn $25 back',{corrected:true})).toEqual({mode:'unknown'});
    expect(parse('Earn 10% back on purchases, up to a total of $40',{rateBps:1200,capCents:1500})).toEqual({mode:'unknown',rateBps:1200,capCents:1500});
    expect(parse('Up to 3 times',{rewardCents:1250,minCents:3000})).toEqual({mode:'repeat',maxUses:3,rewardCents:1250,minCents:3000});
  });
});

describe('Chinese bank source',()=>{
  const cases:[string,OfferUsageRule][]=[
    ['消费满 $175，返 $35，最多 2 次（合计 $70）',{mode:'repeat',maxUses:2,minCents:17500,rewardCents:3500,capCents:7000}],
    ['单笔消费返 50%，合计最高 $30',{mode:'single',maxUses:1,rateBps:5000,capCents:3000}],
    ['符合条件的卖品消费返 10%，每自然年最高 $20',{mode:'ongoing',rateBps:1000,capCents:2000,period:'year'}],
    ['符合条件的消费每美元额外获得 +4 会员奖励积分，最多 5,000 积分',{mode:'ongoing',pointsPerDollar:4,pointsCap:5000}],
    ['每消费 1 美元可获 3 积分，上限 2,000 积分',{mode:'ongoing',pointsPerDollar:3,pointsCap:2000}],
    ['消费满 $250，获得 1,500 会员奖励积分',{mode:'unknown',minCents:25000,fixedPoints:1500}],
    ['累计消费满 200 美元，返现 30 美元，仅限一次',{mode:'single',maxUses:1,minCents:20000,rewardCents:3000,cumulativeSpend:true}],
    ['消费返 15%，合计最高 $30',{mode:'ongoing',rateBps:1500,capCents:3000}],
    ['每笔消费返现 5%，最高 10 美元',{mode:'ongoing',rateBps:500,capCents:1000}],
    ['满 $50 返 $20，最多可使用 2 次，总计 $40',{mode:'repeat',maxUses:2,minCents:5000,rewardCents:2000,capCents:4000}],
    ['每笔消费满 20 美元可返 3 美元，不限次数',{mode:'ongoing',minCents:2000,rewardCents:300}],
  ];
  it.each(cases)('parses %s',(terms,expected)=>expect(parse(terms)).toEqual(expected));
});

describe('unsupported or ambiguous rules',()=>{
  it.each([
    'Earn 4X points','Earn 3X miles','Earn 5,000 points per $20 spent','Get $15 back and 500 bonus points',
    'Earn 10% or 20% back on purchases','Earn $5 back or 1,000 points','Spend $20 earn $5 back. Spend $50 earn $15 back.',
    'Earn CAD $15 back','Get up to $30 back','Spend up to $100, get $5 back',
    'Earn 10% back on up to $100 in eligible purchases','Earn 10% back, up to $100 in purchases',
    'Get 10% back only when redeeming points','You will not receive $15 back','Spend $25, get $1,23 back',
    'Spend $50 get $5 back, up to 0 times','Spend $50 get $5 back, up to 2 times, limit one per card',
    'Spend $100, earn 101% back on purchases','Expires 01/31/27','Get $15 back up to 2 times per month',
    '消费满 100 加元，返 20 加元','每消费 10 美元获得 20 积分','每消费 $1 可获 4 倍积分',
    'Earn -$20 back','Get -20% cash back on purchases','Earn .5% back on purchases',
    'Earn 10% back on purchases, up to $5 per transaction','Earn 2 points per 10 dollars spent',
    'Earn 3 points per dollar and $1','Earn 10% back on purchases, up to $100 in total purchases',
    'Spend $40 or more, earn $10 back, up to two times','Spend $50 get $5 back. Not valid on a single purchase.',
  ])('does not guess %s',text=>expect(parse(text)).toEqual({mode:'unknown'}));
});
