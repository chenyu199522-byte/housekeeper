// Electron uses DWM corners on Windows 11. Earlier Windows versions need a
// window region so the desktop can be seen and clicked through at the corners.
function roundedRegion(width, height) {
  const radius = Math.min(12, Math.floor(width / 2), Math.floor(height / 2));
  const rows = [];
  const middle = height - 2 * radius;
  if (middle > 0) rows.push({x:0, y:radius, width, height:middle});
  for (let y = 0; y < radius; y++) {
    const dy = radius - y - 0.5;
    const x = Math.round(radius - Math.sqrt(radius * radius - dy * dy));
    const span = width - 2 * x;
    if (span > 0) {
      rows.push({x, y, width:span, height:1}, {x, y:height - y - 1, width:span, height:1});
    }
  }
  return rows;
}

function installWindowCorners(win, screen) {
  let applied;
  let fullscreen = win.isFullScreen();
  let maximized = win.isMaximized();
  function update() {
    if (win.isDestroyed() || win.isMinimized()) return;
    if (fullscreen || maximized || win.isSnapped()) {
      if (applied !== 'square') {
        applied = 'square';
        win.setShape([]);
      }
      return;
    }
    const bounds = win.getBounds();
    const scale = screen.getDisplayMatching(bounds).scaleFactor;
    // A move to another DPI can require a new native region at the same DIP size.
    const key = `${bounds.width}/${bounds.height}/${scale}`;
    if (applied !== key) {
      applied = key;
      win.setShape(roundedRegion(bounds.width, bounds.height));
    }
  }
  // On Windows the event can precede the new isFullScreen() value, even when
  // the old and new bounds are identical and no later resize will fire.
  win.on('enter-full-screen', () => { fullscreen = true; update(); });
  win.on('leave-full-screen', () => { fullscreen = false; update(); });
  win.on('maximize', () => { maximized = true; update(); });
  win.on('unmaximize', () => { maximized = false; update(); });
  for (const event of ['resize','move','restore','show']) {
    win.on(event, update);
  }
  screen.on('display-metrics-changed', update);
  win.once('closed', () => screen.removeListener('display-metrics-changed', update));
  update();
}

module.exports = { installWindowCorners };
