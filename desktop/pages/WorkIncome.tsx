import WheelInput from '../components/date/WheelInput';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { BriefcaseBusiness, ChevronLeft, ChevronRight, LayoutGrid, Plus, Settings2, Timer, TimerOff, LogIn, LogOut, ListChecks } from 'lucide-react'
import type { User } from '../types'
import { UB_EVENT } from '../services/ub-ledger/state'
import { FINANCE_EVENT } from '../services/financeCatalog'
import { localDateKey } from '../services/localDate'
import { shiftMonth } from '../services/ub-ledger/view'
import { peekNavigation, takeNavigation } from '../services/navigation'
import { WorkNavigation } from '../components/WorkNavigation'
import { getWork, platformRows, saveWork, type Posting } from '../services/workIncomeStore'
import { artFor, driverJob, money, platformId, platforms, type WorkEntry, type WorkJob } from '../services/workIncome'
import { useAIContext, type AIPage } from '../services/aiContext'
import UBLedger from './UBLedger'
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor'
import { workAppearancePage, type WorkLayoutView } from '../services/pageAppearance'
import { WorkPrompts, useWorkPrompt, JobButtons, WorkManager, type WorkAction } from '../components/work/WorkActions'
import WorkDashboard from '../components/work/WorkDashboard'
import { WorkSetup, WorkLibrary, newJob } from '../components/work/WorkSetup'
import WorkEditor, { newEntry } from '../components/work/WorkEditor'
import Art from '../components/work/Art'
import '../components/work/work-income.css'
import '../components/work/work-surfaces.css'

function WorkScope({ page }: { page: AIPage }) {
  useAIContext(page)
  return null
}
export default function WorkIncome({ user }: { user: User }) {
  return (
    <WorkPrompts key={user.id}>
      <WorkForProfile user={user} />
    </WorkPrompts>
  )
}
function WorkForProfile({ user }: { user: User }) {
  const ask = useWorkPrompt()
  const [managing, manage] = useState(false)
  const discard = (accept:string, proceed:()=>void)=>ask({
    kind:'discard', title:'放弃未保存的修改？', detail:'本次编辑的内容将丢失，已保存的记录不受影响。',
    cancel:'继续编辑', accept, proceed,
  })
  const [version, update] = useState(0)
  const uid = user.id
  const data = useMemo(() => getWork(uid), [uid, version])
  const { state, jobs, rows, profile, txs } = data
  const { origin } = useContext(WorkNavigation)
  const viaFinance = origin?.userId === uid
  const existing = jobs.find((j) => j.kind === 'driver')
  const initialTarget = peekNavigation('ubLedger')?.workEntryId
  const [id, select] = useState(() =>
    initialTarget ? state.entries.find(entry=>entry.id===initialTarget)?.jobId || 'all' :
    viaFinance || peekNavigation('ubLedger')?.dailyId || existing ? platformId : jobs.length ? 'all' : 'library',
  )
  const [month, setMonth] = useState(() => localDateKey().slice(0, 7))
  const [view, setView] = useState<WorkLayoutView>('main')
  const [setup, setSetup] = useState<WorkJob>()
  const [record, setRecord] = useState<WorkEntry>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false),
    dirty = useRef(false),
    last = useRef('all'),
    revision = useRef(state.revision)
  const job = jobs.find((j) => j.id === id) || (id === platformId ? driverJob() : undefined)
  const setDirty = React.useCallback((v: boolean) => {
    dirty.current = v
  }, [])
  const goto = (next: string, confirmed=false):void => {
    if (locked.current || next === id) return
    if (dirty.current && !confirmed) return discard('放弃并切换',()=>goto(next,true))
    manage(false)
    dirty.current = false
    if (next === 'library' && id !== 'library') last.current = id
    setView('main')
    select(next)
    setSetup(undefined)
    setRecord(undefined)
    fail('')
  }
  useEffect(() => {
    const changed = () => update((n) => n + 1)
    // Claim only work targets, before the embedded driver view consumes dailyId.
    const jump = (e?: CustomEvent) => {
      if (e?.detail?.page === 'ubLedger' && e.detail.dailyId) return goto(platformId)
      const entryId = peekNavigation('ubLedger')?.workEntryId
      if (!entryId) return
      takeNavigation('ubLedger')
      if (locked.current) return
      const entry = state.entries.find(row=>row.id===entryId)
      if (!entry) {
        window.dispatchEvent(new CustomEvent('katanos:notify',{detail:{title:'无法打开记录',message:'该工作记录已不存在，请重新搜索。',type:'error'}}))
        return
      }
      const open=()=>{
        dirty.current = false
        manage(false)
        setSetup(undefined)
        select(entry.jobId)
        setMonth(entry.date.slice(0,7))
        setView('main')
        revision.current = state.revision
        setRecord(entry)
        fail('')
      }
      if(dirty.current || setup || (record && record.id !== entryId)) discard('放弃并打开',open)
      else open()
    }
    jump()
    window.addEventListener(FINANCE_EVENT, changed)
    window.addEventListener(UB_EVENT, changed)
    window.addEventListener('katanos:navigate', jump, true)
    return () => {
      window.removeEventListener(FINANCE_EVENT, changed)
      window.removeEventListener(UB_EVENT, changed)
      window.removeEventListener('katanos:navigate', jump, true)
    }
  }, [id, state, setup, record])
  const configure = (target: WorkJob, confirmed=false):void => {
    if (dirty.current && !confirmed) return discard('放弃并设置',()=>configure(target,true))
    manage(false)
    dirty.current = false
    revision.current = state.revision
    fail('')
    setView('main')
    setSetup(target)
  }
  const edit = (entry: WorkEntry) => {
    revision.current = state.revision
    fail('')
    setRecord(entry)
  }
  const commit = async (action: Parameters<typeof saveWork>[2], posts?: Posting[]) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    fail('')
    try {
      const next = await saveWork(uid, revision.current, action, posts)
      revision.current = next.revision
      if ('removeJob' in action) {
        setSetup(undefined)
        if (action.removeJob === id || setup) {
          dirty.current=false
          setView('main')
          select('all')
        }
      } else if ('config' in action) {
        setSetup(undefined)
        if (!managing || (action.archived && action.id===id)) {
          select(action.archived ? 'all' : action.id)
          if (action.archived) setView('main')
        }
      } else if (!('unlink' in action)) {
        if ('date' in action) setMonth(action.date.slice(0, 7))
        setRecord(undefined)
      }
      update((n) => n + 1)
    } catch (e) {
      fail(e.message || '保存失败，请重试')
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const overview = useMemo(
    () => (id === 'all' && existing ? [...rows, ...platformRows(profile, txs, month)] : rows),
    [data, month, id],
  )
  const driver = id === platformId
  const enabled = useMemo(() => (job?.kind === 'driver' ? platforms(job) : []), [job?.config.platforms, driver])
  const mode = record ? 'record' : setup ? 'setup' : id
  const scope: AIPage = {
    id: uid,
    key: 'work:' + mode + ':' + month,
    revision: state.revision + version,
    label:
      record || setup || id === 'library'
        ? '工作收入 · 未附草稿'
        : '工作收入 · ' + month + (id === 'all' ? ' · 全部工作' : ' · 当前工作'),
    text: () => {
      if (record || setup || id === 'library') return ''
      const period = month
      const list = overview.filter((r) => r.date.startsWith(period) && (id === 'all' || r.jobId === id))
      const sum = (key: 'net' | 'cost' | 'gross') => money(list.reduce((s, r) => s + Math.round(r[key] * 100), 0))
      return list.length
        ? period + ' 工作汇总（美元） · 收入 ' + sum('gross') + '，成本 ' + sum('cost') + '，净收入 ' + sum('net')
        : ''
    },
  }
  const operate=(target:WorkJob,action:WorkAction)=>{
    const perform=()=>{
      if (locked.current) return
      // The exact revision the user saw guards the operation, including confirmation time.
      revision.current=setup ? revision.current : state.revision
      if(action==='remove')void commit({removeJob:target.id})
      else if(action==='stop')void commit({...target,config:{...target.config,clock:''}})
      else void commit({...target,archived:action==='archive'})
    }
    const name='「'+target.name+'」'
    const extra=setup?'未保存的设置将放弃。':''
    if(action==='restore') {
      if (setup) discard('恢复工作',perform)
      else perform()
    } else if(action==='remove'){
      ask({kind:'remove',title:'删除工作'+name+'？',cancel:'保留工作',accept:'确认删除',
        detail:'这份工作没有记录。删除后无法恢复它的设置。'+extra+(driver&&target.id===id&&dirty.current?'当前未保存的编辑也会丢失。':''),proceed:perform})
    } else if(action==='archive'){
      ask({kind:'archive',title:'归档工作'+name+'？',cancel:'暂不归档',accept:'确认归档',
        detail:'归档后，从工作栏隐藏。历史记录和财务关联保留，可在「管理工作」中恢复。'+extra,proceed:perform})
    } else {
      ask({kind:'stop',title:'取消本次上班打卡？',cancel:'继续计时',accept:'确认取消',
        detail:target.name+' · '+target.config.clock.replace('T',' ')+' 开始。取消后不会生成班次，已登记的工时不受影响。',proceed:perform})
    }
  }
  const activeSetup=setup&&jobs.find(j=>j.id===setup.id)
  if (setup)
    return (
      <WorkSetup
        initial={setup}
        editing={!!activeSetup}
        actions={activeSetup&&<JobButtons settings data={data} busy={busy} job={activeSetup} run={operate}/>}
        save={commit}
        busy={busy}
        error={error}
        back={() => {
          fail('')
          setSetup(undefined)
        }}
      />
    )
  if (id === 'library')
    return (
      <PageAppearanceEditor user={user} page="work.library">
        <WorkLibrary
          hasDriver={!!existing}
          back={jobs.length ? () => goto(last.current) : undefined}
          choose={(k) => configure(k === 'driver' && existing ? existing : newJob(k))}
        />
      </PageAppearanceEditor>
    )
  const manageButton=<button type="button" className="wk-manage" aria-haspopup="dialog" disabled={busy}
    onClick={()=>{fail('');manage(true)}}><ListChecks/>管理工作</button>
  const manager=managing&&<WorkManager data={data} active={id} busy={busy} edit={target=>configure(target)}
    close={()=>{manage(false);fail('')}} run={operate} error={error}/>
  const picker = (
    <div className="wi-switch" role="group" aria-label="选择工作">
      <button aria-pressed={id === 'all'} onClick={() => goto('all')}>
        <LayoutGrid />
        全部工作
      </button>
      {jobs
        .filter((j) => !j.archived || j.id === id)
        .map((j) => (
          <button key={j.id} title={j.name} aria-pressed={id === j.id} onClick={() => id !== j.id && goto(j.id)}>
            <Art type={artFor[j.kind]} size={24} />
            <span>{j.name}</span>
          </button>
        ))}
      {driver && (
        <>
          {manageButton}
          <button aria-label="接单设置" title="接单设置" onClick={() => configure(job!)}>
            <Settings2 />
          </button>
          <button aria-label="添加工作" title="添加工作" onClick={() => goto('library')}>
            <Plus />
          </button>
        </>
      )}
    </div>
  )
  if (driver)
    return (
      <><UBLedger
        user={user}
        workSwitcher={picker}
        allowedPlatforms={enabled}
        defaultPlatform={enabled[0]}
        onDraftChange={setDirty}
      />{manager}</>
    )
  const selected = record && jobs.find((j) => j.id === record.jobId)
  const now = localDateKey(),
    workDay = now.startsWith(month) ? now : month + '-01'
  const clock = job?.kind === 'hourly' && job.config.clock
  function punch() {
    const t = new Date(),
      day = localDateKey(t),
      at = t.toTimeString().slice(0, 5)
    if (!clock) {
      revision.current = state.revision
      void commit({ ...job!, config: { ...job!.config, clock: day + 'T' + at } })
      return
    }
    const elapsed = Date.parse(day + 'T' + at + 'Z') - Date.parse(clock + 'Z')
    if (elapsed <= 0 || elapsed >= 86400000) {
      fail('打卡间隔需满 1 分钟且少于 24 小时。漏打卡可取消本次打卡，再按实际时间登记班次。')
      return
    }
    const e = newEntry(job!, clock.slice(0, 10))
    e.values.start = clock.slice(11)
    e.values.end = at
    e.values.punch = clock
    edit(e)
  }
  return (
    <PageAppearanceEditor user={user} page={workAppearancePage(job && job.kind !== 'driver' ? job.kind : 'all', view)}>
    <section className="wi-home" data-job={job?.kind || 'all'}>
      <WorkScope page={scope} />
      <div className="wi wi-head" data-many={jobs.filter((j) => !j.archived || j.id === id).length > 4 || undefined}>
        <h1>
          <BriefcaseBusiness aria-hidden="true" />
          <span>{job?.name || '工作收入'}</span>
        </h1>
        {picker}
        <div className="wi-tools">
          <span className="studio-edit-slot" />
          <div className="wi-month">
            <button aria-label="上月" onClick={() => setMonth(shiftMonth(month + '-01', -1).slice(0, 7))}>
              <ChevronLeft />
            </button>
            <WheelInput
              aria-label="工作月份" required min="1000-01" max="9999-12"
              type="month"
              value={month}
              onChange={(e) => {
                if (/^[1-9]\d{3}-\d{2}$/.test(e.target.value)) setMonth(e.target.value)
              }}
            />
            <button aria-label="下月" onClick={() => setMonth(shiftMonth(month + '-01', 1).slice(0, 7))}>
              <ChevronRight />
            </button>
          </div>
          {manageButton}
          <button className="wi-primary" onClick={() => goto('library')}>
            <Plus />
            添加工作
          </button>
        </div>
      </div>
      {error && !record && !managing && (
        <p className="wi-error" role="alert">
          {error}
        </p>
      )}
      <WorkDashboard
        shiftControl={
          job?.kind === 'hourly' && !job.archived && (
            <div className="wi wi-punch">
              <span className="wk-clock" role="status"><Timer />
                {clock ? '上班中 · ' + (clock.startsWith(now) ? clock.slice(11) : clock.replace('T', ' ')) : '今日班次'}
              </span>
              <button type="button" className="wk-punch" disabled={busy} onClick={punch}>
                {clock ? <LogOut/> : <LogIn/>}{clock ? '下班打卡' : '上班打卡'}
              </button>
              {clock && (
                <button type="button" className="wk-danger" disabled={busy} onClick={()=>operate(job,'stop')}>
                  <TimerOff/>取消打卡
                </button>
              )}
            </div>
          )
        }
        onViewChange={setView}
        jobs={jobs}
        job={job}
        month={month}
        rows={overview}
        onOpen={goto}
        onAdd={() => goto('library')}
        onSettings={() => (job ? configure(job) : goto('library'))}
        onNew={(date, kind) => {
          if (job && !job.archived) edit(newEntry(job, date || workDay, kind))
        }}
        onEdit={(entryId) => {
          const found = state.entries.find((e) => e.id === entryId)
          if (found) edit(found)
        }}
      />
      {manager}
      {record && selected && (
        <React.Fragment key={record.id}>
          <WorkEditor
            job={selected}
            data={data}
            initial={record}
            busy={busy}
            error={error}
            save={commit}
            close={() => {
              if (!locked.current) {
                setRecord(undefined)
                fail('')
              }
            }}
          />
        </React.Fragment>
      )}
    </section>
    </PageAppearanceEditor>
  )
}
