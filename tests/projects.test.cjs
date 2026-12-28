const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../electron/store.cjs');
const { Timer } = require('../electron/timer.cjs');

test('project archive preserves task flags/history and restoration allows timing again', () => {
  const store = new Store(':memory:', { seed: false });
  const project = store.addProject({ name: 'Project' });
  const task = store.addTask({ projectId: project.id, title: 'Active' });
  const archived = store.addTask({ projectId: project.id, title: 'Already archived' });
  store.updateTask(archived.id, { archived: true });
  let now = 10000;
  const timer = new Timer(store, { now: () => now });
  timer.start(task.id, 'free');
  now += 5000;
  timer.stop();
  store.archiveProject(project.id, true);
  assert.throws(() => timer.start(task.id, 'free'));
  assert.equal(store.sessions()[0].seconds, 5);
  assert.equal(store.task(task.id).archived, false);
  store.archiveProject(project.id, false);
  assert.equal(store.task(archived.id).archived, true);
  timer.start(task.id, 'free');
  timer.stop();
  store.close();
});

test('project deletion removes only its tasks and sessions and remembers linked reminders', () => {
  const store = new Store(':memory:', { seed: false });
  const project = store.addProject({ name: 'Delete' }),
    other = store.addProject({ name: 'Keep' });
  const task = store.addTask({
    projectId: project.id,
    title: 'Delete',
    reminderId: 'remote-1',
    reminderListId: 'list',
  });
  const keep = store.addTask({ projectId: other.id, title: 'Keep' });
  let now = 10000;
  const timer = new Timer(store, { now: () => now });
  for (const t of [task, keep]) {
    timer.start(t.id, 'free');
    now += 1000;
    timer.stop();
  }
  store.deleteProject(project.id);
  assert.equal(store.projects().length, 1);
  assert.equal(store.tasks().length, 1);
  assert.equal(store.sessions().length, 1);
  assert.equal(store.sessions()[0].taskId, keep.id);
  assert.equal(store.isReminderIgnored('remote-1'), true);
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  store.close();
});

test('existing database migration clears only exact demo notes and preserves records', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-migrate-')),
    file = path.join(dir, 'test.db');
  let store = new Store(file, { seed: false });
  const project = store.addProject({ name: 'Existing' });
  const demo = store.addTask({
    projectId: project.id,
    title: 'Renamed',
    notes: '예시 업무 · 실제 미리알림과는 아직 연결되지 않았어요.',
  });
  const custom = store.addTask({
    projectId: project.id,
    title: 'Sample task',
    notes: 'My edited notes',
  });
  store.db.prepare('DELETE FROM settings WHERE key=?').run('sampleNotesCleared:v1');
  store.close();
  const old = new DatabaseSync(file);
  old.exec(
    'ALTER TABLE projects DROP COLUMN archived; ALTER TABLE tasks DROP COLUMN createdDate; ALTER TABLE tasks DROP COLUMN reminderPrefix; ALTER TABLE tasks DROP COLUMN managedReminder; PRAGMA user_version=1',
  );
  old.close();
  store = new Store(file, { seed: false });
  assert.equal(store.task(demo.id).notes, '');
  assert.equal(store.task(custom.id).notes, 'My edited notes');
  assert.equal(store.projects()[0].archived, false);
  store.close();
  store = new Store(file, { seed: false });
  assert.equal(store.tasks().length, 2);
  store.close();
});

test('session deletion persists without changing the task, other history or active timer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-session-')),
    file = path.join(dir, 'test.db');
  let store = new Store(file, { seed: false });
  const project = store.addProject({ name: 'Keep project' });
  const task = store.addTask({ projectId: project.id, title: 'Keep task' });
  let now = 10000;
  const timer = new Timer(store, { now: () => now });
  timer.start(task.id, 'free');
  now += 5000;
  const removed = timer.stop();
  timer.start(task.id, 'free');
  now += 8000;
  const kept = timer.stop();
  timer.start(task.id, 'free');
  now += 2000;
  timer.tick();
  const active = store.getSetting('activeTimer');
  store.deleteSession(removed.id);
  assert.deepEqual(store.getSetting('activeTimer'), active);
  assert.equal(timer.elapsed(), 2);
  assert.equal(store.task(task.id).title, 'Keep task');
  assert.equal(store.sessions().length, 1);
  assert.equal(store.sessions()[0].id, kept.id);
  assert.equal(store.sessions()[0].seconds, 8);
  store.close();
  store = new Store(file, { seed: false });
  assert.deepEqual(
    store.sessions().map((s) => s.id),
    [kept.id],
  );
  store.close();
});

test('filled countdown changes only on whole seconds for any session length', async () => {
  const { countdownStep } = await import('../src/utils.ts');
  for (const total of [60, 900, 1800, 3600, 14400]) {
    assert.equal(countdownStep(total, total).fraction, 1);
    assert.equal(countdownStep(total - 0.999, total).fraction, 1);
    assert.equal(countdownStep(total - 1, total).fraction, (total - 1) / total);
    assert.deepEqual(countdownStep(total - 1.75, total), countdownStep(total - 1, total));
    assert.equal(countdownStep(0, total).fraction, 0);
    assert.equal(countdownStep(-1, total).fraction, 0);
  }
});
