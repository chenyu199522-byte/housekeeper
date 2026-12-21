import React,{useLayoutEffect,useRef,useState} from 'react';

type Props={
    title:string;
    options:string[];
    selected:string;
    onSelect:(value:string)=>void;
    onClose:()=>void;
    onCreate?:(value:string)=>Promise<boolean>;
};
export default function CountdownPicker({title,options,selected,onSelect,onClose,onCreate}:Props){
    const dialog=useRef<HTMLDialogElement>(null);
    const [creating,setCreating]=useState(false),[name,setName]=useState('');
    const [saving,setSaving]=useState(false),[error,setError]=useState('');
    useLayoutEffect(()=>{
        const el=dialog.current!;
        const opener=document.activeElement;
        el.showModal();
        el.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
        return ()=>{
            el.close();
            if(opener instanceof HTMLElement&&opener.isConnected)opener.focus({preventScroll:true});
        };
    },[]);
    const add=async()=>{
        const value=name.trim();
        if(!value||saving||!onCreate)return;
        if(options.includes(value)){onSelect(value);return;}
        setSaving(true);
        try{if(await onCreate(value)){onSelect(value);return;}}
        catch{/* Keep the pending name available for retry. */}
        finally{setSaving(false);}
        setError('分类未保存，请重试。');
    };
    return <dialog className="bc-dialog bc-picker" ref={dialog} aria-label={title}
        onCancel={e=>{e.preventDefault();e.stopPropagation();if(!saving)onClose();}}>
        <div className="bc-picker-heading"><h3>{title}</h3>
            {onCreate&&!creating&&<button type="button" onClick={()=>setCreating(true)}>新建</button>}
            <button type="button" disabled={saving} onClick={onClose}>关闭</button>
        </div>
        {creating&&<form onSubmit={e=>{e.preventDefault();void add();}}>
            <label>分类名称<input autoFocus required maxLength={32} value={name} onChange={e=>setName(e.target.value)}/></label>
            <button disabled={saving||!name.trim()}>添加</button>
            {error&&<span role="alert">{error}</span>}
        </form>}
        <div className="bc-options">{options.map(option=><button key={option} type="button" disabled={saving}
            aria-pressed={option===selected} onClick={()=>onSelect(option)}>
            {option}{option===selected&&<span aria-hidden="true">✓</span>}
        </button>)}</div>
    </dialog>;
}
