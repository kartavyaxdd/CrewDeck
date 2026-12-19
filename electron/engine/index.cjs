// The engine owns chats, runs and builds. The window sends commands and draws the events it gets back.
const crypto = require('node:crypto');
const path = require('node:path');
const { createJob } = require('../../src/orchestrate.mjs');
const { newProject, uid } = require('../../src/team.mjs');
const { runAgent, cancelRun, cancelAll } = require('./runner.cjs');
const { openStore, keyOf } = require('./store.cjs');
const git = require('./git.cjs');

const CONFIG = ['agents', 'brief', 'settings', 'layout']; // what the window may change; the rest belongs to the engine

function createEngine({ dataDir, emit }) {
  const store = openStore(dataDir);
  const projects = new Map();
  let job = null; // shortcut: one job at a time in the whole app, allow concurrent projects when Stop can target a job

  function load(folder) {
    const key = keyOf(folder);
    if (!projects.has(key)) {
      const p = { ...(store.loadProject(folder) || newProject(folder)), busy: null };
      store.saveProject(p);
      projects.set(key, p);
    }
    return projects.get(key);
  }
  function configure(folder, config) {
    const p = load(folder);
    for (const k of CONFIG) if (config?.[k]) p[k] = config[k];
    store.saveProject(p);
    return p;
  }
  const report = (p) => (type, value) => {
    if (type === 'message') store.saveMessage(p.folder, value);
    if (type === 'state') store.saveProject(p);
    emit({ folder: p.folder, type, value });
  };
  async function withJob(p, fn) {
    if (job) throw new Error(`The team is still working${job.project === p ? '' : ` in ${job.project.name}`}. Wait for it to finish, or stop it.`);
    const repoId = crypto.createHash('sha1').update(keyOf(p.folder)).digest('hex').slice(0, 10);
    const workspace = git.workspace(p.folder, path.join(dataDir, 'worktrees', repoId));
    job = createJob({ workspace, project: p, exec: runAgent, cancel: cancelRun, emit: report(p) });
    try { await fn(job); } finally { job = null; }
  }

  function findBuild(p, id) {
    const m = p.messages.find((x) => x.id === id && x.build);
    if (!m) throw new Error('That build is no longer in this chat.');
    if (m.build.state === 'running') throw new Error('This build is still running.');
    return m;
  }
  const setBuild = (p, m, patch) => { m.build = { ...m.build, ...patch }; report(p)('message', { ...m }); };

  return {
    load,
    configure,
    activeFolder: () => job?.project.folder || null,

    async send(folder, text, config) {
      const p = configure(folder, config);
      if (typeof text !== 'string' || !text.trim()) throw new Error('Nothing to send.');
      if (!p.agents.some((a) => a.enabled)) throw new Error('No agents are on the team.');
      await withJob(p, (j) => j.send(text));
    },
    async start(folder, planId, assignments, config) {
      const p = configure(folder, config);
      await withJob(p, j => j.start(planId, assignments));
    },
    stop: () => job?.stop(),

    newSession(folder) {
      const p = load(folder);
      if (job?.project === p) throw new Error('Stop the team before starting a new session.');
      // A build that still has a worktree stays, or nothing in the app could reach that worktree again.
      const keep = p.messages.filter((m) => m.build && m.build.state !== 'discarded');
      store.deleteMessages(p.messages.filter((m) => !keep.includes(m)).map((m) => m.id));
      Object.assign(p, { messages: keep, synthesis: null, usage: { input: 0, output: 0, cost: 0 } });
      store.saveProject(p);
      return p;
    },

    /** Hand one finished answer to the agent that wrote it, working in a new worktree. */
    async build(folder, messageId, config) {
      const p = configure(folder, config);
      const at = p.messages.findIndex((m) => m.id === messageId);
      const plan = p.messages[at];
      if (!plan?.text || (plan.role !== 'synthesis' && plan.role !== 'agent')) throw new Error('Pick a finished answer to build.');
      const team = p.agents.filter((a) => a.enabled);
      const agent = team.find((a) => a.id === plan.agentId) || team.find((a) => a.lead) || team[0];
      if (!agent) throw new Error('No agents are on the team.');
      const task = p.messages.slice(0, at).findLast((m) => m.role === 'user')?.text || '';
      await withJob(p, async (j) => {
        const id = uid();
        const slug = task.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'build';
        const repoId = crypto.createHash('sha1').update(keyOf(p.folder)).digest('hex').slice(0, 10);
        const info = await git.createWorktree(p.folder, path.join(dataDir, 'worktrees', repoId, id), `${slug}-${id.slice(0, 6)}`);
        if (info.dirty) report(p)('notice', 'This build starts from your last commit. Your uncommitted changes are not in it.');
        await j.build(agent, task, plan.text, id, info);
      });
    },
    async changes(folder, id) {
      const p = load(folder);
      const { build } = findBuild(p, id);
      if (build.state === 'discarded') throw new Error('This build was removed.');
      return git.changes(p.folder, build);
    },
    async apply(folder, id) {
      const p = load(folder);
      const m = findBuild(p, id);
      if (job?.project === p) throw new Error('The team is still working in this folder. Apply when it has finished.');
      if (m.build.state !== 'ready') throw new Error(`This build was already ${m.build.state}.`);
      const conflicts = await git.apply(p.folder, m.build, `Crewdeck: ${m.build.branch.split('/')[1]}`);
      setBuild(p, m, conflicts.length ? { conflicts } : { state: 'applied', conflicts: [] });
    },
    /** Removes the worktree and branch. After apply() the merged commits stay in the user's branch. */
    async discard(folder, id) {
      const p = load(folder);
      const m = findBuild(p, id);
      if (m.build.state === 'discarded') return;
      const applied = m.build.state === 'applied';
      for (const part of m.build.parts || []) await git.discard(p.folder, part);
      await git.discard(p.folder, m.build);
      setBuild(p, m, { state: 'discarded', applied });
    },

    shutdown() { job?.stop(); cancelAll(); },
    close: store.close,
  };
}

module.exports = { createEngine };
