import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeOffer} from '../core.mjs';
import {parseBatch, parseTile, reviewBatch, manualDraft} from '../batch.mjs';

const bean = 'Blue Bean Spend $35, get $5 back in-store through 12/31/2027';
const tea = '远山 线上满 $10 返 5.25%，最高 $20。2027年3月1日 至 2027年3月31日';
const card = {offers:[]};

test('translated rebates keep their separate USD threshold, reward, ceiling and labelled expiration',()=>{
  const heading='Sample - Official Online Shop';
  for(const [clause,kind,min,reward,cap] of [
    ['购物可享10%返利，最高可达125美元。','rate','','10','125'],
    ['购物返现10%，最高可达25美元。','rate','','10','25'],
    ['消费满 250 美元或以上，即可获得 50 美元返现','fixed','250','50',''],
    ['消费满 $250 或以上，即可获得 $50 返利','fixed','250','50',''],
    ['购物返现5.25%，最高可达1,250.50美元。','rate','','5.25','1250.50'],
    ['Spend $250 or more, 即可获得 50 美元返利','fixed','250','50',''],
  ]) {
    for (const ends of ['有效期至2027年1月18日','有效期至 2027 年 1 月 18 日','Expires 1/18/27','有效期至 1/18/27']) {
      const raw=[heading,clause,ends].join('\n');
      const {fields,needsChannelOnly} = parseTile(raw);
      assert.equal(fields.merchant,heading);
      assert.deepEqual([fields.kind,fields.min,fields.reward,fields.cap],[kind,min,reward,cap],raw);
      assert.equal(fields.end,'2027-01-18');
      assert.equal(fields.terms,raw);
      assert.equal(fields.channel,'');
      assert.equal(fields.status,'unknown');
      assert.equal(needsChannelOnly,true);
    }
  }
});

test('translated redemption counts, single transaction and excluded purchases require individual review',()=>{
  for(const [clause,min,reward,cap] of [
    ['消费满 250 美元或以上，即可获得 50 美元返利，最多可返现 3 次（总计150美元）。','250','50','150'],
    ['消费满250美元，即可获得50美元返现，最多可返现3次。','250','50',''],
    ['单笔购物可享10%返利，最高返利金额为25美元。','','10','25'],
    ['购物返现10%，不包含部分商品。','','10',''],
    ['购物返现10%，仅限指定门店。','','10',''],
  ]) {
    const {needsChannelOnly,fields,issues}=parseTile('Rose\n'+clause+'\nExpires 1/18/27');
    assert.equal(needsChannelOnly,false);
    assert.deepEqual([fields.min,fields.reward,fields.cap],[min,reward,cap]);
    assert.match(issues.join(),/限制/);
  }
  const incomplete = parseTile('Rose\n消费满250美元，最多可返现3次（总计150美元）。\nExpires 1/18/27');
  assert.equal(incomplete.fields.reward,'');
  assert.equal(incomplete.needsChannelOnly,false);
});

test('translated points clauses retain original amounts only in terms and never enter the cash queue',()=>{
  const input = [
    '每消费 1 美元（符合条件），即可赚取 6 点会员奖励积分®，最高可达 5,000 点。',
    '每消费一美元（符合条件），即可赚取 5 点会员奖励积分®，最高可达 15,000 积分。',
    '消费满50美元或以上，即可获得200点会员奖励积分。'
  ].map((line,i)=>'Sample '+i+'\n'+line+'\n有效期至2027年1月18日');
  const batch=parseBatch(input.join('\n'));
  assert.equal(batch.length,input.length);
  batch.forEach(({fields,issues,needsChannelOnly},i)=>{
    assert.equal(fields.merchant,'Sample '+i);
    assert.equal(fields.terms,input[i]);
    assert.equal(fields.end,'2027-01-18');
    assert.deepEqual([fields.min,fields.reward,fields.cap],['','','']);
    assert.match(issues.join(),/积分/);
    assert.equal(needsChannelOnly,false);
  });
});

test('issuer tiles use labelled US short expirations and never infer channels from merchant headings',()=>{
  const name = 'Example.com - The Official Online Shop';
  for(const [expires,end] of [['1/15/27','2027-01-15'],['12/31/26','2026-12-31'],['2/29/27','']]) {
    const raw = name+'\nSpend $50 or more, earn $10 back\nExpires '+expires;
    const {fields,issues} = parseTile(raw);
    assert.equal(fields.merchant,name);
    assert.equal(fields.channel,'');
    assert.equal(fields.min,'50');
    assert.equal(fields.reward,'10');
    assert.equal(fields.end,end);
    assert.equal(fields.terms,raw);
    assert.ok(issues.some(i=>i.includes('渠道')));
    if (!end) assert.ok(issues.some(i=>i.includes('日期')));
  }
  assert.equal(parseTile(name+'\nEarn 10% back in-store\nExpires 12/31/26').fields.channel,'store');
  assert.equal(parseTile(name+'\nEarn 10% back online\nExpires 12/31/26').fields.channel,'online');
  assert.equal(parseTile(name+'\nEarn 10% back\n1/15/27').fields.end,'');
});

test('cashback total and repeated credit total stay distinct from per-use reward and use count',()=>{
  const [rate,credit] = parseBatch([
    'Stone Coffee','Earn 10% back on purchases, up to a total of $125', 'Expires 12/31/26',
    'Blue Hotel','Spend $175 or more, earn $35 back, up to 2 times (total of $70)','Expires 1/15/27',
  ].join('\n'));
  assert.equal(rate.fields.cap,'125');
  assert.equal(rate.fields.kind,'rate');
  assert.equal(rate.fields.reward,'10');
  assert.equal(credit.fields.min,'175');
  assert.equal(credit.fields.reward,'35');
  assert.equal(credit.fields.cap,'70');
  assert.equal(credit.fields.end,'2027-01-15');
  assert.ok(credit.issues.some(i=>i.includes('限制')));
  assert.equal(parseTile('Cafe\nEarn 10% back up to a total of $1,250.50').fields.cap,'1250.50');
  assert.equal(parseTile('Cafe\nEarn $10 back, up to 2 times').fields.cap,'');
});

test('membership points preserve merchant and original terms without converting a reward or cap to dollars',()=>{
  const raw = 'Example.com - The Official Online Shop\nEarn +6 Membership Rewards® points per eligible dollar spent, up to 5,000 points\nExpires 1/15/27';
  const {fields,issues} = parseTile(raw);
  assert.equal(fields.merchant,'Example.com - The Official Online Shop');
  assert.equal(fields.terms,raw);
  assert.equal(fields.reward,'');
  assert.equal(fields.cap,'');
  assert.equal(fields.min,'');
  assert.equal(fields.channel,'');
  assert.equal(fields.status,'unknown');
  assert.ok(issues.some(i=>i.includes('积分')));
});

test('single tile keeps all wrapped terms and never assumes a channel or enrollment',()=>{
  for(const reward of ['get $10 back','earn $10 cashback','save $10','Cash back: $10']) {
    const raw = 'Cafe\nSpend $50 or more, '+reward+'\n\nParticipating locations\nExpires 12/31/2027\nAdded to Card';
    const {fields,issues,raw:source} = parseTile(raw);
    assert.equal(source,raw);
    assert.equal(fields.terms,raw);
    assert.equal(fields.merchant,'Cafe');
    assert.equal(fields.min,'50');
    assert.equal(fields.reward,'10');
    assert.equal(fields.end,'2027-12-31');
    assert.equal(fields.status,'unknown');
    assert.equal(fields.channel,'');
    assert.match(issues.join(),/渠道/);
  }
  for(const invalid of ['', ' \n ', bean+'\nCVV\n123', bean+'\nname@example.com', 'x'.repeat(799)+'\nyt'])
    assert.throws(()=>parseTile(invalid));
});

test('does not treat a redemption count as a dollar cap or choose between invalid dates',()=>{
  const row = parseTile('Cafe\nGet $5 back online up to 3 times\nExpires 2/29/2027 or 3/31/2027');
  assert.equal(row.fields.reward,'5');
  assert.equal(row.fields.cap,'');
  assert.equal(row.fields.end,'');
  assert.match(row.issues.join(),/日期/);
  assert.equal(parseTile('Cafe\nGet up to $15 back online').fields.reward,'');
  assert.equal(parseTile('Cafe\nSpend $10 get $5 or $8 back online').fields.reward,'');
});

test('paste mixed line endings, blank separators and contiguous issuer blocks', () => {
  const raw = [
    'Blue Bean','Spend $1,250.50 or more','Get $15 back online','Expires 12/31/2027','Add to Card',
    'Wild Fern','Earn 10% cash back in-store, up to $12','Added to Card',
    '', '', '商家：河床','消费满 $20','返 $5','门店','截止 2027/3/12','已领取',
  ].join('\r\n');
  const results = parseBatch(raw);
  assert.equal(results.length, 3);
  const [a,b,c] = results.map(r=>r.fields);
  assert.equal(a.merchant,'Blue Bean');
  assert.equal(a.min,'1250.50');
  assert.equal(a.reward,'15');
  assert.equal(a.channel,'online');
  assert.equal(a.end,'2027-12-31');
  assert.equal(b.merchant,'Wild Fern');
  assert.equal(b.kind,'rate');
  assert.equal(b.reward,'10');
  assert.equal(b.cap,'12');
  assert.equal(b.channel,'store');
  assert.equal(c.merchant,'河床');
  assert.equal(c.end,'2027-03-12');
  assert.equal(c.reward,'5');
  for (const item of results) {
    assert.equal(item.fields.status,'unknown');
    assert.equal(item.fields.terms,item.raw);
    assert.doesNotThrow(()=>makeOffer(item.fields));
  }
  assert.deepEqual(results[0].issues,[]);
  assert.match(results[1].issues.join(),/领取/);
  assert.match(results[2].issues.join(),/领取/);
});

test('one offer per line, English and Chinese, preserves even unsupported lines',()=>{
  const lines = [bean,tea,'no recognized rules','清泉商场 线上和线下消费满$20 返$5'];
  const rows = parseBatch(lines.join('\n'));
  assert.deepEqual(rows.map(r=>r.raw),lines);
  assert.equal(rows[0].fields.merchant,'Blue Bean');
  assert.equal(rows[1].fields.merchant,'远山');
  assert.equal(rows[1].fields.reward,'5.25');
  assert.equal(rows[1].fields.start,'2027-03-01');
  assert.equal(rows[1].fields.end,'2027-03-31');
  assert.ok(rows[2].issues.length);
  assert.equal(rows[3].fields.channel,'both');
  assert.equal(rows[3].fields.merchant,'清泉商场');
});

test('never assume channel from a conflicting or negative qualifier',()=>{
  for (const text of ['','not online','online only or in-store only','线上不适用','不含线下']) {
    const [row] = parseBatch('Meadow Get $5 back '+text);
    assert.equal(row.fields.channel,'');
    assert.match(row.issues.join(),/渠道/);
    assert.equal(reviewBatch(card,[row])[0].error,'');
    assert.ok(!Object.hasOwn(makeOffer(row.fields),'channel'));
  }
  assert.equal(parseBatch('Meadow Get $5 back online and in-store')[0].fields.channel,'both');
});

test('points, foreign currencies, ambiguous rewards and unsupported text cannot be saved as a cash amount',()=>{
  for (const rule of ['Get 1,500 Membership Rewards® points', 'Earn 3X miles', '返 5 倍积分',
    'Get €10', 'Get $5 or get $10', 'Get $5 or 20% back', 'Get 10% or 20% back',
    'Up to 20% back', 'No rebate listed']) {
    const [row] = parseBatch('Meadow online '+rule);
    assert.equal(row.fields.reward,'',rule);
    assert.ok(row.issues.length);
    assert.ok(reviewBatch(card,[row])[0].error);
  }
});

test('missing merchant, inexact date or malformed year remain reviewable',()=>{
  const [row] = parseBatch('Spend $5\nGet $1 back online\nExpires 1/31\nAdd to Card');
  assert.equal(row.fields.merchant,'');
  assert.equal(row.fields.end,'');
  assert.match(row.issues.join(),/日期/);
  assert.equal(row.fields.status,'unknown');
  assert.ok(reviewBatch(card,[row])[0].error);
});

test('rejects all input on private data anywhere, empty text or batch limits',()=>{
  for(const sensitive of ['1111-2222-3333-4444','１２３４ ５６７８ ９０１２ ３４５６','CVV: 000',
    '1234 5678\n9012 3456','a@example.com','\u202ehidden','卡尾号 0000','API_KEY: dummy','password: dummy']) {
    assert.throws(()=>parseBatch(bean+'\n'+sensitive),e=>/敏感/.test(e.message)&&!e.message.includes(sensitive));
  }
  for(const invalid of [null,undefined,{},'\t \n','']) assert.throws(()=>parseBatch(invalid),/粘贴/);
  assert.throws(()=>parseBatch('x'.repeat(80001)),/80,000/);
  assert.throws(()=>parseBatch(bean+'\n\n'+'z'.repeat(801)),/800/);
  assert.throws(()=>parseBatch('a'.repeat(790)+'\nSpend $2 Get $1'),/800/);
  assert.throws(()=>parseBatch(Array(101).fill(bean).join('\n')),/100/);
  assert.equal(parseBatch(Array(100).fill(bean).join('\n')).length,100);
});

test('duplicate checks use the current card and only selected rows, never mutate raw rows',()=>{
  const rows = parseBatch([bean,bean.toUpperCase(),tea,tea].join('\n'));
  const original = {offers:[makeOffer(rows[2].fields)]};
  const before = structuredClone({rows,original});
  assert.deepEqual(reviewBatch(original,rows).map(o=>o.duplicate),[false,true,true,true]);
  assert.deepEqual({rows,original},before);
  rows[0].selected = false;
  rows[3].selected = false;
  assert.deepEqual(reviewBatch(card,rows).map(o=>o.duplicate),[false,false,false,false]);
  rows[0].selected = true;
  rows[0].fields.channel = 'both';
  assert.deepEqual(reviewBatch(card,rows).map(o=>o.duplicate),[false,false,false,false]);
});

test('corrected fields take effect independently of original warnings and stale errors',()=>{
  const [row] = parseBatch('River\nGet 500 points');
  const [invalid] = reviewBatch(card,[row]);
  assert.ok(invalid.error);
  const fields = {...row.fields,merchant:'River',channel:'online',reward:'2',status:'available',terms:'Revised'};
  const [valid] = reviewBatch(card,[{...invalid,fields}]);
  assert.equal(valid.error,'');
  assert.equal(valid.duplicate,false);
  assert.deepEqual(valid.issues,row.issues);
  assert.equal(valid.fields.status,'available');
});

test('channel-only review excludes ambiguous, incomplete and points rows',()=>{
  const item=(term,end='Expires 12/31/27')=>parseTile('Market\n'+term+'\n'+end).needsChannelOnly;
  assert.ok(item('Spend $50, earn $10 back'));
  for(const term of ['Get 6X points','Earn $10 back online','Earn $10 back excluding food','Earn $5 back up to 2 times','Get 10% or $5 back']) assert.ok(!item(term),term);
  assert.ok(!item('Spend $50, earn $10 back',''));
});

test('manual points review preserves exact terms without attaching a dollar amount or changing the bank capture row',()=>{
  for(const clause of ['Earn +6 Membership Rewards® points per eligible dollar spent, up to 5,000 points',
    'Earn 4X points','Spend $100 and get 3,000 miles','每消费 1 美元即可赚取 6 点会员奖励积分®']){
    const raw='Example\n'+clause+'\nExpires 12/31/27';
    const original=parseTile(raw);
    const manual=manualDraft(original);
    assert.notEqual(original.fields.kind,'points');
    assert.equal(manual.fields.kind,'points',clause);
    assert.equal(manual.fields.status,'unknown');
    const offer=makeOffer(manual.fields);
    assert.equal(offer.terms,raw);
    for(const key of ['rewardCents','capCents','rateBps','channel'])assert.ok(!Object.hasOwn(offer,key));
    assert.equal(reviewBatch(card,[manual])[0].error,'');
  }
  for(const clause of ['Earn $10 and get 200 points','Earn 20% back and get 300 points','Get 500 points or $5 back'])
    assert.notEqual(manualDraft(parseTile('Example\n'+clause)).fields.kind,'points');
  const rows=['4','6','4'].map(x=>manualDraft(parseTile('Example\nEarn '+x+'X points')));
  assert.deepEqual(reviewBatch(card,rows).map(o=>o.duplicate),[false,false,true]);
});
