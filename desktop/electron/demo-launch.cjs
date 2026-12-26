const {spawn} = require('node:child_process');
const path = require('node:path');
const {createDemoProfile}=require('./demo-isolation.cjs');

// Never clone process.argv, process.execArgv or process.env. In particular,
// do not pass a production profile switch, a key, or a debugging endpoint.
function launchOptions(app, language) {
  const env = {};
  for (const key of ['SystemRoot','WINDIR','SystemDrive','TEMP','TMP','TMPDIR','LANG','LC_ALL',
    'DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','XAUTHORITY']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  // Only the selected UI language crosses the profile boundary.
  if (language==='en'||language==='zh') env.HK_DEMO_LANGUAGE = language;
  const args = app.isPackaged ? [] : [app.getAppPath()];
  args.push('--housekeeper-demo');
  return [process.execPath,args,{
    cwd:path.dirname(process.execPath), env, detached:true, stdio:'ignore', windowsHide:false, shell:false,
  }];
}

let launching;
function openDemo(app, language) {
  if (launching) return launching;
  launching = new Promise((resolve,reject)=>{
    const [exe,args,options]=launchOptions(app,language);
    const profile=createDemoProfile();
    options.env.HK_DEMO_RESERVATION=profile.reservation;
    let child;
    const failed=()=>{profile.cleanup();reject(new Error('无法启动独立体验窗口。'));};
    try {child=spawn(exe,args,options);} catch {failed();return;}
    child.once('error',failed);
    child.once('exit',profile.cleanup);
    child.once('spawn',()=>{child.unref();resolve();});
  }).finally(()=>{launching=undefined;});
  return launching;
}
module.exports = {openDemo,launchOptions};
