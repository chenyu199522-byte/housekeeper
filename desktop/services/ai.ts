export const aiLanguageName=(lang:string)=>({zh:'简体中文 (Simplified Chinese)',en:'English',it:'Italian',fr:'French',es:'Spanish',de:'German'}[lang.split(/[-_]/)[0]]||'简体中文 (Simplified Chinese)');
export class AIRequestError extends Error {}
export const aiErrorText = (error: unknown) => error instanceof AIRequestError ? error.message : 'AI 返回内容无效，请稍后重试。';
export async function generateAI(apiKey:string,prompt:string,options:{signal?:AbortSignal;model?:string;json?:boolean;webSearch?:boolean;test?:boolean;language?:string}={}) {
 if(!apiKey.trim()) throw new AIRequestError('请先在设置 → 系统中填写 GPT API 密钥。');
 if(!window.katanos?.generateAI) throw new AIRequestError('请使用更新后的 Housekeeper 桌面版连接 GPT。');
 const {signal,...request}=options;
 const requestId=signal?crypto.randomUUID():undefined;
 if(signal?.aborted)throw new AIRequestError('已取消发送。');
 const cancel=()=>{if(requestId)void window.katanos?.cancelAI?.(requestId)?.catch(()=>{});};
 signal?.addEventListener('abort',cancel,{once:true});
 try {
   const result=await window.katanos.generateAI({apiKey,prompt,...request,...(requestId?{requestId}:{})});
   if(signal?.aborted)throw new AIRequestError('已取消发送。');
   if(!result.ok || !result.text) throw new AIRequestError(result.error||'OpenAI 未返回文本。');
   return {text:result.text,sources:result.sources||[]};
 } finally {
   signal?.removeEventListener('abort',cancel);
 }
}
