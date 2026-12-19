// Clicks through the real desktop app with fake CLIs and a temporary repository: `npm run test:e2e [path to Crewdeck.exe]`.
// Uses its own data folder, so it never touches real chats and can run while Crewdeck is open.
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { FAKE, git, tempDir, tempRepo } = require('./helpers.cjs');

const root = path.join(__dirname, '..');
const cleanups = [];
let onFailure = async () => {};
const t = { after: (fn) => cleanups.unshift(fn) };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, fn, ms = 90000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    const value = await fn().catch(() => null); // the page may be mid-reload
    if (value) return value;
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function main() {
  const dataDir = tempDir(t);
  const repo = tempRepo(t);
  const exe = process.argv[2] ? [path.resolve(process.argv[2])] : [require('electron'), root];
  const app = spawn(exe[0], [...exe.slice(1), '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--remote-debugging-port=0', `--user-data-dir=${dataDir}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(async () => {
    if (app.exitCode === null) {
      spawnSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { windowsHide:true });
      await until('Electron to exit', async () => app.exitCode !== null || app.signalCode, 180000);
    }
  }); // the whole tree, or its files stay locked
  let stderr = '';
  app.stderr.on('data', (d) => { stderr += d; });

  onFailure = async () => console.error(stderr.slice(-2000));
  const port = await until('the app to start', async () => stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]);
  const page = await until('the window', async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page'));
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const replies = new Map();
  socket.onclose = () => {
    for (const resolve of replies.values()) resolve({ error: 'Window closed' });
    replies.clear();
  };
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); replies.get(m.id)?.(m); replies.delete(m.id); };
  let id = 0;
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) return reject(new Error('The test window closed.'));
    const request = ++id;
    const timer = setTimeout(() => { replies.delete(request); reject(new Error('No response to ' + method)); }, 15000);
    replies.set(request, response => { clearTimeout(timer); resolve(response); });
    socket.send(JSON.stringify({ id:request, method, params }));
  });
  const run = async (expression) => {
    const { result } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const button = (label) => `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent).trim().startsWith(${JSON.stringify(label)}) && !b.disabled)`;
  const click = async (label) => { await until(`the "${label}" button`, () => run(`Boolean(${button(label)})`)); await run(`${button(label)}.click()`); };
  const shows = (text) => until(`"${text}"`, () => run(`document.body.innerText.includes(${JSON.stringify(text)})`));
  const review = async () => {
    await until('the Changes dialog', () => run(`(() => {
      if (document.querySelector('dialog.changes[open]')) return true;
      if (!document.querySelector('dialog.changes')) ${button('Review changes')}?.click();
      return false;
    })()`));
  };
  const reload = async () => {
    await run('window.beforeReload = true; location.reload()');
    await until('the window to reload', () => run('!window.beforeReload && Boolean(window.crewdeck)'));
  };
  const send = async (text) => {
    await run(`document.querySelector('.composer textarea').focus()`);
    await cdp('Input.insertText', { text });
    await click('Send to the team');
  };

  onFailure = async () => { console.error(stderr.slice(-2000)); console.error(`On screen:\n${await run('document.body.innerText')}`); };

  await until('the bridge', () => run('Boolean(window.crewdeck)'));
  await shows('Open a project folder'); // reloading a page that is still loading leaves it blank
  const info = await run('crewdeck.appInfo()');
  assert.strictEqual(path.resolve(info.dataDir).toLowerCase(), path.resolve(dataDir).toLowerCase(), 'must not use the real data folder');
  const agents = [
    { id: 'claude', name: 'Claude', handle: 'claude', kind: 'claude', command: FAKE, model: '', label: '', icon: 'burst', color: '#E5703A', enabled: true, lead: true, x: 380, y: 170 },
    { id: 'codex', name: 'Codex', handle: 'codex', kind: 'codex', command: FAKE, model: '', label: '', icon: 'hex', color: '#2A9D8F', enabled: true, lead: false, x: 700, y: 330 },
  ];
  await run(`crewdeck.engine.configure(${JSON.stringify(repo)}, ${JSON.stringify({ agents })}).then(() => crewdeck.saveState({ theme: 'light', recent: [{ folder: ${JSON.stringify(repo)}, name: 'my project', at: 1 }] }))`);
  await reload();
  await click('my project');
  await shows('Give the team a task.');
  console.log('ok  opens a project');

  await send('@claude FAKE_HANG please');
  await shows('partial');
  await reload();
  await shows('partial'); // reopened by itself, with the run still going
  await click('Stop all agents');
  await shows('Stopped before finishing.');
  console.log('ok  a run survives a window reload, and can be stopped');

  await send('@claude FAKE_WRITE:a.txt=built');
  await shows('Build this with Claude');
  await click('Build this with Claude');
  await review();
  await shows('+built');
  assert.strictEqual(git(repo, 'status', '--porcelain'), '');
  if (process.env.E2E_SHOT) fs.writeFileSync(process.env.E2E_SHOT, Buffer.from((await cdp('Page.captureScreenshot')).result.data, 'base64'));
  await click('Apply to my folder');
  await shows('Applied to “main”.');
  assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'built\n');
  console.log('ok  builds apart from the folder, then applies');

  await click('Close');
  await until('Changes to close', () => run("!document.querySelector('dialog.changes')"));
  await send('Write a greeting');
  await shows('Review assignments');
  await shows('hello.txt');
  await click('Start work');
  await shows('Job report ready');
  await review();
  await shows('+hello');
  assert.ok(!fs.existsSync(path.join(repo, 'hello.txt')));
  await click('Apply to my folder');
  await shows('Applied to “main”.');
  assert.equal(fs.readFileSync(path.join(repo,'hello.txt'),'utf8'), 'hello\n');
  console.log('ok  approves assignments and applies the combined job');

  const report = await run('crewdeck.diagnostics()');
  assert.match(report, /^Crewdeck \d/);
  assert.ok(!report.includes(require('node:os').homedir()), 'diagnostics hide the home folder');
  console.log('ok  diagnostics');
  await run('setTimeout(() => window.close(), 50); true');
  socket.close();
  await until('the test window to close', async () => app.exitCode !== null, 180000);
}

main()
  .catch(async (err) => { console.error(err); process.exitCode = 1; await onFailure().catch(() => {}); })
  .finally(async () => { for (const fn of cleanups) await fn(); process.exit(); });
