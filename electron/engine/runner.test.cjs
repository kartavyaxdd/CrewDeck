const { describe, test } = require('node:test');
const assert = require('node:assert');
const { runAgent, cancelRun, checkTool } = require('./runner.cjs');
const { FAKE, tempDir } = require('../../test/helpers.cjs');

const claude = { name: 'Claude', kind: 'claude', command: FAKE };
const codex = { name: 'Codex', kind: 'codex', command: FAKE };
const run = (t, agent, prompt, extra = {}, onEvent = () => {}, timeout) =>
  runAgent({ runId: prompt, agent, prompt, cwd: tempDir(t), ...extra }, onEvent, timeout);

// Each test has its own temp folder, so they can run side by side.
describe('runner', { concurrency: 4 }, () => {
test('reads text, usage and steps from both formats', async (t) => {
  const events = [];
  const a = await run(t, claude, 'hi', {}, (e) => events.push(e.type));
  assert.match(a.text, /answer from claude/);
  assert.deepStrictEqual(a.usage, { input: 10, output: 5, cost: 0.1 });
  assert.deepStrictEqual(events, ['step', 'text', 'usage', 'final']);
  const b = await run(t, codex, 'hi');
  assert.match(b.text, /answer from codex.*read-only/);
  assert.strictEqual(b.usage.cost, 0);
});

test('the budget flag reaches Claude only', async (t) => {
  assert.match((await run(t, claude, 'hi', { maxBudgetUsd: 1.5 })).text, /--max-budget-usd 1\.5000/);
  assert.doesNotMatch((await run(t, codex, 'hi', { maxBudgetUsd: 1.5 })).text, /budget/);
  assert.match((await run(t, claude, 'FAKE_BUDGET')).error, /budget for this task/);
});

test('reports a crash, a missing program and a missing folder', async (t) => {
  assert.match((await run(t, claude, 'FAKE_CRASH')).error, /fake cli crashed/);
  assert.match((await run(t, { ...claude, command: 'no-such-cli-here' }, 'hi')).error, /isn't installed/);
  assert.match((await runAgent({ runId: 'x', agent: claude, prompt: 'hi', cwd: 'C:\\nope\\nope' }, () => {})).error, /no longer exists/);
});

test('keeps large multi-byte output intact', async (t) => {
  assert.strictEqual((await run(t, claude, 'FAKE_HUGE')).text, 'é'.repeat(1_000_000));
});

test('stops on cancel and on timeout', async (t) => {
  const stopped = run(t, claude, 'FAKE_HANG', {}, () => cancelRun('FAKE_HANG'));
  assert.strictEqual((await stopped).text, 'partial');
  assert.match((await run(t, claude, 'FAKE_HANG again', {}, () => {}, 1500)).error, /without finishing/);
});

test('tool check tells missing from ready', async () => {
  assert.strictEqual(await checkTool('no-such-cli-here'), 'missing');
  assert.strictEqual(await checkTool('claude & calc'), 'missing');
  assert.strictEqual(await checkTool('node'), 'ready');
});
});
