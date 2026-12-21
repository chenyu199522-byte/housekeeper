import {expect,it} from 'vitest'
import type {User} from '../types'
import {rewardRows,type RewardBook} from './rewardAssets'
import {pointAccounts,linkedPointRows,editMember,changePoints,isCashUnit,linkChoices} from './pointsCenter'

const day='2026-09-10'
const setup=()=>{
 const book:RewardBook={accounts:[{accountId:'cb',unit:'USD',opening:{amount:40,date:day}}],changes:[],vouchers:[]}
 const user={id:'owner',language:'zh',currency:'USD',rewardAssets:book,financeAccounts:[
   ['mc','World of Hyatt'],['ua','United Explorer'],['cb','PayPal'],['new','My Card']
 ].map(([id,name])=>({id,name,accountType:'credit',active:true,openingBalanceCents:0,openingDate:day}))} as User
 const load=()=>rewardRows(user,[],'1900-01-01',day,day,[])
 const rows=()=>pointAccounts(user,load())
 return {book,user,rows,load}
}
const profile={code:'hyatt',name:'World of Hyatt',unit:'积分',group:'hotel' as const,points:10500,last4:'57AB'}
it('only shows points or miles and recognizes co-branded cards without generating ledger rows',()=>{
 const {book,rows}=setup()
 const before=structuredClone(book)
 expect(rows().map(x=>x.code).sort()).toEqual(['hyatt','united'])
 expect(book).toEqual(before)
 for(const name of ['USD','$','返现','Cash Back','美金','现金返现'])expect(isCashUnit(name)).toBe(true)
 expect(()=>editMember(book,'program:test',{...profile,unit:'USD'},day,true)).toThrow()
 expect(()=>editMember(book,'program:test',{...profile,name:'Card cashback'},day,true)).toThrow()
})
it('a single loyalty balance is shared, independently entered balances are kept separate',()=>{
 const {book,user,rows,load}=setup()
 editMember(book,'program:1',profile,day,true)
 const hotel=rows().find(x=>x.group==='hotel')!
 expect(hotel.points).toBe(10500)
 expect(hotel.links.map(c=>c.id)).toEqual(['mc'])
 expect(linkChoices(user,load(),hotel).map(c=>c.accountId)).toEqual(['mc','new'])
 editMember(book,hotel.id,{...profile,cardIds:['mc','new']},day)
 expect(rows().filter(x=>x.group==='hotel')).toHaveLength(1)
 expect(rows().find(x=>x.group==='hotel')!.links).toHaveLength(2)
 expect(linkedPointRows(user,load()).find(x=>x.accountId==='new')).toMatchObject({balance:10500,unit:'积分'})
 expect(book.accounts).toHaveLength(2)
 expect(()=>editMember(book,'program:2',profile,day,true)).toThrow()
 book.accounts.push({accountId:'mc',unit:'积分',opening:{date:day,amount:52}})
 expect(rows().filter(x=>x.group==='hotel').map(x=>x.points).sort((a,b)=>a-b)).toEqual([52,10500])
})
it('edits by ID, ignores replay of a calibration and never counts corrections as receipts',()=>{
 const {book,rows}=setup()
 editMember(book,'program:1',profile,day,true)
 const get=()=>rows().find(x=>x.id==='program:1')!
 const x={id:'a',kind:'earn' as const,date:day,amount:50,note:'stay'}
 changePoints(book,get(),x,day)
 expect(()=>changePoints(book,get(),x,day)).toThrow()
 changePoints(book,get(),{...x,entryId:'a',amount:30},day)
 expect(get().points).toBe(10530)
 changePoints(book,get(),{...x,kind:'redeem',amount:25,id:'b'},day)
 expect(get().points).toBe(10505)
 for(let i=0;i<2;i++)changePoints(book,get(),{...x,kind:'adjust',amount:11000},day)
 expect(get().points).toBe(11000)
 expect(get().source).toMatchObject({added:30,redeemed:25})
 expect(book.accounts.find(x=>x.accountId===get().id)?.corrections).toHaveLength(1)
 expect(()=>changePoints(book,get(),{...x,id:'c',amount:11001,kind:'redeem'},day)).toThrow()
 expect(book.accounts.find(x=>x.accountId==='cb')?.opening?.amount).toBe(40)
})
