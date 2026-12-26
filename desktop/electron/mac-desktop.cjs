'use strict';

// Keep the native Edit menu for Cocoa text input, dictation and standard accelerators.
// The close and quit commands both pass through the existing renderer save handlers.
function macMenu(lang, showWindow) {
  const text = (zh, en) => lang === 'zh' ? zh : en;
  return [
    { label:'Housekeeper', submenu:[
      { role:'about', label:text('关于 Housekeeper', 'About Housekeeper') },
      { type:'separator' },
      { role:'services', label:text('服务','Services') },
      { type:'separator' },
      { role:'hide', label:text('隐藏 Housekeeper','Hide Housekeeper') },
      { role:'hideOthers', label:text('隐藏其他','Hide Others') },
      { role:'unhide', label:text('全部显示','Show All') },
      { type:'separator' },
      { role:'quit', accelerator:'Command+Q', label:text('退出 Housekeeper','Quit Housekeeper') },
    ]},
    { label:text('编辑','Edit'), submenu:[
      { role:'undo', label:text('撤销','Undo') },
      { role:'redo', label:text('重做','Redo') },
      { type:'separator' },
      { role:'cut', label:text('剪切','Cut') },
      { role:'copy', label:text('复制','Copy') },
      { role:'paste', label:text('粘贴','Paste') },
      { role:'pasteAndMatchStyle', label:text('粘贴并匹配样式','Paste and Match Style') },
      { role:'selectAll', label:text('全选','Select All') },
    ]},
    { role:'windowMenu', label:text('窗口','Window'), submenu:[
      { label:text('显示主窗口','Show Main Window'), click:showWindow },
      { role:'minimize', accelerator:'Command+M', label:text('最小化','Minimize') },
      { role:'togglefullscreen', accelerator:'Control+Command+F', label:text('切换全屏','Toggle Full Screen') },
      { type:'separator' },
      { role:'close', accelerator:'Command+W', label:text('关闭窗口','Close Window') },
    ]},
  ];
}

// macOS fullscreen transitions finish asynchronously. A second button press
// during a transition must not start another transition before its event.
function macFullscreen(win, publish) {
  let pending;
  let desired;
  function set(enabled) {
    desired = enabled;
    if (pending !== undefined || win.isDestroyed()) return;
    if (win.isFullScreen() === enabled) { desired = undefined; return; }
    pending = enabled;
    win.setFullScreen(enabled);
  }
  function completed(enabled) {
    const queued = pending !== undefined ? desired : undefined;
    pending = desired = undefined;
    if (queued !== undefined && queued !== enabled) {
      set(queued);
    } else {
      publish(enabled);
    }
  }
  win.on('enter-full-screen', () => completed(true));
  win.on('leave-full-screen', () => completed(false));
  return {set, get:()=>desired ?? win.isFullScreen()};
}
module.exports = {macMenu, macFullscreen};
