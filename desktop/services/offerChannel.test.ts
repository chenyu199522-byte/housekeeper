import {describe,expect,it} from 'vitest';
import type {CardOffer} from './cardOffers';
import {inferOfferChannel,verifiedChannel} from './offerChannel';

const infer=(terms:string,extra:Partial<CardOffer>={})=>inferOfferChannel(Object.freeze({
  id:'offer',title:'Demo Market',merchant:'Demo Market',status:'enrolled',terms,...extra
}));

describe('inferOfferChannel reads explicit terms only',()=>{
  it.each([
    ['Demo Market\nSpend $20, get $5 back. ONLINE ONLY.\nExpires 1/15/27','online'],
    ['Valid for online purchases only','online'],
    ['Only valid online at https://demo.example/orders','online'],
    ['Applicable exclusively online','online'],
    ['Valid in store only','store'],
    ['Valid only for in-store transactions','store'],
    ['Spend $30, get $5 back on in‑store purchases only.','store'],
    ['Valid in-store and online','both'],
    ['Valid online or in stores','both'],
    ['Online & in-store purchases','both'],
    ['Online/in-store','both'],
    ['仅限线上消费，消费满 250 美元即可返现。','online'],
    ['仅适用于网上购买','online'],
    ['仅限店内消费','store'],
    ['只可在实体店使用','store'],
    ['门店专享','store'],
    ['线上和线下均可使用','both'],
    ['支持门店及线上消费','both'],
    ['线上、线下门店均可','both'],
    ['仅供线上消费','online'],
    ['线下实体门店和线上均可使用','both'],
    ['Only valid in physical stores.','store'],
    ['Only available for purchases online.','online'],
    ['Online only. Expires May 1, 2027.','online'],
    ['Spend $50 or more, get $10 back. In-person only.','store'],
    ['Valid online only.\nView details','online'],
  ])('reads %s',(terms,expected)=>expect(infer(terms)).toBe(expected));
  it('removes merchant headers and ignores marketing titles',()=>{
    expect(infer('商家：Online Only\r\n仅限门店',{merchant:'Online Only'})).toBe('store');
    expect(infer('Online Only\nSpend $80, get $15 back',{merchant:'Online Only'})).toBeUndefined();
    expect(infer('Spend $80 at Online Only',{merchant:'Online Only'})).toBeUndefined();
    expect(infer('Online Only\nSpend $80',{merchant:undefined,title:'Online Only'})).toBeUndefined();
    expect(infer('Spend $30',{title:'In-store only',category:'仅限门店'})).toBeUndefined();
    expect(infer('Spend $30',{terms:undefined})).toBeUndefined();
    expect(infer('In-store only',{channel:'online'})).toBeUndefined();
  });
  it.each([
    '', 'Shop online','In-store purchases', 'Learn more online at shop.example',
    'Redeem at https://merchant.example/online-only', 'shop.example/in-store-only',
    '消费满 250 美元即可返现', '线上可用', '可在门店使用', '网上查询详情',
    'Online only?','Online only, excludes gift cards','Only online except holidays',
    'Not online only','Offer isn’t valid in-store only','Valid only in-store. No online purchases.',
    'In-store only or online only', 'online only, pickup in store',
    'Spend online, return in-store', 'Online only. In-store only.',
    'Online or in-store. Exclusions apply.', 'At participating locations in-store and online',
    '仅限线上，部分商品除外', '仅限线上，但不适用于礼品卡', '不只限线下',
    '仅限门店，线上也可', '仅限线上或仅限店内', '线上和线下不通用', '门店专享？',
    'Activation online only','Register online only', 'Order online and in-store pickup',
    'Spend $20, get $5. Online only at select retailers.', 'Online only, except on gift cards',
    '除礼品卡外，仅限线上', '仅限线上领取，满 20 返 5', '只可在门店取货',
  ])('requires review for %s',terms=>expect(infer(terms)).toBeUndefined());
});

describe('reviewed channels require matching obligations in the source and its exact quote',()=>{
  const row=(terms:string,merchant='Demo Market')=>({title:merchant,id:'demo',merchant,terms});
  it.each([
    ['Eligible purchases must be made through the merchant website.','online'],
    ['Eligible purchases must be made exclusively on the merchant website.','online'],
    ['Only valid for purchases made through the merchant website.','online'],
    ['Purchases must be made online.','online'],
    ['Orders must be placed at the merchant’s physical store.','store'],
    ['Purchases must be made in person.','store'],
    ['Purchases must be made in store.','store'],
    ['Valid in-store and online.','both'],
    ['订单必须通过官网完成。','online'],
    ['消费必须在实体店完成。','store'],
  ])('accepts an exact obligation alongside a spend threshold: %s',(evidence,channel)=>{
    const terms='Demo Market\nSpend $60 or more and earn $10 back. '+evidence+'\nExpires May 1, 2027.';
    expect(verifiedChannel(row(terms),channel,evidence)).toBe(true);
    expect(verifiedChannel(row(terms),channel,'Spend $60')).toBe(false);
    expect(verifiedChannel(row(terms),channel,evidence+'!')).toBe(false);
    expect(verifiedChannel(row(terms),channel==='online'?'store':'online',evidence)).toBe(false);
  });
  it.each([
    'View details online only.', 'Read the terms online only.', 'Offer must be added online only.',
    'Discount codes available online only.', 'Offer details available online only.',
    'Online only or by phone.', 'Online only or the app.', 'Online only or over the counter.',
    'Online only. Orders must be placed at a physical store.', 'Online only. Also accepted at stores.',
    'Online only. Purchase at retail locations.', 'In-store only. Also valid on the merchant website.',
    'Eligible purchases must be made online. Physical locations also qualify.',
    'Eligible orders must be made online and at retail locations.',
    'Online orders must be placed through the merchant website.',
    '仅限线上查看详情', '消费须通过官网查询。','仅限线上或电话购物', '仅限线上或柜台购买。',
    '订单须在线完成。实体店亦可使用。','订单须在门店完成，在线下单也可使用。',
  ])('does not classify conflicting, secondary or non-payment text: %s',terms=>{
    expect(infer(terms)).toBeUndefined();
    for(const c of ['store','online','both'])expect(verifiedChannel(row(terms),c,terms)).toBe(false);
  });
  it('does not accept a merchant heading as evidence or omit contradictory text',()=>{
    const text='Eligible purchases must be made through the merchant website.';
    expect(verifiedChannel(row(text+'\nEarn $5 back',text),'online',text)).toBe(false);
    expect(verifiedChannel(row(text+' In-store only.'),'online',text)).toBe(false);
    expect(verifiedChannel(row('Not Online only.'),'online','Online only.')).toBe(false);
    expect(verifiedChannel({...row(text),channel:'store'},'online',text)).toBe(false);
  });
});
