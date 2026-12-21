import React from 'react';
const colors=[['a8d8ff','529efc','2858ce','112d83'],['ffe4bd','ffab63','f66944','ac3922'],['aaf8e3','57d7be','13a88e','07584e'],['fff0ae','f7c45e','e79939','a1522f'],['f5cbff','c790ff','9259ea','4e37ab'],['ffcac6','ff8f94','ec4769','992954'],['bce7ff','64c5ff','448df4','3441b8'],['dde6ff','a8b5dc','697ca5','3c4866']];
export default function Art({type=0,size=105}){
  const palette=colors[type].map(c=>'#'+c)
  const key=React.useId().replace(/[^A-Za-z0-9]/g,'')
  const [p,q,r,s]=palette
  function grad(n,...c){return <linearGradient id={key+n} x1=".1" y1="0" x2=".65" y2="1">{c.map((v,i)=><stop key={i} offset={i/(c.length-1)} stopColor={v}/>)}</linearGradient>}
  const u=n=>'url(#'+key+n+')',f=u('body'),l=u('light'),d=u('dark'),w=u('white'),metal=u('metal')
  return <svg viewBox="0 0 120 120" width={size} height={size} fill="none" className="art" aria-hidden>
    <defs>{grad('body',p,q,r)}{grad('light','#ffffff',p,q)}{grad('dark',r,s)}{grad('white','#fff','#fafeff','#dde7f8')}{grad('metal','#fffde9','#ffcf77','#d48638')}{grad('wind','#304d69','#152435','#08111f')}</defs>
    {[
      <g>
        <rect x="41" y="20" width="38" height="31" rx="9" stroke={d} strokeWidth="8"/>
        <rect x="42" y="19" width="36" height="30" rx="9" stroke={l} strokeWidth="6"/>
        <rect x="9" y="33" width="102" height="70" rx="15" fill={d}/>
        <rect x="9" y="32" width="102" height="67" rx="15" fill={f} stroke={q}/>
        <path d="M10 49h100v9q-2 17-50 19T10 59" fill={s} opacity=".55"/>
        <path d="M9 48q0-16 16-16h70q16 0 16 16v8q-1 13-51 16Q9 70 9 55z" fill={l} stroke={p} strokeWidth="1.25"/>
        <rect x="50" y="59" width="20" height="21" rx="6" fill="#17408e" opacity=".55"/><rect x="51" y="58" width="18" height="20" rx="5" fill={metal}/><path d="M56 68h8" stroke="#a6672a" strokeWidth="3" strokeLinecap="round"/>
      </g>,
      <g>
        <circle cx="60" cy="62" r="48" fill={d}/><circle cx="60" cy="58" r="47" fill={f} stroke={p} strokeWidth="1.5"/><circle cx="60" cy="58" r="38" fill={w} stroke="#b5421d60" strokeWidth="2"/>
        {Array.from({length:12},(_,k)=><path key={k} d="M60 25v4" transform={'rotate('+(k*30)+' 60 58)'} stroke={k%3===0?s:'#b6b4c2'} strokeWidth="3.2" strokeLinecap="round"/>)}
        <path d="M44 45L60 58l19-17" stroke="#333952" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/><path d="M60 58l-6 26" stroke={r} strokeWidth="2.3" strokeLinecap="round"/><circle cx="60" cy="58" r="4.7" fill={r}/>
      </g>,
      <g>
        {[14,85].map(x=><rect key={x} x={x} y="75" rx="6" width="21" height="26" fill="#414959"/>)}
        <rect x="4" y="49" width="112" height="9" rx="4.5" fill={f}/>
        <path d="M12 60l14-29q4-9 15-9h38q12 0 16 9l14 29v23H12Z" fill={f} stroke={p}/>
        <path d="M24 52l9-19q2-5 9-5h36q7 0 9 5l9 19Q59 49 24 52" fill={u('wind')}/>
        <path d="M53 29h18L49 51H32z" fill="#adf5fb" opacity=".2"/>
        <path d="M9 68q0-15 17-15h68q17 0 17 15v14q0 10-11 10H20Q9 92 9 82Z" fill={f} stroke={p} strokeWidth="1.4"/>
        <path d="M20 64q21-2 21 9H24q-7-2-4-9m80 0q-21-2-21 9h17q7-2 4-9" fill={w}/>
        <rect x="35" y="81" width="50" height="7" rx="3.5" fill={s}/><path d="M55 66h10l-5 5z" fill="#f7ffff"/>
      </g>,
      <g>
        <path d="M13 35L60 12l47 23-47 26Z" fill={l} stroke={p} strokeWidth="1.3"/>
        <path d="M13 35L60 60v50L17 88q-4-2-4-8Z" fill={f}/><path d="M107 35L60 60v50l43-22q4-2 4-8Z" fill={d}/>
        <path d="M34 25L47 19l46 24v19l-13 7V50Z" fill="#fff3cd" opacity=".88"/>
        <path d="M22 61l26 13v15L22 76z" fill={w}/><path d="M27 67l14 7m-14-3 9 5" stroke={s} strokeWidth="1.8"/>
      </g>,
      <g>
        <g transform="rotate(10 60 60)"><rect x="25" y="12" width="72" height="94" rx="13" fill={d}/><rect x="23" y="10" width="73" height="92" rx="13" fill={f} stroke={p}/></g>
        <g transform="rotate(-8 60 60)"><rect x="15" y="20" width="72" height="85" rx="11" fill={w} stroke="#fffc"/><path d="M29 40h40M29 51h33M29 62h16" stroke={q} strokeWidth="5" strokeLinecap="round"/></g>
        <g transform="rotate(37 82 60)"><rect x="72" y="14" width="19" height="73" rx="6" fill={d}/><rect x="72" y="14" width="14" height="73" rx="5" fill={l}/><rect x="72" y="27" width="19" height="7" fill={metal}/><path d="M72 85h19L82 105Z" fill="#ffdcac"/><path d="M77 96h10l-5 9Z" fill={s}/></g>
      </g>,
      <g>
        <path d="M39 46V30a21 21 0 0 1 42 0v16" stroke={l} strokeWidth="8"/>
        <path d="M23 32h72l12 60q1 12-13 12H26q-13 0-12-11Z" fill={d}/><path d="M20 32h68l9 59q2 11-9 11H22q-11 0-10-11Z" fill={f} stroke={p}/>
        <path d="M34 45v8a20 20 0 0 0 40 0v-8" stroke={s} opacity=".3" strokeWidth="9" strokeLinecap="round"/><path d="M34 44v7a20 20 0 0 0 40 0v-7" stroke={w} strokeWidth="6" strokeLinecap="round"/>
      </g>,
      <g>
        {[[11,70],[48,53],[85,32]].map(([x,y],i)=><g key={x}><rect x={x} y={y} width="24" height={106-y} rx="6" fill={d}/><rect x={x} y={y} width="21" height={103-y} rx="6" fill={i===2?f:l} stroke={p}/></g>)}
        <path d="M14 52l29-21 17 4 30-23M73 11l18 1-4 15" stroke="#8ff0d0" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round"/>
      </g>,
      <g><rect x="13" y="16" width="94" height="92" rx="24" fill={d}/><rect x="13" y="12" width="94" height="92" rx="24" fill={f} stroke={p}/>
        {[[30,50],[57,75],[84,43]].map(([y,x])=><g key={x}><path d={'M29 '+y+'h62'} stroke={s} strokeWidth="6" strokeLinecap="round"/><circle cx={x} cy={y+2} r="10.4" fill={s} opacity=".52"/><circle cx={x} cy={y} r="10" fill={w}/></g>)}</g>
    ][type]}
  </svg>
}
