// The web app's stand-in for node:sqlite (web/core/node/sqlite.cjs), on SQLite's WebAssembly build.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const real = require('node:sqlite');
const adapter = require('../web/core/node/sqlite.cjs');

// The store as the browser's bundle has it: 'node:sqlite' is the stand-in.
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === 'node:sqlite' ? adapter : load.call(this, name, ...rest);
};
const { createHost } = require('../web/core/host.cjs');
const { seedDemo } = require('../web/core/demo-seed.cjs');
const { Store } = require('../electron/store.cjs');

before(async () => {
  const { default: init } = await import('@sqlite.org/sqlite-wasm');
  const sqlite3 = await init();
  adapter.configure(sqlite3, () => new sqlite3.oo1.DB(':memory:', 'c'));
});

test('it answers as node:sqlite does', () => {
  const answers = [real, adapter].map(({ DatabaseSync }) => {
    const db = new DatabaseSync(':memory:');
    const said = [];
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE t (a INTEGER, b TEXT, c REAL)');
    const add = db.prepare('INSERT INTO t(a,b,c) VALUES (?,?,?)');
    for (const row of [
      [Date.UTC(2030, 0, 1), '밤식빵', 1.5],
      [-3, null, 60],
      [2, 'x'],
    ]) {
      const { changes, lastInsertRowid } = add.run(...row);
      said.push([changes, lastInsertRowid]);
    }
    said.push(db.prepare('UPDATE t SET b=? WHERE a>?').run('y', 0).changes);
    said.push(db.prepare('DELETE FROM t WHERE a=?').run(99).changes);
    said.push(db.prepare('SELECT * FROM t WHERE a=?').get(99) === undefined);
    const all = db.prepare('SELECT * FROM t ORDER BY a');
    said.push(all.all().map((row) => ({ ...row })));
    // A statement kept from before a column was added knows of it.
    db.exec('ALTER TABLE t ADD COLUMN d INTEGER NOT NULL DEFAULT 7');
    said.push(
      db
        .prepare('SELECT * FROM t ORDER BY a')
        .all()
        .map((row) => ({ ...row })),
    );
    assert.throws(() => add.run(1, undefined, 1));
    // node:sqlite refuses a boolean up to Node 22 and binds it as 1 or 0 from Node 24 on. The
    // store never binds one, so only the stand-in is held to an answer here: it refuses.
    if (DatabaseSync !== real.DatabaseSync) assert.throws(() => add.run(1, true, 1));
    assert.throws(() => add.run(1, 'x', 1, 1));
    assert.throws(() => db.prepare('SELECT nothing FROM nowhere'));
    db.exec('BEGIN');
    add.run(5, 'gone', 5);
    db.exec('ROLLBACK');
    said.push({ ...db.prepare('SELECT COUNT(*) AS n FROM t').get() });
    db.close();
    return said;
  });
  assert.deepEqual(answers[1], answers[0]);
});

test('the store, the timer and record transfer run on it', async () => {
  assert.ok(new Store(':memory:').db instanceof adapter.DatabaseSync);
  let now = Date.now() - 3600000;
  const host = createHost({ dbPath: ':memory:', now: () => now, seed: seedDemo });
  const { tasks, sessions } = host.snapshot();
  assert.ok(sessions.length > 40);
  const task = tasks.find((item) => !item.completed && !item.archived);
  await host.command('timer:start', { taskId: task.id, mode: 'pomo', minutes: 1 });
  now += 90000;
  host.tick();
  assert.equal(host.snapshot().timer, null);
  assert.equal(host.snapshot().sessions.length, sessions.length + 1);
  const { records, count } = await host.command('records:export');
  const other = createHost({ dbPath: ':memory:' });
  const preview = await other.command('records:preview', { text: JSON.stringify(records) });
  const result = await other.command('records:import', {
    token: preview.token,
    mappings: preview.tasks.map((row) => ({ sourceTaskId: row.id, targetTaskId: '' })),
  });
  assert.equal(result.added, count);
  host.close();
  other.close();
});
