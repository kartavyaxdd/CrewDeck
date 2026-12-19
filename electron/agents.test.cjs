// Self-check for the CLI stream parsers and safety flags: `npm test`.
const assert = require('node:assert');
const { buildArgs, parseLine, validateAgent } = require('./agents.cjs');

// Codex (format captured from codex-cli 0.177.3)
assert.deepStrictEqual(parseLine('codex', '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"pong"}}'),
  [{ type: 'text', text: 'pong' }]);
assert.deepStrictEqual(parseLine('codex', '{"type":"turn.completed","usage":{"input_tokens":17224,"output_tokens":5,"reasoning_output_tokens":2}}'),
  [{ type: 'usage', input: 17224, output: 7, cost: 0 }]);
assert.deepStrictEqual(parseLine('codex', 'WARN not json'), []);

// Claude stream-json
assert.deepStrictEqual(parseLine('claude', JSON.stringify({ type: 'assistant', message: { content: [
  { type: 'tool_use', name: 'Read', input: { file_path: 'a.js' } }, { type: 'text', text: 'hi' }] } })),
  [{ type: 'step', text: 'Read a.js' }, { type: 'text', text: 'hi' }]);
assert.deepStrictEqual(parseLine('claude', JSON.stringify({ type: 'result', result: 'done', total_cost_usd: 0.01, usage: { input_tokens: 3, cache_read_input_tokens: 7, output_tokens: 2 } })),
  [{ type: 'usage', input: 10, output: 2, cost: 0.01 }, { type: 'final', text: 'done' }]);

// Safety: no run ever gets a bypass or full-access mode
for (const allowEdits of [false, true]) {
  const all = [...buildArgs({ kind: 'claude' }, { allowEdits }), ...buildArgs({ kind: 'codex' }, { allowEdits })].join(' ');
  assert.ok(!/bypass|danger|skip-permissions/.test(all), all);
}
assert.ok(buildArgs({ kind: 'codex' }, { allowEdits: false }).includes('read-only'));

// Command validation at the shell boundary
const ok = (command, model = '') => validateAgent({ name: 'A', kind: 'claude', command, model });
assert.strictEqual(ok('claude'), 'claude');
assert.strictEqual(ok('C:\\Users\\me\\.local\\bin\\claude.exe'), 'C:\\Users\\me\\.local\\bin\\claude.exe');
assert.strictEqual(ok('claudex', 'claude-sonnet-5-5'), 'claudex');
for (const bad of ['claude & calc', 'claude | x', 'claude; rm', '"claude"', 'claude %PATH%', '$(x)', 'claude --dangerously-skip-permissions', '..\\evil', '']) {
  assert.throws(() => ok(bad), undefined, bad);
}
assert.throws(() => ok('claude', 'x" & calc'));
assert.throws(() => validateAgent({ kind: 'other', command: 'x' }));

console.log('agents: all checks passed');
