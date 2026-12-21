import {englishText} from './display'

// Keep the authorized operation, idempotency key and saved audit text in their
// original form. Only presentation changes when a user switches languages.
const captions: Record<string,string> = {
  '我的卡夹 · 新增信用卡':'Wallet · Add credit card',
  '我的卡夹 · 新增借记卡':'Wallet · Add debit card',
  '未指定开卡日期':'Opening date not specified',
  '暂不绑定权益产品':'No rewards profile linked yet',
  '显示在「我的卡夹」的信用卡分组。首次指定这张卡记消费时再开通记账。':'This card will appear under Credit cards in your wallet. Its local ledger starts with your first expense.',
  '显示在「我的卡夹」的借记卡与钱包分组。首次指定这张卡记消费时再开通记账。':'This card will appear under Debit & wallets. Its local ledger starts with your first expense.',
  '首次用这张卡记账，保留原卡资料，期初金额待补。':'First expense on this card. Card details will be kept. Opening balance not yet specified.',
  '已取消，未保存。':'Canceled. Nothing was saved.',
  '已记收支':'Transactions','新增':'Add','修改':'Edit','归档':'Archive','追加':'Append','恢复':'Restore','登记':'Record',
  '信用卡':'Credit card','借记卡':'Debit card','支出':'Expense','收入':'Income','转账':'Transfer','未填':'Not set','是':'Yes','否':'No',
  '食品及杂货':'Groceries','美国超市':'US supermarkets','餐饮':'Dining','工作收入':'Work income','其他':'Other','标签':'Tags',
  '仅修改独立积分计划，不计入现金收支。':'Only this standalone rewards account will change. Cash totals stay the same.',
  '只登记已完成的兑换，不发起实际兑换，不影响现金收支。':'Log a completed redemption only. No points will be redeemed and cash totals stay the same.',
  '请核对本人记录。仅保存个人档案，不代办申请、发起查询或记入收支。':'Review your personal record. Saving will not submit an application, initiate a credit check or post a transaction.',
}
const fields:Record<string,string> = {
  '类型':'Type','金额':'Amount','合计':'Total','名称':'Name','开卡日期':'Opening date','权益产品':'Rewards profile','卡种':'Card type',
  '付款卡':'Payment card','日期':'Date','说明':'Description','标签':'Tags','类别':'Category','归属项目':'Project','项目':'Project',
  '商家':'Merchant','账户':'Account','关联账户':'Linked account','付款账户':'Payment account','扣款账户':'Payment account',
  '转出账户':'From','转入账户':'To','账户类型':'Account type','入账日期':'Posting date','建档日期':'Start date','期初金额':'Opening balance',
  '标题':'Title','内容':'Text','正文':'Body','作者':'Author','备注':'Notes','地点':'Location','状态':'Status','心情':'Mood',
  '开始':'Start','结束':'End','开始日期':'Start date','结束日期':'End date','起始日期':'Start date','下次日期':'Next date','到期日':'Due date',
  '消费日期':'Purchase date','实际消费':'Amount spent','专属优惠':'Offer','时间':'Time','平台':'Platform','订单数':'Orders',
  '积分':'Points','积分余额':'Points balance','卡片产品':'Card product','工时':'Hours','次数':'Count','权益':'Benefit','适用周期':'Period',
  '奖励':'Bonus','月费':'Monthly fee','目标信用卡':'Target card','工作':'Job','工资':'Pay','活动截止':'Offer deadline','活动开始':'Offer start date',
  '已完成':'Completed','启用':'Enabled','直存':'Direct deposit','存款':'Deposit','已使用':'Used','本人确认':'Confirmed by owner'
}
const caption=(s:string)=>Object.hasOwn(captions,s)?captions[s]:englishText(s)
const kind=(s:string)=>s==='信用卡'?'Credit card':'Debit card'
const typedCard=(s:string)=>s.replace(/ · (信用卡|借记卡)$/,(_,type)=>' · '+kind(type))
function reviewLine(line:string):string {
  if(!/[一-龥]/.test(line))return line
  if(Object.hasOwn(captions,line))return captions[line]
  if(line.startsWith('已自动执行 · '))return 'Automatically saved · '+reviewLine(line.slice('已自动执行 · '.length))
  const card=line.match(/^添加(信用卡|借记卡) · (.+)$/)
  if(card)return 'Add '+kind(card[1]).toLowerCase()+' · '+card[2]
  const entry=line.match(/^(新增支出|新增收入|修改支出|修改收入|新增已记收支)(.*)$/)
  if(entry){
    const label=entry[1]==='新增已记收支'?'Add transaction':(entry[1].startsWith('新增')?'Add ':'Edit ')+(entry[1].endsWith('支出')?'expense':'income')
    return label+entry[2].replace(/ · 金额 /g,' · Amount ')
  }
  const result=line
    .replace(/^待确认 · 共 (\d+) 项$/,(_,n)=>'Review '+n+(n==='1'?' change':' changes'))
    .replace(/^(\d+\. )(.+?) · (.+)$/,(_,id,section,action)=>id+caption(section)+' · '+caption(action))
    .replace(/^账本变动（([A-Z]{3})） · 收入 ([\d.,-]+) · 支出 ([\d.,-]+)$/,'Ledger change ($1) · Income $2 · Expenses $3')
    .replace(/^(?:请核对 · )?「(.+)」随本次消费启用(信用卡|借记卡)手动账本，期初金额待补。保留原卡资料，不自动关联银行。$/,(_,name,type)=>
      'This expense starts a local '+kind(type).toLowerCase()+' ledger for “'+name+'”. Opening balance not set. Your card details will stay intact. No bank connection will be created.')
    .replace(/^已添加并核对 (.+) · (信用卡|借记卡)。$/,(_,name,type)=>'Added and verified '+name+' · '+kind(type))
    .replace(/^已核对保存回执 · 写入 (\d+) 项(?:，跳过 (\d+) 项)?。$/,(_,n,skip)=>'Saved and verified '+n+(n==='1'?' change':' changes')+(skip?' · '+skip+' skipped':''))
    .replace(/^已撤销并核对 (\d+) 项操作。$/,(_,n)=>'Undone and verified · '+n+(n==='1'?' change':' changes'))
  if(result!==line)return result
  const split=line.indexOf(' ')
  const key=line.slice(0,split)
  if(split>0&&Object.hasOwn(fields,key)){
    const raw=line.slice(split+1)
    let value=raw
    if(/^(付款卡|扣款账户|关联账户|目标信用卡)$/.test(key))value=typedCard(raw)
    if(/^(类别|标签|类型|账户类型|卡种|状态|启用|已完成|已使用)$/.test(key)){
      value=raw.split(/([、，]| → )/).map(token=>{
        if(token==='、'||token==='，')return ', '
        const m=token.match(/^(.+)（([a-zA-Z0-9_-]+)）$/)
        return m?caption(m[1])+' ('+m[2]+')':caption(token)
      }).join('')
    }
    return fields[key]+'  '+value
  }
  return englishText(line)
}
export function assistantReview(text:string,language?:string):string {
  if(language!=='en')return text
  const lines=text.split('\n')
  const newCard=/^我的卡夹 · 新增(信用卡|借记卡)$/.test(lines[0])
  return lines.map((line,i)=>newCard&&i===1?line:reviewLine(line)).join('\n')
}
