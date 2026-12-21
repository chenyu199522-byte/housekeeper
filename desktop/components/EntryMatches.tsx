import React from 'react';
import {CopyCheck, ArrowUpRight} from 'lucide-react';
import type {EntryMatch} from '../services/entryDuplicates';
import './entry-matches.css';

export default function EntryMatches({matches,busy,onOpen,confirmation}:{
  matches:EntryMatch[];
  busy:boolean;
  onOpen?:(id:string)=>void;
  confirmation?:string;
}) {
  if (!matches.length) return null;
  return <section className="hk-entry-matches" aria-label="疑似重复记录">
    <strong role="status"><CopyCheck size={16} aria-hidden="true"/>发现 {matches.length} 条可能重复的记录</strong>
    <ul>{matches.map(row=><li key={row.id}>
      <div>
        <b>{row.label}</b>
        <span>{row.reason}{row.inBatch?' · 同批新增':''}</span>
        {row.detail && <small>{row.detail}</small>}
      </div>
      {onOpen&&!row.inBatch&&<button type="button" disabled={busy} onClick={()=>onOpen(row.id)}>
        打开原记录 <ArrowUpRight aria-hidden="true" size={15}/>
      </button>}
    </li>)}</ul>
    {confirmation && <label key={JSON.stringify(matches)}>
      <input type="checkbox" name="separateEntry" disabled={busy} required/>
      {confirmation}
    </label>}
  </section>;
}
