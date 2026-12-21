import {beforeEach,describe,it,expect,vi} from 'vitest';
import type {User} from '../types';
import {generateAI} from './ai';
import {startActivity,finishActivity,verifyOwner} from './assistantActivity';
import {canTranslateTerms,isValidMerchantTranslation,isValidOfferTranslation,translateTerms,type TranslationSource} from './offerTranslation';

vi.mock('./ai',()=>({generateAI:vi.fn()}));
vi.mock('./assistantActivity',()=>({verifyOwner:vi.fn(),startActivity:vi.fn(),finishActivity:vi.fn()}));

const user:User={id:'local-owner',apiKey:'fixture-api',aiModel:'fixture-model',username:'personal-name'};
const run=(rows:TranslationSource[],progress=vi.fn(),controller=new AbortController())=>
  translateTerms(user,rows,controller.signal,progress);
const offers=(n:number)=>Array.from({length:n},(_,i)=>({id:'local-id-'+i,terms:'Spend $'+(i+1)+' get 10% back.'}));
const reply=(items:unknown)=>({text:JSON.stringify({items}),sources:[]});
const packet=(text:string)=>JSON.parse(text.split('\n').at(-1)!).items as {i:number;terms:string}[];
const translate=async(_key:string,prompt:string)=>reply(packet(prompt).map(({i,terms})=>({
  i,zh:'消费满 '+terms.match(/\$\d+/)?.[0]+'，返现 10%。',
})));
beforeEach(()=>{
  vi.resetAllMocks();
  vi.mocked(startActivity).mockResolvedValue('event');
  vi.mocked(finishActivity).mockResolvedValue();
  vi.mocked(generateAI).mockImplementation(translate);
});

describe('offer translation privacy',()=>{
  it.each([
    '仅限美国门店使用','Acme 满 100 返 20，仅限门店','', 'word '.repeat(161),'Contact alice@example.org',
    'Dear Alice, use this card','Your card ending in 1234','Account # 9876','Visa •••• 1234',
    'Your card 1234-5678-1234-5678','Card 1234\u200b5678','Use sk-proj-fixture-not-real for discount',
    'Use API key: sample','Use code. CVV 123','Call +1 (555) 123-4567','Send to 123 Main Street',
    'Use PIN 4567','Name: Jane Smith','Claim with your membership number 12345',
    'Go to https://example.com/redeem?session=foo','Visit example.com/redeem#user',
  ])('rejects before prompting: %s',text=>expect(canTranslateTerms(text)).toBe(false));
  it('accepts a merchant heading and multiline terms',()=>{
    expect(canTranslateTerms('Hotels.com/amex (Prepaid Hotel Purchases)\nSpend $300 get $60 back')).toBe(true);
  });
  it('requires configuration, a unique local identity and at most 500 inputs',async()=>{
    await expect(translateTerms({...user,apiKey:' '},offers(1),new AbortController().signal,vi.fn())).rejects.toThrow('密钥');
    await expect(run([...offers(1),...offers(1)])).rejects.toThrow('重复');
    await expect(run(offers(501))).rejects.toThrow('过多');
    expect(startActivity).not.toHaveBeenCalled();
    expect(generateAI).not.toHaveBeenCalled();
  });
  it('sends no rejected content or local fields, and logs only batch counts',async()=>{
    const progress=vi.fn(),ctrl=new AbortController();
    const rows=[...offers(1),{id:'private',terms:'Visit https://example.org?uid=23'}];
    const result=await run(rows,progress,ctrl);
    expect(progress.mock.calls.map(c=>c[0])).toEqual([1,2]);
    expect(result.get('local-id-0')).toBe('消费满 $1，返现 10%。');
    const [api,prompt,options]=vi.mocked(generateAI).mock.calls[0];
    expect(api).toBe(user.apiKey);
    expect(packet(prompt)).toEqual([{i:1,terms:rows[0].terms}]);
    expect(prompt).not.toMatch(/fixture|local-|private|personal-name|example.org/);
    expect(options).toEqual({model:user.aiModel,signal:ctrl.signal,language:'zh',json:true,webSearch:false});
    const logs=[vi.mocked(startActivity).mock.calls[0][1],vi.mocked(finishActivity).mock.calls[0][2]];
    expect(JSON.stringify(logs)).not.toMatch(/fixture|local-|private|Spend|返现|example.org/);
    expect(logs[1]).toMatchObject({status:'ok'});
  });
});

describe('translation binding and facts',()=>{
  it.each([
    ['Spend $1,000.50 by 1/9/27','在 1/9/27 前消费满 1,000.50 美元',false],
    ['Spend $1,000.50 by 1/9/27','消费满 1000.50 美元，截止 2027 年 1 月 9 日',true],
    ['Earn 10% through 2/29/2028','返 10%，截至 2028年2月29日',true],
    ['Expires 2/29/27','日期 2027年2月29日',false],
    ['Expires 3/4/27','到期日 2027年4月3日',false],
    ['Earn 4X points, up to 5,000 points','获得 4 倍积分，上限 5000 积分',true],
    ['Earn +4 points, up to 5,000 points','获得 4 积分，上限 5000 积分',false],
    ['Earn 2,000 points','获得 2000 元积分',false],
    ['Earn 2,000 points','获得 ２０００ 现金积分',false],
    ['Earn $20 back','返 $20 现金',true],
    ['Earn 2,000 points','获得 2000 美元积分',false],
    ['Earn 2,000 miles','获得 2000 积分',false],
    ['Earn 10% at www.example.com/offer','在 www.example.com/offer 返现 10%',true],
    ['Earn 10% at www.example.com/offer','在 www.example.com 返现 10%',false],
    ['Get $15 back','返现 $15，详见 https://链接',false],
    ['Get $15 back','返现 $15，详见 javascript:alert()',false],
  ] as const)('validates imported terms %s → %s', (terms,zh,ok)=>{
    expect(isValidOfferTranslation(terms,zh)).toBe(ok);
  });
  it('accepts a short translated label only with matching numbers and unchanged links',()=>{
    expect(isValidMerchantTranslation('Tea','茶')).toBe(true);
    expect(isValidMerchantTranslation('Store 12','商店 12')).toBe(true);
    expect(isValidMerchantTranslation('Store 12','商店 21')).toBe(false);
    expect(isValidMerchantTranslation('Shoes.example.com','鞋子 Shoes.example.com')).toBe(true);
    expect(isValidMerchantTranslation('Shoes.example.com','鞋子 Shoes.example.com/offer')).toBe(false);
  });
  it.each([
    ['Spend $120 and get 15% back by 12/31/27','消费满 $120 可返 15%，截止 12/31/27。',true],
    ['Earn +6 Membership Rewards points per dollar, up to 5,000 points','每美元额外 +6 会员积分，最多 5,000 积分。',true],
    ['Earn +6 points, up to 5,000 points','额外 +6 美元，最多 5,000 美元。',false],
    ['Earn 2,000 points','积分奖励 2,000 美元。',false],
    ['Get 10% back','返现 10 美元',false],['Get $15 back','返现 €15',false],
    ['Get $15 back','返现 $15，详见 example.com',false],
    ['Get $15 back','返现 $15，请访问 https://example.com',false],
    ['Get $15 back','返现 $15 <button>',false],['Get $15 back','Get $15 back',false],
    ['Spend $20 get $5 back','消费满 $5 返 $20',false],
    ['Expires 12/31/27','截止 12/30/27',false],['Expires January 31, 2027','截止 February 31, 2027',false],
    ['Earn $5 back','返现 $5，再返 $5',false],
  ] as const)('checks %s → %s',async(terms,zh,ok)=>{
    vi.mocked(generateAI).mockResolvedValueOnce(reply([{i:1,zh}]));
    const result=await run([{id:'local-id',terms}]);
    expect(result.get('local-id')).toBe(ok?zh:undefined);
  });
  it('keeps only individually valid rows',async()=>{
    const rows=offers(3);
    vi.mocked(generateAI).mockResolvedValueOnce(reply([
      {i:1,zh:'消费满 $1，返现 10%。'},{i:2,zh:'消费满 $2，返现 10%。',url:'bad'},{i:3,zh:'领取 20%'},
    ]));
    expect([...(await run(rows)).keys()]).toEqual([rows[0].id]);
    expect(finishActivity).toHaveBeenCalledWith(user.id,'event',expect.objectContaining({status:'uncertain'}));
  });
  it('rejects malformed, reordered, incomplete and extra envelopes',async()=>{
    const one={i:1,zh:'消费满 $1，返现 10%。'},two={i:2,zh:'消费满 $2，返现 10%。'};
    for(const text of ['not JSON',reply([one]).text,reply([one,one]).text,reply([two,one]).text,JSON.stringify({items:[one,two],url:'bad'})]){
      vi.mocked(generateAI).mockResolvedValueOnce({text,sources:[]});
      expect((await run(offers(2))).size).toBe(0);
    }
  });
});

describe('bounded API calls',()=>{
  it('runs serially with local numbering, preserving independent progress snapshots',async()=>{
    const progress=vi.fn();
    const rows=offers(19);
    for(const row of rows.slice(8,11))row.terms+=' Some terms.'.repeat(60);
    expect((await run(rows,progress)).size).toBe(19);
    expect(progress.mock.calls.map(([done,m])=>[done,m.size])).toEqual([[8,8],[10,10],[18,18],[19,19]]);
    for(const [index,[,prompt]] of vi.mocked(generateAI).mock.calls.entries()){
      const batch=packet(prompt);
      expect(batch[0].i).toBe(1);
      expect(batch.reduce((n,item)=>n+item.terms.length,0)).toBeLessThanOrEqual(1800);
      if(index)expect(vi.mocked(finishActivity).mock.invocationCallOrder[index-1]).toBeLessThan(vi.mocked(generateAI).mock.invocationCallOrder[index]);
    }
  });
  it.each(['quota 429','network failure'])('stops on %s and does not expose the provider message',async message=>{
    vi.mocked(generateAI).mockImplementationOnce(translate).mockRejectedValueOnce(Error(message+' private-details'));
    const progress=vi.fn();
    await expect(run(offers(20),progress)).rejects.toThrow(message.includes('429')?'额度':'网络');
    expect(generateAI).toHaveBeenCalledTimes(2);
    expect(progress.mock.calls.map(([n,m])=>[n,m.size])).toEqual([[8,8]]);
    expect(finishActivity).toHaveBeenLastCalledWith(user.id,'event',expect.objectContaining({status:'failed'}));
    expect(JSON.stringify(vi.mocked(finishActivity).mock.calls)).not.toContain('private-details');
  });
  it('does not send or deliver after a profile switch',async()=>{
    vi.mocked(startActivity).mockImplementationOnce(async()=>{
      vi.mocked(verifyOwner).mockImplementationOnce(()=>{throw Error('changed');});
      return 'event';
    });
    await expect(run(offers(2))).rejects.toThrow('资料已切换');
    expect(generateAI).not.toHaveBeenCalled();
    vi.mocked(generateAI).mockImplementationOnce(async(...args)=>{
      vi.mocked(verifyOwner).mockImplementationOnce(()=>{throw Error('changed');});
      return translate(args[0],args[1]);
    });
    const progress=vi.fn();
    await expect(run(offers(3),progress)).rejects.toThrow('资料已切换');
    expect(progress).not.toHaveBeenCalled();
  });
  it('does not send if recording fails, and stops if the receipt cannot be recorded',async()=>{
    vi.mocked(startActivity).mockRejectedValueOnce(Error('private'));
    await expect(run(offers(10))).rejects.toThrow('本批未发送');
    expect(generateAI).not.toHaveBeenCalled();
    vi.mocked(finishActivity).mockRejectedValueOnce(Error('private'));
    await expect(run(offers(10))).rejects.toThrow('回执未保存');
    expect(generateAI).toHaveBeenCalledTimes(1);
  });
  it('cancels before sending or while waiting and never publishes the late response',async()=>{
    const already=new AbortController(),later=new AbortController(),progress=vi.fn();
    already.abort();
    await expect(run(offers(1),progress,already)).rejects.toMatchObject({name:'AbortError'});
    expect(generateAI).not.toHaveBeenCalled();
    vi.mocked(generateAI).mockImplementationOnce(async(key,prompt)=>{later.abort();return translate(key,prompt);});
    await expect(run(offers(12),progress,later)).rejects.toMatchObject({name:'AbortError'});
    expect(progress).not.toHaveBeenCalled();
    expect(generateAI).toHaveBeenCalledTimes(1);
    expect(finishActivity).toHaveBeenCalledWith(user.id,'event',expect.objectContaining({status:'cancelled'}));
  });
});
