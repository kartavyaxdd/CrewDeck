import { Component, useCallback, useEffect, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import Canvas from './Canvas.jsx';
import Changes from './Changes.jsx';
import Chat, { CopyButton } from './Chat.jsx';
import Home from './Home.jsx';
import { AgentGlyph, Icon, Logo } from './icons.jsx';

const api = window.crewdeck;
const configOf = ({ agents, brief, settings, layout }) => ({ agents, brief, settings, layout });
const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

// Keeps a rendering bug from blanking the whole window; the project data on disk is untouched.
class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { api.logError(error?.stack || String(error)); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h2 className="serif">Something on this screen broke.</h2>
        <p className="muted">Your chats and settings are saved. Reload to continue.</p>
        <pre>{String(this.state.error?.message || this.state.error)}</pre>
        <button className="primary" onClick={() => location.reload()}>Reload Crewdeck</button>
        <CopyButton text={api.diagnostics} label="Copy diagnostics" />
      </div>
    );
  }
}

export default function App() {
  return <ErrorBoundary><Workspace /></ErrorBoundary>;
}

function Workspace() {
  const [appState, setAppState] = useState(null); // { theme, recent: [{folder,name,at}] }
  const [project, setProject] = useState(null);
  const [chatMode, setChatMode] = useState('rail'); // rail | full
  const [reviewing, setReviewing] = useState(null); // message id of the build open in Changes
  const [tools, setTools] = useState({});
  const [notice, setNotice] = useState(null);
  const [info, setInfo] = useState(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const busy = project?.busy || null; // { iteration, of, label } while a run is active

  // ---------- load / persist ----------
  useEffect(() => { api.loadState().then(setAppState); api.appInfo?.().then(setInfo); }, []);
  const startupChecked = useRef(false);
  useEffect(() => {
    if (!appState || startupChecked.current) return;
    startupChecked.current = true;
    api.startupFolder().then((f) => f && openFolder(f));
  }, [appState]);
  // The engine in the main process owns messages and runs; these events keep this window's copy current.
  useEffect(() => api.onEngineEvent(({ folder, type, value }) => {
    if (type === 'notice') return setNotice(value);
    setProject((p) => {
      if (p?.folder !== folder) return p;
      if (type === 'state') return { ...p, ...value };
      const known = p.messages.some((m) => m.id === value.id);
      return { ...p, messages: known ? p.messages.map((m) => (m.id === value.id ? value : m)) : [...p.messages, value] };
    });
  }), []);
  useEffect(() => api.onOpenFolder?.((f) => { if (!projectRef.current?.busy) openFolder(f); }), []);
  useEffect(() => {
    const onError = (e) => api.logError(e.error?.stack || e.reason?.stack || e.message || String(e.reason));
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onError);
    return () => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onError); };
  }, []);
  useEffect(() => { if (appState) document.documentElement.dataset.theme = appState.theme; }, [appState?.theme]);
  useEffect(() => {
    if (!project) return;
    const t = setTimeout(() => api.engine.configure(project.folder, configOf(project)), 400);
    return () => clearTimeout(t);
  }, [project?.folder, project?.agents, project?.brief, project?.settings, project?.layout]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const toolKey = project?.agents.map((a) => `${a.command}:${a.enabled}`).join();
  const checkTools = useCallback(() => {
    const p = projectRef.current;
    if (!p) return;
    const cmds = [...new Set(p.agents.filter((a) => a.enabled).map((a) => a.command))];
    api.checkTools(cmds).then(setTools);
  }, []);
  useEffect(checkTools, [toolKey]);

  const updateAppState = (fn) => setAppState((s) => { const n = fn(s); api.saveState(n); return n; });

  async function openFolder(folder) {
    if (!folder) return;
    if (api.folderExists && !(await api.folderExists(folder))) {
      updateAppState((s) => ({ ...s, recent: s.recent.filter((r) => r.folder !== folder) }));
      setNotice(`That folder is gone or was moved: ${folder}. Removed it from recent projects.`);
      return;
    }
    const p = await api.engine.load(folder);
    if (p.error) { setNotice(p.error); return; }
    setProject(p);
    updateAppState((s) => ({ ...s, recent: [{ folder, name: p.name, at: Date.now() }, ...s.recent.filter((r) => r.folder !== folder)].slice(0, 12) }));
  }

  // ---------- project mutation helpers ----------
  const update = useCallback((fn) => setProject((p) => (p ? fn(p) : p)), []);
  /** Run an engine command on the open project and show its error, if any. */
  async function command(name, ...args) {
    const res = await api.engine[name](project.folder, ...args);
    if (res.error) setNotice(res.error);
    return res;
  }

  async function newSession() {
    const { error, messages, synthesis, usage } = await command('newSession');
    if (error) return;
    update((p) => ({ ...p, messages, synthesis, usage }));
    setNotice(messages.length ? 'Started a new session. Builds you still have a private copy of are kept.' : 'Started a new session. Agents, brief and settings are kept.');
  }

  if (!appState) return null;
  const theme = appState.theme;
  const toggleTheme = () => updateAppState((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }));

  const enabled = project ? project.agents.filter((a) => a.enabled) : [];
  const missing = enabled.filter((a) => tools[a.command] === 'missing');
  const signedOut = enabled.filter((a) => tools[a.command] === 'signed-out');
  const underReview = reviewing && project?.messages.find((m) => m.id === reviewing);
  const msgCount = project ? project.messages.length : 0;

  return (
    <div className="app">
      {api.demo && <div className="demo-banner">Browser demo · Try the scripted double-booking fix. Download Crewdeck to run your own CLIs.</div>}
      <header className="topbar">
        <div className="brand"><Logo /> <span>Crewdeck</span></div>
        {project && <span className="project-pill" title={project.folder}>{project.name}</span>}
        <div className="spacer" />
        {project && (
          <>
            <div className="avatar-stack hide-narrow" aria-hidden="true">
              {enabled.map((a) => (
                <span key={a.id} className="mini-avatar" style={{ '--c': a.color }}><AgentGlyph icon={a.icon} color={a.color} size={16} /></span>
              ))}
            </div>
            <span className="muted hide-narrow">{enabled.length} agent{enabled.length === 1 ? '' : 's'}</span>
            <div className="seg hide-narrow" role="group" aria-label="Chat layout">
              <Icon.chat size={15} />
              <span className="mono-label">CHAT</span>
              <button aria-pressed={chatMode === 'rail'} className={chatMode === 'rail' ? 'on' : ''} onClick={() => setChatMode('rail')}>Rail</button>
              <button aria-pressed={chatMode === 'full'} className={chatMode === 'full' ? 'on' : ''} onClick={() => setChatMode('full')}>Full</button>
            </div>
          </>
        )}
        <button className="icon-btn" title={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} onClick={toggleTheme}>
          {theme === 'dark' ? <Icon.sun /> : <Icon.moon />}
        </button>
      </header>

      {!project ? (
        <Home recent={appState.recent} info={info} onOpen={openFolder} onPick={async () => openFolder(await api.pickFolder())}
          onForget={(folder) => updateAppState((s) => ({ ...s, recent: s.recent.filter((r) => r.folder !== folder) }))} />
      ) : (
        <main className={`workspace ${chatMode}`}>
          {chatMode === 'rail' && (
            <ReactFlowProvider>
              <Canvas project={project} update={update} busy={busy} onHome={() => !busy && setProject(null)}
                onPickFolder={async () => { if (!busy) openFolder(await api.pickFolder()); }} />
            </ReactFlowProvider>
          )}
          <Chat project={project} update={update} busy={busy} onStop={() => command('stop')}
            onStart={(id, assignments) => command('start', id, assignments, configOf(project))}
            onSend={(text) => command('send', text, configOf(project))}
            onBuild={(id) => command('build', id, configOf(project))} onReview={setReviewing}
            missing={missing} signedOut={signedOut} onRecheck={checkTools} onNewSession={newSession} onOpenExternal={api.openExternal} />
        </main>
      )}

      {underReview && (
        <Changes message={underReview} busy={busy} onClose={() => setReviewing(null)}
          load={() => api.engine.changes(project.folder, underReview.id)}
          onApply={() => api.engine.apply(project.folder, underReview.id)}
          onDiscard={() => api.engine.discard(project.folder, underReview.id)} />
      )}

      {notice && <div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(null)}><Icon.x size={14} /></button></div>}

      {project && (
        <footer className="statusbar">
          <span className={`dot ${missing.length || signedOut.length ? 'warn' : 'ok'}`} />
          <span>{missing.length ? `${missing.map((a) => a.command).join(', ')} not found` : signedOut.length ? `${signedOut.map((a) => a.command).join(', ')} signed out` : 'All agents ready'}</span>
          <span className="sep" />
          <span className="path" title={project.folder}>{project.folder}</span>
          <div className="spacer" />
          {busy && <span className="accent" role="status">{busy.iteration}/{busy.of} · {busy.label}</span>}
          <span className="hide-narrow">{msgCount} messages</span>
          <span className="hide-narrow" title="Tokens sent to and received from the agents this session">{fmtK(project.usage.input)} in / {fmtK(project.usage.output)} out</span>
          <span title="Claude reports its cost; Codex doesn't, so its usage is not included">Claude cost ${project.usage.cost.toFixed(3)}</span>
        </footer>
      )}
    </div>
  );
}
