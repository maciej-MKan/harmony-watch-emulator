// Okno Electron na ten sam serwer, z którego korzysta tryb przeglądarkowy.
const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const path = require('node:path');

let server;
let window;

const appArgument = (argv) => argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-'));

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const { startServer } = await import('../dist/server.js');
  server = await startServer({ language: app.getLocale().split('-')[0], app: appArgument(process.argv) });
  window = new BrowserWindow({
    width: 1180, height: 780, minWidth: 720, minHeight: 560, backgroundColor: '#15171c', icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  Menu.setApplicationMenu(null);
  // Okno pokazuje wyłącznie lokalny serwer; wszystko inne trafia do przeglądarki.
  window.webContents.on('will-navigate', (e) => e.preventDefault());
  window.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) void shell.openExternal(url); return { action: 'deny' }; });
  await window.loadURL(server.url);
}).catch((e) => { dialog.showErrorBox('Harmony Watch Emulator', String(e?.message ?? e)); app.exit(1); });

app.on('second-instance', (_e, argv, cwd) => {
  window?.show();
  const target = appArgument(argv);
  if (target) void server?.open(path.resolve(cwd, target));
});

ipcMain.handle('pick', async () => {
  const pl = app.getLocale().startsWith('pl');
  const { response } = await dialog.showMessageBox(window, {
    message: pl ? 'Co chcesz otworzyć?' : 'What do you want to open?', cancelId: 2, defaultId: 0,
    buttons: pl ? ['Plik .hap lub .bin', 'Folder projektu', 'Anuluj'] : ['A .hap or .bin file', 'A project folder', 'Cancel'],
  });
  if (response === 2) return null;
  const r = await dialog.showOpenDialog(window, response === 0
    ? { properties: ['openFile'], filters: [{ name: 'HarmonyOS', extensions: ['hap', 'app', 'bin'] }] } : { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

let closing = false;
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (closing || !server) return;
  e.preventDefault();
  closing = true;
  void server.close().finally(() => app.quit());
});
