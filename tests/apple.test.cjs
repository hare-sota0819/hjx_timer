const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../electron/store.cjs');
const { AppleBridge } = require('../electron/apple.cjs');
function setup() {
  const store = new Store(':memory:', { seed: false });
  const project = store.addProject({ name: 'Test' });
  store.setSetting('preferences', {
    appleEnabled: true,
    reminderListId: 'list',
    eventCalendarId: '',
  });
  const bridge = new AppleBridge(store, process.cwd());
  return { store, project, bridge };
}
test('import and outbound update keep local project and tags', async () => {
  const { store, project, bridge } = setup();
  let remote = {
    id: 'r',
    title: 'From iPhone',
    notes: '',
    dueDate: '2030-06-15',
    completed: false,
    modified: 'v1',
  };
  bridge.call = async (command, p) => {
    if (command === 'metadata') return { lists: [], calendars: [] };
    if (command === 'reminders') return { reminders: [remote] };
    if (command === 'events') return { events: [] };
    if (command === 'saveReminder') {
      remote = { ...remote, title: p.title, modified: 'v2' };
      return { id: 'r', modified: 'v2' };
    }
  };
  await bridge.sync();
  const t = store.tasks()[0];
  store.updateTask(t.id, { projectId: project.id, tags: ['local'], title: 'From desktop' });
  await bridge.sync();
  const synced = store.task(t.id);
  assert.equal(synced.title, 'From desktop');
  assert.equal(synced.projectId, project.id);
  assert.deepEqual(synced.tags, ['local']);
  assert.equal(synced.dirty, false);
  store.close();
});
test('sync conflict preserves unsent local edits', async () => {
  const { store, project, bridge } = setup();
  const t = store.addTask({ projectId: project.id, title: 'Pending', reminderListId: 'list' });
  bridge.call = async (command) => {
    if (command === 'metadata') return {};
    throw new Error('Conflict');
  };
  await assert.rejects(bridge.sync(), /Conflict/);
  assert.equal(store.task(t.id).dirty, true);
  assert.equal(bridge.busy, false);
  assert.equal(bridge.state.error, 'Conflict');
  store.close();
});
test('deleted project reminders stay deleted locally; archived edits are not sent', async () => {
  const { store, project, bridge } = setup();
  let saves = 0;
  const task = store.addTask({
    projectId: project.id,
    title: 'Local',
    reminderId: 'r',
    reminderListId: 'list',
  });
  store.updateTask(task.id, { title: 'Pending local edit' });
  store.archiveProject(project.id, true);
  bridge.call = async (command) => {
    if (command === 'metadata') return {};
    if (command === 'reminders')
      return { reminders: [{ id: 'r', title: 'Remote', modified: 'v1', completed: false }] };
    if (command === 'events') return { events: [] };
    if (command === 'saveReminder') {
      saves++;
      return { id: 'r', modified: 'v2' };
    }
  };
  await bridge.sync();
  assert.equal(saves, 0);
  assert.equal(store.task(task.id).title, 'Pending local edit');
  store.deleteProject(project.id);
  await bridge.sync();
  assert.equal(store.tasks().length, 0);
  assert.equal(saves, 0);
  store.close();
});

function fakeReminders(bridge) {
  const records = new Map(),
    writes = [];
  let version = 0;
  bridge.call = async (command, p) => {
    if (command === 'metadata') return {};
    if (command === 'events') return { events: [] };
    if (command === 'reminders')
      return { reminders: [...records.values()].filter((r) => r.listId === p.listId) };
    if (command === 'saveReminder') {
      writes.push({ ...p });
      const id = p.reminderId || `remote-${records.size + 1}`;
      const record = {
        id,
        listId: p.listId,
        title: p.title,
        notes: p.notes,
        dueDate: p.dueDate,
        completed: p.completed,
        modified: `v${++version}`,
      };
      records.set(id, record);
      return { id, modified: record.modified };
    }
  };
  return { records, writes };
}
function createdLabel(task) {
  return task.createdDate.slice(5).replace('-', '');
}

test('new tasks in any project use the selected list, dated titles and stable local names', async () => {
  const { store, project, bridge } = setup(),
    other = store.addProject({ name: 'MLML' }),
    fake = fakeReminders(bridge);
  const a = store.addLocalTask({ projectId: project.id, title: 'No deadline' });
  const b = store.addLocalTask({ projectId: other.id, title: 'RM 준비', dueDate: '2027-12-31' });
  await bridge.sync();
  assert.equal(fake.writes.length, 2);
  assert.ok(fake.writes.every((w) => w.listId === 'list'));
  assert.equal(
    fake.records.get(store.task(a.id).reminderId).title,
    `[${createdLabel(a)}] [Test] No deadline`,
  );
  assert.equal(
    fake.records.get(store.task(b.id).reminderId).title,
    `[${createdLabel(b)}-1231] [MLML] RM 준비`,
  );
  assert.equal(store.task(a.id).title, 'No deadline');
  assert.equal(store.task(b.id).title, 'RM 준비');
  await bridge.sync();
  assert.equal(fake.writes.length, 2);
  assert.equal(store.tasks().length, 2);
  const saved = store.task(b.id),
    remote = fake.records.get(saved.reminderId);
  remote.title = saved.reminderPrefix + 'RM 검토';
  remote.completed = true;
  remote.modified = 'phone-edit';
  await bridge.sync();
  assert.equal(store.task(b.id).title, 'RM 검토');
  assert.equal(store.task(b.id).completed, true);
  store.updateTask(b.id, { notes: 'Local edit' });
  await bridge.sync();
  assert.equal(fake.records.get(saved.reminderId).title, saved.reminderPrefix + 'RM 검토');
  store.close();
});

test('project rename, task move and deadline edits refresh prefix without changing creation date', async () => {
  const { store, project, bridge } = setup(),
    fake = fakeReminders(bridge);
  const t = store.addLocalTask({ projectId: project.id, title: 'Work' });
  await bridge.sync();
  const id = store.task(t.id).reminderId;
  store.updateProject(project.id, { name: 'Renamed', color: project.color });
  assert.equal(store.task(t.id).dirty, true);
  await bridge.sync();
  assert.equal(fake.records.get(id).title, `[${createdLabel(t)}] [Renamed] Work`);
  const next = store.addProject({ name: 'Project Alpha' });
  store.updateTask(t.id, { projectId: next.id, dueDate: '2027-12-31' });
  await bridge.sync();
  assert.equal(fake.records.get(id).title, `[${createdLabel(t)}-1231] [Project Alpha] Work`);
  assert.equal(store.task(t.id).title, 'Work');
  assert.equal(store.task(t.id).createdDate, t.createdDate);
  assert.equal(fake.records.size, 1);
  store.close();
});

test('new offline tasks wait for connection then go to the selected list; legacy tasks remain local', async () => {
  const { store, project, bridge } = setup(),
    fake = fakeReminders(bridge);
  store.setSetting('preferences', { appleEnabled: false, reminderListId: '' });
  const legacy = store.addTask({ projectId: project.id, title: 'Existing local task' });
  const pending = store.addLocalTask({ projectId: project.id, title: 'Offline work' });
  await bridge.sync();
  assert.equal(fake.writes.length, 0);
  store.setSetting('preferences', { appleEnabled: true, reminderListId: 'daily-todo' });
  await bridge.sync();
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].listId, 'daily-todo');
  assert.equal(store.task(pending.id).dirty, false);
  assert.equal(store.task(legacy.id).reminderId, null);
  store.close();
});

test('in-flight edits remain pending and a retry does not create a duplicate reminder', async () => {
  const { store, project, bridge } = setup(),
    fake = fakeReminders(bridge);
  const task = store.addLocalTask({ projectId: project.id, title: 'Original' }),
    call = bridge.call;
  let changed = false;
  bridge.call = async (command, p) => {
    const result = await call(command, p);
    if (command === 'saveReminder' && !changed) {
      changed = true;
      store.updateTask(task.id, { title: 'Latest' });
    }
    return result;
  };
  await bridge.sync();
  assert.equal(store.task(task.id).dirty, true);
  assert.equal(store.task(task.id).title, 'Latest');
  await bridge.sync();
  assert.equal(fake.records.size, 1);
  assert.equal(store.task(task.id).dirty, false);
  assert.equal(
    fake.records.get(store.task(task.id).reminderId).title,
    `[${createdLabel(task)}] [Test] Latest`,
  );
  store.close();
});

test('Apple completion dates are imported and remain stable across refreshes', async () => {
  const { store, bridge } = setup(),
    fake = fakeReminders(bridge);
  const completedAt = new Date(2026, 9, 31, 17).getTime();
  fake.records.set('done', {
    id: 'done',
    listId: 'list',
    title: 'Completed on phone',
    completed: true,
    completedAt,
    modified: 'v1',
  });
  await bridge.sync();
  const t = store.tasks()[0];
  assert.equal(t.completedAt, completedAt);
  await bridge.sync();
  assert.equal(store.task(t.id).completedAt, completedAt);
  fake.records.get('done').completed = false;
  fake.records.get('done').completedAt = null;
  await bridge.sync();
  assert.equal(store.task(t.id).completedAt, null);
  store.close();
});

test('separate reminder list imports into its selected project and new tasks route by project', async () => {
  const { store, project, bridge } = setup(),
    fake = fakeReminders(bridge);
  const saved = store.updatePreferences({
    reminderLinks: [{ listId: 'homework', newProjectName: '과제' }],
  });
  const homework = saved.reminderLinks[0].projectId;
  fake.records.set('imported-homework', {
    id: 'imported-homework',
    listId: 'homework',
    title: 'Sample task',
    dueDate: '2030-06-15',
    completed: false,
    modified: 'v1',
  });
  fake.records.set('imported-daily', {
    id: 'imported-daily',
    listId: 'list',
    title: 'Daily',
    completed: false,
    modified: 'v1',
  });
  const local = store.addLocalTask({ projectId: homework, title: 'New assignment' }),
    daily = store.addLocalTask({ projectId: project.id, title: 'Default task' });
  await bridge.sync();
  const imported = store.tasks().find((t) => t.reminderId === 'imported-homework');
  assert.equal(imported.projectId, homework);
  assert.equal(imported.archived, false);
  assert.equal(store.task(local.id).reminderListId, 'homework');
  assert.equal(store.task(daily.id).reminderListId, 'list');
  assert.equal(fake.records.get(store.task(local.id).reminderId).listId, 'homework');
  assert.ok(store.tasks().every((t) => !t.archived));
  store.updateTask(imported.id, { completed: true });
  await bridge.sync();
  assert.equal(fake.records.get('imported-homework').completed, true);
  fake.records.get('imported-homework').title = 'Updated on phone';
  await bridge.sync();
  assert.equal(store.task(imported.id).title, 'Updated on phone');
  fake.records.delete('imported-homework');
  await bridge.sync();
  assert.equal(store.task(imported.id).archived, true);
  assert.equal(store.task(daily.id).archived, false);
  const count = store.tasks().length;
  store.updatePreferences({ reminderLinks: [] });
  await bridge.sync();
  assert.equal(store.tasks().length, count);
  assert.equal(fake.records.get(store.task(local.id).reminderId).listId, 'homework');
  store.close();
});

test('separate list works without a default and failed lists do not archive other tasks', async () => {
  const { store, project, bridge } = setup(),
    fake = fakeReminders(bridge);
  store.updatePreferences({
    reminderListId: '',
    reminderLinks: [{ listId: 'homework', projectId: project.id }],
  });
  const t = store.addLocalTask({ projectId: project.id, title: 'Homework only' });
  await bridge.sync();
  assert.equal(store.task(t.id).reminderListId, 'homework');
  store.updatePreferences({ reminderListId: 'list' });
  const other = store.addProject({ name: 'Other' });
  const daily = store.addLocalTask({ projectId: other.id, title: 'Still syncs' });
  const call = bridge.call;
  bridge.call = async (command, p) => {
    if (command === 'reminders' && p.listId === 'homework') throw new Error('Homework unavailable');
    return call(command, p);
  };
  await assert.rejects(bridge.sync(), /Homework unavailable/);
  assert.ok(store.task(daily.id).reminderId);
  assert.equal(store.task(t.id).archived, false);
  store.close();
});

test('mapping validation is atomic and reassignment preserves task identity and history', async () => {
  const { store, project, bridge } = setup(),
    fake = fakeReminders(bridge);
  const count = store.projects().length;
  assert.throws(() =>
    store.updatePreferences({ reminderLinks: [{ listId: 'list', newProjectName: 'Bad' }] }),
  );
  assert.equal(store.projects().length, count);
  assert.throws(() =>
    store.updatePreferences({
      reminderLinks: [
        { listId: 'a', projectId: project.id },
        { listId: 'b', projectId: project.id },
      ],
    }),
  );
  store.updatePreferences({ reminderLinks: [{ listId: 'homework', projectId: project.id }] });
  fake.records.set('hw', {
    id: 'hw',
    listId: 'homework',
    title: 'HW',
    completed: false,
    modified: 'v1',
  });
  await bridge.sync();
  const task = store.tasks().find((t) => t.reminderId === 'hw');
  const next = store.addProject({ name: 'New destination' });
  store.updatePreferences({ reminderLinks: [{ listId: 'homework', projectId: next.id }] });
  await bridge.sync();
  assert.equal(store.task(task.id).projectId, next.id);
  assert.equal(store.tasks().filter((t) => t.reminderId === 'hw').length, 1);
  store.archiveProject(next.id, true);
  const writes = fake.writes.length;
  await bridge.sync();
  assert.equal(fake.writes.length, writes);
  assert.equal(store.task(task.id).archived, false);
  store.deleteProject(next.id);
  assert.deepEqual(store.getSetting('preferences').reminderLinks, []);
  store.close();
});
