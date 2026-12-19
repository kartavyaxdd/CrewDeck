// The whole engine against fake CLIs, a real SQLite file and a real git repository.
const { describe, test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createEngine } = require('./index.cjs');
const { openStore } = require('./store.cjs');
const { FAKE, git, tempDir, tempRepo } = require('../../test/helpers.cjs');

const AGENTS = [
  { id: 'claude', name: 'Claude', handle: 'claude', kind: 'claude', command: FAKE, enabled: true, lead: true },
  { id: 'codex', name: 'Codex', handle: 'codex', kind: 'codex', command: FAKE, enabled: true, lead: false },
];
const config = (settings = {}) => ({ agents: AGENTS, settings: { rounds: 2, allowEdits: false, budgetUsd: 0, ...settings } });

function start(t) {
  let engine;
  t.after(() => { try { engine.close(); } catch { /* the test closed it */ } }); // registered first: Windows can't delete an open database
  const dataDir = path.join(tempDir(t), 'data');
  const events = [];
  const open = () => createEngine({ dataDir, emit: (ev) => { events.push(ev); open.onEvent?.(ev); } });
  engine = open();
  return { engine, events, open, dataDir, notices: () => events.filter((e) => e.type === 'notice').map((e) => e.value) };
}
const roles = (p) => p.messages.map((m) => `${m.role}:${m.agentId || ''}:${m.round || ''}:${m.status || ''}`);

// Each test has its own temp folder, so they can run side by side.
describe('engine', { concurrency: 4 }, () => {
test('answers, debates, synthesizes, and survives a restart', async (t) => {
  const { engine, open } = start(t);
  const repo = tempRepo(t);
  await engine.send(repo, 'fix it', config());
  const p = engine.load(repo);
  assert.deepStrictEqual(roles(p).sort(), ['agent:claude:1:done', 'agent:claude:2:done', 'agent:codex:1:done', 'agent:codex:2:done', 'synthesis:claude:2:done', 'user:::'].sort());
  assert.strictEqual(p.synthesis.verdict, 'Consensus');
  assert.strictEqual(p.busy, null);
  assert.strictEqual(p.usage.cost.toFixed(2), '0.30');
  engine.close();

  const again = open();
  const saved = again.load(repo.toUpperCase()); // Windows paths ignore case
  assert.deepStrictEqual(saved.messages, p.messages);
  assert.deepStrictEqual(saved.synthesis, p.synthesis);
  again.close();
});

test('a tagged agent works alone, and a second task is refused meanwhile', async (t) => {
  const { engine } = start(t);
  const repo = tempRepo(t);
  const first = engine.send(repo, '@codex look', config());
  await assert.rejects(engine.send(repo, 'another', config()), /still working/);
  await first;
  assert.deepStrictEqual(roles(engine.load(repo)), ['user:::', 'agent:codex:1:done']);
});

test('the budget stops the next round', async (t) => {
  const { engine, notices } = start(t);
  const repo = tempRepo(t);
  await engine.send(repo, 'fix it', config({ budgetUsd: 0.1, rounds: 4 }));
  assert.deepStrictEqual(roles(engine.load(repo)).slice(1).sort(), ['agent:claude:1:done', 'agent:codex:1:done']);
  assert.match(notices()[0], /\$0\.10 Claude budget/);
});

test('stop ends running agents', async (t) => {
  const { engine, open } = start(t);
  const repo = tempRepo(t);
  open.onEvent = (ev) => { if (ev.type === 'message' && ev.value.text === 'partial') engine.stop(); };
  await engine.send(repo, 'FAKE_HANG', config());
  assert.ok(engine.load(repo).messages.slice(1).every((m) => m.status === 'stopped' && !m.error));
  assert.strictEqual(engine.activeFolder(), null);
});

test('build, review, apply, remove', async (t) => {
  const { engine, dataDir } = start(t);
  const repo = tempRepo(t);
  await engine.send(repo, '@claude FAKE_WRITE:a.txt=built', config());
  const answer = engine.load(repo).messages.at(-1);

  await engine.build(repo, answer.id, config());
  const built = engine.load(repo).messages.at(-1);
  assert.strictEqual(built.build.state, 'ready');
  assert.strictEqual(built.build.partial, false);
  assert.ok(built.build.path.startsWith(dataDir));
  assert.strictEqual(git(repo, 'status', '--porcelain'), '', 'building leaves the open folder alone');
  assert.deepStrictEqual((await engine.changes(repo, built.id)).files.map((f) => f.path), ['a.txt']);

  engine.newSession(repo);
  assert.deepStrictEqual(engine.load(repo).messages.map((m) => m.id), [built.id], 'an undecided build outlives a new session');
  await engine.apply(repo, built.id);
  assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'built\n');
  await assert.rejects(engine.apply(repo, built.id), /already applied/);
  await engine.discard(repo, built.id);
  assert.ok(!fs.existsSync(built.build.path));
  assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'built\n');
});

test('work cut off by a crash is marked, not resumed, and a cut-off build can still be reviewed', async (t) => {
  const { engine, open, dataDir } = start(t);
  const repo = tempRepo(t);
  engine.load(repo);
  engine.close();
  const store = openStore(dataDir);
  store.saveMessage(repo, { id: 'm1', role: 'agent', status: 'running', text: '' });
  store.saveMessage(repo, { id: 'm2', role: 'build', status: 'running', text: '', build: { state: 'running' } });
  store.close();
  const again = open();
  const [a, b] = again.load(repo).messages;
  assert.strictEqual(a.status, 'interrupted');
  assert.deepStrictEqual(b.build, { state: 'ready', partial: true });
  again.close();
});

test('chats from version 1.0.0 are copied in', async (t) => {
  const { engine, dataDir } = start(t);
  const folder = tempDir(t);
  const file = path.join(dataDir, 'projects', crypto.createHash('sha1').update(folder.toLowerCase()).digest('hex') + '.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ folder, name: 'old', agents: AGENTS, brief: { text: '' }, settings: { rounds: 3 }, usage: { input: 1, output: 1, cost: 1 }, synthesis: null,
    messages: [{ id: 'u', role: 'user', text: 'hello' }, { id: 'r', role: 'agent', status: 'running', text: '' }] }));
  const p = engine.load(folder);
  assert.strictEqual(p.settings.rounds, 3);
  assert.deepStrictEqual(p.messages.map((m) => m.status), [undefined, 'stopped']);
  assert.ok(fs.existsSync(file), 'the old file is kept');
});
});

async function planned(t, goal = 'greet', settings = {}, agents = AGENTS, repo = tempRepo(t)) {
  const ctx = start(t);
  await ctx.engine.send(repo, goal, { agents, settings: { rounds: 1, ...settings } });
  const p = ctx.engine.load(repo);
  const plan = p.messages.find(m => m.role === 'plan');
  return { ...ctx, repo, p, plan, run: rows => ctx.engine.start(repo, plan.id, rows),
    row: (id, instructions, files = [id + '.txt'], after = []) => ({ ...plan.assignments[0], id, instructions, files, after }) };
}
describe('orchestrator', { concurrency: 4 }, () => {
test('bad plan retries once, then reports the reason', async t => {
  const { p, plan } = await planned(t, 'FAKE_INVALID');
  assert.match(plan.error, /at least one/);
  assert.equal(p.messages.filter(m => m.role === 'planning').length, 2);
});
test('approval survives reload and validates edits, solo read-only needs no repo', async t => {
  const { engine, open, repo, plan, row, run } = await planned(t, 'FAKE_RETRY', {}, AGENTS.slice(0,1), tempDir(t));
  assert.equal(plan.status, 'pending');
  await assert.rejects(run([]), /at least one/);
  engine.close();
  const again = open();
  try {
    await again.start(repo, plan.id, [row('a','inspect',[])]);
    const p = again.load(repo);
    assert.equal(p.messages.find(m => m.role === 'plan').status, 'done');
    assert.ok(p.messages.every(m => !m.canEdit && !m.build));
    await assert.rejects(again.start(repo, plan.id, []), /waiting for approval/);
  } finally { again.close(); }
});
test('parallel work, overlap and dependencies, combined apply', async t => {
  const { engine, repo, p, plan, run, row } = await planned(t);
  await run([row('x','DELAY FAKE_WRITE:x.txt=x'), row('y','DELAY FAKE_WRITE:y.txt=y'),
    row('z','NEED:x.txt=x FAKE_WRITE:z.txt=z',['X.txt','z.txt']),
    row('last','NEED:y.txt=y NEED:z.txt=z FAKE_WRITE:last.txt=end',undefined,['z','y'])]);
  assert.equal(plan.status, 'done', JSON.stringify(plan.progress));
  const [a,b] = p.messages.filter(m => m.role === 'work');
  assert.ok(b.startedAt < a.endedAt);
  const m = p.messages.find(m => m.build);
  assert.match(m.build.branch, /^crewdeck\/job-/);
  assert.equal(git(repo,'status','--porcelain'), '');
  assert.equal((await engine.changes(repo,m.id)).files.length, 4);
  await engine.apply(repo,m.id);
  assert.ok(fs.existsSync(path.join(repo,'last.txt')));
  await engine.discard(repo,m.id);
  assert.equal(git(repo,'branch','--list','crewdeck/*'), '');
});
test('review asks for a fix, then accepts the revised patch', async t => {
  const { plan, run, row } = await planned(t);
  await run([row('hello','REVISE FAKE_WRITE:hello.txt=bad')]);
  assert.equal(plan.progress[0].attempt, 2);
  assert.match(plan.progress[0].diff.patch, /\+fixed/);
  assert.equal(plan.status, 'done');
});
test('three failures block dependants and exclude rejected work', async t => {
  const { plan, run, row, p, repo, engine } = await planned(t);
  await run([row('x','REJECT FAKE_WRITE:x.txt=no'), row('y','later',[],['x'])]);
  assert.deepEqual(plan.progress.map(a => a.status), ['waiting','blocked']);
  assert.equal(plan.progress[0].attempt, 3);
  assert.equal((await engine.changes(repo,p.messages.find(m => m.build).id)).files.length, 0);
});
test('unexpected conflict retries on the combined branch', async t => {
  const { plan, run, row, p } = await planned(t);
  await run([row('x','DELAY FAKE_WRITE:a.txt=x'), row('y','DELAY FAKE_WRITE:a.txt=y')]);
  assert.equal(plan.status,'done',JSON.stringify(plan.progress));
  assert.ok(plan.progress.some(a => a.notes[0]?.includes('a.txt')));
  assert.equal(fs.readFileSync(path.join(p.messages.find(m => m.build).build.path,'a.txt'),'utf8'), 'combined\n');
});
test('stop during work leaves only a partial combined build', async t => {
  const { engine, open, p, plan, run, row, repo } = await planned(t);
  open.onEvent = e => { if (e.value?.text === 'partial') engine.stop(); };
  await run([row('x','FAKE_HANG')]);
  assert.equal(plan.status, 'stopped');
  assert.ok(p.messages.find(m => m.build).build.partial);
  assert.equal(git(repo,'branch','--list','crewdeck/part-*'), '');
});
test('budget carries across approval and stops before merge', async t => {
  const { plan, run, p, notices } = await planned(t,'greet',{ budgetUsd: 0.2 });
  await run(plan.assignments);
  assert.equal(plan.status,'stopped');
  assert.equal(p.usage.cost, 0.2);
  assert.match(notices()[0], /budget/);
  assert.ok(!p.messages.some(m => m.role === 'report'));
});
test('skip approval starts work automatically with Codex orchestrating', async t => {
  const { plan, p } = await planned(t,'greet',{ skipApproval: true }, AGENTS.map(a => ({ ...a, lead: !a.lead })));
  assert.equal(plan.agentId, 'codex');
  assert.equal(plan.status, 'done');
  assert.equal(p.messages.find(m => m.role === 'work').agentId, 'claude');
});
});


test('no more than three employees run at once, including read-only jobs', async t => {
  const { plan, row, run, open } = await planned(t);
  let max = 0;
  open.onEvent = ({ value }) => {
    if (value?.progress) max = Math.max(max, value.progress.filter(p => ['working','checking'].includes(p.status)).length);
  };
  await run(['a','b','c','d'].map(id => row(id, 'inspect', [])));
  assert.equal(max,3);
  assert.equal(plan.status,'done');
});

test('a failed worker leaves a useful reason, never accepted', async t => {
  const { plan, row, run } = await planned(t);
  await run([row('x','FAKE_CRASH',[])]);
  assert.equal(plan.status,'waiting');
  assert.match(plan.progress[0].error,/fake cli crashed/);
});

