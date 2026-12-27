// The app's main process without Electron: the same commands on the same store and timer, for a
// place with no windows, tray, files or system integrations (a Web Worker, or a test).
// electron/main.cjs is the original; a data command added there belongs here too.
const { randomUUID } = require('node:crypto');
const { Store } = require('../../electron/store.cjs');
const { Timer } = require('../../electron/timer.cjs');
const { createExtras } = require('../../electron/extras.cjs');
const { withDefaults } = require('../../electron/prefs.cjs');
const {
  exportRecords,
  previewRecords,
  importRecords,
  validateRecords,
  MAX_BYTES,
} = require('../../electron/records.cjs');

// Commands about windows, updates, connected calendars and folders. There is nothing here to act
// on, so they do nothing rather than fail.
const DESKTOP_ONLY = /^(widget|main|update|apple|google|data):/;

function text(value, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error('입력 내용을 확인해 주세요.');
  return value.trim();
}

/**
 * @param {object} options
 * @param {string} options.dbPath given to the store as is
 * @param {() => number} [options.now]
 * @param {(kind: 'state' | 'sound' | 'notice' | 'notify', value: unknown) => void} [options.emit]
 * @param {boolean} [options.keepRunning] a session keeps counting while the app is gone, instead
 *   of being paused where it was last seen running
 * @param {string} [options.version]
 * @param {(store: Store) => void} [options.seed] fills a workspace nobody has used yet
 */
function createHost({
  dbPath,
  now = Date.now,
  emit = () => {},
  keepRunning = false,
  version = '',
  seed,
}) {
  const store = new Store(dbPath);
  let timer, extras;
  let pendingRecordImport = null;

  if (seed && !store.getSetting('onboarded') && !store.projects().length) seed(store);

  const preferences = () => withDefaults(store.getSetting('preferences', {}));
  // The web app keeps one space for now. It is described the way electron/spaces.cjs describes
  // the open one, so the interface reads the same numbers.
  const SPACE = 'main';
  function space() {
    const row = (sql, ...values) => store.db.prepare(sql).get(...values);
    const records = row(
        'SELECT COUNT(*) AS count, COALESCE(SUM(seconds),0) AS seconds, MIN(startedAt) AS firstAt, MAX(endedAt) AS lastAt FROM sessions',
      ),
      saved = store.getSetting('preferences', {});
    return {
      id: SPACE,
      // Named after its user: with one space there is nothing else to tell apart.
      name: saved.username ? `@${saved.username}` : 'archive',
      createdAt: 0,
      current: true,
      projects: row(
        'SELECT COUNT(*) AS count FROM projects WHERE archived=0 AND id<>?',
        store.getSetting('reminderProjectId') || '',
      ).count,
      tasks: row('SELECT COUNT(*) AS count FROM tasks WHERE archived=0').count,
      sessions: records.count,
      seconds: records.seconds,
      firstAt: records.firstAt ?? null,
      lastAt: records.lastAt ?? null,
      goalName: saved.goalName || '',
      goalDate: saved.goalDate || '',
      goalEndDate: saved.goalEndDate || '',
      empty: !row(
        'SELECT (SELECT COUNT(*) FROM projects)+(SELECT COUNT(*) FROM tasks)+(SELECT COUNT(*) FROM sessions) AS count',
      ).count,
    };
  }
  function snapshot() {
    const base = store.snapshot();
    return {
      ...base,
      settings: withDefaults(base.settings),
      ...extras.snapshot(),
      timer: timer.snapshot(),
      apple: {
        available: false,
        connected: false,
        lists: [],
        calendars: [],
        events: [],
        lastSync: null,
        error: null,
        busy: false,
      },
      google: {
        available: false,
        ownClient: false,
        connected: false,
        account: '',
        calendars: [],
        events: [],
        lastSync: null,
        error: null,
        waiting: false,
        busy: false,
      },
      update: {
        mode: 'none',
        status: 'idle',
        current: version,
        latest: '',
        progress: 0,
        error: '',
        url: '',
        checkedAt: 0,
      },
      widgetVisible: false,
      spaces: { current: SPACE, stats: [SPACE], list: [space()] },
    };
  }
  const broadcast = () => {
    if (timer && extras) emit('state', snapshot());
  };
  const notice = (message) => emit('notice', message);
  const play = (kind) => emit('sound', kind);
  function notify(title, body) {
    if (!store.getSetting('preferences', { notifications: true }).notifications) return;
    // An in-app sound replaces the system one, so the notification itself stays quiet.
    emit('notify', { title, body, silent: preferences().sound !== 'system' });
  }
  function stopSession() {
    const session = timer.stop();
    if (session) {
      extras.onSessionEnd(session, { completed: false });
      broadcast();
    }
    return session;
  }
  function onOvertime(state) {
    const task = store.task(state.taskId);
    notify('목표 시간 도달', `${task?.title || '업무'} · 계속 측정하고 있어요.`);
    play('complete');
    notice('목표 시간을 채웠어요. 종료할 때까지 계속 측정해요.');
  }

  const passedTarget = keepRunning && carryOn(store, now(), preferences().overtime);
  timer = new Timer(store, {
    now,
    onChange: broadcast,
    overtime: () => preferences().overtime,
    onOvertime,
    onComplete: (session) => {
      const task = store.task(session.taskId);
      notify(
        '집중 완료',
        `${task?.title || '업무'} · ${Math.round(session.seconds / 60)}분 집중했어요.`,
      );
      play('complete');
      notice('집중 시간이 끝났어요. 세션을 저장했어요.');
      extras.onSessionEnd(session, { completed: true });
      broadcast();
    },
  });
  extras = createExtras({
    // Files and the clipboard belong to the page (web/bridge.ts); here every dialog is cancelled.
    app: { isPackaged: false, getPath: () => '', setLoginItemSettings() {} },
    dialog: {
      showSaveDialog: async () => ({ canceled: true }),
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    },
    clipboard: { writeText() {} },
    // A page cannot tell how long the person has been away, so it never pauses for that.
    powerMonitor: { getSystemIdleTime: () => 0 },
    globalShortcut: { register() {}, unregisterAll() {} },
    toggleWidget() {},
    mainWindow: () => null,
    store,
    timer,
    notify,
    notice,
    play,
    broadcast,
    stopSession,
    now,
  });
  extras.applyPrefs();
  if (timer.state?.recovered) {
    if (keepRunning) {
      timer.resume();
      mergeRestart(timer);
      if (passedTarget) onOvertime(timer.snapshot());
      timer.tick();
    } else notice('앱이 종료되기 전 세션을 일시정지 상태로 복구했어요.');
  }

  function taskInput(p) {
    if (!p || typeof p !== 'object') throw new Error('업무 정보를 확인해 주세요.');
    const title = text(p.title);
    if (!store.projects().some((x) => x.id === p.projectId && !x.archived))
      throw new Error('프로젝트를 선택해 주세요.');
    const date = p.dueDate || '',
      start = p.startDate || '';
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('마감일을 확인해 주세요.');
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error('시작일을 확인해 주세요.');
    if (start && date && start > date) throw new Error('시작일은 마감일보다 늦을 수 없어요.');
    if (
      typeof p.notes !== 'string' ||
      p.notes.length > 20000 ||
      !Array.isArray(p.tags) ||
      p.tags.length > 20 ||
      p.tags.some((x) => typeof x !== 'string' || x.length > 50)
    )
      throw new Error('메모와 태그를 확인해 주세요.');
    return {
      title,
      projectId: p.projectId,
      notes: p.notes,
      tags: [...new Set(p.tags.map((x) => x.trim()).filter(Boolean))],
      dueDate: date,
      // A start on the deadline itself says nothing more than the deadline does.
      startDate: start === date ? '' : start,
    };
  }

  // Resolves to {result} for a command that changed something, {result, quiet} for one that did not.
  async function run(command, p) {
    let result;
    switch (command) {
      case 'snapshot':
        return { result: snapshot(), quiet: true };
      case 'project:add':
      case 'project:update': {
        const name = text(p.name, 100);
        // No colour is the default; a chosen one is always stored as #rrggbb.
        const color = /^#[0-9a-f]{6}$/i.test(p.color) ? p.color.toLowerCase() : '';
        const mark = typeof p.mark === 'string' ? p.mark : '';
        if (command === 'project:add') result = store.addProject({ name, color, mark });
        else store.updateProject(text(p.id), { name, color, mark });
        break;
      }
      case 'project:archive':
      case 'project:delete': {
        const id = text(p.id);
        if (store.task(timer.state?.taskId || '')?.projectId === id) timer.stop();
        if (command === 'project:archive') store.archiveProject(id, !!p.archived);
        else store.deleteProject(id);
        break;
      }
      case 'task:add':
        result = store.addLocalTask(taskInput(p));
        if (p.priority !== undefined)
          result = store.updateTaskExtras(result.id, { priority: p.priority });
        break;
      case 'task:update':
        // Saving the task's own window settles its dates, set or not.
        result = store.updateTask(text(p.id), { ...taskInput(p), needsDate: false });
        if (p.priority !== undefined)
          result = store.updateTaskExtras(result.id, { priority: p.priority });
        break;
      case 'task:complete':
      case 'task:archive': {
        const id = text(p.id);
        if (timer.state?.taskId === id) timer.stop();
        result = store.updateTask(
          id,
          command === 'task:complete' ? { completed: !!p.completed } : { archived: !!p.archived },
        );
        break;
      }
      case 'session:add':
        result = store.addManualSession(p);
        break;
      case 'session:delete':
        store.deleteSession(text(p.id));
        break;
      case 'timer:start':
        extras.clearBreak();
        result = timer.start(text(p.taskId), p.mode, p.minutes);
        break;
      case 'timer:pause':
        timer.pause();
        break;
      case 'timer:resume':
        timer.resume();
        break;
      case 'timer:stop':
        result = stopSession();
        break;
      case 'onboarding:done':
      case 'profile:update':
        result = store.updateProfile(p, { completeOnboarding: command === 'onboarding:done' });
        break;
      case 'goal:update': {
        const { name, date, endDate } = store.validateGoal(p.name, p.date, p.endDate ?? '');
        store.setSetting('preferences', {
          ...store.getSetting('preferences', {}),
          goalName: name,
          goalDate: date,
          goalEndDate: endDate,
        });
        break;
      }
      case 'settings:update':
        result = store.updatePreferences(p);
        extras.applyPrefs();
        break;
      // The file itself is the page's part: it saves what this returns under the suggested name.
      case 'records:export': {
        const records = exportRecords(store);
        const stamp = new Date(now()).toLocaleDateString('sv-SE');
        return {
          result: {
            records,
            fileName: `archive-focus-${stamp}.json`,
            count: records.sessions.length,
          },
          quiet: true,
        };
      }
      // Takes the text of the file the page let the person choose.
      case 'records:preview': {
        pendingRecordImport = null;
        if (typeof p.text !== 'string' || Buffer.byteLength(p.text) > MAX_BYTES)
          throw new Error('20MB 이하의 집중 기록 파일을 선택해 주세요.');
        let records;
        try {
          records = JSON.parse(p.text);
        } catch {
          throw new Error('기록 파일을 읽을 수 없어요. 원래 앱에서 다시 내보내 주세요.');
        }
        validateRecords(records);
        const preview = previewRecords(store, records),
          token = randomUUID();
        pendingRecordImport = { token, records };
        return { result: { ...preview, token }, quiet: true };
      }
      case 'records:import':
        if (!pendingRecordImport || p.token !== pendingRecordImport.token)
          throw new Error('가져올 기록 파일을 다시 선택해 주세요.');
        result = importRecords(store, pendingRecordImport.records, p.mappings);
        pendingRecordImport = null;
        break;
      case 'records:cancel':
        pendingRecordImport = null;
        return { result: null, quiet: true };
      default: {
        if (DESKTOP_ONLY.test(command)) return { result: null, quiet: true };
        // plan:add, plan:move and plan:delete are here too: without Google they are only the store's.
        const extra = await extras.command(command, p);
        if (!extra) throw new Error('지원하지 않는 요청이에요.');
        return extra;
      }
    }
    return { result };
  }

  return {
    snapshot,
    async command(name, payload) {
      try {
        const { result, quiet } = await run(name, payload ?? {});
        if (!quiet) broadcast();
        return result;
      } catch (error) {
        broadcast();
        throw new Error(error.message);
      }
    },
    /** Once a second, and whenever the app comes back into view. */
    tick() {
      timer.tick();
      extras.tick();
    },
    close() {
      extras.dispose();
      if (!keepRunning && timer.state) timer.pause();
      store.close();
    },
  };
}

// The timer pauses a session it finds running where it was last seen, its heartbeat. Moving the
// heartbeat to now makes that the present, so nothing is cut off. Returns whether a pomodoro went
// past its target meanwhile and is to keep counting as a free session, as Timer.tick would have
// made it had the app been there: closing it as a pomodoro would drop everything after the target.
function carryOn(store, at, overtime) {
  const saved = store.getSetting('activeTimer');
  if (saved?.status !== 'running') return false;
  const past = saved.segments.reduce((sum, part) => sum + (part.end - part.start) / 1000, 0);
  const passed =
    overtime &&
    saved.mode === 'pomo' &&
    past + (at - saved.segmentStart) / 1000 >= saved.targetSeconds;
  store.setSetting('activeTimer', {
    ...saved,
    ...(passed ? { mode: 'free', targetSeconds: 0, overtimeFrom: saved.targetSeconds } : {}),
    lastHeartbeat: at,
  });
  return passed;
}
// Coming back is not a pause: the part closed on the way in and the one just opened are one.
// Otherwise a session would gain a segment with every reload, and records allow only so many.
function mergeRestart(timer) {
  const { segments, segmentStart } = timer.state;
  if (segments.at(-1)?.end !== segmentStart) return;
  timer.state.segmentStart = segments.pop().start;
  timer.persist();
}

module.exports = { createHost };
