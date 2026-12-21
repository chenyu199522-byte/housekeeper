import type {WalletProduct} from './walletBenefits'
export const businessSapphire:WalletProduct={
 key:'sapphireBusiness',name:'Chase Sapphire Reserve® for Business',short:'Sapphire Reserve for Business',
 bank:'Chase',type:'credit',fee:'$795',foreign:'无',plan:'Ultimate Rewards®',basis:'UR 积分',verified:'2026-12-20',
 note:'主卡与员工卡共用抵扣额度。只登记实际使用金额，未领取的福利不计入收益。',
 rewards:[
  ['8×','Chase Travel 预订','含 The Edit 合资格预订','通过 Chase Travel 订购合资格行程。年度旅行及 The Edit 抵扣部分不赚积分。'],
  ['5×','Lyft 行程','截至 2027/09/30','符合条件的 Lyft 行程总计 5 倍，不再叠加基础分。不含礼品卡、租车、车辆服务和杂费等。'],
  ['4×','机票与酒店直订','直接向航空公司或酒店付款','须由航空公司或酒店直接收款。第三方平台不适用，旅行抵扣部分不赚积分。'],
  ['3×','社交媒体与搜索引擎广告','每个账户周年周期前 $1,000,000','自 2026/11/15 起按账户周年周期计算上限，超出部分按基础倍率。仅限合资格广告商户。'],
  ['1×','其他合资格消费','包括日常餐饮与购物','银行费用、现金预借、转账和抵扣不计分的部分除外。退款会扣回对应积分。']
 ],
 credits:[
  {id:'travel',title:'年度旅行抵扣',icon:'hotel',sub:'每账户年最高 $300',limit:300,period:'账户年',detail:'首个周期至开卡周年后的首个账单日，其后每 12 个账单周期重置。抵扣部分不赚积分。请按账单核对周期。'},
  {id:'edit',title:'The Edit 酒店抵扣',icon:'bed-double',sub:'预付连续两晚及以上 · 每笔最多 $250',limit:500,period:'年',detail:'通过 Chase Travel 预付符合条件的 The Edit 住宿。2026 年上限 $500，2027 年起每自然年上限 $1,000。抵扣部分不赚积分。'},
  {id:'workspace',title:'Google Workspace',sub:'直接向 Google 购买 · 至 2029/12/31',icon:'package-check',period:'年',limit:200,until:'2029-12-31',detail:'使用此卡直接在 workspace.google.com 订购合资格服务。抵扣部分不赚积分。'},
  {id:'zip',title:'ZipRecruiter',sub:'每半年 $200 · 至 2027/12/31',icon:'users',period:'半年',limit:200,until:'2027-12-31',detail:'直接在 ZipRecruiter 购买合资格服务。上半年、下半年分别计算。'},
  {id:'giftcards',title:'指定礼品卡抵扣',sub:'每半年 $50 · 至 2028/10/31',icon:'gift',period:'半年',limit:50,until:'2028-10-31',detail:'仅适用于 giftcards.com/reservebusiness 专属页面内的指定礼品卡。'},
  {id:'lyft',title:'Lyft 乘车额度',sub:'每月 $10 · 至 2027/09/30',icon:'car',period:'月',limit:10,until:'2027-09-30',detail:'在 Lyft 设为默认付款卡后用于合资格出行，按应用实际抵扣金额记录。'},
  {id:'dash-food',title:'DoorDash 餐饮优惠',sub:'每月一次 · 至 2027/12/31',icon:'utensils',period:'月',limit:5,until:'2027-12-31',detail:'用此卡激活 DashPass 后在合资格餐饮订单中选择优惠，使用同一张卡支付。'},
  {id:'dash-retail',title:'DoorDash 非餐饮优惠',sub:'每月两次，每次 $10 · 至 2027/12/31',icon:'shopping-bag',period:'月',limit:20,until:'2027-12-31',detail:'激活 DashPass 后用于符合条件的杂货或零售订单。两张优惠分开使用，填写本月累计金额。'},
  {id:'trusted-traveler',title:'快速通关申请费',sub:'Global Entry、TSA PreCheck 或 NEXUS',icon:'scan-face',period:'4年',limit:120,optional:true,detail:'每四年共用一次抵扣，最高 $120。按实际获批的申请费抵扣记录。'}
 ],
 perks:[
  {id:'lounges',title:'机场贵宾厅',value:'主卡及最多两位同行人',icon:'users',detail:'按场地条款使用 Chase Sapphire Lounge 和 Priority Pass。员工卡无独立资格。'},
  {id:'dashpass',title:'DashPass',value:'至少 12 个月',icon:'bike',detail:'在 2027/12/31 前激活。使用此卡支付符合条件的 DoorDash 或 Caviar 订单。'},
  {id:'ihg',title:'IHG One Rewards',value:'Platinum Elite',icon:'hotel',detail:'主卡在 Chase 权益页连接 IHG 会员账号并激活，至 2027/12/31。'},
  {id:'edit-stay',title:'The Edit 入住礼遇',value:'双人早餐与酒店消费额度',icon:'bed-double',detail:'符合条件的住宿可享双人早餐和 $100 酒店内消费额度，房型升级和延迟退房视房态而定。'},
  {id:'spend',title:'年度高消费权益',value:'每自然年满 $120,000',icon:'gift',detail:'满足条件后可解锁 Hyatt Explorist、IHG Diamond Elite、The Shops at Chase 及通过 Chase Travel 预订的西南航空航班各最高 $500 抵扣。需按银行提示激活。'}
 ],
 covers:[
  {id:'rental',title:'商务租车保障',value:'最高 $75,000',icon:'car',detail:'合资格商务租车使用此卡全额支付并拒绝租车公司碰撞险，可按条款申请盗抢及碰撞损失保障。'},
  {id:'baggage',title:'行李延误',value:'每天最高 $100',icon:'package-check',detail:'合资格行李延误超过 6 小时，必需品费用最多报销 5 天。'},
  {id:'lost',title:'行李遗失或损坏',value:'每人最高 $3,000',icon:'package-check',detail:'适用于符合保障条件的托运和随身行李，按条款核定。'},
  {id:'evacuation',title:'紧急撤离及运送',value:'最高 $100,000',icon:'heart-pulse',detail:'距离住所至少 100 英里的合资格行程，须符合紧急医疗撤离条件。'},
  {id:'medical',title:'紧急医疗与牙科',value:'最高 $2,500',icon:'heart-pulse',detail:'合资格行程须离家至少 100 英里，适用 $50 免赔额。'}
 ],
 sources:[['Chase · 商业蓝宝石权益','https://www.chase.com/sapphire-cards/business/reserve'],['Chase · 消费奖励和适用条款','https://creditcards.chase.com/business-credit-cards/sapphire/reserve']]
}