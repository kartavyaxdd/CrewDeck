const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const wt = require('./git.cjs');
const { git, tempDir, tempRepo } = require('../../test/helpers.cjs');

const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const write = (dir, file, text) => fs.writeFileSync(path.join(dir, file), text);
async function setup(t) {
  const repo = tempRepo(t);
  const build = { ...(await wt.createWorktree(repo, path.join(repo, '..', 'wt', 'b1'), 'task-1')), state: 'ready' };
  return { repo, build };
}

// Each test has its own temp folder, so they can run side by side.
describe('git', { concurrency: 4 }, () => {
test('edit, review, apply, clean up', async (t) => {
  const { repo, build } = await setup(t);
  write(build.path, 'a.txt', 'two\n');
  write(build.path, 'naïve file.txt', 'new\n');
  assert.strictEqual(read(repo, 'a.txt'), 'one\n', 'the open folder is untouched while building');

  const { files, patch } = await wt.changes(repo, build);
  assert.deepStrictEqual(files.map((f) => [f.path, f.added, f.removed]), [['a.txt', 1, 1], ['naïve file.txt', 1, 0]]);
  assert.strictEqual(patch.split(/^(?=diff --git )/m).length, files.length, 'one patch section per listed file');

  write(repo, 'untracked.txt', 'mine'); // does not block applying
  assert.deepStrictEqual(await wt.apply(repo, build, 'Crewdeck: task-1'), []);
  assert.strictEqual(read(repo, 'a.txt'), 'two\n');
  assert.strictEqual(git(repo, 'log', '-1', '--format=%s|%an'), 'Crewdeck: task-1|Tester');

  await wt.discard(repo, build);
  assert.ok(!fs.existsSync(build.path));
  assert.strictEqual(git(repo, 'branch', '--list', 'crewdeck/*'), '');
  assert.strictEqual(read(repo, 'a.txt'), 'two\n', 'applied work survives clean-up');
  assert.strictEqual(read(repo, 'untracked.txt'), 'mine');
});

test('never applies over uncommitted work', async (t) => {
  const { repo, build } = await setup(t);
  write(build.path, 'a.txt', 'two\n');
  write(repo, 'a.txt', 'my unsaved idea\n');
  await assert.rejects(wt.apply(repo, build, 'm'), /uncommitted changes/);
  assert.strictEqual(read(repo, 'a.txt'), 'my unsaved idea\n');
});

test('keeps an untracked file the build would overwrite', async (t) => {
  const { repo, build } = await setup(t);
  write(build.path, 'new.txt', 'from build\n');
  write(repo, 'new.txt', 'mine\n');
  await assert.rejects(wt.apply(repo, build, 'm'));
  assert.strictEqual(read(repo, 'new.txt'), 'mine\n');
});

test('a conflict names the files and leaves the folder as it was', async (t) => {
  const { repo, build } = await setup(t);
  write(build.path, 'a.txt', 'two\n');
  write(repo, 'a.txt', 'three\n');
  git(repo, 'commit', '-qam', 'mine');
  const before = git(repo, 'rev-parse', 'HEAD');
  assert.deepStrictEqual(await wt.apply(repo, build, 'm'), ['a.txt']);
  assert.strictEqual(git(repo, 'rev-parse', 'HEAD'), before);
  assert.strictEqual(git(repo, 'status', '--porcelain'), '');
  assert.strictEqual(read(build.path, 'a.txt'), 'two\n', 'the build is kept');
});

test('refuses another branch, and a merge the user has open', async (t) => {
  const { repo, build } = await setup(t);
  write(build.path, 'b.txt', 'b\n');
  git(repo, 'switch', '-qc', 'other');
  await assert.rejects(wt.apply(repo, build, 'm'), /started from "main"/);
  write(repo, 'c.txt', 'c\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'c');
  git(repo, 'switch', '-q', 'main');
  git(repo, 'merge', '-q', '--no-ff', '--no-commit', '-s', 'ours', 'other'); // open merge, clean status
  await assert.rejects(wt.apply(repo, build, 'm'), /already in progress/);
  assert.ok(git(repo, 'rev-parse', '--verify', 'MERGE_HEAD'), 'the open merge is still there');
});

test('discard deletes the build, also when its folder is already gone', async (t) => {
  const { repo, build } = await setup(t);
  fs.rmSync(build.path, { recursive: true, force: true });
  await wt.discard(repo, build);
  assert.strictEqual(git(repo, 'branch', '--list', 'crewdeck/*'), '');
});

test('explains folders that cannot take a build', async (t) => {
  const dir = tempDir(t);
  const make = (repo) => wt.createWorktree(repo, path.join(dir, 'wt'), 'x');
  const plain = path.join(dir, 'plain');
  fs.mkdirSync(plain);
  await assert.rejects(make(plain), /isn't a git repository/);
  git(plain, 'init', '-q');
  await assert.rejects(make(plain), /no commits yet/);
  const repo = tempRepo(t);
  fs.mkdirSync(path.join(repo, 'sub'));
  await assert.rejects(make(path.join(repo, 'sub')), /inside the git repository at .*my project/);
  git(repo, 'checkout', '-q', '--detach');
  await assert.rejects(make(repo), /detached HEAD/);
});
});

test('a missing private worktree never falls through to another repository', async t => {
  const { repo, build } = await setup(t);
  fs.renameSync(path.join(build.path,'.git'), path.join(build.path,'missing-git'));
  await assert.rejects(wt.changes(repo,build), /private worktree is missing/);
  assert.equal(git(repo,'status','--porcelain'),'');
});

