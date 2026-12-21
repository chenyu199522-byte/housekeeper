import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {User} from '../types';
import type {CardOffer} from './cardOffers';
import {db} from './db';
import {generateAI} from './ai';
import {verifyOwner} from './assistantActivity';
import {apiReviewEnabled,offerReviewState,pendingChannel,setApiReview,startReview} from './offerReviewQueue';

vi.mock('./ai',()=>({generateAI:vi.fn()}));
vi.mock('./assistantActivity',()=>({verifyOwner:vi.fn(),startActivity:vi.fn(async()=>'event'),finishActivity:vi.fn(async()=>{})}));

const owner='synthetic',card='account:sample',terms='Online purchases only.';
const current=():User=>JSON.parse(localStorage.getItem('chronos_current_user')!);
const wallet=()=>current().cardFlow!.walletProfiles![0];
const store=(user:User)=>{
  localStorage.setItem('chronos_users',JSON.stringify([user,{id:'other',username:'other'}]));
  localStorage.setItem('chronos_current_user',JSON.stringify(user));
};
function offer(n:number,extra:Partial<CardOffer>={}):CardOffer{
  return {id:'deal-'+n,title:'Sample',merchant:'Example',status:'enrolled',terms,end:'2099-12-31',
    translationOrigin:'dot',translationZh:'仅限线上购买。',rewardCents:500,
    source:{card:'private-card',offer:'vendor-'+n,at:'2026-12-01'},...extra};
}
const response=(n=1)=>({text:JSON.stringify({items:Array.from({length:n},(_,i)=>({i:i+1,channel:'online',evidence:terms}))}),sources:[]});
const run=()=>startReview(current(),card,wallet().offers!);
beforeEach(async()=>{
  vi.clearAllMocks();
  vi.spyOn(db,'autosave').mockImplementation(()=>{});
  vi.mocked(generateAI).mockResolvedValue(response());
  vi.mocked(verifyOwner).mockImplementation(id=>{if(id!==current().id)throw Error('wrong owner');});
  store({id:owner,username:'fixture',currency:'USD',apiKey:'synthetic-only',
    financeAccounts:[{id:'sample',name:'Sample',active:true,accountType:'credit'}],
    cardFlow:{nodes:[],edges:[],records:[],hiddenAccountIds:[],walletProfiles:[{nodeId:card,revision:3,offers:[offer(1)]}]}
  } as unknown as User);
  localStorage.setItem('chronos_transactions','[{"id":"fixture","amount":55}]');
  await setApiReview(owner,true);
});
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();});

describe('isolated offer channel review queue',()=>{
  it('excludes unsupported, manual, already decided and inactive offers before sending',async()=>{
    const patches:Partial<CardOffer>[]=[{source:undefined},{corrected:true},{channel:'store'},{archived:true},
      {usedOn:'2026-12-15'},{receivedOn:'2026-12-16'},{terms:''},{status:'unknown'},{status:'available'}];
    const rows=patches.map((p,i)=>offer(i,p));
    expect(rows.some(pendingChannel)).toBe(false);
    await startReview(current(),card,rows);
    expect(generateAI).not.toHaveBeenCalled();
  });
  it('applies only verified channel evidence and never repeats a completed record',async()=>{
    const original=current(),ledger=localStorage.getItem('chronos_transactions');
    await run();await run();
    const expected=structuredClone(original);
    const profile=expected.cardFlow!.walletProfiles![0];
    profile.revision++;
    Object.assign(profile.offers![0],{channel:'online',channelOrigin:'api',channelEvidence:terms});
    expect(current()).toEqual(expected);
    expect(JSON.parse(localStorage.getItem('chronos_users')!)[1]).toEqual({id:'other',username:'other'});
    expect(localStorage.getItem('chronos_transactions')).toBe(ledger);
    expect(generateAI).toHaveBeenCalledTimes(1);
    expect(vi.mocked(generateAI).mock.calls[0][1]).not.toMatch(/private-card|vendor-|deal-|仅限线上购买/);
    expect(offerReviewState(owner,card)).toMatchObject({busy:false,text:expect.stringContaining('补全 1')});
  });
  it('rechecks original text, pairing, manual edits and offer status when a late response arrives',async()=>{
    const stale=[{terms:'New terms.'},{corrected:true},{channel:'store'},{archived:true},{usedOn:'2026-12-15'},{receivedOn:'2026-12-16'},
      {source:{...offer(1).source!,card:'new-card'}},{source:{...offer(1).source!,offer:'new-id'}}];
    const initial=current();initial.cardFlow!.walletProfiles![0].offers=stale.map((_,i)=>offer(i));store(initial);
    const edited=structuredClone(initial);
    const profile=edited.cardFlow!.walletProfiles![0];profile.revision++;
    stale.forEach((patch,i)=>Object.assign(profile.offers![i],patch));
    vi.mocked(generateAI).mockImplementationOnce(async()=>{store(edited);return response(stale.length);});
    await run();
    expect(current()).toEqual(edited);
    expect(offerReviewState(owner,card)?.text).toContain('补全 0');
  });
  it('keeps the import intact offline, then retries only unresolved work',async()=>{
    const original=current();
    vi.mocked(generateAI).mockRejectedValueOnce(Error('network down: private diagnostic'));
    await run();
    expect(current()).toEqual(original);
    expect(offerReviewState(owner,card)).toMatchObject({busy:false,text:expect.stringContaining('优惠已保留')});
    expect(offerReviewState(owner,card)?.text).not.toContain('private diagnostic');
    await run();
    expect(wallet()).toMatchObject({revision:4,offers:[{channel:'online'}]});
    expect(generateAI).toHaveBeenCalledTimes(2);
  });
  it('blocks a response arriving after a profile switch',async()=>{
    const original=current();
    vi.mocked(generateAI).mockImplementationOnce(async()=>{
      localStorage.setItem('chronos_current_user',JSON.stringify({id:'other',username:'other'}));
      return response();
    });
    await run();
    expect(current().id).toBe('other');
    expect(JSON.parse(localStorage.getItem('chronos_users')!)[0]).toEqual(original);
    expect(db.autosave).not.toHaveBeenCalled();
  });
  it('scopes opt-in to the signed-in profile and aborts a pending response on pause',async()=>{
    expect(apiReviewEnabled('other')).toBe(false);
    await expect(setApiReview('other',true)).rejects.toThrow();
    vi.mocked(generateAI).mockImplementationOnce(async()=>{await setApiReview(owner,false);return response();});
    await run();
    expect(apiReviewEnabled(owner)).toBe(false);
    expect(wallet().revision).toBe(3);
    expect(offerReviewState(owner,card)?.text).toContain('已停止');
  });
});
