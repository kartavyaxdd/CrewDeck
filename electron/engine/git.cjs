// Git worktrees for builds. The user's own checkout changes in exactly one place: the merge in apply().
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MAX_PATCH = 400_000; // characters sent to the Changes view
const PREFIX = 'crewdeck/';

function git(cwd, args, ok = [0]) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.longpaths=true', '-c', 'core.quotepath=false', ...args], {
      cwd, windowsHide: true, maxBuffer: 256 * 1024 * 1024, timeout: 5 * 60 * 1000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', LC_ALL: 'C' },
    }, (err, stdout, stderr) => {
      const code = err ? err.code : 0;
      if (ok.includes(code)) return resolve({ code, out: stdout });
      if (code === 'ENOENT') return reject(new Error("Git isn't installed or isn't on PATH."));
      reject(new Error((stderr || stdout || err.message).trim().split('\n').slice(-4).join('\n')));
    });
  });
}

// Git's index takes one writer, so every operation on a repository waits for the one before it.
const queues = new Map();
function locked(repo, fn) {
  const next = (queues.get(repo) || Promise.resolve()).then(fn);
  queues.set(repo, next.catch(() => {}));
  return next;
}

const isDirty = async (repo) => (await git(repo, ['status', '--porcelain', '--untracked-files=no'])).out.trim() !== '';
const branchOf = async (repo) => (await git(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], [0, 1])).out.trim();
const hasRef = async (repo, ref) => !(await git(repo, ['rev-parse', '--verify', '-q', ref], [0, 1])).code;

/** Commits need a name and email; use the person's own when git has one. */
async function identity(repo) {
  const { out } = await git(repo, ['config', 'user.email'], [0, 1]);
  return out.trim() ? [] : ['-c', 'user.name=Crewdeck', '-c', 'user.email=crewdeck@localhost'];
}

const createWorktree = (repo, dir, name) => locked(repo, async () => {
  const top = await git(repo, ['rev-parse', '--show-prefix', '--show-toplevel'], [0, 128]);
  const [inside, root] = top.out.split('\n');
  if (top.code) throw new Error("This folder isn't a git repository, so a build can't be kept separate for review. Run git init and commit first, or ask a read-only question.");
  if (inside) throw new Error(`This folder is inside the git repository at ${root}. Open that folder to build, or run git init here and commit to give this project its own.`);
  if (!(await hasRef(repo, 'HEAD'))) throw new Error('This repository has no commits yet. Commit once, then build.');
  const source = await branchOf(repo);
  if (!source) throw new Error('No branch is checked out (detached HEAD). Check out a branch, then build.');
  const base = (await git(repo, ['rev-parse', 'HEAD'])).out.trim();
  const dirty = await isDirty(repo);
  const branch = PREFIX + name;
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(repo, ['worktree', 'add', '-b', branch, dir, base]);
  return { path: dir, branch, source, base, dirty, state: 'running' };
});

/** Commit whatever the agent left in its worktree. Does nothing when there is nothing new. */
async function snapshot(repo, build) {
  if (build.job || build.tip) return;
  if (!fs.existsSync(path.join(build.path, '.git')) || await branchOf(build.path) !== build.branch) {
    throw new Error('The private worktree is missing or on another branch. Check its folder and restore the original branch before retrying.');
  }
  await git(build.path, ['add', '-A']);
  if (!(await git(build.path, ['diff', '--cached', '--quiet'], [0, 1])).code) return;
  await git(build.path, [...(await identity(repo)), '-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-q', '-m', `Crewdeck build: ${build.branch.slice(PREFIX.length)}`]);
}

const changes = (repo, build) => locked(repo, async () => {
  if (build.state === 'ready') await snapshot(repo, build);
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
  const tip = build.tip || (await git(repo, ['rev-parse', build.branch])).out.trim();
  const range = [build.base, tip, '--'];
  const stat = (await git(repo, [...diff, '--numstat', '-z', ...range])).out;
  const files = stat.split('\0').filter(Boolean).map((row) => {
    const [added, removed, ...name] = row.split('\t');
    return { path: name.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' };
  });
  const patch = (await git(repo, [...diff, ...range])).out;
  return { files, tip, patch: patch.slice(0, MAX_PATCH), clipped: patch.length > MAX_PATCH };
});

/** Merge the build into the branch it started from. Returns the conflicting files; none means it was applied. */
const apply = (repo, build, message) => locked(repo, async () => {
  const branch = await branchOf(repo);
  if (branch !== build.source) throw new Error(`This build started from "${build.source}", but ${branch ? `"${branch}"` : 'no branch'} is checked out. Switch back to "${build.source}", then apply.`);
  // Checked first because a failed merge is aborted below, and that must never abort a merge the user started.
  if (await hasRef(repo, 'MERGE_HEAD')) throw new Error('A merge is already in progress in this folder. Finish or abort it, then apply.');
  if (await isDirty(repo)) throw new Error('You have uncommitted changes in this folder. Commit or stash them, then apply. Nothing was changed.');
  await snapshot(repo, build);
  try {
    await git(repo, [...(await identity(repo)), 'merge', '--no-ff', '--no-edit', '-m', message, build.tip || build.branch]);
    return [];
  } catch (err) {
    const conflicts = (await git(repo, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean);
    if (await hasRef(repo, 'MERGE_HEAD')) await git(repo, ['merge', '--abort']);
    if (!conflicts.length) throw err;
    return conflicts;
  }
});

/** Remove the build's worktree and branch. */
const discard = (repo, build) => locked(repo, async () => {
  if (fs.existsSync(build.path)) await git(repo, ['worktree', 'remove', '--force', build.path]);
  else await git(repo, ['worktree', 'prune']);
  if (await hasRef(repo, `refs/heads/${build.branch}`)) await git(repo, ['branch', '-D', build.branch]);
});

// All assignment branches fork from the latest accepted job commit. Never use model ids as paths.
function workspace(repo, root) {
  return {
    async begin(id) {
      return { ...await createWorktree(repo, path.join(root, id), 'job-' + id), job: true };
    },
    fork(job, id) {
      return locked(job.path, async () => {
        const base = (await git(job.path, ['rev-parse', 'HEAD'])).out.trim();
        const branch = PREFIX + 'part-' + id;
        const dir = path.join(root, id);
        await git(job.path, ['worktree', 'add', '-b', branch, dir, base]);
        return { branch, path: dir, source: job.branch, base, state: 'ready' };
      });
    },
    diff: part => changes(repo, part),
    merge: (job, part, title) => apply(job.path, part, 'Crewdeck: ' + title),
    remove: part => discard(repo, part),
    finish: async job => (await git(repo, ['rev-parse', job.branch])).out.trim(),
  };
}

module.exports = { workspace, createWorktree, changes, apply, discard };
