// How each CLI kind is launched and how its JSON-lines stream is read.
// Prompts always go in on stdin, so nothing user-typed is ever shell-quoted.

// The command runs through a shell, so only plain program names or paths are allowed: no operators, quotes or variables.
const SAFE_COMMAND = /^[A-Za-z0-9_.\-\\/: ]{1,200}$/;
const SAFE_MODEL = /^[A-Za-z0-9_.\-:/[\]]{0,80}$/;

/** Throws a plain-language error when an agent's settings could not be run safely. */
function validateAgent(agent) {
  if (!agent || (agent.kind !== 'claude' && agent.kind !== 'codex')) throw new Error('Choose a CLI type for this agent.');
  const command = String(agent.command || '').trim();
  if (!command) throw new Error(`${agent.name || 'This agent'} has no command. Set one in its settings.`);
  if (!SAFE_COMMAND.test(command) || /(^|\s)-/.test(command) || /\.\.[\\/]/.test(command)) {
    throw new Error(`The command "${command}" contains characters Crewdeck won't pass to a shell. Use a program name like claude, or a full path.`);
  }
  if (!SAFE_MODEL.test(String(agent.model || ''))) throw new Error(`The model name "${agent.model}" contains unsupported characters.`);
  return command;
}

/** Build argv for one run. Safety: never a bypass/full-access mode. */
function buildArgs(agent, { allowEdits, maxBudgetUsd }) {
  if (agent.kind === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose',
      '--permission-mode', allowEdits ? 'acceptEdits' : 'default'];
    if (maxBudgetUsd > 0) args.push('--max-budget-usd', maxBudgetUsd.toFixed(4));
    if (agent.model) args.push('--model', agent.model);
    return args;
  }
  if (agent.kind === 'codex') {
    const args = ['exec', '--json', '--skip-git-repo-check',
      '--sandbox', allowEdits ? 'workspace-write' : 'read-only',
      '-c', 'approval_policy=never'];
    if (agent.model) args.push('--model', agent.model);
    args.push('-');
    return args;
  }
  throw new Error(`Unknown agent kind: ${agent.kind}`);
}

const short = (s, n = 80) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function describeTool(name, input = {}) {
  const target = input.file_path || input.path || input.pattern || input.command || input.url || input.query || '';
  return short(`${name}${target ? ' ' + String(target) : ''}`);
}

/**
 * Turn one stdout line into zero or more events:
 *   {type:'text', text}        final-answer text (appended)
 *   {type:'step', text}        tool use / command, shown under "What it did"
 *   {type:'usage', input, output, cost}
 *   {type:'error', text}
 */
function parseLine(kind, line) {
  let ev;
  try { ev = JSON.parse(line); } catch { return []; }
  const out = [];
  if (kind === 'claude') {
    if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
      for (const block of ev.message.content) {
        if (block.type === 'text' && block.text) out.push({ type: 'text', text: block.text });
        if (block.type === 'tool_use') out.push({ type: 'step', text: describeTool(block.name, block.input) });
      }
    } else if (ev.type === 'result') {
      const u = ev.usage || {};
      out.push({
        type: 'usage',
        input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
        output: u.output_tokens || 0,
        cost: typeof ev.total_cost_usd === 'number' ? ev.total_cost_usd : 0,
      });
      if (ev.subtype === 'error_max_budget_usd') out.push({ type: 'error', text: 'Stopped at the budget for this task.' });
      else if (ev.is_error) out.push({ type: 'error', text: String(ev.result || ev.subtype || 'Claude run failed') });
      else if (typeof ev.result === 'string' && ev.result) out.push({ type: 'final', text: ev.result });
    }
  } else if (kind === 'codex') {
    const item = ev.item || {};
    if (ev.type === 'item.completed' && item.type === 'agent_message' && item.text) {
      out.push({ type: 'text', text: item.text });
    } else if (ev.type === 'item.started' && item.type === 'command_execution') {
      out.push({ type: 'step', text: short(`run ${item.command || ''}`) });
    } else if (ev.type === 'item.completed' && item.type === 'file_change') {
      for (const c of item.changes || []) out.push({ type: 'step', text: short(`${c.kind || 'edit'} ${c.path || ''}`) });
    } else if (ev.type === 'turn.completed') {
      const u = ev.usage || {};
      out.push({ type: 'usage', input: u.input_tokens || 0, output: (u.output_tokens || 0) + (u.reasoning_output_tokens || 0), cost: 0 });
    } else if (ev.type === 'turn.failed' || ev.type === 'error') {
      out.push({ type: 'error', text: String((ev.error && ev.error.message) || ev.message || 'Codex run failed') });
    }
  }
  return out;
}

module.exports = { buildArgs, parseLine, validateAgent };
