// Projects and messages in SQLite. Each message is also the record of its run, and of its worktree for builds.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Append only: the database's user_version is the number of entries already applied.
const MIGRATIONS = [
  `CREATE TABLE project (key TEXT PRIMARY KEY, data TEXT NOT NULL);
   CREATE TABLE message (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES project(key), data TEXT NOT NULL);
   CREATE INDEX message_project ON message(project);`,
];

const keyOf = (folder) => String(folder).toLowerCase();

function openStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'crewdeck.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const transaction = (fn) => {
    db.exec('BEGIN');
    try { fn(); db.exec('COMMIT'); } catch (err) { db.exec('ROLLBACK'); throw err; }
  };
  for (let v = db.prepare('PRAGMA user_version').get().user_version; v < MIGRATIONS.length; v++) {
    transaction(() => db.exec(`${MIGRATIONS[v]} PRAGMA user_version = ${v + 1};`));
  }

  const getProject = db.prepare('SELECT data FROM project WHERE key = ?');
  const setProject = db.prepare('INSERT INTO project (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data');
  const getMessages = db.prepare('SELECT data FROM message WHERE project = ? ORDER BY rowid');
  const setMessage = db.prepare('INSERT INTO message (id, project, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data');
  const dropMessage = db.prepare('DELETE FROM message WHERE id = ?');

  const store = {
    saveProject({ messages, busy, ...data }) { setProject.run(keyOf(data.folder), JSON.stringify(data)); },
    saveMessage(folder, m) { setMessage.run(m.id, keyOf(folder), JSON.stringify(m)); },
    deleteMessages(ids) { transaction(() => ids.forEach((id) => dropMessage.run(id))); },
    loadProject(folder) {
      const row = getProject.get(keyOf(folder));
      if (row) return { ...JSON.parse(row.data), messages: getMessages.all(keyOf(folder)).map((m) => JSON.parse(m.data)) };
      return importJson(folder);
    },
    close: () => db.close(),
  };

  // Crewdeck 1.0.0 kept one JSON file per project. Copy it in once; the file stays as a backup.
  function importJson(folder) {
    const file = path.join(dataDir, 'projects', crypto.createHash('sha1').update(keyOf(folder)).digest('hex') + '.json');
    let old;
    try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
    old.messages = (old.messages || []).map((m) => (m.status === 'running' ? { ...m, status: 'stopped' } : m));
    transaction(() => { store.saveProject(old); old.messages.forEach((m) => store.saveMessage(folder, m)); });
    return old;
  }

  // Runs die with the app, so anything still marked running belongs to a session that was closed or crashed.
  const update = db.prepare('UPDATE message SET data = ? WHERE id = ?');
  for (const row of db.prepare("SELECT id, data FROM message WHERE json_extract(data, '$.status') = 'running'").all()) {
    const m = { ...JSON.parse(row.data), status: 'interrupted' };
    for (const p of m.progress || []) if (['queued', 'working', 'checking'].includes(p.status)) p.status = 'interrupted';
    if (m.build) m.build = { ...m.build, state: 'ready', partial: true };
    update.run(JSON.stringify(m), row.id);
  }
  return store;
}

module.exports = { openStore, keyOf };
