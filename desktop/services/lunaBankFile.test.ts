import { describe, it, expect } from 'vitest';
import type { User } from '../types';
import type { SourceTransaction } from './bankSourceAdapter';
import { purchaseCategory } from './bankPurchaseEvidence';

const food={id:'food',system:true,active:true,name:'食品及杂货'};
const dining={id:'dinner',system:false,active:true,name:'Dining'};
const source:SourceTransaction={key:'fixture',accountId:'source-card',id:'example',date:'2025-01-01',
  pending:true,cents:1350,description:'Example Cafe',direction:'outflow',kind:'expense',
  category:'dining_drinks_restaurants',raw:{merchant_name:'Example Cafe',personal_finance_category_confidence_level:'HIGH'}};
const profile=(...categories:typeof food[])=>({financeCategoryDefinitions:categories,
  financeProjects:[{id:'project:personal',active:true,role:'personal'}]}) as unknown as User;

describe('Dining in fresh and customized profiles',()=>{
  it.each(['食品及杂货','Food & Groceries'])('uses an unchanged %s built-in only if no dining category exists',name=>{
    expect(purchaseCategory(profile({...food,name}),source)).toEqual({category:'food',projectId:'project:personal'});
  });
  it('keeps the user-defined category and project',()=>{
    expect(purchaseCategory(profile(food,dining),source)?.category).toBe('dinner');
    expect(purchaseCategory(profile(food,{...dining,name:'餐饮'}),source)?.category).toBe('dinner');
  });
  it('does not fall back past disabled, ambiguous, custom or renamed categories',()=>{
    for(const user of [profile(food,{...dining,active:false}),profile(food,dining,{...dining,id:'another'}),
      profile({...food,name:'Fruit'}),profile({...food,active:false}),profile({...food,system:false}),profile()]){
      expect(purchaseCategory(user,source)).toBeUndefined();
    }
  });
  it('does not guess when a refund, low-confidence label or prior classification contradicts a purchase',()=>{
    expect(purchaseCategory(profile(food),{...source,raw:{...source.raw,refund_of_transaction_id:'abc'}})).toBeUndefined();
    expect(purchaseCategory(profile(food),{...source,raw:{...source.raw,personal_finance_category_confidence_level:'LOW'}})).toBeUndefined();
    expect(purchaseCategory(profile(food),source,{...source,category:'transportation_auto_services'})).toBeUndefined();
  });
});
