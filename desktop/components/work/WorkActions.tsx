import React, {createContext, useContext, useState} from 'react'
import {Archive, ArchiveRestore, BriefcaseBusiness, Clock3, FilePenLine, Link2Off, Pencil, TimerOff, Trash2, X} from 'lucide-react'
import ModalPortal from '../ModalPortal'
import {artFor, jobLabels, type WorkJob} from '../../services/workIncome'
import {workRemovalBlock, type getWork} from '../../services/workIncomeStore'
import Art from './Art'
import './work-actions.css'

const icons = {remove:Trash2, archive:Archive, discard:FilePenLine, unlink:Link2Off, stop:TimerOff}
interface Request {
  kind:keyof typeof icons
  title:string
  detail:string
  accept:string
  cancel?:string
  proceed:()=>void
}
const Prompt = createContext<(request:Request)=>void>(()=>{})
export const useWorkPrompt = () => useContext(Prompt)

export function WorkPrompts({children}:{children:React.ReactNode;key?:string}) {
  const [request, ask]=useState<Request>()
  const close=()=>ask(undefined)
  const Icon=request && icons[request.kind]
  return <Prompt.Provider value={ask}>
    {children}
    <ModalPortal onEscape={close}>
      {request && Icon && <div className="wk-veil wk-confirm-veil">
        <section data-hk-modal-focus="" role="alertdialog" tabIndex={-1} aria-modal="true"
          aria-labelledby="wk-question" aria-describedby="wk-impact"
          className="wk-sheet wk-confirm" data-kind={request.kind}>
          <div className="wk-symbol"><Icon size={22}/></div>
          <div>
            <h2 id="wk-question">{request.title}</h2>
            <p id="wk-impact">{request.detail}</p>
          </div>
          <footer>
            <button type="button" onClick={close}>{request.cancel || '取消'}</button>
            <button type="button" className="wk-accept" onClick={()=>{close();request.proceed()}}>{request.accept}</button>
          </footer>
        </section>
      </div>}
    </ModalPortal>
  </Prompt.Provider>
}

export type WorkAction = 'remove'|'archive'|'restore'|'stop'
type Book=ReturnType<typeof getWork>
type Actions = {
  busy:boolean
  data:Book
  run:(job:WorkJob,action:WorkAction)=>void
}
export function JobButtons({job,data,busy,run,settings=false}:Actions & {job:WorkJob;settings?:boolean}) {
  const reason=workRemovalBlock(data,job.id)
  const running=job.kind==='hourly' && job.config.clock
  return <div className="wk-actions">
    {job.archived ? <button type="button" disabled={busy} className="wk-restore" onClick={()=>run(job,'restore')}>
      <ArchiveRestore/>恢复工作
    </button> : running ? (
      settings ? <small>请先下班或取消打卡</small> :
      <button type="button" className="wk-danger" disabled={busy} onClick={()=>run(job,'stop')}><TimerOff/>取消打卡</button>
    ) : job.kind!=='driver' && <button type="button" disabled={busy} onClick={()=>run(job,'archive')}><Archive/>归档工作</button>}
    {!reason && <button type="button" className="wk-danger" disabled={busy} onClick={()=>run(job,'remove')}>
      <Trash2/>删除工作
    </button>}
  </div>
}

export function WorkManager({data,active,edit,close,error,...actions}:Actions & {
  active:string
  edit:(job:WorkJob)=>void
  close:()=>void
  error:string
}) {
  const dismiss=()=>{if(!actions.busy)close()}
  const counts=new Map<string,number>()
  for(const e of data.state.entries)counts.set(e.jobId,(counts.get(e.jobId)??0)+1)
  return <ModalPortal onEscape={dismiss}>
    <div className="wk-veil">
      <section className="wk-sheet wk-manager" role="dialog" aria-modal="true" aria-label="管理工作" data-hk-modal-focus="" tabIndex={-1}>
        <header>
          <div className="wk-symbol"><BriefcaseBusiness size={21}/></div>
          <div><h2>管理工作</h2><p>空工作可以删除。已有记录的工作可归档，收入和流水会保留。</p></div>
          <button type="button" className="wk-close" aria-label="关闭管理工作" onClick={dismiss} disabled={actions.busy}><X/></button>
        </header>
        <div className="wk-list">
          {[false,true].map(archived=>{
            const jobs=data.jobs.filter(j=>!!j.archived===archived).sort((a,b)=>Number(b.id===active)-Number(a.id===active))
            if(!jobs.length)return null
            return <section key={String(archived)}>
              <h3>{archived?'已归档':'使用中'}<span>{jobs.length}</span></h3>
              {jobs.map(job=>{
                const clock=job.kind==='hourly' && job.config.clock
                const count=counts.get(job.id)??0
                return <article key={job.id} aria-label={job.name} data-current={job.id===active}>
                  <span className="wk-avatar"><Art type={artFor[job.kind]} size={31}/></span>
                  <div className="wk-description">
                    <strong>{job.name}</strong>
                    {clock ? <small className="wk-working"><Clock3 size={14}/>打卡中 · {clock.replace('T',' ')}</small> :
                     <small>{job.name!==jobLabels[job.kind] && jobLabels[job.kind]+' · '}{count?count+' 条记录':workRemovalBlock(data,job.id)||'暂无记录'}</small>}
                  </div>
                  <div className="wk-tools">
                    <button type="button" onClick={()=>edit(job)} disabled={actions.busy}><Pencil/>编辑</button>
                    <JobButtons {...actions} job={job} data={data}/>
                  </div>
                </article>
              })}
            </section>
          })}
          {!data.jobs.length&&<p role="status">暂无工作，可关闭后添加。</p>}
        </div>
        {error&&<p className="wk-error" role="alert">{error}</p>}
      </section>
    </div>
  </ModalPortal>
}
