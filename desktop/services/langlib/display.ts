import type { User } from '../../types'
import { bonus } from './bonus'
import { business } from './business'
import { wallet } from './wallet'
import { finance } from './finance'
import { navigation } from './navigation'
import { zhTranslations } from '../locales/zh'
import { enTranslations } from '../locales/en'
import extra from './english.json'

const ui:Record<string,string>=Object.create(null)
Object.assign(ui,extra)
for(const [key,zh] of Object.entries(zhTranslations)){
  const en=(enTranslations as any)[key]
  if(typeof en==='string'&&typeof zh==='string'&&zh&&!/[一-龥]/u.test(en))ui[zh]=en
}
Object.assign(ui,finance,navigation,bonus,business,wallet)
const han=/[\u3400-\u9fff]/
let english=false, lastUser:User|null=null
const personal=new Set<string>()
export function configureDisplayLanguage(language:string,user?:User|null){
  english=language==='en'
  if(lastUser===user||!english)return
  personal.clear()
  lastUser=user??null
  if(!user)return
  for(const name of [user.username,user.bankRewardsName,...(user.financeAccounts??[]).map(a=>a.name),...(user.cardFlow?.nodes??[]).map(n=>n.name)]){
    if(typeof name==='string'&&han.test(name)&&name!=='额外收益'&&name!=='自助餐'&&name!=='金羊毛'&&name!=='我的资料')personal.add(name.trim())
  }
}
function fragment(s:string){
  if(personal.has(s))return s
  if(ui[s])return ui[s]
  if(s.length>66)return s
  let out=''
  for(let i=0;i<s.length;){
    let right=Math.min(i+16,s.length)
    while(right>i&&!ui[s.slice(i,right)])right--
    if(right===i)return s
    out+=' '+ui[s.slice(i,right)]
    i=right
  }
  return out.trim()
}
export function englishText(raw:string):string{
  if(!han.test(raw))return raw
  const key=raw.trim()
  if(!key||personal.has(key)||key.length>750||/^https?:|^data:/i.test(key))return raw
  const message=key
    .replace(/^满 (\$[\d,.]+) 返 (\$[\d,.]+|[\d.]+%)$/, 'Spend $1, get $2 back')
    .replace(/^返 (\$[\d,.]+|[\d.]+%)$/, '$1 back')
    .replace(/^(\d{1,2}) 月 (\d{1,2}) 日$/, (text,m,d)=>Number(m)>0&&Number(m)<=12
      ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m)-1]+' '+Number(d):text)
    .replace(/^确认用满 (.+)$/,'Record $1 as used')
    .replace(/^还剩\s*(\d+)\s*天$/,(_,n)=>n+(n==='1'?' day left':' days left'))
    .replace(/^用「新增奖励活动」记录第一项 ([A-Z]{3}) 奖励。$/, 'Select “Add bonus” to track your first $1 bonus.')
    .replace(/^(\d+) 月共 (\d+) 笔收益$/, 'Month $1 · $2 payouts')
    .replace(/^(\d+)\s*张信用卡$/,(_,n)=>n+' credit card'+(n==='1'?'':'s'))
    .replace(/^(\d+)\s*张借记卡$/,(_,n)=>n+' debit card'+(n==='1'?'':'s'))
  if(message!==key)return raw.replace(key,()=>message)
  // Reward terms combine a short eligibility note with the full conditions.
  // Translate the two original labels separately, retaining both amounts and dates.
  const stop=key.indexOf('。')
  if(stop>0 && stop<key.length-1){
    const first=key.slice(0,stop),rest=key.slice(stop+1)
    if(ui[first]&&ui[rest])return raw.replace(key,()=>ui[first].replace(/[.]$/,'')+'. '+ui[rest])
  }
  const exact=ui[key]
  if(exact)return raw.replace(key,()=>exact)
  if(key.endsWith('等') && key.includes(' · '))return raw.replace(key,()=>englishText(key.slice(0,-1))+' & more')
  if(/^部分 (约 |返现 )/.test(key))return raw.replace(key,()=>englishText(key.slice(3))+' (partial)')
  const mixed=key.replace(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(?:(\d{1,2})\s*日)?/g,(_,y,m,d)=>y+'/'+m.padStart(2,'0')+(d?'/'+d.padStart(2,'0'):''))
    .replace(/(\d{1,2})月\s*(\d{1,2})日/g,'$1/$2')
    .replace(/第\s*(\d+)\s*期/g,'Period $1')
    .replace(/([\u3400-\u9fff]+)/g,(word)=>{const s=fragment(word);return s===word?word:' '+s+' '})
  return raw.replace(key,()=>mixed.replace(/[，、]/g,', ').replace(/。/g,'. ').replace(/：/g,': ').replace(/？/g,'?').replace(/（/g,'(').replace(/）/g,')').replace(/[「」]/g,'"').replace(/ +([,.?!])/g,'$1').replace(/[ \t]{2,}/g,' ').trim())
}
function textChildren(value:unknown):unknown{
  if(typeof value==='string')return englishText(value)
  if(!Array.isArray(value))return value
  if(value.length===2 && value[1]===' 月已用' && typeof value[0]==='number' && value[0]>=1 && value[0]<=12)
    return 'Used in '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][value[0]-1]
  if(value.length===3 && value[0]==='暂无 ' && typeof value[1]==='string' && value[2]===' 长期活动，点击“新增奖励活动”开始记录。')
    return 'No '+value[1]+' ongoing offers yet. Select “Add bonus” to get started.'
  let copy:unknown[]|undefined
  for(let i=0;i<value.length;i++){
    const old=value[i]
    if(typeof old!=='string'&&!Array.isArray(old))continue
    let changed=textChildren(old)
    if(typeof changed==='string'&&changed!==old&&i>0){
      const quantity=value[i-1]===' '?value[i-2]:value[i-1]
      if(quantity===1 || quantity==='1')changed=changed.replace(/\b(cards|accounts|entries|items|payouts|days|months|years|hours|minutes|rewards|bonuses)\s*$/,m=>{
        const singular=m.trim()==='entries'?'entry':m.trim()==='bonuses'?'bonus':m.trim().slice(0,-1)
        return singular+(m.endsWith(' ')?' ':'')
      })
    }
    if(typeof changed==='string'&&changed!==old){
      if(i>0&&/^[a-zA-Z]/.test(changed))changed=' '+changed
      if(i+1<value.length&&/\w$/.test(changed as string))changed+=' '
    }
    if(changed!==old){copy??=value.slice();copy![i]=changed}
  }
  return copy??value
}
// Translate visible native labels only. Values, keys, refs and handlers stay in
// their original language, including option values submitted by browser forms.
export function displayProps(tag:unknown,props:any){
  if(!english||(typeof tag!=='string'&&tag!==Symbol.for('react.fragment'))||!props||props.translate==='no'||props.contentEditable||tag==='code'||tag==='pre'||tag==='script'||tag==='style')return props
  let next:any
  const put=(k:string,v:unknown)=>{if(props[k]!==v){next??={...props};next[k]=v}}
  if(props.children!==undefined&&tag!=='textarea'&&tag!=='input'){
    const content=textChildren(props.children)
    if(content!==props.children&&tag==='option'&&props.value==null&&typeof props.children==='string')put('value',props.children)
    put('children',content)
  }
  for(const key of ['title','aria-label','placeholder','alt','aria-description','aria-valuetext']){
    if(typeof props[key]==='string')put(key,englishText(props[key]))
  }
  return next??props
}
