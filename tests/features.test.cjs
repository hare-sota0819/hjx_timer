const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('../electron/store.cjs');
const { Timer } = require('../electron/timer.cjs');
const { pickPreferences, withDefaults } = require('../electron/prefs.cjs');
const { createExtras } = require('../electron/extras.cjs');
const brand = require('../electron/brand.cjs');

// Vite fills the app's names in when it builds the interface; here they come from the same place.
Object.assign(globalThis, { __APP_NAME__: brand.name, __APP_FILE__: brand.file });

function fixture(options = {}) {
  const store = new Store(':memory:', { seed: false });
  const project = store.addProject({ name: 'Test', color: '#aabbcc' });
  const task = store.addTask({ projectId: project.id, title: 'Task' });
  let now = 100000;
  const events = [];
  const timer = new Timer(store, {
    now: () => now,
    ...options,
    onComplete: (session) => events.push(['complete', session]),
    onOvertime: (state) => events.push(['overtime', state]),
  });
  return { store, project, task, timer, events, advance: (ms) => (now += ms), now: () => now };
}
function extrasFixture(preferences = {}) {
  const f = fixture();
  f.store.updatePreferences(preferences);
  const log = [];
  f.extras = createExtras({
    app: { isPackaged: false },
    store: f.store,
    timer: f.timer,
    dialog: {},
    clipboard: {
      writeText: (text) => {
        f.copied = text;
      },
    },
    powerMonitor: { getSystemIdleTime: () => f.idle || 0 },
    globalShortcut: {},
    notify: (...args) => log.push(['notify', ...args]),
    notice: (message) => log.push(['notice', message]),
    play: (kind) => log.push(['play', kind]),
    broadcast: () => log.push(['broadcast']),
    stopSession: () => {},
    toggleWidget: () => {},
    mainWindow: () => null,
    testing: true,
    now: f.now,
  });
  f.log = log;
  return f;
}

test('extending a pomodoro raises the target up to the 240 minute limit', () => {
  const f = fixture();
  assert.throws(() => f.timer.extend(5), /뽀모도로/);
  f.timer.start(f.task.id, 'pomo', 25);
  f.advance(24 * 60000);
  assert.equal(f.timer.extend(5).targetSeconds, 30 * 60);
  f.advance(3 * 60000);
  f.timer.tick();
  assert.equal(
    f.store.sessions().length,
    0,
    'the extended session keeps running past the old target',
  );
  f.advance(4 * 60000);
  f.timer.tick();
  const [session] = f.store.sessions();
  assert.equal(session.seconds, 30 * 60);
  assert.equal(session.targetSeconds, 30 * 60);
  f.timer.start(f.task.id, 'pomo', 238);
  assert.throws(() => f.timer.extend(5), /240분/);
  assert.throws(() => f.timer.extend(0));
  f.timer.stop();
  f.timer.start(f.task.id, 'free');
  assert.throws(() => f.timer.extend(5));
  f.store.close();
});

test('overtime turns a finished pomodoro into one continuous free session that still exports', () => {
  const { exportRecords, validateRecords } = require('../electron/records.cjs');
  const f = fixture({ overtime: () => true });
  f.timer.start(f.task.id, 'pomo', 1);
  f.advance(61000);
  f.timer.tick();
  assert.equal(f.events[0][0], 'overtime');
  assert.equal(f.store.sessions().length, 0);
  assert.equal(f.timer.state.mode, 'free');
  assert.equal(f.timer.state.overtimeFrom, 60);
  f.advance(59000);
  assert.equal(f.timer.elapsed(), 120);
  const session = f.timer.stop();
  assert.equal(session.seconds, 120);
  assert.equal(session.mode, 'free');
  assert.equal(session.targetSeconds, 0);
  assert.equal(session.segments.length, 1);
  assert.equal(session.overtimeFrom, 60);
  const [stored] = f.store.sessions();
  assert.equal(stored.mode, 'free');
  assert.equal(stored.overtimeFrom, undefined);
  if (typeof exportRecords === 'function' && typeof validateRecords === 'function')
    assert.doesNotThrow(() => validateRecords(JSON.parse(JSON.stringify(exportRecords(f.store)))));
  f.store.close();
});

test('idle auto-pause ends the record where the input stopped', () => {
  const f = fixture();
  f.timer.start(f.task.id, 'free');
  f.advance(600000);
  f.timer.pauseAt(f.now() - 300000);
  assert.equal(f.timer.state.status, 'paused');
  assert.equal(f.timer.elapsed(), 300);
  f.timer.resume();
  f.advance(1000);
  f.timer.pauseAt(0);
  assert.equal(f.timer.elapsed(), 300, 'never earlier than the running segment');
  f.timer.resume();
  f.advance(1000);
  f.timer.pauseAt(f.now() + 99999);
  assert.equal(f.timer.elapsed(), 301, 'never later than now');
  f.store.close();
});

test('study preferences are validated, merged and filled with defaults', () => {
  assert.deepEqual(pickPreferences({ breakMode: 'fixed', breakMinutes: 10, unknown: 1 }), {
    breakMode: 'fixed',
    breakMinutes: 10,
  });
  for (const bad of [
    { breakMode: 'nap' },
    { defaultMinutes: 0 },
    { defaultMinutes: 241 },
    { defaultMinutes: 2.5 },
    { overtime: 'yes' },
    { dayStartHour: 13 },
    { soundVolume: 101 },
    { autoExportDir: 5 },
    { theme: 'sepia' },
  ])
    assert.throws(() => pickPreferences(bad), /설정 값/);
  const defaults = withDefaults({});
  assert.equal(defaults.defaultMode, 'pomo');
  assert.equal(defaults.defaultMinutes, 30);
  assert.equal(defaults.breakMode, 'off');
  assert.equal(defaults.overtime, false);
  assert.equal(defaults.dailyGoalType, 'none');
  assert.equal(defaults.idleMinutes, 0);
  assert.equal(defaults.theme, 'system');
  assert.deepEqual(pickPreferences({ theme: 'dark' }), { theme: 'dark' });
  // The colour the app marks with: lime unless another of its inks is chosen.
  assert.equal(defaults.pointColor, 'lime');
  assert.deepEqual(pickPreferences({ pointColor: 'pink' }), { pointColor: 'pink' });
  assert.deepEqual(pickPreferences({ pointColor: '#ff0000' }), { pointColor: '#ff0000' });
  for (const wrong of ['red', '#f00', '#FF0000', '#ff00001', 'url(x)'])
    assert.throws(() => pickPreferences({ pointColor: wrong }), /설정 값/);
  // Only the colour takes a code; other choices stay a list.
  assert.throws(() => pickPreferences({ theme: '#ff0000' }), /설정 값/);
  assert.equal(withDefaults({ pointColor: 'red' }).pointColor, 'lime');
  const f = fixture();
  f.store.updatePreferences({ breakMode: 'ratio', breakRatio: 4 });
  f.store.updatePreferences({ notifications: false });
  const saved = withDefaults(f.store.getSetting('preferences', {}));
  assert.equal(saved.breakMode, 'ratio');
  assert.equal(saved.breakRatio, 4);
  assert.equal(saved.notifications, false);
  assert.throws(() => f.store.updatePreferences({ breakRatio: 1 }));
  assert.equal(withDefaults(f.store.getSetting('preferences', {})).breakRatio, 4);
  f.store.close();
});

test('fixed breaks start after a session, take a long break every Nth pomodoro and can resume the task', () => {
  const f = extrasFixture({
    breakMode: 'fixed',
    breakMinutes: 5,
    longBreakMinutes: 15,
    longBreakEvery: 2,
    autoStartBreak: true,
    autoStartNext: true,
  });
  const done = (seconds, completed) =>
    f.extras.onSessionEnd(
      { taskId: f.task.id, mode: 'pomo', targetSeconds: 1500, seconds },
      { completed },
    );
  done(30, true);
  assert.equal(f.extras.snapshot().rest, null, 'a session under a minute earns no break');
  done(1500, true);
  let rest = f.extras.snapshot().rest;
  assert.equal(rest.seconds, 300);
  assert.equal(rest.long, false);
  assert.equal(Math.round(rest.remainingSeconds), 300);
  f.advance(299000);
  f.extras.tick();
  assert.ok(f.extras.snapshot().rest);
  f.advance(1000);
  f.extras.tick();
  assert.equal(f.extras.snapshot().rest, null);
  assert.ok(f.log.some((entry) => entry[0] === 'notify' && entry[1] === '휴식 끝'));
  assert.ok(f.log.some((entry) => entry[0] === 'play'));
  assert.equal(f.timer.state?.taskId, f.task.id, 'the same task starts again');
  assert.equal(f.timer.state.targetSeconds, 1500);
  f.timer.stop();
  done(1500, true);
  rest = f.extras.snapshot().rest;
  assert.equal(rest.long, true);
  assert.equal(rest.seconds, 900);
  f.extras.clearBreak();
  assert.equal(f.extras.snapshot().rest, null);
  f.store.close();
});

test('ratio breaks wait to be started and scale with the focus time', async () => {
  const f = extrasFixture({ breakMode: 'ratio', breakRatio: 5, autoStartBreak: false });
  f.extras.onSessionEnd(
    { taskId: f.task.id, mode: 'free', targetSeconds: 0, seconds: 3000 },
    { completed: false },
  );
  assert.equal(f.extras.snapshot().rest, null);
  assert.equal(f.extras.snapshot().pendingRest.seconds, 600);
  await f.extras.command('break:start');
  assert.equal(f.extras.snapshot().rest.seconds, 600);
  assert.equal(f.extras.snapshot().pendingRest, null);
  await f.extras.command('break:skip');
  assert.equal(f.extras.snapshot().rest, null);
  f.extras.onSessionEnd(
    { taskId: f.task.id, mode: 'free', targetSeconds: 0, seconds: 6 * 3600, overtimeFrom: 1500 },
    { completed: false },
  );
  const pending = f.extras.snapshot().pendingRest;
  assert.equal(pending.seconds, 3600, 'capped at an hour');
  assert.equal(pending.mode, 'pomo');
  assert.equal(pending.minutes, 25);
  await f.extras.command('export:copy', { text: '# 요약' });
  assert.equal(f.copied, '# 요약');
  await assert.rejects(f.extras.command('export:copy', { text: 5 }));
  assert.equal(await f.extras.command('nope'), undefined);
  f.store.close();
});

test('the free-session cap alerts once per session without stopping it', () => {
  const f = extrasFixture({ freeCapMinutes: 1 });
  f.timer.start(f.task.id, 'free');
  f.advance(59000);
  f.extras.tick();
  assert.equal(f.log.filter((entry) => entry[0] === 'notify').length, 0);
  f.advance(2000);
  f.extras.tick();
  f.advance(5000);
  f.extras.tick();
  assert.equal(
    f.log.filter((entry) => entry[0] === 'notify' && entry[1] === '상한 시간 도달').length,
    1,
  );
  assert.equal(f.timer.state.status, 'running');
  f.store.close();
});

test('session times can be corrected without overlapping other records', () => {
  const f = fixture();
  const add = (startedAt, endedAt) =>
    f.store.addManualSession({ taskId: f.task.id, startedAt, endedAt }, { now: 10000000 });
  const first = add(1000000, 1600000),
    second = add(2000000, 2600000);
  const edited = f.store.updateSessionTimes(first.id, 1000000, 1900000, { now: 10000000 });
  assert.equal(edited.seconds, 900);
  assert.equal(edited.mode, 'manual');
  assert.deepEqual(edited.segments, [{ start: 1000000, end: 1900000 }]);
  assert.throws(
    () => f.store.updateSessionTimes(first.id, 1000000, 2100000, { now: 10000000 }),
    /겹쳐요/,
  );
  assert.throws(
    () => f.store.updateSessionTimes(first.id, 1000000, 1000500, { now: 10000000 }),
    /1초/,
  );
  assert.throws(
    () => f.store.updateSessionTimes(first.id, 1000000, 20000000, { now: 10000000 }),
    /지나지 않은/,
  );
  assert.throws(
    () => f.store.updateSessionTimes('missing', 1, 2000, { now: 10000000 }),
    /찾을 수 없어요/,
  );
  assert.doesNotThrow(
    () => f.store.updateSessionTimes(second.id, 1900000, 2600000, { now: 10000000 }),
    'touching edges do not overlap',
  );
  f.timer.start(f.task.id, 'free');
  assert.throws(
    () => f.store.updateSessionTimes(second.id, 90000, 2600000, { now: 10000000 }),
    /겹쳐요/,
  );
  f.store.close();
});

test('task progress, review count, stuck flag and queue are stored apart from sync state', () => {
  const f = fixture();
  assert.equal(f.task.progressDone, 0);
  assert.equal(f.task.stuck, false);
  assert.equal(f.task.queueDay, '');
  let task = f.store.updateTaskExtras(f.task.id, {
    progressTotal: 40,
    progressDone: 12,
    reviewCount: 2,
    stuck: true,
    queueDay: '2026-12-01',
  });
  assert.equal(task.progressDone, 12);
  assert.equal(task.progressTotal, 40);
  assert.equal(task.reviewCount, 2);
  assert.equal(task.stuck, true);
  assert.equal(task.queueDay, '2026-12-01');
  assert.ok(task.queuedAt > 0);
  assert.equal(task.dirty, f.task.dirty);
  task = f.store.updateTaskExtras(f.task.id, { progressDone: 99 });
  assert.equal(task.progressDone, 40, 'never past the total');
  assert.equal(task.reviewCount, 2);
  task = f.store.updateTaskExtras(f.task.id, { queueDay: '' });
  assert.equal(task.queuedAt, 0);
  f.store.updateTaskExtras(f.task.id, { progressDone: 5 });
  f.store.updateTaskExtras(f.task.id, { progressStep: 1 });
  task = f.store.updateTaskExtras(f.task.id, { progressStep: 1, reviewStep: -5 });
  assert.equal(task.progressDone, 7, 'steps add to the stored value');
  assert.equal(task.reviewCount, 0, 'never below zero');
  assert.throws(() => f.store.updateTaskExtras(f.task.id, { progressStep: 0.5 }), /진행 정보/);
  for (const bad of [
    { progressDone: -1 },
    { reviewCount: 1.5 },
    { queueDay: 'tomorrow' },
    { progressTotal: 1e9 },
  ])
    assert.throws(() => f.store.updateTaskExtras(f.task.id, bad), /진행 정보/);
  assert.throws(() => f.store.updateTaskExtras('missing', {}), /찾을 수 없어요/);
  f.store.updateTask(f.task.id, { title: 'Renamed' });
  assert.equal(f.store.task(f.task.id).progressTotal, 40, 'ordinary edits keep the extras');
  f.store.close();
});

test('the day start hour moves late-night records to the previous day', async () => {
  const utils = await import('../src/utils.ts');
  const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
  const session = { segments: [{ start: at(2, 23, 0), end: at(3, 2, 0) }] };
  assert.equal(utils.recordDay(at(3, 2)), '2026-11-03');
  assert.equal(utils.secondsInDay(session, '2026-11-02'), 3600);
  utils.setDayStartHour(4);
  try {
    assert.equal(utils.recordDay(at(3, 2)), '2026-11-02');
    assert.equal(utils.recordDay(at(3, 4)), '2026-11-03');
    assert.equal(utils.secondsInDay(session, '2026-11-02'), 3 * 3600);
    assert.equal(utils.secondsInDay(session, '2026-11-03'), 0);
    assert.equal(
      utils.completionDay({ completed: true, completedAt: at(3, 1), dueDate: '' }),
      '2026-11-02',
    );
  } finally {
    utils.setDayStartHour(0);
  }
  utils.setDayStartHour(99);
  assert.equal(utils.getDayStartHour(), 0);
});

test('statistics total by day, project, tag, hour and weekday', async () => {
  const stats = await import('../src/statistics.ts');
  const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
  const projects = [
    { id: 'p1', name: '수학', color: '#111111', isInbox: false },
    { id: 'p2', name: '물리', color: '#222222', isInbox: false },
  ];
  const tasks = [
    {
      id: 't1',
      projectId: 'p1',
      title: '미적분',
      tags: ['기말'],
      completed: false,
      archived: false,
      dueDate: '',
      progressDone: 3,
      progressTotal: 10,
      reviewCount: 1,
      stuck: true,
    },
    {
      id: 't2',
      projectId: 'p2',
      title: '역학',
      tags: [],
      completed: true,
      archived: false,
      dueDate: '2026-11-20',
      progressDone: 0,
      progressTotal: 0,
      reviewCount: 0,
      stuck: false,
    },
  ];
  const make = (id, taskId, start, end, mode = 'free') => ({
    id,
    taskId,
    mode,
    targetSeconds: 0,
    startedAt: start,
    endedAt: end,
    seconds: (end - start) / 1000,
    segments: [{ start, end }],
  });
  // 2026-11-02 is a Monday.
  const sessions = [
    make('a', 't1', at(2, 9), at(2, 10, 30)),
    make('b', 't2', at(2, 23, 30), at(3, 0, 30)),
    make('c', 't1', at(4, 14), at(4, 14, 45)),
  ];
  const source = { sessions, tasks, projects };
  const week = stats.summarize(source, '2026-11-02', '2026-11-08');
  assert.equal(week.totalSeconds, 5400 + 3600 + 2700);
  assert.equal(week.sessionCount, 3);
  assert.equal(week.activeDays, 3);
  assert.equal(week.longestSessionSeconds, 5400);
  assert.deepEqual(
    week.days.slice(0, 3).map((day) => [day.day, day.seconds, day.sessions]),
    [
      ['2026-11-02', 7200, 2],
      ['2026-11-03', 1800, 0],
      ['2026-11-04', 2700, 1],
    ],
  );
  assert.deepEqual(
    week.byProject.map((item) => [item.name, item.seconds]),
    [
      ['수학', 8100],
      ['물리', 3600],
    ],
  );
  assert.deepEqual(week.byTag, [{ tag: '기말', seconds: 8100 }]);
  assert.equal(week.byHour[9], 3600);
  assert.equal(week.byHour[10], 1800);
  assert.equal(week.byHour[23], 1800);
  assert.equal(week.byHour[0], 1800);
  assert.equal(week.byWeekday[0], 7200);
  assert.equal(week.byWeekday[1], 1800);
  assert.equal(week.heat[0][9], 3600);
  assert.equal(
    week.byHour.reduce((sum, value) => sum + value, 0),
    week.totalSeconds,
  );
  // With a 4 a.m. day start the half hour after midnight belongs to Monday.
  const shifted = stats.summarize(source, '2026-11-02', '2026-11-08', 4);
  assert.equal(shifted.days[0].seconds, 9000);
  assert.equal(shifted.days[1].seconds, 0);
  assert.equal(shifted.byWeekday[0], 9000);
  assert.equal(
    stats.summarize(source, '2026-11-03', '2026-11-03').totalSeconds,
    1800,
    'a range clips sessions that cross its edge',
  );
  const days = stats.activeDays(sessions);
  assert.deepEqual([...days].sort(), ['2026-11-02', '2026-11-03', '2026-11-04']);
  assert.equal(stats.streak(days, '2026-11-04'), 3);
  assert.equal(stats.streak(days, '2026-11-05'), 3, 'today may still be empty');
  assert.equal(stats.streak(days, '2026-11-06'), 0);
  const notes = stats.insights(week, stats.summarize(source, '2026-10-26', '2026-11-01'), 3);
  assert.ok(notes.some((note) => note.includes('수학')));
  assert.ok(notes.some((note) => note.includes('3일 연속')));
  assert.deepEqual(
    stats.insights(stats.summarize(source, '2026-10-26', '2026-11-01'), week, 0),
    [],
  );
});

test('daily goals report progress against a minimum and a target', async () => {
  const { goalProgress } = await import('../src/statistics.ts');
  const day = { seconds: 5400, sessions: 3, tasksCompleted: 1 };
  assert.equal(goalProgress({ dailyGoalType: 'none' }, day), null);
  const time = goalProgress({ dailyGoalType: 'time', dailyGoalTarget: 180, dailyGoalMin: 60 }, day);
  assert.equal(time.value, 90);
  assert.equal(time.ratio, 0.5);
  assert.equal(time.reachedMin, true);
  assert.equal(time.reached, false);
  assert.equal(time.text, '1시간 30분 / 3시간 0분');
  const sessions = goalProgress(
    { dailyGoalType: 'sessions', dailyGoalTarget: 3, dailyGoalMin: 0 },
    day,
  );
  assert.equal(sessions.reached, true);
  assert.equal(sessions.reachedMin, false);
  assert.equal(sessions.text, '3세션 / 3세션');
  assert.equal(
    goalProgress({ dailyGoalType: 'tasks', dailyGoalTarget: 4, dailyGoalMin: 9 }, day).min,
    4,
    'the minimum never exceeds the target',
  );
});

test('exports give spreadsheets a CSV and assistants a self-describing summary', async () => {
  const stats = await import('../src/statistics.ts');
  const { withDefaults } = require('../electron/prefs.cjs');
  const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
  const projects = [{ id: 'p1', name: '수학, "심화"', color: '#111111', isInbox: false }];
  const tasks = [
    {
      id: 't1',
      projectId: 'p1',
      title: '미적분',
      tags: ['기말', '복습'],
      completed: false,
      archived: false,
      dueDate: '2026-12-15',
      progressDone: 3,
      progressTotal: 10,
      reviewCount: 1,
      stuck: true,
    },
  ];
  const sessions = [
    {
      id: 's2',
      taskId: 't1',
      mode: 'pomo',
      targetSeconds: 1500,
      startedAt: at(4, 14),
      endedAt: at(4, 14, 25),
      seconds: 1500,
      segments: [{ start: at(4, 14), end: at(4, 14, 25) }],
    },
    {
      id: 's1',
      taskId: 't1',
      mode: 'free',
      targetSeconds: 0,
      startedAt: at(3, 1),
      endedAt: at(3, 2),
      seconds: 3600,
      segments: [{ start: at(3, 1), end: at(3, 2) }],
    },
  ];
  const source = { sessions, tasks, projects },
    settings = withDefaults({ dayStartHour: 4, dailyGoalType: 'time', dailyGoalTarget: 120 });
  const csv = stats.sessionsCsv(source, 4);
  assert.ok(csv.startsWith('﻿study_day,start,end,focus_seconds'));
  const rows = csv.trim().split('\r\n');
  assert.equal(rows.length, 3);
  assert.ok(rows[0].endsWith('task_completed,session_id,step'), 'the step is the last column');
  assert.ok(rows[1].endsWith(',s1,'), 'a session with no step leaves it empty');
  assert.ok(
    rows[1].startsWith(
      '2026-11-02,2026-11-03 01:00:00,2026-11-03 02:00:00,3600,60.0,free,"수학, ""심화""",미적분,기말 복습,no,s1',
    ),
    rows[1],
  );
  const summary = stats.aiSummary(source, settings, at(4, 15));
  assert.equal(summary.format, 'archive-study-summary');
  assert.equal(summary.today, '2026-11-04');
  assert.equal(summary.last7Days.totalSeconds, 5100);
  assert.equal(summary.streakDays, 1, 'the 1 a.m. session counts for 11-02, so 11-03 is a gap');
  assert.deepEqual(summary.dailyGoal, { type: 'time', target: 120, minimum: 0, unit: 'minutes' });
  assert.deepEqual(summary.tasks[0], {
    title: '미적분',
    project: '수학, "심화"',
    tags: ['기말', '복습'],
    startDate: null,
    dueDate: '2026-12-15',
    completed: false,
    totalFocusSeconds: 5100,
    progress: '3/10',
    reviewCount: 1,
    stuck: true,
    priority: 'normal',
    steps: null,
    postponedCount: 0,
  });
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(summary)));
  const markdown = stats.aiMarkdown(source, settings, at(4, 15));
  assert.ok(markdown.includes('최근 7일: 1시간 25분, 2세션'));
  assert.ok(
    markdown.includes('미적분 (수학, "심화"): 1시간 25분, 분량 3/10, 1회독, 막힘, 마감 2026-12-15'),
  );
  const files = stats.exportFiles(source, settings, at(4, 15));
  assert.deepEqual(
    files.map((file) => file.name),
    [
      `${brand.file}-sessions.csv`,
      `${brand.file}-summary.json`,
      `${brand.file}-summary.md`,
      `${brand.file}-export-README.md`,
    ],
  );
  for (const file of files) assert.match(file.name, /^[\w.-]{1,80}\.(csv|json|md)$/);
});

test('exports are written only as plain report files into the chosen folder', async () => {
  const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-export-'));
  const f = extrasFixture({ autoExportDir: dir });
  const result = await f.extras.command('export:auto', {
    files: [
      { name: 'archive-sessions.csv', content: 'a,b\r\n' },
      { name: 'archive-summary.md', content: '# 요약\n' },
    ],
  });
  assert.equal(result.quiet, true);
  assert.equal(fs.readFileSync(path.join(dir, 'archive-sessions.csv'), 'utf8'), 'a,b\r\n');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['archive-sessions.csv', 'archive-summary.md']);
  // After the app was renamed, a file written anew replaces the one it wrote under its old name;
  // other files there, and ones that only look alike, are the person's own and stay.
  const earlier = `old${brand.file}`,
    kept = [`${earlier}.csv`, `${earlier}-notes.txt`, `${earlier}-summary.md`];
  for (const name of [`${earlier}-sessions.csv`, ...kept])
    fs.writeFileSync(path.join(dir, name), 'older');
  brand.before.file.unshift(earlier);
  try {
    await f.extras.command('export:auto', {
      files: [{ name: `${brand.file}-sessions.csv`, content: 'c,d\r\n' }],
    });
  } finally {
    brand.before.file.shift();
  }
  assert.equal(fs.existsSync(path.join(dir, `${earlier}-sessions.csv`)), false);
  assert.equal(fs.readFileSync(path.join(dir, `${brand.file}-sessions.csv`), 'utf8'), 'c,d\r\n');
  for (const name of kept) assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), 'older');
  for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name));
  await f.extras.command('export:auto', {
    files: [
      { name: 'archive-sessions.csv', content: 'a,b\r\n' },
      { name: 'archive-summary.md', content: '# 요약\n' },
    ],
  });
  for (const name of ['../escape.csv', 'notes.txt', 'a/b.csv', '.csv', ''])
    await assert.rejects(
      f.extras.command('export:auto', { files: [{ name, content: 'x' }] }),
      /내보낼 파일/,
    );
  await assert.rejects(
    f.extras.command('export:auto', { files: [{ name: 'ok.csv', content: 5 }] }),
    /내보낼 파일/,
  );
  f.store.updatePreferences({ autoExportDir: path.join(dir, 'missing') });
  assert.deepEqual(
    await f.extras.command('export:auto', { files: [{ name: 'ok.csv', content: 'x' }] }),
    { result: null, quiet: true },
  );
  f.store.updatePreferences({ autoExportDir: '' });
  assert.deepEqual(
    await f.extras.command('export:auto', { files: [{ name: 'ok.csv', content: 'x' }] }),
    { result: null, quiet: true },
  );
  fs.rmSync(dir, { recursive: true, force: true });
  f.store.close();
});

test('importance, postponing and steps are kept on the task', () => {
  const f = fixture();
  assert.equal(f.task.priority, 1);
  assert.equal(f.task.postponed, 0);
  assert.deepEqual(f.task.steps, []);
  let task = f.store.updateTaskExtras(f.task.id, { priority: 2, queueDay: '2026-12-01' });
  assert.equal(task.priority, 2);
  task = f.store.updateTaskExtras(f.task.id, { queueDay: '2026-12-02', postpone: true });
  assert.equal(task.queueDay, '2026-12-02');
  assert.equal(task.postponed, 1);
  task = f.store.updateTaskExtras(f.task.id, { queueDay: '2026-12-03', postpone: true });
  assert.equal(task.postponed, 2, 'each postponement is counted');
  task = f.store.updateTaskExtras(f.task.id, { queueDay: '2026-12-04' });
  assert.equal(task.postponed, 2, 'moving a task by hand is not a postponement');
  for (const bad of [
    { priority: 3 },
    { priority: -1 },
    { postpone: true },
    { postpone: 'yes', queueDay: '2026-12-05' },
  ])
    assert.throws(() => f.store.updateTaskExtras(f.task.id, bad), /진행 정보/);

  f.store.updateTaskExtras(f.task.id, { addStep: '  개념 정리 ' });
  task = f.store.updateTaskExtras(f.task.id, { addStep: '문제 풀이' });
  assert.deepEqual(
    task.steps.map((step) => [step.title, step.done]),
    [
      ['개념 정리', false],
      ['문제 풀이', false],
    ],
  );
  const [first, second] = task.steps;
  f.store.updateTaskExtras(f.task.id, { toggleStep: first.id });
  task = f.store.updateTaskExtras(f.task.id, { toggleStep: second.id });
  assert.deepEqual(
    task.steps.map((step) => step.done),
    [true, true],
    'each toggle applies to the stored list',
  );
  task = f.store.updateTaskExtras(f.task.id, { toggleStep: first.id, removeStep: second.id });
  assert.deepEqual(
    task.steps.map((step) => [step.title, step.done]),
    [['개념 정리', false]],
  );
  assert.throws(
    () => f.store.updateTaskExtras(f.task.id, { toggleStep: 'missing' }),
    /단계를 찾을/,
  );
  assert.throws(() => f.store.updateTaskExtras(f.task.id, { addStep: '   ' }), /단계 이름/);
  assert.throws(
    () => f.store.updateTaskExtras(f.task.id, { addStep: 'x'.repeat(501) }),
    /단계 이름/,
  );
  for (let index = 1; index < 30; index += 1)
    f.store.updateTaskExtras(f.task.id, { addStep: `단계 ${index}` });
  assert.throws(() => f.store.updateTaskExtras(f.task.id, { addStep: '하나 더' }), /30개/);
  f.store.updateTask(f.task.id, { title: 'Renamed' });
  assert.equal(f.store.task(f.task.id).steps.length, 30, 'ordinary edits keep the steps');
  assert.equal(f.store.task(f.task.id).priority, 2);
  f.store.close();
});

test('tasks sort by importance or deadline without losing their original order', async () => {
  const { sortTasks } = await import('../src/utils.ts');
  const tasks = [
    { id: 'a', priority: 1, dueDate: '' },
    { id: 'b', priority: 0, dueDate: '2026-12-01' },
    { id: 'c', priority: 2, dueDate: '2026-12-20' },
    { id: 'd', priority: 2, dueDate: '2026-12-10' },
    { id: 'e', priority: 1, dueDate: '' },
  ];
  const ids = (order) =>
    sortTasks(tasks, order)
      .map((task) => task.id)
      .join('');
  assert.equal(ids('recent'), 'abcde');
  assert.equal(ids('priority'), 'dcaeb', 'must first, then the earlier deadline, ties in place');
  assert.equal(ids('due'), 'bdcae', 'tasks without a deadline go last');
  assert.equal(tasks.map((task) => task.id).join(''), 'abcde', 'the input is not reordered');
});

test('exports carry importance, steps and how often a task was postponed', async () => {
  const stats = await import('../src/statistics.ts');
  const { withDefaults } = require('../electron/prefs.cjs');
  const base = {
    projectId: 'p1',
    tags: [],
    completed: false,
    archived: false,
    dueDate: '',
    progressDone: 0,
    progressTotal: 0,
    reviewCount: 0,
    stuck: false,
  };
  const tasks = [
    { ...base, id: 't1', title: '나중에', priority: 0, postponed: 3, steps: [] },
    { ...base, id: 't2', title: '보통 일', priority: 1, postponed: 0, steps: [] },
    {
      ...base,
      id: 't3',
      title: '꼭 할 일',
      priority: 2,
      postponed: 0,
      steps: [
        { id: 's1', title: 'a', done: true },
        { id: 's2', title: 'b', done: false },
      ],
    },
  ];
  const source = {
    sessions: [],
    tasks,
    projects: [{ id: 'p1', name: '수학', color: '#111111', isInbox: false }],
  };
  const now = new Date(2026, 10, 4, 15).getTime();
  const summary = stats.aiSummary(source, withDefaults({}), now);
  assert.deepEqual(
    summary.tasks.map((task) => [task.priority, task.steps, task.postponedCount]),
    [
      ['optional', null, 3],
      ['normal', null, 0],
      ['must', '1/2', 0],
    ],
  );
  const lines = stats
    .aiMarkdown(source, withDefaults({}), now)
    .split('\n')
    .filter((line) => line.startsWith('- ') && line.includes('(수학)'));
  assert.deepEqual(lines, [
    '- 꼭 할 일 (수학): 0분, 꼭, 단계 1/2',
    '- 보통 일 (수학): 0분',
    '- 나중에 (수학): 0분, 여유되면, 3번 미룸',
  ]);
});

test('module names stay unambiguous on case-insensitive file systems', () => {
  // Windows and macOS resolve './Stats' and './stats' to the same file.
  const fs = require('node:fs');
  const path = require('node:path');
  const seen = new Map();
  for (const dir of ['src', 'electron', 'scripts', 'tests'])
    for (const file of fs.readdirSync(path.join(__dirname, '..', dir))) {
      const key = `${dir}/${file.replace(/\.(tsx?|cjs|mjs)$/, '')}`.toLowerCase();
      if (!/\.(tsx?|cjs|mjs)$/.test(file)) continue;
      assert.equal(seen.has(key), false, `${dir}/${file} collides with ${seen.get(key)}`);
      seen.set(key, `${dir}/${file}`);
    }
});

test('the use mode defaults to study and shows in the exported summary', async () => {
  const stats = await import('../src/statistics.ts');
  assert.equal(withDefaults({}).useMode, '');
  assert.deepEqual(pickPreferences({ useMode: 'work' }), { useMode: 'work' });
  assert.throws(() => pickPreferences({ useMode: 'team' }), /설정 값/);
  const source = { sessions: [], tasks: [], projects: [] };
  const now = new Date(2026, 10, 4, 15).getTime();
  assert.equal(stats.aiSummary(source, withDefaults({}), now).useMode, 'study');
  assert.equal(stats.aiSummary(source, withDefaults({ useMode: 'work' }), now).useMode, 'work');
  assert.ok(stats.aiMarkdown(source, withDefaults({}), now).startsWith('# 공부 기록 요약'));
  assert.ok(
    stats.aiMarkdown(source, withDefaults({ useMode: 'work' }), now).startsWith('# 작업 기록 요약'),
  );
});

test('time plans are stored per task, validated and removed with their project', () => {
  const f = fixture();
  const start = 1800000000000;
  const plan = f.store.addPlan({ taskId: f.task.id, startAt: start, endAt: start + 3600000 });
  assert.deepEqual(f.store.plans(), [plan]);
  assert.deepEqual(f.store.snapshot().plans, [plan]);
  assert.equal(f.store.sessions().length, 0, 'a plan is not a focus record');
  for (const bad of [
    { taskId: 'missing', startAt: start, endAt: start + 3600000 },
    { taskId: f.task.id, startAt: start, endAt: start + 60000 },
    { taskId: f.task.id, startAt: start, endAt: start + 25 * 3600000 },
    { taskId: f.task.id, startAt: NaN, endAt: start },
  ])
    assert.throws(() => f.store.addPlan(bad));
  assert.deepEqual(f.store.plansStarting(start - 1, start), [plan]);
  assert.deepEqual(f.store.plansStarting(start, start + 1000), []);
  f.store.deletePlan(plan.id);
  assert.deepEqual(f.store.plans(), []);
  assert.throws(() => f.store.deletePlan(plan.id), /계획을 찾을 수 없어요/);
  f.store.addPlan({ taskId: f.task.id, startAt: start, endAt: start + 3600000 });
  f.store.updateTask(f.task.id, { archived: true });
  assert.throws(() =>
    f.store.addPlan({ taskId: f.task.id, startAt: start, endAt: start + 3600000 }),
  );
  f.store.deleteProject(f.project.id);
  assert.deepEqual(f.store.plans(), [], 'deleting a project removes its plans');
  f.store.close();
});

test('a plan is moved to other times, keeping what it is a plan of', async () => {
  const f = extrasFixture();
  const announced = () =>
    f.log.filter((entry) => entry[0] === 'notify' && entry[1] === '계획한 시간');
  const plan = (
    await f.extras.command('plan:add', {
      taskId: f.task.id,
      startAt: f.now() + 30000,
      endAt: f.now() + 30000 + 1800000,
    })
  ).result;
  f.advance(30000);
  f.extras.tick();
  assert.equal(announced().length, 1);
  const startAt = f.now() + 600000;
  const moved = (
    await f.extras.command('plan:move', { id: plan.id, startAt, endAt: startAt + 3600000 })
  ).result;
  assert.deepEqual(moved, { ...plan, startAt, endAt: startAt + 3600000 });
  assert.deepEqual(f.store.plans(), [moved]);
  f.advance(600000);
  f.extras.tick();
  assert.equal(announced().length, 2, 'announced again at its new time');
  for (const bad of [
    { id: 'missing', startAt, endAt: startAt + 3600000 },
    { id: plan.id, startAt, endAt: startAt + 60000 },
    { id: plan.id, startAt, endAt: startAt + 25 * 3600000 },
    { id: plan.id, startAt: NaN, endAt: startAt },
  ])
    await assert.rejects(async () => f.extras.command('plan:move', bad));
  assert.deepEqual(f.store.plans(), [moved], 'a refused move changes nothing');
});

test('a plan announces its start once, unless its task is already being timed', async () => {
  const f = extrasFixture();
  const announced = () =>
    f.log.filter((entry) => entry[0] === 'notify' && entry[1] === '계획한 시간');
  const first = await f.extras.command('plan:add', {
    taskId: f.task.id,
    startAt: f.now() + 30000,
    endAt: f.now() + 30000 + 1800000,
  });
  f.extras.tick();
  assert.equal(announced().length, 0, 'not before its time');
  f.advance(30000);
  f.extras.tick();
  f.advance(1000);
  f.extras.tick();
  assert.equal(announced().length, 1);
  assert.ok(announced()[0][2].startsWith('Task · '));
  await f.extras.command('plan:add', {
    taskId: f.task.id,
    startAt: f.now() + 10000,
    endAt: f.now() + 10000 + 1800000,
  });
  f.timer.start(f.task.id, 'free');
  f.advance(10000);
  f.extras.tick();
  assert.equal(announced().length, 1, 'no reminder for the task already being timed');
  await f.extras.command('plan:delete', { id: first.result.id });
  assert.equal(f.store.plans().length, 1);
  await assert.rejects(f.extras.command('plan:delete', { id: first.result.id }));
  f.store.close();
});

test('exports list the time plans for the coming week', async () => {
  const stats = await import('../src/statistics.ts');
  const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
  const task = {
    id: 't1',
    projectId: 'p1',
    title: '보고서',
    tags: [],
    completed: false,
    archived: false,
    dueDate: '',
    progressDone: 0,
    progressTotal: 0,
    reviewCount: 0,
    stuck: false,
    priority: 1,
    postponed: 0,
    steps: [],
  };
  const source = {
    sessions: [],
    tasks: [task],
    projects: [{ id: 'p1', name: '업무', color: '#111111', isInbox: false }],
    plans: [
      { id: 'a', taskId: 't1', startAt: at(3, 9), endAt: at(3, 10) },
      { id: 'b', taskId: 't1', startAt: at(4, 16), endAt: at(4, 17, 30) },
      { id: 'c', taskId: 't1', startAt: at(20, 9), endAt: at(20, 10) },
    ],
  };
  const summary = stats.aiSummary(source, withDefaults({}), at(4, 15));
  assert.deepEqual(summary.upcomingPlans, [
    { task: '보고서', start: '2026-11-04 16:00', end: '2026-11-04 17:30' },
  ]);
  assert.ok(
    stats
      .aiMarkdown(source, withDefaults({}), at(4, 15))
      .includes('- 2026-11-04 16:00 ~ 17:30: 보고서'),
  );
  assert.deepEqual(
    stats.aiSummary({ ...source, plans: undefined }, withDefaults({}), at(4, 15)).upcomingPlans,
    [],
  );
});

test('projects carry a shape mark; colour is optional', () => {
  const store = new Store(':memory:', { seed: false });
  const first = store.addProject({ name: 'One' }),
    second = store.addProject({ name: 'Two' }),
    chosen = store.addProject({ name: 'Three', color: '#398ad6', mark: 'diamond' });
  assert.equal(first.color, '');
  // Each new project takes the first shape not in use yet.
  assert.equal(first.mark, 'square');
  assert.equal(second.mark, 'circle');
  assert.deepEqual([chosen.mark, chosen.color], ['diamond', '#398ad6']);
  store.updateProject(first.id, { name: 'One', color: '#cd605a', mark: 'circleOutline' });
  // An unknown shape keeps the one already saved.
  store.updateProject(second.id, { name: 'Two renamed', color: '', mark: 'star' });
  // Projects made in the same millisecond have no fixed order, so they are read by name.
  const byName = () => Object.fromEntries(store.projects().map((p) => [p.name, [p.mark, p.color]]));
  assert.deepEqual(byName(), {
    One: ['circleOutline', '#cd605a'],
    'Two renamed': ['circle', ''],
    Three: ['diamond', '#398ad6'],
  });
  // Projects saved before marks existed are given one when read, a different one each.
  store.db.prepare("UPDATE projects SET mark=''").run();
  assert.deepEqual(
    store
      .projects()
      .map((p) => p.mark)
      .sort(),
    ['circle', 'square', 'triangle'],
  );
});

test("today's queue keeps the order it is given", () => {
  const f = fixture();
  const second = f.store.addTask({ projectId: f.project.id, title: 'Second' }),
    third = f.store.addTask({ projectId: f.project.id, title: 'Third' });
  for (const task of [f.task, second, third])
    f.store.updateTaskExtras(task.id, { queueDay: '2026-12-01' });
  f.store.setQueueOrder([third.id, f.task.id, second.id]);
  const order = () =>
    f.store
      .tasks()
      .filter((task) => task.queueDay)
      .sort((a, b) => a.queuedAt - b.queuedAt)
      .map((task) => task.title);
  assert.deepEqual(order(), ['Third', 'Task', 'Second']);
  assert.throws(() => f.store.setQueueOrder([third.id, third.id]), /진행 정보/);
  const loose = f.store.addTask({ projectId: f.project.id, title: 'Not queued' });
  assert.throws(() => f.store.setQueueOrder([loose.id]), /업무를 찾을 수 없어요/);
  assert.deepEqual(order(), ['Third', 'Task', 'Second']);
});

test('the next queued task skips finished work, the task on screen and optional leftovers', async () => {
  const f = extrasFixture({ defaultMode: 'pomo', defaultMinutes: 25 });
  const day = (offset = 0) => {
    const date = new Date(f.now() + offset * 86400000);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const second = f.store.addTask({ projectId: f.project.id, title: 'Second' }),
    optional = f.store.addTask({ projectId: f.project.id, title: 'Optional' });
  f.store.updateTaskExtras(f.task.id, { queueDay: day() });
  f.store.updateTaskExtras(second.id, { queueDay: day() });
  // Left over from yesterday: an optional task is dropped, not carried into today.
  f.store.updateTaskExtras(optional.id, { queueDay: day(-1), priority: 0 });
  f.store.setQueueOrder([f.task.id, second.id, optional.id]);
  assert.equal(f.extras.nextQueued().id, f.task.id);
  assert.equal(f.extras.nextQueued(f.task.id).id, second.id);
  const started = (await f.extras.command('queue:next', { skip: f.task.id })).result;
  assert.equal(f.timer.state.taskId, second.id);
  assert.equal(started.taskId ?? f.timer.state.taskId, second.id);
  assert.equal(f.timer.state.mode, 'pomo');
  // The task being timed is never offered as its own next task.
  assert.equal(f.extras.nextQueued(f.task.id), undefined);
  f.timer.stop();
  f.store.updateTask(second.id, { completed: true });
  await assert.rejects(f.extras.command('queue:next', { skip: f.task.id }), /남은 업무가 없어요/);
});

// The workspace has one look; a look saved by an earlier version is left alone and ignored.
test('settings saved by an earlier version for the look are kept without being read', () => {
  assert.equal('appearance' in withDefaults({}), false);
  assert.deepEqual(pickPreferences({ appearance: 'dark', widgetTheme: 'light' }), {});
  assert.equal(withDefaults({ appearance: 'light' }).appearance, 'light');
});

test('moving records keeps a project mark and the absence of a colour', () => {
  const { exportRecords, importRecords, previewRecords } = require('../electron/records.cjs');
  const from = fixture();
  const plain = from.store.addProject({ name: 'Plain', mark: 'triangle' });
  const task = from.store.addTask({ projectId: plain.id, title: 'Moved' });
  from.timer.start(task.id, 'free');
  from.advance(120000);
  from.timer.stop();
  const doc = JSON.parse(JSON.stringify(exportRecords(from.store)));
  // Versions without marks still read the file: a colour is always present.
  assert.deepEqual(
    doc.projects.map((p) => [p.name, p.color, p.colorless, p.mark]),
    [['Plain', '#808080', true, 'triangle']],
  );
  const to = new Store(':memory:', { seed: false });
  const preview = previewRecords(to.store ?? to, doc);
  importRecords(
    to,
    doc,
    preview.tasks.map((item) => ({ sourceTaskId: item.sourceTaskId ?? item.id, targetTaskId: '' })),
  );
  assert.deepEqual(
    to.projects().map((p) => [p.name, p.color, p.mark]),
    [['Plain', '', 'triangle']],
  );
});

test('a task can have a first day, and its steps are rewritten like a list without losing ticks', () => {
  const f = fixture();
  const task = f.store.addTask({
    projectId: f.project.id,
    title: 'Period',
    dueDate: '2026-12-10',
    startDate: '2026-12-07',
  });
  assert.equal(f.store.task(task.id).startDate, '2026-12-07');
  assert.equal(f.store.updateTask(task.id, { title: 'Renamed' }).startDate, '2026-12-07');
  assert.equal(f.store.updateTask(task.id, { startDate: '' }).startDate, '');
  let saved = f.store.updateTaskExtras(task.id, {
    steps: [{ title: ' 23장 ' }, { title: '24장' }],
  });
  const [first, second] = saved.steps;
  assert.deepEqual(
    saved.steps.map((step) => step.title),
    ['23장', '24장'],
  );
  f.store.updateTaskExtras(task.id, { toggleStep: first.id });
  // Reworded, reordered and added to in one go: a step that keeps its id keeps its tick.
  saved = f.store.updateTaskExtras(task.id, {
    steps: [
      { id: second.id, title: '24장\n그래프 문제 위주' },
      { title: '새 단계' },
      { id: first.id, title: '23장 다시' },
    ],
  });
  assert.deepEqual(
    saved.steps.map((step) => [step.title, step.done]),
    [
      ['24장\n그래프 문제 위주', false],
      ['새 단계', false],
      ['23장 다시', true],
    ],
  );
  assert.equal(saved.steps[0].id, second.id);
  assert.equal(saved.steps[2].id, first.id);
  assert.throws(() => f.store.updateTaskExtras(task.id, { steps: [{ title: '  ' }] }), /단계 이름/);
  assert.throws(
    () =>
      f.store.updateTaskExtras(task.id, {
        steps: Array.from({ length: 31 }, (_, index) => ({ title: `${index}` })),
      }),
    /30개/,
  );
  assert.equal(f.store.task(task.id).steps.length, 3, 'a refused list changes nothing');
});

test('a session remembers the step it was spent on; finishing that step moves on to the next', async () => {
  const f = extrasFixture();
  let task = f.store.updateTaskExtras(f.task.id, {
    steps: [{ title: 'A' }, { title: 'B' }, { title: 'C' }],
  });
  const [a, b, c] = task.steps;
  f.timer.start(f.task.id, 'free');
  assert.equal(f.timer.snapshot().stepId, '', 'choosing a step is optional');
  f.advance(120000);
  assert.equal(f.timer.stop().stepId, '');
  f.store.updateTaskExtras(f.task.id, { activeStep: a.id });
  f.timer.start(f.task.id, 'free');
  assert.equal(f.timer.snapshot().stepId, a.id);
  f.advance(120000);
  // Ticking the step off mid-session lines up the next one, but this session was still spent on A.
  task = f.store.updateTaskExtras(f.task.id, { toggleStep: a.id });
  assert.equal(task.activeStep, b.id);
  let session = f.timer.stop();
  assert.deepEqual([session.stepId, session.stepTitle], [a.id, 'A']);
  assert.deepEqual(
    f.store.sessions().map((item) => item.stepTitle),
    ['A', ''],
  );
  // Choosing another step while the clock runs relabels the session that is running.
  f.timer.start(f.task.id, 'free');
  assert.equal(f.timer.snapshot().stepId, b.id);
  await f.extras.command('task:extras', { id: f.task.id, activeStep: c.id });
  assert.equal(f.timer.snapshot().stepId, c.id);
  f.advance(120000);
  // The title is kept with the record, so it still reads after the step is gone.
  f.store.updateTaskExtras(f.task.id, { steps: [{ id: c.id, title: 'C 고침' }] });
  session = f.timer.stop();
  assert.deepEqual([session.stepId, session.stepTitle], [c.id, 'C 고침']);
  task = f.store.updateTaskExtras(f.task.id, { removeStep: c.id });
  assert.equal(task.activeStep, '');
  assert.equal(f.store.sessions()[0].stepTitle, 'C 고침');
  assert.throws(() => f.store.updateTaskExtras(f.task.id, { activeStep: 'missing' }), /단계/);
});

test('projects and tasks stay where they are put; new ones go to the end', async () => {
  const f = extrasFixture({ projectSort: 'name', listSort: 'due' });
  const second = f.store.addProject({ name: 'Second' }),
    third = f.store.addProject({ name: 'Third' });
  const names = () => f.store.projects().map((project) => project.name);
  const marks = Object.fromEntries(f.store.projects().map((project) => [project.id, project.mark]));
  assert.deepEqual(names(), ['Test', 'Second', 'Third']);
  f.store.setProjectOrder([third.id, f.project.id]);
  assert.deepEqual(names(), ['Third', 'Test', 'Second'], 'the unnamed one keeps its place after');
  assert.deepEqual(
    Object.fromEntries(f.store.projects().map((project) => [project.id, project.mark])),
    marks,
    'moving a project never changes its shape',
  );
  assert.deepEqual(f.store.addProject({ name: 'Fourth' }).position, 4);
  const b = f.store.addTask({ projectId: f.project.id, title: 'B' }),
    c = f.store.addTask({ projectId: f.project.id, title: 'C' });
  const titles = (projectId) =>
    f.store
      .tasks()
      .filter((task) => task.projectId === projectId)
      .sort((x, y) => x.position - y.position)
      .map((task) => task.title);
  assert.deepEqual(titles(f.project.id), ['Task', 'B', 'C']);
  // Changing a task no longer lifts it to the top.
  f.advance(5000);
  f.store.updateTask(c.id, { title: 'C edited' });
  assert.deepEqual(titles(f.project.id), ['Task', 'B', 'C edited']);
  // Arranging by hand turns an automatic order into the hand-made one.
  await f.extras.command('order:set', { tasks: { [f.project.id]: [c.id, f.task.id] } });
  assert.deepEqual(titles(f.project.id), ['C edited', 'Task', 'B']);
  assert.equal(f.extras.prefs().listSort, 'manual');
  assert.equal(f.extras.prefs().projectSort, 'name', 'the project order was not touched');
  await f.extras.command('order:set', { projects: [second.id] });
  assert.equal(f.extras.prefs().projectSort, 'manual');
  assert.equal(names()[0], 'Second');
  // A task moved to another project goes to the end of that one.
  f.store.addTask({ projectId: second.id, title: 'There' });
  f.store.updateTask(b.id, { projectId: second.id });
  assert.deepEqual(titles(second.id), ['There', 'B']);
  assert.throws(() => f.store.setProjectOrder(['missing']), /순서/);
  assert.throws(() => f.store.setTaskOrder(f.project.id, [b.id]), /순서/, 'B lives elsewhere now');
  await assert.rejects(f.extras.command('order:set', { tasks: [] }), /순서/);
});

test('a goal can run over several days, and dates read as a period', async () => {
  const utils = await import('../src/utils.ts');
  const f = fixture();
  assert.deepEqual(f.store.validateGoal(' 기말 ', '2026-12-15', '2026-12-21'), {
    name: '기말',
    date: '2026-12-15',
    endDate: '2026-12-21',
  });
  assert.equal(f.store.validateGoal('기말', '2026-12-15', '2026-12-15').endDate, '');
  assert.equal(f.store.validateGoal('기말', '2026-12-15').endDate, '');
  assert.throws(() => f.store.validateGoal('기말', '2026-12-15', '2026-12-14'), /목표/);
  assert.throws(() => f.store.validateGoal('기말', '2026-12-15', '2026-02-30'), /목표/);
  const count = (today) => utils.goalCountdown('2026-12-15', today, '2026-12-21');
  assert.deepEqual(
    ['2026-12-02', '2026-12-15', '2026-12-17', '2026-12-21', '2026-12-24'].map(count),
    ['D-13', 'D-day', '3일째', '7일째', 'D+3'],
  );
  assert.equal(utils.goalCountdown('2026-12-15', '2026-12-17'), 'D+2', 'one day: as before');
  assert.equal(utils.goalPeriod('2026-12-15', '2026-12-21'), '12.15 ~ 12.21 · 7일');
  const text = (startDate, dueDate) => utils.periodText({ startDate, dueDate }, '2026-12-02');
  assert.equal(text('', ''), '');
  assert.equal(text('2026-12-07', '2026-12-10'), '12.07–12.10 · 5일 뒤 시작');
  assert.equal(text('2026-12-03', ''), '12.03부터 · 내일 시작');
  assert.equal(text('2026-12-01', ''), '12.01부터');
  assert.ok(utils.notStarted({ startDate: '2026-12-07' }, '2026-12-02'));
  assert.ok(!utils.notStarted({ startDate: '2026-12-02' }, '2026-12-02'));
  assert.ok(!utils.notStarted({ startDate: '' }, '2026-12-02'));
  assert.equal(
    utils.stepLabel({ steps: [{ id: 's', title: '23장\n메모', done: false }] }, 's', '옛 이름'),
    '23장',
  );
  assert.equal(utils.stepLabel(undefined, 'gone', '옛 이름'), '옛 이름');
});

test("a project's make-up is saved under a name and added to another project", async () => {
  const f = extrasFixture();
  let first = f.store.updateTaskExtras(f.task.id, {
    priority: 2,
    progressTotal: 120,
    progressDone: 45,
    progressUnit: ' 문제 ',
    reviewCount: 2,
    stuck: true,
    steps: [{ title: 'a' }, { title: 'b' }],
  });
  assert.equal(first.progressUnit, '문제');
  f.store.updateTaskExtras(f.task.id, { toggleStep: first.steps[0].id });
  const second = f.store.addTask({
    projectId: f.project.id,
    title: 'Second',
    tags: ['과제'],
    notes: 'memo',
    dueDate: '2026-12-10',
    startDate: '2026-12-07',
  });
  f.store.updateTask(second.id, { completed: true });
  const put = f.store.addTask({ projectId: f.project.id, title: 'Put away' });
  f.store.updateTask(put.id, { archived: true });
  f.store.setTaskOrder(f.project.id, [second.id, f.task.id]);
  const save = async (name, projectId = f.project.id) =>
    (await f.extras.command('template:save', { projectId, name })).result;
  const saved = await save(' 프젝1 ');
  assert.deepEqual([saved.name, saved.taskCount, saved.stepCount], ['프젝1', 2, 2]);
  assert.deepEqual(f.store.snapshot().templates, [saved]);

  // Loading adds the tasks after what is there: what is to be done, not what was done.
  const target = f.store.addProject({ name: 'Next' });
  f.store.addTask({ projectId: target.id, title: 'Already there' });
  const loaded = (await f.extras.command('template:apply', { id: saved.id, projectId: target.id }))
    .result;
  assert.equal(loaded.added, 2);
  // The one that had dates when it was saved comes back without them, marked as needing its own.
  const copies = () =>
    f.store
      .tasks()
      .filter((task) => task.projectId === target.id)
      .sort((a, b) => a.position - b.position);
  assert.deepEqual(
    copies().map((task) => [task.title, task.needsDate]),
    [
      ['Already there', false],
      ['Second', true],
      ['Task', false],
    ],
  );
  assert.deepEqual(loaded.undated, [copies()[1].id]);
  // Renaming it changes nothing about that; setting its dates, or deciding it has none, does.
  assert.equal(f.store.updateTask(loaded.undated[0], { notes: 'memo' }).needsDate, true);
  const dates = (items) => f.extras.command('task:dates', { items });
  await assert.rejects(
    dates([{ id: loaded.undated[0], startDate: '2027-01-09', dueDate: '2027-01-05' }]),
    /날짜를 확인/,
  );
  await assert.rejects(dates([{ id: 'missing', startDate: '', dueDate: '' }]), /날짜를 확인/);
  assert.equal(copies()[1].needsDate, true, 'a refused set of dates changes nothing');
  await dates([{ id: loaded.undated[0], startDate: '2027-01-03', dueDate: '2027-01-05' }]);
  assert.deepEqual(
    [copies()[1].startDate, copies()[1].dueDate, copies()[1].needsDate],
    ['2027-01-03', '2027-01-05', false],
  );
  // Left empty on purpose: the task is taken to need no date and stops asking as well.
  f.store.db.prepare('UPDATE tasks SET needsDate=1 WHERE id=?').run(loaded.undated[0]);
  await dates([{ id: loaded.undated[0], startDate: '', dueDate: '' }]);
  assert.deepEqual(
    [copies()[1].dueDate + copies()[1].startDate, copies()[1].needsDate],
    ['', false],
  );
  assert.deepEqual(
    f.store
      .tasks()
      .filter((task) => task.projectId === target.id)
      .sort((a, b) => a.position - b.position)
      .map((task) => [
        task.title,
        task.completed,
        task.dueDate + task.startDate,
        task.priority,
        `${task.progressDone}/${task.progressTotal}${task.progressUnit}`,
        task.reviewCount,
        task.stuck,
        task.tags.join(),
        task.notes,
        task.steps.map((step) => `${step.title}:${step.done}`).join(),
      ]),
    [
      ['Already there', false, '', 1, '0/0', 0, false, '', '', ''],
      ['Second', false, '', 1, '0/0', 0, false, '과제', 'memo', ''],
      ['Task', false, '', 2, '0/120문제', 0, false, '', '', 'a:false,b:false'],
    ],
  );
  first = f.store.task(f.task.id);
  assert.deepEqual(
    [first.progressDone, first.steps[0].done],
    [45, true],
    'the source is untouched',
  );

  // Saving under the same name replaces that make-up.
  f.store.updateTask(second.id, { archived: true });
  const again = await save('프젝1');
  assert.deepEqual([again.id, again.taskCount], [saved.id, 1]);
  assert.equal(f.store.templates().length, 1);
  await assert.rejects(save('  '), /구성 이름/);
  await assert.rejects(save('x'.repeat(61)), /구성 이름/);
  await assert.rejects(save('Empty', f.store.addProject({ name: 'Empty' }).id), /저장할 업무/);
  await assert.rejects(
    f.extras.command('template:apply', { id: 'missing', projectId: target.id }),
    /구성을 찾을 수 없어요/,
  );
  f.store.archiveProject(target.id, true);
  await assert.rejects(
    f.extras.command('template:apply', { id: saved.id, projectId: target.id }),
    /프로젝트를 선택/,
  );
  await f.extras.command('template:delete', { id: saved.id });
  assert.deepEqual(f.store.snapshot().templates, []);
  await assert.rejects(f.extras.command('template:delete', { id: saved.id }), /구성을 찾을 수/);
  assert.throws(
    () => f.store.updateTaskExtras(f.task.id, { progressUnit: '아주아주긴단위이름' }),
    /진행 정보/,
  );
  const stats = await import('../src/statistics.ts');
  const summary = stats.aiSummary(f.store.snapshot(), withDefaults({}), Date.now());
  // The export says what the amount counts; the copy made from the make-up starts at nothing.
  assert.deepEqual(
    summary.tasks
      .filter((task) => task.title === 'Task')
      .map((task) => task.progress)
      .sort(),
    ['0/120문제', '45/120문제'],
  );
});

test('a colour comes back from its hue, strength and light as it went in', async () => {
  const { toHsv, fromHsv } = await import('../src/utils.ts');
  for (let n = 0; n < 0x1000000; n += 65521) {
    const code = `#${n.toString(16).padStart(6, '0')}`;
    assert.equal(fromHsv(toHsv(code)), code);
  }
  assert.deepEqual(toHsv('#ff0000'), { h: 0, s: 1, v: 1 });
  assert.deepEqual(toHsv('#000000'), { h: 0, s: 0, v: 0 });
  assert.equal(fromHsv({ h: 240, s: 1, v: 1 }), '#0000ff');
});

test('a capsule letter stays whole on one side of every edge between focus and plan', async () => {
  const { letterSpot } = await import('../src/utils.ts');
  // Nothing done, or all of it: the middle.
  assert.deepEqual(letterSpot(62, [], 18), { y: 31, on: -1 });
  assert.deepEqual(letterSpot(62, [[0, 62]], 18), { y: 31, on: 0 });
  // However far one stretch has come, no edge runs through the letter, and it is always there.
  for (let height = 36; height <= 180; height += 4)
    for (let edge = 0; edge <= height; edge++) {
      const spot = letterSpot(height, [[0, edge]], 18);
      assert.ok(spot, `${height} ${edge}`);
      assert.ok(spot.y - 9 >= 0 && spot.y + 9 <= height);
      assert.ok(spot.on === 0 ? spot.y + 9 <= edge : spot.y - 9 >= edge, `${height} ${edge}`);
    }
  // Between two stretches, or on the nearer one; nowhere when all of them are slivers.
  assert.equal(letterSpot(62, [[0, 15], [47, 62]], 18).on, -1); // prettier-ignore
  assert.equal(letterSpot(62, [[0, 10], [22, 50]], 18).on, 1); // prettier-ignore
  assert.equal(letterSpot(40, [[8, 16], [24, 32]], 18), null); // prettier-ignore
});

test('a colour code is read with or without its #, in three digits or six', async () => {
  const { colourCode } = await import('../src/utils.ts');
  assert.equal(colourCode('#FFD400'), '#ffd400');
  assert.equal(colourCode(' 4f83cc '), '#4f83cc');
  assert.equal(colourCode('#fd0'), '#ffdd00');
  for (const wrong of ['', '#', '#ffd4', 'ffd40', 'red', '#ggg000'])
    assert.equal(colourCode(wrong), '');
});
