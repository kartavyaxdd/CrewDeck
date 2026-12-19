// Starts agent CLIs and reads their output. Knows nothing about projects, chats or Electron.
const { spawn, execFile, exec } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { buildArgs, parseLine, validateAgent } = require('../agents.cjs');

const isWin = process.platform === 'win32';
const RUN_TIMEOUT_MS = 20 * 60 * 1000;
const runs = new Map(); // runId -> child process

const isFolder = (p) => typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p) && fs.statSync(p).isDirectory();
const quoteArg = (a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGTERM');
}

function runAgent({ runId, agent, prompt, cwd, allowEdits, maxBudgetUsd }, onEvent, timeoutMs = RUN_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const fail = (error) => resolve({ code: 1, text: '', usage: { input: 0, output: 0, cost: 0 }, error });
    let args;
    let command;
    try {
      command = validateAgent(agent);
      args = buildArgs(agent, { allowEdits: Boolean(allowEdits), maxBudgetUsd });
    } catch (err) { return fail(err.message); }
    if (!isFolder(cwd)) return fail(`The project folder no longer exists: ${cwd}`);
    if (typeof prompt !== 'string' || !prompt.trim()) return fail('Nothing to send.');

    // CLIs installed by npm are .cmd/.ps1 shims on Windows, so go through the shell.
    // Only the validated command and our fixed flags are on the command line; the prompt goes via stdin.
    const child = spawn([command, ...args].map(quoteArg).join(' '), {
      cwd, shell: true, windowsHide: true, env: { ...process.env, NO_COLOR: '1' },
    });
    runs.set(runId, child);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    let buf = '';
    let stderr = '';
    const outcome = { text: '', final: '', input: 0, output: 0, cost: 0, error: '' };
    const handle = (line) => {
      for (const ev of parseLine(agent.kind, line)) {
        if (ev.type === 'text') outcome.text = ev.text;
        if (ev.type === 'final') outcome.final = ev.text;
        if (ev.type === 'error') outcome.error = ev.text;
        if (ev.type === 'usage') { outcome.input += ev.input; outcome.output += ev.output; outcome.cost += ev.cost; }
        onEvent(ev);
      }
    };
    child.stdout.setEncoding('utf8'); // keeps a character whole when it is split across two chunks
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) handle(line);
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', (err) => { outcome.error = err.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (buf.trim()) handle(buf.trim());
      runs.delete(runId);
      let error = outcome.error;
      if (timedOut) error = `Stopped after ${timeoutMs / 60000} minutes without finishing.`;
      else if (!error && code !== 0 && code !== null) {
        const tail = stderr.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join('\n');
        error = /not recognized|not found|ENOENT/i.test(tail)
          ? `"${command}" isn't installed or isn't on PATH.`
          : tail || `${command} exited with code ${code}.`;
      }
      resolve({ code, text: outcome.final || outcome.text, usage: { input: outcome.input, output: outcome.output, cost: outcome.cost }, error });
    });
    child.stdin.on('error', () => {}); // CLI may exit before reading stdin
    child.stdin.end(prompt);
  });
}

function isInstalled(command) {
  if (path.isAbsolute(command)) return Promise.resolve(fs.existsSync(command));
  return new Promise((resolve) => execFile(isWin ? 'where.exe' : 'which', [command], { windowsHide: true },
    (err, stdout) => resolve(!err && stdout.trim().length > 0)));
}

// Both CLIs exit non-zero when signed out. Wrappers such as claudex manage their own sign-in, so they aren't asked.
const SIGN_IN_CHECK = { claude: 'auth status', codex: 'login status' };

/** 'ready' | 'missing' | 'signed-out' */
async function checkTool(command) {
  try { validateAgent({ kind: 'claude', command }); } catch { return 'missing'; }
  if (!(await isInstalled(command))) return 'missing';
  const check = SIGN_IN_CHECK[path.basename(command).replace(/\.(exe|cmd)$/i, '').toLowerCase()];
  if (!check) return 'ready';
  return new Promise((resolve) => exec(`${quoteArg(command)} ${check}`, { windowsHide: true, timeout: 15000 },
    (err) => resolve(err && !err.killed ? 'signed-out' : 'ready')));
}

const cancelRun = (runId) => killTree(runs.get(runId));
const cancelAll = () => { for (const child of runs.values()) killTree(child); };

module.exports = { runAgent, cancelRun, cancelAll, checkTool, isFolder };
