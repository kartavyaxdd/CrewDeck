import { CopyButton } from './Chat.jsx';
import { Icon } from './icons.jsx';

export default function Home({ recent, info, onOpen, onPick, onForget }) {
  return (
    <main className="home">
      <h1 className="serif">Your coding agents, on one task<span className="accent">.</span></h1>
      <p className="lede">An orchestrator splits your goal into assignments and checks each result. Review one combined diff before applying changes.</p>
      <button className="primary" onClick={onPick}><Icon.folder size={17} /> Open a project folder</button>
      <p className="muted small">Uses the CLIs already installed and signed in on this computer. Nothing leaves your machine except what those CLIs send.</p>
      {recent.length > 0 && (
        <section className="recent" aria-label="Recent projects">
          <h2 className="recent-title">Recent projects</h2>
          {recent.map((r) => (
            <div key={r.folder} className="recent-row">
              <button className="recent-item" onClick={() => onOpen(r.folder)}>
                <b>{r.name}</b>
                <span className="muted small">{r.folder}</span>
              </button>
              <button className="icon-btn" title="Remove from recent" aria-label={`Remove ${r.name} from recent projects`} onClick={() => onForget(r.folder)}><Icon.x size={15} /></button>
            </div>
          ))}
        </section>
      )}
      {info && <p className="muted small version">Crewdeck {info.version} <CopyButton text={window.crewdeck.diagnostics} label="Copy diagnostics" /></p>}
    </main>
  );
}
