// Display groups only. A merchant can appear in several groups. They never
// determine eligibility, fulfillment channel, offer identity or reward value.
import type {CardOffer} from './cardOffers';
import {merchantLabel} from './merchant-names.mjs';

const coffeeEquipment=/咖啡(?:机|壶|磨|器具|设备|用具)|\b(?:coffee|espresso)\s*[- ]?(?:machines?|makers?|grinders?|brewers?|equipment)\b/i;
const pet=/宠物|猫砂|犬粮|狗粮|猫粮|宠粮|\bpets?\b|\b(?:cats?|dogs?)\s+food\b/i;
// A product family alone (jewelry, apparel, etc.) is insufficient to identify
// luxury brands. Use explicit descriptions or an exact catalog match.
const luxuryLabels=new Set([
  '亚历山大·王','奥古斯汀·巴德','巴卡拉','本·布里奇珠宝','CJ 查尔斯珠宝','杜嘉班纳','瑞士莱珀妮',
  '伦敦珠宝','麦卡金','玛珀利','保时捷设计','斯皮内利·基尔科林','范思哲',
]);

// Fixed menu order, independent of the current list sort or the bank's wording.
const rules:[string,RegExp][]=[
  ['餐饮',/餐饮|餐厅|餐馆|饭店|快餐|外卖|咖啡|酒吧|甜品店|茶饮店|奶茶店|面包店|\b(?:restaurants?|dining|cafes?|coffee|pizzerias?|eateries|bistros?|bars?|fast food|food delivery|takeout|baker(?:y|ies))\b/i],
  ['奢侈品',/奢侈|奢华|高奢|轻奢|\b(?:luxury|haute couture)\b/i],
  ['服装鞋包',/服装|时装|服饰|女装|男装|童装|鞋|箱包|手袋|背包|皮包|运动服|帽饰|帽子|球衣|睡衣|内衣|礼服|泳装|外套|羽绒服|\b(?:apparel|clothing|fashion|footwear|shoes?|handbags?|luggage|outerwear|dresses)\b/i],
  ['珠宝配饰',/珠宝|首饰|戒指|腕表|手表|钟表|配饰|饰品|眼镜|太阳镜|配镜|\b(?:jewel(?:ry|lery|ers?|lers?)|watches|watch|eyewear|sunglasses|accessories)\b/i],
  ['美妆个护',/美妆|美容|护肤|彩妆|美发|美甲|个护|身体护理|头发护理|口腔护理|香水|\b(?:beauty|cosmetics?|skincare|skin care|hair care|perfumes?|fragrances?|personal care)\b/i],
  ['食品百货',/食品|饮料|甜点|酒类|超市|便利店|杂货|百货|综合购物|综合零售|购物街|品牌商店|\b(?:grocer(?:y|ies|s)|supermarkets?|department stores?|beverages?|snacks?|foods?|retail)\b/i],
  ['鲜花礼品',/鲜花|花店|礼品|礼篮|礼盒|\b(?:flowers?|florists?|gifts?)\b/i],
  ['家居家电',/家居(?!服)|家具|家电|家纺|床垫|床品|毛毯|寝具|地毯|厨房|净水|饮具|庭院|窗帘|清洁用品|车棚|建材|\b(?:home|furniture|mattresses|appliances?|kitchen|bedding|household)\b/i],
  ['电子数码',/电子|数码|相机|打印设备|电脑|手机|音响|耳机|无线网络|电源|影音数字化|\b(?:electronics?|computers?|cameras?|headphones|wireless|smartphones?)\b/i],
  ['运动户外',/运动|户外|自行车|健身|高尔夫|篮球周边|橄榄球周边|摔角周边|体育用品|\b(?:sports|fitness|gym|outdoors?|golf|athletic|sporting goods)\b/i],
  ['旅行住宿',/酒店|住宿|度假|出行|之旅|旅游|旅行社|机票|航班|航空|铁路|列车|专车|租车|打车|\b(?:travel|hotels?|lodging|resorts?|airlines?|flights?|trains?|rideshare|car rental)\b/i],
  ['汽车加油',/汽车|卡车|轮胎|加油|汽油|充电站|\b(?:auto|automotive|gas|fuel|tires?|gasoline)\b/i],
  ['医疗健康',/健康|营养|医疗|保健|药房|药店|药品|睡眠|桑拿|隐形眼镜|恢复设备|\b(?:health|medical|wellness|pharmac(?:y|ies)|vitamins?|supplements?)\b/i],
  ['母婴',/母婴|婴儿|儿童|童装|玩具|\b(?:babies|baby|children|kids|toys?)\b/i],
  ['宠物',pet],
  ['文娱教育',/演出|音乐|票务|门票|赛事|场馆|教育|科教|图书|杂志|媒体|影视|订阅|娱乐|\b(?:entertainment|events?|concerts?|tickets?|streaming|books?|education|movies?|subscriptions?)\b/i],
  ['生活服务',/生活服务|搬家|储物|溯源|通信服务|家庭管理|印刷|法律|助手|人员搜索|遗产规划|软件|\b(?:services?|software|telecom|moving|storage|legal)\b/i],
];

function normalized(value?:string) {
  return (value||'').normalize('NFKD').replace(/\p{M}+/gu,'').trim();
}

export function merchantTypes(o:CardOffer):string[] {
  const label=merchantLabel(o.merchant?.trim()||o.title);
  // For an unknown merchant, use its own name and category, never offer terms:
  // exclusions can mention entirely unrelated merchants and purchase types.
  const text=normalized([label?.kind||o.merchant,label?'':o.merchantZh,o.category].join('\n'));
  const isPet=pet.test(text);
  const machine=coffeeEquipment.test(text);
  const groups:string[]=[];
  for(const [group,pattern] of rules){
    if(group==='餐饮'&&(machine||isPet))continue;
    if(group==='食品百货'&&isPet)continue;
    if(pattern.test(text)||(group==='家居家电'&&machine)||(group==='奢侈品'&&luxuryLabels.has(label?.zh))){
      groups.push(group);
    }
  }
  return groups.length?groups:['其他'];
}

export function merchantTypeOptions(offers:CardOffer[]):{name:string,count:number}[] {
  const counts=new Map<string,number>();
  for(const offer of offers)for(const name of merchantTypes(offer))counts.set(name,(counts.get(name)??0)+1);
  return [...rules.map(([name])=>name),'其他'].flatMap(name=>{
    const count=counts.get(name);
    return count?[{name,count}]:[];
  });
}
