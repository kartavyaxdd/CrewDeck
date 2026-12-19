import { useEffect, useRef, useState } from 'react';
import { AgentGlyph, Icon } from './icons.jsx';
import { estimate, roster } from './team.mjs';

const time = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
const secs = (m) => (m.endedAt && m.startedAt ? `${Math.max(1, Math.round((m.endedAt - m.startedAt) / 1000))}s` : '');

// Official npm packages for the two built-in CLI types.
const INSTALL = { claude: 'npm install -g @anthropic-ai/claude-code', codex: 'npm install -g @openai/codex' };
const SIGN_IN = { claude: 'claude auth login', codex: 'codex login' };

const EXAMPLES = [
  'Prevent double bookings and show a clear error when a slot is taken.',
  'Review the code I changed most recently. What would you push back on?',
  'Plan how to add tests to this project. Start with the riskiest part.',
];

// Small markdown subset: code fences, inline code, bold, headings, bullets. Rendered as React nodes, never raw HTML.
function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|@[\w-]+)/g).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 3) return <b key={i}>{part.slice(2, -2)}</b>;
    if (/^@[\w-]+$/.test(part)) return <span key={i} className="mention">{part}</span>;
    return part;
  });
}
function Markdown({ text }) {
  const blocks = text.split(/```/);
  return blocks.map((block, i) => {
    if (i % 2 === 1) return <pre key={i}><code>{block.replace(/^[\w-]*\n/, '')}</code></pre>;
    return block.split(/\n{2,}/).filter((p) => p.trim()).map((para, j) => {
      const lines = para.split('\n');
      if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
        return <ul key={`${i}-${j}`}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ''))}</li>)}</ul>;
      }
      const h = para.match(/^#{1,4}\s+(.*)/);
      if (h && lines.length === 1) return <h4 key={`${i}-${j}`}>{inline(h[1])}</h4>;
      return <p key={`${i}-${j}`}>{lines.map((l, k) => <span key={k}>{k > 0 && <br />}{inline(l)}</span>)}</p>;
    });
  });
}

/** `text` is a string, or an async function that returns one. */
export function CopyButton({ text, label = 'Copy' }) {
  const [state, setState] = useState('idle');
  const copy = async () => {
    try { await navigator.clipboard.writeText(typeof text === 'function' ? await text() : text); setState('done'); } catch { setState('failed'); }
    setTimeout(() => setState('idle'), 1600);
  };
  return (
    <button className="copy" onClick={copy} aria-label={label}>
      {state === 'done' ? <><Icon.check size={13} /> Copied</> : state === 'failed' ? "Couldn't copy" : label}
    </button>
  );
}

function Avatar({ agent, user }) {
  if (user) return <span className="avatar user" aria-hidden="true">You</span>;
  return <span className="avatar" style={{ '--c': agent.color }} aria-hidden="true"><AgentGlyph icon={agent.icon} color={agent.color} size={20} /></span>;
}

const BUILD_STATE = {
  running: 'Working in a private copy of your project.',
  ready: 'Ready to review. Your folder has not changed.',
  applied: 'Applied to your folder.',
  discarded: 'Discarded. Your folder was not changed.',
};
function BuildCard({ m, onReview }) {
  const { state, partial, conflicts, applied } = m.build;
  const text = state === 'discarded' && applied ? 'Applied to your folder. Its private copy was removed.'
    : state === 'ready' && conflicts?.length ? 'Not applied: it conflicts with newer changes in your folder.'
      : state === 'ready' && partial ? 'Unfinished. You can still review what was changed.' : BUILD_STATE[state];
  return (
    <div className="build-card">
      <span>{text}</span>
      {(state === 'ready' || state === 'applied') && <button className="ghost small" onClick={() => onReview(m.id)}>{state === 'ready' ? 'Review changes' : 'View changes'}</button>}
    </div>
  );
}

function Plan({ m, agents, busy, onStart, runs, revise }) {
  const [draft, setDraft] = useState(m.assignments);
  const pending = m.status === 'pending';
  const rows = pending ? draft : m.assignments;
  const { employees } = roster(agents);
  const change = (id, patch) => setDraft(rows.map(a => a.id === id ? { ...a, ...patch } : a));
  const remove = id => setDraft(rows.filter(a => a.id !== id).map(a => ({ ...a, after: a.after.filter(x => x !== id) })));
  return <section className="plan" aria-label="Assignments">
    <h3 className="serif">{pending ? 'Review assignments' : rows.length ? 'Assignments' : 'Assignment plan'}</h3>
    {pending && <p className="hint">Check the files and instructions before starting. Edits stay in private copies until you apply them.</p>}
    {!rows.length && m.status === 'running' && <p>Reading the project…</p>}
    {rows.map((a,i) => {
      const p = m.progress?.[i];
      return <div className="assignment" key={a.id}>
        <div className="assignment-head">
          <b>{a.id}</b>
          {pending ? <>
            <select aria-label={'Employee for ' + a.id} value={a.employee} onChange={e => change(a.id,{ employee:e.target.value })}>
              {!employees.some(e => e.id === a.employee) && <option value={a.employee}>Choose employee</option>}
              {employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            <button className="copy" disabled={rows.length === 1} onClick={() => remove(a.id)}>Remove</button>
          </> : <><span>{agents.find(e => e.id === a.employee)?.name || a.employee}</span>
            <span className={p?.status === 'accepted' ? 'ok' : 'muted'}>{p?.status} {p?.attempt > 1 && '· try ' + p.attempt}</span></>}
        </div>
        {pending ? <>
          <input aria-label="Assignment title" value={a.title} onChange={e => change(a.id,{ title:e.target.value })} />
          <details><summary>Edit instructions and files</summary>
            <label>Instructions<textarea rows={3} value={a.instructions} onChange={e => change(a.id,{ instructions:e.target.value })}/></label>
            <label>Done when<textarea rows={2} value={a.done} onChange={e => change(a.id,{ done:e.target.value })}/></label>
            <label>Files, one per line. Leave blank for read-only work.
              <textarea rows={2} value={a.files.join('\n')} onChange={e => change(a.id,{ files:e.target.value.split('\n') })}/></label>
            {rows.length > 1 && <p>Start after</p>}
            {rows.filter(b => b !== a).map(b => <label key={b.id}><input type="checkbox" checked={a.after.includes(b.id)}
              onChange={e => change(a.id,{ after:e.target.checked ? [...a.after,b.id] : a.after.filter(x => x !== b.id) })}/> {b.id} · {b.title}</label>)}
          </details>
        </> : <><b>{a.title}</b><details><summary>Instructions and result</summary>
          <p>{a.instructions}</p><p>Done when {a.done}</p>{p?.answer && <Markdown text={p.answer}/>}</details></>}
        <span className="muted small">{a.files.filter(Boolean).join(', ') || 'Read-only'}{a.after.length ? ' · After ' + a.after.join(', ') : ''}</span>
        {p?.notes.map((n,j) => <span key={j}>Review {j+1} · {n}</span>)}
        {p?.error && <span className="msg-error">{p.error}</span>}
        {p?.diff && <details><summary>Assignment diff · {p.diff.files.length} files</summary>
          <pre>{p.diff.patch || 'No files changed.'}{p.diff.clipped && '\nPreview cut short.'}</pre></details>}
      </div>;
    })}
    {pending && <button className="primary" disabled={Boolean(busy)} onClick={() => onStart(m.id, rows.map(a => ({ ...a, files:a.files.map(f => f.trim()).filter(Boolean) })))}>Start work</button>}
    {m.status === 'waiting' && <p>Some assignments need your input. Review the notes and send a revised goal. Only accepted work is included. <button className="ghost small" disabled={Boolean(busy)} onClick={() => revise(m.goal)}>Revise goal</button></p>}
    {['stopped','interrupted'].includes(m.status) && <p>Stopped before finishing.</p>}
    {m.error && <p className="msg-error" role="alert">{m.error}</p>}
    <details className="hint"><summary>Agent activity</summary>
      {runs.map(r => <div key={r.id}>{r.agentId} · {r.role} · {r.status}
        {r.steps.map((s,i) => <div key={i}>{s}</div>)}{r.error}</div>)}</details>
  </section>;
}

function Message({ m, agents, replies, onReview, onBuild }) {
  const [showSteps, setShowSteps] = useState(false);
  const [showThread, setShowThread] = useState(false);
  const agent = agents.find((a) => a.id === m.agentId) || { name: 'Removed agent', handle: 'agent', color: '#888', icon: 'ring' };
  if (m.role === 'user') {
    return (
      <article className="msg user-msg">
        <Avatar user />
        <div className="msg-body">
          <div className="msg-head"><b>You</b><span className="time">{time(m.at)}</span></div>
          <div className="msg-text"><Markdown text={m.text} /></div>
        </div>
      </article>
    );
  }
  return (
    <article className={`msg ${m.role === 'synthesis' ? 'synthesis-msg' : ''}`} id={`msg-${m.id}`}>
      <Avatar agent={agent} />
      <div className="msg-body">
        <div className="msg-head">
          <b style={{ color: agent.color }}>{agent.name}</b>
          <span className="handle">@{agent.handle}</span>
          {m.role === 'synthesis' && <span className="tag purple">Synthesis</span>}
          {m.round > 1 && m.role !== 'synthesis' && <span className="tag">Round {m.round}</span>}
          {m.planId && <span className="tag">Report</span>}
          {m.build && !m.planId && <span className="tag">Build</span>}
          {m.canEdit && !m.build && <span className="tag warn">Could edit files</span>}
          <span className="time">{time(m.startedAt)}</span>
        </div>
        {m.text ? <div className="msg-text"><Markdown text={m.text} /></div> : m.status === 'running' && <span className="typing inline" aria-label="Working"><i /><i /><i /></span>}
        {m.error && <div className="msg-error" role="alert">{m.error}</div>}
        {m.status === 'stopped' && <div className="msg-note">Stopped before finishing.</div>}
        {m.status === 'interrupted' && <div className="msg-note">Crewdeck closed before this finished. Send the task again to redo it.</div>}
        {(m.steps.length > 0 || m.status !== 'running') && (
          <div className="what-it-did">
            <button onClick={() => setShowSteps((v) => !v)} aria-expanded={showSteps}>
              <span className={m.status === 'done' ? 'ok' : m.status === 'running' ? 'accent' : 'bad'} aria-hidden="true">{m.status === 'running' ? '•' : m.status === 'done' ? '✓' : '!'}</span>
              <b>What it did</b><span className="muted">{m.steps.length} step{m.steps.length === 1 ? '' : 's'}{secs(m) && ` · ${secs(m)}`}</span>
              <span className="spacer" /><span className="muted">{showSteps ? 'Hide' : 'Show'}</span>
            </button>
            {m.text && m.status !== 'running' && <CopyButton text={m.text} label="Copy answer" />}
            {showSteps && (m.steps.length ? <ol>{m.steps.map((s, i) => <li key={i}>{s}</li>)}</ol> : <div className="muted small">Answered without using tools.</div>)}
          </div>
        )}
        {m.build && <BuildCard m={m} onReview={onReview} />}
        {onBuild && <button className="ghost small build-btn" onClick={() => onBuild(m.id)} title="Works in a private copy of your project. You review the changes before they reach your folder.">Build this with {agent.name}</button>}
        {replies.length > 0 && (
          <div className="thread">
            <button className="thread-btn" onClick={() => setShowThread((v) => !v)} aria-expanded={showThread}>
              <span className="avatar-stack">{replies.slice(0, 3).map((r) => <Avatar key={r.id} agent={agent} />)}</span>
              <b>{replies.length} debate repl{replies.length === 1 ? 'y' : 'ies'}</b>
              <span className="muted">Last {time(replies[replies.length - 1].startedAt)}</span>
              <span className="spacer" /><span className="muted" aria-hidden="true">{showThread ? '▾' : '›'}</span>
            </button>
            {showThread && <div className="thread-body">{replies.map((r) => <Message key={r.id} m={r} agents={agents} replies={[]} />)}</div>}
          </div>
        )}
      </div>
    </article>
  );
}

function SignedOut({ agents, onRecheck }) {
  const commands = [...new Set(agents.map((a) => a.command))];
  return (
    <div className="setup-banner" role="alert">
      <b>{commands.join(' and ')} {commands.length === 1 ? "isn't" : "aren't"} signed in.</b>
      <p>Run this in a terminal and finish signing in there, then check again. Crewdeck never sees your login.</p>
      {commands.map((c) => ({ c, fix: SIGN_IN[agents.find((a) => a.command === c).kind] })).map(({ c, fix }) => (
        <div className="cmd-row" key={c}><code>{fix}</code><CopyButton text={fix} label="Copy command" /></div>
      ))}
      <button className="ghost" onClick={onRecheck}>Check again</button>
    </div>
  );
}

/** Says what Send will start, and what it is likely to cost. */
function Estimate({ project, draft }) {
  const { planning, runs, claudeRuns, cost } = estimate(project, draft);
  if (planning) return <p className="hint">One planning run, with one retry if needed. Work, reviews and the report cost extra. Codex runs are outside the Claude budget.</p>;
  const other = runs - claudeRuns;
  return (
    <p className="hint">
      {runs} run{runs === 1 ? '' : 's'}
      {claudeRuns > 0 && (cost === null ? '. Cost estimate appears after the first task' : `, about $${cost.toFixed(2)} for Claude, based on this project's past runs`)}
      {other > 0 && '. Codex doesn’t report cost, so its runs aren’t in the estimate or the budget'}.
    </p>
  );
}

function MissingTools({ missing, onRecheck }) {
  const commands = [...new Set(missing.map((a) => a.command))];
  return (
    <div className="setup-banner" role="alert">
      <b>{commands.join(', ')} {commands.length === 1 ? "isn't" : "aren't"} installed or on PATH.</b>
      <p>Install it, sign in once in a terminal, then check again. Or turn that agent off on the canvas.</p>
      {missing.filter((a) => INSTALL[a.command]).map((a) => (
        <div className="cmd-row" key={a.id}><code>{INSTALL[a.command]}</code><CopyButton text={INSTALL[a.command]} label="Copy command" /></div>
      ))}
      <button className="ghost" onClick={onRecheck}>Check again</button>
    </div>
  );
}

export default function Chat({ project, update, busy, onStart, onSend, onStop, onBuild, onReview, missing, signedOut, onRecheck, onNewSession }) {
  const [draft, setDraft] = useState('');
  const [pick, setPick] = useState(0);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const { agents, messages, settings } = project;
  const enabled = agents.filter((a) => a.enabled);
  const top = messages.filter((m) => !m.parentId);
  const buildable = busy ? null : top.findLast((m) => !m.build); // the newest answer, if it finished
  const lastLen = messages.reduce((n, m) => n + (m.text?.length || 0), 0);

  useEffect(() => {
    const el = listRef.current;
    if (top.length && el && el.scrollHeight - el.scrollTop - el.clientHeight < 240) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastLen, Boolean(busy)]); // a finished job adds buttons under its last message

  // @-mention picker: active while the word under the cursor starts with @.
  const mention = draft.match(/(?:^|\s)@([\w-]*)$/);
  const matches = mention ? enabled.filter((a) => a.handle.toLowerCase().startsWith(mention[1].toLowerCase())) : [];
  const applyMention = (a) => {
    setDraft((d) => d.replace(/@([\w-]*)$/, `@${a.handle} `));
    setPick(0);
    inputRef.current?.focus();
  };

  const setSettings = (patch) => update((p) => ({ ...p, settings: { ...p.settings, ...patch } }));
  const tag = (a) => { setDraft((d) => `${d}${d && !d.endsWith(' ') ? ' ' : ''}@${a.handle} `); inputRef.current?.focus(); };
  const submit = () => { if (draft.trim() && !busy && enabled.length) { onSend(draft.trim()); setDraft(''); } };
  const debate = (settings.rounds || 1) - 1;

  function onKeyDown(e) {
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyMention(matches[Math.min(pick, matches.length - 1)]); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  }

  return (
    <section className="chat" aria-label="Team chat">
      <div className="chat-head">
        <h2 className="serif">Team chat</h2>
        <span className={`live ${busy ? 'on' : ''}`}><span className="dot ok" />{busy ? 'live' : 'idle'}</span>
        {enabled.map((a) => (
          <button key={a.id} className="chip" style={{ '--c': a.color }} onClick={() => tag(a)} title={`Ask only ${a.name}`}>
            <AgentGlyph icon={a.icon} color={a.color} size={14} /> {a.name}
          </button>
        ))}
        <span className="spacer" />
        <span className="muted small">{messages.length} messages</span>
        {messages.length > 0 && <button className="ghost small" disabled={Boolean(busy)} onClick={() => { if (confirm('Start a new session? This clears the chat for this project. Agents, brief and settings stay.')) onNewSession(); }}>New session</button>}
      </div>

      <div className="chat-list" ref={listRef}>
        {missing.length > 0 && <MissingTools missing={missing} onRecheck={onRecheck} />}
        {signedOut.length > 0 && <SignedOut agents={signedOut} onRecheck={onRecheck} />}
        {enabled.length === 0 && <div className="setup-banner"><b>No agents are on the team.</b><p>Edit an agent on the canvas and tick "On the team".</p></div>}
        {top.length === 0 && (
          <div className="empty">
            <h3 className="serif">Give the team a task.</h3>
            <p>{debate ? 'The team will debate the question and write one answer.' : <>{roster(agents).orchestrator?.name || 'The orchestrator'} will split your goal into assignments and check the results. {settings.skipApproval ? 'Work starts automatically.' : 'You review the plan before work starts.'}</>}</p>
            <div className="examples">
              {(window.crewdeck.demo ? EXAMPLES.slice(0,1) : EXAMPLES.slice(1)).map((ex) => <button key={ex} onClick={() => { setDraft(ex); inputRef.current?.focus(); }}>{ex}</button>)}
            </div>
          </div>
        )}
        {top.map((m) => m.role === 'plan' ? <Plan key={m.id + m.status} m={m} agents={agents} busy={busy} onStart={onStart} revise={goal => { setDraft(goal); inputRef.current?.focus(); }} runs={messages.filter(r => r.parentId === m.id)} /> : <Message key={m.id} m={m} agents={agents} replies={messages.filter((r) => r.parentId === m.id)} onReview={onReview}
          onBuild={m === buildable && ['agent','synthesis'].includes(m.role) && m.status === 'done' ? onBuild : null} />)}
      </div>

      <div className="composer">
        {matches.length > 0 && (
          <ul className="mention-menu" role="listbox" aria-label="Agents">
            {matches.map((a, i) => (
              <li key={a.id} role="option" aria-selected={i === pick} className={i === pick ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); applyMention(a); }}>
                <AgentGlyph icon={a.icon} color={a.color} size={16} /> <b>{a.name}</b> <span className="muted">@{a.handle}</span>
              </li>
            ))}
          </ul>
        )}
        <textarea ref={inputRef} rows={3} value={draft} aria-label="Message the team"
          placeholder={enabled.length ? 'Message the team… type @ to ask one agent' : 'Add an agent to the team first'}
          onChange={(e) => { setDraft(e.target.value); setPick(0); }} onKeyDown={onKeyDown} />
        <div className="composer-foot">
          <details className="options">
            <summary>{debate ? 'Debate · ' + debate : settings.skipApproval ? 'Auto-start' : 'Job settings'}</summary>
            <div>
              <label><input type="checkbox" disabled={Boolean(busy)} checked={Boolean(settings.skipApproval)} onChange={e => setSettings({ skipApproval:e.target.checked })}/> Skip plan approval</label>
              <label>Debate instead of assigning work
                <select disabled={Boolean(busy)} value={debate} onChange={e => setSettings({ rounds: Number(e.target.value)+1 })}>
                  {[0,1,2,3].map(d => <option key={d} value={d}>{d ? d + (d === 1 ? ' round' : ' rounds') : 'Off'}</option>)}
                </select>
              </label>
            </div>
          </details>
          <label className="seg small budget" title="Stops Claude when one task reaches this amount. Blank means no limit. Codex doesn't report cost, so it isn't counted.">
            <span className="seg-label">Claude budget $</span>
            <input type="number" min="0" step="0.5" placeholder="none" value={settings.budgetUsd || ''} disabled={Boolean(busy)}
              onChange={(e) => setSettings({ budgetUsd: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <span className="spacer" />
          {busy
            ? <button className="send stop" onClick={onStop} aria-label="Stop all agents" title="Stop all agents"><Icon.stop size={16} /></button>
            : <button className="send" onClick={submit} disabled={!draft.trim() || enabled.length === 0} aria-label="Send to the team" title="Send (Enter)"><Icon.send size={18} /></button>}
        </div>
        {draft.trim() && !busy && enabled.length > 0 && <Estimate project={project} draft={draft} />}
      </div>
    </section>
  );
}
