const path = require('node:path');
const {windowsSpeech} = require('./windows.cjs');

// Replace this factory to embed another offline recognizer implementing provider.d.ts.
// No settings, user content or IPC input can select an executable or provider module.
function localSpeechProvider(resources) {
  return windowsSpeech(resources ? path.join(resources,'Housekeeper.Speech.exe') : null);
}

function installSpeech({ipcMain, getWindow, profileMatches, provider}) {
  if (provider.offline !== true) throw Error('只允许本机离线语音引擎。');
  let active;
  let available;
  let checking;
  const focused = id => {
    const win = getWindow();
    return profileMatches(id) && win && !win.isDestroyed() && win.isVisible() && win.isFocused();
  };
  async function status() {
    if (!checking) checking = Promise.resolve().then(() => provider.languages())
      .then(list => [...new Set(list.filter(tag => typeof tag === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(tag)))])
      .catch(() => []).finally(() => { checking = null; });
    available = await checking;
    return {provider:provider.id,name:provider.name,offline:true,available:available.length > 0,
      languages:available,language:available[0] || null};
  }
  function cancel() {
    if (!active) return;
    const job = active;
    active = undefined;
    clearTimeout(job.timer);
    job.finish({status:'cancelled'});
    try { job.recognition.cancel(); } catch { /* Never log speech or provider diagnostics. */ }
  }
  async function listen(id,language) {
    // The non-recording status request must have completed first. Do not start delayed
    // recording after focus changes or a pending availability check resolves.
    if (!focused(id) || active || !available?.includes(language)) return {status:'unavailable'};
    const job = {};
    const cancelled = new Promise(resolve => { job.finish = resolve; });
    active = job;
    try {
      job.recognition = provider.start({language,onReady:() => {
        if (active === job && focused(id)) getWindow().webContents.send('katanos:assistantVoiceReady',id);
      }});
      job.timer = setTimeout(cancel,18000);
      const result = await Promise.race([job.recognition.result,cancelled]);
      if (active !== job || !focused(id) || result.status === 'cancelled') return {status:'cancelled'};
      if (result.status === 'recognized' && typeof result.text === 'string' && result.text.trim() && result.text.length <= 5000)
        return {status:'recognized',text:result.text.trim()};
      return {status:result.status === 'empty' ? 'empty' : 'unavailable'};
    } catch {
      if (active === job) cancel();
      return {status:'unavailable'};
    } finally {
      clearTimeout(job.timer);
      if (active === job) active = undefined;
    }
  }
  ipcMain.handle('katanos:assistantVoiceStatus',status);
  ipcMain.handle('katanos:listenAssistantVoice',(_event,id,language) => listen(id,language));
  ipcMain.handle('katanos:stopAssistantVoice',() => {
    try { active?.recognition.stop(); } catch { cancel(); }
  });
  ipcMain.handle('katanos:cancelAssistantVoice',cancel);
  return {cancel};
}
module.exports = {installSpeech, localSpeechProvider};
