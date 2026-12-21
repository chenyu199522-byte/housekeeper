import {it,expect} from 'vitest';
import {merchantDisplay,offerReading,machineType} from './offerReading';
import type {CardOffer} from './cardOffers';

const sample:CardOffer={id:'r',title:'Sample',merchant:'Simply Blooms',terms:'Simply Blooms\nSpend $50 or more, earn $25 back\nExpires 12/19/26',
  source:{card:'a',offer:'b',at:'2026-12-01T00:00:00.000Z'}};

it('renders both languages without mutating old records',()=>{
  const old=JSON.stringify(sample);
  expect(merchantDisplay(sample)).toMatchObject({en:'Simply Blooms',zh:'简约花坊',kind:'鲜花与礼品'});
  expect(machineType(sample)).toBe('machine');
  expect(offerReading(sample).rows).toEqual([
    {en:'Spend $50 or more, earn $25 back',zh:'消费满 $50，返 $25'},
    {en:'Expires 12/19/26',zh:'有效期至 12/19/26'}]);
  expect(JSON.stringify(sample)).toBe(old);
});
it('keeps actual Dot sentences and matches dates only when identical',()=>{
  const o:CardOffer={...sample,translationOrigin:'dot',translationZh:'符合要求的消费满 $50，返 $25。到期：12/19/26。'};
  expect(machineType(o)).toBe('dot');
  expect(offerReading(o).rows.map(x=>x.zh)).toEqual(['符合要求的消费满 $50，返 $25。','到期：12/19/26。']);
  expect(offerReading({...o,translationZh:'不同格式的完整译文。'}).rows).toHaveLength(1);
});
it('keeps the original descriptive heading but copies only the storefront',()=>{
  const merchant='HEYDUDE.com - Shoes, slip-ons, and casual footwear';
  const o={...sample,merchant,terms:sample.terms!.replace(sample.merchant!,merchant)};
  expect(merchantDisplay(o).en).toBe('HEYDUDE.com');
  expect(offerReading(o).title).toBe(merchant);
  expect(merchantDisplay({...sample,merchant:'New Shop',merchantZh:'新商店'}).zh).toBe('新商店');
});
it('never turns an unknown exception or a Chinese source into a complete English translation',()=>{
  const o={...sample,terms:sample.terms!.replace('back','back, except on gift cards')};
  expect(offerReading(o).rows[0].en).toContain('except on gift cards');
  expect(offerReading(o).rows[0].zh).toMatch(/暂无/);
  expect(machineType(o)).toBe('other');
  expect(offerReading({...sample,terms:'消费满 $50，返 $25'}).source).toBe('');
  expect(offerReading({...sample,corrected:true}).source).toBe('');
});
