import type {CardOffer} from './cardOffers';
import {merchantLabel} from './merchant-names.mjs';
import {translatePhrase} from './offer-phrases.mjs';

type Named = Pick<CardOffer,'merchant'|'merchantZh'|'category'> & {title?:string};
export function merchantDisplay(o:Named) {
  const raw=o.merchant?.trim()||o.title?.trim()||'';
  const label=merchantLabel(raw);
  const en=label?.en||raw;
  return {en,zh:o.merchantZh||label?.zh||'',kind:label?.kind||o.category||'',raw};
}
const han=/[\u3400-\u9fff]/;
const english=/[a-z]{2,}/i;
const matchesName=(line:string,name?:string)=>!!line&&!!name&&line.normalize('NFKC')===name.normalize('NFKC');
const lines=(s:string)=>s.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
const dateLine=/^Expires:?\s+(\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4}))\.?$/i;
const cnDate=/(?:到期日?|有效期至|截止日期|截止)[：:\s]*([0-9]{1,2}\/[0-9]{1,2}\/(?:[0-9]{4}|[0-9]{2}))[。.]?$/;
export const machineType=(o:CardOffer)=>o.translationZh?o.translationOrigin==='dot'?'dot':'machine':
  o.terms&&o.source&&!o.corrected&&english.test(o.terms)&&!han.test(o.terms)&&localLines(o).every(x=>!!x.zh)?'machine':'other';

function localLines(o:CardOffer){
  const split=lines(o.terms||'');
  if(split.length>1&&matchesName(split[0],o.merchant))split.shift();
  return split.map(en=>({en,zh:translatePhrase(en) as string|undefined}));
}

// Never pair unrelated sentences based on punctuation. A trailing date is only
// detached when the literal date agrees. Always retain the unedited original.
export function offerReading(o:CardOffer){
  const raw=o.terms||'';
  const name=merchantDisplay(o);
  const bank=!!o.source&&!o.corrected;
  const src=lines(raw);
  const head=src.length>1&&matchesName(src[0],name.raw)?src.shift():'';
  const title=head&&!matchesName(head,name.en)?head:'';
  const original=src.join('\n');
  const chinese=han.test(original)&&(!english.test(original)||/^(?:每消费|消费满|消费达到|消费至少|每笔消费|每次消费)/.test(original));
  if(!o.translationZh){
    if(!bank||chinese||!english.test(raw))return {source:'',title,rows:[{en:original,zh:''}],chinese};
    const pairs=localLines(o);
    return {source:pairs.some(x=>x.zh)?'本机翻译':'待翻译',title,chinese,
      rows:pairs.map(x=>({en:x.en,zh:x.zh||'暂无可靠译文，请核对原文。'}))};
  }
  const source=o.translationOrigin==='dot'?'Dot 核译':o.translationOrigin==='chrome'?'Chrome 机翻':'API 翻译';
  const zh=lines(o.translationZh);
  if(zh.length>1&&[name.en,name.raw,name.zh].some(x=>matchesName(zh[0],x)))zh.shift();
  const translated=zh.join('\n');
  const expires=src.length>1?src.at(-1)?.match(dateLine):null;
  const sameDate=translated.match(cnDate);
  if(expires&&sameDate&&sameDate.index&&expires[1]===sameDate[1]){
    return {source,title,chinese,rows:[
      {en:src.slice(0,-1).join('\n'),zh:translated.slice(0,sameDate.index).trim()},
      {en:src.at(-1)!,zh:sameDate[0]}]};
  }
  // Preserve unsplit human translations if the source has different breaks.
  const rows=src.length===zh.length&&src.every((s,i)=>
    (s.match(/\d+/g)||[]).join('|')===(zh[i].match(/\d+/g)||[]).join('|'))?
    src.map((en,i)=>({en,zh:zh[i]})):[{en:original,zh:translated}];
  return {source,title,chinese,rows};
}
