const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../electron/store.cjs');
test('completion timestamp survives edits and repeated sync, and clears when reopened', () => {
  const store = new Store(':memory:', { seed: false }),
    p = store.addProject({ name: 'Test' }),
    t = store.addLocalTask({ projectId: p.id, title: 'Task' });
  store.updateTask(t.id, { completed: true });
  const completed = store.task(t.id).completedAt;
  assert.ok(completed);
  store.updateTask(t.id, { notes: 'Edited later' });
  assert.equal(store.task(t.id).completedAt, completed);
  store.updateTask(t.id, { completed: true }, { remote: true });
  assert.equal(store.task(t.id).completedAt, completed);
  store.updateTask(t.id, { completed: false });
  assert.equal(store.task(t.id).completedAt, null);
  store.updateTask(t.id, { completed: true, completedAt: 123000 }, { remote: true });
  assert.equal(store.task(t.id).completedAt, 123000);
  store.close();
});
test('past completed tasks are hidden today and return on completion or focus days', async () => {
  const { taskVisibleOnDay, completionDay } = await import('../src/utils.ts');
  const today = '2026-11-02',
    past = '2026-10-31';
  const done = {
    completed: true,
    completedAt: new Date(2026, 9, 31, 18).getTime(),
    dueDate: '2026-10-29',
  };
  assert.equal(taskVisibleOnDay(done, today, today, false), false);
  assert.equal(taskVisibleOnDay(done, past, today, false), true);
  assert.equal(taskVisibleOnDay(done, '2026-10-30', today, true), true);
  assert.equal(completionDay(done), past);
  const pending = { ...done, completed: false, completedAt: null };
  assert.equal(taskVisibleOnDay(pending, today, today, false), true);
  assert.equal(taskVisibleOnDay(pending, past, today, false), false);
  assert.equal(taskVisibleOnDay({ ...done, completedAt: null }, '2026-10-29', today, false), true);
  assert.equal(
    taskVisibleOnDay({ ...done, completedAt: null, dueDate: '' }, today, today, false),
    false,
  );
});
test('reminder inbox is identified without archiving its tasks or disconnecting sync', () => {
  const store = new Store(':memory:', { seed: false }),
    p = store.addProject({ name: '미리알림' });
  store.setSetting('reminderProjectId', p.id);
  const t = store.addTask({
    projectId: p.id,
    title: 'Imported',
    reminderId: 'r',
    reminderListId: 'daily',
  });
  assert.equal(store.snapshot().projects[0].isInbox, true);
  assert.equal(store.task(t.id).archived, false);
  assert.equal(store.task(t.id).reminderId, 'r');
  store.close();
});

test('goal countdown uses calendar days across month/year boundaries', async () => {
  const { goalCountdown } = await import('../src/utils.ts');
  assert.equal(goalCountdown('2027-01-01', '2026-12-31'), 'D-1');
  assert.equal(goalCountdown('2026-11-02', '2026-11-02'), 'D-day');
  assert.equal(goalCountdown('2026-11-01', '2026-11-02'), 'D+1');
  assert.equal(goalCountdown('2028-03-01', '2028-02-28'), 'D-2');
});
