/** Only the isolated, ephemeral demo renderer can opt into a preview database. */
export const previewSizes = [5,6,7,8,9,10,13,15,20,30] as const;
export type PreviewArea='wallet'|'rewardAssets'|'cardFlow'|'bankOverview'|'bankRewards'|'long_term';
const sample = typeof window !== 'undefined' && window.katanos?.demoMode === true;
const storageKey='housekeeper-demo-size';
const focusKey='housekeeper-demo-area';
export function previewSize(){
  if(!sample) return 0;
  const count=Number(sessionStorage.getItem(storageKey));
  return previewSizes.find(n=>n===count)??13;
}
export function previewArea():PreviewArea|null{
  if(!sample)return null;
  const name=sessionStorage.getItem(focusKey);
  return name==='wallet'||name==='rewardAssets'||name==='cardFlow'||name==='bankOverview'||name==='bankRewards'||name==='long_term'?name:null;
}
export function switchPreview(count:number){
  if(!sample||!previewSizes.some(n=>n===count)||count===previewSize())return;
  sessionStorage.setItem(storageKey,String(count));
  sessionStorage.setItem(focusKey,'cardFlow');
  // Switching examples never erases the previous example or re-seeds a live profile.
  if(window.katanos?.reloadDemoPreview)void window.katanos.reloadDemoPreview();
  else window.location.reload();
}
