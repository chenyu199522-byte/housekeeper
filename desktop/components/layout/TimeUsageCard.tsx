import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CarFront, Clock3, History, Home, Moon, Sunrise} from 'lucide-react';
import SettingsSelect from '../SettingsSelect';
import TimeUsageHistory from '../ub/TimeUsageHistory';
import {ArrivalPlanDialog, ArrivalPlanStatus, type ArrivalDraft} from '../ub/ArrivalPlan';
import {timeUsageDuration, todayTimeUsageTotals, useTimeUsage} from '../ub/useTimeUsage';
import {ubRepository} from '../../services/ub-ledger/repository';
import {getTimeUsageSummary, timeUsageSignature, type TimeUsageAction} from '../../services/ub-ledger/timeUsage';
import {getCurrentUserValue} from '../../services/currentUser';
import {FINANCE_EVENT} from '../../services/financeCatalog';
import {isWorkPlatform, workPlatformLabel, type WorkPlatform} from '../../services/ub-ledger/types';
import '../ub/time-usage.css';

// Only explicit settings enable a picker. Legacy profiles retain the original Uber timer.
function timerPlatforms(userId: string): WorkPlatform[] {
  const user = getCurrentUserValue();
  if (user?.id !== userId || !Array.isArray(user.workIncome?.jobs)) return [];
  const job = user.workIncome.jobs.find(row => row.kind === 'driver' && !row.archived);
  return [...new Set(String(job?.config?.platforms || '').split(',').filter(isWorkPlatform))];
}

export default function TimeUsageCard({userId}: {userId: string; key?: string}) {
  const {state, error: readError, now, refresh} = useTimeUsage(userId);
  const [historyOpen, setHistoryOpen] = useState(false), [cancelOpen, setCancelOpen] = useState(false);
  const [draft, setDraft] = useState<ArrivalDraft>();
  const [correction, setCorrection] = useState<Pick<ArrivalDraft, 'session' | 'signature'>>();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [vehicleId, setVehicleId] = useState<number>();
  const [version, setVersion] = useState(0);
  const configured = useMemo(() => timerPlatforms(userId), [version, userId]);
  const [selected, setSelected] = useState<WorkPlatform>();
  const platform = configured.includes(selected) ? selected : configured[0] ?? 'uber';
  useEffect(() => {
    const update = () => setVersion(value => value + 1);
    window.addEventListener(FINANCE_EVENT, update);
    return () => window.removeEventListener(FINANCE_EVENT, update);
  }, [userId]);
  const saving = useRef(false);
  const summary = useMemo(() => getTimeUsageSummary(state?.timeUsage, now), [state?.timeUsage, now]);
  const totals = useMemo(() => todayTimeUsageTotals(state?.timeUsage, now), [state?.timeUsage, now]);
  const signature = useMemo(() => timeUsageSignature(state?.timeUsage), [state?.timeUsage]);
  useEffect(() => {setCancelOpen(false);}, [signature, userId]);
  useEffect(() => {
    setError('');setVehicleId(undefined);setSelected(undefined);
    setDraft(undefined);setCorrection(undefined);setHistoryOpen(false);
  }, [userId]);
  const action = async (action: TimeUsageAction) => {
    if (!state || saving.current) return;
    saving.current = true; setBusy(true); setError('');
    try {
      await ubRepository.timeUsageAction(userId, action, signature, {vehicleId: vehicleId ?? state.settings.currentVehicleId, platform, at: new Date().toISOString()});
      refresh();
    } catch (error) {setError(error instanceof Error ? error.message : '时间记录保存失败，请重试');refresh();}
    finally {saving.current = false; setBusy(false);}
  };
  const cancelDeparture = async () => {
    if (!state || !summary.session || saving.current) return;
    saving.current = true; setBusy(true); setError('');
    try {await ubRepository.deleteTimeUsageSession(userId, summary.session.id, signature); refresh();setCancelOpen(false);}
    catch (error) {setError(error instanceof Error ? error.message : '撤销失败，请重试');refresh();}
    finally {saving.current = false;setBusy(false);}
  };
  const working = summary.phase === 'working', home = summary.phase === 'home';
  const plan = summary.session?.arrivalPlan;
  const pending = plan?.status === 'pending';
  const applied = home && plan?.status === 'applied';
  const conflict = plan?.status === 'conflict';
  const openPlan = (action: ArrivalDraft['action']) => {
    if (working && summary.session) setDraft({userId, session: summary.session, signature, action});
  };
  const sleeping = summary.phase === 'sleeping';
  const lastRest = summary.phase === 'ready' && summary.rest?.wokeAt &&
    (!summary.lastSession || Date.parse(summary.rest.wokeAt) >= Date.parse(summary.lastSession.sleptAt || summary.lastSession.homeEndedAt || summary.lastSession.departedAt));
  const lastHome = summary.phase === 'ready' && !lastRest && !!summary.lastSession?.arrivedAt;
  const Icon = working ? CarFront : home ? Home : sleeping ? Moon : Clock3;
  const elapsed = working ? summary.workMinutes : home || lastHome ? summary.homeMinutes : sleeping || (lastRest && summary.sleepMinutes !== undefined) ? summary.sleepMinutes : totals.workMinutes;
  return <>
    <section className="hk-time-card" data-testid="time-usage-card" data-phase={summary.phase} aria-label="时间使用">
      <header><span><Icon size={14}/>{working ? '工作中' : home ? '在家时间' : sleeping ? '睡眠中' : '时间使用'}</span><button type="button" disabled={busy} onClick={() => setHistoryOpen(true)} aria-label="查看时间记录" title="时间记录与修改"><History size={15}/></button></header>
      <div className="hk-time-elapsed" aria-live="off">{timeUsageDuration(elapsed ?? 0)}{summary.phase === 'ready' && <small>{lastHome ? '上次在家' : lastRest && summary.sleepMinutes !== undefined ? '上次睡眠' : '今日工作'}</small>}</div>
      {(working || home || sleeping || lastHome || lastRest) && <div className="hk-time-total">{lastRest ? `起床 ${new Date(summary.rest!.wokeAt!).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit',hour12:false})}` : `今日工作 ${timeUsageDuration(totals.workMinutes)}`}{lastHome && <span className="hk-time-last-date">出门日期 {summary.lastSession?.workDate}</span>}</div>}
      {!working && !sleeping && (state?.vehicles.length || 0) > 1 && <SettingsSelect aria-label="出门使用车辆" disabled={busy} value={vehicleId ?? state?.settings.currentVehicleId} onChange={event => setVehicleId(Number(event.target.value))}>{state?.vehicles.map(vehicle => <option key={vehicle.id} value={vehicle.id}>{vehicle.model || `车辆 ${vehicle.id}`}</option>)}</SettingsSelect>}
      {!working && !sleeping && configured.length > 1 && <SettingsSelect aria-label="出门接单平台" disabled={busy}
        value={platform} onChange={event => setSelected(event.target.value as WorkPlatform)}>
        {configured.map(id => <option key={id} value={id}>{workPlatformLabel(id)}</option>)}
      </SettingsSelect>}
      {working && summary.session && (configured.length > 1 || summary.session.platform !== 'uber') &&
        <small className="hk-time-total">{workPlatformLabel(summary.session.platform)}</small>}
      {summary.needsCorrection && <button className="hk-time-warning" type="button" onClick={() => setHistoryOpen(true)}>工时超过一天或时间异常，点此核对</button>}
      <div className="hk-time-buttons" role="group" aria-label="记录时间" aria-busy={busy}>
        {([
          ['depart','出门',CarFront,!working && !sleeping], ['arrive','到家',Home,working],
          ['sleep','睡觉',Moon,!working && !sleeping], ['wake','起床',Sunrise,summary.canWake],
        ] as const).map(([key,label,Glyph,enabled]) => <button key={key} type="button" data-action={key}
          disabled={!enabled || !state || busy || cancelOpen} onClick={event => {if (event.detail < 2) void action(key);}}>
          <Glyph size={15} aria-hidden="true"/><span>{label}</span>
        </button>)}
      </div>
      {plan && (pending || applied || conflict) && <ArrivalPlanStatus plan={plan} compact/>}
      {cancelOpen ? <div className="hk-time-cancel"><span>撤销这次误点出门？{pending && '预计回家也会取消。'}</span><div><button type="button" disabled={busy} onClick={() => setCancelOpen(false)}>保留</button><button type="button" disabled={busy} onClick={() => void cancelDeparture()}>确认撤销</button></div></div> :
        (working || applied || conflict) && <div className="hk-arrival-actions">
          {conflict && <button type="button" disabled={busy} onClick={() => setHistoryOpen(true)}>核对记录</button>}
          {working && (pending ? <>
            <button type="button" disabled={busy} onClick={() => openPlan('rescheduleArrival')}>改期</button>
            <button type="button" disabled={busy} onClick={() => openPlan('cancelArrival')}>取消计划</button>
          </> : <button type="button" disabled={busy} onClick={() => openPlan('scheduleArrival')}>预计回家</button>)}
          {applied && <button type="button" disabled={busy} onClick={() => setCorrection({session: summary.session!, signature})}>更正时间</button>}
          {working && <button type="button" className="hk-time-secondary" disabled={busy} onClick={() => setCancelOpen(true)}>撤销误点</button>}
        </div>}
      {(error || readError) && <p role="alert" className="hk-time-error">{error || readError}</p>}
    </section>
    {draft && <ArrivalPlanDialog draft={draft} stale={draft.userId !== userId || draft.signature !== signature}
      onClose={() => setDraft(undefined)} refresh={refresh}/>}
    {(historyOpen || correction) && <TimeUsageHistory userId={userId} correction={correction}
      onClose={() => {setHistoryOpen(false); setCorrection(undefined);}}/>}
  </>;
}
