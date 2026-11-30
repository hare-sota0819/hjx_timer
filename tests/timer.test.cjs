const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../electron/store.cjs');
const { Timer } = require('../electron/timer.cjs');
function fixture() {
  const store = new Store(':memory:', { seed: false });
  const project = store.addProject({ name: 'Test', color: '#aabbcc' });
  const task = store.addTask({ projectId: project.id, title: 'Task' });
  let now = 100000;
  const timer = new Timer(store, { now: () => now });
  return { store, task, timer, advance: (n) => (now += n) };
}
test('pause excludes idle time, resume records separate segments atomically', () => {
  const f = fixture();
  f.timer.start(f.task.id, 'free');
  f.advance(42000);
  f.timer.pause();
  f.advance(120000);
  assert.equal(f.timer.elapsed(), 42);
  f.timer.resume();
  f.advance(18000);
  const s = f.timer.stop();
  assert.equal(s.seconds, 60);
  assert.equal(s.segments.length, 2);
  assert.equal(f.store.sessions().length, 1);
  assert.equal(f.store.getSetting('activeTimer'), null);
  f.timer.stop();
  assert.equal(f.store.sessions().length, 1);
  f.store.close();
});
test('pomo expiration is capped at target even when tick is late', () => {
  const f = fixture();
  f.timer.start(f.task.id, 'pomo', 1);
  f.advance(75000);
  f.timer.tick();
  const [s] = f.store.sessions();
  assert.equal(s.seconds, 60);
  assert.equal(s.segments[0].end - s.segments[0].start, 60000);
  assert.equal(f.timer.state, null);
  f.store.close();
});
test('recovery charges only until last heartbeat and starts paused', () => {
  const f = fixture();
  f.timer.start(f.task.id, 'free');
  f.advance(12000);
  f.timer.tick();
  f.advance(500000);
  const recovered = new Timer(f.store, { now: () => 612000 });
  assert.equal(recovered.state.status, 'paused');
  assert.equal(recovered.elapsed(), 12);
  recovered.stop();
  assert.equal(f.store.sessions()[0].seconds, 12);
  f.store.close();
});
test('one timer at a time and validate duration/tasks', () => {
  const f = fixture();
  assert.throws(() => f.timer.start(f.task.id, 'pomo', 0));
  assert.throws(() => f.timer.start('missing', 'free'));
  f.timer.start(f.task.id, 'free');
  assert.throws(() => f.timer.start(f.task.id, 'free'));
  f.timer.stop();
  f.store.updateTask(f.task.id, { completed: true });
  assert.throws(() => f.timer.start(f.task.id, 'free'));
  f.store.close();
});
test('task metadata, archive and completion preserve past sessions', () => {
  const f = fixture();
  f.timer.start(f.task.id, 'free');
  f.advance(5000);
  f.timer.stop();
  f.store.updateTask(f.task.id, { archived: true, completed: true, tags: ['a', 'b'] });
  assert.deepEqual(f.store.task(f.task.id).tags, ['a', 'b']);
  assert.equal(f.store.sessions()[0].seconds, 5);
  f.store.close();
});
test('remote updates avoid echo while local edits enqueue sync', () => {
  const f = fixture();
  const t = f.store.addTask({
    projectId: f.task.projectId,
    title: 'Remote',
    reminderId: 'r',
    reminderListId: 'list',
  });
  assert.equal(t.dirty, false);
  f.store.updateTask(t.id, { title: 'from phone' }, { remote: true });
  assert.equal(f.store.task(t.id).dirty, false);
  f.store.updateTask(t.id, { tags: ['personal'] });
  assert.equal(f.store.task(t.id).dirty, false);
  f.store.updateTask(t.id, { title: 'from mac' });
  assert.equal(f.store.task(t.id).dirty, true);
  f.store.close();
});
test('cross-midnight records split only actual segments into each day', async () => {
  const { secondsInDay } = await import('../src/utils.ts');
  const start = new Date(2026, 10, 2, 23, 50).getTime(),
    end = new Date(2026, 10, 3, 0, 20).getTime();
  const s = { segments: [{ start, end }] };
  assert.equal(secondsInDay(s, '2026-11-02'), 600);
  assert.equal(secondsInDay(s, '2026-11-03'), 1200);
});
