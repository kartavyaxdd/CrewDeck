// Renders build/icon.svg to build/icon.png (1024px) with Electron's own Chromium: `npm run icon`.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'build', 'icon.svg'), 'utf8');
const SIZE = 1024;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: SIZE, height: SIZE, show: false, transparent: true, frame: false,
    webPreferences: { offscreen: true } });
  // Size the SVG to the viewport so display scaling can't stretch it or add scrollbars.
  const html = `<html><body style="margin:0;overflow:hidden;width:100vw;height:100vh;background:transparent">${svg.replace('<svg ', '<svg width="100%" height="100%" style="display:block" ')}</body></html>`;
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 300));
  const shot = await win.webContents.capturePage();
  // The window may not be exactly square; the SVG keeps its aspect, so crop the centred square.
  const { width, height } = shot.getSize();
  const side = Math.min(width, height);
  const square = shot.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
  const png = square.resize({ width: SIZE, height: SIZE, quality: 'best' }).toPNG();
  fs.writeFileSync(path.join(root, 'build', 'icon.png'), png);
  console.log(`build/icon.png written (${png.length} bytes)`);
  app.quit();
});
