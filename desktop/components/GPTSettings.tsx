import React,{useEffect,useRef,useState} from 'react';
import {ExternalLink,KeyRound,PlugZap} from 'lucide-react';
import type {User} from '../types';
import {bankRewardsName} from '../services/financeButtonAppearance';
import {generateAI,aiErrorText} from '../services/ai';
import {isEncryptedSecret} from '../services/secrets';
import {startActivity,finishActivity,verifyOwner} from '../services/assistantActivity';
export default function GPTSettings({user,onChange}:{user:User;onChange:(key:keyof User,value:any)=>void}) {
 const [testing,setTesting]=useState(false),[result,setResult]=useState<{ok:boolean;text:string}|null>(null);
 const request=useRef(0);
 const pending=useRef<AbortController|null>(null);
 useEffect(()=>{
   request.current++;setTesting(false);setResult(null);
   return()=>{request.current++;pending.current?.abort();pending.current=null;};
 },[user.id,user.apiKey,user.aiModel]);
 const test=async()=>{
  if(pending.current)return;
  const controller=new AbortController();pending.current=controller;
  const id=++request.current;setTesting(true);setResult(null);
  let eventId:string|undefined;
  let status:'ok'|'failed'|'cancelled'='cancelled';
  try {
    eventId=await startActivity(user.id,{source:'api',module:'GPT 设置',action:'测试连接',
      summary:'检查当前 GPT 连接',details:'仅请求回复固定测试短句，不附带个人资料或业务记录。'});
    if(id!==request.current||controller.signal.aborted)return;
    verifyOwner(user.id);
    status='failed';
    await generateAI(user.apiKey||'','Reply with OK only.',{test:true,language:"en",model:user.aiModel,signal:controller.signal});
    if(id!==request.current||controller.signal.aborted)return;
    verifyOwner(user.id);
    status='ok';
    setResult({ok:true,text:'连接成功。若刚修改了密钥，请保存更改。'});
  } catch(error){
    if(id===request.current)setResult({ok:false,text:eventId?aiErrorText(error):'无法记录本次操作，未发送连接测试。'});
  } finally {
    if(eventId) {
      try { await finishActivity(user.id,eventId,{status:controller.signal.aborted?'cancelled':status}); }
      catch { if(id===request.current)setResult({ok:false,text:status==='ok'?'连接成功，但本机操作回执未保存。':'连接未确认，本机操作回执未保存。'}); }
    }
    if(id===request.current){pending.current=null;setTesting(false);}
  }
 };
 return <section className="p-6 bg-white/5 rounded-2xl border border-white/10 space-y-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-base font-bold text-white flex items-center gap-2"><KeyRound size={18}/>OpenAI / GPT API</h3><a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer" className="text-sm text-indigo-300 flex items-center gap-1">管理 GPT 密钥<ExternalLink size={14}/></a></div>
  <p className="text-sm text-slate-300">当前个人资料的 AI 助手共用此连接。日记、日程、财务、工作收入、地点和{bankRewardsName(user)}均可先查看发送内容。地点和{bankRewardsName(user)}可联网搜索。</p>
  <p className="text-sm text-slate-300">连接测试仅发送测试短句。自动解读由「每日简报」单独授权，助手录入和资料导出无需密钥。</p>
  <label className="block text-sm text-slate-200">GPT API 密钥<input aria-label="GPT API 密钥" type="password" autoComplete="off" spellCheck={false} value={isEncryptedSecret(user.apiKey)?'':user.apiKey||''} onChange={e=>onChange('apiKey',e.target.value)} placeholder={isEncryptedSecret(user.apiKey)?'已加密保存，输入新密钥可替换':'sk-…'} className="mt-2 w-full bg-slate-900/50 border border-white/15 rounded-xl px-4 py-3 text-white font-mono"/></label>
  {user.apiKey&&<button className="text-xs text-rose-300" onClick={()=>onChange('apiKey','')}>移除密钥（保存后生效）</button>}
  <p className="text-xs text-slate-400">模型由应用请求，是否可用取决于服务端。API 用量单独计费。桌面版使用系统加密保存密钥。</p>
  <button onClick={test} disabled={testing||!user.apiKey} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-white disabled:opacity-50"><PlugZap size={16}/>{testing?'正在测试连接…':'测试连接'}</button>
  {result&&<p role="status" className={`text-sm ${result.ok?'text-emerald-300':'text-rose-300'}`}>{result.text}</p>}
 </section>;
}
