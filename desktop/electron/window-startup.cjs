async function withFrameDeadline(frame) {
  let timeout;
  try {
    await Promise.race([
      frame,
      new Promise(resolve => { timeout = setTimeout(resolve, 1500); }),
    ]);
  } catch {
    // A failed compositor readback must not block opening or quitting.
  } finally {
    clearTimeout(timeout);
  }
}

function createWindowReveal(win, prepareFirstFrame) {
  let pending, capture;
  let quitting = false;
  function activate() {
    win.show();
    win.focus();
  }
  async function revealFirstFrame() {
    let mapped = false;
    let finished = false;
    async function capturePresentedPage() {
      // The now-mapped renderer can paint. An immediate copy request can reuse
      // a previously submitted loading frame or a partly updated tiled surface.
      await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      if (finished || quitting || win.isDestroyed()) return;
      const [width, height] = win.getContentSize();
      capture = win.webContents.capturePage({x: 0, y: 0, width, height}, {stayHidden: true, stayAwake: true});
      try { await capture; } finally { capture = undefined; }
    }
    try {
      // Windows can show Chromium's clear color as soon as the HWND is mapped.
      // Let the compositor present the ready page without exposing that frame.
      win.setOpacity(0);
      win.showInactive();
      mapped = true;
      await withFrameDeadline(capturePresentedPage());
    } catch {
      // Recovery and error pages must still open if compositor readback fails.
    } finally {
      finished = true;
      if (!quitting && !win.isDestroyed()) {
        win.setOpacity(1);
        if (!mapped || (win.isVisible() && !win.isMinimized())) activate();
      }
    }
  }
  function reveal() {
    if (quitting) return;
    if (pending) return pending;
    if (!prepareFirstFrame) return activate();
    prepareFirstFrame = false;
    pending = revealFirstFrame().finally(() => { pending = undefined; });
    return pending;
  }
  // Destroying the HWND during Chromium's GPU readback can crash on Windows.
  // The reveal deadline can expire before the native capture has completed.
  reveal.prepareToQuit = () => {
    quitting = true;
    if (capture) return withFrameDeadline(capture);
  };
  return reveal;
}

// A first paint can be the loading placeholder. A committed React page can
// also arrive before Electron has a drawable window. Wait for both.
function watchWindowStartup({ win, ipcMain, onCommit, wantsWindow, createSplash, showStartupError, finish }) {
  let painted = false;
  let committed = false;
  let done = false;
  let splash;
  const splashDelay = setTimeout(() => {
    if (wantsWindow()) splash = createSplash();
  }, 1500);
  const deadline = setTimeout(reveal, 10000);

  function cleanUp() {
    clearTimeout(splashDelay);
    clearTimeout(deadline);
    if (splash && !splash.isDestroyed()) splash.close();
  }
  function reveal() {
    if (done) return;
    done = true;
    clearTimeout(splashDelay);
    clearTimeout(deadline);
    const opening = !win.isDestroyed() && finish();
    if (opening) opening.then(cleanUp, cleanUp);
    else cleanUp();
  }
  win.once('ready-to-show', () => {
    painted = true;
    if (committed) reveal();
  });
  ipcMain.handle('katanos:signalReady', event => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) return;
    if (!committed) onCommit?.();
    committed = true;
    win.webContents.removeListener('did-fail-load', onFirstLoadError);
    if (painted) reveal();
  });
  function onFirstLoadError(_event, code, _description, _url, isMainFrame) {
    if (!isMainFrame || code === -3) return; // A superseded navigation can still succeed.
    win.webContents.removeListener('did-fail-load', onFirstLoadError);
    showStartupError();
    reveal();
  }
  win.webContents.on('did-fail-load', onFirstLoadError);
  win.once('closed', () => {
    done = true;
    cleanUp();
    ipcMain.removeHandler('katanos:signalReady');
  });
}

module.exports = { createWindowReveal, watchWindowStartup };
