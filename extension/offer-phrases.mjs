// Closed set of complete issuer sentences. Never translate a prefix when an
// extra qualification, exception, or second reward follows it. Preserve all
// factual tokens in source order, including "+" and thousands separators.
const amount = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?`;
const money = String.raw`(\$${amount})`;
const spend = String.raw`Spend ${money} or more, earn ${money} back`;
const rate = String.raw`Earn (${amount}%) back on`;
const total = String.raw`, up to a total of ${money}`;
const pointCount = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`;
const rules = [
  [spend, '消费满 $1，返 $2'],
  [spend + String.raw`, up to (\d+) times \(total of ${money}\)`, '消费满 $1，返 $2，最多 $3 次（合计 $4）'],
  [spend + ' at select locations in the US and Canada', '在美国和加拿大指定门店消费满 $1，返 $2'],
  [rate + ' purchases', '消费返 $1'],
  [rate + ' purchases' + total, '消费返 $1，合计最高 $2'],
  [rate + ' a single purchase' + total, '单笔消费返 $1，合计最高 $2'],
  [rate + ' qualifying concessions purchases, up to ' + money + ' per calendar year', '符合条件的卖品消费返 $1，每自然年最高 $2'],
  [rate + ' qualifying food and beverage purchases' + total, '符合条件的餐饮消费返 $1，合计最高 $2'],
  [String.raw`Earn \+${pointCount} Membership Rewards®? points per eligible dollar spent, up to ${pointCount} (?:points|pts)`, '符合条件的消费每美元额外获得 +$1 会员奖励积分，最多 $2 积分'],
  ['Spend ' + money + ' or more, earn ' + pointCount + ' Membership Rewards®? points', '消费满 $1，获得 $2 会员奖励积分'],
  [String.raw`Expires:? (\d{1,2}/\d{1,2}/(?:\d{4}|\d{2}))`, '有效期至 $1'],
  ['Added to Card', '已添加至卡片'],
].map(([pattern,zh])=>[new RegExp('^'+pattern+'[.]?$','i'),zh]);

export function translatePhrase(line){
  if(typeof line!=='string'||line.length>800||/[\r\n]/.test(line))return;
  const raw=line.trim().replace(/[ \t\u00a0]+/g,' ');
  for(const [pattern,zh] of rules){
    if(pattern.test(raw))return raw.replace(pattern,zh);
  }
}
