const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { Store } = require('../electron/store.cjs');
const { exportRecords, validateRecords } = require('../electron/records.cjs');

test('fresh workspaces start empty and do not acquire demo content after reopening', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-empty-')),
    file = path.join(dir, 'focusdesk.sqlite');
  for (let i = 0; i < 2; i++) {
    const store = new Store(file),
      snapshot = store.snapshot();
    assert.deepEqual(snapshot.projects, []);
    assert.deepEqual(snapshot.tasks, []);
    assert.deepEqual(snapshot.sessions, []);
    assert.equal(snapshot.onboarded, false);
    assert.equal(snapshot.settings.appleEnabled, false);
    assert.equal(snapshot.settings.reminderListId, '');
    assert.equal(snapshot.settings.username, undefined);
    assert.equal(snapshot.settings.goalName, undefined);
    store.close();
  }
});

test('onboarding validates the entire profile before saving and preserves it across restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-profile-')),
    file = path.join(dir, 'focusdesk.sqlite');
  let store = new Store(file);
  const original = store.snapshot();
  for (const data of [
    { username: '' },
    { username: '@@@' },
    { username: 'A'.repeat(41) },
    { username: 'line\nbreak' },
    { username: 'User', goalName: 'Only name' },
    { username: 'User', goalDate: '2030-01-01' },
    { username: 'User', goalName: 'Goal', goalDate: '2030-02-31' },
  ]) {
    assert.throws(() => store.updateProfile(data, { completeOnboarding: true }));
    assert.deepEqual(store.snapshot(), original);
  }
  store.updateProfile(
    { username: ' @새 사용자 ', goalName: ' 책 읽기 ', goalDate: '2030-06-01' },
    { completeOnboarding: true },
  );
  store.close();
  store = new Store(file);
  assert.equal(store.snapshot().onboarded, true);
  assert.equal(store.getSetting('preferences').username, '새 사용자');
  assert.equal(store.getSetting('preferences').goalName, '책 읽기');
  assert.equal(store.getSetting('preferences').goalDate, '2030-06-01');
  assert.deepEqual(store.projects(), []);
  store.close();
});

test('skipping goals and later editing a name does not overwrite records, goals or Apple settings', () => {
  const store = new Store(':memory:');
  store.updateProfile({ username: 'User' }, { completeOnboarding: true });
  assert.equal(store.getSetting('preferences').goalName, '');
  const project = store.addProject({ name: 'Existing' }),
    task = store.addLocalTask({ projectId: project.id, title: 'Keep' });
  store.addManualSession({ taskId: task.id, startedAt: 1000, endedAt: 61000 }, { now: 61000 });
  store.setSetting('preferences', {
    ...store.getSetting('preferences'),
    goalName: 'New goal',
    goalDate: '2030-01-01',
    reminderListId: 'chosen-list',
    appleEnabled: true,
  });
  const before = store.snapshot();
  store.updateProfile({ username: 'Renamed', goalName: 'ignored', goalDate: '' });
  const after = store.snapshot();
  assert.deepEqual(after.projects, before.projects);
  assert.deepEqual(after.tasks, before.tasks);
  assert.deepEqual(after.sessions, before.sessions);
  assert.deepEqual(after.settings, { ...before.settings, username: 'Renamed' });
  assert.equal(after.onboarded, true);
  store.close();
});

test('public export uses archive branding and still accepts personal-build record files', () => {
  const store = new Store(':memory:');
  const doc = exportRecords(store);
  assert.equal(doc.format, 'archive-focus-records');
  assert.doesNotThrow(() => validateRecords({ ...doc, format: 'hjxarchive-focus-records' }));
  store.close();
});
