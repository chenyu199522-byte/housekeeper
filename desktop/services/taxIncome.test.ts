import {describe,it,expect} from 'vitest';
import {buildAssetFlow} from './assetFlow';
import {cashbackRows,earnedSources} from './flowEarnings';
import {projectIncome,type Matches,type IncomeRewards} from './taxIncome';
import {yearRows,blankMeta,sumCents} from './taxAnnual';
import {emptyOffer} from './bank-rewards/types';
import {normalizeFinanceCatalog} from './financeCategories';
import type {Transaction} from '../types';

const day='2026-09-10',start='2026-01-01',uid='demo-test';
const user=normalizeFinanceCatalog({username:'test',id:uid,currency:'USD',language:'zh',
 financeAccounts:[{id:'debit',name:'Example',accountType:'debit',active:true,openingBalanceCents:0,openingDate:start}]
},['其他收入','返现']);
const account=(extra={})=>({id:'acct',userId:uid,offerId:'a',bonusReceivedCents:10000,bonusReceivedOn:day,...extra} as any);
const rewards=(extra={},offer={}):IncomeRewards=>({userId:uid,offers:[{...emptyOffer(uid),bankName:'Example',id:'a',bonusCents:20000,...offer}],accounts:[account(extra)]});
const tx=(extra:Partial<Transaction>={}):Transaction=>({userId:uid,id:'t',type:'income',date:day,category:'其他收入',description:'Example',incomeType:'bank_reward',incomeClass:'extra',assetAccountId:'debit',amount:100,sourceType:'statement_import',sourceId:'key',...extra});
const line={date:day,key:'key',accountId:'debit',merchant:'Example',fingerprint:'hidden',amountCents:10000};
function view(list:Transaction[]=[],bonus:IncomeRewards=null,decisions:Matches={}){
 const value=projectIncome(user,list,bonus,start,day,decisions);
 const chart=buildAssetFlow(user,list,[],bonus,start,'2026-12-31',day,'year',[],decisions);
 const automatic=yearRows(value.income,[],'2026').reduce((n,row)=>n+row.value,0);
 expect(chart.incomeTotal).toBe(sumCents(value.income));
 expect(chart.incomeTotal).toBe(automatic);
 expect(chart.incomes.flatMap(row=>row.details).reduce((n,r)=>n+r.cents,0)).toBe(automatic);
 expect(chart.possibleOverlapCount).toBe(value.questions.length);
 return {...value,total:chart.incomeTotal};
}
describe('tax center and cash flow share one projection',()=>{
 it('projects only the final settlement, never the old aggregate, including archived rewards',()=>{
   const state=rewards({bonusSettled:true,closedOn:day,syncIncome:true},{archived:true});
   const old=tx({sourceType:'bank_reward',sourceId:'bank-reward:acct',amount:200});
   const result=view([old],state);
   expect(result.total).toBe(10000);
   expect(result.income[0].legacyMismatch).toBe(true);
   expect(result.questions).toHaveLength(0);
   expect(view([old],null).total).toBe(20000);
   expect(view([],rewards({historyOnly:true})).total).toBe(10000);
 });
 it('ignores an old combined transaction when DD and deposit were paid in different years',()=>{
   const state=rewards({bonusReceivedCents:90000,componentReceipts:{dd:{date:'2025-12-29',cents:30000},deposit:{date:day,cents:60000}}});
   const old=tx({sourceType:'bank_reward',sourceId:'acct',amount:900});
   expect(view([old],state).total).toBe(60000);
   expect(sumCents(projectIncome(user,[old],state,'2025-01-01','2025-12-31').income)).toBe(30000);
 });
 it('keeps repeated awards at a bank and does not pair an unrelated bank just on date and amount',()=>{
   const st=rewards();
   st.accounts.push(account({id:'another'}));
   const oneDeposit=view([tx()],st);
   expect(oneDeposit.total).toBe(20000);
   expect(oneDeposit.questions).toHaveLength(1);
   expect(new Set(oneDeposit.income.map(r=>r.id)).size).toBe(2);
   const abroad=tx({assetAccountId:undefined,description:'Different Bank'});
   expect(view([abroad],st).total).toBe(30000);
   expect(view([abroad],st).questions).toHaveLength(0);
   const linked=tx({sourceType:'bank_reward',sourceId:'acct'});
   expect(view([linked],st).total).toBe(20000);
   const all=view([tx(),tx({id:'next',sourceId:'next'})],st);
   expect(all.total).toBe(20000);
   expect(all.questions).toHaveLength(2);
   expect(view([tx(),tx({id:'next',sourceId:'next'})],st,{[all.questions[0].id]:'separate'}).total).toBe(30000);
 });
 it('keeps the provider name and filters each cashback receipt by its receiving card before regrouping',()=>{
   const provider=tx({incomeType:'cashback',description:'Rakuten',amount:15,statementLines:[
     {...line,key:'provider1',merchant:'Rakuten',amountCents:1100},
     {...line,key:'provider2',merchant:'Rakuten',amountCents:400,accountId:'second'}
   ]});
   const direct=tx({id:'d',sourceId:'direct',incomeType:'cashback',amount:2});
   const interest=tx({id:'i',sourceId:'interest',incomeType:'interest',amount:3});
   const {incomes,incomeTotal}=buildAssetFlow(user,[provider,direct,interest],[],null,start,day,day,'year',[]);
   expect(incomeTotal).toBe(2000);
   const first=earnedSources(cashbackRows(incomes,'debit'));
   expect(first.map(r=>r.cents)).toEqual([1100,200]);
   expect(first[0].brand).toBe('Rakuten');
   expect(first[0].items[0].details).toHaveLength(1);
   expect(cashbackRows(incomes,'second').map(r=>r.cents)).toEqual([400]);
   expect(cashbackRows(incomes,'missing')).toEqual([]);
   expect(cashbackRows(incomes,'').map(r=>r.cents)).toEqual([1500,200]);
 });
 it('settlement evidence wins over a bank-import copy even when bank and payout straddle years',()=>{
   const st=rewards({}, {activityType:'long_term'});
   const prior='2025-12-31';
   st.entries=[{id:'e',userId:uid,offerId:'a',title:'活动',kind:'earning',date:prior,amountCents:10000,notes:'',createdAt:'',updatedAt:''}];
   const u={...user,bankImport:{records:[{state:'applied',key:'key',rewardReceipt:{entryId:'e',offerId:'a',entryDate:prior,cents:10000}}]}} as any;
   expect(projectIncome(u,[tx({date:start})],st,start,day).income).toHaveLength(0);
   expect(projectIncome(u,[tx({date:start})],st,prior,prior).income).toHaveLength(1);
 });
 it('flags one identical manual and automatic entry, and does not collapse a different bank',()=>{
   const bank=tx({incomeType:'interest'});
   const manual=tx({id:'manual',incomeType:'interest',sourceType:'manual',sourceId:undefined});
   const pair=view([manual,bank]);
   expect(pair.total).toBe(10000);
   expect(pair.questions).toHaveLength(1);
   expect(view([bank,manual],null,{[pair.questions[0].id]:'separate'}).total).toBe(20000);
   expect(view([bank,{...manual,assetAccountId:'other'}]).total).toBe(20000);
 });
 it('counts partial receipts and undo, never projected amounts or another user',()=>{
   expect(view([],rewards()).total).toBe(10000);
   expect(view([],rewards({bonusReceivedOn:null})).total).toBe(0);
   expect(view([],rewards({userId:'other'})).total).toBe(0);
   expect(view([tx({userId:'other'})],rewards({bonusReceivedOn:'2026-10-01'})).total).toBe(0);
   const c=view([],rewards({},{currency:'EUR'}));
   expect(c.total).toBe(0);expect(c.excludedCurrencyCount).toBe(1);
 });
 it('takes each DD and deposit component once even after replay and across tax years',()=>{
   const state=rewards({bonusReceivedCents:90000,componentReceipts:{dd:{date:day,cents:30000},deposit:{date:day,cents:60000}}});
   state.accounts.push({...state.accounts[0]});
   expect(view([],state).total).toBe(90000);
   expect(view([],state).income).toHaveLength(2);
   state.accounts[0].componentReceipts.deposit.date='2025-12-01';
   expect(view([],state).total).toBe(30000);
 });
 it('keeps the existing payout and matching source metadata, suppresses a re-import',()=>{
   const state=rewards({}, {activityType:'long_term'});
   state.entries=[{id:'e',userId:uid,offerId:'a',title:'活动',kind:'earning',date:day,amountCents:10000,notes:'',createdAt:'',updatedAt:''}];
   state.entries.push({...state.entries[0]});
   const u={...user,bankImport:{records:[{state:'applied',key:'key',rewardReceipt:{entryId:'e',offerId:'a',entryDate:day,cents:10000}}]}} as any;
   const res=projectIncome(u,[tx()],state,start,day);
   expect(res.income).toHaveLength(1);expect(res.income[0].linked).toBe(true);expect(res.questions).toHaveLength(0);
 });
 it('flags unlinked copies, keeps the untouched originals and lets a person decide either way',()=>{
   const bank=tx({incomeType:'promotion',description:'promotion'}),gold=rewards();
   const first=view([bank],gold);
   expect(first.total).toBe(10000);expect(first.questions).toHaveLength(1);
   const pair=first.questions[0];
   expect(pair.left.description).toBe('promotion');expect(pair.right.description).toBe('开户奖励');
   const same=view([bank],gold,{[pair.id]:'same'});
   expect(same.total).toBe(10000);expect(same.resolved).toHaveLength(1);expect(same.income[0].linked).toBe(true);
   expect(view([bank],gold,{[pair.id]:'separate'}).total).toBe(20000);
   expect(view([bank],gold,{[pair.id]:'separate'}).questions).toHaveLength(0);
   expect(bank.description).toBe('promotion');
 });
 it('never counts a repeated source ID, work bank deposit or allocation twice; cash tips are separate',()=>{
   const work=tx({incomeType:'uber',incomeClass:'labor',sourceType:'uber_daily',sourceId:'daily',statementLines:[line]});
   const tip=tx({...work,id:'tip',sourceId:'daily:cash',statementLines:[],amount:5});
   expect(view([work,{...work,id:'replay'},tip,tx({id:'payout'})]).total).toBe(10500);
 });
 it('does not merge distinct bank payments with identical amounts on the same date',()=>{
   const a=tx({incomeType:'interest'});
   const b={...a,id:'other',sourceId:'secondary'};
   expect(view([a,b,a]).total).toBe(20000);
   expect(view([a,b,a]).questions).toHaveLength(0);
 });
 it('separates interest postings by year and skips duplicate allocation keys',()=>{
   const part={...line,date:'2025-12-30',amountCents:2000};
   expect(view([tx({incomeType:'interest',statementLines:[part,part]})]).total).toBe(8000);
   expect(view([tx({incomeType:'interest',statementLines:[{...part,date:day}]})]).total).toBe(10000);
 });
 it('protects tax reconciliation and flags changed evidence; removes withdrawn items',()=>{
   const v=view([],rewards());
   const doc=blankMeta('银行奖励','2026','Example');
   const first=yearRows(v.income,[],'2026')[0];
   const corrected={...doc,amount:9900,status:'已收到',basis:first.signature,linked:true};
   expect(yearRows(v.income,[corrected],'2026')[0]).toMatchObject({actual:10000,value:9900,changed:false});
   const next=view([],rewards({bonusReceivedCents:20000}));
   expect(yearRows(next.income,[corrected],'2026')[0]).toMatchObject({actual:20000,value:9900,changed:true});
   expect(yearRows([],[corrected],'2026')).toHaveLength(0);
   expect(yearRows(v.income,[{...corrected,linked:false}],'2026')[0].value).toBe(9900);
 });
});
