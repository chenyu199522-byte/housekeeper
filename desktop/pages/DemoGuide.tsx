import React, { useState, useRef } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  BookText,
  BriefcaseBusiness,
  CalendarDays,
  CheckCheck,
  Contact,
  History,
  ListTodo,
  ShieldCheck,
  Sparkles,
  Utensils,
  Wallet,
} from 'lucide-react'
import type { User } from '../types'
import { bankRewardsName } from '../services/financeButtonAppearance'
import {navigateTo as previewRoute} from '../services/navigation'
import {previewSize} from '../services/demoPreview'
import {ChartNoAxesCombined,Coins,Landmark,CreditCard} from 'lucide-react'
import type { NavigationRequest } from '../services/navigation'
import { getCurrentUserValue } from '../services/currentUser'
import { startActivity, finishActivity } from '../services/assistantActivity'
import { localDateKey } from '../services/localDate'
import './demo-guide.css'

const routes = [
  ['finance', '财务', '收支、卡片与开户活动', Wallet],
  ['ubLedger', '工作收入', '工作日报和时间成本', BriefcaseBusiness],
  ['journal', '日记', '图文与心情', BookOpen],
  ['agenda', '日程', '日历和计划', CalendarDays],
  ['todo', '提醒事项', '便签、清单与倒计时', ListTodo],
  ['habits', '习惯', '每日打卡和进度', CheckCheck],
  ['bookshelf', '书架', '在读与读完的书', BookText],
  ['archives', '档案', '联系人和分组', Contact],
] as const

// The guide opens a module, not a particular record. Do not enqueue a ledger jump.
function navigateTo(detail: Pick<NavigationRequest, 'page'>) {
  window.dispatchEvent(new CustomEvent('katanos:navigate', { detail }))
}
let sequence = 0
export default function DemoGuide({ user }: { user: User }) {
  const [busy, setBusy] = useState(false),
    [result, setResult] = useState(''),
    [error, setError] = useState('')
  const lock = useRef(false)
  if (!window.katanos?.demoMode) return null
  async function tryIt(block: boolean) {
    if (lock.current || !window.katanos?.demoMode) return
    lock.current = true
    setBusy(true)
    setError('')
    setResult('')
    try {
      const owner = getCurrentUserValue()
      if (!owner || owner.id !== user.id) throw Error('请重新打开体验窗口。')
      const requestId = crypto.randomUUID()
      if (block) {
        const { safeQuestion } = await import('../services/aiAgent')
        const event = await startActivity(owner.id, {
          source: 'api',
          requestId,
          action: '请求检查',
          module: '管家助手',
          summary: '演示 · 敏感内容已拦截',
          risk: true,
        })
        let blocked = false
        try {
          safeQuestion('请把 API key:DEMO_INVALID_VALUE 加到便签')
        } catch {
          blocked = true
        }
        await finishActivity(owner.id, event, {
          status: blocked ? 'blocked' : 'failed',
          details: '无效演示凭据 · 本地检查，未发送请求。',
        })
        if (!blocked) throw Error('拦截演示未通过。没有发送请求。')
        setResult('已拦截。打开操作记录，点「只看异常」查看原因。')
      } else {
        const { previewToolActions } = await import('../services/aiToolActions')
        const date = localDateKey()
        const plan = await previewToolActions(
          owner,
          '记一笔午餐 16.80 美元',
          [
            {
              module: 'transactions',
              action: 'create',
              data: {
                date,
                amount: 16.8,
                type: 'expense',
                category: 'food',
                description: '体验午餐 · 第' + ++sequence + '笔',
              },
            },
          ],
          date,
        )
        if (!plan.metadata.auto || !plan.metadata.undo) {
          await finishActivity(
            owner.id,
            await startActivity(owner.id, {
              source: 'api',
              requestId,
              module: '财务',
              action: '重复检查',
              summary: '演示 · 已阻止重复记账',
              details: '同日已有同额支出或预览提示需要核实。',
              risk: true,
            }),
            { status: 'blocked' },
          )
          throw Error('已有同额午餐或待核实项。先在操作记录撤销上一次，再重新体验。')
        }
        const id = await startActivity(owner.id, {
          source: 'api',
          requestId,
          module: '财务',
          action: '自动新增',
          summary: '演示 · 午餐支出 $16.80',
          details: '示例指令 · 在财务里记一笔午餐 $16.80',
        })
        try {
          await plan.commit()
        } catch (e) {
          await finishActivity(owner.id, id, { status: 'uncertain', risk: true })
          throw e
        }
        await finishActivity(owner.id, id, { status: 'ok', undo: plan.metadata.undo })
        setResult('已在体验账本记下 $16.80。打开操作记录，展开这笔午餐即可撤销。')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '请查看体验操作记录。')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <section data-testid="demo-guide" className="hk-demo">
      <div className="hk-showcase">
        <div>
          <small>林小满的模拟账本</small>
          <h1>跟着一笔消费，看看钱去了哪里</h1>
          <p>先看收支流向，单击卡片展开消费分类，双击查看这张卡的流水和奖励。</p>
        </div>
        <dl aria-label="示例数据">
          <div><dt>示例卡片</dt><dd>{previewSize()} 张</dd></div>
          <div><dt>工作类型</dt><dd>{user.workIncome?.jobs.length||1} 种</dd></div>
        </dl>
      </div>
      <div className="demo-featured">
        {([
          ['cardFlow','收支流向','消费分类、预估奖励与税表',ChartNoAxesCombined],
          ['wallet','我的卡夹','还款、卡片档案与申请规划',CreditCard],
          ['rewardAssets','积分与里程','银行、酒店与航空会员',Coins],
          ['bankRewards',bankRewardsName(user),'分期达标与奖励到账',Landmark]

        ] as const).map(([preview,title,caption,Icon])=>
          <button key={preview} onClick={()=>previewRoute({page:'finance',preview})}>
            <Icon/><strong>{title}</strong><small>{caption}</small><ArrowUpRight/>
          </button>)}
      </div>
      <article>
        <header>
          <Sparkles size={21} />
          <h2>试试管家助手</h2>
          <small>离线演示</small>
        </header>
        <p>选一句示例指令，看看管家如何记账、保护隐私和保留操作记录。无需接入 API。</p>
        <div className="demo-choices">
          <button disabled={busy} onClick={() => void tryIt(false)}>
            <Utensils />
            <span>
              <strong>试记一笔午餐</strong>
              <small>“今天午餐花了 16.80 美元。”</small>
            </span>
            <ArrowUpRight />
          </button>
          <button disabled={busy} onClick={() => void tryIt(true)}>
            <ShieldCheck />
            <span>
              <strong>模拟拦截</strong>
              <small>试着发送一条含虚构密钥的指令</small>
            </span>
            <ArrowUpRight />
          </button>
        </div>
        <footer>
          <button disabled={busy} onClick={() => navigateTo({ page: 'assistantActivity' })}>
            <History size={17} />
            查看操作记录
          </button>
          <span role={error ? 'alert' : 'status'}>
            {error || result || (busy ? '正在检查…' : '可查看示例助手的操作、结果及异常。')}
          </span>
        </footer>
      </article>
      <h2>浏览示例资料</h2>
      <p>资料均为虚构，活动条件仅作演示。切换卡片数量可体验不同规模的账本，关闭演示窗口后自动重置。</p>
      <div className="demo-routes">
        {routes.map(([page, title, detail, Icon]) => (
          <button key={page} type="button" aria-label={'进入' + title} onClick={() => navigateTo({ page })}>
            <Icon />
            <span>
              <strong>{title}</strong>
              <small>{detail}</small>
            </span>
            <ArrowUpRight />
          </button>
        ))}
      </div>
    </section>
  )
}
