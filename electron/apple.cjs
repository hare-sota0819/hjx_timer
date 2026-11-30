const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
function reminderPrefix(task, project) {
  if (!task.managedReminder) return '';
  const compact = (date) => date.slice(5).replace('-', '');
  const start = compact(task.createdDate),
    end = task.dueDate ? compact(task.dueDate) : '';
  const date = end && end !== start ? `${start}-${end}` : start;
  return `[${date}] [${project.name}] `;
}
class AppleBridge {
  constructor(store, basePath) {
    this.store = store;
    this.binary = path.join(basePath, 'native', 'build', 'FocusdeskBridge');
    this.busy = false;
    this.state = {
      available: process.platform === 'darwin' && fs.existsSync(this.binary),
      connected: false,
      lists: [],
      calendars: [],
      events: [],
      lastSync: null,
      error: null,
    };
  }
  call(command, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!this.state.available)
        return reject(
          new Error(
            process.platform === 'darwin'
              ? '애플 연동 모듈이 없어요. npm run build:native로 빌드해 주세요.'
              : 'Apple 연동은 macOS에서만 사용할 수 있어요.',
          ),
        );
      const child = execFile(
        this.binary,
        [command],
        { timeout: 120000, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) return reject(new Error(stderr.trim() || error.message));
          try {
            const result = JSON.parse(stdout);
            if (result.error) reject(new Error(result.error));
            else resolve(result);
          } catch {
            reject(new Error('애플 연동 응답을 읽지 못했어요.'));
          }
        },
      );
      child.stdin.end(JSON.stringify(payload));
    });
  }
  async connect() {
    const result = await this.call('connect');
    this.state = { ...this.state, ...result, connected: true, error: null };
    return this.state;
  }
  async syncList(listId, projectId) {
    for (const task of this.store
      .tasks()
      .filter(
        (t) =>
          t.dirty &&
          t.reminderListId === listId &&
          !t.archived &&
          !this.store.projects().find((p) => p.id === t.projectId)?.archived,
      )) {
      const prefix = reminderPrefix(
        task,
        this.store.projects().find((p) => p.id === task.projectId),
      );
      const remote = await this.call('saveReminder', {
        ...task,
        title: prefix + task.title,
        listId,
      });
      const current = this.store.task(task.id);
      if (!current) {
        this.store.ignoreReminder(remote.id);
        continue;
      }
      if (current.updatedAt === task.updatedAt)
        this.store.updateTask(
          task.id,
          { reminderId: remote.id, remoteModified: remote.modified, reminderPrefix: prefix },
          { remote: true },
        );
      else
        this.store.db
          .prepare('UPDATE tasks SET reminderId=?, remoteModified=?, reminderPrefix=? WHERE id=?')
          .run(remote.id, remote.modified, prefix, task.id);
    }
    const { reminders } = await this.call('reminders', { listId });
    // The destination may have been deleted or archived while EventKit was responding.
    if (!this.store.projects().some((p) => p.id === projectId && !p.archived)) return null;
    for (const remote of reminders) {
      if (this.store.isReminderIgnored(remote.id)) continue;
      const local = this.store.tasks().find((t) => t.reminderId === remote.id);
      const title =
        local?.managedReminder &&
        local.reminderPrefix &&
        remote.title.startsWith(local.reminderPrefix)
          ? remote.title.slice(local.reminderPrefix.length)
          : remote.title;
      const fields = {
        title,
        notes: remote.notes || '',
        dueDate: remote.dueDate || '',
        completed: remote.completed,
        completedAt: remote.completedAt ?? null,
        remoteModified: remote.modified,
        reminderListId: listId,
      };
      if (local) {
        if (!local.dirty && !this.store.projects().find((p) => p.id === local.projectId)?.archived)
          this.store.updateTask(
            local.id,
            { ...fields, ...(local.reminderListId !== listId ? { projectId } : {}) },
            { remote: true },
          );
      } else this.store.addTask({ ...fields, projectId, reminderId: remote.id });
    }
    return { listId, ids: reminders.map((r) => r.id) };
  }
  async sync() {
    if (this.busy) return this.state;
    const prefs = this.store.getSetting('preferences', {});
    if (!prefs.appleEnabled) return this.state;
    this.busy = true;
    try {
      const meta = await this.call('metadata');
      this.state = { ...this.state, ...meta, connected: true };
      const routes = [];
      if (prefs.reminderListId) {
        let projectId = this.store.getSetting('reminderProjectId');
        if (!this.store.projects().some((p) => p.id === projectId && !p.archived)) {
          projectId = this.store.addProject({ name: '미리알림', color: '#92b7a0' }).id;
          this.store.setSetting('reminderProjectId', projectId);
        }
        routes.push({ listId: prefs.reminderListId, projectId });
      }
      for (const link of prefs.reminderLinks || [])
        if (
          !routes.some((r) => r.listId === link.listId) &&
          this.store.projects().some((p) => p.id === link.projectId && !p.archived)
        )
          routes.push(link);
      this.store.prepareNewReminders();
      const fetched = [],
        errors = [];
      for (const route of routes) {
        try {
          const result = await this.syncList(route.listId, route.projectId);
          if (result) fetched.push(result);
        } catch (error) {
          errors.push(error.message);
        }
      }
      // Only reconcile successfully fetched lists; never archive another list's tasks.
      const remoteIds = new Set(fetched.flatMap((result) => result.ids)),
        listIds = new Set(fetched.map((result) => result.listId));
      for (const task of this.store
        .tasks()
        .filter((t) => listIds.has(t.reminderListId) && t.reminderId && !t.dirty && !t.archived))
        if (!remoteIds.has(task.reminderId))
          this.store.updateTask(task.id, { archived: true }, { remote: true });
      const start = new Date();
      start.setDate(start.getDate() - 30);
      const end = new Date();
      end.setDate(end.getDate() + 60);
      try {
        const result = await this.call('events', {
          start: start.toISOString(),
          end: end.toISOString(),
          calendarId: prefs.eventCalendarId || '',
        });
        this.state.events = result.events;
      } catch (error) {
        errors.push(error.message);
      }
      if (errors.length) throw new Error([...new Set(errors)].join('\n'));
      this.state.lastSync = Date.now();
      this.state.error = null;
    } catch (error) {
      this.state.error = error.message;
      throw error;
    } finally {
      this.busy = false;
    }
    return this.state;
  }
  async schedule({ taskId, start, end }) {
    const task = this.store.task(taskId);
    if (!task) throw new Error('업무를 찾을 수 없어요.');
    const prefs = this.store.getSetting('preferences', {});
    if (!prefs.appleEnabled) throw new Error('먼저 설정에서 애플 캘린더를 연결해 주세요.');
    return this.call('saveEvent', {
      title: task.title,
      notes: task.notes,
      calendarId: prefs.eventCalendarId || '',
      start,
      end,
    });
  }
}
module.exports = { AppleBridge };
