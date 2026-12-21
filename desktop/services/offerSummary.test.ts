import {describe,expect,it} from 'vitest';
import type {CardOffer} from './cardOffers';
import {offerSummary} from './offerSummary';

const run=(terms:string,patch:Partial<CardOffer>={})=>offerSummary({
  id:'fixture',title:'Demo Shop',merchant:'Demo Shop',status:'enrolled',terms,...patch,
});

describe('local offer labels',()=>{
  it.each([
    ['Demo Shop\nSpend $60 or more, get 10% back online\nExpires 12/31/26','满 $60 返 10%'],
    ['Spend $1,250.50, get $15 back in-store','满 $1,250.50 返 $15'],
    ['Earn 10% back on purchases, up to a total of $125','返 10% · 最高 $125'],
    ['Earn 7.5% cash back with a $10.25 cash back maximum','返 7.5% · 最高 $10.25'],
    ['Spend $175 or more, earn $35 back, up to 2 times (total of $70)','满 $175 返 $35 · 最多 2 次 · 合计最高 $70'],
    ['Get a one-time $20 statement credit after you spend at least $80','满 $80 返 $20'],
    ['Spend $5 get $1 back. Participating locations. Gift cards are excluded.','满 $5 返 $1 · 限指定门店 · 不含礼品卡'],
    ['Spend $55, get $5 back at select stores. Excludes gift card purchases.','满 $55 返 $5 · 限指定门店 · 不含礼品卡'],
    ['Earn +6 Membership Rewards® points per eligible dollar spent, up to 5,000 points','每消费 $1 额外 6 会员积分 · 最多 5,000 积分'],
    ['Earn an additional 3 points per $1 spent, up to 1,200 points','每消费 $1 额外 3 积分 · 最多 1,200 积分'],
    ['Spend $100 or more, earn 1,500 Membership Rewards® points','满 $100 可获 1,500 会员积分'],
    ['Earn 4X points','4 倍积分'],
    ['Earn 10% cash back up to a $25 maximum','返 10% · 最高 $25'],
    ['Earn $15 cash back on your purchase of $100 or more','满 $100 返 $15'],
  ])('summarizes %s',(text,expected)=>expect(run(text)).toBe(expected));
  it('handles merchant title and multiline terms without leaking merchant, channel or date',()=>{
    const title='Hotels.com/amex (Prepaid Hotel Purchases)';
    expect(run(title+'\nSpend $300 or more, get $60 back online\nExpires 01/15/27',{title})).toBe('满 $300 返 $60 · 预付酒店订单');
    expect(run('',{title:'Spend $80 or more, get $15 back'})).toBe('满 $80 返 $15');
  });
  it('does not reintroduce a removed cash amount or replace verified fields',()=>{
    expect(run('Spend $70 get $5 back up to 3 times',{corrected:true,rewardCents:1200,minCents:5000})).toBe('满 $50 返 $12');
    expect(run('Get 12% cash back',{corrected:true})).toBeUndefined();
    expect(run('Get 30% back',{rateBps:1025,capCents:450})).toBe('返 10.25% · 最高 $4.50');
    expect(run('Spend $75 earn $10 back, up to 2 times (total of $20)',{minCents:7500,rewardCents:1000,capCents:2000})).toBe('满 $75 返 $10 · 最多 2 次 · 合计最高 $20');
  });
  it.each([
    'Get up to $30 back','Spend $50 get $5 or $10 back','Earn 10% or 20% back',
    'Spend $100 get $20 back. Spend $250 get $50 back.', 'Earn 2,000 points or $25 back',
    'Earn 5,000 points per $20 spent','Earn 10% back only when redeeming points',
    'Get $15 back and 500 bonus points','Earn CAD $15 back','Earn 3X miles',
    'Spend up to $100, get $5 back','Get 10% back on up to $100 in eligible purchases',
    'Earn 10% back, up to $100 in purchases','You will not receive $15 back',
    'Spend $25, get $1,23 back','Use gift cards only','Expires 01/31/27',
  ])('does not invent a value for %s',text=>expect(run(text)).toBeUndefined());
});
