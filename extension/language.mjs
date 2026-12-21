import {localSummary,localTranslation,englishTerms,checked,chromeStatus,openTranslator} from './translation.mjs';
import {merchantLabel} from './merchant-names.mjs';

export function merchantName(o,cache){
  const known=merchantLabel(o.merchant)?.zh;
  if(known)return known;
  if(cache?.merchant===o.merchant)return checked(o.merchant,cache.merchantZh,true);
}

// Keep the original packet unmodified for "原文" export. Only accepted
// translations are serialized. Status and diagnostics stay in this window.
function prepare(o,prior){
  const row={o};
  if(englishTerms(o)){
    const local=localTranslation(o);
    const zh=local||(prior?.terms===o.terms&&checked(o.terms,prior.zh));
    if(zh)o.chromeZh=zh;
    row.body=zh?'ok':'pending';
    row.source=local?'本机规则':zh?'已缓存':'Chrome';
  }
  if(/[a-z]/i.test(o.merchant)&&!/[\u3400-\u9fff]/.test(o.merchant)){
    const name=merchantName(o,prior);
    if(name&&!checked(o.merchant,name,true))row.reference=name;
    else{
      if(name)o.merchantZh=name;
      row.name=name?'ok':'pending';
    }
  }
  return row;
}

const needs=state=>state&&state!=='ok';
const pending=row=>needs(row.body)||needs(row.name);

function progress(rows){
  function count(key){
    const stats={ok:0,pending:0,invalid:0,failed:0,unchanged:0,total:0};
    for(const row of rows)if(row[key]){stats[row[key]]++;stats.total++;}
    return stats;
  }
  const b=count('body'),n=count('name');
  const details=[];
  if(b.total){
    details.push('英文条款已检查 '+(b.total-b.pending)+' / '+b.total+' · 译文通过 '+b.ok);
    if(b.total!==b.ok)details.push('校验未通过 '+b.invalid+' · 翻译失败 '+b.failed+' · 未处理 '+b.pending);
  }else details.push('没有待翻译的英文条款。');
  if(n.total){
    details.push('商家译名 '+n.ok+' / '+n.total+(n.unchanged?' · 保留原名 '+n.unchanged:''));
    if(n.invalid+n.failed+n.pending)details.push('店名校验未通过 '+n.invalid+' · 失败 '+n.failed+' · 未处理 '+n.pending);
  }
  return details.join('\n');
}

const bodyErrors={invalid:'条款校验未通过，已保留原文',failed:'条款翻译失败，可重试'};
const nameErrors={invalid:'店名校验未通过，保留原名',failed:'店名翻译失败，可重试',unchanged:'Chrome 未提供中文店名'};
function bodyText(value,o){
  const lines=value.split(/\r\n?|\n/);
  if(lines.length>1&&[o.merchant,o.merchantZh].some(name=>name&&name.normalize('NFKC')===lines[0].trim().normalize('NFKC')))lines.shift();
  return lines.join('\n');
}
function renderOffer(row){
  const {o,article}=row;
  article.replaceChildren();
  function add(tag,text,className,lang){
    const el=document.createElement(tag);
    el.textContent=text;el.className=className;
    if(lang)el.lang=lang;
    article.append(el);
  }
  if(o.merchantZh||row.reference)add('strong',o.merchantZh||row.reference,'name-zh','zh-CN');
  add('strong',o.merchant,'name-en',row.name?'en':'');
  if(row.reference)add('small','参考译名仅供查看，导出保留商家原名','label');
  if(nameErrors[row.name])add('small',nameErrors[row.name],'warn');
  if(o.chromeZh){
    add('small','中文参考 · '+row.source,'label');
    add('p',bodyText(o.chromeZh,o),'zh','zh-CN');
  }else if(row.body){
    if(bodyErrors[row.body])add('small',bodyErrors[row.body],'warn');
    const label=localSummary(o);
    if(label){
      add('small','离线摘要 · 非全文','label');
      add('p',label,'zh','zh-CN');
    }
  }
  add('small',o.terms?'银行优惠原文':'优惠名称','label');
  add('p',bodyText(o.terms||o.title,o),'original');
}

export function bindTranslation({modal,card,text,update,cache}){
  const packet=JSON.parse(text);
  const rows=packet.offers.map(o=>prepare(o,card.translations?.[o.id]));
  const q=s=>modal.querySelector(s);
  const status=q('#translation-status'),start=q('#local-translate');
  const include=q('#with-zh'),file=q('textarea');
  const download=q('#download'),copy=q('#copy');
  const sample=q('#sample'),filter=q('#missing-only');
  let controller,unavailable=false,message='';
  const valid=()=>modal.open&&modal.contains(start);
  for(const row of rows){
    row.article=document.createElement('article');
    renderOffer(row);
    sample.append(row.article);
  }
  function filterRows(){
    filter.parentElement.hidden=!rows.some(pending);
    if(filter.parentElement.hidden)filter.checked=false;
    for(const row of rows)row.article.hidden=filter.checked&&!pending(row);
  }
  function refresh(){
    if(!valid())return;
    const hasZh=rows.some(({o})=>o.chromeZh||o.merchantZh);
    start.hidden=unavailable||!rows.some(pending);
    start.textContent=rows.some(r=>bodyErrors[r.body]||nameErrors[r.name])?'重试剩余项':'翻译剩余项';
    include.parentElement.hidden=!hasZh;
    const next=hasZh&&include.checked?JSON.stringify(packet,null,2):text;
    let sizeHint='';
    if(new TextEncoder().encode(next).length>1024*1024){
      include.checked=false;sizeHint='中英文件超过 1 MB，已改为仅导出完整原文。';
    }
    file.value=include.checked?next:text;update(file.value);
    status.textContent=[progress(rows),message,sizeHint].filter(Boolean).join('\n');
    filterRows();
  }
  include.onchange=refresh;
  filter.onchange=filterRows;
  refresh();
  modal.addEventListener('close',()=>controller?.abort(),{once:true});
  async function translate(){
    if(!valid())return;
    if(controller){controller.abort();return;}
    const jobs=rows.filter(pending);
    if(!jobs.length)return;
    controller=new AbortController();
    const {signal}=controller;
    let engine,changed=false;
    start.textContent='停止';message='';
    status.textContent=progress(rows)+'\n准备 Chrome 本机翻译…';
    copy.disabled=download.disabled=include.disabled=true;
    try{
      engine=await openTranslator(signal,f=>{
        if(valid())status.textContent=progress(rows)+'\n准备 Chrome 语言包 · '+Math.round(f*100)+'%';
      });
      for(const row of jobs){
        if(!valid()||signal.aborted)break;
        const {o}=row;
        if(needs(row.body)){
          const result=await engine.offer(o);
          if(!valid()||signal.aborted)break;
          if(result.zh){o.chromeZh=result.zh;changed=true;}
          row.body=result.error||'ok';
          renderOffer(row);
          status.textContent=progress(rows);
        }
        if(needs(row.name)){
          const result=await engine.merchant(o.merchant);
          if(!valid()||signal.aborted)break;
          if(result.zh){o.merchantZh=result.zh;changed=true;}
          row.name=result.error||'ok';
          renderOffer(row);
          status.textContent=progress(rows);
        }
      }
    }catch(err){
      message=signal.aborted?'已停止，已通过的译文仍可导出。':engine?'翻译已中断，可重试剩余项。':err.message;
    }finally{
      engine?.destroy();
      if(valid()&&changed){
        try{
          const translations={};
          for(const {o} of rows)if(o.chromeZh||o.merchantZh){
            translations[o.id]={merchant:o.merchant,terms:o.terms,zh:o.chromeZh,merchantZh:o.merchantZh};
          }
          await cache(translations);
        }catch{message='无法缓存译文，请核对卡片。本次仍可下载。';}
      }
      if(valid()){
        controller=null;copy.disabled=download.disabled=include.disabled=false;
        refresh();
      }
    }
  }
  start.onclick=translate;
  if(!start.hidden)chromeStatus().then(value=>{
    if(!valid()||controller||start.hidden)return;
    if(value==='unavailable'){
      unavailable=true;
      message='Chrome 本机翻译不可用。原文和已有译文仍可导出。';
      refresh();
    }else if(value==='available')void translate();
  });
}
