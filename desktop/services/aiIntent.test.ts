import {expect, it} from 'vitest'
import {financialIntent} from './aiIntent'

it.each(['核对金羊毛里的活动', '银行活动加入「自助餐」', '在自助餐模块里登记一个活动', '财务 → 自助餐'])(
  'recognizes explicit signup references in %s', text => expect(financialIntent(text).signup).toBe(true),
)

it.each(['今天吃自助餐花了 25 美元', '记一笔自助餐，用大通卡支付', '自助餐优惠', '给午餐分类加入「自助餐」', '自助餐'])(
  'does not infer signup from %s', text => expect(financialIntent(text).signup).toBe(false),
)
