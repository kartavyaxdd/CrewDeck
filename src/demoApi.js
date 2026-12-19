// Browser stand-in for the Electron bridge, so the UI runs (and can be checked) without Electron.
// Every answer here is scripted, and the UI labels it as a demo.
import { createJob } from './orchestrate.mjs';
import { roster, newProject, uid } from './team.mjs';

const DEMO_FOLDER = 'C:\\demo\\booking-app';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SCRIPT = {
  claude: [
    'The slot check runs after the insert, so two people can book the same time. Move the availability check and the insert into one transaction.',
    'Codex is right that a unique index is the stronger guard; the transaction alone still races under read-committed. Revised: add a unique index on (room_id, starts_at) and keep the transaction for the friendly error.',
    'Add a unique index on `(room_id, starts_at)` and wrap the check and insert in one transaction, so a double booking fails at the database and the user sees "That slot was just taken".\n\nConsensus.',
  ],
  codex: [
    'Two requests can pass the availability check before either inserts. Add a unique index on `(room_id, starts_at)` so the second insert fails.',
    'Agree with Claude on returning a clear message. Keep the index as the real guard; the transaction is optional.',
  ],
  build: 'Added the unique index and moved the check and insert into one transaction. I could not run the migration: this copy has no database.',
};

const DIFF = {
  files: [
    { path: 'migrations/004_unique_slot.sql', added: 2, removed: 0, binary: false },
    { path: 'src/bookings.js', added: 8, removed: 3, binary: false },
  ],
  clipped: false,
  patch: `diff --git a/migrations/004_unique_slot.sql b/migrations/004_unique_slot.sql
new file mode 100644
--- /dev/null
+++ b/migrations/004_unique_slot.sql
@@ -0,0 +1,2 @@
+CREATE UNIQUE INDEX bookings_room_slot
+  ON bookings (room_id, starts_at);
diff --git a/src/bookings.js b/src/bookings.js
--- a/src/bookings.js
+++ b/src/bookings.js
@@ -12,7 +12,12 @@ export async function book(db, roomId, startsAt, userId) {
-  await db.query(INSERT_BOOKING, [roomId, startsAt, userId]);
-  const taken = await db.query(FIND_BOOKING, [roomId, startsAt]);
-  if (taken.rowCount > 1) throw new Error('Slot taken');
+  return db.transaction(async (tx) => {
+    try {
+      return await tx.query(INSERT_BOOKING, [roomId, startsAt, userId]);
+    } catch (err) {
+      if (err.code === UNIQUE_VIOLATION) throw new SlotTaken('That slot was just taken');
+      throw err;
+    }
+  });
 }
`,
};

if (!window.crewdeck) window.crewdeck = createDemoApi();

function createDemoApi() {
  const listeners = new Set();
  const cancelled = new Set();
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  let project = null;
  let job = null;

  const save = () => localStorage.setItem(`crewdeck:project:${project.folder}`, JSON.stringify({ ...project, busy: null }));
  const emit = (type, value) => {
    if (type !== 'notice') save();
    listeners.forEach((fn) => fn({ folder: project.folder, type, value:structuredClone(value) }));
  };

  const sample = (indices) => ({
    files: indices.map(i => DIFF.files[i]),
    patch: indices.map(i => DIFF.patch.split(/^(?=diff --git )/m)[i]).join(''), clipped: false,
  });
  const workspace = {
    begin: async id => ({ job:true, path:'demo', branch:'crewdeck/job-'+id, source:'main', state:'running', indices:[] }),
    fork: async (job,id) => ({ path:id }),
    diff: async part => {
      const run = project.messages.findLast(m => m.role === 'work' && m.samplePath === part.path);
      part.indices = run?.indices || [];
      return sample(part.indices);
    },
    merge: async (job,part) => { job.indices = [...new Set([...job.indices, ...part.indices])].sort(); return []; },
    remove: async () => {},
    finish: async () => 'demo',
  };

  async function exec({ runId, agent, prompt, cwd }, onEvent) {
    const key = agent.kind === 'codex' ? 'codex' : 'claude';
    const { employees } = roster(project.agents);
    const assignments = DIFF.files.map((f,i) => ({
      id: i ? 'booking' : 'index', employee: employees[i % employees.length].id,
      title: i ? 'Explain a taken slot' : 'Prevent duplicate bookings',
      instructions: i ? 'Handle duplicate slot errors in the booking transaction.' : 'Add a unique index on room and start time.',
      done: i ? 'Show a clear message for a taken slot.' : 'Only one booking can use a slot.',
      files:[f.path], after:[],
    }));
    const phase = prompt.match(/^Crewdeck (plan|work|review|report)\./m)?.[1];
    let scripted;
    if (phase === 'plan') scripted = JSON.stringify({ assignments });
    if (phase === 'work') {
      const { assignment } = JSON.parse(prompt.split('\n').find(l => l.startsWith('{"assignment":')));
      const indices = DIFF.files.flatMap((f,i) => assignment.files.includes(f.path) ? [i] : []);
      Object.assign(project.messages.find(m => m.id === runId), { samplePath:cwd, indices });
      scripted = indices.length ? assignment.done : SCRIPT[key][0];
    }
    if (phase === 'review') scripted = 'accept';
    if (phase === 'report') scripted = JSON.parse(prompt.split('\n').find(l => l.startsWith('['))).map(r => r.employee + ' · ' + r.title + ' (' + r.status + ')').join('\n') + '\n\nThe migration and booking flow haven’t been tested against a live database.';
    const text = scripted || (/private copy of the project/.test(prompt) ? SCRIPT.build
      : /single best final answer/.test(prompt) ? SCRIPT.claude[2]
        : SCRIPT[key][/Debate round/.test(prompt) ? 1 : 0]);
    onEvent({ type: 'step', text: key === 'codex' ? 'run rg -n "INSERT INTO bookings"' : 'Read src/bookings.js' });
    let shown = '';
    for (const word of text.split(' ')) {
      if (cancelled.has(runId)) return { text: '', usage: { input: 0, output: 0, cost: 0 }, error: '' };
      shown += (shown ? ' ' : '') + word;
      onEvent({ type: 'text', text: shown });
      await wait(35);
    }
    return { text, usage: { input: 1800, output: text.length / 4 | 0, cost: key === 'codex' ? 0 : 0.004 }, error: '' };
  }

  function configure(config) {
    Object.assign(project, config);
    save();
    return {};
  }
  async function withJob(fn) {
    if (job) return { error: 'The team is still working.' };
    job = createJob({ project, workspace, exec, cancel: (id) => cancelled.add(id), emit });
    try { await fn(job); } catch (err) { return { error:err.message }; } finally { job = null; }
    return {};
  }
  function setBuild(id, patch) {
    const m = project.messages.find((x) => x.id === id);
    m.build = { ...m.build, ...patch };
    emit('message', { ...m });
    return {};
  }

  return {
    demo: true,
    loadState: async () => load('crewdeck:state', { theme: 'light', recent: [] }),
    saveState: async (s) => localStorage.setItem('crewdeck:state', JSON.stringify(s)),
    pickFolder: async () => DEMO_FOLDER,
    folderExists: async () => true,
    onOpenFolder: () => () => {},
    openExternal: async (url) => window.open(url, '_blank', 'noopener'),
    // The web demo starts inside a project; ?home shows the home screen instead.
    startupFolder: async () => (new URLSearchParams(location.search).has('home') ? null : DEMO_FOLDER),
    checkTools: async (cmds) => Object.fromEntries(cmds.map((c) => [c, c === 'claudex' ? 'missing' : 'ready'])),
    appInfo: async () => ({ version: 'demo', platform: 'web' }),
    diagnostics: async () => 'Crewdeck web demo. No errors are recorded here.',
    logError: async () => {},
    onEngineEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    engine: {
      load: async (folder) => {
        if (project?.folder !== folder) {
          const initial = newProject(folder);
          initial.agents[2] = { ...initial.agents[2], id:'writer', name:'Writer', handle:'writer', command:'claude', enabled:true, label:'Claude Code' };
          project = { ...load('crewdeck:project:' + folder, initial), busy:null };
          // A page reload ends scripted runs, the same as closing the app ends real ones.
          project.messages = project.messages.map((m) => (m.status === 'running' ? { ...m, status: 'interrupted', ...(m.build && { build: { ...m.build, state: 'ready', partial: true } }) } : m));
        }
        return structuredClone(project);
      },
      configure: async (_folder, config) => configure(config),
      send: async (_folder, text, config) => { configure(config); return withJob((j) => j.send(text)); },
      start: async (_folder,id,rows,config) => { configure(config); return withJob(j => j.start(id,rows)); },
      stop: async () => { job?.stop(); return {}; },
      newSession: async () => {
        const messages = project.messages.filter((m) => m.build && m.build.state !== 'discarded');
        Object.assign(project, { messages, synthesis: null, usage: { input: 0, output: 0, cost: 0 } });
        save();
        return { ...project };
      },
      build: async (_folder, id, config) => {
        configure(config);
        const plan = project.messages.find((m) => m.id === id);
        const agent = project.agents.find((a) => a.id === plan.agentId) || project.agents[0];
        return withJob((j) => j.build(agent, project.synthesis?.task || '', plan.text, uid(), { path: 'C:\\demo\\copy', branch: 'crewdeck/double-booking', source: 'main', state: 'running' }));
      },
      changes: async (_folder,id) => sample(project.messages.find(m => m.id === id).build.indices || [0,1]),
      apply: async (_folder, id) => setBuild(id, { state: 'applied' }),
      discard: async (_folder, id) => setBuild(id, { state: 'discarded', applied: project.messages.find((m) => m.id === id).build.state === 'applied' }),
    },
  };
}
