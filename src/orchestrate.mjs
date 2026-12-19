// One job = one task sent to the team, or one build. Shared by the desktop engine (main process) and the web demo.
// It changes `project` in place and reports every change through emit('message' | 'state' | 'notice', value).
import { roster, planPrompt, validatePlan, stepPrompt, answerPrompt, buildPrompt, debatePrompt, splitVerdict, synthesisPrompt, taggedAgents, uid } from './team.mjs';

const usd = (n) => `$${n.toFixed(2)}`;
const nothing = (error = '') => ({ text: '', usage: { input: 0, output: 0, cost: 0 }, error });

export function createJob({ project, workspace, exec, cancel, emit }) {
  const active = new Set();
  const budget = Number(project.settings.budgetUsd) || 0;
  let spent = 0, reserved = 0, concurrent = 0;
  let stopped = false;

  function stop() {
    stopped = true;
    for (const id of active) cancel(id);
  }

  const put = (m) => {
    if (!project.messages.includes(m)) project.messages.push(m);
    emit('message', { ...m });
  };
  const setState = (patch) => {
    Object.assign(project, patch);
    emit('state', { usage: project.usage, synthesis: project.synthesis, busy: project.busy });
  };
  const setBusy = (iteration, of, label) => setState({ busy: { iteration, of, label } });

  /** True once the job must not start another run. Says why when the budget is the reason. */
  function halted() {
    if (!stopped && budget && budget - spent < 0.0001) {
      stop();
      emit('notice', `Stopped at this task's ${usd(budget)} Claude budget (${usd(spent)} used). Raise the budget to go further.`);
    }
    return stopped;
  }

  async function runOne(agent, prompt, fields, { canEdit = false, cwd = project.folder, slots = 0, claudeRuns = 1 } = {}) {
    const m = { role: 'agent', agentId: agent.id, text: '', steps: [], status: 'running', startedAt: Date.now(), canEdit, ...fields };
    put(m);
    active.add(m.id);
    let res;
    const limited = budget && agent.kind === 'claude';
    const share = slots ? Math.max(1, slots - concurrent) : claudeRuns - concurrent;
    const maxBudgetUsd = limited ? Math.floor((budget - spent - reserved) * 10000 / Math.max(1, share)) / 10000 : 0;
    if (limited && maxBudgetUsd <= 0) {
      stop();
      emit('notice', 'Too little Claude budget remains. Raise it and try again.');
    }
    if (limited) { reserved += maxBudgetUsd; concurrent++; }
    try {
      res = stopped ? nothing() : await exec({ runId: m.id, agent, prompt, cwd, allowEdits: canEdit, maxBudgetUsd }, (ev) => {
        if (ev.type === 'text' || ev.type === 'final') m.text = ev.text;
        else if (ev.type === 'step') m.steps = [...m.steps, ev.text];
        else return;
        put(m);
      });
    } catch (err) {
      res = nothing(String(err?.message || err));
    }
    active.delete(m.id);
    if (limited) { reserved -= maxBudgetUsd; concurrent--; }
    const { text, usage, error } = res;
    spent += usage.cost;
    if (!stopped && budget && /budget for this task/i.test(error)) {
      stop();
      emit('notice', 'Claude reached its share of the task budget. Raise the budget and try again.');
    }
    setState({ usage: { input: project.usage.input + usage.input, output: project.usage.output + usage.output, cost: project.usage.cost + usage.cost } });
    Object.assign(m, { text: text || m.text, error: stopped ? '' : error || '', cost: usage.cost, status: stopped ? 'stopped' : text ? 'done' : 'error', endedAt: Date.now() });
    put(m);
    return stopped ? '' : text;
  }

  const together = (agents, fn) => {
    const claudeRuns = agents.filter((a) => a.kind === 'claude').length;
    return Promise.all(agents.map((a) => fn(a, claudeRuns)));
  };

  // @tags run those agents, otherwise the whole team debates.
  async function debate(text) {
    const team = project.agents.filter((a) => a.enabled);
    const { rounds } = project.settings;
    const userMsg = { id: uid(), role: 'user', text, at: Date.now() };
    put(userMsg);
    const tagged = taggedAgents(text, team);

    if (tagged.length) {
      setBusy(1, 1, `asking ${tagged.map((a) => a.name).join(' + ')}`);
      await together(tagged, (a, claudeRuns) => runOne(a, answerPrompt(a, team, project, text, userMsg.id, false), { id: uid(), round: 1 }, { claudeRuns }));
      return;
    }

    const lead = team.find((a) => a.lead) || team[0];
    const solo = team.length === 1;
    // Round 1: everyone answers in parallel (read-only).
    setBusy(1, solo ? 1 : rounds, 'answering');
    const roots = {};
    let latest = {};
    await together(team, async (a, claudeRuns) => {
      roots[a.id] = uid();
      latest[a.id] = await runOne(a, answerPrompt(a, team, project, text, userMsg.id, false), { id: roots[a.id], round: 1 }, { claudeRuns });
    });
    if (solo || stopped) return;
    const answered = team.filter((a) => latest[a.id]);
    if (answered.length === 0) { emit('notice', 'No agent answered. Open the error under each message for the cause.'); return; }

    // Debate rounds: each agent sees the others' latest answers. Replies thread under round-1 messages.
    for (let r = 2; r <= rounds && answered.length > 1; r++) {
      if (halted()) return;
      setBusy(r, rounds, 'debating');
      const prev = latest;
      const next = {};
      await together(answered, async (a, claudeRuns) => {
        const others = answered.filter((o) => o.id !== a.id).map((o) => ({ name: o.name, text: prev[o.id] }));
        next[a.id] = (await runOne(a, debatePrompt(a, team, project, text, r, rounds, prev[a.id], others), { id: uid(), parentId: roots[a.id], round: r }, { claudeRuns })) || prev[a.id];
      });
      latest = next;
    }
    if (halted()) return;

    // The orchestrator summarizes the optional debate.
    const writer = latest[lead.id] ? lead : answered[0];
    setBusy(rounds, rounds, `${writer.name} writing the synthesis`);
    const finals = answered.map((a) => ({ name: a.name, text: latest[a.id] }));
    const id = uid();
    const synth = await runOne(writer, synthesisPrompt(writer, team, project, text, finals, false), { id, role: 'synthesis', round: rounds });
    if (synth) {
      const { body, verdict } = splitVerdict(synth);
      setState({ synthesis: { text: body, verdict, at: Date.now(), agents: finals.length, messageId: id, task: text } });
    }
  }

  /** One agent edits inside `info.path`, its own git worktree. */
  async function build(agent, task, plan, id, info) {
    setBusy(1, 1, `${agent.name} building`);
    await runOne(agent, buildPrompt(agent, { ...project, folder: info.path }, task, plan), { id, role: 'build', build: info }, { canEdit: true, cwd: info.path });
    const m = project.messages.find((x) => x.id === id);
    m.build = { ...info, state: 'ready', partial: m.status !== 'done' || Boolean(m.error) };
    put(m);
  }

  async function plan(goal) {
    const { orchestrator, employees } = roster(project.agents);
    const user = { id: uid(), role: 'user', text: goal, at: Date.now() };
    put(user);
    const m = { id: uid(), role: 'plan', agentId: orchestrator.id, goal, status: 'running', assignments: [] };
    put(m);
    let error = '';
    for (let attempt = 1; attempt <= 2 && !halted(); attempt++) {
      setBusy(attempt, 2, 'planning assignments');
      const id = uid();
      const raw = await runOne(orchestrator, planPrompt(project, goal, user.id, error), { id, parentId: m.id, role: 'planning' });
      if (halted()) break;
      const run = project.messages.find(r => r.id === id);
      if (run.error) { error = run.error; break; }
      try {
        m.assignments = validatePlan(JSON.parse(raw), employees);
        break;
      } catch (err) {
        error = err instanceof SyntaxError ? 'Return just the plan as valid JSON.' : err.message;
      }
    }
    m.spent = spent;
    m.status = stopped ? 'stopped' : m.assignments.length ? 'pending' : 'error';
    if (m.status === 'error') m.error = error;
    put(m);
    if (m.status === 'pending' && project.settings.skipApproval) await start(m.id, m.assignments);
  }

  async function start(planId, assignments) {
    const plan = project.messages.find(m => m.id === planId && m.role === 'plan');
    if (plan?.status !== 'pending') throw new Error('Choose a plan waiting for approval.');
    const { orchestrator, employees, team } = roster(project.agents);
    if (orchestrator?.id !== plan.agentId) throw new Error('The orchestrator changed. Restore it or send the goal again.');
    const rows = validatePlan({ assignments }, employees);
    spent = plan.spent;
    if (halted()) return;
    setBusy(0, rows.length, 'preparing assignments');
    const id = uid();
    const build = rows.some(a => a.files.length) ? await workspace.begin(id) : null;
    if (build?.dirty) emit('notice', 'Work starts from your last commit. Uncommitted changes are excluded.');
    const delivery = { id, role: build ? 'build' : 'report', agentId: orchestrator.id, status: 'running',
      text: '', steps: [], startedAt: Date.now(), build, planId };
    if (build) build.parts = [];
    put(delivery);
    const progress = rows.map(a => ({ id: a.id, status: 'queued', notes: [], attempt: 0 }));
    Object.assign(plan, { status: 'running', assignments: rows, progress });
    put(plan);
    const state = a => progress[rows.indexOf(a)];
    const lookup = id => progress.find(p => p.id === id);
    const results = items => items.map(a => {
      const p = state(a);
      return { title: a.title, employee: employees.find(e => e.id === a.employee).name, status: p.status,
        answer: p.answer, notes: p.notes, error: p.error };
    });
    async function invoke(agent, phase, cwd, data, edit = false) {
      const id = uid();
      const prompt = stepPrompt(agent, team, project, cwd, edit, plan.goal, phase, data);
      const text = await runOne(agent, prompt, { id, role: phase, parentId: planId }, { cwd, canEdit: edit, slots: phase === 'report' ? 1 : Math.min(3, rows.length) });
      const run = project.messages.find(m => m.id === id);
      if (phase === 'report') delivery.steps = run.steps;
      if (phase !== 'report' && halted()) return '';
      if (stopped) return '';
      if (run.error || !text.trim()) throw new Error(run.error || 'The agent returned no answer. Check its sign-in and try again.');
      return text.trim();
    }
    async function work(a) {
      const p = state(a);
      const agent = employees.find(e => e.id === a.employee);
      const prerequisites = results(rows.filter(r => a.after.includes(r.id)));
      let part;
      async function remove() {
        if (!part) return;
        await workspace.remove(part);
        build.parts = build.parts.filter(b => b !== part);
        part = null;
        put(delivery);
      }
      try {
        while (!halted() && p.attempt < 3) {
          p.attempt++;
          p.status = 'working';
          put(plan);
          if (a.files.length && !part) {
            part = await workspace.fork(build, uid());
            build.parts.push(part);
            put(delivery);
          }
          if (halted()) return;
          const cwd = part?.path || build?.path || project.folder;
          p.answer = await invoke(agent, 'work', cwd, { assignment: a, prerequisites, notes: p.notes, previous: p.answer }, Boolean(part));
          if (halted()) return;
          p.status = 'checking';
          put(plan);
          if (part) {
            p.diff = await workspace.diff(part);
            put(plan);
          }
          if (halted()) return;
          const review = await invoke(orchestrator, 'review', cwd, { assignment: a, prerequisites, answer: p.answer, diff: p.diff });
          if (halted()) return;
          if (/^accept$/i.test(review)) {
            const conflicts = part ? await workspace.merge(build, { ...part, tip: p.diff.tip }, a.title) : [];
            if (!conflicts.length) { p.status = 'accepted'; return; }
            p.notes.push('Redo on the latest combined work. Preserve earlier changes. Conflicts in ' + conflicts.join(', '));
            await remove();
          } else {
            const notes = review.match(/^changes:\s*(\S[\s\S]*)$/i);
            if (!notes) throw new Error('Unclear review. Expected “accept” or “changes” with notes. ' + review);
            p.notes.push(notes[1]);
          }
        }
      } catch (err) {
        p.error = err.message;
      } finally {
        if (p.status !== 'accepted') p.status = stopped ? 'stopped' : 'waiting';
        try { await remove(); } catch (err) { p.error = [p.error, 'Could not remove the employee copy. Check that the project repository and job folder still exist. ' + err.message].filter(Boolean).join('\n'); }
        put(plan);
      }
    }

    const activeRows = new Map();
    const paths = a => a.files.map(f => f.toLowerCase().replaceAll('\\', '/'));
    const overlaps = a => [...activeRows.keys()].some(b => paths(a).some(x =>
      paths(b).some(y => x === y || x.startsWith(y + '/') || y.startsWith(x + '/'))));
    try {
      // Refill a slot immediately, keeping a file reserved through review and any retries.
      do {
        for (const a of rows) {
          if (halted() || activeRows.size === 3) break;
          if (state(a).status !== 'queued' || overlaps(a) || !a.after.every(id => lookup(id).status === 'accepted')) continue;
          activeRows.set(a, work(a).finally(() => activeRows.delete(a)));
        }
        if (!activeRows.size) break;
        setBusy(progress.filter(p => p.status === 'accepted').length, rows.length, 'assignments accepted');
        await Promise.race(activeRows.values());
      } while (true);
      for (const p of progress) if (p.status === 'queued') p.status = stopped ? 'stopped' : 'blocked';
      put(plan);
      if (build) build.tip = await workspace.finish(build);
      if (!halted()) {
        setBusy(1, 1, 'writing the report');
        delivery.text = await invoke(orchestrator, 'report', build?.path || project.folder, results(rows));
      }
    } catch (err) {
      delivery.error = err.message;
    } finally {
      const partial = progress.some(p => p.status !== 'accepted');
      plan.status = stopped ? 'stopped' : partial ? 'waiting' : 'done';
      put(plan);
      delivery.status = stopped ? 'stopped' : delivery.error ? 'error' : 'done';
      delivery.endedAt = Date.now();
      if (build) Object.assign(build, { state: 'ready', partial: partial || delivery.status !== 'done' });
      put(delivery);
    }
  }

  const finishing = (fn) => async (...args) => { try { await fn(...args); } finally { setState({ busy: null }); } };
  return {
    project,
    send: finishing(text => project.settings.rounds > 1 || taggedAgents(text, roster(project.agents).team).length ? debate(text) : plan(text)),
    start: finishing(start),
    build: finishing(build),
    stop,
  };
}
