const { app, BrowserWindow, crashReporter, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEngine } = require('./engine/index.cjs');
const { checkTool, isFolder } = require('./engine/runner.cjs');

let win;
let engine;

// One window per user: a second launch focuses the first (and opens its folder argument there).
// Only that first launch may open the database.
const isFirst = app.requestSingleInstanceLock();
if (!isFirst) app.quit();

// ---------- storage: everything stays in this app's userData folder ----------
const dataDir = () => app.getPath('userData');
const statePath = () => path.join(dataDir(), 'state.json');
const windowPath = () => path.join(dataDir(), 'window.json');
const logPath = () => path.join(dataDir(), 'errors.log');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file); // atomic replace so a crash never leaves half a file
}

// ---------- errors: kept on this computer, shared only when the user copies them ----------
crashReporter.start({ uploadToServer: false });
function logError(where, detail) {
  try {
    const old = fs.existsSync(logPath()) ? fs.readFileSync(logPath(), 'utf8').slice(-60_000) : '';
    fs.writeFileSync(logPath(), `${old}${new Date().toISOString()} [${where}] ${String(detail).slice(0, 4000)}\n`);
  } catch { /* a full disk must not turn one error into two */ }
}
process.on('uncaughtExceptionMonitor', (err) => logError('main', err.stack || err));
app.on('render-process-gone', (_e, _wc, details) => logError('window', `${details.reason} (${details.exitCode})`));

function diagnostics() {
  const log = fs.existsSync(logPath()) ? fs.readFileSync(logPath(), 'utf8').slice(-8000) : 'No errors recorded.';
  const text = `Crewdeck ${app.getVersion()} · Electron ${process.versions.electron} · ${os.version()} ${os.release()} ${process.arch}\n\n${log}`;
  return text.replaceAll(os.homedir(), '~').replaceAll(os.homedir().replaceAll('\\', '/'), '~');
}

function folderFromArgv(argv) {
  const arg = argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-') && a !== '.');
  return arg && isFolder(path.resolve(arg)) ? path.resolve(arg) : null;
}

// ---------- IPC ----------
ipcMain.handle('state:load', () => readJson(statePath(), { theme: 'light', recent: [] }));
ipcMain.handle('state:save', (_e, state) => writeJson(statePath(), state));
// Engine commands. Failures come back as { error } because a thrown one reaches the window with Electron's own prefix.
for (const name of ['load', 'configure', 'send', 'start', 'stop', 'newSession', 'build', 'changes', 'apply', 'discard']) {
  ipcMain.handle(`engine:${name}`, async (_e, folder, ...args) => {
    try {
      if (name !== 'stop' && !isFolder(folder)) throw new Error(`The project folder no longer exists: ${folder}`);
      return (await engine[name](folder, ...args)) ?? {};
    } catch (err) {
      logError(name, err.message);
      return { error: err.message };
    }
  });
}
ipcMain.handle('pick-folder', async () => {
  const res = await dialog.showOpenDialog(win, { title: 'Choose a project folder', properties: ['openDirectory', 'createDirectory'] });
  return res.canceled ? null : res.filePaths[0];
});
ipcMain.handle('folder:exists', (_e, folder) => isFolder(folder));
ipcMain.handle('tools:check', async (_e, commands) => {
  const list = [].concat(commands).slice(0, 20).map(String);
  return Object.fromEntries(await Promise.all(list.map(async (c) => [c, await checkTool(c)])));
});
ipcMain.handle('startup-folder', () => engine.activeFolder() || folderFromArgv(process.argv));
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, dataDir: dataDir() }));
ipcMain.handle('open-external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle('app:diagnostics', diagnostics);
ipcMain.handle('app:log-error', (_e, detail) => logError('window', detail));

// ---------- window ----------
function createWindow() {
  const saved = readJson(windowPath(), {});
  const theme = readJson(statePath(), {}).theme;
  win = new BrowserWindow({
    width: saved.width || 1360, height: saved.height || 860, x: saved.x, y: saved.y,
    minWidth: 900, minHeight: 600, show: false,
    title: 'Crewdeck', backgroundColor: theme === 'dark' ? '#121110' : '#F6F0E6',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => writeJson(windowPath(), { ...win.getNormalBounds(), maximized: win.isMaximized() }));
  // Links open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Reloading this page is the one navigation allowed: the crash screen's button needs it.
  win.webContents.on('will-navigate', (e) => { if (e.url !== win.webContents.getURL()) e.preventDefault(); });
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

Menu.setApplicationMenu(null);
app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  const folder = folderFromArgv(argv);
  if (folder) win.webContents.send('open-folder', folder);
});
app.whenReady().then(() => {
  if (!isFirst) return;
  engine = createEngine({
    dataDir: dataDir(),
    emit: (ev) => { if (win && !win.isDestroyed()) win.webContents.send('engine:event', ev); },
  });
  createWindow();
});
app.on('before-quit', () => engine?.shutdown());
app.on('window-all-closed', () => app.quit());
