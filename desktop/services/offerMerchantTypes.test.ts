import {expect, it} from 'vitest';
import type {CardOffer} from './cardOffers';
import {merchantLabel} from './merchant-names.mjs';
import catalogSource from './merchant-names.mjs?raw';
import {merchantTypeOptions, merchantTypes} from './offerMerchantTypes';

const offer=(merchant:string,category?:string):CardOffer=>({id:merchant,title:merchant,merchant,category});

it('covers every catalog entry without exposing the individual descriptions as menu items',()=>{
  const entries=catalogSource.split('`')[1].trim().split(/\r?\n/).map(line=>line.split('|'));
  expect(entries.length).toBeGreaterThanOrEqual(261);
  const uncategorized:string[]=[];
  for(const [name,,kind] of entries){
    expect(merchantLabel(name)?.kind,name).toBe(kind);
    const types=merchantTypes(offer(name));
    expect(types.length,name).toBeGreaterThan(0);
    expect(new Set(types).size,name).toBe(types.length);
    if(types.includes('其他'))uncategorized.push(name+' · '+kind);
  }
  expect(uncategorized).toEqual([]);
  const options=merchantTypeOptions(entries.map(([name])=>offer(name)));
  expect(options.length).toBeLessThanOrEqual(17);
  expect(options[0].name).toBe('餐饮');
});

it('keeps human dining separate from retail food, pet food and kitchen equipment',()=>{
  for(const name of ['Lazy Dog Restaurant & Bar','McDonald’s','Starbucks','Dunkin’','Uber Eats','DoorDash','Carnegie Deli'])
    expect(merchantTypes(offer(name)),name).toContain('餐饮');
  for(const name of ['openfarmpet','The Pets Table','Whisker','Happy Pet Food','猫粮店']){
    expect(merchantTypes(offer(name)),name).toEqual(['宠物']);
  }
  for(const name of ['shopjura','Coffee Makers','咖啡机专卖店','家庭咖啡器具']){
    expect(merchantTypes(offer(name)),name).toEqual(['家居家电']);
  }
  expect(merchantTypes(offer('shopjura','咖啡'))).not.toContain('餐饮');
  expect(merchantTypes(offer('openfarmpet','Food & Dining'))).toEqual(['宠物']);
  expect(merchantTypes(offer('Kitchen','Coffee & Espresso Machines'))).not.toContain('餐饮');
  expect(merchantTypes(offer('Kansas City Steak Co'))).toEqual(['食品百货']);
  expect(merchantTypes(offer('Wine Country Gift Baskets'))).toEqual(['食品百货','鲜花礼品']);
});

it('allows multiple relevant types while keeping ordinary fashion and jewelry separate from luxury',()=>{
  expect(merchantTypes(offer('Baccarat - Luxury Home'))).toEqual(['奢侈品','家居家电']);
  expect(merchantTypes(offer('www.VERSACE.com - Apparel'))).toEqual(['奢侈品','服装鞋包','珠宝配饰']);
  expect(merchantTypes(offer('London Jewelers'))).toEqual(['奢侈品','珠宝配饰']);
  expect(merchantTypes(offer('KAY Jewelers'))).toEqual(['珠宝配饰']);
  expect(merchantTypes(offer('Nike','积分'))).toEqual(['服装鞋包','运动户外']);
  expect(merchantTypes(offer('HEYDUDE.com - Shoes, slip-ons, and casual footwear'))).toEqual(['服装鞋包']);
  expect(merchantTypes(offer('Simply Blooms'))).toEqual(['鲜花礼品']);
});

it('accepts a bilingual category or descriptive merchant, never uses exclusions or reward terms',()=>{
  expect(merchantTypes(offer('Brand','奢侈品、珠宝腕表'))).toEqual(['奢侈品','珠宝配饰']);
  expect(merchantTypes(offer('New brand','Luxury Apparel'))).toEqual(['奢侈品','服装鞋包']);
  expect(merchantTypes(offer('Local','Restaurants & Cafés'))).toEqual(['餐饮']);
  expect(merchantTypes(offer('Local','超市百货'))).toEqual(['食品百货']);
  expect(merchantTypes({...offer('Local'),merchantZh:'街角餐厅'})).toEqual(['餐饮']);
  expect(merchantTypes({id:'2',title:'Starbucks'})).toEqual(['餐饮']);
  const original=Object.freeze({...offer('Example','里程积分'),title:'Gift cards not eligible',terms:'Excludes hotels and dining.',translationZh:'酒店和餐饮不参加。'});
  expect(merchantTypes(original)).toEqual(['其他']);
});

it('only includes populated options in stable order and counts each offer once per matching type',()=>{
  const records=[offer('Unknown'),offer('KAY Jewelers','珠宝饰品'),offer('London Jewelers','Luxury jewelry'),
    offer('Starbucks','Dining'),{...offer('Starbucks'),id:'second'}];
  expect(merchantTypeOptions([])).toEqual([]);
  expect(merchantTypeOptions(records)).toEqual([
    {name:'餐饮',count:2},{name:'奢侈品',count:1},{name:'珠宝配饰',count:2},{name:'其他',count:1}
  ]);
  expect(merchantTypeOptions([...records].reverse())).toEqual(merchantTypeOptions(records));
});
