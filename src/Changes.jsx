import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons.jsx';

const lineKind = (l) => (l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '');

// The header lines before the first @@ repeat the file name, so only the hunks are shown.
function FileDiff({ file, patch, clipped }) {
  if (file.binary) return <p className="muted">Binary file. No preview.</p>;
  const start = patch?.indexOf('\n@@') ?? -1;
  if (start < 0) return <p className="muted">{clipped ? 'This build is too large to show every file here. Open its folder to read the rest.' : 'Empty file, or only its permissions changed.'}</p>;
  return (
    <pre className="diff" tabIndex={0} aria-label={`Changes in ${file.path}`}>
      {patch.slice(start + 1).trimEnd().split('\n').map((l, i) => <span key={i} className={lineKind(l)}>{l || ' '}{'\n'}</span>)}
    </pre>
  );
}

/** Review one build: what changed, then apply it to the open folder or discard it. */
export default function Changes({ message, busy, load, onApply, onDiscard, onClose }) {
  const { build } = message;
  const dialog = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(0);
  const [working, setWorking] = useState('');

  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => {
    let live = true;
    load().then((res) => { if (live) { if (res.error) setError(res.error); else setData(res); } });
    return () => { live = false; };
  }, [message.id]);

  async function act(label, fn) {
    setWorking(label);
    setError('');
    const res = await fn();
    setWorking('');
    if (res?.error) setError(res.error);
    return !res?.error;
  }
  const remove = async () => {
    const question = build.state === 'applied'
      ? 'Remove this build’s private copy and branch? The changes you applied stay in your project.'
      : 'Discard this build? Its changes are deleted and can’t be recovered.';
    if (confirm(question) && await act('Removing…', onDiscard)) onClose();
  };

  const patches = data ? data.patch.split(/^(?=diff --git )/m).filter(Boolean) : [];
  const file = data?.files[picked];
  const total = (key) => data.files.reduce((n, f) => n + f[key], 0);

  return (
    <dialog className="changes" ref={dialog} onClose={onClose} aria-label="Changes in this build">
      <header>
        <h2 className="serif">Changes</h2>
        {data && <span className="muted">{data.files.length} file{data.files.length === 1 ? '' : 's'} · <span className="ok">+{total('added')}</span> <span className="bad">−{total('removed')}</span></span>}
        <span className="spacer" />
        <button className="icon-btn" aria-label="Close" onClick={() => dialog.current.close()}><Icon.x size={16} /></button>
      </header>

      {build.partial && build.state === 'ready' && <p className="changes-note">The agent didn't finish this build. Check it with care before applying.</p>}
      {build.conflicts?.length > 0 && build.state === 'ready' && (
        <div className="changes-note" role="alert">
          <b>Not applied: these files also changed in “{build.source}”.</b>
          <ul>{build.conflicts.map((f) => <li key={f}><code>{f}</code></li>)}</ul>
          Your folder is as it was. To combine them by hand, run <code>git merge {build.branch}</code> in a terminal, or discard this build and build again.
        </div>
      )}
      {error && <div className="msg-error" role="alert">{error}</div>}

      <div className="changes-body">
        {!data && !error && <p className="muted" role="status">Reading the changes…</p>}
        {data?.files.length === 0 && <p className="muted">This build changed no files. Read the agent's message for the reason.</p>}
        {file && (
          <>
            <ul className="file-list" aria-label="Changed files">
              {data.files.map((f, i) => (
                <li key={f.path}>
                  <button aria-current={i === picked} title={f.path} onClick={() => setPicked(i)}>
                    <span>{f.path}</span>
                    <small>{f.binary ? 'binary' : <><span className="ok">+{f.added}</span> <span className="bad">−{f.removed}</span></>}</small>
                  </button>
                </li>
              ))}
            </ul>
            <div className="file-diff"><FileDiff key={file.path} file={file} patch={patches[picked]} clipped={data.clipped} /></div>
          </>
        )}
      </div>

      <footer>
        <span className="muted small" role="status">{working || (build.state === 'applied' ? `Applied to “${build.source}”.` : `Applying merges this into “${build.source}” in your folder. Nothing is pushed.`)}</span>
        <span className="spacer" />
        <button className="danger" disabled={Boolean(working)} onClick={remove}>{build.state === 'applied' ? 'Remove private copy' : 'Discard'}</button>
        {build.state === 'ready' && (
          <button className="primary" disabled={Boolean(working || busy) || !data?.files.length} onClick={() => act('Applying…', onApply)}>
            <Icon.check size={16} /> Apply to my folder
          </button>
        )}
      </footer>
    </dialog>
  );
}
