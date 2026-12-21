// Login belongs to this Windows user, independent of profile backup and AI settings.
// Only manage the dedicated tray entry. Never repurpose a user's other launch entry.
const path=require('node:path').win32;
const name = (require('../package.json').housekeeperAppId || 'app.yu.housekeeper') + '.background';
const background = '--bank-import-background';

function installLoginStart({ipcMain,app,getWindow,platform,execPath,isolated,packagedLocation=false}) {
  const installation=execPath;
  const available = platform==='win32' && app.isPackaged && !isolated &&
    path.isAbsolute(execPath) && path.basename(execPath).toLowerCase()==='housekeeper.exe' &&
    packagedLocation;
  const options = () => ({path:installation,args:[background]});
  const status = () => {
    if (!available) return 'unavailable';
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
    if (typeof enabled!=='boolean' || !available) throw new Error('启动项设置不可用。');
    const win = getWindow();
    if (!win?.isVisible() || !win.isFocused()) throw new Error('请在个人管家窗口中操作。');
    const before = status();
    if (before==='other') throw new Error('已有其他启动项，请在 Windows 中查看。');
    if (before===(enabled?'enabled':'off')) return before;
    app.setLoginItemSettings({...options(),name,openAtLogin:enabled,enabled});
    // Electron's setter returns void. Report only the observed state.
    return status();
  });
}
module.exports = {installLoginStart};
