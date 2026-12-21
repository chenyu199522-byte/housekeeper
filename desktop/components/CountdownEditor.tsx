import WheelInput from './date/WheelInput';
import React,{useEffect,useRef,useState} from 'react';
import type {BoardCountdown} from '../types';
import {isoDay,localDay} from '../services/boardCountdown';
import {formats} from './CountdownValue';
import CountdownPicker from './CountdownPicker';

const repeatLabels={once:'不重复',daily:'每天',weekly:'每周',monthly:'每月',yearly:'每年',custom:'自定义'} as const;
const basicAlert={daysBefore:0,time:'09:00',count:1,sound:'glass'} as const;
type Props={entry:BoardCountdown;existing:boolean;categories:string[];onCreateCategory:(name:string)=>Promise<boolean>;onClose:()=>void;onSave:(e:BoardCountdown,remove:boolean)=>Promise<boolean>};
export default function CountdownEditor({entry,existing,categories,onCreateCategory,onClose,onSave}:Props){
    const [draft,setDraft]=useState(entry),[busy,setBusy]=useState(false),[remove,setRemove]=useState(false);
    const dialog=useRef<HTMLDialogElement>(null);
    const [picker,setPicker]=useState<'分类'|'显示单位'|null>(null);
    const category=draft.category||'未分类',unit=draft.unit==='总天数'?'天':draft.unit||'跟随看板';
    const units=['跟随看板',...formats,...(unit==='周和天'?['周和天']:[])];
    useEffect(()=>{
        const element=dialog.current!;
        element.showModal();
        return ()=>element.close();
    },[]);
    const change=(values:Partial<BoardCountdown>)=>setDraft(prev=>({...prev,...values}));
    const alert=draft.alert;
    const changeAlert=(v:Partial<NonNullable<BoardCountdown['alert']>>)=>change({alert:{...basicAlert,...alert,...v}});
    const base=new Date(draft.date+'T00:00:00Z'),valid=Number.isFinite(+base);
    const commit=async(deleting=false)=>{
        if(busy)return;
        setBusy(true);
        try{if(await onSave({...draft,title:draft.title.trim(),category:draft.category?.trim()},deleting))onClose();}
        finally{setBusy(false);}
    };
    return <dialog className="bc-dialog bc-event-form" ref={dialog} aria-labelledby="bc-title" onCancel={e=>{e.preventDefault();if(!busy&&!picker)onClose();}}>
    <form aria-busy={busy} onSubmit={e=>{e.preventDefault();void commit();}}>
      <h2 id="bc-title">{existing?'编辑倒计时':'添加倒计时'}</h2>
      <div className="bc-fields-scroll">
      <fieldset className="bc-fields" disabled={busy}>
      <label>名称<input aria-label="名称" autoFocus required maxLength={120} value={draft.title} onChange={e=>change({title:e.target.value})}/></label>
      <div className="bc-event-when">
      <label>日期<WheelInput type="date" aria-label="日期" required min="1000-01-01" max="9999-12-31" value={draft.date} onChange={e=>change({date:e.target.value,calendar:undefined})}/></label>
      <label>时间（可选）<WheelInput type="time" aria-label="事件时间" value={draft.time} onChange={e=>change({time:e.target.value})}/></label>
      </div>
      <div className="bc-choice"><span id="bc-size-label">显示大小</span>
        <div className="bc-segments" role="group" aria-labelledby="bc-size-label">
          {([undefined,'small','standard','large'] as const).map((size,i)=><button type="button" key={size??'inherit'} aria-pressed={draft.size===size} onClick={()=>change({size})}>{['跟随看板','小','标准','大'][i]}</button>)}
        </div>
      </div>
      <div className="bc-choice"><span>显示单位</span><button type="button" aria-label="显示单位" aria-haspopup="dialog" onClick={()=>setPicker('显示单位')}>{unit}</button></div>
      {unit==='百分率'&&<label>起算日期<WheelInput type="date" required max={draft.date} value={draft.progressStart||''} onChange={e=>change({progressStart:e.target.value})}/></label>}
      <div className="bc-choice"><span>分类</span><button type="button" aria-label="分类" aria-haspopup="dialog" onClick={()=>setPicker('分类')}>{category}</button></div>
        <div className="bc-repeat-group"><span id="bc-repeat-label">事件重复</span>
        <div className="bc-segments bc-repeat" role="group" aria-labelledby="bc-repeat-label">{(Object.keys(repeatLabels) as BoardCountdown['repeat'][]).map(k=><button key={k} type="button" aria-pressed={draft.repeat===k} onClick={()=>change({repeat:k})}>{repeatLabels[k]}</button>)}</div></div>
        {draft.repeat==='custom'&&<div className="bc-inline"><span>每隔</span><input type="number" min={1} max={999} required aria-label="间隔次数" value={draft.interval??1} onChange={e=>change({interval:e.target.value?+e.target.value:0})}/><select aria-label="间隔单位" value={draft.intervalUnit||'daily'} onChange={e=>change({intervalUnit:e.target.value as BoardCountdown['intervalUnit']})}>{Object.entries({daily:'天',weekly:'周',monthly:'月',yearly:'年'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>}
        <label className="bc-pin"><input type="checkbox" checked={!!alert} onChange={e=>change({alert:e.target.checked?{...basicAlert}:undefined})}/>事件提醒</label>
        {alert&&<div className="bc-alert-options"><select aria-label="提醒日期" value={alert.daysBefore} onChange={e=>changeAlert({daysBefore:+e.target.value})}>{[0,1,2,3,7,14,30,90,180].map(n=><option key={n} value={n}>{n?'提前 '+n+' 天':'当天'}</option>)}</select>
          <WheelInput aria-label="提醒时间" type="time" required value={alert.time} onChange={e=>changeAlert({time:e.target.value})}/>
          <select aria-label="提醒次数" value={alert.count} onChange={e=>changeAlert({count:+e.target.value})}><option value={1}>仅一次</option><option value={3}>每 10 分钟，共 3 次</option></select>
          <select aria-label="提醒铃声" value={alert.sound} onChange={e=>changeAlert({sound:e.target.value as typeof alert.sound})}><option value="glass">清音</option><option value="birthday">生日</option><option value="silent">静音</option></select></div>}
        <label className="bc-pin"><input type="checkbox" checked={draft.pinned} onChange={e=>change({pinned:e.target.checked})}/>置顶</label>
      </fieldset>
      </div>
      <footer>{existing&&<button className="bc-delete" type="button" disabled={busy} onClick={()=>remove?void commit(true):setRemove(true)}>{remove?'确认删除':'删除'}</button>}
      <button type="button" disabled={busy} onClick={onClose}>取消</button><button type="submit" disabled={busy||!draft.title.trim()||!valid}>{busy&&!remove?'保存中…':'保存'}</button></footer>
    </form>
    {picker&&<CountdownPicker title={picker} selected={picker==='分类'?category:unit}
        options={picker==='分类'?['未分类',...categories]:units}
        onCreate={picker==='分类'?onCreateCategory:undefined}
        onClose={()=>setPicker(null)} onSelect={value=>{
            if(picker==='分类')change({category:value==='未分类'?'':value});
            else{
                const today=isoDay(localDay());
                change({unit:value==='跟随看板'?'':value,...(value==='百分率'&&!draft.progressStart?{progressStart:draft.date&&draft.date<today?draft.date:today}:{})});
            }
            setPicker(null);
        }}/>}
    </dialog>;
}
