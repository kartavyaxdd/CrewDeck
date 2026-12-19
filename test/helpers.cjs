const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Temp folders can sit inside a repository (some people have one at their home folder), so git must not look above them.
const TMP = fs.realpathSync.native(os.tmpdir());
process.env.GIT_CEILING_DIRECTORIES = TMP;

const FAKE = path.join(__dirname, 'fixtures', 'fake-cli.cmd');

/** A temp folder that is removed when the test ends. */
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(TMP, 'crewdeck-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// Built once per test file, then copied: starting git is slow on Windows.
let template;
function buildTemplate() {
  const repo = fs.mkdtempSync(path.join(TMP, 'crewdeck-test-'));
  process.on('exit', () => fs.rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  fs.appendFileSync(path.join(repo, '.git', 'config'), '[user]\n\tname = Tester\n\temail = tester@example.com\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'first');
  return repo;
}

/** A repository with one commit: a.txt containing "one". */
function tempRepo(t) {
  template ??= buildTemplate();
  const repo = path.join(tempDir(t), 'my project'); // the space is deliberate
  fs.cpSync(template, repo, { recursive: true });
  return repo;
}

module.exports = { FAKE, git, tempDir, tempRepo };
