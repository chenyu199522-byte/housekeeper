export const catalog=[
 {group:'bank',code:'mr',title:'Membership Rewards',brand:'American Express',mark:'MR',unit:'MR',color:'#f4c878'},
 {group:'bank',code:'ur',title:'Ultimate Rewards',brand:'Chase',mark:'UR',unit:'UR',color:'#75bcff'},
 {group:'bank',code:'citi',title:'ThankYou Rewards',brand:'Citi',mark:'TY',unit:'TYP',color:'#9aacf8'},
 {group:'bank',code:'capital',title:'Capital One Miles',brand:'Capital One',mark:'C1',unit:'里程',color:'#82cfc9'},
 {group:'hotel',code:'hilton',title:'Hilton Honors',brand:'希尔顿',mark:'HH',unit:'积分',color:'#8abaff'},
 {group:'hotel',code:'marriott',title:'Marriott Bonvoy',brand:'万豪',mark:'MB',unit:'积分',color:'#fa9b90'},
 {group:'hotel',code:'ihg',title:'IHG One Rewards',brand:'洲际',mark:'IHG',unit:'积分',color:'#f3b876'},
 {group:'hotel',code:'hyatt',title:'World of Hyatt',brand:'凯悦',mark:'WH',unit:'积分',color:'#c7a0fb'},
 {group:'air',code:'delta',title:'Delta SkyMiles',brand:'达美航空',mark:'DL',unit:'里程',color:'#ff98aa'},
 {group:'air',code:'aa',title:'AAdvantage',brand:'美国航空',mark:'AA',unit:'里程',color:'#93d1ee'},
 {group:'air',code:'united',title:'MileagePlus',brand:'美国联合航空',mark:'UA',unit:'里程',color:'#7ab4ff'},
 {group:'air',code:'southwest',title:'Rapid Rewards',brand:'西南航空',mark:'WN',unit:'积分',color:'#ffcc76'},
]
export const byCode=Object.fromEntries(catalog.map(x=>[x.code,x]))
const signatures=[
 ['hyatt',/\bhyatt\b|凯悦/],['marriott',/\bmarriott\b|\bbonvoy\b|万豪/],
 ['hilton',/\bhilton\b|希尔顿/],['ihg',/\bihg\b|洲际/],
 ['delta',/\b(delta|skymiles)\b|达美航空|达美金卡/],['aa',/\baadvantage\b|american airlines|美国航空/],
 ['united',/\bmileageplus\b|\bunited (explorer|quest|gateway|club|airlines|business|infinite)|^united$|美联航|美国联合航空/],
 ['southwest',/\bsouthwest\b|rapid rewards|西南航空/],
 ['mr',/\b(amex|american express) (business |personal )?(gold|platinum|green|blue business plus)\b|membership rewards|美国运通(金|白金|绿)卡/],
 ['ur',/\bsapphire (preferred|reserve)|ultimate rewards|蓝宝石优选|蓝宝石臻享|蓝宝石商业卡|商业蓝宝石卡/],
 ['citi',/\bthankyou\b|\bciti (strata|premier|prestige)/],
 ['capital',/\bcapital one (venture|miles|spark miles)/],
] as const
export function detectPlan(name=''){
 const s=name.toLowerCase().replace(/[®™·_-]+/g,' ').replace(/\s+/g,' ').trim()
 return byCode[signatures.find(([,re])=>re.test(s))?.[0]||'']
}
export function isCashUnit(unit=''){
 const normalized=(unit||'').normalize('NFKC').toLowerCase().replace(/[\s._-]/g,'')
 return /^(?:usd|us\$|\$|dollars?|usdollars?|美元|美金|美分|现金|返现|现金返还|现金返现|银行卡返现|cash|cashback|cashrewards?|cashbackrewards?)$/.test(normalized)
}
