const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../electron/store.cjs');
const { Timer } = require('../electron/timer.cjs');
const { exportRecords, importRecords } = require('../electron/records.cjs');
const base = new Date(2026, 10, 2, 9).getTime();
function setup(t) {
  const store = new Store(':memory:', { seed: false });
  t.after(() => store.close());
  const project = store.addProject({ name: 'Manual sessions' }),
    task = store.addLocalTask({ projectId: project.id, title: 'Finished work' });
  return {
    store,
    project,
    task,
    add: (start, end, taskId = task.id) =>
      store.addManualSession(
        { taskId, startedAt: base + start * 60000, endedAt: base + end * 60000 },
        { now: base + 24 * 3600000 },
      ),
  };
}

test('manual sessions attach to completed/archived work without changing tasks, settings or timer state', (t) => {
  const { store, project, task, add } = setup(t);
  store.updateTask(task.id, { completed: true, archived: true });
  store.archiveProject(project.id, true);
  const before = store.snapshot(),
    session = add(0, 90);
  assert.equal(session.mode, 'manual');
  assert.equal(session.seconds, 5400);
  assert.equal(session.targetSeconds, 0);
  assert.deepEqual(session.segments, [{ start: base, end: base + 5400000 }]);
  assert.deepEqual(store.sessions(), [session]);
  assert.deepEqual(store.tasks(), before.tasks);
  assert.deepEqual(store.projects(), before.projects);
  assert.deepEqual(store.getSetting('preferences'), before.settings);
  assert.equal(store.getSetting('activeTimer'), null);
});

test('manual session input rejects invalid tasks, timestamps, zero/negative duration and future records', (t) => {
  const { store, task } = setup(t),
    valid = { taskId: task.id, startedAt: base, endedAt: base + 60000 },
    options = { now: base + 120000 };
  for (const input of [
    null,
    {},
    { ...valid, taskId: 'missing' },
    { ...valid, startedAt: '2026-11-02T09:00' },
    { ...valid, startedAt: NaN },
    { ...valid, startedAt: -1 },
    { ...valid, endedAt: Infinity },
    { ...valid, endedAt: base },
    { ...valid, endedAt: base - 1 },
    { ...valid, endedAt: base + 500 },
    { ...valid, endedAt: base + 120001 },
  ]) {
    assert.throws(() => store.addManualSession(input, options));
    assert.equal(store.sessions().length, 0);
  }
  store.addManualSession({ ...valid, endedAt: options.now }, options);
  assert.equal(store.sessions()[0].seconds, 120);
});

test('manual sessions reject all overlaps but allow adjacent records and real pause gaps', (t) => {
  const { store, project, task, add } = setup(t),
    other = store.addLocalTask({ projectId: project.id, title: 'Other work' });
  add(0, 30);
  for (const [start, end] of [
    [0, 30],
    [5, 10],
    [-5, 35],
    [-5, 5],
    [25, 35],
  ])
    assert.throws(() => add(start, end, other.id), /기존 집중 기록/);
  add(-10, 0);
  add(30, 40);
  store.addSession({
    id: 'paused-session',
    taskId: task.id,
    mode: 'free',
    targetSeconds: 0,
    startedAt: base + 60 * 60000,
    endedAt: base + 90 * 60000,
    seconds: 1200,
    segments: [
      { start: base + 60 * 60000, end: base + 70 * 60000 },
      { start: base + 80 * 60000, end: base + 90 * 60000 },
    ],
  });
  add(70, 80);
  assert.equal(store.sessions().length, 5);
});

test('active timer overlap checks respect pauses and pomodoro end without changing the timer', (t) => {
  const { store, task } = setup(t);
  let now = base;
  const timer = new Timer(store, { now: () => now }),
    add = (start, end) =>
      store.addManualSession(
        { taskId: task.id, startedAt: base + start * 60000, endedAt: base + end * 60000 },
        { now },
      );
  timer.start(task.id, 'free');
  now = base + 10 * 60000;
  const running = store.getSetting('activeTimer');
  assert.throws(() => add(0, 5), /현재 타이머/);
  add(-10, 0);
  assert.deepEqual(store.getSetting('activeTimer'), running);
  assert.equal(timer.state.status, 'running');
  timer.pause();
  now = base + 20 * 60000;
  const paused = store.getSetting('activeTimer');
  assert.throws(() => add(5, 10), /현재 타이머/);
  add(10, 20);
  assert.deepEqual(store.getSetting('activeTimer'), paused);
  timer.stop();
  timer.start(task.id, 'pomo', 5);
  now = base + 30 * 60000;
  assert.throws(() => add(20, 25), /현재 타이머/);
  add(25, 30);
  assert.equal(timer.state.status, 'running');
  timer.tick();
  assert.equal(timer.state, null);
  assert.equal(store.sessions().length, 5);
});

test('manual sessions split across dates, survive portable export/import and use existing deletion behavior', async (t) => {
  const { store, task } = setup(t),
    { secondsInDay, dayKey } = await import('../src/utils.ts');
  const start = new Date(2026, 10, 2, 23, 50).getTime(),
    end = new Date(2026, 10, 3, 0, 20).getTime();
  const session = store.addManualSession(
    { taskId: task.id, startedAt: start, endedAt: end },
    { now: end },
  );
  assert.equal(secondsInDay(session, dayKey(new Date(start))), 600);
  assert.equal(secondsInDay(session, dayKey(new Date(end))), 1200);
  const doc = exportRecords(store),
    target = new Store(':memory:', { seed: false });
  t.after(() => target.close());
  const result = importRecords(target, doc, [{ sourceTaskId: task.id, targetTaskId: '' }]);
  assert.equal(result.added, 1);
  assert.deepEqual(target.sessions(), [session]);
  target.deleteSession(session.id);
  assert.equal(target.sessions().length, 0);
  assert.equal(importRecords(target, doc, []).skipped, 1);
  assert.equal(target.sessions().length, 0);
});
