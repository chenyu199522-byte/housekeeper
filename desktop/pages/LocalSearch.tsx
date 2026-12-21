import React, {useRef} from 'react';
import {Search, X} from 'lucide-react';
import './local-search.css';

export {searchText} from '../services/searchText';

interface LocalSearchProps {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  count: number;
  total: number;
  clearLabel: string;
  onReset?: () => void;
}

/** Local filters never call the remote search service or persist input. */
export function LocalSearch({label, placeholder, value, onChange, count, total, clearLabel, onReset}: LocalSearchProps) {
  const input=useRef<HTMLInputElement>(null);
  function clear() {
    if(onReset) onReset();
    else onChange('');
    input.current?.focus();
  }
  return <div className="hk-local-search">
    <Search size={16} aria-hidden="true"/>
    <input ref={input} type="search" aria-label={label} placeholder={placeholder || label} autoComplete="off"
      value={value} onChange={e=>onChange(e.target.value)} onKeyDown={e=>{
        if (e.key!=='Escape'||e.nativeEvent.isComposing||(!value&&!onReset)) return;
        e.stopPropagation(); e.preventDefault(); clear();
      }}/>
    <span role="status" aria-live="polite" aria-atomic="true">{count} / {total}</span>
    {(value || onReset) && <button type="button" aria-label={clearLabel} title={clearLabel} onClick={clear}>
      <X size={15} aria-hidden="true"/>
    </button>}
  </div>;
}
