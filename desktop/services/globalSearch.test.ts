import {describe,it,expect} from 'vitest';
import {buildSearchIndex,searchRecords} from './globalSearch';
import {archiveMatches,normalizePhone,searchQuery,workSearchText} from './searchText';
import type {User, InformationArchive} from '../types';
import {workRows} from './workIncome';
import {emptyOffer} from './bank-rewards/types';

const owner: User = {
  id:'p', username:'test',
  financeReminders:[{id:'m',date:'2026-07-20',text:'联系远洋',completedAt:'2026-07-21T09:00:00'}],
  workIncome:{version:1,revision:1,links:[],jobs:[{id:'studio',kind:'studio',name:'品牌工作室',config:{}}],
    entries:[{id:'project',jobId:'studio',title:'海报设计',date:'2026-06-08',
      values:{price:'1054.25',client:'远洋',stage:'已交付'}}]},
};
const person: InformationArchive = {
  userId:'p',id:'1',name:'A. Chen',email:'a@demo.test',phone:'+1 (415) 555-0123',description:'海报负责人',
  category:'other',createdAt:'2026-07-21',updatedAt:'2026-07-21',
};
const archives=[person,{...person,userId:'q',id:'2',name:'other'}];
const index=buildSearchIndex(owner,{archives});
describe('shared search',()=>{
  it('keeps old and custom finance names searchable without reclassifying meals',()=>{
    const rows=buildSearchIndex({...owner,bankRewardsName:'开户福利',financeAccounts:[
      {id:'card',name:'Demo Card',active:true,openingDate:'2026-08-01',accountType:'credit'}
    ]},{
      transactions:[{id:'dinner',userId:owner.id,type:'expense',date:'2026-08-05',amount:31,category:'餐饮',description:'双人自助餐'}],
      rewards:[{...emptyOffer(owner.id),id:'promo',bankName:'Demo Bank',productName:'Checking'}]
    });
    for(const name of ['额外收益','金羊毛','自助餐','开户福利']) {
      expect(searchRecords(rows,name+' Demo').map(row=>row.target)).toEqual([{page:'finance',rewardOfferId:'promo'}]);
    }
    expect(searchRecords(rows,'自助餐')[0].target).toEqual({page:'finance',transactionId:'dinner'});
    expect(searchRecords(rows,'餐').map(row=>row.id)).toEqual(['transaction:dinner']);
    for(const name of ['资产','资产管理']) expect(searchRecords(rows,name)[0].target.assetAccountId).toBe('card');
    for(const name of ['支出明细','财务概览','概览']) expect(searchRecords(rows,name)[0].target.transactionId).toBe('dinner');
  });
  it('finds original non-driver work without banking entries and completed reminders',()=>{
    expect(searchRecords(index,'远洋').map(row=>row.target)).toEqual([
      {page:'todo',reminderId:'m'},{page:'ubLedger',workEntryId:'project'},
    ]);
    const text=workSearchText(workRows(owner.workIncome!)[0],'品牌工作室');
    for(const q of ['海报设计 远洋','１054.25','品牌工作室 2026-06','待收尾款']){
      expect(searchQuery(q).words.every(w=>text.includes(w))).toBe(true);
      expect(searchRecords(index,q).map(r=>r.id)).toEqual(['work:project']);
    }
  });
  it('respects disabled and explicitly excluded modules, never indexing a different owner',()=>{
    expect(buildSearchIndex({...owner,modulesConfig:{archives:false,ubLedger:false}},{archives}).map(r=>r.id)).toEqual(['reminder:m']);
    expect(buildSearchIndex(owner,{archives},new Set(['archives'])).map(r=>r.id)).toEqual(['archive:1']);
    expect(searchRecords(index,'other')).toHaveLength(0);
  });
  it('finds the same archives with formatted, full-width and national numbers',()=>{
    expect(normalizePhone('+1 (415) 555-0123')).toBe('4155550123');
    for(const q of ['4155550123','１－４１５－５５５－０１２３','(415) 555 0123','aChen','A Chen 海报']){
      expect(archiveMatches(q)(person)).toBe(true);
      expect(searchRecords(index,q).map(r=>r.id)).toEqual(['archive:1']);
    }
    expect(archiveMatches('4155550120')(person)).toBe(false);
    expect(searchRecords(index,'4155550120')).toHaveLength(0);
  });
});
