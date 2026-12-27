// The app's main process as the web app runs it (web/core/host.cjs), here on Node's own SQLite.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHost } = require('../web/core/host.cjs');
const { seedDemo, SEEDS } = require('../web/core/demo-seed.cjs');

const MIN = 60000;
/** A host on a database file of its own; `reload` closes the page and opens it `away` later. */
function workspace(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-web-host-'));
  const events = [];
  // Behind the real clock, so that nothing recorded here is refused as lying in the future.
  let now = Date.now() - 24 * 60 * MIN;
  const open = () =>
    createHost({
      dbPath: path.join(dir, 'archive.sqlite'),
      now: () => now,
      emit: (kind, value) => events.push([kind, value]),
      keepRunning: true,
      version: '1.2.3',
      ...options,
    });
  const w = {
    host: open(),
    events,
    said: (kind) => events.filter((event) => event[0] === kind).map((event) => event[1]),
    advance: (ms) => (now += ms),
    now: () => now,
    // A phone gives no warning, so nothing is told to stop: the database is simply let go.
    reload(away, change = {}) {
      w.host.close();
      events.length = 0;
      now += away;
      options = { ...options, ...change };
      w.host = open();
    },
  };
  t.after(() => {
    w.host.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return w;
}
async function withTask(w) {
  await w.host.command('onboarding:done', { username: 'Test', goalName: '', goalDate: '' });
  const project = await w.host.command('project:add', { name: 'Alpha', color: '#AABBCC' });
  const task = await w.host.command('task:add', {
    projectId: project.id,
    title: 'Task',
    notes: '',
    tags: ['a', 'a'],
    priority: 2,
  });
  return { project, task };
}

test('a snapshot has every key the desktop app sends', (t) => {
  const main = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');
  const body = /function snapshot\(\) \{([\s\S]*?)\n\}/.exec(main)[1];
  const own = [...body.matchAll(/^ {4}(\w+):/gm)].map((match) => match[1]);
  assert.ok(own.includes('timer') && own.includes('widgetVisible'), 'main.cjs reads as expected');
  const w = workspace(t);
  // The rest comes from the store and the extras, which are the same code.
  const shared = ['projects', 'tasks', 'sessions', 'plans', 'templates', 'onboarded'];
  const extras = ['rest', 'pendingRest', 'shortcuts'];
  assert.deepEqual(
    Object.keys(w.host.snapshot()).sort(),
    [...new Set([...own, ...shared, ...extras])].sort(),
  );
  assert.equal(w.host.snapshot().update.current, '1.2.3');
});

test('a day of work: tasks, plans, a pomodoro, a record by hand, and moving it elsewhere', async (t) => {
  const w = workspace(t),
    run = (name, payload) => w.host.command(name, payload);
  const { project, task } = await withTask(w);
  assert.equal(project.color, '#aabbcc');
  assert.deepEqual([task.tags, task.priority], [['a'], 2]);
  assert.equal(w.said('state').length, 3);
  assert.equal(w.said('state').at(-1).onboarded, true);

  const plan = await run('plan:add', {
    taskId: task.id,
    startAt: w.now() + 60 * MIN,
    endAt: w.now() + 90 * MIN,
    google: true,
  });
  assert.equal(w.host.snapshot().plans.length, 1);
  assert.equal(await run('plan:delete', { id: plan.id }), null);
  assert.equal(w.host.snapshot().plans.length, 0);

  await run('timer:start', { taskId: task.id, mode: 'pomo', minutes: 30 });
  w.advance(5 * MIN);
  await run('timer:pause');
  w.advance(10 * MIN);
  await run('timer:resume');
  w.advance(5 * MIN);
  w.host.tick();
  assert.equal(w.host.snapshot().timer.elapsedSeconds, 600);
  const session = await run('timer:stop');
  assert.equal(session.seconds, 600);
  assert.equal(session.segments.length, 2);

  await run('session:add', {
    taskId: task.id,
    startedAt: w.now() - 120 * MIN,
    endedAt: w.now() - 90 * MIN,
  });
  await run('goal:update', { name: 'Goal', date: '2030-01-02' });
  await run('settings:update', { theme: 'dark', dailyGoalTarget: 60 });
  const { settings, sessions } = w.host.snapshot();
  assert.deepEqual(
    [settings.goalName, settings.theme, settings.dailyGoalTarget],
    ['Goal', 'dark', 60],
  );
  assert.equal(sessions.length, 2);

  const states = w.said('state').length;
  const file = await run('records:export');
  assert.match(file.fileName, /^archive-focus-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(file.count, 2);
  assert.equal(w.said('state').length, states, 'exporting changes nothing');

  const other = workspace(t);
  await assert.rejects(other.host.command('records:preview', { text: 'no' }), /읽을 수 없어요/);
  const text = JSON.stringify(file.records);
  const preview = await other.host.command('records:preview', { text });
  assert.equal(preview.count, 2);
  const mappings = preview.tasks.map((row) => ({ sourceTaskId: row.id, targetTaskId: '' }));
  await assert.rejects(other.host.command('records:import', { token: 'x', mappings }));
  const added = await other.host.command('records:import', { token: preview.token, mappings });
  assert.deepEqual([added.added, added.createdProjects], [2, 1]);
  assert.equal((await other.host.command('records:preview', { text })).count, 0);

  await run('task:complete', { id: task.id, completed: true });
  await run('session:delete', { id: session.id });
  assert.equal(w.host.snapshot().sessions.length, 1);
  await run('project:delete', { id: project.id });
  assert.equal(w.host.snapshot().tasks.length, 0);
});

test('mistakes are refused as in the desktop app; what needs a desktop does nothing', async (t) => {
  const w = workspace(t);
  await assert.rejects(w.host.command('project:add', { name: ' ' }), /입력 내용/);
  await assert.rejects(w.host.command('project:add'), /입력 내용/);
  await assert.rejects(w.host.command('task:add', { title: 'x', projectId: 'no' }), /프로젝트를/);
  await assert.rejects(w.host.command('nothing:here'), /지원하지 않는/);
  for (const name of ['widget:show', 'main:show', 'update:check', 'google:connect', 'data:show'])
    assert.equal(await w.host.command(name), null);
  for (const [name, payload] of [
    ['export:save', { name: 'a.csv', content: 'x' }],
    ['export:pickDir'],
  ])
    assert.equal(await w.host.command(name, payload), null);
});

test('a free session keeps counting while the page is gone, without gaining pauses', async (t) => {
  const w = workspace(t);
  const { task } = await withTask(w);
  await w.host.command('timer:start', { taskId: task.id, mode: 'free' });
  w.advance(3 * MIN);
  w.host.tick();
  for (let i = 0; i < 3; i++) w.reload(20 * MIN);
  const { timer } = w.host.snapshot();
  assert.deepEqual(
    [timer.status, timer.elapsedSeconds, timer.recovered],
    ['running', 63 * 60, false],
  );
  w.advance(MIN);
  const session = await w.host.command('timer:stop');
  assert.equal(session.seconds, 64 * 60);
  assert.equal(session.segments.length, 1);
  assert.equal((await w.host.command('records:export')).count, 1);
});

test('a paused session stays paused while the page is gone', async (t) => {
  const w = workspace(t);
  const { task } = await withTask(w);
  await w.host.command('timer:start', { taskId: task.id, mode: 'free' });
  w.advance(3 * MIN);
  await w.host.command('timer:pause');
  w.reload(60 * MIN);
  const { timer } = w.host.snapshot();
  assert.deepEqual([timer.status, timer.elapsedSeconds], ['paused', 180]);
});

test('a pomodoro that ended while the page was gone ends at its target', async (t) => {
  const w = workspace(t);
  const { task } = await withTask(w);
  const from = w.now();
  await w.host.command('timer:start', { taskId: task.id, mode: 'pomo', minutes: 25 });
  w.reload(10 * MIN);
  assert.equal(w.host.snapshot().timer.elapsedSeconds, 600);
  w.reload(120 * MIN);
  const { timer, sessions } = w.host.snapshot();
  assert.equal(timer, null);
  assert.deepEqual(
    [sessions.length, sessions[0].seconds, sessions[0].endedAt],
    [1, 1500, from + 25 * MIN],
  );
  assert.deepEqual(w.said('sound'), ['complete']);
  assert.equal(w.said('notify')[0].title, '집중 완료');
  assert.equal(w.said('notice').length, 1);
});

test('with overtime on, a pomodoro past its target goes on counting', async (t) => {
  const w = workspace(t);
  const { task } = await withTask(w);
  await w.host.command('settings:update', { overtime: true });
  await w.host.command('timer:start', { taskId: task.id, mode: 'pomo', minutes: 25 });
  w.reload(40 * MIN);
  const { timer } = w.host.snapshot();
  assert.deepEqual(
    [timer.mode, timer.status, timer.elapsedSeconds, timer.overtimeFrom],
    ['free', 'running', 2400, 1500],
  );
  assert.deepEqual(w.said('sound'), ['complete']);
});

test('without keepRunning a session is paused where it was last seen, as on the desktop', async (t) => {
  const w = workspace(t);
  const { task } = await withTask(w);
  await w.host.command('timer:start', { taskId: task.id, mode: 'free' });
  w.advance(3 * MIN);
  w.host.tick();
  w.reload(60 * MIN, { keepRunning: false });
  const { timer } = w.host.snapshot();
  assert.deepEqual([timer.status, timer.elapsedSeconds, timer.recovered], ['paused', 180, true]);
  assert.match(w.said('notice')[0], /복구했어요/);
});

test('the demo fills a new workspace and never one in use', async (t) => {
  const used = workspace(t);
  await withTask(used);
  used.reload(0, { seed: seedDemo });
  assert.equal(used.host.snapshot().projects.length, 1);
  const w = workspace(t, { seed: seedDemo });
  const { projects, plans, sessions, onboarded } = w.host.snapshot();
  assert.ok(onboarded);
  assert.deepEqual([projects.length, plans.length], [5, 8]);
  assert.ok(sessions.length > 40);
});

test('the other made-up days: a crowded one with two plans at once, and one with nothing in it', (t) => {
  const busy = workspace(t, { seed: SEEDS.busy }).host.snapshot();
  const today = busy.plans.filter(
    (plan) => new Date(plan.startAt).toDateString() === new Date().toDateString(),
  );
  assert.equal(today.length, 11);
  assert.ok(
    today.some((a) => today.some((b) => a !== b && a.startAt < b.endAt && b.startAt < a.endAt)),
  );
  assert.ok(busy.tasks.some((task) => task.title.length > 50));
  const empty = workspace(t, { seed: SEEDS.empty }).host.snapshot();
  const midnight = new Date().setHours(0, 0, 0, 0);
  assert.equal(
    empty.plans.filter((plan) => plan.startAt >= midnight && plan.startAt < midnight + 86400000)
      .length,
    0,
  );
  assert.equal(empty.sessions.filter((session) => session.startedAt >= midnight).length, 0);
  assert.ok(empty.projects.length >= 4);
});
