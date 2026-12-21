import React, {useRef, useState} from 'react';
import {HeartPulse, Gem, Pencil} from 'lucide-react';
import {Button, ErrorNote, Field, Modal} from './UI';
import WheelDatePicker from '../date/WheelDatePicker';
import {ubRepository} from '../../services/ub-ledger/repository';
import {targetDefinitions, targetValue, targetForecast, validateOperatingTarget, type OperatingTargetKey, type OperatingTarget, type OperatingTargets as Values} from '../../services/ub-ledger/operatingTargets';
import './operating-targets.css';

const keys: OperatingTargetKey[] = ['healthcare', 'diamond'];
const number = (value: number) => value.toLocaleString('zh-CN', {maximumFractionDigits: 2});

export default function OperatingTargets({userId, values, today}: {userId: string; values?: Values; today: string}) {
  const [editor, setEditor] = useState<{key: OperatingTargetKey; saved?: OperatingTarget; start: string; end: string; amount: string}>();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const close = () => {if (!saving.current) {setEditor(undefined); setError('');}};
  const save = async () => {
    if (!editor || saving.current) return;
    try {
      if (!editor.amount.trim()) throw new Error('请填写当前累计进度；尚未开始可填 0');
      if (!/^\d+(\.\d{1,2})?$/.test(editor.amount.trim())) throw new Error('请填写有效的非负数字');
      const value = {start: editor.start, end: editor.end, current: Number(editor.amount)};
      validateOperatingTarget(editor.key, value);
      saving.current = true; setBusy(true);
      await ubRepository.setOperatingTarget(userId, editor.key, value, editor.saved);
      setEditor(undefined); setError('');
    } catch (e) {setError(e.message);} finally {saving.current = false; setBusy(false);}
  };
  return <>
    <section className="ub-operating-targets" data-layout-box="operating-targets" data-layout-label="医疗补贴与等级进度" aria-label="医疗补贴与等级进度">
      {keys.map(key => {
        const definition = targetDefinitions[key], value = targetValue(key, values?.[key]), forecast = targetForecast(key, value, today);
        const Icon = key === 'healthcare' ? HeartPulse : Gem;
        return <article key={key} className="ub-panel ub-target-row" data-target={key} data-status={forecast.status}>
          <div className="ub-target-name"><span><Icon size={17}/>{definition.label}</span><small>{value.start} — {value.end}</small></div>
          <div className="ub-target-progress"><strong>{value.current === null ? '—' : number(value.current)} <small>/ {definition.goal} {definition.unit}</small></strong>
            <progress aria-label={`${definition.label}进度`} max={definition.goal} value={Math.min(definition.goal, value.current ?? 0)}/>
          </div>
          {forecast.status !== 'empty' && <div className="ub-target-forecast">
            <span>{forecast.status === 'met' ? '已达标' : forecast.status === 'ended' ? '周期已结束 · 未达标' : `预计 ${forecast.estimated} 达标`}</span>
            {forecast.status !== 'met' && <small>还差 {number(forecast.remaining)} {definition.unit} · 需 {forecast.daysNeeded} 天</small>}
            {forecast.margin !== null && <small className="ub-target-timing">{forecast.margin > 0 ? `可提前 ${forecast.margin} 天完成` : forecast.margin === 0 ? '刚好在截止当天完成' : `按此速度将超期 ${-forecast.margin} 天`}</small>}
          </div>}
          <Button aria-label={`编辑${definition.label}进度`} onClick={() => {setError('');setEditor({key, saved: values?.[key], start: value.start, end: value.end, amount: value.current === null ? '' : String(value.current)});}}><Pencil size={14}/>填写进度</Button>
        </article>;
      })}
    </section>
    {editor && <Modal title={`编辑${targetDefinitions[editor.key].label}进度`} onClose={close}>
      <form className="ub-stack" onSubmit={e => {e.preventDefault();void save();}}>
        <fieldset disabled={busy} className="ub-target-fields">
          <Field label={`当前累计${editor.key === 'healthcare' ? '小时数' : '积分'}`}><input autoFocus inputMode={editor.key === 'healthcare' ? 'decimal' : 'numeric'} value={editor.amount} placeholder="请输入当前累计进度" onFocus={e => {if (/^0(?:\.0+)?$/.test(e.target.value)) e.target.select();}} onChange={e => setEditor({...editor, amount: e.target.value})}/></Field>
          <div className="ub-target-dates"><div className="ub-field"><span>开始日期</span><WheelDatePicker label="开始日期" value={editor.start} onChange={start => setEditor({...editor, start})}/></div><div className="ub-field"><span>截止日期</span><WheelDatePicker label="截止日期" value={editor.end} onChange={end => setEditor({...editor, end})}/></div></div>
        </fieldset>
        <p className="ub-note">目标 {targetDefinitions[editor.key].goal} {targetDefinitions[editor.key].unit}，按每天 {targetDefinitions[editor.key].daily} {targetDefinitions[editor.key].unit} 预计。从今天起（含今天与截止日）按日历天计算；未到开始日期则从开始日计算。进度仅由你填写，不随日期自动增加。</p>
        <ErrorNote message={error}/><div className="ub-actions"><Button disabled={busy} onClick={close}>取消</Button><Button primary type="submit" disabled={busy}>{busy ? '保存中…' : '保存进度'}</Button></div>
      </form>
    </Modal>}
  </>;
}
