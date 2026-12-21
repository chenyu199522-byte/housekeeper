// Public help/offer pages only. No user-supplied URL and no enrollment API.
import {wfUsbBanks} from './banks/wf-usb.mjs';
import {boaCitiBanks} from './banks/boa-citi.mjs';
import {partnerBanks} from './banks/partners.mjs';
import {couponBanks} from './banks/coupons.mjs';
const chase={name:'Chase',hosts:['secure.chase.com'],url:'https://www.chase.com/personal/merchant-offers',
  hint:'请在 Chase Offers 列表核对选卡。大通会逐项打开详情，确认后插件自动返回原卡。'};
const amex={name:'Amex',hosts:['global.americanexpress.com'],url:'https://www.americanexpress.com/en-us/benefits/offers/',
  hint:'请在 Amex Offers 选定一张卡。运通条款限制未经允许的自动领取，可能取消资格。部分优惠只能选一张卡。'};
export const issuers = Object.freeze({
  sapphire:chase, amex, chase, 'amex-us':amex, ...boaCitiBanks, ...wfUsbBanks, ...partnerBanks, ...couponBanks
});
export const readerKey=product=>product==='chase'?'sapphire':product==='amex-us'?'amex':product;

export function demoCard() {
  return {
    ref:'demo', label:'示例信用卡', demo:true,
    offers:[
      {id:'cafe',merchant:'咖啡店',minCents:2000,rewardCents:400,category:'咖啡'},
      {id:'fuel',merchant:'加油站',rateBps:500,capCents:1000,category:'加油'},
      {id:'hotel',merchant:'连锁酒店',minCents:30000,rewardCents:6000,category:'酒店'}
    ].map(o => ({...o, demo:true, status:'available', channel:'both'}))
  };
}

// A provider returns one receipt for one request. It cannot update offer state.
export function createDemoProvider() {
  const success = new Map();
  let firstFuelAttempt = true;
  return {
    async enroll({ref,id}) {
      if (ref !== 'demo') throw Error('演示仅适用于示例卡。');
      if (success.has(id)) return success.get(id);
      if (id === 'fuel' && firstFuelAttempt) {
        firstFuelAttempt = false;
        return {ref,id,ok:false,reason:'模拟超时，可重试'};
      }
      const result = {ref,id,ok:true,receipt:'demo-' + id};
      success.set(id,result);
      return result;
    }
  };
}

export async function runDemoBatch(card, selected, provider) {
  if (!card.demo || card.ref !== 'demo') throw Error('仅支持演示卡。');
  const results = [];
  const receipts = new Set(card.offers.map(o => o.receipt).filter(Boolean));
  for (const id of new Set(selected)) {
    const offer = card.offers.find(o => o.id === id && o.demo);
    if (!offer || offer.status === 'enrolled') continue;
    try {
      const r = await provider.enroll({ref:card.ref,id});
      const valid = r?.ref === card.ref && r?.id === id;
      if (valid && r.ok === true && typeof r.receipt === 'string' && r.receipt && !receipts.has(r.receipt)) {
        offer.receipt = r.receipt;
        offer.status = 'enrolled';
        delete offer.failure;
        receipts.add(r.receipt);
      } else {
        offer.failure = valid && r.ok === false && r.reason || '回执缺失或不匹配';
      }
    } catch {
      offer.failure = '请求失败，可重试';
    }
    results.push({id,ok:offer.status === 'enrolled',receipt:offer.receipt,reason:offer.failure});
  }
  return results;
}
