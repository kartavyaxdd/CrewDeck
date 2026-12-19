import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, Background, BackgroundVariant, MiniMap, Handle, Position, BaseEdge,
  EdgeLabelRenderer, getBezierPath, useReactFlow,
} from '@xyflow/react';
import { AgentGlyph, Icon } from './icons.jsx';
import { uid } from './team.mjs';

const DEFAULT_LAYOUT = { hub: { x: 400, y: 700 }, synth: { x: 300, y: 800 } };

// ---------- nodes ----------
const handles = (
  <>
    <Handle type="target" position={Position.Left} id="l" />
    <Handle type="source" position={Position.Right} id="r" />
    <Handle type="target" position={Position.Top} id="t" />
    <Handle type="source" position={Position.Bottom} id="b" />
  </>
);

function AgentNode({ data }) {
  const { agent, running, onEdit } = data;
  return (
    <div className={`agent-node ${agent.enabled ? '' : 'disabled'} ${running ? 'running' : ''} ${agent.lead ? 'lead' : ''}`}
      style={{ '--c': agent.color }} onDoubleClick={onEdit}>
      {agent.lead && <span className="lead-badge">Orchestrator</span>}
      <div className="orb">
        <AgentGlyph icon={agent.icon} color={agent.color} size={50} />
        {running && <span className="typing"><i /><i /><i /></span>}
      </div>
      <div className="agent-name">{agent.name}</div>
      <div className="agent-model">{agent.model || agent.label}</div>
      <button className="node-edit nodrag" onClick={onEdit} title="Edit agent">edit</button>
      {handles}
    </div>
  );
}

function BriefNode({ data }) {
  const { brief, onEdit } = data;
  return (
    <div className="brief-node" onDoubleClick={onEdit}>
      <div className="brief-title">{brief.title || 'Brief'}</div>
      <div className="mono-label">BRIEF</div>
      {brief.text.trim()
        ? <div className="brief-text">{brief.text.trim().slice(0, 140)}</div>
        : <div className="brief-lines"><i /><i style={{ width: '70%' }} /><i style={{ width: '45%' }} /></div>}
      <button className="node-edit nodrag" onClick={onEdit}>edit</button>
      {handles}
    </div>
  );
}

function HubNode({ data }) {
  return <div className={`hub-node ${data.active ? 'active' : ''}`}>{data.label}{handles}</div>;
}

function SynthNode({ data }) {
  const { synthesis, onOpen } = data;
  const agreed = synthesis?.verdict === 'Consensus';
  return (
    <div className="synth-node" onClick={onOpen} role={synthesis ? 'button' : undefined} tabIndex={synthesis ? 0 : undefined}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()} aria-label={synthesis ? 'Show the synthesis in the chat' : undefined}>
      <div className="synth-head"><span className="purple-dot" /> <span className="mono-label">SYNTHESIZED ANSWER</span>{synthesis && <span className="star"><Icon.star size={14} /></span>}</div>
      <div className="synth-title">Latest Synthesis</div>
      <div className="synth-text">{synthesis ? synthesis.text.slice(0, 220) + (synthesis.text.length > 220 ? '…' : '') : 'Send the team a task. The orchestrator summarizes the debate here.'}</div>
      {synthesis
        ? <div className={`verdict ${agreed ? 'agreed' : synthesis.verdict ? 'split' : ''}`}>{synthesis.verdict || `${synthesis.agents} agents`}</div>
        : <div className="muted small synth-foot">Waiting for a task</div>}
      {handles}
    </div>
  );
}

// ---------- edge ----------
function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }) {
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  return (
    <>
      <BaseEdge id={id} path={path} className={`flow-edge ${data?.kind || ''} ${data?.active ? 'active' : ''}`} />
      {data?.label && (
        <EdgeLabelRenderer>
          <div className="edge-label" style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}>{data.label}</div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { agent: AgentNode, brief: BriefNode, hub: HubNode, synth: SynthNode };
const edgeTypes = { flow: FlowEdge };

// ---------- editors ----------
function AgentEditor({ agent, update, onClose }) {
  const set = (patch) => update((p) => ({
    ...p,
    agents: p.agents.map((a) => (a.id === agent.id ? { ...a, ...patch } : patch.lead ? { ...a, lead: false } : a)),
  }));
  const remove = () => { update((p) => ({ ...p, agents: p.agents.filter((a) => a.id !== agent.id) })); onClose(); };
  const field = (label, key, placeholder) => (
    <label>{label}<input value={agent[key]} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} /></label>
  );
  // Mirrors the main process check so a bad command is flagged while typing, not after a run fails.
  const badCommand = agent.command && (!/^[A-Za-z0-9_.\-\\/: ]{1,200}$/.test(agent.command) || /(^|\s)-/.test(agent.command));
  return (
    <div className="editor" role="dialog" aria-label={`Edit ${agent.name}`}>
      <div className="editor-head"><b>Agent</b><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon.x size={16} /></button></div>
      {field('Name', 'name')}
      {field('Handle (for @tags)', 'handle')}
      <label>CLI type
        <select value={agent.kind} onChange={(e) => set({ kind: e.target.value })}>
          <option value="claude">Claude Code protocol (claude, claudex)</option>
          <option value="codex">Codex protocol (codex)</option>
        </select>
      </label>
      {field('Command', 'command', 'claude')}
      {badCommand && <div className="field-error">Use only a program name or a full path. Flags, quotes and symbols like & or | aren't allowed.</div>}
      {field('Model (blank = CLI default)', 'model', 'e.g. sonnet, gpt-5.5')}
      {field('Caption', 'label')}
      <div className="row">
        <label>Color<input type="color" value={agent.color} onChange={(e) => set({ color: e.target.value })} /></label>
        <label>Icon
          <select value={agent.icon} onChange={(e) => set({ icon: e.target.value })}>
            {['burst', 'hex', 'star', 'ring'].map((i) => <option key={i}>{i}</option>)}
          </select>
        </label>
      </div>
      <label className="check"><input type="checkbox" checked={agent.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> On the team</label>
      <label className="check"><input type="checkbox" checked={agent.lead} disabled={agent.lead} onChange={() => set({ lead: true })} /> Orchestrator</label>
      <button className="danger" onClick={remove}><Icon.trash size={15} /> Remove agent</button>
    </div>
  );
}

function BriefEditor({ brief, update, onClose }) {
  const set = (patch) => update((p) => ({ ...p, brief: { ...p.brief, ...patch } }));
  return (
    <div className="editor wide" role="dialog" aria-label="Edit brief">
      <div className="editor-head"><b>Brief</b><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon.x size={16} /></button></div>
      <label>Title<input value={brief.title} onChange={(e) => set({ title: e.target.value })} /></label>
      <label>Context every agent gets with each task
        <textarea rows={10} value={brief.text} placeholder="Goal, constraints, definition of done..." onChange={(e) => set({ text: e.target.value })} />
      </label>
    </div>
  );
}

// ---------- canvas ----------
export default function Canvas({ project, update, busy, onHome, onPickFolder }) {
  const flow = useReactFlow();
  const [editing, setEditing] = useState(null); // agent id | 'brief'
  const [nodes, setNodes] = useState([]);
  const [panMode, setPanMode] = useState(true);
  const layout = project.layout || DEFAULT_LAYOUT;
  const running = new Set(project.messages.filter((m) => m.status === 'running' && !m.planId && m.role !== 'plan').map((m) => m.agentId));
  const lead = project.agents.find((a) => a.lead && a.enabled) || project.agents.find((a) => a.enabled);
  const debating = project.settings.rounds > 1;
  const plan = project.messages.findLast(m => m.role === 'plan' && m.status === 'running');
  const tasks = plan?.assignments.map((a,i) => ['working','checking'].includes(plan.progress?.[i].status) ? [a.employee,a.title] : null).filter(Boolean) || [];
  const others = project.agents.filter(a => a !== lead);
  const arrangement = JSON.stringify([lead?.id, others.map(a => a.id)]);
  function position(a) {
    if (layout.arrangement === arrangement) return { x:a.x, y:a.y };
    if (a === lead) return { x:400, y:175 };
    return { x:400 + 300 * (others.indexOf(a) - (others.length-1)/2), y:470 };
  }

  // Rebuild nodes from the project, keeping React Flow's measured sizes and selection.
  const key = JSON.stringify([project.agents, project.brief, layout, [...running], project.synthesis?.at, debating, tasks, busy?.label]);
  useEffect(() => {
    setNodes((prev) => {
      const keep = new Map(prev.map((n) => [n.id, n]));
      const mk = (n) => ({ ...keep.get(n.id), ...n, measured: keep.get(n.id)?.measured });
      return [
        mk({ id: 'brief', type: 'brief', position: { x: project.brief.x, y: project.brief.y }, data: { brief: project.brief, onEdit: () => setEditing('brief') } }),
        ...project.agents.map((a) => mk({ id: a.id, type: 'agent', position: position(a), data: { agent: { ...a, lead:a === lead }, running: running.has(a.id), onEdit: () => setEditing(a.id) } })),
        ...(debating ? [mk({ id: 'hub', type: 'hub', position: layout.hub, data: { label: busy ? busy.label[0].toUpperCase() + busy.label.slice(1) : 'Debate', active: debating } }),
        mk({ id: 'synth', type: 'synth', position: layout.synth, data: { synthesis: project.synthesis, onOpen: () => project.synthesis && document.getElementById(`msg-${project.synthesis.messageId}`)?.scrollIntoView({ behavior: 'smooth' }) } })] : []),
      ];
    });
  }, [key]);

  const edges = useMemo(() => {
    const out = [];
    if (lead) out.push({ id: 'e-brief', source: 'brief', sourceHandle: 'r', target: lead.id, targetHandle: 'l', type: 'flow', data: { label: 'CONTEXT', kind: 'context' } });
    if (!debating) {
      if (lead) for (const a of others.filter(a => a.enabled)) {
        const label = tasks.filter(([id]) => id === a.id).map(([,title]) => title).join(' · ');
        out.push({ id:'e-'+a.id, source:lead.id, sourceHandle:'b', target:a.id, targetHandle:'t', type:'flow',
          data:{ kind:'collab', active:Boolean(label), label:label || 'Employee' } });
      }
      return out;
    }
    for (const a of project.agents.filter((x) => x.enabled)) {
      out.push({ id: `e-${a.id}`, source: a.id, sourceHandle: 'b', target: 'hub', targetHandle: 't', type: 'flow',
        data: { kind: 'collab', active: running.has(a.id), label: a.lead ? '' : 'COLLABORATE' } });
    }
    out.push({ id: 'e-synth', source: 'hub', sourceHandle: 'b', target: 'synth', targetHandle: 't', type: 'flow', data: { kind: 'collab', active: debating } });
    return out;
  }, [key]);

  function persistPositions(_e, _node, dragged) {
    const pos = Object.fromEntries(dragged.map((n) => [n.id, n.position]));
    update((p) => ({
      ...p,
      agents: p.agents.map((a) => ({ ...a, ...(pos[a.id] || position(a)) })),
      brief: pos.brief ? { ...p.brief, ...pos.brief } : p.brief,
      layout: { arrangement, hub: pos.hub || (p.layout || DEFAULT_LAYOUT).hub, synth: pos.synth || (p.layout || DEFAULT_LAYOUT).synth },
    }));
  }

  function addAgent() {
    const id = uid();
    const vp = flow.screenToFlowPosition({ x: window.innerWidth * 0.35, y: window.innerHeight * 0.35 });
    update((p) => ({ ...p, agents: [...p.agents, { id, name: 'Agent', handle: `agent${p.agents.length + 1}`, kind: 'claude', command: 'claude', model: '', label: 'Claude Code', icon: 'ring', color: '#9B6BDF', enabled: true, lead: false, ...vp }] }));
    setEditing(id);
  }

  const editingAgent = project.agents.find((a) => a.id === editing);

  // Escape closes an open editor.
  useEffect(() => {
    if (!editing) return;
    const onKey = (e) => e.key === 'Escape' && setEditing(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  // Keep the whole team in view when the window or chat rail changes size.
  const wrapRef = useRef(null);
  useEffect(() => {
    let t;
    const ro = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => {
      // Narrow windows hide the canvas. Fitting, or animating, at zero width gives a NaN viewport and React Flow then loops forever.
      if (wrapRef.current?.clientWidth) flow.fitView({ padding: 0.36 });
    }, 150); });
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, [flow, arrangement, debating]);

  return (
    <section className="canvas">
      <aside className="tool-rail" aria-label="Canvas tools">
        <div className="mono-label">INSERT</div>
        <button className="icon-btn" title="Add agent" aria-label="Add agent" onClick={addAgent}><Icon.plus /></button>
        <button className="icon-btn" title="Edit brief" aria-label="Edit brief" onClick={() => setEditing('brief')}><Icon.brief /></button>
        <div className="rail-sep" />
        <div className="mono-label">PROJECT</div>
        <button className="icon-btn" title="Open another folder" aria-label="Open another folder" onClick={onPickFolder}><Icon.folder /></button>
      </aside>

      <div className="flow-wrap" ref={wrapRef}>
        <div className="crumbs">
          <button className="crumb" onClick={onHome}>HOME</button>
          <span className="slash">/</span>
          <span className="crumb current">{project.name.toUpperCase()}</span>
        </div>

        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={(changes) => setNodes((ns) => changes.applyTo(ns))}
          onNodeDragStop={persistPositions}
          fitView fitViewOptions={{ padding: 0.25 }} minZoom={0.3} maxZoom={1.8}
          panOnDrag={panMode} selectionOnDrag={!panMode}
          nodesConnectable={false} proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="var(--dots)" />
          {nodes.length > 6 && <MiniMap className="minimap" pannable zoomable nodeBorderRadius={20} style={{ width: 150, height: 100 }}
            nodeColor={(n) => (n.type === 'agent' ? n.data.agent.color : n.type === 'synth' ? '#8B5CF6' : 'var(--line)')} />}
        </ReactFlow>

        <div className="zoom-controls">
          <button className={`icon-btn ${panMode ? 'on' : ''}`} title={panMode ? 'Drag pans the canvas' : 'Drag selects'} aria-label="Pan mode" aria-pressed={panMode} onClick={() => setPanMode((v) => !v)}><Icon.hand size={16} /></button>
          <button className="icon-btn" title="Zoom out" aria-label="Zoom out" onClick={() => flow.zoomOut()}><Icon.zoomOut size={16} /></button>
          <button className="icon-btn" title="Zoom in" aria-label="Zoom in" onClick={() => flow.zoomIn()}><Icon.zoomIn size={16} /></button>
          <button className="icon-btn" title="Fit everything in view" aria-label="Fit everything in view" onClick={() => flow.fitView({ padding: 0.2, duration: 300 })}><Icon.fit size={16} /></button>
        </div>

        {editing === 'brief' && <BriefEditor brief={project.brief} update={update} onClose={() => setEditing(null)} />}
        {editingAgent && <AgentEditor agent={editingAgent} update={update} onClose={() => setEditing(null)} />}
      </div>
    </section>
  );
}
