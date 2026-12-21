import {registerReminders} from './reminders.mjs';
import {registerJobs} from './jobs.mjs';
registerReminders();
registerJobs();
// No global side panel. Call both APIs in the toolbar gesture to preserve
// user activation. Chrome processes these requests in dispatch order.
export function openForTab(tab) {
  const tabId=tab?.id;
  if(!Number.isInteger(tabId)||tabId<0)return;
  const path='popup.html?tab='+tabId;
  const configured=chrome.sidePanel.setOptions({tabId,path,enabled:true});
  const opened=chrome.sidePanel.open({tabId});
  return Promise.all([configured,opened]).catch(()=>{
    console.warn('无法打开优惠侧栏，请在普通网页中重试。');
  });
}
chrome.action.onClicked.addListener(openForTab);
// Losing the user-granted origin ends the panel. A same-site SPA route
// or a switch to another tab keeps the original panel registration intact.
chrome.tabs.onUpdated.addListener((tabId,delta,tab)=>{
  if(delta.status!=='loading'||tab.url)return;
  chrome.sidePanel.getOptions({tabId}).then(opts=>{
    if(opts?.enabled && opts.path==='popup.html?tab='+tabId)
      return chrome.sidePanel.setOptions({tabId,enabled:false});
  }).catch(()=>{});
});
