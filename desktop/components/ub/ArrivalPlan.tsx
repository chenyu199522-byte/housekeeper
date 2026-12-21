import WheelInput from '../date/WheelInput';
import React, {useRef, useState} from 'react';
import {Button, ErrorNote, Field, Modal} from './UI';
import {localTimeInput} from './useTimeUsage';
import {ubRepository} from '../../services/ub-ledger/repository';
import type {TimeUsageSession} from '../../services/ub-ledger/timeUsage';
import './arrival-plan.css';

type Plan = NonNullable<TimeUsageSession['arrivalPlan']>;

const labels: Record<Plan['status'], string> = {
  pending: '预计回家 · 待执行',
  applied: '预计回家已执行',
  conflict: '预计回家有冲突',
  cancelled: '预计回家已取消',
  superseded: '预计回家已失效',
};

export function ArrivalPlanStatus({plan, compact = false}: {plan: Plan; compact?: boolean}) {
  const stamp = localTimeInput(plan.at).replace('T', ' ');
  return <div className="hk-arrival-status" data-arrival-status={plan.status} role={compact ? 'status' : undefined}>
    <span>{labels[plan.status]}</span>
    <time dateTime={plan.at} title={stamp}>{compact ? stamp.slice(5) : stamp}</time>
    {!compact && plan.reason && <span>{plan.reason}</span>}
  </div>;
}

// Keep the identity shown when the dialog opened even if a background write
// changes the active shift, plan or profile while the user is typing.
export interface ArrivalDraft {
  userId: string;
  session: TimeUsageSession;
  signature: string;
  action: 'scheduleArrival' | 'rescheduleArrival' | 'cancelArrival';
}

export function ArrivalPlanDialog({draft, stale, onClose, refresh}: {
  draft: ArrivalDraft; stale: boolean; onClose: () => void; refresh: () => void;
}) {
  const {userId, session, signature, action} = draft;
  const cancel = action === 'cancelArrival';
  const plan = action === 'scheduleArrival' ? undefined : session.arrivalPlan;
  const [at, setAt] = useState(() => localTimeInput(plan?.at));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving.current || stale) return;
    if (!cancel && !(Date.parse(at) > Date.now())) {
      setError('请选择未来的回家时间。已到家请直接点「到家」。');
      return;
    }
    saving.current = true; setBusy(true); setError('');
    try {
      await ubRepository.changeArrivalPlan(userId, session.id, action, {
        ...(!cancel && {at}), ...(plan && {planId: plan.id}),
      }, signature);
      refresh();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : '计划保存失败，请重试');
      refresh();
    } finally {
      saving.current = false; setBusy(false);
    }
  };
  const close = () => {if (!saving.current) onClose();};
  return <Modal title={cancel ? '取消预计回家' : plan ? '更改预计回家时间' : '预计回家'} onClose={close}>
    <form className="ub-stack hk-time-editor hk-arrival-editor" onSubmit={submit} aria-busy={busy}>
      {cancel ? <p>取消 {at.replace('T', ' ')} 的预计回家？工作计时会继续。</p> : <>
        <Field label="预计回家时间">
          <WheelInput type="datetime-local" required value={at} disabled={busy || stale}
            onChange={event => {setAt(event.target.value); setError('');}}/>
        </Field>
        <p className="ub-note">按本机时间，到时自动记为回家，工时归入 {session.workDate}。提前到家可直接点「到家」。</p>
      </>}
      <ErrorNote message={stale && !busy ? '时间记录已更新，请关闭后重新核对。' : error}/>
      <div className="ub-actions">
        <Button disabled={busy} onClick={close}>{cancel ? '保留计划' : '返回'}</Button>
        <Button primary={!cancel} danger={cancel} type="submit" disabled={busy || stale || (!cancel && (!at || at === localTimeInput(plan?.at)))}>
          {busy ? '保存中…' : cancel ? '确认取消' : '保存计划'}
        </Button>
      </div>
    </form>
  </Modal>;
}
