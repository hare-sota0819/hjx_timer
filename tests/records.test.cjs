const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Store } = require('../electron/store.cjs');
const { exportRecords, previewRecords, importRecords } = require('../electron/records.cjs');
const start = new Date(2026, 10, 4, 23, 50).getTime();
function fixture(t) {
  const store = new Store(':memory:', { seed: false });
  t.after(() => store.close());
  const project = store.addProject({ name: 'Research' }),
    task = store.addLocalTask({
      projectId: project.id,
      title: 'Analysis',
      notes: 'Source note',
      tags: ['paper'],
    });
  return { store, project, task };
}
function session(store, taskId, extra = {}) {
  const s = {
    id: randomUUID(),
    taskId,
    mode: 'free',
    targetSeconds: 0,
    startedAt: start,
    endedAt: start + 1800000,
    seconds: 1200,
    segments: [
      { start, end: start + 600000 },
      { start: start + 1200000, end: start + 1800000 },
    ],
    ...extra,
  };
  store.addSession(s);
  return s;
}
const mappings = (preview) =>
  preview.tasks.map((t) => ({ sourceTaskId: t.id, targetTaskId: t.targetTaskId }));

test('export includes only completed sessions and their task context, excluding Apple IDs/settings/live timers', (t) => {
  const { store, project, task } = fixture(t);
  store.updateTask(task.id, {
    reminderId: 'private-apple-id',
    reminderListId: 'private-list',
    remoteModified: 'remote-v1',
  });
  store.setSetting('activeTimer', { id: 'still-running', taskId: task.id });
  store.setSetting('preferences', {
    appleEnabled: true,
    reminderListId: 'private-list',
    goalName: 'Private goal',
  });
  store.addProject({ name: 'Unrelated' });
  store.addTask({ projectId: project.id, title: 'Never measured' });
  session(store, task.id);
  const before = store.snapshot(),
    doc = exportRecords(store);
  assert.equal(doc.sessions.length, 1);
  assert.equal(doc.tasks.length, 1);
  assert.equal(doc.projects.length, 1);
  assert.equal(doc.tasks[0].notes, 'Source note');
  assert.deepEqual(doc.tasks[0].tags, ['paper']);
  for (const value of [
    'private-apple-id',
    'private-list',
    'remote-v1',
    'Private goal',
    'still-running',
    'Never measured',
  ])
    assert.equal(JSON.stringify(doc).includes(value), false);
  assert.deepEqual(store.snapshot(), before);
});

test('import merges different device IDs into the selected task, preserves local metadata and adds only new sessions', (t) => {
  const source = fixture(t),
    target = fixture(t);
  const first = session(source.store, source.task.id);
  target.store.updateTask(target.task.id, {
    notes: 'Local edit',
    completed: true,
    reminderId: 'local-apple-id',
    dirty: true,
  });
  const before = target.store.task(target.task.id),
    doc = exportRecords(source.store),
    preview = previewRecords(target.store, doc);
  assert.equal(preview.tasks[0].targetTaskId, target.task.id);
  assert.deepEqual(importRecords(target.store, doc, mappings(preview)), {
    added: 1,
    skipped: 0,
    createdTasks: 0,
    createdProjects: 0,
  });
  assert.equal(target.store.sessions()[0].taskId, target.task.id);
  assert.equal(target.store.sessions()[0].seconds, 1200);
  assert.deepEqual(target.store.sessions()[0].segments, first.segments);
  assert.deepEqual(target.store.task(target.task.id), before);
  assert.equal(importRecords(target.store, doc, []).added, 0);
  // Remember the choice even after both local display names change.
  target.store.updateProject(target.project.id, { name: 'Renamed', color: '#123456' });
  target.store.updateTask(target.task.id, { title: 'Renamed task' });
  session(source.store, source.task.id, { id: randomUUID() });
  const next = exportRecords(source.store),
    nextPreview = previewRecords(target.store, next);
  assert.equal(nextPreview.count, 1);
  assert.equal(nextPreview.skipped, 1);
  assert.equal(nextPreview.tasks[0].targetTaskId, target.task.id);
  importRecords(target.store, next, mappings(nextPreview));
  assert.equal(target.store.sessions().length, 2);
});

test('unknown tasks are created without Apple links and stay deduplicated when exported back', (t) => {
  const source = fixture(t),
    target = new Store(':memory:', { seed: false });
  t.after(() => target.close());
  source.store.updateTask(source.task.id, {
    completed: true,
    completedAt: start + 0.5,
    reminderId: 'remote',
    dirty: true,
  });
  session(source.store, source.task.id);
  target.setSetting('preferences', { appleEnabled: true, reminderListId: 'destination-list' });
  const doc = exportRecords(source.store),
    result = importRecords(target, doc, mappings(previewRecords(target, doc)));
  assert.equal(result.createdTasks, 1);
  assert.equal(result.createdProjects, 1);
  const created = target.task(source.task.id);
  assert.equal(created.completed, true);
  assert.equal(created.completedAt, source.store.task(source.task.id).completedAt);
  assert.equal(created.reminderId, null);
  assert.equal(created.reminderListId, null);
  assert.equal(created.managedReminder, false);
  assert.equal(created.dirty, false);
  target.prepareNewReminders();
  assert.equal(target.task(source.task.id).reminderListId, null);
  assert.deepEqual(target.getSetting('preferences'), {
    appleEnabled: true,
    reminderListId: 'destination-list',
  });
  assert.equal(importRecords(source.store, exportRecords(target), []).added, 0);
});

test('a project that comes in from a file made before 0.21.0 takes the colour in place of its old one', (t) => {
  const source = fixture(t),
    target = new Store(':memory:', { seed: false });
  t.after(() => target.close());
  source.store.updateProject(source.project.id, { name: 'Research', color: '#9abbab', mark: '' });
  session(source.store, source.task.id);
  const doc = exportRecords(source.store);
  importRecords(target, doc, mappings(previewRecords(target, doc)));
  assert.equal(target.projects().find((p) => p.name === 'Research').color, '#2d9c75');
});

test('sessions deleted individually or through project deletion are not resurrected by repeat imports', (t) => {
  const source = fixture(t),
    target = new Store(':memory:', { seed: false });
  t.after(() => target.close());
  const a = session(source.store, source.task.id),
    b = session(source.store, source.task.id);
  const doc = exportRecords(source.store);
  importRecords(target, doc, mappings(previewRecords(target, doc)));
  target.deleteSession(a.id);
  assert.equal(previewRecords(target, doc).count, 0);
  target.deleteProject(source.project.id);
  assert.equal(target.db.prepare('SELECT COUNT(*) AS n FROM deleted_sessions').get().n, 2);
  assert.equal(importRecords(target, doc, []).added, 0);
  assert.equal(target.projects().length, 0);
  assert.equal(target.sessions().length, 0);
  assert.ok(b.id);
});

test('invalid files and stale mappings never partially import records', (t) => {
  const source = fixture(t),
    target = new Store(':memory:', { seed: false });
  t.after(() => target.close());
  session(source.store, source.task.id);
  const second = source.store.addTask({ projectId: source.project.id, title: 'Second' });
  session(source.store, second.id);
  const doc = exportRecords(source.store),
    before = target.snapshot();
  const map = doc.tasks.map((task, i) => ({
    sourceTaskId: task.id,
    targetTaskId: i === 1 ? 'missing-target' : '',
  }));
  assert.throws(() => importRecords(target, doc, map), /연결할 업무/);
  assert.deepEqual(target.snapshot(), before);
  assert.equal(target.db.prepare('SELECT COUNT(*) AS n FROM record_import_links').get().n, 0);
  for (const mutate of [
    (d) => {
      d.version = 2;
    },
    (d) => {
      d.sessions.push(d.sessions[0]);
    },
    (d) => {
      d.tasks = [];
    },
    (d) => {
      d.sessions[0].seconds = 9999;
    },
    (d) => {
      d.sessions[0].segments[1].start = d.sessions[0].segments[0].start;
    },
    (d) => {
      d.sessions[0].segments[0].end = d.sessions[0].endedAt + 1;
    },
    (d) => {
      d.tasks[0].dueDate = '2026-02-30';
    },
  ]) {
    const bad = structuredClone(doc);
    mutate(bad);
    assert.throws(() => importRecords(target, bad, map), /올바른/);
    assert.deepEqual(target.snapshot(), before);
  }
});

test('import leaves the active timer untouched and refuses a session with the active ID', (t) => {
  const source = fixture(t),
    target = fixture(t),
    saved = session(source.store, source.task.id);
  const active = { id: saved.id, taskId: target.task.id, status: 'paused' };
  target.store.setSetting('activeTimer', active);
  const doc = exportRecords(source.store),
    map = mappings(previewRecords(target.store, doc));
  assert.throws(() => importRecords(target.store, doc, map), /현재 측정 중인/);
  assert.deepEqual(target.store.getSetting('activeTimer'), active);
  assert.equal(target.store.sessions().length, 0);
  active.id = randomUUID();
  target.store.setSetting('activeTimer', active);
  importRecords(target.store, doc, map);
  assert.deepEqual(target.store.getSetting('activeTimer'), active);
});

test('ambiguous names remain separate and an explicit different task selection is respected', (t) => {
  const source = fixture(t),
    target = new Store(':memory:', { seed: false });
  t.after(() => target.close());
  const secondProject = source.store.addProject({ name: 'Research' }),
    second = source.store.addTask({ projectId: secondProject.id, title: 'Analysis' });
  session(source.store, source.task.id);
  session(source.store, second.id);
  const doc = exportRecords(source.store);
  importRecords(target, doc, mappings(previewRecords(target, doc)));
  assert.equal(target.projects().length, 2);
  assert.equal(target.tasks().length, 2);
  const more = session(source.store, source.task.id),
    next = exportRecords(source.store);
  importRecords(target, next, [{ sourceTaskId: source.task.id, targetTaskId: second.id }]);
  assert.equal(target.sessions().find((s) => s.id === more.id).taskId, second.id);
  session(source.store, source.task.id);
  assert.equal(
    previewRecords(target, exportRecords(source.store)).tasks[0].targetTaskId,
    second.id,
  );
});
