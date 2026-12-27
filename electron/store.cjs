const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { pickPreferences } = require('./prefs.cjs');
const { renewed } = require('./colours.cjs');
const MARKS = ['square', 'circle', 'triangle', 'diamond', 'squareOutline', 'circleOutline'];
// The make-up of the database file, as its user_version says. A file from a later make-up is not
// one this version can be trusted to read.
const SCHEMA_VERSION = 6;

class Store {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, createdAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id), title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', dueDate TEXT NOT NULL DEFAULT '', completed INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, reminderId TEXT, reminderListId TEXT, remoteModified TEXT, dirty INTEGER NOT NULL DEFAULT 0, updatedAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks(id), mode TEXT NOT NULL, targetSeconds INTEGER NOT NULL, startedAt INTEGER NOT NULL, endedAt INTEGER NOT NULL, seconds REAL NOT NULL, segments TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ignored_reminders (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS deleted_sessions (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS record_import_links (kind TEXT NOT NULL, sourceId TEXT NOT NULL, targetId TEXT NOT NULL, PRIMARY KEY(kind,sourceId));
      CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks(id), startAt INTEGER NOT NULL, endAt INTEGER NOT NULL);`);
    if (
      !this.db
        .prepare('PRAGMA table_info(projects)')
        .all()
        .some((column) => column.name === 'archived')
    )
      this.db.exec('ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
    // A plan copied into Google Calendar remembers the event, so deleting the plan removes it too.
    const planColumns = this.db
      .prepare('PRAGMA table_info(plans)')
      .all()
      .map((column) => column.name);
    for (const name of ['googleEventId', 'googleCalendarId'])
      if (!planColumns.includes(name))
        this.db.exec(`ALTER TABLE plans ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''`);
    // The shape drawn before a project's name. Empty means "not chosen yet" and is filled in on read.
    if (
      !this.db
        .prepare('PRAGMA table_info(projects)')
        .all()
        .some((column) => column.name === 'mark')
    )
      this.db.exec("ALTER TABLE projects ADD COLUMN mark TEXT NOT NULL DEFAULT ''");
    // Where a project sits in the list. Existing ones keep the order they were made in.
    if (
      !this.db
        .prepare('PRAGMA table_info(projects)')
        .all()
        .some((column) => column.name === 'position')
    ) {
      this.db.exec('ALTER TABLE projects ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
      const place = this.db.prepare('UPDATE projects SET position=? WHERE id=?');
      this.db
        .prepare('SELECT id FROM projects ORDER BY createdAt,id')
        .all()
        .forEach((row, index) => place.run(index + 1, row.id));
    }
    const taskColumns = this.db
      .prepare('PRAGMA table_info(tasks)')
      .all()
      .map((c) => c.name);
    for (const [name, type] of [
      ['createdDate', "TEXT NOT NULL DEFAULT ''"],
      ['reminderPrefix', "TEXT NOT NULL DEFAULT ''"],
      ['managedReminder', 'INTEGER NOT NULL DEFAULT 0'],
      ['completedAt', 'REAL'],
      ['progressDone', 'INTEGER NOT NULL DEFAULT 0'],
      ['progressTotal', 'INTEGER NOT NULL DEFAULT 0'],
      ['reviewCount', 'INTEGER NOT NULL DEFAULT 0'],
      ['stuck', 'INTEGER NOT NULL DEFAULT 0'],
      ['queueDay', "TEXT NOT NULL DEFAULT ''"],
      ['queuedAt', 'INTEGER NOT NULL DEFAULT 0'],
      // 2 must, 1 normal, 0 optional (fine to drop when the day runs out).
      ['priority', 'INTEGER NOT NULL DEFAULT 1'],
      ['postponed', 'INTEGER NOT NULL DEFAULT 0'],
      ['steps', "TEXT NOT NULL DEFAULT '[]'"],
      // The first day a task is meant to be worked on. Empty when only a deadline was set.
      ['startDate', "TEXT NOT NULL DEFAULT ''"],
      // The step the next session of this task counts toward. Empty when none was chosen.
      ['activeStep', "TEXT NOT NULL DEFAULT ''"],
      // What the amount counts: 문제, 쪽, 강… Empty when it is a bare number.
      ['progressUnit', "TEXT NOT NULL DEFAULT ''"],
      // Set on a task loaded from a saved make-up that had dates there: its own are still to be set.
      ['needsDate', 'INTEGER NOT NULL DEFAULT 0'],
    ])
      if (!taskColumns.includes(name)) this.db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${type}`);
    // The step a session was spent on, kept beside the sessions table rather than in it: versions
    // from before steps were recorded write whole session rows, and must still be able to after a
    // step back to them. The title is kept so the record still reads after the step is gone.
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS session_steps (sessionId TEXT PRIMARY KEY, stepId TEXT NOT NULL DEFAULT '', stepTitle TEXT NOT NULL DEFAULT '')",
    );
    // Where a task sits inside its project. Existing ones keep the order they were shown in,
    // most recently changed first; from here on only the user moves them.
    if (!taskColumns.includes('position')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
      const place = this.db.prepare('UPDATE tasks SET position=? WHERE id=?'),
        counts = new Map();
      for (const row of this.db
        .prepare('SELECT id,projectId FROM tasks ORDER BY updatedAt DESC')
        .all()) {
        counts.set(row.projectId, (counts.get(row.projectId) || 0) + 1);
        place.run(counts.get(row.projectId), row.id);
      }
    }
    this.db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
    if (!this.getSetting('sampleNotesCleared:v1')) {
      this.db
        .prepare("UPDATE tasks SET notes='' WHERE notes IN (?,?)")
        .run(
          '처음 시작할 때 제공되는 예시 업무입니다. 수정하거나 보관할 수 있어요.',
          '예시 업무 · 실제 미리알림과는 아직 연결되지 않았어요.',
        );
      this.setSetting('sampleNotesCleared:v1', true);
    }
    // 0.21.0 gave projects six new colours. One saved in an old one moves to the one in its
    // place; what it was is written down beside the mark, so that the move can be undone.
    if (!this.getSetting('projectColours:v2')) {
      const before = {},
        set = this.db.prepare('UPDATE projects SET color=? WHERE id=?');
      for (const row of this.db.prepare("SELECT id,color FROM projects WHERE color<>''").all()) {
        const next = renewed(row.color);
        if (next === row.color) continue;
        before[row.id] = row.color;
        set.run(next, row.id);
      }
      this.setSetting('projectColours:v2', { at: Date.now(), before });
    }
    if (!this.getSetting('preferences'))
      this.setSetting('preferences', {
        notifications: true,
        reminderListId: '',
        eventCalendarId: '',
        appleEnabled: false,
      });
    // A new workspace is intentionally empty. No example projects or tasks.
  }
  close() {
    this.db.close();
  }
  getSetting(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(key);
    return row ? JSON.parse(row.value) : fallback;
  }
  setSetting(key, value) {
    this.db
      .prepare(
        'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(key, JSON.stringify(value));
  }
  updateProfile(input, { completeOnboarding = false } = {}) {
    const username =
      typeof input?.username === 'string' ? input.username.trim().replace(/^@+/, '').trim() : '';
    if (!username || username.length > 40 || /[\x00-\x1f\x7f]/.test(username))
      throw new Error('사용자 명을 1–40자로 입력해 주세요.');
    const preferences = { ...this.getSetting('preferences', {}), username };
    if (completeOnboarding) {
      const name = input.goalName ?? '',
        date = input.goalDate ?? '';
      const goal = this.validateGoal(name, date, input.goalEndDate ?? '');
      Object.assign(preferences, {
        goalName: goal.name,
        goalDate: goal.date,
        goalEndDate: goal.endDate,
      });
    }
    this.db.exec('BEGIN');
    try {
      this.setSetting('preferences', preferences);
      if (completeOnboarding) this.setSetting('onboarded', true);
      this.db.exec('COMMIT');
      return preferences;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  // A goal is one day, or a stretch of days that starts on `date` and ends on `endDate`.
  validateGoal(name, date, endDate = '') {
    if (typeof name !== 'string' || typeof date !== 'string' || typeof endDate !== 'string')
      throw new Error('목표명과 목표 날짜를 확인해 주세요.');
    name = name.trim();
    const real = (value) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value;
    if (name || date || endDate) {
      if (
        !name ||
        name.length > 60 ||
        !real(date) ||
        (endDate && (!real(endDate) || endDate < date))
      )
        throw new Error('목표명과 올바른 목표 날짜를 입력해 주세요.');
    }
    return { name, date, endDate: endDate === date ? '' : endDate };
  }
  projects() {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY createdAt,id').all();
    return rows
      .map((p, index) => {
        const isInbox = p.id === this.getSetting('reminderProjectId');
        // Projects from before marks existed take turns through the shapes, in the order they were
        // made, so moving one in the list never changes its shape. The inbox is an empty square.
        const mark = MARKS.includes(p.mark) ? p.mark : isInbox ? 'squareOutline' : MARKS[index % 4];
        return { ...p, mark, archived: !!p.archived, isInbox };
      })
      .sort((a, b) => a.position - b.position);
  }
  // The list as the user arranged it. Anything not named keeps its place after the named ones.
  setProjectOrder(ids) {
    const known = this.projects().map((p) => p.id);
    if (
      !Array.isArray(ids) ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !known.includes(id))
    )
      throw new Error('프로젝트 순서를 확인해 주세요.');
    const place = this.db.prepare('UPDATE projects SET position=? WHERE id=?');
    this.db.exec('BEGIN');
    try {
      [...ids, ...known.filter((id) => !ids.includes(id))].forEach((id, index) =>
        place.run(index + 1, id),
      );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  setTaskOrder(projectId, ids) {
    const known = this.db
      .prepare('SELECT id FROM tasks WHERE projectId=? ORDER BY position,updatedAt DESC')
      .all(projectId)
      .map((row) => row.id);
    if (
      !Array.isArray(ids) ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !known.includes(id))
    )
      throw new Error('업무 순서를 확인해 주세요.');
    const place = this.db.prepare('UPDATE tasks SET position=? WHERE id=?');
    this.db.exec('BEGIN');
    try {
      [...ids, ...known.filter((id) => !ids.includes(id))].forEach((id, index) =>
        place.run(index + 1, id),
      );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  nextProjectPosition() {
    return (this.db.prepare('SELECT MAX(position) AS last FROM projects').get().last || 0) + 1;
  }
  nextTaskPosition(projectId) {
    return (
      (this.db.prepare('SELECT MAX(position) AS last FROM tasks WHERE projectId=?').get(projectId)
        .last || 0) + 1
    );
  }
  addProject({ name, color = '', mark = '' }) {
    const taken = new Set(this.projects().map((p) => p.mark));
    const project = {
      id: randomUUID(),
      name: name.trim(),
      color,
      mark: MARKS.includes(mark) ? mark : MARKS.find((item) => !taken.has(item)) || MARKS[0],
      createdAt: Date.now(),
      archived: false,
      // A new project goes to the end of the list.
      position: this.nextProjectPosition(),
    };
    this.db
      .prepare('INSERT INTO projects(id,name,color,createdAt,mark,position) VALUES(?,?,?,?,?,?)')
      .run(
        project.id,
        project.name,
        project.color,
        project.createdAt,
        project.mark,
        project.position,
      );
    return project;
  }
  updateProject(id, { name, color, mark }) {
    const old = this.projects().find((p) => p.id === id);
    this.db
      .prepare('UPDATE projects SET name=?, color=?, mark=? WHERE id=?')
      .run(name.trim(), color, MARKS.includes(mark) ? mark : old?.mark || MARKS[0], id);
    if (old && old.name !== name.trim())
      for (const task of this.tasks().filter((t) => t.projectId === id && t.managedReminder))
        this.updateTask(task.id, { dirty: true });
  }
  archiveProject(id, archived) {
    if (!this.projects().some((p) => p.id === id)) throw new Error('프로젝트를 찾을 수 없어요.');
    this.db.prepare('UPDATE projects SET archived=? WHERE id=?').run(+archived, id);
  }
  ignoreReminder(id) {
    if (id) this.db.prepare('INSERT OR IGNORE INTO ignored_reminders(id) VALUES(?)').run(id);
  }
  isReminderIgnored(id) {
    return !!this.db.prepare('SELECT id FROM ignored_reminders WHERE id=?').get(id);
  }
  deleteProject(id) {
    if (!this.projects().some((p) => p.id === id)) throw new Error('프로젝트를 찾을 수 없어요.');
    this.db.exec('BEGIN');
    try {
      for (const task of this.tasks().filter((t) => t.projectId === id))
        this.ignoreReminder(task.reminderId);
      this.db
        .prepare(
          'INSERT OR IGNORE INTO deleted_sessions SELECT id FROM sessions WHERE taskId IN (SELECT id FROM tasks WHERE projectId=?)',
        )
        .run(id);
      this.db
        .prepare('DELETE FROM sessions WHERE taskId IN (SELECT id FROM tasks WHERE projectId=?)')
        .run(id);
      this.db.exec('DELETE FROM session_steps WHERE sessionId NOT IN (SELECT id FROM sessions)');
      this.db
        .prepare('DELETE FROM plans WHERE taskId IN (SELECT id FROM tasks WHERE projectId=?)')
        .run(id);
      this.db.prepare('DELETE FROM tasks WHERE projectId=?').run(id);
      this.db.prepare('DELETE FROM projects WHERE id=?').run(id);
      const prefs = this.getSetting('preferences', {});
      if (prefs.reminderLinks?.some((link) => link.projectId === id))
        this.setSetting('preferences', {
          ...prefs,
          reminderLinks: prefs.reminderLinks.filter((link) => link.projectId !== id),
        });
      if (this.getSetting('reminderProjectId') === id) this.setSetting('reminderProjectId', null);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  updatePreferences(input) {
    const old = this.getSetting('preferences', {}),
      next = { ...old };
    for (const key of ['notifications', 'appleEnabled', 'googleEnabled'])
      if (typeof input[key] === 'boolean') next[key] = input[key];
    for (const key of [
      'reminderListId',
      'eventCalendarId',
      'googleCalendarId',
      'googlePlanCalendarId',
    ])
      if (typeof input[key] === 'string') {
        if (input[key].length > 1024) throw new Error('설정 값을 확인해 주세요.');
        next[key] = input[key];
      }
    Object.assign(next, pickPreferences(input));
    const drafts =
      input.reminderLinks === undefined ? old.reminderLinks || [] : input.reminderLinks;
    if (!Array.isArray(drafts) || drafts.length > 20)
      throw new Error('프로젝트별 연동 목록을 확인해 주세요.');
    const lists = new Set(),
      projects = new Set();
    for (const link of drafts) {
      if (!link || typeof link.listId !== 'string' || !link.listId.trim())
        throw new Error('연동할 미리알림 목록을 선택해 주세요.');
      if (link.listId === next.reminderListId || lists.has(link.listId))
        throw new Error(
          '미리알림 목록은 한 번만 지정해 주세요. 기본 목록과 별도 목록도 달라야 해요.',
        );
      lists.add(link.listId);
      const project =
        link.projectId && this.projects().find((p) => p.id === link.projectId && !p.isInbox);
      if (
        !project &&
        (!link.newProjectName ||
          typeof link.newProjectName !== 'string' ||
          !link.newProjectName.trim() ||
          link.newProjectName.trim().length > 100)
      )
        throw new Error('연결할 프로젝트를 선택하거나 새 프로젝트 이름을 입력해 주세요.');
      if (link.projectId && !project) throw new Error('연결할 프로젝트를 찾을 수 없어요.');
      const key = project ? project.id : `new:${link.newProjectName.trim()}`;
      if (projects.has(key))
        throw new Error('한 프로젝트에는 하나의 미리알림 목록을 연결할 수 있어요.');
      projects.add(key);
    }
    this.db.exec('BEGIN');
    try {
      next.reminderLinks = drafts.map((link) => ({
        listId: link.listId,
        projectId: link.projectId || this.addProject({ name: link.newProjectName.trim() }).id,
      }));
      for (const link of next.reminderLinks) {
        const previous = (old.reminderLinks || []).find((x) => x.listId === link.listId)?.projectId;
        for (const task of this.tasks().filter(
          (t) =>
            t.reminderListId === link.listId &&
            (t.projectId === previous ||
              (!t.managedReminder && t.projectId === this.getSetting('reminderProjectId'))),
        ))
          if (task.projectId !== link.projectId)
            this.updateTask(task.id, { projectId: link.projectId });
      }
      this.setSetting('preferences', next);
      this.db.exec('COMMIT');
      return next;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  reminderListForProject(projectId) {
    const prefs = this.getSetting('preferences', {});
    return (
      (prefs.reminderLinks || []).find((link) => link.projectId === projectId)?.listId ||
      prefs.reminderListId ||
      null
    );
  }
  decodeTask(row) {
    return row
      ? {
          ...row,
          tags: JSON.parse(row.tags),
          completed: !!row.completed,
          archived: !!row.archived,
          dirty: !!row.dirty,
          managedReminder: !!row.managedReminder,
          stuck: !!row.stuck,
          needsDate: !!row.needsDate,
          steps: JSON.parse(row.steps || '[]'),
        }
      : null;
  }
  tasks() {
    return this.db
      .prepare('SELECT * FROM tasks ORDER BY updatedAt DESC')
      .all()
      .map((r) => this.decodeTask(r));
  }
  task(id) {
    return this.decodeTask(this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id));
  }
  addLocalTask(input) {
    const date = new Date(),
      createdDate = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
      ].join('-');
    return this.addTask({
      ...input,
      createdDate,
      managedReminder: true,
      reminderListId: this.reminderListForProject(input.projectId),
    });
  }
  prepareNewReminders() {
    for (const task of this.tasks().filter(
      (t) =>
        t.managedReminder &&
        !t.reminderId &&
        !t.archived &&
        !this.projects().find((p) => p.id === t.projectId)?.archived,
    )) {
      const listId = this.reminderListForProject(task.projectId);
      if (!listId) continue;
      if (task.reminderListId !== listId || !task.dirty)
        this.updateTask(task.id, { reminderListId: listId, dirty: true });
    }
  }
  addTask(input) {
    const t = {
      id: randomUUID(),
      projectId: input.projectId,
      title: input.title.trim(),
      notes: input.notes || '',
      tags: input.tags || [],
      dueDate: input.dueDate || '',
      startDate: input.startDate || '',
      completed: !!input.completed,
      archived: false,
      reminderId: input.reminderId || null,
      reminderListId: input.reminderListId || null,
      remoteModified: input.remoteModified || null,
      dirty: !!input.reminderListId && !input.reminderId,
      updatedAt: Date.now(),
      createdDate: input.createdDate || '',
      reminderPrefix: input.reminderPrefix || '',
      managedReminder: !!input.managedReminder,
      completedAt: input.completed && Number.isFinite(input.completedAt) ? input.completedAt : null,
      // A new task goes to the end of its project.
      position: this.nextTaskPosition(input.projectId),
    };
    this.db
      .prepare(
        'INSERT INTO tasks(id,projectId,title,notes,tags,dueDate,completed,archived,reminderId,reminderListId,remoteModified,dirty,updatedAt,createdDate,reminderPrefix,managedReminder,completedAt,startDate,position) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        t.id,
        t.projectId,
        t.title,
        t.notes,
        JSON.stringify(t.tags),
        t.dueDate,
        +t.completed,
        +t.archived,
        t.reminderId,
        t.reminderListId,
        t.remoteModified,
        +t.dirty,
        t.updatedAt,
        t.createdDate,
        t.reminderPrefix,
        +t.managedReminder,
        t.completedAt,
        t.startDate,
        t.position,
      );
    // New rows take the column defaults for the study extras.
    return {
      ...t,
      progressDone: 0,
      progressTotal: 0,
      progressUnit: '',
      needsDate: false,
      reviewCount: 0,
      stuck: false,
      queueDay: '',
      queuedAt: 0,
      priority: 1,
      postponed: 0,
      steps: [],
      activeStep: '',
    };
  }
  updateTask(id, patch, { remote = false } = {}) {
    const old = this.task(id);
    if (!old) throw new Error('업무를 찾을 수 없어요.');
    const t = { ...old, ...patch, id, updatedAt: Math.max(Date.now(), old.updatedAt + 1) };
    // A task moved to another project goes to the end of that one.
    t.position = t.projectId === old.projectId ? old.position : this.nextTaskPosition(t.projectId);
    // Once a task has a date, or it was decided to leave it without one, the reminder is over.
    t.needsDate = !!t.needsDate && !t.dueDate && !t.startDate;
    t.completedAt = !t.completed
      ? null
      : Number.isFinite(patch.completedAt)
        ? patch.completedAt
        : old.completedAt || (!old.completed && !remote ? Date.now() : null);
    const changedRemote = [
      'title',
      'notes',
      'dueDate',
      'completed',
      ...(old.managedReminder ? ['projectId'] : []),
    ].some((k) => patch[k] !== undefined && patch[k] !== old[k]);
    t.dirty = remote ? false : !!patch.dirty || old.dirty || (changedRemote && !!t.reminderListId);
    this.db
      .prepare(
        'UPDATE tasks SET projectId=?, title=?, notes=?, tags=?, dueDate=?, startDate=?, completed=?, archived=?, reminderId=?, reminderListId=?, remoteModified=?, dirty=?, updatedAt=?, reminderPrefix=?, completedAt=?, position=?, needsDate=? WHERE id=?',
      )
      .run(
        t.projectId,
        t.title,
        t.notes,
        JSON.stringify(t.tags),
        t.dueDate,
        t.startDate || '',
        +t.completed,
        +t.archived,
        t.reminderId,
        t.reminderListId,
        t.remoteModified,
        +t.dirty,
        t.updatedAt,
        t.reminderPrefix,
        t.completedAt,
        t.position,
        +t.needsDate,
        id,
      );
    return t;
  }
  addSession(s) {
    this.db
      .prepare(
        'INSERT INTO sessions(id,taskId,mode,targetSeconds,startedAt,endedAt,seconds,segments) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        s.id,
        s.taskId,
        s.mode,
        s.targetSeconds,
        s.startedAt,
        s.endedAt,
        s.seconds,
        JSON.stringify(s.segments),
      );
    const stepId = typeof s.stepId === 'string' ? s.stepId : '',
      stepTitle = typeof s.stepTitle === 'string' ? s.stepTitle.slice(0, 500) : '';
    if (stepId || stepTitle)
      this.db
        .prepare('INSERT OR REPLACE INTO session_steps(sessionId,stepId,stepTitle) VALUES(?,?,?)')
        .run(s.id, stepId, stepTitle);
  }
  addManualSession(input, { now = Date.now() } = {}) {
    const { taskId, startedAt, endedAt } = input || {};
    if (typeof taskId !== 'string' || !this.task(taskId))
      throw new Error('기록을 연결할 업무를 선택해 주세요.');
    if (
      ![startedAt, endedAt].every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 8640000000000000,
      )
    )
      throw new Error('시작과 종료 일시를 확인해 주세요.');
    if (endedAt - startedAt < 1000) throw new Error('종료 일시는 시작보다 최소 1초 뒤여야 해요.');
    if (endedAt > now) throw new Error('아직 지나지 않은 시간은 집중 기록으로 추가할 수 없어요.');
    const overlaps = (part) => part.start < endedAt && part.end > startedAt;
    const saved = this.db
      .prepare('SELECT segments FROM sessions WHERE startedAt < ? AND endedAt > ?')
      .all(endedAt, startedAt);
    if (saved.some((session) => JSON.parse(session.segments).some(overlaps)))
      throw new Error('기존 집중 기록과 시간이 겹쳐요. 시작과 종료 일시를 조정해 주세요.');
    const active = this.getSetting('activeTimer');
    if (active) {
      const parts = [...active.segments];
      if (active.status === 'running' && active.segmentStart !== null) {
        const past = parts.reduce((sum, part) => sum + (part.end - part.start) / 1000, 0);
        const end =
          active.mode === 'pomo'
            ? Math.min(now, active.segmentStart + Math.max(0, active.targetSeconds - past) * 1000)
            : now;
        if (end > active.segmentStart) parts.push({ start: active.segmentStart, end });
      }
      if (parts.some(overlaps))
        throw new Error('현재 타이머의 집중 시간과 겹쳐요. 다른 시간대로 기록해 주세요.');
    }
    const session = {
      id: randomUUID(),
      taskId,
      stepId: '',
      stepTitle: '',
      mode: 'manual',
      targetSeconds: 0,
      startedAt,
      endedAt,
      seconds: (endedAt - startedAt) / 1000,
      segments: [{ start: startedAt, end: endedAt }],
    };
    this.addSession(session);
    return session;
  }
  // The day's queue runs in the order given: each task gets the next position.
  setQueueOrder(ids) {
    if (!Array.isArray(ids) || ids.length > 500 || new Set(ids).size !== ids.length)
      throw new Error('진행 정보를 확인해 주세요.');
    const tasks = ids.map((id) => this.task(id));
    if (tasks.some((task) => !task || !task.queueDay)) throw new Error('업무를 찾을 수 없어요.');
    const base = Date.now() - ids.length;
    const update = this.db.prepare('UPDATE tasks SET queuedAt=? WHERE id=?');
    ids.forEach((id, index) => update.run(base + index, id));
  }
  // Time plans say when the user means to work on a task. They are intentions, never focus time.
  plans() {
    return this.db
      .prepare('SELECT * FROM plans ORDER BY startAt')
      .all()
      .map((row) => ({ ...row }));
  }
  plansStarting(after, until) {
    return this.db
      .prepare('SELECT * FROM plans WHERE startAt > ? AND startAt <= ? ORDER BY startAt')
      .all(after, until)
      .map((row) => ({ ...row }));
  }
  /** Refuses a plan's times that are no times, too short or longer than a day. */
  checkPlanTimes(startAt, endAt) {
    if (
      ![startAt, endAt].every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 8640000000000000,
      )
    )
      throw new Error('계획한 시간을 확인해 주세요.');
    if (endAt - startAt < 5 * 60000) throw new Error('계획은 5분 이상이어야 해요.');
    if (endAt - startAt > 24 * 3600000) throw new Error('계획은 하루를 넘길 수 없어요.');
  }
  addPlan({ taskId, startAt, endAt }) {
    const task = this.task(taskId);
    if (!task || task.archived) throw new Error('업무를 찾을 수 없어요.');
    this.checkPlanTimes(startAt, endAt);
    const plan = {
      id: randomUUID(),
      taskId,
      startAt,
      endAt,
      googleEventId: '',
      googleCalendarId: '',
    };
    this.db
      .prepare('INSERT INTO plans (id, taskId, startAt, endAt) VALUES(?,?,?,?)')
      .run(plan.id, plan.taskId, plan.startAt, plan.endAt);
    return plan;
  }
  plan(id) {
    const row = this.db.prepare('SELECT * FROM plans WHERE id=?').get(id);
    return row ? { ...row } : null;
  }
  /** Notes the Google Calendar event a plan was copied to. */
  linkPlan(id, { googleEventId, googleCalendarId }) {
    this.db
      .prepare('UPDATE plans SET googleEventId=?, googleCalendarId=? WHERE id=?')
      .run(googleEventId, googleCalendarId, id);
    return this.plan(id);
  }
  /** Puts a plan at other times; what it is a plan of, and its copy in Google, stay as they are. */
  movePlan(id, { startAt, endAt }) {
    if (!this.plan(id)) throw new Error('계획을 찾을 수 없어요.');
    this.checkPlanTimes(startAt, endAt);
    this.db.prepare('UPDATE plans SET startAt=?, endAt=? WHERE id=?').run(startAt, endAt, id);
    return this.plan(id);
  }
  deletePlan(id) {
    if (!this.db.prepare('DELETE FROM plans WHERE id=?').run(id).changes)
      throw new Error('계획을 찾을 수 없어요.');
  }
  // Study extras (progress, review count, stuck flag, today's queue) are written apart from
  // updateTask so they never queue an Apple sync or reorder the task list.
  updateTaskExtras(id, input) {
    const old = this.task(id);
    if (!old) throw new Error('업무를 찾을 수 없어요.');
    const count = (value, fallback, max) => {
      if (value === undefined) return fallback;
      if (!Number.isInteger(value) || value < 0 || value > max)
        throw new Error('진행 정보를 확인해 주세요.');
      return value;
    };
    // Steps are applied to the stored value, so quick repeated clicks all count.
    const step = (value) => {
      if (value === undefined) return 0;
      if (!Number.isInteger(value) || Math.abs(value) > 1000)
        throw new Error('진행 정보를 확인해 주세요.');
      return value;
    };
    const within = (value, max) => Math.max(0, Math.min(max, value));
    const next = {
      progressDone: within(
        count(input.progressDone, old.progressDone, 100000) + step(input.progressStep),
        100000,
      ),
      progressTotal: count(input.progressTotal, old.progressTotal, 100000),
      progressUnit: old.progressUnit || '',
      reviewCount: within(
        count(input.reviewCount, old.reviewCount, 1000) + step(input.reviewStep),
        1000,
      ),
      stuck: input.stuck === undefined ? old.stuck : !!input.stuck,
      queueDay: input.queueDay === undefined ? old.queueDay : input.queueDay,
      priority: count(input.priority, old.priority, 2),
      postponed: old.postponed,
      steps: old.steps.map((item) => ({ ...item })),
      activeStep: old.activeStep || '',
    };
    if (input.progressUnit !== undefined) {
      const unit = typeof input.progressUnit === 'string' ? input.progressUnit.trim() : null;
      if (unit === null || unit.length > 8 || /[\x00-\x1f\x7f]/.test(unit))
        throw new Error('진행 정보를 확인해 주세요.');
      next.progressUnit = unit;
    }
    // Postponing moves the task to another day's queue and remembers how often that happened.
    if (input.postpone !== undefined) {
      if (input.postpone !== true || !input.queueDay) throw new Error('진행 정보를 확인해 주세요.');
      next.postponed = Math.min(9999, old.postponed + 1);
    }
    // Steps change one at a time, against the stored list, so quick clicks cannot undo each other.
    const stepIndex = (stepId) => {
      const index = next.steps.findIndex((item) => item.id === stepId);
      if (index < 0) throw new Error('단계를 찾을 수 없어요.');
      return index;
    };
    const stepTitle = (value) => {
      const title = typeof value === 'string' ? value.trim() : '';
      if (!title || title.length > 500) throw new Error('단계 이름을 확인해 주세요.');
      return title;
    };
    // The whole list as it was rewritten: order and wording come from the editor, while a step
    // that keeps its id keeps whether it is done, so an edit can never undo a tick.
    if (input.steps !== undefined) {
      if (!Array.isArray(input.steps) || input.steps.length > 30)
        throw new Error('단계는 30개까지 나눌 수 있어요.');
      const known = new Map(next.steps.map((item) => [item.id, item]));
      const seen = new Set();
      next.steps = input.steps.map((item) => {
        const kept =
          item && typeof item.id === 'string' && !seen.has(item.id) && known.get(item.id);
        if (kept) seen.add(kept.id);
        return {
          id: kept ? kept.id : randomUUID(),
          title: stepTitle(item?.title),
          done: !!kept?.done,
        };
      });
    }
    if (input.addStep !== undefined) {
      const title = stepTitle(input.addStep);
      if (next.steps.length >= 30) throw new Error('단계는 30개까지 나눌 수 있어요.');
      next.steps.push({ id: randomUUID(), title, done: false });
    }
    if (input.toggleStep !== undefined) {
      const index = stepIndex(input.toggleStep),
        item = next.steps[index];
      item.done = !item.done;
      // Finishing the step being worked on moves on to the next one still open.
      if (item.done && next.activeStep === item.id)
        next.activeStep =
          [...next.steps.slice(index + 1), ...next.steps.slice(0, index)].find((step) => !step.done)
            ?.id || '';
    }
    if (input.removeStep !== undefined) next.steps.splice(stepIndex(input.removeStep), 1);
    if (input.activeStep !== undefined) {
      if (typeof input.activeStep !== 'string') throw new Error('단계를 찾을 수 없어요.');
      if (input.activeStep) stepIndex(input.activeStep);
      next.activeStep = input.activeStep;
    }
    if (next.activeStep && !next.steps.some((item) => item.id === next.activeStep))
      next.activeStep = '';
    if (
      typeof next.queueDay !== 'string' ||
      (next.queueDay && !/^\d{4}-\d{2}-\d{2}$/.test(next.queueDay))
    )
      throw new Error('진행 정보를 확인해 주세요.');
    if (next.progressTotal && next.progressDone > next.progressTotal)
      next.progressDone = next.progressTotal;
    const queuedAt = next.queueDay === old.queueDay ? old.queuedAt : next.queueDay ? Date.now() : 0;
    this.db
      .prepare(
        'UPDATE tasks SET progressDone=?, progressTotal=?, progressUnit=?, reviewCount=?, stuck=?, queueDay=?, queuedAt=?, priority=?, postponed=?, steps=?, activeStep=? WHERE id=?',
      )
      .run(
        next.progressDone,
        next.progressTotal,
        next.progressUnit,
        next.reviewCount,
        +next.stuck,
        next.queueDay,
        queuedAt,
        next.priority,
        next.postponed,
        JSON.stringify(next.steps),
        next.activeStep,
        id,
      );
    return this.task(id);
  }
  // Correcting a record replaces its pauses with one continuous block, so it is stored like a manual entry.
  updateSessionTimes(id, startedAt, endedAt, { now = Date.now() } = {}) {
    const session = this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id);
    if (!session) throw new Error('집중 기록을 찾을 수 없어요.');
    if (
      ![startedAt, endedAt].every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 8640000000000000,
      )
    )
      throw new Error('시작과 종료 일시를 확인해 주세요.');
    if (endedAt - startedAt < 1000) throw new Error('종료 일시는 시작보다 최소 1초 뒤여야 해요.');
    if (endedAt > now) throw new Error('아직 지나지 않은 시간은 집중 기록으로 남길 수 없어요.');
    const overlaps = (part) => part.start < endedAt && part.end > startedAt;
    const others = this.db
      .prepare('SELECT segments FROM sessions WHERE id<>? AND startedAt < ? AND endedAt > ?')
      .all(id, endedAt, startedAt);
    if (others.some((other) => JSON.parse(other.segments).some(overlaps)))
      throw new Error('기존 집중 기록과 시간이 겹쳐요. 시작과 종료 일시를 조정해 주세요.');
    const active = this.getSetting('activeTimer');
    if (active) {
      const parts = [...active.segments];
      if (active.status === 'running' && active.segmentStart !== null)
        parts.push({ start: active.segmentStart, end: now });
      if (parts.some(overlaps))
        throw new Error('현재 타이머의 집중 시간과 겹쳐요. 다른 시간대로 기록해 주세요.');
    }
    this.db
      .prepare(
        "UPDATE sessions SET mode='manual', targetSeconds=0, startedAt=?, endedAt=?, seconds=?, segments=? WHERE id=?",
      )
      .run(
        startedAt,
        endedAt,
        (endedAt - startedAt) / 1000,
        JSON.stringify([{ start: startedAt, end: endedAt }]),
        id,
      );
    return this.sessions().find((item) => item.id === id);
  }
  sessions() {
    return this.db
      .prepare(
        "SELECT s.*, COALESCE(x.stepId,'') AS stepId, COALESCE(x.stepTitle,'') AS stepTitle FROM sessions s LEFT JOIN session_steps x ON x.sessionId=s.id ORDER BY s.startedAt DESC",
      )
      .all()
      .map((s) => ({ ...s, segments: JSON.parse(s.segments) }));
  }
  deleteSession(id) {
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT OR IGNORE INTO deleted_sessions SELECT id FROM sessions WHERE id=?')
        .run(id);
      this.db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      this.db.prepare('DELETE FROM session_steps WHERE sessionId=?').run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  saveSessionAndClearTimer(s) {
    this.db.exec('BEGIN');
    try {
      if (s.seconds >= 0.1) this.addSession(s);
      this.setSetting('activeTimer', null);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  // A saved make-up of a project: its tasks, in order, with their steps. It carries what is to be
  // done, not what was done, so dates, ticks, review counts and focus records stay behind.
  templates() {
    return this.getSetting('templates', []);
  }
  templateSummaries() {
    return this.templates().map((template) => ({
      id: template.id,
      name: template.name,
      savedAt: template.savedAt,
      taskCount: template.tasks.length,
      stepCount: template.tasks.reduce((sum, task) => sum + task.steps.length, 0),
    }));
  }
  saveTemplate(projectId, name) {
    if (!this.projects().some((project) => project.id === projectId))
      throw new Error('프로젝트를 찾을 수 없어요.');
    name = typeof name === 'string' ? name.trim() : '';
    if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name))
      throw new Error('구성 이름을 1–60자로 입력해 주세요.');
    const tasks = this.tasks()
      .filter((task) => task.projectId === projectId && !task.archived)
      .sort((a, b) => a.position - b.position || b.updatedAt - a.updatedAt)
      .slice(0, 300)
      .map((task) => ({
        title: task.title,
        notes: task.notes,
        tags: task.tags,
        priority: task.priority,
        progressTotal: task.progressTotal,
        progressUnit: task.progressUnit,
        steps: task.steps.map((step) => step.title),
        // The dates themselves would be stale by the time this is loaded; that it had some is
        // worth knowing, so the copy can ask for its own.
        dated: !!(task.dueDate || task.startDate),
      }));
    if (!tasks.length) throw new Error('저장할 업무가 없어요.');
    // Saving under a name already in use replaces that one.
    const all = this.templates(),
      old = all.find((template) => template.name === name);
    if (!old && all.length >= 50) throw new Error('구성은 50개까지 저장할 수 있어요.');
    const template = { id: old?.id || randomUUID(), name, savedAt: Date.now(), tasks };
    this.setSetting(
      'templates',
      old ? all.map((item) => (item.id === old.id ? template : item)) : [...all, template],
    );
    return this.templateSummaries().find((item) => item.id === template.id);
  }
  // Adds the saved tasks to the end of a project. Nothing already there is changed. Tasks that had
  // dates when they were saved come back without them, marked as still needing theirs.
  applyTemplate(id, projectId) {
    const template = this.templates().find((item) => item.id === id);
    if (!template) throw new Error('구성을 찾을 수 없어요.');
    if (!this.projects().some((project) => project.id === projectId && !project.archived))
      throw new Error('프로젝트를 선택해 주세요.');
    const undated = [];
    this.db.exec('BEGIN');
    try {
      for (const item of template.tasks) {
        const task = this.addLocalTask({
          projectId,
          title: item.title,
          notes: item.notes || '',
          tags: item.tags || [],
        });
        this.updateTaskExtras(task.id, {
          priority: item.priority ?? 1,
          progressTotal: item.progressTotal || 0,
          progressUnit: item.progressUnit || '',
          steps: (item.steps || []).map((title) => ({ title })),
        });
        if (item.dated) {
          this.db.prepare('UPDATE tasks SET needsDate=1 WHERE id=?').run(task.id);
          undated.push(task.id);
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { added: template.tasks.length, undated };
  }
  // Dates for several tasks at once, as set after loading a make-up. A task left without one is
  // taken to need none: either way it stops asking.
  setTaskDates(items) {
    const day = (value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value);
    if (
      !Array.isArray(items) ||
      items.length > 300 ||
      items.some(
        (item) =>
          !item ||
          !this.task(item.id) ||
          typeof item.startDate !== 'string' ||
          typeof item.dueDate !== 'string' ||
          !day(item.startDate) ||
          !day(item.dueDate) ||
          (item.startDate && item.dueDate && item.startDate > item.dueDate),
      )
    )
      throw new Error('날짜를 확인해 주세요.');
    this.db.exec('BEGIN');
    try {
      for (const item of items)
        this.updateTask(item.id, {
          startDate: item.startDate === item.dueDate ? '' : item.startDate,
          dueDate: item.dueDate,
          needsDate: false,
        });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  deleteTemplate(id) {
    const all = this.templates();
    if (!all.some((template) => template.id === id)) throw new Error('구성을 찾을 수 없어요.');
    this.setSetting(
      'templates',
      all.filter((template) => template.id !== id),
    );
  }
  snapshot() {
    return {
      projects: this.projects(),
      tasks: this.tasks(),
      sessions: this.sessions(),
      plans: this.plans(),
      templates: this.templateSummaries(),
      settings: this.getSetting('preferences', {
        notifications: true,
        reminderListId: '',
        eventCalendarId: '',
        appleEnabled: false,
      }),
      onboarded: this.getSetting('onboarded', false),
    };
  }
}
module.exports = { Store, SCHEMA_VERSION };
