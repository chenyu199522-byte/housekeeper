import React from "react";
import {FinanceArtwork} from './FinanceArtwork';
import {Bot,UserRound,Coins,Gift,TrendingUp,Percent} from "lucide-react";
import { Landmark, Utensils, ShoppingBag, House, Zap, ShieldCheck, HeartPulse, Gamepad2, GraduationCap, Plane, Smartphone, CircleEllipsis, Car, Receipt, Fuel, Droplets, ParkingCircle, Building2, Monitor, Globe, Wine, Store } from "lucide-react";

const tones = {
  red: ["#ae1234", "#571526", "#ff4158"], blue: ["#155ba6", "#173958", "#58acff"],
  purple: ["#6930af", "#38204f", "#bd82ff"], teal: ["#087f6c", "#15483f", "#36e1b5"],
  amber: ["#995125", "#57301d", "#ffa853"], silver: ["#939ba9", "#424853", "#eef2fa"],
  gold: ["#a17619", "#58401a", "#ffcf62"], navy: ["#21447f", "#182b4b", "#7eabff"],
  cyan: ["#087b96", "#17404e", "#62ddf2"], emerald: ["#237544", "#1b3c2a", "#7de4a1"],
  indigo: ["#484eb2", "#292c58", "#aaaaff"], wine: ["#982d57", "#492238", "#fa8cb6"],
  bronze: ["#86613b", "#413021", "#e7bd83"],
  pink: ["#ad236d", "#51213e", "#ff73bb"], dark: ["#373748", "#202029", "#b5b5d1"],
};
type Tone = keyof typeof tones;
type Mark = { key: string; tone: Tone; slot?: string; icon?: typeof Landmark; lightPlate?: boolean };
export function financeCardStyle(mark: Mark): React.CSSProperties {
  const [color, middle, accent] = tones[mark.tone];
  return { "--finance-card-color":color,"--finance-card-middle":middle,"--finance-card-accent":accent } as React.CSSProperties;
}
export function bankMark(name: string): Mark {
  const rules: [RegExp, string, Tone][] = [
    [/apple|苹果/i,"apple","gold"],
    [/\bchase\b|大通/i,"chase","blue"],
    [/wells\s*fargo|富国/i,"wellsfargo","red"],
    [/\bu[.\s]*s[.\s-]*bank\b|美国合众/i,"usbank","navy"],
    [/\bvaro\b/i,"varo","purple"],
    [/\bcurrent\b/i,"current","pink"],
    [/\bspruce\b/i,"spruce","teal"],
    [/\bpay\s*pal\b|贝宝/i,"paypal","blue"],
    [/\bvenmo\b/i,"venmo","cyan"],
    [/\bone[\s-]*pay\b/i,"onepay","cyan"],
    [/\bwalmart\s*(?:money\s*)?card\b|\bwmc\b|沃尔玛(?:借记卡|资金卡)/i,"walmartcard","silver"],
    [/\bpnc\b/i,"pnc","amber"],
    [/\bciti(?:bank)?\b|花旗/i,"citi","blue"],
    [/\buber\b/i,"uber","dark"],
    [/\bx\s*money\b|^x$/i,"x","silver"],
    [/bank\s*of\s*america|美国银行|美银/i,"bankofamerica","red"],
  ];
  for (const [pattern,key,tone] of rules)
    if (pattern.test(name)) return {key,tone,slot:'bank.'+key,icon:key==='uber'?Car:Landmark};
  // Additional logos do not change the original bank key or card-matching rules.
  const slot = /\b(?:american\s*express|amex)\b|运通/i.test(name) ? 'bank.amex'
    : /\bally\b/i.test(name) ? 'bank.ally'
    : /\bfifth\s*third\b|\b5\/3\s+bank\b/i.test(name) ? 'bank.fifththird' : 'bank.bank';
  return {key:"bank",tone:"blue",slot,icon:Landmark};
}
export function incomeMark(role?: string): Mark {
  const mark = incomeStyle(role);
  return {...mark,slot:role==='bank_reward'?'income.bank':'income.'+mark.key};
}
function incomeStyle(role?: string): Mark {
  if (role === "uber") return bankMark("Uber");
  if (role === "bank_rewards") return {key:"bank",tone:"blue",icon:Landmark};
  if (role === "personal") return {key:"personal",tone:"teal",icon:UserRound};
  if (role === "interest") return {key:"interest",tone:"gold",icon:Percent};
  if (role === "cashback") return {key:"cashback",tone:"purple",icon:Gift};
  if (role === "investment") return {key:"investment",tone:"emerald",icon:TrendingUp};
  return {key:"income",tone:"teal",icon:Coins};
}
export function expenseMark(name: string): Mark {
  const mark = expenseStyle(name);
  return {...mark,slot:'expense.'+mark.key};
}
function expenseStyle(name: string): Mark {
  if (/apple|苹果|icloud/i.test(name)) return {key:"apple",tone:"silver",icon:Monitor};
  if (/gpt|openai/i.test(name)) return {key:"openai",tone:"teal",icon:Bot};
  if (/tesla|特斯拉|\bfsd\b|^(?:自动驾驶订阅|车贷|延长保修|挡风玻璃保险)$/i.test(name)) return {key:"tesla",tone:"red",icon:Car};
  const rules: [RegExp,string,Tone,typeof Landmark][] = [
    [/政府|行政|government|administration/i,"government","bronze",Building2],
    [/电子产品|数码产品|electronics/i,"electronics","cyan",Monitor],
    [/平台消费|platform/i,"platform","indigo",Store],
    [/数字服务|digital|软件|software/i,"digital","indigo",Globe],
    [/酒|饮品|饮料|beverage|alcohol/i,"drinks","wine",Wine],
    [/餐|食品|杂货|food|dining|grocery/i,"food","amber",Utensils],
    [/房租|房贷|住房|rent|mortgage/i,"home","amber",House],
    [/充电|电费|energy-electric|electric/i,"electric","teal",Zap],
    [/加油|油费|energy-gas|fuel/i,"fuel","amber",Fuel],
    [/洗车|car.wash/i,"wash","cyan",Droplets],
    [/停车|parking/i,"parking","navy",ParkingCircle],
    [/轮胎|\b(?:tires?|tyres?)\b|车辆|交通|运输|路桥|过桥|transport|toll|car/i,"transport","blue",Car],
    [/保险|保修|insurance/i,"insurance","navy",ShieldCheck],
    [/医疗|健康|药|medical|health/i,"health","pink",HeartPulse],
    [/娱乐|游戏|entertainment|game/i,"entertainment","purple",Gamepad2],
    [/教育|书|学|education|book/i,"education","emerald",GraduationCap],
    [/旅游|旅行|机票|travel/i,"travel","teal",Plane],
    [/通讯|电话|网络|phone|internet/i,"phone","blue",Smartphone],
    [/购物|服装|shopping/i,"shopping","pink",ShoppingBag],
    [/水|燃气|公用|utilities/i,"utilities","teal",Zap],
    [/税|手续费|tax|fee/i,"fees","bronze",Receipt],
  ];
  for (const [pattern,key,tone,icon] of rules) if(pattern.test(name)) return {key,tone,icon};
  return {key:"other",tone:"purple",icon:CircleEllipsis};
}
export function FinanceGlyph({slot, icon: Icon = Landmark}: Pick<Mark, "slot" | "icon">) {
  return <FinanceArtwork slot={slot}><Icon aria-hidden="true" size={22} strokeWidth={1.8}/></FinanceArtwork>;
}
export default function FinanceCardMark({mark}: {mark: Mark}) {
  const Icon=mark.icon || Landmark;
  return <span className={`finance-card-mark${mark.lightPlate ? " finance-card-mark-light" : ""}`} aria-hidden="true">
    <FinanceArtwork slot={mark.slot}><Icon aria-hidden="true" size={25} strokeWidth={1.8}/></FinanceArtwork>
  </span>;
}
