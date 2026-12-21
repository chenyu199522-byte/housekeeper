/** Reject test markers anywhere in the original document before any accounting. */
export function hasBankTestMarker(value:unknown):boolean {
  if(Array.isArray(value))return value.some(hasBankTestMarker);
  if(!value||typeof value!=='object')return false;
  return Object.entries(value).some(([key,child])=>
    (['redacted','testonly','notimportable'].includes(key.toLowerCase())&&child!==false&&child!=null)||
    (key.toLowerCase()==='importable'&&child===false)||
    (key.toLowerCase()==='importpolicy'&&child==='NOTIMPORTABLE')||hasBankTestMarker(child));
}
