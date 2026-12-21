import React from 'react';
import {describe,it,expect} from 'vitest';
import {render,fireEvent} from '@testing-library/react';
import AssetFlowBoard from './AssetFlowBoard';
import type {AssetExpenseItem,buildAssetFlow} from '../services/assetFlow';

function entry(merchant:string,cents:number,status:'pending'|'posted'|'refund'):AssetExpenseItem {
 return {kind:'餐饮',merchant,count:1,cents,status,details:[{day:'2026-12-19',merchant,count:1,cents,status}]};
}
describe('full flow',()=>{
 it('combines expenses per card and category with drilldown, with direct PayPal cashback',()=>{
  const model:ReturnType<typeof buildAssetFlow>={
    incomes:[{id:'1',accountId:'x',brand:'PayPal',kind:'返现',cents:200,paths:[{via:'沃尔玛',channels:['现金支票','Walmart Card']}]}],
    expenses:[{id:'a',accountId:'a',brand:'A',items:[entry('Lunch',1000,'posted'),entry('Dinner',600,'pending'),entry('Cafe',-150,'refund')]},
              {id:'b',accountId:'b',brand:'B',items:[entry('Dinner',900,'posted')]}],
    incomeTotal:200,expenseTotal:2350,net:-2150,expenseCount:4,excludedCurrencyCount:0,possibleOverlapCount:0,
  };
  const screen=render(<AssetFlowBoard model={model} label="本日" money={v=>'$'+(v/100).toFixed(2)}/>);
  expect(screen.container.querySelectorAll('button.af-category')).toHaveLength(2);
  expect(Array.from(screen.container.querySelectorAll('.af-source-name'),n=>n.textContent)).toEqual(['PayPal','A','B']);
  expect(screen.getByText('−$14.50')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:/A · 餐饮 · 3 笔/}));
  expect(screen.getByText('Lunch')).toBeTruthy();
  expect(screen.getAllByText('2026-12-19')).toHaveLength(3);
  expect(screen.getByText('+$1.50')).toBeTruthy();
  expect(screen.getByText('银行暂计')).toBeTruthy();
  expect(screen.container.querySelectorAll('.af-outlet,.af-via')).toHaveLength(0)
  expect(screen.getByText('返现')).toBeTruthy()
 });
 it('shows a direct cashback line for X Money, including saved routes, without mutating any underlying data',()=>{
  const paths=[{via:'沃尔玛',channels:['OnePay','现金支票','Walmart Card']}];
  const model:ReturnType<typeof buildAssetFlow>={
   incomes:[
    {accountId:'x',id:'a',brand:'X Money',kind:'返现',cents:1388,paths},
    {accountId:'x',id:'b',brand:'X Money',kind:'消费返现',cents:112,paths:[{via:'Walmart',channels:['OnePay'],configured:true}]},
    {accountId:'x',id:'c',brand:'X Money',kind:'利息',cents:30,paths:[]}
   ],dailyRoutes:[{id:'x-day',brand:'X 钱包',paths}],
   expenses:[],incomeTotal:1530,expenseTotal:0,net:1530,expenseCount:0,excludedCurrencyCount:0,possibleOverlapCount:0,
  };
  const before=JSON.stringify(model);
  const page=render(<AssetFlowBoard model={model} label="本月" money={v=>'$'+(v/100).toFixed(2)}/>);
  expect(page.getByText('消费返现')).toBeTruthy();
  expect(page.getByText('+$15.00')).toBeTruthy();
  expect(page.getByText('+$0.30')).toBeTruthy();
  expect(page.container.querySelectorAll('.af-source-button,.af-outlet,.af-route-section,.af-paths')).toHaveLength(0);
  expect(JSON.stringify(model)).toBe(before);
  const mixed={...model,incomes:[{...model.incomes[0],cents:1530,paths:[...paths,{via:'Other merchant',channels:['Other card']}]}]};
  page.rerender(<AssetFlowBoard model={mixed} label="本月" money={String}/>);
  expect(page.queryByText('沃尔玛消费返现')).toBeNull();
  expect(page.container.querySelectorAll('.af-outlet')).toHaveLength(0);
  expect(page.queryByText('Other merchant')).toBeNull();
 });
});
