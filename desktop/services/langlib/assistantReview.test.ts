import {expect,it} from 'vitest'
import {assistantReview} from './assistantReview'
it('translates local previews and receipts without modifying the actual record or name',()=>{
 const preview=['我的卡夹 · 新增信用卡','工作','未指定开卡日期','权益产品 Chase Sapphire Reserve® for Business','显示在「我的卡夹」的信用卡分组。首次指定这张卡记消费时再开通记账。'].join('\n')
 expect(assistantReview(preview,'zh')).toEqual(preview)
 const en=assistantReview(preview,'en')
 expect(en.split('\n')[1]).toBe('工作')
 expect(en.replace('工作','')).not.toMatch(/[一-龥]/)
 expect(assistantReview('说明 工作','en')).toBe('Description  工作')
 expect(assistantReview('已添加并核对 工作 · 信用卡。','en')).toBe('Added and verified 工作 · Credit card')
})
it('keeps expense amounts and distinguishes real bank links from new local ledgers',()=>{
 const s=['待确认 · 共 1 项','1. 已记收支 · 新增','首次用这张卡记账，保留原卡资料，期初金额待补。','类型 支出','金额 25.50 USD','类别 食品及杂货（food）','标签 餐饮','日期 2026-12-20','说明 Sample Diner','付款卡 Reserve · 信用卡','账本变动（USD） · 收入 0.00 · 支出 25.50','请核对 · 「Reserve」随本次消费启用信用卡手动账本，期初金额待补。保留原卡资料，不自动关联银行。','新增支出 · Sample Diner · 金额 25.50 USD','已核对保存回执 · 写入 1 项。'].join('\n')
 const text=assistantReview(s,'en')
 expect(text).not.toMatch(/[一-龥]/)
 expect(text).toContain('No bank connection')
 expect(text.match(/\d+\.\d+/g)).toEqual(s.match(/\d+\.\d+/g))
})