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

test('the six project colours: the interface and the store name the same ones', () => {
  const { PROJECT_COLOURS, RETIRED_COLOURS, renewed } = require('../electron/colours.cjs');
  const named = fs
    .readFileSync(path.join(__dirname, '../src/utils.ts'), 'utf8')
    .match(/export const PROJECT_COLOURS = \[([^\]]+)\]/)[1]
    .match(/#[0-9a-f]{6}/g);
  assert.deepEqual(named, PROJECT_COLOURS);
  assert.equal(new Set([...PROJECT_COLOURS, ...RETIRED_COLOURS]).size, 12);
  assert.equal(renewed('#AC9AE6'), PROJECT_COLOURS[0]);
  assert.equal(renewed('#a0b6cf'), PROJECT_COLOURS[5]);
  assert.equal(renewed('#123456'), '#123456');
  assert.equal(renewed(''), '');
});

test('projects saved in the colours before 0.21.0 move to the ones in their place, once, and what they were is kept', () => {
  const { PROJECT_COLOURS } = require('../electron/colours.cjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'archive-colours-')), 'db.sqlite');
  // A database as 0.20.0 left it: no mark that the colours were moved.
  let store = new Store(file);
  const lavender = store.addProject({ name: '연보라', color: '#ac9ae6' }),
    tan = store.addProject({ name: '황토', color: '#D6AB79' }),
    own = store.addProject({ name: '고른 색', color: '#123456' }),
    none = store.addProject({ name: '색 없음' });
  store.db.prepare("DELETE FROM settings WHERE key='projectColours:v2'").run();
  store.close();
  store = new Store(file);
  const colour = (project) => store.projects().find((item) => item.id === project.id).color;
  assert.equal(colour(lavender), PROJECT_COLOURS[0]);
  assert.equal(colour(tan), PROJECT_COLOURS[3]);
  assert.equal(colour(own), '#123456');
  assert.equal(colour(none), '');
  assert.deepEqual(store.getSetting('projectColours:v2').before, {
    [lavender.id]: '#ac9ae6',
    [tan.id]: '#D6AB79',
  });
  // Done once: a colour set to an old one afterwards is somebody's choice, and the note stays.
  store.updateProject(own.id, { name: '고른 색', color: '#82afd1', mark: '' });
  store.close();
  store = new Store(file);
  assert.equal(colour(own), '#82afd1');
  assert.equal(Object.keys(store.getSetting('projectColours:v2').before).length, 2);
  store.close();
});
