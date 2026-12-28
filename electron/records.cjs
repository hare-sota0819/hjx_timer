// Portable completed sessions. Apple identifiers, preferences and active timers
// are deliberately excluded: they belong to the Mac where they were created.
const { renewed } = require('./colours.cjs');
const brand = require('./brand.cjs');
const FORMAT = 'archive-focus-records';
const ACCEPTED_FORMATS = new Set([FORMAT, 'hjxarchive-focus-records']);
const MAX_BYTES = 20 * 1024 * 1024;
const fail = () => {
  throw new Error(
    `올바른 ${brand.name} 집중 기록 파일이 아니에요. 원래 앱에서 다시 내보내 주세요.`,
  );
};
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const string = (v, max, empty = false) =>
  typeof v === 'string' && v.length <= max && (empty || v.trim().length > 0);
const timestamp = (v) => Number.isFinite(v) && v >= 0 && v <= 8640000000000000;
const date = (v) =>
  v === '' ||
  (typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v);
function indexed(rows, max) {
  if (!Array.isArray(rows) || rows.length > max) fail();
  const map = new Map();
  for (const row of rows) {
    if (!object(row) || !string(row.id, 100) || map.has(row.id)) fail();
    map.set(row.id, row);
  }
  return map;
}
function validateRecords(doc) {
  if (
    !object(doc) ||
    !ACCEPTED_FORMATS.has(doc.format) ||
    doc.version !== 1 ||
    !timestamp(doc.exportedAt)
  )
    fail();
  const projects = indexed(doc.projects, 10000),
    tasks = indexed(doc.tasks, 50000);
  indexed(doc.sessions, 100000);
  for (const p of projects.values())
    if (
      !string(p.name, 100) ||
      !/^#[0-9a-f]{6}$/i.test(p.color) ||
      (p.mark !== undefined && !string(p.mark, 20)) ||
      (p.colorless !== undefined && typeof p.colorless !== 'boolean') ||
      !timestamp(p.createdAt) ||
      typeof p.archived !== 'boolean'
    )
      fail();
  for (const t of tasks.values()) {
    if (
      !projects.has(t.projectId) ||
      !string(t.title, 500) ||
      !string(t.notes, 20000, true) ||
      !Array.isArray(t.tags) ||
      t.tags.length > 20 ||
      t.tags.some((v) => !string(v, 50, true)) ||
      !date(t.dueDate) ||
      !date(t.createdDate) ||
      typeof t.completed !== 'boolean' ||
      typeof t.archived !== 'boolean' ||
      !(t.completedAt === null || timestamp(t.completedAt))
    )
      fail();
  }
  for (const s of doc.sessions) {
    if (
      !tasks.has(s.taskId) ||
      !['pomo', 'free', 'manual'].includes(s.mode) ||
      !timestamp(s.startedAt) ||
      !timestamp(s.endedAt) ||
      s.endedAt < s.startedAt ||
      !Number.isFinite(s.seconds) ||
      s.seconds <= 0 ||
      !Number.isInteger(s.targetSeconds) ||
      s.targetSeconds < 0 ||
      !Array.isArray(s.segments) ||
      !s.segments.length ||
      s.segments.length > 10000 ||
      // Files from before sessions could name a step have neither field.
      (s.stepId !== undefined && !string(s.stepId, 100, true)) ||
      (s.stepTitle !== undefined && !string(s.stepTitle, 500, true))
    )
      fail();
    if (s.mode === 'pomo' ? s.targetSeconds < 60 || s.targetSeconds > 14400 : s.targetSeconds !== 0)
      fail();
    let end = s.startedAt,
      total = 0;
    for (const part of s.segments) {
      if (
        !object(part) ||
        !timestamp(part.start) ||
        !timestamp(part.end) ||
        part.start < end ||
        part.end <= part.start ||
        part.end > s.endedAt
      )
        fail();
      total += (part.end - part.start) / 1000;
      end = part.end;
    }
    // Timer.stop samples the clock twice; allow subsecond scheduling drift.
    if (Math.abs(total - s.seconds) > 1 || (s.mode === 'pomo' && total > s.targetSeconds + 0.001))
      fail();
  }
  return doc;
}
function exportRecords(store) {
  const sessions = store.sessions(),
    taskIds = new Set(sessions.map((s) => s.taskId));
  const tasks = store
    .tasks()
    .filter((t) => taskIds.has(t.id))
    .map((t) => ({
      id: t.id,
      projectId: t.projectId,
      title: t.title,
      notes: t.notes,
      tags: t.tags,
      dueDate: t.dueDate,
      createdDate: t.createdDate,
      completed: t.completed,
      completedAt: t.completedAt,
      archived: t.archived,
    }));
  const projectIds = new Set(tasks.map((t) => t.projectId));
  const projects = store
    .projects()
    .filter((p) => projectIds.has(p.id))
    .map((p) => ({
      id: p.id,
      name: p.isInbox ? '가져온 미분류 업무' : p.name,
      // Older versions require a colour, so a project without one travels as plain grey and says so.
      color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#808080',
      ...(p.color ? {} : { colorless: true }),
      mark: p.mark,
      createdAt: p.createdAt,
      archived: p.archived,
    }));
  const doc = validateRecords({
    format: FORMAT,
    version: 1,
    exportedAt: Date.now(),
    projects,
    tasks,
    sessions,
  });
  if (Buffer.byteLength(JSON.stringify(doc)) > MAX_BYTES)
    throw new Error('기록 파일이 너무 커요. 최대 20MB까지 옮길 수 있어요.');
  return doc;
}
function pendingSessions(store, doc) {
  const known = new Set(
    store.db
      .prepare('SELECT id FROM sessions UNION SELECT id FROM deleted_sessions')
      .all()
      .map((s) => s.id),
  );
  return doc.sessions.filter((s) => !known.has(s.id));
}
function linkedId(store, kind, id) {
  return store.db
    .prepare('SELECT targetId FROM record_import_links WHERE kind=? AND sourceId=?')
    .get(kind, id)?.targetId;
}
function projectFor(store, source, projects) {
  const direct =
    projects.find((p) => p.id === source.id) ||
    projects.find((p) => p.id === linkedId(store, 'project', source.id));
  if (direct) return direct;
  const names = projects.filter((p) => !p.isInbox && p.name === source.name);
  return names.length === 1 ? names[0] : null;
}
function previewRecords(store, input) {
  const doc = validateRecords(input),
    pending = pendingSessions(store, doc),
    tasks = store.tasks(),
    projects = store.projects();
  const taskIds = new Set(pending.map((s) => s.taskId));
  const rows = doc.tasks
    .filter((t) => taskIds.has(t.id))
    .map((t) => {
      const source = doc.projects.find((p) => p.id === t.projectId),
        project = projectFor(store, source, projects);
      let target =
        tasks.find((local) => local.id === linkedId(store, 'task', t.id)) ||
        tasks.find((local) => local.id === t.id);
      if (!target && project) {
        const matches = tasks.filter(
          (local) => local.projectId === project.id && local.title === t.title,
        );
        if (matches.length === 1) target = matches[0];
      }
      const sessions = pending.filter((s) => s.taskId === t.id);
      return {
        id: t.id,
        title: t.title,
        projectName: source.name,
        targetTaskId: target?.id || '',
        count: sessions.length,
        seconds: sessions.reduce((sum, s) => sum + s.seconds, 0),
      };
    });
  return {
    count: pending.length,
    skipped: doc.sessions.length - pending.length,
    seconds: pending.reduce((sum, s) => sum + s.seconds, 0),
    tasks: rows,
  };
}
function importRecords(store, input, mappings) {
  const doc = validateRecords(input),
    pending = pendingSessions(store, doc);
  if (!Array.isArray(mappings) || mappings.length > 50000) fail();
  const mapping = new Map();
  for (const row of mappings) {
    if (
      !object(row) ||
      !string(row.sourceTaskId, 100) ||
      !string(row.targetTaskId, 100, true) ||
      mapping.has(row.sourceTaskId)
    )
      fail();
    mapping.set(row.sourceTaskId, row.targetTaskId);
  }
  if (pending.some((s) => s.id === store.getSetting('activeTimer')?.id))
    throw new Error(
      '현재 측정 중인 세션이 파일에 포함되어 있어요. 이 세션을 종료한 뒤 다시 가져와 주세요.',
    );
  const sourceTasks = new Map(doc.tasks.map((t) => [t.id, t])),
    sourceProjects = new Map(doc.projects.map((p) => [p.id, p]));
  const localProjects = store.projects(),
    targets = new Map(),
    newProjects = new Map();
  const stats = {
    added: 0,
    skipped: doc.sessions.length - pending.length,
    createdTasks: 0,
    createdProjects: 0,
  };
  const remember = store.db.prepare(
    'INSERT INTO record_import_links(kind,sourceId,targetId) VALUES(?,?,?) ON CONFLICT(kind,sourceId) DO UPDATE SET targetId=excluded.targetId',
  );
  store.db.exec('BEGIN');
  try {
    for (const s of pending) {
      if (!targets.has(s.taskId)) {
        const task = sourceTasks.get(s.taskId);
        if (!mapping.has(task.id)) throw new Error('각 기록을 연결할 업무를 확인해 주세요.');
        let targetId = mapping.get(task.id);
        // Stable identity takes precedence over an accidental new-task selection.
        if (!targetId && store.task(task.id)) targetId = task.id;
        if (targetId) {
          if (!store.task(targetId))
            throw new Error('연결할 업무가 변경됐어요. 파일을 다시 선택해 주세요.');
        } else {
          const source = sourceProjects.get(task.projectId);
          let project = newProjects.get(source.id) || projectFor(store, source, localProjects);
          if (!project) {
            project = { ...source };
            store.db
              .prepare(
                'INSERT INTO projects(id,name,color,createdAt,archived,mark,position) VALUES(?,?,?,?,?,?,?)',
              )
              .run(
                project.id,
                project.name,
                // A file from before 0.21.0 may name one of the colours that were replaced then.
                project.colorless ? '' : renewed(project.color.toLowerCase()),
                project.createdAt,
                +project.archived,
                typeof project.mark === 'string' ? project.mark : '',
                store.nextProjectPosition(),
              );
            newProjects.set(source.id, project);
            stats.createdProjects++;
          }
          remember.run('project', source.id, project.id);
          // New record-only tasks never become outbound Apple reminders.
          store.db
            .prepare(
              'INSERT INTO tasks(id,projectId,title,notes,tags,dueDate,completed,archived,updatedAt,createdDate,completedAt,position) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
            )
            .run(
              task.id,
              project.id,
              task.title,
              task.notes,
              JSON.stringify(task.tags),
              task.dueDate,
              +task.completed,
              +task.archived,
              Date.now(),
              task.createdDate,
              task.completedAt,
              store.nextTaskPosition(project.id),
            );
          targetId = task.id;
          stats.createdTasks++;
        }
        remember.run('task', task.id, targetId);
        targets.set(task.id, targetId);
      }
      const seconds = s.segments.reduce((sum, part) => sum + (part.end - part.start) / 1000, 0);
      store.addSession({ ...s, taskId: targets.get(s.taskId), seconds });
      stats.added++;
    }
    store.db.exec('COMMIT');
    return stats;
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}
module.exports = { exportRecords, previewRecords, importRecords, validateRecords, MAX_BYTES };
