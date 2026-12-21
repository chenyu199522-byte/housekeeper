/** Stable, public asset IDs. Values describe placement; they never reference a local file. */
export const financeArtworkSlots: Record<string, string> = {
  'card.lion-red': '大通借记卡', 'card.lion-blue': '大通信用卡',
  'card.lion-purple': 'Apple Cash', 'card.lion-gold': 'Apple Card',
  'card.lion-silver': 'X Money', 'card.lion-black': 'Uber Pro Card',
  'card.issuer-citi': '花旗借记卡', 'card.issuer-current': 'Current 借记卡',
  'card.issuer-paypal': 'PayPal 借记卡', 'card.issuer-pnc': 'PNC 借记卡',
  'card.issuer-spruce': 'Spruce 借记卡', 'card.issuer-varo': 'Varo 借记卡',
  'card.issuer-venmo': 'Venmo 借记卡', 'card.issuer-onepay': 'OnePay 借记卡',
  'card.issuer-walmart': 'Walmart MoneyCard', 'card.issuer-usbank': '美国合众借记卡',
  'card.amex': '运通金卡', 'card.sapphire': '大通蓝宝石卡',
  'bank.apple': 'Apple 标识', 'bank.bankofamerica': '美国银行标识', 'bank.chase': '大通银行标识',
  'bank.current': 'Current 标识', 'bank.spruce': 'Spruce 标识', 'bank.uber': 'Uber 标识',
  'bank.usbank': '美国合众银行标识', 'bank.varo': 'Varo 标识', 'bank.wellsfargo': '富国银行标识',
  'bank.x': 'X Money 标识', 'bank.paypal': 'PayPal 标识', 'bank.venmo': 'Venmo 标识',
  'bank.onepay': 'OnePay 标识', 'bank.walmartcard': 'Walmart MoneyCard 标识',
  'bank.pnc': 'PNC 标识', 'bank.citi': '花旗标识', 'bank.amex': '美国运通标识',
  'bank.ally': 'Ally 标识', 'bank.fifththird': 'Fifth Third 标识', 'bank.bank': '其他银行标识',
  'subscription.apple': 'Apple 订阅', 'subscription.openai': 'OpenAI 订阅',
  'subscription.tesla': 'Tesla 订阅', 'subscription.home': '住房订阅', 'subscription.insurance': '保险订阅',
  'expense.burger': '汉堡', 'expense.car': '车辆服务', 'expense.charge': '充电',
  'expense.coffee': '咖啡', 'expense.dining': '餐饮', 'expense.grocery': '食品杂货',
  'expense.paper': '生活日用', 'expense.shopping': '购物', 'expense.soap': '个人护理',
  'expense.ticket': '休闲娱乐', 'expense.wash': '洗车',
  'expense.apple': 'Apple 支出', 'expense.openai': 'OpenAI 支出', 'expense.tesla': 'Tesla 支出',
  'expense.government': '政府行政', 'expense.electronics': '电子产品', 'expense.platform': '平台消费',
  'expense.digital': '数字服务', 'expense.drinks': '饮品', 'expense.food': '餐饮及食品',
  'expense.home': '住房', 'expense.electric': '充电及电费', 'expense.fuel': '燃油',
  'expense.parking': '停车', 'expense.transport': '交通运输', 'expense.insurance': '保险',
  'expense.health': '医疗健康', 'expense.entertainment': '娱乐', 'expense.education': '教育',
  'expense.travel': '旅行', 'expense.phone': '通讯', 'expense.utilities': '公用事业',
  'expense.fees': '税费', 'expense.other': '其他支出',
  'income.work': '工作收入', 'income.uber': 'Uber 平台收入', 'income.bank': '银行活动收益',
  'income.personal': '个人收入', 'income.interest': '利息', 'income.cashback': '返现',
  'income.investment': '投资收益', 'income.income': '其他收入',
};

const sharedArtwork: Readonly<Record<string, string>> = {
  'bank.apple':'subscription.apple', 'income.uber':'bank.uber',
  'expense.apple':'subscription.apple', 'expense.openai':'subscription.openai',
  'expense.tesla':'subscription.tesla', 'subscription.home':'expense.home',
  'subscription.insurance':'expense.insurance', 'expense.food':'expense.dining',
  'expense.electric':'expense.charge', 'expense.transport':'expense.car',
  'expense.parking':'expense.car', 'expense.fuel':'expense.car', 'expense.entertainment':'expense.ticket',
};

export function resolveFinanceArtwork(set: Readonly<Record<string, string>>, slot?: string) {
  if (!slot || !Object.hasOwn(financeArtworkSlots, slot)) return;
  return set[slot] || (sharedArtwork[slot] ? set[sharedArtwork[slot]] : undefined);
}
