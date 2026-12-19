// Stands in for claude and codex in tests: prints their JSON-lines formats and never calls a model.
// Words in the prompt pick the behaviour: FAKE_CRASH, FAKE_HANG, FAKE_HUGE, FAKE_BUDGET, FAKE_WRITE:<file>=<text>
const fs = require('node:fs');

const codex = process.argv[2] === 'exec';
const print = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { prompt += d; });
process.stdin.on('end', () => {
  const phase = prompt.match(/^Crewdeck (plan|work|review|report)\./m)?.[1];
  let reply;
  if (phase === 'plan') {
    const a = { id: 'a', employee: JSON.parse(prompt.match(/Eligible employees .*?: (.*)/)[1])[0][0],
      title: 'Write greeting', instructions: 'FAKE_WRITE:hello.txt=hello', done: 'Greeting exists', files: ['hello.txt'], after: [] };
    reply = /FAKE_INVALID/.test(prompt) || (/FAKE_RETRY/.test(prompt) && !/failed validation/.test(prompt)) ? '{}' : JSON.stringify({ assignments: [a] });
  } else if (phase === 'report') reply = 'Job report ready';
  else if (phase) {
    const data = JSON.parse(prompt.split('\n').find(l => l.startsWith('{"assignment":')));
    const task = data.assignment.instructions;
    if (phase === 'review') {
      reply = /REJECT/.test(task) || (/REVISE/.test(task) && !data.diff.patch.includes('+fixed')) ? 'changes: fix greeting' : 'accept';
    } else {
      prompt = task;
      if (data.notes.includes('fix greeting')) prompt = 'FAKE_WRITE:hello.txt=fixed';
      if (data.notes.some(n => n.includes('Conflicts in a.txt'))) prompt = 'FAKE_WRITE:a.txt=combined';
      if (/DELAY/.test(task)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
      for (const [,file,expected] of task.matchAll(/NEED:([\w.-]+)=(\w+)/g))
        if (fs.readFileSync(file, 'utf8').trim() !== expected) throw Error('Missing dependency');
    }
  }
  if (reply) prompt = '';
  prompt = prompt.slice(Math.max(0, prompt.lastIndexOf('Task from the user:'))); // not the chat history above it
  if (/FAKE_CRASH/.test(prompt)) { console.error('fake cli crashed'); process.exit(3); }
  if (/FAKE_HANG/.test(prompt)) { say('partial'); setInterval(() => {}, 1000); return; }
  if (/FAKE_BUDGET/.test(prompt) && !codex) {
    print({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.5, usage: {} });
    process.exit(1);
  }
  for (const [, file, text] of prompt.matchAll(/FAKE_WRITE:([\w./-]+)=(\w+)/g)) if (process.argv.includes('workspace-write') || process.argv.includes('acceptEdits')) fs.writeFileSync(file, text + '\n');

  const kind = /single best final answer/.test(prompt) ? 'synthesis' : /Debate round/.test(prompt) ? 'debate' : 'answer';
  const text = reply ?? (/FAKE_HUGE/.test(prompt) ? 'é'.repeat(1_000_000) : `${kind} from ${codex ? 'codex' : 'claude'} args[${process.argv.slice(2).join(' ')}]${kind === 'synthesis' ? '\nConsensus.' : ''}`);
  say(text);
  if (codex) print({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } });
  else print({ type: 'result', subtype: 'success', result: text, total_cost_usd: 0.1, usage: { input_tokens: 10, output_tokens: 5 } });
});

function say(text) {
  if (codex) print({ type: 'item.completed', item: { type: 'agent_message', text } });
  else print({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.js' } }, { type: 'text', text }] } });
}
