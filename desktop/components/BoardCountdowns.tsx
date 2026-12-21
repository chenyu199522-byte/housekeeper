import React,{useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Plus,Timer} from 'lucide-react';
import {v4 as uuid} from 'uuid';
import type {BoardCountdown,ReminderBoardSettings} from '../types';
import {dateLabel,isoDay,localDay,nextOccurrence} from '../services/boardCountdown';
import CountdownEditor from './CountdownEditor';
import FinanceFilterMenu from './FinanceFilterMenu';
import CountdownValue,{useOccurrenceClock} from './CountdownValue';
import './board-countdowns.css';
import './countdown-editor.css';

type Props={settings:ReminderBoardSettings;save:(change:(current:ReminderBoardSettings)=>Partial<ReminderBoardSettings>)=>Promise<boolean>};
const emptyEntries:BoardCountdown[]=[];
function orderedItems(entries:BoardCountdown[],manual:boolean|undefined,now:Date,day:Date){
    return entries.map(entry=>({entry,end:nextOccurrence(entry,now,day)}))
        .sort((a,b)=>Number(b.entry.pinned)-Number(a.entry.pinned)||(manual?0:+a.end-+b.end));
}
export default function BoardCountdowns({settings,save}:Props){
    const [draft,setDraft]=useState<BoardCountdown|null>(null);
    const format=settings.format??'年月天',entries=settings.countdowns??emptyEntries;
    const now=useOccurrenceClock(entries);
    const day=useMemo(()=>localDay(new Date(now)),[now]);
    const categories=useMemo(()=>[...new Set(['生活','工作','倒计时','纪念日',...(settings.countdownCategories??[]),...entries.map(e=>e.category).filter((s):s is string=>!!s)])].filter(s=>s!=='未分类'),[entries,settings.countdownCategories]);
    const items=useMemo(()=>orderedItems(entries,settings.manualCountdownOrder,new Date(now),day),[entries,settings.manualCountdownOrder,now,day]);
    const addButton=useRef<HTMLButtonElement>(null),opener=useRef<HTMLButtonElement|null>(null);
    useLayoutEffect(()=>{
        if(!draft&&opener.current){
            const target=opener.current.isConnected?opener.current:addButton.current;
            target?.focus({preventScroll:true});
            opener.current=null;
        }
    },[draft]);
    const [dragId,setDragId]=useState<string|null>(null);
    const [dropMark,setDropMark]=useState<{id:string;after:boolean}|null>(null);
    const endDrag=()=>{setDragId(null);setDropMark(null);};
    const reorder=(from:string,to:string,after:boolean)=>save(current=>{
        const ordered=orderedItems(current.countdowns??emptyEntries,current.manualCountdownOrder,new Date(now),day).map(item=>item.entry);
        const source=ordered.find(item=>item.id===from),target=ordered.find(item=>item.id===to);
        if(!source||!target||source===target||source.pinned||target.pinned)return {};
        const next=ordered.filter(item=>item.id!==from);
        next.splice(next.indexOf(target)+Number(after),0,source);
        return {countdowns:next,manualCountdownOrder:true};
    });
    const open=(event:React.MouseEvent<HTMLButtonElement>)=>{
        opener.current=event.currentTarget;
        setDraft({id:uuid(),title:'',date:isoDay(localDay()),time:'',repeat:'once',pinned:false});
    };
    const commit=(item:BoardCountdown,remove:boolean)=>save(current=>{
        const entries=current.countdowns??[];
        if(remove)return {countdowns:entries.filter(e=>e.id!==item.id)};
        const next=item.pinned?entries.map(e=>({...e,pinned:false})):entries;
        return {countdowns:next.some(e=>e.id===item.id)?next.map(e=>e.id===item.id?item:e):[...next,item]};
    });
    return <aside className="board-countdowns" aria-label="倒计时"><header><h2><Timer size={18}/>倒计时</h2><div>
        <FinanceFilterMenu compact label="时间格式" value={format} buttonClassName="bc-format-trigger"
            options={[...new Set(['年月天','总天数','周和天',format])].map(value=>({value,label:value}))}
            onChange={next=>{if(next!==format)void save(()=>({format:next}));}}/>
        <button ref={addButton} id="board-countdown-add" className="bc-add" type="button" aria-label="添加倒计时" title="添加倒计时" onClick={open}><Plus size={15}/><span>添加</span></button>
    </div></header>
    {!entries.length&&<button className="bc-empty" onClick={open}>添加第一个倒计时</button>}
    <ol>{items.map(({entry,end},index)=><li key={entry.id} data-size={entry.size??settings.countdownSize}
        data-drop={dropMark?.id===entry.id?(dropMark.after?'after':'before'):undefined}>
      <button id={'board-countdown-entry-'+entry.id} className="bc-row" draggable={!entry.pinned} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onClick={event=>{opener.current=event.currentTarget;setDraft(entry);}}
        onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',entry.id);setDragId(entry.id);}}
        onDragEnd={endDrag}
        onDragOver={e=>{
            if(!dragId||dragId===entry.id||entry.pinned){if(dropMark)setDropMark(null);return;}
            e.preventDefault();e.dataTransfer.dropEffect='move';
            const rect=e.currentTarget.getBoundingClientRect(),after=e.clientY>=rect.top+rect.height/2;
            if(dropMark?.id!==entry.id||dropMark.after!==after)setDropMark({id:entry.id,after});
        }}
        onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDropMark(null);}}
        onDrop={e=>{
            e.preventDefault();const rect=e.currentTarget.getBoundingClientRect();
            if(dragId)void reorder(dragId,entry.id,e.clientY>=rect.top+rect.height/2);
            endDrag();
        }}
        onKeyDown={e=>{
            if(!e.altKey||entry.pinned||!['ArrowUp','ArrowDown'].includes(e.key))return;
            e.preventDefault();const down=e.key==='ArrowDown',other=items[index+(down?1:-1)];
            if(other&&!other.entry.pinned)void reorder(entry.id,other.entry.id,down);
        }}>
        <span className="bc-text"><span className="bc-title"><strong>{entry.title}</strong>{entry.pinned&&<small> · 置顶</small>}</span><span className="bc-date">{entry.calendar==='lunar'?dateLabel(end,true):entry.repeat==='monthly'?'每月'+Number(entry.date.slice(8))+'日':entry.repeat==='yearly'?'每年'+Number(entry.date.slice(5,7))+'月'+Number(entry.date.slice(8))+'日':dateLabel(end)}{' · 周'+'日一二三四五六'[end.getUTCDay()]}{entry.time&&' · '+entry.time}</span></span>
        <span className="bc-duration"><CountdownValue entry={entry} day={day} end={end} format={entry.unit||format}/></span>
    </button></li>)}</ol>
    {draft&&<CountdownEditor entry={draft} existing={entries.some(e=>e.id===draft.id)} categories={categories}
        onCreateCategory={name=>save(current=>({countdownCategories:[...new Set([...(current.countdownCategories??[]),name])]}))}
        onClose={()=>setDraft(null)} onSave={commit}/>}
    </aside>;
}
