// This is a privacy boundary for the composer. Only typed text can request
// interpretation. Never append a page, selection or answer to an instruction.
export function bestDayQuestion(value: string) {
  const s = value.normalize('NFKC').replace(/\s/g, '')
  return (
    /哪一?[天日]|几号|日期|最高收入日/.test(s) &&
    /收入|赚|工资/.test(s) &&
    /最高|最多/.test(s) &&
    !/净收入|时薪|平均|支出|添加|记下|修改|删除|改成|新增/.test(s)
  )
}

// Keep the card tool separate from signup tracking and posted transactions.
// These hints classify the user's typed command only, never assistant history or documents.
/** Only enough grammar for a single card, never an expense or a hypothetical. */
export function englishCardRequest(value:string) {
  const s=value.trim().replace(/[!.]$/,'').trim()
  if(!/^(?:please\s+)?(?:add|register|create)\s+/i.test(s)||
     /[\r\n?;]|\b(?:and|or|not|no|never|if|then|example|instead|spent|paid|charge|purchase|refund|payment|balance|amount|limit|number|security|pin|password|cvv|account|bonus|offer|plan|application)\b/i.test(s))
    return
  const body=s.replace(/^(?:please\s+)?(?:add|register|create)\s+(?:(?:a|an|my|the|new|one)\s+)*/i,'')
    .replace(/\s+to (?:my |the )?(?:card )?wallet$/i,'')
  const opened=body.match(/,?\s+opened(?: on)?\s+(today|yesterday|\d{4}-\d\d-\d\d)$/i)
  const title=(opened?body.slice(0,opened.index):body).replace(/\s+to (?:my |the )?(?:card )?wallet$/i,'').trim()
  if(!title||/\b(?:expenses?|book|log|transactions?|ledger|opened|tomorrow)\b|[$¥€]/i.test(title))return
  const match=title.match(/^(credit|debit)[ -]*card(?:\s+(?:named|called))?[: ]+|\s+(credit|debit)[ -]*card$/i)
  if(!match&&!/card|sapphire|amex|american express|visa|mastercard|paypal|卡|蓝宝石/i.test(title))return
  const name=title.replace(match?.[0]||'','').trim()
  if(!name||/^(?:(?:credit|debit)\s*)?card$|\b(?:to my|into my|named|called)\b/i.test(name))return
  const kind=(match?.[1]||match?.[2])?.toLowerCase()
  return {name,kind:kind==='credit'?'信用卡':kind==='debit'?'借记卡':undefined,opened:opened?.[1]}
}

export function financialIntent(value:string) {
  const s=value.normalize('NFKC').replace(/\s/g,'')
  // 自助餐 is also a meal. A dish, merchant, amount or category alone is not an instruction to register an offer.
  const signup=/开户(?:活动|奖励|礼|返现|优惠)|银行开户|金羊毛|银行奖励活动|开户.*(?:直存|DD)|(?:bank|checking|savings)bonus/i.test(s) ||
    /自助餐[」”】]?(?:模块|板块|页面)|财务(?:中心)?[>→·/「“【]?自助餐/.test(s) ||
    (/自助餐/.test(s) && /直存|开户|银行活动|银行奖励/.test(s))
  const bill=/账单|剩余应还|消费欠款|还款日|最低还款|statementbalance/i.test(s)
  const englishLedger=/\b(?:for (?:tracking|recording|logging)|to (?:track|record|log|book)) (?:my |future )?(?:expenses|purchases|transactions)|\b(?:create|add|include|with) (?:an? |the )?(?:asset account|ledger)\b/i.test(value)&&
    !/\b(?:do not|don['’]t|never|no|without|only|wallet only)\b/i.test(value)
  const ledgerCard=englishLedger||/(?:记(?:录)?(?:账|消费|支出|流水|收支)|资产账户|用于收支|记入资产|做账|用来付款)/.test(s)&&
    !/(?:只|仅)(?:加|放|添加到|添加|加入)?(?:我的)?卡夹|(?:不|别|不要|无需|不用)(?:用来|用于|再)?(?:记账|记消费|建账户|建立账户|建资产|创建资产)/.test(s)
  return {signup,bill,ledgerCard}
}

// A model must not drop the business qualifier when extracting a card.
// This is only a guard. Product selection still requires an exact card name.
export function mentionsBusinessSapphire(value:string) {
  const text=value.replace(/[®™℠]/g,'').normalize('NFKC').replace(/[\s._-]+/g,'')
  return /商业蓝宝石|蓝宝石商业|sapphire(?:reservefor)?business/i.test(text)
}

export function actionIntent(value: string) {
  const s = value.normalize('NFKC').trim().replace(/\s+/g, '')
  if (bestDayQuestion(s) || financialIntent(s).signup) return undefined
  if(englishCardRequest(value))return 'card'
  const request =
    /(?:帮我|给我|替我|能不能|能否|可以)(?:把|将|在|改|加|添加|新增|登记|录入|记录|记|调整|修改)/.test(s) ||
    /^(?:请|麻烦)?(?:记录|登记|录入|新增|添加|保存|记下).*\d/.test(s) ||
    /(?:帮我|给我|请)?(?:放进|收进|加入|加进|加到)(?:我的)?卡夹|记一下(?:可以|好|行)?吗|帮我记上/.test(s)
  if (
    !request &&
    /^(?:请|麻烦)?(?:帮我|给我|替我)?(?:查询|看看|总结|列出|分析|统计|解释|回顾|查看|如何|为什么|怎么|告诉我|给出|仅写|说说|我想知道)|哪一?[天日周月年笔]|(?:多少|哪些|几号|几条|几笔|怎么样|有什么|如何|是否|吗|么)[?？。]?$|[?？]/.test(
      s,
    )
  )
    return undefined
  if (/出门|离家/.test(s) && /改|调|更正|修正|纠正|挪到|换成|应[该为]|变成/.test(s)) return 'time'
  const enter = /(?<!已)(?:记录|保存)|记下|记一|录入|登记|新增|帮我记|记入|添加|记上|存一下|记到账/.test(s)
  if (
    (enter || /新加|加一|加张|新开|开了|办了|加个|加到|加入|放入|帮我加|收进|放进|加进/.test(s)) &&
    /卡|蓝宝石|sapphire|amex|运通|visa|mastercard|chase|paypal|debit|credit/i.test(s)
  )
    return 'card'
  // Keep structured payroll and shift instructions on the device even when
  // the user omits the word 工资 or 收入, or the local parser needs more detail.
  const shift = /\d{1,2}:\d{2}(?:到|至|[-~—])\d{1,2}:\d{2}/.test(s)
  const pay = /实发|到手|扣款|预扣税|奖金|待收款|已到账|时薪|加班/.test(s)
  const work =
    /工作|收入|订单|小费|工时|班次|税前|工资|优步|ub|doordash|lyft|跑单|平台接单|外卖|积分|\d单|美元|美金|赚了|挣了|进账/i.test(
      s,
    )
  const daily =
    /^(?:我)?(?:今天|今日)/.test(s) &&
    /\d/.test(s) &&
    (shift || pay || /工作|收入|工时|工资|班次|跑单|平台接单|优步|ub(?:er)?|doordash|lyft/i.test(s)) &&
    !/\?|分析|核对|总结|评价|查询|算一下|建议/.test(s)
  if ((enter || daily || /工作日报|今天跑了|今日跑了/.test(s)) && (shift || pay || work)) return 'work'
  return undefined
}
