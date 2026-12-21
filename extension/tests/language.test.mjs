import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindTranslation} from '../language.mjs';
import {translatePhrase} from '../offer-phrases.mjs';
import {merchantLabel} from '../merchant-names.mjs';
import {checked,localTranslation} from '../translation.mjs';

const patterns=[
  [104,'Spend $50 or more, earn $25 back','消费满 $50，返 $25'],
  [99,'Earn 10% back on purchases, up to a total of $125','消费返 10%，合计最高 $125'],
  [22,'Spend $175 or more, earn $35 back, up to 2 times (total of $70).','消费满 $175，返 $35，最多 2 次（合计 $70）'],
  [6,'Earn 12.5% back on a single purchase, up to a total of $25','单笔消费返 12.5%，合计最高 $25'],
  [1,'Earn +6 Membership Rewards® points per eligible dollar spent, up to 5,000 points','符合条件的消费每美元额外获得 +6 会员奖励积分，最多 5,000 积分'],
  [1,'Earn +4 Membership Rewards® points per eligible dollar spent, up to 5,000 pts','符合条件的消费每美元额外获得 +4 会员奖励积分，最多 5,000 积分'],
  [2,'Spend $250 or more, earn 1,500 Membership Rewards® points','消费满 $250，获得 1,500 会员奖励积分'],
  [1,'Earn 5% back on purchases','消费返 5%'],
  [1,'Earn 10% back on qualifying concessions purchases, up to $40 per calendar year','符合条件的卖品消费返 10%，每自然年最高 $40'],
  [1,'Earn 15% back on qualifying food and beverage purchases, up to a total of $25','符合条件的餐饮消费返 15%，合计最高 $25'],
  [1,'Spend $35 or more, earn $10 back at select locations in the US and Canada','在美国和加拿大指定门店消费满 $35，返 $10'],
];
const offer=(merchant,rule)=>({id:crypto.randomUUID(),merchant,terms:merchant+'\n'+rule+'\nExpires 12/19/26',status:'enrolled'});
test('closed rules preserve entire phrases, including repeated rewards, dates, caps and restrictions',()=>{
  for(const [,rule,zh] of patterns){
    assert.equal(translatePhrase(rule),zh);
    const o=offer('HEYDUDE.com',rule);
    assert.equal(localTranslation(o),o.merchant+'\n'+zh+'\n有效期至 12/19/26');
    assert.equal(translatePhrase(rule+' except gift cards'),undefined);
    assert.equal(localTranslation({...o,terms:o.terms+'\nNew customers only.'}),undefined);
    assert.equal(localTranslation(offer('Example',rule+' or $100 back')),undefined);
  }
  assert.equal(checked('Earn 2,000 points','可获 2,000 元积分'),undefined);
  assert.equal(checked('Get 4 points','可获 4 英镑积分'),undefined);
  assert.equal(checked('Get $15 back','返 $15 现金'),'返 $15 现金');
});

function panel(t,offers,translate,translations={}){
  const element=()=>({children:[],parentElement:{},append(node){this.children.push(node)},replaceChildren(){this.children=[]}});
  const fields=Object.fromEntries(['#sample','#copy','#download','#missing-only','#local-translate','#translation-status','#with-zh','textarea'].map(id=>[id,element()]));
  fields['#with-zh'].checked=true;
  const modal={open:true,contains:()=>true,querySelector:id=>fields[id],addEventListener(){}};
  const model=Object.getOwnPropertyDescriptor(globalThis,'Translator'),doc=Object.getOwnPropertyDescriptor(globalThis,'document');
  t.after(()=>{
    for(const [name,prior] of [['Translator',model],['document',doc]]){
      if(prior)Object.defineProperty(globalThis,name,prior);else delete globalThis[name];
    }
  });
  globalThis.document={createElement:element};
  globalThis.Translator=translate?{availability:async()=>'downloadable',create:async()=>({translate,destroy(){}})}:undefined;
  const state={...fields,status:()=>fields['#translation-status'].textContent,run:()=>fields['#local-translate'].onclick()};
  bindTranslation({modal,card:{translations},text:JSON.stringify({offers}),update:value=>{state.offers=JSON.parse(value).offers;},cache:async result=>{state.saved=result;}});
  return state;
}

test('export 240 accepted local full texts with merchant names, no model, no mutated offer, original-only opt-out',t=>{
  const offers=patterns.flatMap(([n,rule])=>Array.from({length:n},()=>offer('Simply Blooms',rule)));
  // Add one additional case for a heading with a domain and descriptor.
  offers.push(offer('HEYDUDE.com - Shoes, slip-ons, and casual footwear',patterns[1][1]));
  assert.equal(offers.length,240);
  const state=panel(t,offers);
  assert.match(state.status(),/已检查 240 \/ 240 · 译文通过 240/);
  assert.equal(state.offers.filter(o=>o.chromeZh).length,240);
  assert.equal(state.offers.filter(o=>o.merchantZh).length,240);
  assert.equal(state.offers[0].merchantZh,merchantLabel('Simply Blooms').zh);
  assert.equal(state['#sample'].children.length,240);
  assert.equal(state['#sample'].children[0].children.at(-1).textContent,patterns[0][1]+'\nExpires 12/19/26');
  state['#with-zh'].checked=false;state['#with-zh'].onchange();
  assert.deepEqual(state.offers,offers);
});

test('rejected, failed, untranslated and valid entries are distinct; retry only missing fields',async t=>{
  const calls=[];
  let retry=false;
  const offers=['Cafe Alpha','Cafe Beta','Cafe Gamma'].map((name,i)=>offer(name,'Save $'+(i+1)+' on art.'));
  const state=panel(t,offers,async s=>{
    calls.push(s);
    if(s==='Cafe Alpha'&&!retry)return s;
    if(s.startsWith('Cafe'))return '咖啡厅';
    if(!retry&&s.includes('$2'))return '可省 $200';
    if(!retry&&s.includes('$3'))throw Error('private');
    return '艺术品消费可省 '+s.match(/\$\d/)[0];
  });
  await state.run();
  assert.match(state.status(),/已检查 3 \/ 3 · 译文通过 1/);
  assert.match(state.status(),/校验未通过 1 · 翻译失败 1 · 未处理 0/);
  assert.match(state.status(),/商家译名 2 \/ 3 · 保留原名 1/);
  assert.ok(!state.status().includes('private'));
  assert.equal(state.offers[0].merchantZh,undefined);
  assert.ok(state.offers[0].chromeZh);
  assert.equal(state.offers[1].merchantZh,'咖啡厅');
  assert.equal(state.offers[1].chromeZh,undefined);
  calls.length=0;retry=true;
  await state.run();
  assert.deepEqual(calls,['Cafe Alpha','Save $2 on art.','Save $3 on art.']);
  assert.match(state.status(),/已检查 3 \/ 3 · 译文通过 3/);
  assert.ok(state['#local-translate'].hidden);
  assert.equal(state.saved[offers[2].id].merchantZh,'咖啡厅');
  assert.ok(state.saved[offers[2].id].zh);
});

test('cached merchant and body are checked independently, stale or changed values discarded',t=>{
  const a=offer('Unknown Q','Save $2 on art.'),b=offer('Unknown R','Save $3 on art.'),c=offer('Unknown T','Save $5 on art.');
  const state=panel(t,[a,b,c],null,{
    [a.id]:{terms:a.terms,zh:'购物省 $2\n有效期至 12/19/26',merchant:'Before',merchantZh:'旧店名'},
    [b.id]:{terms:'before',zh:'消费省 $3',merchant:b.merchant,merchantZh:'新店名'},
    [c.id]:{terms:c.terms,zh:'消费省 $99',merchant:c.merchant,merchantZh:'<b>新店名'},
  });
  assert.ok(state.offers[0].chromeZh&&!state.offers[0].merchantZh);
  assert.ok(!state.offers[1].chromeZh&&state.offers[1].merchantZh);
  assert.ok(!state.offers[2].chromeZh&&!state.offers[2].merchantZh);
});

test('stop leaves unfinished offers pending and exports the accepted ones',async t=>{
  const offers=[offer('Simply Blooms','Save $5 on art.'),offer('Simply Blooms','Save $6 on art.')];
  const state=panel(t,offers,async s=>{
    if(s.includes('$6'))await state.run();
    return '消费省 $5';
  });
  await state.run();
  assert.match(state.status(),/已检查 1 \/ 2 · 译文通过 1/);
  assert.match(state.status(),/未处理 1/);
  assert.ok(state.offers[0].chromeZh&&!state.offers[1].chromeZh);
  assert.ok(!state['#copy'].disabled&&!state['#download'].disabled);
});
