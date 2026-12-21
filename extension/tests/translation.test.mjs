import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localSummary,chromeStatus,openTranslator} from '../translation.mjs';

for(const [terms,expected] of [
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
    ['Spend $60 in a single purchase, get $10 back. New customers only.','满 $60 返 $10 · 限单笔 · 限新用户'],
    ['Spend $80 in one or more purchases, earn $15 back in the U.S. only.','满 $80 返 $15 · 可累计 · 限美国'],
])test('local rule: '+terms,()=>assert.equal(localSummary({terms}),expected));

for(const terms of [
    'Get up to $30 back','Spend $50 get $5 or $10 back','Earn 10% or 20% back',
    'Spend $100 get $20 back. Spend $250 get $50 back.', 'Earn 2,000 points or $25 back',
    'Earn 5,000 points per $20 spent','Earn 10% back only when redeeming points',
    'Get $15 back and 500 bonus points','Earn CAD $15 back','Earn 3X miles',
    'Spend up to $100, get $5 back','Get 10% back on up to $100 in eligible purchases',
    'Earn 10% back, up to $100 in purchases','You will not receive $15 back',
    'Spend $25, get $1,23 back','Use gift cards only','Expires 01/31/27',
])test('does not invent a value: '+terms,()=>assert.equal(localSummary({terms}),undefined));

for(const [merchant,body] of [
  ['懒狗餐厅酒吧','每消费 1 美元（符合条件），即可赚取 4 点会员奖励积分®，最高可达 5,000 点。'],
  ['乘坐Italo列车畅游意大利','消费满 250 美元或以上，即可获得 50 美元返现'],
])test('retains a translated offer body verbatim: '+merchant,()=>{
  const terms=merchant+'\n'+body+'\n有效期至2026年12月27日';
  assert.equal(localSummary({merchant,terms}),body);
  assert.equal(localSummary({title:merchant,terms:body}),body);
});

test('handles multiline merchant headings and corrected values without changing the source',()=>{
  const title='Hotels.com/amex (Prepaid Hotel Purchases)';
  assert.equal(localSummary({title,terms:title+'\nSpend $300 or more, get $60 back online\nExpires 01/15/27'}),'满 $300 返 $60 · 预付酒店订单');
  assert.equal(localSummary({title:'Spend $80 or more, get $15 back'}),'满 $80 返 $15');
  const fixture=Object.freeze({terms:'Spend $70 get $5 back up to 3 times',corrected:true,rewardCents:1200,minCents:5000});
  assert.equal(localSummary(fixture),'满 $50 返 $12');
  assert.equal(localSummary({corrected:true,terms:'Get 12% back'}),undefined);
  assert.equal(localSummary({rateBps:1025,capCents:450}),'返 10.25% · 最高 $4.50');
  assert.equal(localSummary({terms:'Earn 1,000 points',rewardCents:1000}),'1,000 积分');
  assert.equal(localSummary({rateBps:2000,rewardCents:1000}),undefined);
  assert.equal(localSummary({rateBps:-2}),undefined);
  assert.equal(localSummary({}),undefined);
});

function install(t,api){
  const previous=Object.getOwnPropertyDescriptor(globalThis,'Translator');
  Object.defineProperty(globalThis,'Translator',{value:api,configurable:true});
  t.after(()=>{
    if(previous) Object.defineProperty(globalThis,'Translator',previous);
    else delete globalThis.Translator;
  });
}

test('availability never starts a download or translates a bank page',async t=>{
  let created=0;
  install(t,undefined);
  assert.equal(await chromeStatus(),'unavailable');
  await assert.rejects(openTranslator(),/不支持/);
  install(t,{create(){created++},availability:async()=>{throw Error('private')}});
  assert.equal(await chromeStatus(),'unavailable');
  for(const status of ['available','downloading','downloadable','unavailable','unknown']){
    install(t,{create(){created++},availability:async options=>{
      assert.deepEqual(options,{sourceLanguage:'en',targetLanguage:'zh'});
      return status;
    }});
    assert.equal(await chromeStatus(),status==='unknown'?'unavailable':status);
  }
  assert.equal(created,0);
});

test('direct creation propagates progress fractions and destroys the session exactly once',async t=>{
  const ctrl=new AbortController(),progress=[];
  let count=0,destroyed=0,report;
  install(t,{async create(options){
    count++;
    assert.equal(options.sourceLanguage,'en');
    assert.equal(options.targetLanguage,'zh');
    assert.equal(options.signal,ctrl.signal);
    options.monitor({addEventListener(name,fn){assert.equal(name,'downloadprogress');report=fn;}});
    for(const loaded of [0,0.4,NaN,1])report({loaded});
    return {destroy(){destroyed++},translate:async(terms,opts)=>{
      assert.equal(terms,'Get $10 back');
      assert.equal(opts.signal,ctrl.signal);
      return '可返 10 美元';
    }};
  }});
  const promise=openTranslator(ctrl.signal,x=>progress.push(x));
  assert.equal(count,1);
  const native=await promise;
  report({loaded:.8});
  assert.deepEqual(progress,[0,.4,1]);
  assert.equal(await native.translate('Get $10 back'),'可返 10 美元');
  native.destroy();
  native.destroy();
  assert.equal(destroyed,1);
  assert.equal(await native.translate('Get $10 back'),undefined);
});

test('checks amounts, currency, dates, percentages, signs, points and unsafe output',async t=>{
  let result,calls=0;
  install(t,{async create(){return {destroy(){},translate:async()=>{calls++;return result;}}}});
  const native=await openTranslator();
  for(const [text,zh,ok] of [
    ['Earn $25 back by 12/31/27','截至 12/31/27，返 $25。',false],
    ['Get $25 back by 12/31/27','返现 $25，有效期至 12/31/27。',true],
    ['Get $25 back by 12/31/27','返现 $25，有效期至 12/30/27。',false],
    ['Get $25 back','可返 25 美元。',true],['Get $25 back','可返 25 欧元。',false],
    ['Get $25 back','可返 25% 。',false],['Earn 10% cash back','可返 10％ 。',true],
    ['Earn 10% cash back','可返 1％ 。',false],
    ['Spend $100 and earn 2,000 points','消费满 100 美元可获 2000 积分',true],
    ['Earn +6 points per dollar','每美元可获 +6 积分',true],
    ['Earn +6 points per dollar','每美元可获 6 积分',false],
    ['Earn 1,500 points','可获 1,500 美元',false],['Earn 4X points','可获 4 倍积分',true],
    ['Earn 5,000 miles','可获 5,000 积分',false],
    ['Get $5 back','Get $5 back',false],
    ['Get $5 back','返现 $5，访问 example.com',false],
    ['Get $5 back','返现 $5，<script>',false],
  ]){
    result=zh;
    assert.equal(await native.translate(text),ok?zh:undefined,text+' -> '+zh);
  }
  const before=calls;
  for(const raw of ['','a'.repeat(801),'纯中文内容','Your card number 1234567890123456']){
    assert.equal(await native.translate(raw),undefined);
  }
  assert.equal(calls,before);
  native.destroy();
});

test('failed downloads and errors never surface raw exception details',async t=>{
  for(const name of ['NotAllowedError','NetworkError','NotSupportedError']){
    install(t,{create:async()=>{throw new DOMException('private message',name);}});
    await assert.rejects(openTranslator(),error=>!error.message.includes('private'));
  }
  install(t,{create:async()=>({destroy(){},translate:async()=>{throw Error('private');}})});
  const native=await openTranslator();
  assert.equal(await native.translate('Get $20 back'),undefined);
  native.destroy();
});

test('cancellation before, during and after creation discards any late result',async t=>{
  const before=new AbortController(),during=new AbortController(),after=new AbortController();
  let created=0,destroyed=0;
  before.abort();
  install(t,{async create(options){
    created++;
    if(options.signal===during.signal)during.abort();
    return {destroy(){destroyed++},translate:async()=>{after.abort();return '返现 $5';}};
  }});
  await assert.rejects(openTranslator(before.signal),{name:'AbortError'});
  assert.equal(created,0);
  await assert.rejects(openTranslator(during.signal),{name:'AbortError'});
  const native=await openTranslator(after.signal);
  await assert.rejects(native.translate('Get $5 back'),{name:'AbortError'});
  native.destroy();
  assert.equal(destroyed,2);
  assert.equal(created,2);
});

test('240 equivalent offers pass when Chrome localizes the US expiry date in 209 of them',async t=>{
  install(t,{create:async()=>({destroy(){},translate:async raw=>raw.split('\n')[0]+'\n消费满 50 美元，返 25 美元。\n'+
    (raw.includes('Alpha')?'有效期至 12/19/26':'有效期至 2026 年 12 月 19 日')})});
  const engine=await openTranslator();
  let accepted=0;
  for(let i=0;i<240;i++){
    const terms=(i>=209?'Alpha':'Beta')+' '+i+'\nSpend $50 or more, earn $25 back\nExpires 12/19/26';
    if(await engine.translate(terms))accepted++;
  }
  engine.destroy();
  assert.equal(accepted,240);
});

test('an offer keeps the date and an untranslated heading even when the model rewrites dates',async t=>{
  const calls=[];
  install(t,{create:async()=>({destroy(){},translate:async raw=>{
    calls.push(raw);
    return raw.includes('Expires')?'有效期另见 12/20/26':'订购图书满 $50，返 $25。';
  }})});
  const engine=await openTranslator();
  const merchant='Mock Company';
  const terms=merchant+'\nOrder $50 in books, receive $25 back\nExpires 12/19/26';
  const result=await engine.offer({merchant,terms});
  assert.equal(result.zh,merchant+'\n订购图书满 $50，返 $25。\n有效期至 12/19/26');
  assert.deepEqual(calls,['Order $50 in books, receive $25 back']);
  engine.destroy();
});

test('changed dates, altered amounts, altered links and private data fail validation',async t=>{
  let out;
  install(t,{create:async()=>({destroy(){},translate:async()=>out})});
  const engine=await openTranslator();
  for(const [text,zh] of [
    ['Get $25 back by 12/19/26','返现 25 美元，有效期至 2026年12月20日'],
    ['Get $25 back by 12/01/26','返现 25 美元，有效期至 2026年1月12日'],
    ['Get $25 back by 02/29/27','返现 25 美元，有效期至 2027年2月29日'],
    ['Get $25 back by 12/19/26','返现 250 美元，有效期至 2026年12月19日'],
    ['Shop at test.com.fake.org','在 test.com 消费'],
    ['Shop at test.com','在 https://中文 消费'],
    ['Get 500 points','获得 500 美元'],
    ['Earn 15% back','返现 15% <账户>'],
  ]){
    out=zh;
    assert.equal((await engine.offer({terms:text})).error,'invalid',text);
  }
  engine.destroy();
});

test('merchant name and body are validated separately, with native errors distinct from rejections',async t=>{
  let out;
  install(t,{create:async()=>({destroy(){},translate:async()=>{if(out instanceof Error)throw out;return out;}})});
  const engine=await openTranslator();
  for(const [name,zh] of [['Cafe 23','咖啡馆 24'],['Cafe 23','咖啡馆'],['Cafe','咖啡\n二行'],['Cafe','咖啡 <b>'],['Cafe','咖啡 www.bad.com'],['Cafe','名'.repeat(161)],['Cafe','card number 1234567890123456 咖啡馆']]){
    out=zh;
    assert.equal((await engine.merchant(name)).error,'invalid');
  }
  out='咖啡馆 23';
  assert.equal((await engine.merchant('Cafe 23')).zh,out);
  out='Brand';
  assert.equal((await engine.merchant('Brand')).error,'unchanged');
  out=Error('sensitive message');
  assert.deepEqual(await engine.offer({terms:'Save $10 on art.'}),{error:'failed'});
  assert.deepEqual(await engine.merchant('Brand'),{error:'failed'});
  engine.destroy();
});

test('issuer trademark heading matches its normalized merchant without editing the original',async()=>{
  const {localTranslation}=await import('../translation.mjs');
  const terms='Example Venue™\nEarn 10% back on qualifying concessions purchases, up to $100 per calendar year\nExpires 12/19/26';
  const zh=localTranslation({merchant:'Example VenueTM',terms});
  assert.match(zh,/^Example Venue™\n/);
  assert.match(zh,/10%.*每自然年.*\$100/);
  assert.equal(localTranslation({merchant:'Example',terms}),undefined);
});
