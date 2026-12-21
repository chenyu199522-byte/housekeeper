// Public US product terms reviewed 2026-12-14. Keep IDs stable across edits.
import {businessSapphire} from './sapphireBusiness';
import type {WalletProduct} from "./walletBenefits";
export const walletProducts: WalletProduct[] = [
  {
    key: "sapphire",
    name: "Chase Sapphire Preferred®",
    short: "Sapphire Preferred",
    bank: "大通银行",
    type: "credit",
    fee: "$95",
    foreign: "无",
    plan: "Ultimate Rewards®",
    basis: "兑现金时每点 1 美分",
    note: "",
    rewards: [
      ["3×","餐饮 · 线上超市 · 精选影音","含外卖、部分流媒体订阅","线下超市不属于线上杂货类。Target、Walmart 和批发会员店的线上杂货消费不计入此档。"],
      ["3×","加油 · 电动车充电 · 度假屋","含 Airbnb、Vrbo 等指定平台","需被识别为加油站、充电服务或符合条件的度假屋品牌，以商家类别和银行入账为准。"],
      ["5×","Chase Travel 预订","酒店、机票等合资格行程","计入年度酒店抵扣的前 $100 不赚积分。部分旅行顾问或第三方代理渠道不适用。"],
      ["5×","Lyft · Peloton","限时合作奖励","Lyft 指定出行及会员消费至 2027/09/30。Peloton 指定器材和配件单笔超过 $150，至 2027/12/31，活动累计消费上限 $5,000。"],
      ["2×","其他旅行消费","符合条件的交通、住宿等","与其他高倍率类别不累加。"],
      ["1×","其他合资格消费","普通消费基础积分","现金预借、转账、费用及利息等不计积分。退货会扣回对应积分。"]
    ],
    credits: [
      {"id":"doordash","icon":"shopping-bag","title":"DoorDash 非餐饮优惠","sub":"每月一次 · 杂货、零售等","detail":"先用这张卡激活 DashPass。每个自然月限一笔符合条件的非餐饮订单，结账时选择同一张卡使用。优惠不可兑现金。","limit":10,"period":"月","optional":false},
      {"id":"hotel","icon":"bed-double","title":"Chase Travel 酒店抵扣","sub":"每账户年最高 $100 · Chase Travel","detail":"通过 Chase Travel 预订符合条件的住宿自动抵扣。首期至开卡周年后的首个账单日，此后每 12 个账单周期重置。抵扣部分不赚积分。","limit":100,"period":"账户年","optional":false},
      {"id":"trusted-traveler","icon":"scan-face","title":"快速通关申请费","sub":"Global Entry、TSA PreCheck 或 NEXUS","detail":"每四年限一次，三个项目共用。直接向项目方支付申请费，以账单实际抵扣为准。","limit":120,"period":"4年","optional":true}
    ],
    perks: [
      {"id":"apple-tv","icon":"tv","title":"Apple TV","sub":"免费订阅一年","value":"12/31 截止","detail":"需在 2026 年 12 月 31 日前激活。优惠期后可能自动付费续订，开通前查看订阅条款。"},
      {"id":"dashpass","icon":"bike","title":"DashPass 会员","sub":"符合条件的订单减免配送费并降低服务费","value":"至少 12 个月","detail":"官方当前显示激活期限为 2029/12/31。首次激活后享受至该日期或满 12 个月，以较长者为准。请核对个人账户实际显示的截止日与续订条款。"},
      {"id":"points-boost","icon":"sparkles","title":"Points Boost","sub":"指定航班与酒店兑换","value":"最高 1.5 倍","detail":"使用积分预订时，在 Chase Travel 搜索带 Points Boost 标记的产品，名单会轮换。属于兑换加成，不额外叠加消费积分。"},
      {"id":"transfer","icon":"arrow-right-left","title":"里程与酒店积分转点","sub":"多数旅行伙伴 1 比 1","value":"多数 1∶1","detail":"多数合作伙伴每 1,000 点可转 1,000 点。当前 World of Hyatt 为 4 比 3，即每 1,000 点可转 750 点，操作前请在转点页核对。"},
      {"id":"secondary","icon":"users","title":"附属卡","sub":"积分汇入同一账户","value":"共享奖励","detail":"可添加授权用户。主卡人负责账户还款，消费奖励按账户合并。"}
    ],
    covers: [
      {"id":"rental","icon":"car","title":"租车主要保障","value":"最高 $60,000","detail":"全额刷卡并拒绝租车公司碰撞险。适用于多数建议零售价不超过 $125,000 的租赁车辆，保障碰撞与盗窃，不含第三方责任。"},
      {"id":"cancel","icon":"calendar-x","title":"行程取消或中断","value":"每人最高 $10,000","detail":"因疾病、恶劣天气等承保事由取消或中止行程，可申请符合条件的已预付、不可退费用。每趟行程合计最高 $20,000。"},
      {"id":"delay","icon":"clock-3","title":"行程延误","value":"每人最高 $500","detail":"公共交通延误超过 12 小时或需要过夜时，可申请符合条件、未获其他补偿的餐饮和住宿等费用。"},
      {"id":"baggage-delay","icon":"luggage","title":"行李延误","value":"每天最高 $100","detail":"托运行李延迟超过 6 小时，可申请必要的衣物、洗漱用品等支出，最多 5 天。"},
      {"id":"lost","icon":"briefcase","title":"行李遗失或损坏","value":"每人最高 $3,000","detail":"承保旅程中，随身或托运行李遗失、被盗或损坏时，可申请符合条件的修理或重置费用。"},
      {"id":"accident","icon":"plane","title":"旅行意外","value":"最高 $500,000","detail":"用卡支付合资格飞机、巴士、铁路或邮轮交通费时，符合条款的意外身故或伤残可获保障。"},
      {"id":"evacuation","icon":"heart-pulse","title":"紧急撤离及运送","value":"最高 $100,000","detail":"在距住所至少 100 英里的旅途中因伤病需要紧急撤离时，可能获赔相关合规医疗及运送费用。请先联系保障服务方核实。"},
      {"id":"purchase","icon":"package-check","title":"购物保障","value":"每件最高 $500","detail":"符合条件的新品自购买起 120 天内发生盗窃或意外损坏可申请保障。"},
      {"id":"warranty","icon":"shield-check","title":"延长保修","value":"额外 1 年","detail":"原美国厂商保修期不超过三年的合资格商品，可延长一年，总保修期最长至购买后四年。"},
      {"id":"assistance","title":"旅行协助与道路救援","detail":"可获得旅行中的法律、医疗转介或安排道路救援。第三方服务及道路救援费用需自行承担。","value":"服务转介","icon":"phone"},
      {"id":"fraud","title":"盗刷保障与提醒","detail":"持续监测异常消费。发现未经授权的交易应及时联系发卡行，符合条件的盗刷可免承担。","value":"零责任","icon":"shield"}
    ],
    sources: [
      ["Chase · 持卡人权益与保障","https://www.chase.com/sapphire-cards/personal/preferred"],
      ["Chase · 消费奖励和适用条款","https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred"]
    ]
  },
  {
    key: "amex",
    name: "American Express® Gold Card",
    short: "Amex Gold",
    bank: "美国运通 · 个人金卡",
    type: "credit",
    fee: "$325",
    foreign: "无",
    plan: "Membership Rewards®",
    basis: "每消费 $1 的积分倍率",
    note: "",
    rewards: [
      ["4×","全球餐厅","每自然年前 $50,000 享 4 倍，超出部分 1 倍。含符合条件的美国外带和外送。",""],
      ["4×","美国超市","每自然年前 $25,000 享 4 倍，超出部分 1 倍。大型综合卖场、仓储店、便利店及配餐包配送除外。",""],
      ["5×","预付酒店","通过 AmexTravel.com 或 Amex Travel App 预订并预付。直接向酒店付款不享该倍率。",""],
      ["3×","机票","向航空公司直接购买定期航班机票，或经 Amex Travel 网站、App 购票。包机和私人飞机除外。",""],
      ["2×","预付租车、Airbnb 与邮轮","租车及 Airbnb 短租须经 Amex Travel 网站或 App 预付。邮轮须经 AmexTravel.com 预订并付款。",""],
      ["1×","其他合资格消费","基本积分按合资格净消费计算。退货会扣回相应积分，费用、利息和预借现金不计分。",""]
    ],
    credits: [
      {"title":"合作餐饮抵扣","sub":"每月 $10 · 全年最高 $120","detail":"先注册，再用金卡在美国参与门店消费。Grubhub（含 Seamless）、Five Guys、Buffalo Wild Wings、The Cheesecake Factory 和 Wonder 共用额度。","limit":10,"period":"月","optional":false,"id":"dining"},
      {"title":"Uber Cash","sub":"每月 $10 · 美国打车与外卖","detail":"将主卡直接绑定 Uber。结账时打开 Uber Cash，选择运通卡付款。余额月底失效，全年最多 $120。","limit":10,"period":"月","optional":false,"id":"uber-cash"},
      {"title":"Dunkin’ 抵扣","sub":"每月 $7 · 全年最高 $84","detail":"先在运通注册，再用金卡在美国 Dunkin’ 门店进行合资格消费。填写账单实际抵扣额。","limit":7,"period":"月","optional":false,"id":"dunkin"},
      {"title":"Resy 餐厅抵扣","sub":"1 至 6 月、7 至 12 月各 $50","detail":"先注册，向 Resy 或 Tock 标明符合条件的美国餐厅付款。部分 Tock 预订和订金也适用，礼卡及外送可能不计。","limit":50,"period":"半年","optional":false,"id":"resy"},
      {"title":"The Hotel Collection","sub":"每房每次入住 $100 · 连住至少两晚","detail":"通过 Amex Travel 预订指定酒店，抵扣符合条件的店内消费。可用项目因酒店而异，连续拆单可能按一次入住计算。","limit":100,"period":"每次入住","optional":true,"id":"hotel-collection"},
      {"title":"指定场馆餐饮返还","sub":"返 10% · 每自然年最高 $250","detail":"每人限选一张卡注册。在 Amex Venue Collection 参与场馆的指定餐饮摊位刷卡。门票、停车和商品不计。","limit":250,"period":"年","optional":true,"id":"venue"}
    ],
    perks: [
      {"title":"Hertz Five Star","sub":"租车会员升级","detail":"注册 Hertz Gold+ 后在运通开通免费升级，礼遇视门店和车辆供应而定。","value":"需注册","id":"hertz"},
      {"title":"精选酒店入住礼遇","sub":"The Hotel Collection","detail":"符合条件的住宿可争取中午 12 点入住、下午 4 点退房和房型升级，均视房态而定。","value":"视房态","id":"hotel-upgrade"},
      {"title":"积分兑换与转点","sub":"Membership Rewards","detail":"可兑机票、预付酒店、礼卡，或转给合作航司与酒店。比例和费用以兑换时显示为准。","value":"按伙伴","id":"transfer"},
      {"title":"演出与赛事礼遇","sub":"Amex Experiences","detail":"部分活动提供预售票、预留票或专属入场通道，名额、席位及场馆有限。","value":"限指定活动","id":"events"},
      {"title":"Amex Offers","sub":"账户专属优惠","detail":"先在运通 App 将优惠添加到这张卡，再按指定商户、渠道及期限消费。可在专属优惠页手动记下活动。","value":"需添加","id":"offers"},
      {"title":"关联 Resy","sub":"预订与餐厅推荐","detail":"关联后可在运通账户查看餐厅推荐及即将到来的预订。Resy 餐厅抵扣需另行注册。","value":"需关联","id":"resy-link"},
      {"title":"Send & Split","sub":"Venmo 与 PayPal","detail":"开通后可转账或分摊刷卡消费。分摊回款可直接抵扣账单，原消费奖励归刷卡人。","value":"需开通","id":"send"},
      {"title":"数字钱包与即时卡号","sub":"Apple Pay、Google Pay、Samsung Pay","detail":"支持添加至兼容钱包。获批后能否在实体卡寄达前使用即时卡号，取决于账户资格。","value":"按资格","id":"wallet"},
      {"title":"附属卡积分","sub":"可为年满 13 岁的用户申请","detail":"附属卡消费按相同规则累积积分。前 5 张免年费，第 6 张起每张年费 $35。","value":"前 5 张免费","id":"extra"},
      {"title":"灵活消费与还款","sub":"Pay Over Time 与 Plan It","detail":"通常无预设消费额度，实际批准金额会变化。合资格消费可延期或分期，可能产生利息或费用。","value":"按账户","id":"pay"},
      {"title":"信用分与报告","sub":"MyCredit Guide","detail":"注册后可查看 FICO 分数、Experian 信用报告和个性化提醒。","value":"需注册","id":"score"},
      {"title":"CreditSecure","sub":"信用与身份监测","detail":"可单独订阅信用监测和欺诈协助服务。按月收费，请先核对费率及续费条件。","value":"另付费","id":"secure"}
    ],
    covers: [
      {"title":"行程延误","detail":"用卡全额支付往返行程，承保原因延误超过 12 小时，可申请报销同卡支付的合资格额外开支。每卡连续 12 个月限 2 次。","value":"每次最高 $300","id":"cover-delay"},
      {"title":"行李损失","detail":"用卡全额购票。行李遗失、损坏或被盗时，在承运人赔偿基础上，随身行李最高 $1,250，托运行李最高 $500。另有地区限制。","value":"补充赔付","id":"cover-baggage"},
      {"title":"租车损坏与失窃","detail":"用卡预订、付清租金并拒绝租车公司碰撞险。澳大利亚、意大利、新西兰及部分车型除外，不含第三者责任。","value":"次级保障","id":"cover-rental"},
      {"title":"升级租车保障","detail":"Premium Car Rental Protection 需另行登记。符合条件的租车按次收费，可提供车损和失窃主险。","value":"自选付费","id":"cover-premium"},
      {"title":"购物保障","detail":"合资格商品购入后 90 天内意外损坏、失窃或遗失，每件最高 $10,000，每自然年最高 $50,000。","value":"最长 90 天","id":"cover-purchase"},
      {"title":"延长保修","detail":"原厂保修不超过 5 年的合资格商品，按实际刷卡额赔付，每件最高 $10,000，每账户每自然年最高 $50,000。","value":"最长加 1 年","id":"cover-warranty"},
      {"title":"全球旅行协助","detail":"离家超过 100 英里可联系 Global Assist，协助寻找医疗、法律服务或遗失行李。第三方费用自理。","value":"全天候","id":"cover-assist"},
      {"title":"卡片挂失与账单争议","detail":"可联系运通客服申请补卡，或对盗刷及错误收费提出异议。","value":"全天候","id":"cover-chargeback"}
    ],
    sources: [
      ["美国运通 · 金卡与费率","https://www.americanexpress.com/us/credit-cards/card/gold-card/"],
      ["金卡权益指南","https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits"],
      ["全部权益与服务","https://global.americanexpress.com/card-benefits/view-all/gold"],
      ["Resy 抵扣","https://global.americanexpress.com/card-benefits/detail/resy-credit/gold"],
      ["Uber Cash","https://global.americanexpress.com/card-benefits/detail/uber-cash/gold"],
      ["精选酒店","https://www.americanexpress.com/en-us/travel/gold-card-hotel-program/"],
      ["Airbnb 积分","https://www.americanexpress.com/en-us/travel/airbnb/"],
      ["场馆餐饮","https://www.americanexpress.com/en-us/benefits/membership/experiences/venues/concessions-enrollment/"],
      ["保障条款","https://www.americanexpress.com/us/credit-cards/features-benefits/policies/"],
      ["自选租车险","https://www.americanexpress.com/en-us/insurance/premium-car-rental-protection/"]
    ]
  },
  {
    key: "uber",
    name: "Uber Pro Card",
    short: "Uber Pro Card",
    bank: "Uber · 美国司机卡",
    type: "debit",
    fee: "无常规月费",
    foreign: "4%",
    plan: "Uber Pro 返现",
    basis: "基础油电返现每自然月合计上限 $100",
    note: "",
    rewards: [
      ["4–12%","电动车充电","蓝／绿 4%，金 6%，白金 8%，钻石 12%","限合资格充电消费，按实际司机或配送等级计算。"],
      ["2–6%","加油站油泵付款","蓝／绿 2%，金 3%，白金 4%，钻石 6%","在油泵选 Credit 或跳过 PIN，店内付款可能不计。"],
      ["+3%","Exxon · Mobil","在指定品牌油泵加油可额外返现","符合下方 Easy Savings 条件的钻石用户合计最高 10%。"],
      ["+1%","Easy Savings 合作油站","仅限 Mastercard 合作网点","这部分返现单独计算，不占用每月 $100 的油电上限。"],
      ["5%","Discount Tire 等轮胎商户","含 America’s Tire 和 DTD","限美国合资格门店或官网使用本卡购买的商品。"],
      ["4%","指定餐厅","包括参与活动的 Jersey Mike’s Subs","按 Mastercard Easy Savings 当期商户和条款确定。"]
    ],
    credits: [
      {"id":"cashback","title":"油电返现","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"油电返现","sub":"每自然月合并计算","detail":"司机或配送账户及卡账户需保持活跃。结账选 Credit，输入 PIN 会影响资格，合格返现可能需 7 天到账。","value":"每月最多 $100","id":"fuel"},
      {"title":"Upside 加油优惠","sub":"司机 App 内领取","detail":"在 Driver 的奖励地图上领取对应油站的活动，按要求加油并通过核验后发放，优惠随站点而变。","value":"按站点","id":"upside"},
      {"title":"每单自动入卡","sub":"订单收入直接入卡","detail":"启用自动收款后，每单结束可直接收到行程收入。到账时间可能有延迟。","value":"免费","id":"direct"},
      {"title":"Backup Balance 应急金","sub":"需开通自动收款并通过资格审核","detail":"蓝／绿最高 $50，金 $100，白金／钻石 $150。使用后由后续入账自动还款，还清前不能关闭自动收款。","value":"需偿还","id":"backup"},
      {"title":"Allpoint 取现","sub":"美国合作网点","detail":"应用内查询免费 ATM。美国网外每次 $2，国际 ATM 每次 $3，设备方可能另收费。","value":"网内免费","id":"atm"},
      {"title":"转出到银行","sub":"普通 ACH 转出免费","detail":"即时转到外部借记卡按转出金额收 2%，最低 $2.99。账户连续 12 个月无活动可能每月收 $5。","value":"即时 2%","id":"transfer"}
    ],
    covers: [
      {"title":"商务卡交易争议","detail":"遗失或发现异常立即联系发卡方。首份列明异常的对账单出具后须在 30 天内报告，个人借记卡的赔付限制不适用。","value":"尽快报告","id":"cover-dispute"}
    ],
    sources: [
      ["Uber · 美国司机卡","https://www.uber.com/us/en/drive/uber-pro/debit-card/"],
      ["Branch · 返现规则","https://branchapp.com/upc/rewards"],
      ["应急金","https://branchapp.com/upc/backup-balance"],
      ["费用表","https://branchapp.com/upc/fee-schedule"],
      ["商务卡协议","https://branchapp.com/upc/cardholder-agreement"]
    ]
  },
  {
    key: "paypal",
    name: "PayPal Debit",
    short: "PayPal Debit",
    bank: "PayPal · Mastercard",
    type: "debit",
    fee: "无",
    foreign: "2.5%",
    plan: "PayPal Rewards",
    basis: "每月在 PayPal 选择一个类别",
    note: "",
    rewards: [
      ["5%","当月自选类别","超市、餐饮、燃油及充电、服饰、网约车与公交等，按当月选项","限选定后当月结算的美元消费，按商户类别认定。每月前 $1,000 合资格消费以积分返还。"],
      ["浮动","品牌专享优惠","在 PayPal 查看商户活动","另有积分奖励，需满足优惠页列出的购物方式、门槛及日期。"]
    ],
    credits: [
      {"id":"cashback","title":"PayPal 返现","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"每月自选返现类别","sub":"每个自然月需重新选择","detail":"每月限选一类，选择前的交易不补计。奖励以积分发放，可在 PayPal 结账时抵用或按规则兑换。","value":"最高 $50／月","id":"choice"},
      {"title":"MoneyPass 取现","sub":"美国网络内免手续费","detail":"每日取现上限 $400，网外每次 $2.50。境外取现另收国际交易费，设备方也可能收费。","value":"网内免费","id":"atm"},
      {"title":"工资直存","sub":"PayPal Balance","detail":"付款方须支持直存。提前到账取决于薪资指令发送时间，设置后可能需两个发薪周期生效。","value":"最多提前 2 天","id":"deposit"},
      {"title":"虚拟卡与手机支付","sub":"可单独申请实体卡","detail":"可加入 Apple Pay、Google Pay 或 Samsung Pay，在兼容的商户付款。","value":"数字钱包","id":"virtual"}
    ],
    covers: [
      {"title":"退货保障","detail":"商户拒绝退货时，符合 Mastercard 条件的商品可申请退货补偿，受商品类型和期限限制。","value":"每件最高 $250","id":"cover-return"},
      {"title":"延长保修","detail":"符合条件的原厂保修可延长，原保修与额外保障合计最长两年，按次级保障处理。","value":"合计最长 2 年","id":"cover-warranty"},
      {"title":"PayPal 购物保障","detail":"合资格 PayPal 账户购物未收到货须在付款后 180 天内申诉。严重不符则以交付后 30 天或付款后 180 天较早者为限。","value":"需核对交易","id":"cover-purchase"},
      {"title":"身份盗用监测","detail":"需另行登记 Mastercard 身份保护服务，可监控信用资料中的异常活动。","value":"需注册","id":"cover-identity"},
      {"title":"未授权交易保障","detail":"妥善保管卡片并及时报告遗失或盗刷时，符合条件的个人卡交易适用 Mastercard 零责任保障。","value":"须符合条件","id":"cover-unauthorized"}
    ],
    sources: [
      ["PayPal · 借记卡权益","https://www.paypal.com/us/digital-wallet/manage-money/paypal-debit-card"],
      ["月度类别条款","https://www.paypal.com/us/campaign/ppdc-debit-5per-cashback-category-tnc"],
      ["购物保障","https://www.paypal.com/us/legalhub/paypal/buyer-protection"],
      ["持卡协议","https://www.paypal.com/us/legalhub/paypal/consumer-debitcard-agreement"]
    ]
  },
  {
    key: "venmo",
    name: "Venmo Debit",
    short: "Venmo Debit",
    bank: "Venmo · Debit Mastercard",
    type: "debit",
    fee: "无",
    foreign: "2.5%",
    plan: "Venmo Stash",
    basis: "加入 Stash，按月度合资格消费升级",
    note: "",
    rewards: [
      ["1–5%","Stash 合作品牌","加入后 1%，当月合资格消费满 $250 升至 2%，满 $1,500 升至 5%","升档后适用至次月底。符合条件的借记卡或 Venmo 结账交易可帮助升级，返现限指定品牌。"],
      ["浮动","Stash 限时优惠","需在 Venmo 中逐项激活","通常仅限激活后在该商户的第一笔交易，具体按优惠页条款。"]
    ],
    credits: [
      {"id":"cashback","title":"Stash 返现","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"品牌组合返现","sub":"按自然月计算","detail":"需加入 Stash，合资格奖励存入 Venmo 余额，不会过期。取现和转账不计入升级消费，退款会影响奖励。","value":"最高 $100／月","id":"stash"},
      {"title":"MoneyPass 取现","sub":"美国网络内免费","detail":"网外或境外每次 $2.50，柜台每次 $3。ATM、柜台与结账时取现合计每日限 $1,000，设备方可能另收费。","value":"网内免费","id":"atm"},
      {"title":"工资直存","sub":"薪资可直接进入 Venmo 余额","detail":"实际时间由付款方提交薪资信息的时间决定，设置后可能需两个发薪周期生效。","value":"最多提前 2 天","id":"deposit"},
      {"title":"朋友分账","sub":"从交易记录发起","detail":"可在付款后分摊账单，也可提前收齐费用，再用 Venmo 余额支付。","value":"应用内","id":"split"},
      {"title":"手机支付","sub":"Apple Pay 或 Google Pay","detail":"卡片获批后可加入兼容的钱包，实体卡寄达前也能使用。","value":"数字钱包","id":"wallet"}
    ],
    covers: [
      {"title":"购物保障","detail":"符合条件的交易若未收货或与描述严重不符，先联系卖家，再于购买后 180 天内申诉。可申请退还货款及原运费。","value":"按交易核定","id":"cover-purchase"},
      {"title":"防盗刷与锁卡","detail":"发现异常可在 Venmo 停卡并立即联系支持。妥善保管并及时报告时，满足 Mastercard 条件的个人交易可免承担损失。","value":"异常监测","id":"cover-lock"},
      {"title":"合作银行存款保障","detail":"符合条件且已存放在合作银行的美元余额可获穿透式存款保障，同银行同类存款合并计算。仅处理银行倒闭风险。","value":"须符合条件","id":"cover-deposit"}
    ],
    sources: [
      ["Venmo · 借记卡","https://venmo.com/debitcard/signup"],
      ["Stash 奖励","https://venmo.com/stash-rewards"],
      ["奖励与购物保障","https://venmo.com/legal/us-user-agreement"],
      ["持卡协议","https://venmo.com/legal/bancorp-cardholder-agreement"],
      ["费用说明","https://help.venmo.com/cs/articles/venmo-debit-card-faq-vhel146"],
      ["交易限额","https://help.venmo.com/cs/articles/using-your-venmo-debit-card-vhel207"]
    ]
  },
  {
    key: "applecash",
    name: "Apple Cash",
    short: "Apple Cash",
    bank: "Apple · Green Dot Bank",
    type: "debit",
    fee: "无",
    foreign: "未列单独费用",
    plan: "Apple Cash",
    basis: "可接收 Daily Cash，消费使用已有余额",
    note: "",
    rewards: [
      ["—","Apple Cash 余额支付","未查到固定消费返现","Wallet 可把 Apple Card 赚到的 Daily Cash 存入这里。使用余额付款时不套用 Apple Card 的返现率。"]
    ],
    credits: [],
    perks: [
      {"title":"普通银行转账","sub":"从 Apple Cash 转入银行账户","detail":"转至符合条件的美国银行账户通常需 1 至 3 个工作日。","value":"免费","id":"transfer"},
      {"title":"即时转出","sub":"转至符合条件的借记卡","detail":"每次最低 $0.25，最高 $25。交易可能需要额外安全审核。","value":"手续费 1.7%","id":"instant"},
      {"title":"碰一碰收付款","sub":"Tap to Cash","detail":"在支持的 iPhone 或 Apple Watch 上近距离收付款，无需交换电话或邮箱。滚动 7 天收付限额 $2,000。","value":"近距离转账","id":"tap"},
      {"title":"定期付款与自动充值","sub":"在 Wallet 设置","detail":"可定期向亲友付款并随时编辑、暂停或取消。自动充值须先指定支持的付款卡。","value":"可选","id":"recurring"},
      {"title":"虚拟 Visa 卡","sub":"支持线上或应用内支付","detail":"接受 Visa 但不支持 Apple Pay 时，可使用虚拟卡。账户注册后可在符合条件的境外商户消费，换汇按实际处理汇率。","value":"线上消费","id":"virtual"},
      {"title":"Apple Cash Family","sub":"家庭共享","detail":"家庭组织者可为未满 18 岁的成员设置 Apple Cash，管理零用钱和收付款。未成年账户另有限制。","value":"家庭服务","id":"family"}
    ],
    covers: [
      {"title":"动态安全码","detail":"虚拟卡安全码会随时间和使用情况更新。有异常时可申请新的虚拟卡号。","value":"自动更新","id":"cover-dynamic"},
      {"title":"未授权转账处理","detail":"须先注册 Apple Cash 账户。若设备遗失或发现未授权交易，请立即联系 Green Dot，报告时间会影响损失责任。","value":"需注册","id":"cover-unauthorized"},
      {"title":"存款保障","detail":"注册后，满足要求的 Green Dot 存款可享 FDIC 保险。同银行同类存款合并计算，仅处理银行倒闭风险。","value":"须符合条件","id":"cover-deposit"}
    ],
    sources: [
      ["Apple · Apple Cash","https://www.apple.com/apple-cash/"],
      ["转出与费用","https://support.apple.com/en-us/120401"],
      ["收付款与定期转账","https://support.apple.com/en-us/105013"],
      ["虚拟卡说明","https://support.apple.com/en-us/119943"],
      ["Green Dot · 账户条款","https://applecash.greendot.com/termsconditions/"]
    ]
  },
  {
    key: "apple",
    name: "Apple Card",
    short: "Apple Card",
    bank: "Apple · Goldman Sachs",
    type: "credit",
    fee: "无",
    foreign: "无",
    plan: "Daily Cash",
    basis: "以 Apple Card 为支付卡，不重复叠加",
    note: "",
    rewards: [
      ["3%","Apple 直营消费","含 Apple 设备、配件、App Store 及 Apple Music、Apple TV 等服务","须由 Apple 直接收款。"],
      ["3%","Uber、Uber Eats 与充电","合作商户须用 Apple Pay","含合资格 Uber 订单、ChargePoint 公共充电及指定家用充电器、美国 Exxon 和 Mobil 油站。私人充电站和第三方收款可能不计。"],
      ["3%","指定购物与旅行商户","合作商户须用 Apple Pay","含 Ace Hardware、Nike、Walgreens、Duane Reade。Hertz 限指定美国直营网点，Booking.com 需从专属入口预付。"],
      ["2%","其他 Apple Pay 购买","使用 Apple Pay 并选 Apple Card","适用于符合条件的门店、网站及应用内消费。"],
      ["1%","其余合资格购买","例如刷实体钛金卡","未用 Apple Pay 而输入虚拟卡号时，非特约一般消费通常也按此档。"]
    ],
    credits: [
      {"id":"cashback","title":"Daily Cash","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"Daily Cash 与 Savings","sub":"合资格消费返现无上限","detail":"可存入 Apple Cash 用于付款，或另开符合条件的 Savings 自动存入并计息。退款会影响奖励。","value":"无到期日","id":"savings"},
      {"title":"Uber One 月度会员","sub":"通过 Apple 专属链接开通","detail":"限美国及波多黎各符合条件的新用户或回归用户，需用 Apple Pay 绑定本卡。每个 Uber 账户一次，试用后自动按 $9.99／月续费。","value":"免费 6 个月","id":"uber-one"},
      {"title":"Booking.com 旅行金","sub":"专属入口预订并向平台预付","detail":"指定住宿或租车完成后可得 2% 旅行金供下次使用。完成一笔合资格订单还可升至 Genius 2 级，旅行金与 Daily Cash 分开。","value":"额外 2%","id":"booking"},
      {"title":"Hertz 租车礼遇","sub":"通过 Wallet 的 Hertz 专属入口","detail":"美国指定直营网点符合条件的 Pay Later 基础租金至少减 5%，含道路救援及一名合规额外驾驶员。可选车损豁免为 $16.95／天另加税。","value":"租金减 5% 起","id":"hertz"},
      {"title":"Apple 设备免息分期","sub":"结账选择 Monthly Installments","detail":"仅限符合条件的 Apple 产品，购买时可一次获得产品价格的 3% Daily Cash。其他消费仍依账户利率。","value":"0% 分期","id":"financing"},
      {"title":"Apple Card Family","sub":"与家庭共享成员共用信用账户","detail":"含本人最多 6 人，可设置一名年满 18 岁的共同持有人。参与者至少 13 岁，分别赚取返现，可设单笔消费限制。","value":"最多 6 人","id":"family"},
      {"title":"Mastercard 旅行与体验","sub":"Travel & Lifestyle · Priceless","detail":"指定酒店可享住宿优惠或升级，另有租车礼遇、机场礼宾、活动与高尔夫预订机会。具体收费、名额和资格按项目核对。","value":"按项目","id":"mastercard"}
    ],
    covers: [
      {"title":"未授权交易保障","detail":"符合 Mastercard 零责任条款的未授权交易可免承担损失。发现盗用请及时联系发卡行。","value":"须符合条件","id":"cover-unauthorized"},
      {"title":"身份盗用保护","detail":"登记 Mastercard ID Theft Protection 后可监测信用资料、接收可疑活动提示并联系处理专员。","value":"需注册","id":"cover-identity"}
    ],
    sources: [
      ["Apple · 信用卡权益","https://www.apple.com/apple-card/"],
      ["合作商户与专属入口","https://support.apple.com/en-us/120400"],
      ["家庭共享","https://support.apple.com/en-us/109303"],
      ["Mastercard · Apple Card 保障","https://www.mastercard.com/us/en/personal/find-a-card/card-benefits/apple-card-benefits.html"]
    ]
  },
  {
    key: "chasedebit",
    name: "Chase Debit",
    short: "Chase Debit",
    bank: "大通银行 · 借记卡",
    type: "debit",
    fee: "依账户",
    foreign: "依账户",
    plan: "Chase Offers",
    basis: "仅适用卡上可见的美国商户活动",
    note: "需要支票账户的完整产品名，才能核实月费、外币交易费与 ATM 减免。",
    rewards: [
      ["浮动","Chase Offers","在 Chase 中添加后用同一张卡支付","按各活动的有效期、消费门槛与返现上限计算。未确认具体支票账户类型，不套用其他卡种奖励。"]
    ],
    credits: [
      {"id":"cashback","title":"Chase Offers 返现","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"商户返现到账","sub":"各张卡的优惠可不同","detail":"活动需逐条添加，付款后保持账户正常开放。除另有说明，符合条件的交易入账后 30 天内自动返至支票账户。","value":"通常 30 天内","id":"offers"},
      {"title":"手机支付与无卡取现","sub":"Apple Pay、Google Wallet 或 Samsung Wallet","detail":"把符合条件的卡加入手机或手表，在带感应标识的 Chase ATM 选择对应卡并按提示操作。","value":"指定 ATM","id":"wallet"},
      {"title":"现金、支票存款与还款","sub":"Chase ATM 自助服务","detail":"可在支持的机具存入现金或支票，部分 ATM 支持偿还 Chase 信用卡或房贷。到账时间视存款情况而定。","value":"按机具","id":"cash"}
    ],
    covers: [
      {"title":"未授权交易保障","detail":"及时报告后，符合 Chase 零责任条款的未授权借记卡交易可获得补偿。具体范围按账户协议确定。","value":"及时报告","id":"cover-unauthorized"},
      {"title":"异常监测与临时锁卡","detail":"Chase 可对异常购物发送提示。找不到卡时可在应用或网站暂时锁卡，必要时申请补卡。","value":"应用内","id":"cover-lock"}
    ],
    sources: [
      ["Chase · 借记卡权益","https://www.chase.com/personal/checking/debit-card-help"],
      ["商户优惠条款","https://www.chase.com/personal/merchant-offers/faqs"],
      ["ATM 功能","https://www.chase.com/digital/atms"],
      ["未授权交易","https://www.chase.com/personal/personal-account/faqs/unauthorized-transactions"]
    ]
  },
  {
    key: "current",
    name: "Current",
    short: "Current",
    bank: "Current · Debit",
    type: "debit",
    fee: "基本账户无",
    foreign: "3%，最低 $0.50",
    plan: "Current Visa® Debit",
    basis: "按普通借记卡条款展示",
    note: "",
    rewards: [
      ["—","普通借记卡消费","Current 积分计划面向符合条件的 Build 信用卡，普通借记卡不套用该积分规则。",""]
    ],
    credits: [],
    perks: [
      {"title":"提前发薪","sub":"合资格工资直存","detail":"付款方提前提交支付信息时可提前到账，具体时间随发薪批次变化。","value":"最多 2 天","id":"deposit"},
      {"title":"Allpoint 取现","sub":"先在 App 查询免费网点","detail":"多数 Allpoint 设备免取款费。Cross River Bank 协议列示网外每次收 $3.50，设备方可能另收费。","value":"网内可免","id":"atm"},
      {"title":"加油预授权释放","sub":"按最终加油金额更新","detail":"自助加油可能先冻结预授权金额，通常数分钟内调整为实际加油额。","value":"通常数分钟","id":"gas"},
      {"title":"Savings Pods 奖励","sub":"个人账户最多 3 个储蓄分区","detail":"启用 Boost 后基础年奖励率 0.25%。35 天内至少一笔合资格工资直存达 $200，可升至 4%。每区计前 $2,000，共 $6,000，利率可变。","value":"最高 4%","id":"pods"},
      {"title":"消费凑整","sub":"选一个储蓄或公益分区","detail":"借记卡消费结算后把补足整美元的差额转入所选分区。透支或余额为负时暂停。","value":"可选","id":"round"},
      {"title":"工资预支","sub":"另行审核，须偿还","detail":"符合条件可向 Finco Advance 申请。标准到账不收费，通常在 3 天内到账。即时到账另收费。","value":"最高 $1,000","id":"advance"}
    ],
    covers: [
      {"title":"免手续费透支","detail":"个人账户近 35 天合资格直存至少 $200，并须获准开启。限合资格消费，取现、转账等不适用。首次透支后 60 天内须归还。","value":"按资格","id":"cover-overdraft"},
      {"title":"Visa 未授权交易保障","detail":"妥善保管卡片并立即报告。符合条件的 Visa 借记交易可免担责，非 Visa 处理的交易和美国境外 ATM 等不适用。","value":"有条件","id":"cover-unauthorized"},
      {"title":"虚拟卡与暂停用卡","detail":"可单独暂停虚拟卡和实体卡。激活虚拟卡后可加入 Apple Pay 或 Google Pay。","value":"App 内","id":"cover-lock"}
    ],
    sources: [
      ["积分条款","https://cdn.current.com/agreements/current_points_terms_11_03_2026.pdf"],
      ["账户与费用","https://cdn.current.com/agreements/crb_account_agreement_07_29_2026.pdf#page=38"],
      ["账户权益","https://support.current.com/hc/en-us/articles/4408091015195-What-types-of-accounts-does-Current-offer"],
      ["储蓄奖励与凑整","https://current.com/save/"],
      ["加油预授权","https://support.current.com/hc/en-us/articles/4408250476571-Why-did-the-gas-station-place-a-large-hold-on-my-funds"],
      ["工资预支","https://support.current.com/hc/en-us/articles/22500335642267-Paycheck-Advance"],
      ["虚拟卡","https://support.current.com/hc/en-us/articles/4408251334811-What-s-a-virtual-card"],
      ["透支保护","https://support.current.com/hc/en-us/articles/4408263993755-What-s-Fee-Free-Overdraft"]
    ]
  },
  {
    key: "varo",
    name: "Varo",
    short: "Varo",
    bank: "Varo Bank",
    type: "debit",
    fee: "无",
    foreign: "无",
    plan: "Varo Cashback",
    basis: "以 Varo App 所列门店、返现率及时间为准",
    note: "",
    rewards: [
      ["浮动","需激活的本地优惠","付款前在 Varo 的 Cashback 页激活，每天最多 5 项，按当地时间午夜重置。活动一般持续 4–24 小时。",""],
      ["浮动","自动返现商户","在支持自动返现的商家使用活动指定卡付款。资格和比例随商户变化，两类返现合计每自然月最多 $750。",""]
    ],
    credits: [
      {"id":"cashback","title":"商户返现","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"商户返现入账","sub":"按实际合资格交易累计","detail":"返现自动转入对应的 Varo 账户。交易可能需要两周才显示，退货会扣回奖励。","value":"每月上限 $750","id":"merchant"},
      {"title":"免费取现与存现金","sub":"美国 Allpoint 和指定 CVS","detail":"美国 Allpoint 取现免费，网外或境外每次 $3.50，机主可能另收费。符合条件的独立 CVS 门店可免费存入 $20–$500 现金。","value":"指定网点","id":"atm"},
      {"title":"提前发薪","sub":"雇主或政府直存","detail":"通常在 Varo 收到付款指令当天入账，提前天数取决于付款方。","value":"最多 2 天","id":"deposit"},
      {"title":"自动储蓄","sub":"需开通 Varo 储蓄账户","detail":"可用 Save Your Change 将消费凑整差额转入储蓄，也可用 Save Your Pay 按比例自动存入合资格收入。","value":"可选","id":"save"},
      {"title":"储蓄利息","sub":"基础年化收益率 1.00%","detail":"月内直存累计至少 $800 且月底各账户余额均为正，次月储蓄余额前 $5,000 可享 3.75% 年化收益率，超额部分按基础利率计算。利率可变。","value":"最高 3.75% APY","id":"interest"}
    ],
    covers: [
      {"title":"Visa 未授权交易保障","detail":"遗失或发现盗刷须尽快报告。符合 Visa 条款的未授权交易可免担责，非 Visa 处理的交易等除外。","value":"有条件","id":"cover-unauthorized"},
      {"title":"锁卡与补卡","detail":"在 Varo App 可即时锁卡，遗失时可申请免费补卡。部分账户可提前使用数字卡。","value":"免费补卡","id":"cover-lock"},
      {"title":"免透支费","detail":"余额不足时通常会拒付。已授权交易最终入账金额较高导致负余额时，不收透支费。","value":"无透支费","id":"cover-overdraft"}
    ],
    sources: [
      ["返现计划","https://www.varomoney.com/cashback/"],
      ["激活与入账","https://support.varomoney.com/hc/en-us/articles/4408022239508-Cashback"],
      ["借记卡保障","https://www.varomoney.com/debit-card/"],
      ["费用与存取款","https://www.varomoney.com/no-hidden-fee-bank-account/"],
      ["境外交易","https://support.varomoney.com/hc/en-us/articles/21998473318932-International-Travel"],
      ["提前发薪","https://www.varomoney.com/early-direct-deposit/"],
      ["储蓄","https://www.varomoney.com/savings-account/"]
    ]
  },
  {
    key: "x",
    name: "X Money",
    short: "X Money",
    bank: "X Money · 借记卡",
    type: "debit",
    fee: "无",
    foreign: "无",
    plan: "X Money Cashback",
    basis: "按结算交易每 7 天发放",
    note: "",
    rewards: [
      ["3%","加成返现，最高 3%","X 新版任一付费方案、旧版 Premium 或 Premium+ 可享。其他用户近 34 天合资格入金累计满 $1,000 也可获加成。",""],
      ["1%","普通合资格消费","超市与药店每自然月合计仅前 $4,000 参与，各档共用上限。水电、保险、会员批发店、税款等类别不计。",""]
    ],
    credits: [
      {"title":"ATM 手续费报销 · 第 1 次","sub":"每自然月共两次，每次最多 $4","detail":"按本月第一次 ATM 运营方实际收费报销，通常在 3 个自然日内处理。请填已收到的报销额。","limit":4,"period":"月","id":"atm-first"},
      {"title":"ATM 手续费报销 · 第 2 次","sub":"第二次单独封顶 $4","detail":"两次额度不能合并。请填第二次实际报销额，超出部分及后续取现费用自付。","limit":4,"period":"月","id":"atm-second"},
      {"id":"cashback","title":"消费返现","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"每周返现","sub":"基于已结算的合资格消费","detail":"消费时账户需正常且余额为正。每 7 天发放，未承诺固定周一到账。退货会冲回相应返现。","value":"每 7 天","id":"weekly"},
      {"title":"金属卡与补卡","sub":"适用指定 X 订阅","detail":"新版付费方案或旧版 Premium、Premium+ 可免 $15 制卡费，并享一次免费补卡。常规补卡费 $35。","value":"按订阅","id":"metal"},
      {"title":"提前发薪与合资格入金","sub":"工资可提前到账","detail":"加成所需入金包括 PPD 类 ACH 直存和指定 X 创作者收入。普通转账不一定满足条件。","value":"最多 2 天","id":"deposit"},
      {"title":"余额利息","sub":"基础 4.00%，按日复利","detail":"近 34 天合资格入金满 $1,000，或新版 Premium、Super、Ultra 及旧版 Premium+，合计前 $150,000 可享 6%。利率可变，纽约州居民不适用。","value":"最高 6% APY","id":"interest"},
      {"title":"转账与提现","sub":"X 内即时收付款免费","detail":"即时转出至外部账户收 1.75%，最低 $0.25。美国境内电汇按订阅等级享每年两次或不限次减免，详见官方费用表。","value":"按渠道","id":"transfer"}
    ],
    covers: [
      {"title":"Visa 未授权交易保障","detail":"符合 Visa 政策的未授权交易可免担责。遗失时先锁卡，已入账的异常扣款可在 App 的交易记录里申请争议处理。","value":"有条件","id":"cover-unauthorized"},
      {"title":"虚拟卡与实体卡","detail":"两张卡共用账户，卡号独立，可分别管理。可临时锁卡或解锁，实体卡不印完整卡号。","value":"独立管理","id":"cover-virtual"}
    ],
    sources: [
      ["返现与商户限制","https://money.x.com/en/i/cashback-rewards-terms"],
      ["订阅、利息与手续费","https://money.x.com/en/i/faq"]
    ]
  },
  {
    key: "spruce",
    name: "Spruce",
    short: "Spruce",
    bank: "Spruce · Debit",
    type: "debit",
    fee: "无",
    foreign: "无",
    plan: "Spruce Rewards",
    basis: "Spruce Rewards 目前暂停",
    note: "",
    rewards: [
      ["—","消费奖励暂不可用","官方披露 Spruce Rewards 目前不可用。消费凑整只转入自己的储蓄账户。",""]
    ],
    credits: [],
    perks: [
      {"title":"工资提前直存","sub":"取决于支付指令时间","detail":"付款方提前提交指令时，工资可早于原发薪日到账。","value":"最多 2 天","id":"deposit"},
      {"title":"联邦退税提前到账","sub":"仅限联邦退税","detail":"收到 IRS 的付款指令后可能提前入账，IRS 审理退税的时间不变。","value":"最多 5 天","id":"refund"},
      {"title":"Allpoint 取现","sub":"指定 ATM 免费","detail":"网外 ATM 每次收 $3，机主可能另收费。","value":"网内免费","id":"atm"},
      {"title":"消费凑整与自动储蓄","sub":"可自行启用","detail":"将每笔借记卡消费补足整美元的差额转入 Extra Saving，也可设置自动转存。","value":"可选","id":"round"},
      {"title":"储蓄利息","sub":"限 Savings 账户，利率可变","detail":"2025 年 7 月 17 日前开户的用户可能需要先在 App 或官网启用计息。","value":"3.50% APY","id":"interest"},
      {"title":"手机存支票","sub":"账户资格限制","detail":"开户满 30 天且过去一年存入至少 $200 后方可使用。","value":"按资格","id":"cheque"},
      {"title":"免费查看信用分","sub":"独立服务","detail":"显示基于 Experian 数据的 FICO Score 8 及影响因素，贷款机构可能采用其他评分。","value":"免费","id":"score"}
    ],
    covers: [
      {"title":"Mastercard 未授权交易保障","detail":"需妥善保管卡片，发现遗失或被盗及时通知。符合条件的 Mastercard 网络交易可免担责。","value":"有条件","id":"cover-unauthorized"},
      {"title":"冻结卡片与挂失","detail":"App 可冻结或解冻借记卡，另有全天候欺诈及遗失卡片支持。","value":"全天候","id":"cover-lock"}
    ],
    sources: [
      ["产品权益","https://www.sprucemoney.com/"],
      ["奖励与资格披露","https://www.sprucemoney.com/legal/"],
      ["收费表","https://www.sprucemoney.com/fees/"],
      ["账户与保障协议","https://www.sprucemoney.com/legal/spending-account-agreement/"],
      ["移动应用","https://www.sprucemoney.com/mobile-banking-app/"]
    ]
  },
  {
    key: "walmart",
    name: "Walmart MoneyCard",
    short: "MoneyCard",
    bank: "Walmart · Green Dot Bank",
    type: "debit",
    fee: "$5.94，可免",
    foreign: "3%",
    plan: "Walmart MoneyCard Cash Back",
    basis: "每奖励年合计最多 $75",
    note: "",
    rewards: [
      ["3%","Walmart 线上非杂货消费","适用 Walmart.com 或 Walmart App 内完成付款的合资格非杂货订单。线上订购、门店付款按 1%。",""],
      ["2%","Walmart 品牌加油站","限 Walmart 品牌油站的合资格消费。",""],
      ["1%","美国 Walmart 门店、杂货配送及自提","含官网和 App 下单的杂货配送或自提。礼卡、取现、转账和店内其他商家等不计。退货会扣回奖励。",""]
    ],
    credits: [
      {"id":"cashback","title":"年度返现兑换","sub":"按实际到账填写","period":"年","detail":"按实际兑换到账记录，奖励年度上限和可领取时间见右侧条款。","optional":true}
    ],
    perks: [
      {"title":"年度返现兑换","sub":"三个档位共用年度上限","detail":"按 12 个账单周期累计。奖励年结束后在官网或 App 一次兑完，逾一年未兑失效。须符合账户状态要求。","value":"最高 $75","id":"rewards"},
      {"title":"月费减免","sub":"上个账单月合资格直存满 $500","detail":"满足条件可免本期月费。普通转账或现金存入请先核对资格。","value":"每月 $5.94","id":"fee"},
      {"title":"提前直存","sub":"工资与政府福利","detail":"工资最多提前 2 天，政府福利最多提前 4 天，具体时间取决于付款方。","value":"最多 4 天","id":"deposit"},
      {"title":"门店现金存取","sub":"Walmart 指定柜台","detail":"用 MoneyCard App 在收银台存现金免手续费。MoneyCenter 或客服柜台取款免费，普通 ATM 取款每次 $2.50，机主可能另收费。","value":"指定渠道免费","id":"cash"},
      {"title":"储蓄利息","sub":"年化收益率可变","detail":"按各储蓄账户合计日均余额前 $1,000 计息，每年开户周年结算。主账户需正常且余额为正。","value":"2.00% APY","id":"interest"},
      {"title":"移动支付与账单","sub":"Walmart Pay、Google Pay","detail":"可绑定移动钱包。App 另支持支付账单、存入合资格支票，部分服务另计费用。","value":"可选","id":"wallet"}
    ],
    covers: [
      {"title":"透支保护","detail":"需激活芯片卡、持续合资格直存并主动开通，仅限获批的借记卡消费。首次透支后 24 小时内补至非负可免手续费，之后符合条件的透支每笔收 $15。","value":"最高 $300","id":"cover-overdraft"},
      {"title":"未授权交易保障","detail":"妥善保管卡片和密码，发现遗失或盗刷立即报告。符合 Visa 或 Mastercard 对应网络条款的未授权消费可免担责。","value":"按卡组织","id":"cover-unauthorized"},
      {"title":"锁卡与提醒","detail":"可在 App 暂停新消费并设置余额、大额交易和直存提醒。锁卡期间月费和已授权交易仍可能入账。","value":"App 内","id":"cover-lock"}
    ],
    sources: [
      ["MoneyCard 权益","https://www.walmartmoneycard.com/"],
      ["存款协议与费率","https://www.walmartmoneycard.com/content/dam/moneycard/docs/moneycard-deposit-account-agreement.pdf"],
      ["返现条款 §16","https://www.walmartmoneycard.com/content/dam/moneycard/docs/moneycard-deposit-account-agreement.pdf#page=32"],
      ["透支保护","https://www.walmartmoneycard.com/overdraft-protection"]
    ]
  },
  {
    key: "onepay",
    name: "OnePay",
    short: "OnePay",
    bank: "OnePay · Debit",
    type: "debit",
    fee: "无",
    foreign: "无",
    plan: "OnePay Rewards",
    basis: "按 OnePay Debit 规则，奖励以积分发放",
    note: "",
    rewards: [
      ["3%","Walmart、加油、餐饮三选一","每月在 App 选一次，选择当日起生效。前 $150 每美元获 3 点，共 450 点。超过后，同类别每 $10 获 1 点。",""],
      ["1 点","Walmart 使用 OnePay Wallet 付款","通常每 $10 获 1 点，使用 OnePay 借记卡时可能与该卡其他优惠重复，按活动实际结算。",""],
      ["$1/加仑","周三指定油站加油","2027/01/15 前的周三按太平洋时间计算。先激活指定加油活动，按各站限额结算，取代原活动单价。新泽西州和威斯康星州除外。",""]
    ],
    credits: [
      {"id":"cashback","title":"实际兑换金额","sub":"按实际到账填写","period":"月","detail":"仅填已到账的金额。未结算的奖励、奖励上限和普通消费不计入。","optional":true}
    ],
    perks: [
      {"title":"每月选择返现类别","sub":"本月选定后不可更改","detail":"未选时没有当月类别奖励，下月需重新选择。3% 档每月最高折合 $4.50。","value":"每月重选","id":"choice"},
      {"title":"钱包与额外优惠","sub":"OnePay Wallet、Boosts","detail":"Walmart 结账可选 OnePay Wallet。额外优惠可能需单独激活。银行账户用户至少 25 点可兑换现金。","value":"按活动","id":"wallet"},
      {"title":"Walmart 存取现金","sub":"借记卡或 App 条码","detail":"美国 Walmart 指定柜台可免费存取现金。取现每笔最高 $999，每日最高 $3,000，门店可另设限制。","value":"指定柜台免费","id":"walmart"},
      {"title":"Allpoint 取现","sub":"美国境内网点","detail":"每日 ATM 取现总额上限 $500。网外每次收 $3，设备方可能另收费。","value":"网内免费","id":"atm"},
      {"title":"提前发薪与直存权益","sub":"合资格工资及部分平台收入","detail":"工资通常最多提前 2 天。月直存达到 $500 可解锁手机存支票、预支等资格，预支另收费。","value":"按资格","id":"deposit"},
      {"title":"储蓄利息","sub":"限储蓄分区，利率可变","detail":"Savings 和 Pay Autosave 按日计息、每月入账。Checking 消费余额不计息。","value":"3.35% APY","id":"interest"}
    ],
    covers: [
      {"title":"储蓄自动补足","detail":"开启 Savings Backup 后，合资格扣款遇到活期余额不足会先从主储蓄余额自动补足，再考虑透支保护。","value":"可选","id":"cover-funding"},
      {"title":"免手续费透支","detail":"年满 18 岁且月直存至少 $500 可获资格。个人上限与单笔审批以 App 为准。OnePay Advance 另有费用。","value":"最高 $200","id":"cover-overdraft"},
      {"title":"Mastercard 未授权交易保障","detail":"妥善保管卡片并及时报告遗失或盗刷，符合借记卡协议的未授权消费可免担责。","value":"有条件","id":"cover-unauthorized"}
    ],
    sources: [
      ["奖励规则","https://www.onepay.com/help-center/articles/rewards-earning-rewards-earning-onepay-rewards"],
      ["周三加油","https://www.onepay.com/get-gaspromo2026"],
      ["费率与利息","https://www.onepay.com/legal/account-rates-fees"],
      ["存款与保障协议","https://www.onepay.com/legal/ccb-deposit-account-agreement"],
      ["借记账户","https://www.onepay.com/banking"],
      ["现金存款","https://www.onepay.com/help-center/articles/depositing-cash"],
      ["取现","https://www.onepay.com/help-center/articles/getting-cash"],
      ["直存","https://www.onepay.com/help-center/articles/direct-deposit"],
      ["透支保护","https://www.onepay.com/help-center/articles/savings-backup-and-overdraft-protection"],
      ["钱包","https://www.onepay.com/help-center/articles/about-onepay-wallet"]
    ]
  },
  businessSapphire
];
