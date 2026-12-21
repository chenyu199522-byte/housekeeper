import WheelInput from '../date/WheelInput';
import { workPlatformLabel } from "../../services/ub-ledger/types";
import React, {useRef, useState} from 'react';
import {ArrowLeft, CarFront, Home, Moon, Pencil, Sunrise} from 'lucide-react';
import {Button, ErrorNote, Field, Modal} from './UI';
import {ArrivalPlanStatus} from './ArrivalPlan';
import {ubRepository} from '../../services/ub-ledger/repository';
import {getTimeUsageSummary, timeUsageSignature, type RestRecord, type TimeUsageCorrection, type TimeUsageSession} from '../../services/ub-ledger/timeUsage';
import {correctedTimeInput, localTimeInput, timeUsageDuration, useTimeUsage} from './useTimeUsage';
import './time-usage.css';

type RecordRow = TimeUsageSession | RestRecord;
type Editor = {session: RecordRow; signature: string; departedAt: string; arrivedAt: string; sleptAt: string; wokeAt: string};
const stamp = (value?: string) => value ? localTimeInput(value).replace('T', ' ') : '—';
const start = (row: RecordRow) => 'departedAt' in row ? row.departedAt : row.sleptAt || row.wokeAt!;

function editValues(session: RecordRow, signature: string): Editor {
  return {session, signature,
    departedAt: localTimeInput('departedAt' in session ? session.departedAt : undefined),
    arrivedAt: localTimeInput('arrivedAt' in session ? session.arrivedAt : undefined),
    sleptAt: localTimeInput(session.sleptAt), wokeAt: localTimeInput(session.wokeAt ?? undefined)};
}

export default function TimeUsageHistory({userId, onClose, correction}: {
  userId: string; onClose: () => void; correction?: {session: TimeUsageSession; signature: string};
}) {
  const {state, error: readError, now, refresh} = useTimeUsage(userId);
  const [editor, setEditor] = useState<Editor>(() => correction && editValues(correction.session, correction.signature));
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [limit, setLimit] = useState(20);
  const saving = useRef(false);
  const close = () => {if (!saving.current) onClose();};
  const back = () => {if (correction) onClose(); else {setEditor(undefined); setError('');}};
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editor || saving.current) return;
    try {
      const work = 'departedAt' in editor.session ? editor.session : undefined;
      if (work && !editor.departedAt) throw new Error('请填写出门时间');
      const patch: TimeUsageCorrection = {};
      if (work) for (const field of ['departedAt', 'arrivedAt'] as const) {
        if (editor[field] !== localTimeInput(work[field])) patch[field] = correctedTimeInput(editor[field], work[field]);
      }
      if (editor.sleptAt !== localTimeInput(editor.session.sleptAt)) patch.sleptAt = correctedTimeInput(editor.sleptAt, editor.session.sleptAt);
      const wake = editor.session.wokeAt ?? undefined;
      if (editor.wokeAt !== localTimeInput(wake)) patch.wokeAt = correctedTimeInput(editor.wokeAt, wake) ?? null;
      if (!Object.keys(patch).length) {back(); return;}
      saving.current = true; setBusy(true); setError('');
      await ubRepository.correctTimeUsageSession(userId, editor.session.id, patch, editor.signature);
      refresh(); back();
    } catch (error) {setError(error instanceof Error ? error.message : '时间保存失败，请重试');}
    finally {saving.current = false; setBusy(false);}
  };
  const sessions: RecordRow[] = [...(state?.timeUsage?.sessions || []), ...(state?.timeUsage?.rests || [])]
    .sort((a, b) => Date.parse(start(b)) - Date.parse(start(a)));
  const edit = (session: RecordRow) => {
    setError('');
    setEditor(editValues(session, timeUsageSignature(state?.timeUsage)));
  };
  const outing = editor && 'departedAt' in editor.session ? editor.session : undefined;
  return <Modal wide title={editor ? '修改时间记录' : '时间记录'} onClose={close}>
    {editor ? <form className="ub-stack hk-time-editor" onSubmit={save}>
      {outing?.arrivalPlan && <ArrivalPlanStatus plan={outing.arrivalPlan}/>}
      {outing && <p className="ub-note">{outing.arrivalPlan?.status === 'applied' ? '提前或延后到家，请把回家时间改为实际时刻。'
        : outing.arrivalPlan?.status === 'pending' ? '回家时间只填实际到家时刻。预计时间请在侧栏改期。' : ''}工时按出门日期归入工作记录。</p>}
      <fieldset disabled={busy}>
        {outing && <><Field label="出门时间"><WheelInput autoFocus={!correction} type="datetime-local" required value={editor.departedAt} onChange={event => setEditor({...editor, departedAt: event.target.value})}/></Field>
        <Field label="回家时间"><WheelInput autoFocus={!!correction} type="datetime-local" value={editor.arrivedAt} onChange={event => setEditor({...editor, arrivedAt: event.target.value})}/></Field></>}
        {outing?.homeEndedAt && !outing.sleptAt ? <div className="ub-field"><span>再次出门</span><strong>{stamp(outing.homeEndedAt)}</strong></div> : <>
          <Field label="睡觉时间"><WheelInput autoFocus={!outing} type="datetime-local" value={editor.sleptAt} onChange={event => setEditor({...editor, sleptAt: event.target.value})}/></Field>
          <Field label="起床时间"><WheelInput type="datetime-local" value={editor.wokeAt} onChange={event => setEditor({...editor, wokeAt: event.target.value})}/></Field></>}
      </fieldset>
      <ErrorNote message={error || readError}/>
      <div className="ub-actions"><Button disabled={busy} onClick={back}><ArrowLeft size={14}/>{correction ? '返回' : '返回记录'}</Button><Button primary type="submit" disabled={busy}>{busy ? '保存中…' : '保存时间'}</Button></div>
    </form> : <div className="ub-stack">
      <p className="ub-note">出门到家计为工时，睡觉到起床计为睡眠。跨午夜的工时归入出门当天。</p>
      <ErrorNote message={readError}/>
      {!sessions.length && !readError && <p className="hk-time-empty">还没有时间记录。</p>}
      <div className="hk-time-history">
        {sessions.slice(0, limit).map(session => {
          if (!('departedAt' in session)) {
            const duration = getTimeUsageSummary({sessions: [], rests: [session]}, now).sleepMinutes;
            return <article key={session.id} className="hk-time-history-row" data-time-rest={session.id}>
              <header><div><strong>{stamp(start(session)).slice(0,10)}</strong><span>{session.sleptAt ? '睡眠' : '起床'}</span></div><Button aria-label={`修改 ${stamp(start(session))} 时间`} onClick={() => edit(session)}><Pencil size={14}/>修改</Button></header>
              <div className="hk-time-stamps"><div><span><Moon size={14}/>睡觉</span><time>{stamp(session.sleptAt)}</time></div><div><span><Sunrise size={14}/>起床</span><time>{stamp(session.wokeAt ?? undefined)}</time></div></div>
              {!session.sleptAt && <p className="ub-note">仅记录起床时间。在家计时从回家算到睡觉或再次出门。</p>}
              {duration !== undefined && <footer><span>睡眠 <strong>{timeUsageDuration(duration)}</strong>{session.wokeAt === null && ' · 计时中'}</span></footer>}
            </article>;
          }
          const summary = getTimeUsageSummary({sessions: [session]}, now);
          const vehicle = state?.vehicles.find(vehicle => vehicle.id === session.vehicleId);
          return <article key={session.id} className="hk-time-history-row" data-time-session={session.id}>
            <header><div><strong>{session.workDate}</strong><span>{session.platform === 'uber' ? 'UB' : workPlatformLabel(session.platform)} · {vehicle?.model || '当前车辆'}</span></div><Button aria-label={`修改 ${session.workDate} ${stamp(session.departedAt).slice(11)} 时间`} onClick={() => edit(session)}><Pencil size={14}/>修改</Button></header>
            <div className="hk-time-stamps"><div><span><CarFront size={14}/>出门</span><time>{stamp(session.departedAt)}</time></div><div><span><Home size={14}/>到家</span><time>{stamp(session.arrivedAt)}</time></div><div><span><Moon size={14}/>{session.sleptAt ? '睡觉' : session.homeEndedAt ? '再次出门' : '睡觉'}</span><time>{stamp(session.sleptAt || session.homeEndedAt)}</time></div>{session.wokeAt !== undefined && <div><span><Sunrise size={14}/>起床</span><time>{stamp(session.wokeAt ?? undefined)}</time></div>}</div>
            {session.arrivalPlan && <ArrivalPlanStatus plan={session.arrivalPlan}/>}
            <footer><span>工作 <strong>{timeUsageDuration(summary.workMinutes)}</strong>{!session.arrivedAt && ' · 计时中'}</span><span>在家 <strong>{timeUsageDuration(summary.homeMinutes)}</strong>{session.arrivedAt && !session.homeEndedAt && !session.sleptAt && ' · 计时中'}</span>{summary.sleepMinutes !== undefined && <span>睡眠 <strong>{timeUsageDuration(summary.sleepMinutes)}</strong>{session.wokeAt === null && ' · 计时中'}</span>}{summary.needsCorrection && <span className="hk-time-warning">工时异常，请核对时间</span>}</footer>
          </article>;
        })}
      </div>
      {sessions.length > limit && <Button onClick={() => setLimit(limit + 20)}>再显示 20 条</Button>}
    </div>}
  </Modal>;
}
