// Self-check for orchestration helpers: run with `npm test`.
import assert from 'node:assert';
import { estimate, splitVerdict, taggedAgents } from './team.mjs';

assert.deepStrictEqual(splitVerdict('Use an index.\n\nConsensus.'), { body: 'Use an index.', verdict: 'Consensus' });
assert.deepStrictEqual(splitVerdict('Fix it.\n**Consensus.**'), { body: 'Fix it.', verdict: 'Consensus' });
assert.deepStrictEqual(splitVerdict('Fix it.\nRemaining disagreement: Codex wants NaN rejected.'),
  { body: 'Fix it.', verdict: 'Disagreement: Codex wants NaN rejected.' });
assert.deepStrictEqual(splitVerdict('Just an answer.'), { body: 'Just an answer.', verdict: '' });

const team = [{ handle: 'claude' }, { handle: 'codex' }];
assert.deepStrictEqual(taggedAgents('@Codex look', team), [team[1]]);
assert.deepStrictEqual(taggedAgents('mail me at a@b.com', team), []);

console.log('team: all checks passed');

// Cost estimate: run count follows the debate settings, cost only appears once there is history
const proj = (over = {}) => ({ messages: [], settings: { rounds: 2 }, agents: [{ handle: 'claude', kind: 'claude', enabled: true, lead: true }, { handle: 'codex', kind: 'codex', enabled: true }], ...over });
assert.deepStrictEqual(estimate(proj(), 'fix'), { runs: 5, claudeRuns: 3, cost: null });
assert.deepStrictEqual(estimate(proj({ messages: [{ cost: 0.1 }, { cost: 0.3 }, { cost: 0 }, { cost: 9, role: 'build' }] }), '@claude fix'), { runs: 1, claudeRuns: 1, cost: 0.2 });
assert.strictEqual(estimate(proj({ messages: [{ cost: 0.1 }] }), '@codex fix').cost, null);

import { newProject, roster, validatePlan } from './team.mjs';
const p = newProject('project');
assert.equal(p.settings.rounds, 1);
assert.equal(p.settings.skipApproval, false);
const { employees } = roster(p.agents);
const row = { id:'a', employee:'codex', title:'a', instructions:'a', done:'a', files:['src/main.js'], after:[] };
const check = (...assignments) => validatePlan({ assignments }, employees);
assert.deepEqual(check(row), [row]);
for (const patch of [{ unexpected:true }, { employee:'claude' }, { employee:'nemotron' }, { employee:'missing' },
  { done:' ' }, { files:'foo' }, { files:['../x'] }, { files:['C:\\foo'] }, { files:['.git/config'] }, { after:['a'] }, { after:['b'] }]) {
  assert.throws(() => check({ ...row,...patch }));
}
assert.throws(() => check(row,row));
assert.throws(() => check({ ...row,after:['b'] },{ ...row,id:'b',after:['a'] }), /cycle/);
assert.deepEqual(estimate(p,'greet'), { planning:true });


import { test } from 'node:test';
test('scripted browser job saves, combines both parts and applies', async () => {
  globalThis.window = {};
  const saved = new Map();
  globalThis.localStorage = { getItem:k => saved.get(k), setItem:(k,v) => saved.set(k,v) };
  await import('./demoApi.js');
  const api = window.crewdeck.engine;
  const folder = 'demo';
  await api.load(folder);
  assert.deepEqual(await api.send(folder,'Prevent double bookings',{}), {});
  const plan = (await api.load(folder)).messages.find(m => m.role === 'plan');
  assert.equal(plan.status,'pending');
  assert.deepEqual(await api.start(folder,plan.id,plan.assignments,{}), {});
  const job = (await api.load(folder)).messages.find(m => m.build);
  assert.equal(job.status,'done',job.error);
  assert.equal((await api.changes(folder,job.id)).files.length,2);
  await api.apply(folder,job.id);
  assert.equal((await api.load(folder)).messages.find(m => m.build).build.state,'applied');
});

