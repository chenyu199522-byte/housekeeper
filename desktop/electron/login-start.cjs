// Login belongs to the current OS user, independent of profile backup and AI settings.
// Windows owns a dedicated tray entry. macOS registers the installed app itself.
const path=require('node:path').win32;
const publicName = (require('../package.json').housekeeperAppId || 'app.yu.housekeeper') + '.background';
const background = '--bank-import-background';

function installLoginStart({ipcMain,app,getWindow,platform,execPath,isolated,packagedLocation=false,legacy=false}) {
  const name=legacy?'com.katanos.app.background':publicName;
  const installation=execPath;
  const packaged = app.isPackaged && packagedLocation && !isolated;
  const windows = packaged && platform==='win32' &&
    path.isAbsolute(execPath) && path.basename(execPath).toLowerCase()==='housekeeper.exe';
  const mac = packaged && platform==='darwin';
  const options = () => ({path:installation,args:[background]});
  const status = () => {
    if (mac) {
      // A downloaded disk image, temporary test profile or translocated copy
      // must never become a permanent login item.
      if (!app.isInApplicationsFolder?.()) return 'unavailable';
      const item = app.getLoginItemSettings();
      if (item.status==='requires-approval') return 'disabled';
      if (item.status==='not-found') return 'unavailable';
      return item.openAtLogin ? 'enabled' : 'off';
    }
    if (!windows) return 'unavailable';
    const {launchItems} = app.getLoginItemSettings(options());
    if (!Array.isArray(launchItems)) throw new Error('无法读取 Windows 启动项。');
    const owned = launchItems.find(item=>item.name===name && item.scope==='user');
    if (!owned) return launchItems.length ? 'other' : 'off';
    if (owned.path?.toLowerCase()!==installation.toLowerCase() ||
        owned.args?.length!==1 || owned.args[0]!==background) return 'other';
    return owned.enabled ? 'enabled' : 'disabled';
  };
  ipcMain.handle('katanos:loginStartStatus', status);
  ipcMain.handle('katanos:setLoginStart', (_event,enabled) => {
    if (typeof enabled!=='boolean' || !(windows || mac)) throw new Error('启动项设置不可用。');
    const win = getWindow();
    if (!win?.isVisible() || !win.isFocused()) throw new Error('请在个人管家窗口中操作。');
    const before = status();
    if (before==='unavailable') throw new Error('启动项设置不可用。');
    if (before==='other') throw new Error('已有其他启动项，请在 Windows 中查看。');
    if (before===(enabled?'enabled':'off')) return before;
    if (mac) {
      // macOS does not support Windows command-line arguments or run-key names.
      if (enabled && before==='disabled') return before;
      app.setLoginItemSettings({openAtLogin:enabled});
    } else {
      app.setLoginItemSettings({...options(),name,openAtLogin:enabled,enabled});
    }
    // Electron's setter returns void. Report only the observed state.
    return status();
  });
}
module.exports = {installLoginStart};
