const { app, BrowserWindow, ipcMain, globalShortcut, dialog, desktopCapturer, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { createCore } = require('./core');

function logError(where, err) {
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'client-error.log'),
      `[${new Date().toISOString()}] ${where}: ${(err && err.stack) || err}\n`
    );
  } catch {
    // ignore log failure
  }
}
process.on('uncaughtException', e => logError('uncaught', e));
process.on('unhandledRejection', e => logError('unhandled', e));

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
const cfgPath = [path.join(exeDir, 'config.json'), path.join(__dirname, 'config.json')].find(p => fs.existsSync(p));
let initial = {};
try {
  if (cfgPath) initial = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
} catch (e) {
  logError('config.json tidak valid', e);
}

const core = createCore({ dir: app.getPath('userData'), defaults: initial });

let win;
let mode = 'locked';
let runId = 0;
let lastSrv = null;

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

async function connectToServer() {
  const my = ++runId;
  const srv = await core.findServer(
    msg => {
      if (my === runId) send('status', msg);
    },
    () => my !== runId
  );
  if (!srv || my !== runId) return;
  lastSrv = srv;
  if (!core.isProvisioned()) {
    try {
      await core.fetchServerDefaults(srv.host, srv.port);
    } catch (e) {
      logError('fetchServerDefaults', e);
    }
  }
  if (my !== runId) return;
  const s = core.get();
  send('config', {
    unit: s.unitName,
    host: srv.host,
    port: srv.port,
    onlineServerUrl: s.onlineServerUrl || '',
    clientToken: s.clientToken || '',
    warnMinutes: s.warnMinutes || 5,
    fixed: !!srv.fixed,
  });
}

function applyMode(m) {
  if (!win) return;
  mode = m;
  if (m === 'locked' || m === 'video') {
    win.setFocusable(true);
    win.setIgnoreMouseEvents(false);
    win.setSkipTaskbar(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setFullScreen(true);
    win.setKiosk(true);
    win.show();
    win.moveTop();
    win.focus();
  } else if (m === 'running') {
    win.setKiosk(false);
    win.setFullScreen(false);
    win.hide();
  } else if (m === 'warn') {
    win.setKiosk(false);
    win.setFullScreen(false);
    win.setFocusable(false);
    win.setBounds({ x: 12, y: 12, width: 270, height: 92 });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setSkipTaskbar(true);
    win.setIgnoreMouseEvents(true);
    win.showInactive();
  }
}

async function createWindow() {
  win = new BrowserWindow({
    fullscreen: true,
    frame: false,
    show: false,
    backgroundColor: '#070b1a',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  win.on('close', e => {
    if (!app.isQuitting) e.preventDefault();
  });
  win.on('blur', () => {
    if (mode === 'locked' || mode === 'video') win.focus();
  });
  await win.loadFile(path.join(__dirname, 'lock.html'));
  applyMode('locked');
  connectToServer();
}

ipcMain.handle('capture-screen', async (_, width) => {
  try {
    const d = screen.getPrimaryDisplay();
    const w = Math.min(1920, Math.max(480, parseInt(width, 10) || 960));
    const h = Math.max(1, Math.round((w * d.size.height) / d.size.width));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
    const src = sources.find(x => String(x.display_id) === String(d.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) return null;
    const sz = src.thumbnail.getSize();
    return { data: src.thumbnail.toJPEG(55).toString('base64'), w: sz.width, h: sz.height };
  } catch (e) {
    logError('capture-screen', e);
    return null;
  }
});

ipcMain.on('mode', (_, m) => applyMode(m));
ipcMain.on('rediscover', () => connectToServer());

const guard = fn => async (_, ...args) => {
  try {
    return await fn(...args);
  } catch (e) {
    return { ok: false, error: e.message };
  }
};
ipcMain.handle('get-settings', () => core.get());
ipcMain.handle('verify-pin', (_, pin) => core.verifyPin(pin));
ipcMain.handle(
  'save-settings',
  guard(patch => {
    const settings = core.update(patch);
    connectToServer();
    return { ok: true, settings };
  })
);
ipcMain.handle(
  'pull-server',
  guard(async () => {
    if (!lastSrv) throw new Error('Belum terhubung ke Local Bridge');
    const r = await core.fetchServerDefaults(lastSrv.host, lastSrv.port, { force: true });
    if (r.error) throw new Error(r.error);
    return { ok: true, ...r, settings: core.get() };
  })
);
ipcMain.handle('change-pin', guard(pin => { core.changePin(pin); return { ok: true }; }));
ipcMain.handle('test-server', (_, host, port) => core.testServer(host, port));
ipcMain.handle('power', guard(action => core.power(action)));
ipcMain.handle('exit-app', guard(() => { core.requireAdmin(); app.isQuitting = true; app.quit(); return { ok: true }; }));

app.whenReady().then(() => {
  try {
    app.setLoginItemSettings({ openAtLogin: true });
  } catch {
    // ignore
  }
  createWindow().catch(e => {
    logError('createWindow', e);
    dialog.showErrorBox('RC Game Zone Client', String((e && e.message) || e));
  });
  ['Alt+F4', 'Alt+Tab', 'CommandOrControl+W', 'F11', 'CommandOrControl+Shift+I'].forEach(k => {
    try {
      globalShortcut.register(k, () => {});
    } catch {
      // ignore
    }
  });
});

setInterval(async () => {
  if (!lastSrv || core.isProvisioned()) return;
  try {
    const r = await core.fetchServerDefaults(lastSrv.host, lastSrv.port);
    if (r.applied) send('settings-updated', core.get());
  } catch (e) {
    logError('retry fetchServerDefaults', e);
  }
}, 30000);

app.on('window-all-closed', () => {});
app.on('will-quit', () => globalShortcut.unregisterAll());
