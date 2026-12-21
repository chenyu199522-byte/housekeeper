import {beforeEach,describe,expect,it,vi} from 'vitest';
import type {User} from '../types';
import type {CardOffer} from './cardOffers';
import {generateAI} from './ai';
import {verifyOwner,startActivity,finishActivity} from './assistantActivity';
import {classifyChannels} from './offerClassify';

vi.mock('./ai',()=>({generateAI:vi.fn()}));
vi.mock('./assistantActivity',()=>({verifyOwner:vi.fn(),startActivity:vi.fn(),finishActivity:vi.fn()}));

const user:User={id:'local-owner',username:'local-name',apiKey:'fixture-api',aiModel:'fixture-model'};
const direct='Eligible purchases must be made through the merchant website.';
const offer=(terms:string,index:number):CardOffer=>({
  id:'local-id-'+index,title:'local-title',merchant:'local-seller',terms,translationZh:'local-note',
  source:{card:'local-card',offer:'local-offer',at:'2026-12-17'},status:'enrolled',
});
const batch=(n:number)=>Array.from({length:n},(_,i)=>offer('Online only.',i));
const run=(rows:CardOffer[],cb=vi.fn(),ctrl=new AbortController())=>classifyChannels(user,rows,ctrl.signal,cb);
const reply=(items:unknown)=>({text:JSON.stringify({items}),sources:[]});
const packet=(prompt:string)=>JSON.parse(prompt.split('\n').at(-1)!).items as {i:number;terms:string}[];
const online=(i:number)=>({i,channel:'online',evidence:'Online only.'});
beforeEach(()=>{
  vi.resetAllMocks();
  vi.mocked(startActivity).mockResolvedValue('event');
  vi.mocked(finishActivity).mockResolvedValue();
  vi.mocked(generateAI).mockImplementation(async(_,prompt)=>reply(packet(prompt).map(({i})=>online(i))));
});

describe('private, evidence-bound channel review',()=>{
  it('returns only exact, locally verified evidence, never inferring a channel from a marketing URL',async()=>{
    const rows=[direct,'In store only.','Valid online and in-store.','Visit merchant.example','Spend $20, get $5 back.'].map(offer);
    const before=JSON.stringify(rows);
    const cb=vi.fn();
    vi.mocked(generateAI).mockResolvedValueOnce(reply([
      {i:1,channel:'online',evidence:direct},{i:2,channel:'store',evidence:'In store only.'},
      {i:3,channel:'both',evidence:'Valid online and in-store.'},{i:4,channel:'online',evidence:'Visit merchant.example'},
      {i:5,channel:'unknown',evidence:''},
    ]));
    await run(rows,cb);
    expect(cb).toHaveBeenCalledWith(rows.map(r=>r.id),new Map([
      [rows[0].id,{channel:'online',evidence:direct}],
      [rows[1].id,{channel:'store',evidence:'In store only.'}],
      [rows[2].id,{channel:'both',evidence:'Valid online and in-store.'}],
    ]));
    expect(JSON.stringify(rows)).toBe(before);
  });
  it('does not accept copied, edited or contradicted quotations',async()=>{
    const cb=vi.fn();
    const rows=['Online only.','In store only.','Online only.','Not Online only.','Online only.'].map(offer);
    vi.mocked(generateAI).mockResolvedValueOnce(reply([
      {i:1,channel:'store',evidence:'Online only.'},online(2),{i:3,channel:'online',evidence:'online ONLY.'},
      online(4),online(5),
    ]));
    await run(rows,cb);
    expect([...cb.mock.calls[0][1].keys()]).toEqual([rows[4].id]);
  });
  it('sends only original terms and short batch positions, not local metadata, secrets, protected or completed records',async()=>{
    const rows=batch(5);
    rows[1].channel='online';rows[2].archived=true;rows[3].corrected=true;rows[4].usedOn='2026-01-01';
    rows.push(...['Card ending in 1234','4111 1111 1111 1111','仅限线上，卡片末四位 1234',
      'Secret: sample','sk-proj-fixture-not-real','Test: a@example.com','https://example.com?uid=77',
      'Private\u200b1234','', 'long '.repeat(170)].map((s,i)=>offer(s,i+5)));
    const cb=vi.fn(),ctrl=new AbortController();
    await run(rows,cb,ctrl);
    expect(generateAI).toHaveBeenCalledTimes(1);
    const [key,prompt,options]=vi.mocked(generateAI).mock.calls[0];
    expect(key).toBe(user.apiKey);
    expect(packet(prompt)).toEqual([{i:1,terms:rows[0].terms}]);
    expect(prompt).not.toMatch(/fixture|local-|1234|example.com/);
    expect(options).toEqual({model:user.aiModel,signal:ctrl.signal,language:'zh',json:true,webSearch:false});
    expect(cb.mock.calls[0][0]).toEqual([rows[0].id]);
    const fields=[vi.mocked(startActivity).mock.calls[0][1],vi.mocked(finishActivity).mock.calls[0][2]];
    expect(JSON.stringify(fields)).not.toMatch(/Online only|local-|fixture|1234|example.com/);
    expect(fields[1]).toMatchObject({status:'ok'});
  });
  it('does not send empty, unconfigured, oversized or duplicate batches',async()=>{
    const ctrl=new AbortController(),cb=vi.fn();
    await run([offer('Card ending in 1111',0)],cb);
    await expect(classifyChannels({...user,apiKey:''},batch(1),ctrl.signal,cb)).rejects.toThrow('密钥');
    await expect(run(batch(501))).rejects.toThrow('过多');
    await expect(run([...batch(1),...batch(1)])).rejects.toThrow('重复');
    expect(startActivity).not.toHaveBeenCalled();
    expect(generateAI).not.toHaveBeenCalled();
    expect(cb).not.toHaveBeenCalled();
  });
  it('distinguishes a valid unknown decision from a failed request',async()=>{
    const cb=vi.fn();
    vi.mocked(generateAI).mockResolvedValueOnce(reply([{i:1,channel:'unknown',evidence:''}]));
    await run([offer('Get $15 back',1)],cb);
    expect(cb).toHaveBeenCalledWith(['local-id-1'],new Map());
    expect(finishActivity).toHaveBeenCalledWith(user.id,'event',expect.objectContaining({status:'ok'}));
  });
  it('never publishes provider details or retries a failed request',async()=>{
    const cb=vi.fn();
    vi.mocked(generateAI).mockRejectedValueOnce(Error('private-content email@example.com'));
    await expect(run(batch(16),cb)).rejects.toThrow(/^渠道识别已停止，请检查网络和 API 设置后重试。$/);
    expect(generateAI).toHaveBeenCalledTimes(1);
    expect(cb).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(finishActivity).mock.calls)).not.toContain('private-content');
  });
  it.each([
    'non-json',JSON.stringify({items:[online(1),online(2)],url:'private'}),
    reply([online(1)]).text,reply([online(2),online(1)]).text,reply([online(1),online(1)]).text,
    reply([online(1),{...online(2),answer:'guess'}]).text,reply([online(1),{...online(2),channel:'other'}]).text,
    reply([online(1),{...online(2),evidence:null}]).text,reply([online(1),{...online(2),channel:'unknown'}]).text,
  ])('fails closed for malformed response %#',async text=>{
    vi.mocked(generateAI).mockResolvedValueOnce({text,sources:[]});
    const cb=vi.fn();
    await expect(run(batch(2),cb)).rejects.toThrow('格式');
    expect(cb).not.toHaveBeenCalled();
    expect(finishActivity).toHaveBeenCalledWith(user.id,'event',expect.objectContaining({status:'failed'}));
  });
});

describe('bounded channel requests',()=>{
  it('awaits the prior callback before each request and resets numbering each time',async()=>{
    const rows=batch(19);
    for(const row of rows.slice(8,10))row.terms+=' More text.'.repeat(66);
    const cb=vi.fn(async(_ids:string[])=>{await Promise.resolve();});
    await run(rows,cb);
    const calls=vi.mocked(generateAI).mock;
    expect(calls.calls.length).toBeGreaterThanOrEqual(3);
    const seen:string[]=[];
    for(const [idx,[,prompt]] of calls.calls.entries()){
      const sent=packet(prompt);
      expect(sent.length).toBeLessThanOrEqual(8);
      expect(sent[0].i).toBe(1);
      expect(sent.reduce((n,o)=>n+o.terms.length,0)).toBeLessThanOrEqual(1800);
      if(idx)expect(cb.mock.invocationCallOrder[idx-1]).toBeLessThan(calls.invocationCallOrder[idx]);
      seen.push(...cb.mock.calls[idx][0]);
    }
    expect(seen).toEqual(rows.map(o=>o.id));
  });
  it.each([['network error','网络'],['quota 429','额度'],['403 denied','权限']])('stops on %s without exposing provider text',async(msg,label)=>{
    const cb=vi.fn();
    vi.mocked(generateAI).mockResolvedValueOnce(reply(batch(8).map((_,i)=>online(i+1))))
      .mockRejectedValueOnce(Error(msg+' private-content'));
    await expect(run(batch(20),cb)).rejects.toThrow(label);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(generateAI).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(finishActivity).mock.calls)).not.toContain('private-content');
    expect(finishActivity).toHaveBeenLastCalledWith(user.id,'event',expect.objectContaining({status:'failed'}));
  });
  it('does not send or pass records on when logging fails',async()=>{
    const cb=vi.fn();
    vi.mocked(startActivity).mockRejectedValueOnce(Error('bad store'));
    await expect(run(batch(10),cb)).rejects.toThrow('未发送');
    expect(generateAI).not.toHaveBeenCalled();
    vi.mocked(finishActivity).mockRejectedValueOnce(Error('bad store'));
    await expect(run(batch(10),cb)).rejects.toThrow('回执未保存');
    expect(generateAI).toHaveBeenCalledTimes(1);
    expect(cb).not.toHaveBeenCalled();
  });
  it('checks owner just before dispatch and before returning responses',async()=>{
    const cb=vi.fn();
    const changed=()=>{throw Error('other profile');};
    vi.mocked(startActivity).mockImplementationOnce(async()=>{vi.mocked(verifyOwner).mockImplementationOnce(changed);return 'event';});
    await expect(run(batch(10),cb)).rejects.toThrow('资料已切换');
    expect(generateAI).not.toHaveBeenCalled();
    vi.mocked(generateAI).mockImplementationOnce(async()=>{vi.mocked(verifyOwner).mockImplementationOnce(changed);return reply([online(1)]);});
    await expect(run(batch(1),cb)).rejects.toThrow('资料已切换');
    expect(cb).not.toHaveBeenCalled();
  });
  it('aborts before sending or receiving post-cancellation results',async()=>{
    const cb=vi.fn(),before=new AbortController(),during=new AbortController();
    before.abort();
    await expect(run(batch(1),cb,before)).rejects.toMatchObject({name:'AbortError'});
    expect(generateAI).not.toHaveBeenCalled();
    vi.mocked(generateAI).mockImplementationOnce(async()=>{during.abort();return reply([online(1)]);});
    await expect(run(batch(10),cb,during)).rejects.toMatchObject({name:'AbortError'});
    expect(finishActivity).toHaveBeenCalledWith(user.id,'event',expect.objectContaining({status:'cancelled'}));
    expect(cb).not.toHaveBeenCalled();
  });
  it('does not start a later batch if the callback failed',async()=>{
    const cb=vi.fn().mockRejectedValue(Error('stale snapshot'));
    await expect(run(batch(12),cb)).rejects.toThrow('stale snapshot');
    expect(generateAI).toHaveBeenCalledTimes(1);
  });
});
