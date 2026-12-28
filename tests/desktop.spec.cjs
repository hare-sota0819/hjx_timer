const { test, expect, _electron: electron } = require('@playwright/test');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { Store } = require('../electron/store.cjs');
const { startFakeGoogle, SCOPES } = require('./fake-google.cjs');
const { fakeGitHub } = require('./fake-github.cjs');
const { fakeRelease } = require('./make-zip.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { Updater } = require('../electron/updater.cjs');
const brand = require('../electron/brand.cjs');
// The program as this app names it, and the start of the folder a release keeps it in.
const EXE = `${brand.program}.exe`,
  PACKED = `${brand.program}-win32-`;
// Apple Reminders/Calendar and their settings exist only in the macOS build.
const isMac = process.platform === 'darwin';
const settingsName = isMac ? '설정 및 연동' : '설정';
const lastGuide = isMac
  ? { title: '미리알림과 캘린더를 연결해요', tab: 'Apple 연동', text: '저장하고 동기화' }
  : { title: '창을 닫아도 기록은 이어져요', tab: '트레이·보관', text: `${brand.name} 종료` };
/** Dates go into the system's own date field, as in the original. */
async function setDate(win, label, date) {
  await win.getByLabel(new RegExp(`^${label}`)).fill(date);
}
function testWorkspace(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  store.updateProfile(
    { username: 'Test User', goalName: '', goalDate: '' },
    { completeOnboarding: true },
  );
  const a = store.addProject({ name: 'Project Alpha', color: '#8a74cb' }),
    b = store.addProject({ name: 'Project Beta', color: '#84b1d6' });
  store.addProject({ name: 'Project Gamma', color: '#dbb17e' });
  store.addTask({ projectId: a.id, title: 'Sample task', tags: ['과제'], dueDate: '2030-06-15' });
  store.addTask({
    projectId: b.id,
    title: 'Another task',
    tags: ['과제', '코딩'],
    dueDate: '2030-06-22',
  });
  store.close();
}
let app, page, dataDir;
test.beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-test-'));
  testWorkspace(dataDir);
  app = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dataDir },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});
test.afterAll(async () => {
  if (app) await app.close();
});
test('create project/task, time a session, sync widget, persist after restart', async () => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate(() =>
    window.focusdesk.command('settings:update', {
      appleEnabled: false,
      reminderListId: 'test-daily-todo',
    }),
  );
  await expect(page.getByRole('heading', { name: /^\d+월 \d+일/ })).toBeVisible();
  await page.getByRole('button', { name: '새 프로젝트', exact: true }).click();
  // Six colours to press. A new project starts in the first that no open project has: the
  // workspace's first project is violet, so blue. Another can be pressed.
  const colour = (name) => page.getByRole('button', { name: `색상 ${name}`, exact: true });
  await expect(page.getByRole('button', { name: /^색상 / })).toHaveCount(6);
  await expect(colour('파랑')).toHaveAttribute('aria-pressed', 'true');
  await colour('초록').click();
  await expect(colour('초록')).toHaveAttribute('aria-pressed', 'true');
  await expect(colour('파랑')).toHaveAttribute('aria-pressed', 'false');
  await page.getByLabel('프로젝트 이름').fill('Desktop test');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  expect(
    await page.evaluate(async () => {
      const s = await window.focusdesk.command('snapshot');
      return s.projects.find((p) => p.name === 'Desktop test').color;
    }),
  ).toBe('#2d9c75');
  // Any other colour: from the field and the strip of hues behind the +, or by its code. It stays
  // in the row beside the six.
  const saved = () =>
    page.evaluate(async () => {
      const s = await window.focusdesk.command('snapshot');
      return s.projects.find((p) => p.name === 'Desktop test').color;
    });
  await page.getByRole('button', { name: 'Desktop test 수정', exact: true }).click();
  await page.getByRole('button', { name: '직접 고르기', exact: true }).click();
  const code = page.getByLabel('색 코드');
  await expect(code).toHaveValue('#2d9c75');
  const drag = async (name, from, to) => {
    const box = await page.getByRole('slider', { name, exact: true }).boundingBox();
    await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
    await page.mouse.down();
    // Past the edge is the edge.
    await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 4 });
    await page.mouse.up();
  };
  await drag('색조', [0.1, 0.5], [0.5, 3]);
  await drag('진하기와 밝기', [0.2, 0.2], [1.2, -0.2]);
  await expect(code).toHaveValue(/^#00f[ef]ff$/);
  await code.fill('#40bfbf');
  // The arrows move it a hundredth, or ten with Shift; black keeps the hue it was made from.
  await page.getByRole('slider', { name: '진하기와 밝기', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(code).not.toHaveValue('#40bfbf');
  for (let i = 0; i < 9; i++) await page.keyboard.press('Shift+ArrowDown');
  await expect(code).toHaveValue('#000000');
  for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowUp');
  await expect(code).toHaveValue(/^#5[0-9a-f]ffff$/);
  await code.fill('fd0');
  await code.press('Enter');
  await expect(code).toHaveValue('#ffdd00');
  await code.fill('#ffd4');
  await code.blur();
  await expect(code).toHaveValue('#ffdd00');
  await expect(colour('#ffdd00')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(saved).toBe('#ffdd00');
  await page.getByRole('button', { name: 'Desktop test 수정', exact: true }).click();
  await expect(page.getByRole('button', { name: /^색상 / })).toHaveCount(7);
  await colour('초록').click();
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(saved).toBe('#2d9c75');
  await page.getByRole('button', { name: 'Desktop test에 업무 추가', exact: true }).click();
  await page.getByLabel('업무 이름').fill('Timed task');
  await page.getByLabel('태그').fill('코딩, 테스트');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('region', { name: '선택한 업무' })).toBeVisible();
  const created = await page.evaluate(async () => {
    const s = await window.focusdesk.command('snapshot');
    return s.tasks.find((t) => t.title === 'Timed task');
  });
  expect(created.reminderListId).toBe('test-daily-todo');
  expect(created.managedReminder).toBe(true);
  expect(created.createdDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await page.getByRole('button', { name: '자율 측정', exact: true }).click();
  await expect(page.locator('.timer-digits')).toHaveText('00:00');
  await page.getByRole('button', { name: '시작', exact: true }).click();
  await expect.poll(() => page.locator('.timer-digits').innerText()).not.toBe('00:00');
  const newWindow = app.waitForEvent('window');
  await page.getByRole('button', { name: '미니 타이머' }).click();
  const widget = await newWindow;
  await widget.waitForLoadState('domcontentloaded');
  await expect(widget.locator('.mini-task-name')).toHaveText('Timed task');
  await expect(widget.locator('.mini-pomo-circle')).toHaveCount(0);
  const miniBounds = await widget.locator('.mini-timer-bar').boundingBox();
  expect(miniBounds.height).toBe(34);
  const layout = await widget.evaluate(() => {
    const bar = document.querySelector('.mini-timer-bar');
    return { width: bar.clientWidth, scroll: bar.scrollWidth, viewport: innerWidth };
  });
  expect(layout.scroll).toBeLessThanOrEqual(layout.width);
  expect(layout.viewport).toBe(320);
  await widget.getByRole('button', { name: '일시정지', exact: true }).click();
  await expect(page.getByRole('button', { name: '시작', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/focusdesk-desktop.png' });
  await widget.screenshot({ path: 'test-results/focusdesk-widget.png' });
  await widget.getByRole('button', { name: '세션 종료', exact: true }).click();
  await expect(page.locator('.day-record')).toHaveCount(1);
  await expect(widget.locator('.mini-session-time')).toHaveText('00:00');

  await widget.screenshot({ path: 'test-results/focusdesk-widget-idle.png' });
  await expect(page.getByRole('button', { name: '시작', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '뽀모도로', exact: true }).click();
  await page.getByLabel('집중 시간 (분)').fill('1');
  await page.getByRole('button', { name: '시작', exact: true }).click();
  await expect(page.locator('.timer-digits')).toHaveText(/00:|01:/);
  // Opened, the pomodoro is marked along the time; its ring is kept for the folded mark.
  await expect(widget.locator('.mini-time b')).toBeVisible();
  await expect(widget.locator('.mini-pomo-circle')).toHaveCount(1);
  await widget.screenshot({ path: 'test-results/focusdesk-widget-pomodoro.png' });
  await page.getByRole('button', { name: '세션 종료', exact: true }).click();
  expect(errors).toEqual([]);
  await app.close();
  app = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dataDir },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('.task-tree-row', { hasText: 'Timed task' })).toBeVisible();
  await expect(page.locator('.day-record').first()).toContainText('Timed task');
  await expect(page.locator('.error-banner')).toHaveCount(0);
});
test('compact layout keeps timer controls reachable and task edits work', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 720));
  await page.locator('.task-tree-row', { hasText: 'Sample task' }).click();
  await page.getByRole('button', { name: '뽀모도로', exact: true }).click();
  const bounds = await page.getByRole('button', { name: '시작', exact: true }).boundingBox();
  const viewport = await page.evaluate(() => ({
    height: innerHeight,
    width: innerWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
  expect(viewport.scroll).toBeLessThanOrEqual(viewport.width);
  const settingsBounds = await page
    .getByRole('button', { name: settingsName, exact: true })
    .boundingBox();
  expect(settingsBounds.y + settingsBounds.height).toBeLessThanOrEqual(viewport.height);
  await page.getByRole('button', { name: '선택한 업무 수정', exact: true }).click();
  await page.getByLabel('업무 이름').fill('Sample task revised');
  await page.getByLabel('태그').fill('과제, 집중');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.locator('.task-name')).toContainText('Sample task revised');
  await page.screenshot({ path: 'test-results/focusdesk-compact.png' });
});

test('the timer bar uses a second-stepped line/manual minutes; projects archive, restore and delete', async () => {
  await expect(page.locator('.insights .task-panel')).toBeVisible();
  await expect(page.locator('.timer-bar .timer-progress')).toBeVisible();
  await expect(page.locator('.focus-ticks')).toHaveCount(0);
  const input = page.getByLabel('집중 시간 (분)');
  await expect(input).toHaveAttribute('type', 'text');
  await input.fill('abc');
  await expect(input).not.toHaveValue('abc');
  await input.fill('1');
  await page.getByRole('button', { name: '시작', exact: true }).click();
  await expect
    .poll(async () =>
      Number(await page.locator('.timer-progress').getAttribute('data-remaining-seconds')),
    )
    .toBeLessThan(60);
  await page.getByRole('button', { name: '일시정지', exact: true }).click();
  // The bar stands still once the pause has come back from the timer, not the moment it is asked for.
  await expect(page.getByRole('button', { name: '시작', exact: true })).toBeVisible();
  const frozen = await page.locator('.timer-progress b').getAttribute('style');
  await page.screenshot({ path: 'test-results/focusdesk-timer-line.png' });
  expect(await page.locator('.timer-progress b').getAttribute('style')).toBe(frozen);
  await page.getByRole('button', { name: '세션 종료', exact: true }).click();
  await expect(page.locator('.task-panel .task-memo')).toHaveCount(0);
  await page.getByRole('button', { name: 'Desktop test 수정', exact: true }).click();
  await page.getByRole('button', { name: '프로젝트 보관', exact: true }).click();
  await expect(page.locator('.project-tree')).not.toContainText('Desktop test');
  await page.getByRole('button', { name: '아카이브', exact: true }).click();
  await expect(page.locator('.task-board')).toContainText('Timed task');
  await page.getByRole('button', { name: '프로젝트 복원', exact: true }).click();
  await expect(page.locator('.project-tree')).toContainText('Desktop test');
  await page.getByRole('button', { name: 'Desktop test 수정', exact: true }).click();
  await page.getByRole('button', { name: '프로젝트 삭제', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('영구 삭제');
  await page.getByRole('button', { name: '돌아가기', exact: true }).click();
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.locator('.project-tree')).toContainText('Desktop test');
  // Deleting a running project must stop its timer and clear both windows.
  await page.locator('.task-tree-row', { hasText: 'Timed task' }).click();
  await page.getByRole('button', { name: '시작', exact: true }).click();
  await page.getByRole('button', { name: 'Desktop test 수정', exact: true }).click();
  await page.getByRole('button', { name: '프로젝트 삭제', exact: true }).click();
  await page.getByRole('button', { name: '삭제 확인', exact: true }).click();
  await expect(page.locator('.project-tree')).not.toContainText('Desktop test');
  const state = await page.evaluate(() => window.focusdesk.command('snapshot'));
  expect(state.timer).toBeNull();
  expect(state.tasks.some((t) => t.title === 'Timed task')).toBe(false);
  expect(state.sessions.every((s) => state.tasks.some((t) => t.id === s.taskId))).toBe(true);
  await page.getByRole('button', { name: '모든 업무', exact: false }).click();
  await page.locator('.task-tree-row', { hasText: 'Sample task revised' }).click();
  await page.screenshot({ path: 'test-results/focusdesk-right-timer.png' });
});

test('delete a saved focus session updates history without stopping the active timer', async () => {
  await page.locator('.main-nav').getByRole('button', { name: '오늘', exact: true }).click();
  const before = await page.evaluate(() => window.focusdesk.command('snapshot'));
  expect(before.sessions.length).toBeGreaterThan(0);
  const removed = before.sessions[0];
  await page.getByRole('button', { name: '자율 측정', exact: true }).click();
  await page.getByRole('button', { name: '시작', exact: true }).click();
  await page
    .getByRole('button', { name: /집중 세션 삭제$/ })
    .first()
    .click();
  await page.getByRole('button', { name: '취소', exact: true }).click();
  expect((await page.evaluate(() => window.focusdesk.command('snapshot'))).sessions.length).toBe(
    before.sessions.length,
  );
  await page
    .getByRole('button', { name: /집중 세션 삭제$/ })
    .first()
    .click();
  await page.getByRole('button', { name: '삭제 확인', exact: true }).click();
  await expect(page.locator('.day-record')).toHaveCount(before.sessions.length - 1);
  const after = await page.evaluate(() => window.focusdesk.command('snapshot'));
  expect(after.sessions.some((s) => s.id === removed.id)).toBe(false);
  expect(after.tasks).toEqual(before.tasks);
  expect(after.timer.status).toBe('running');
  await expect(page.locator('.day-act:not(.running)')).toHaveCount(
    after.sessions.reduce((sum, s) => sum + s.segments.length, 0),
  );
  await page.getByRole('button', { name: '세션 종료', exact: true }).click();
  await page.screenshot({ path: 'test-results/focusdesk-session-delete.png' });
});

test('completed work is hidden by default and returns through the date picker; inbox stays hidden', async () => {
  const { Store } = require('../electron/store.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-history-')),
    store = new Store(path.join(dir, 'focusdesk.sqlite'), { seed: false });
  store.updateProfile({ username: 'History User' }, { completeOnboarding: true });
  const project = store.addProject({ name: 'History project' }),
    inbox = store.addProject({ name: '미리알림' });
  store.setSetting('reminderProjectId', inbox.id);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(12, 0, 0, 0);
  const key = (d) =>
    [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  const date = key(yesterday);
  store.addTask({
    projectId: project.id,
    title: 'Past completed',
    completed: true,
    completedAt: yesterday.getTime(),
    dueDate: date,
  });
  store.addTask({
    projectId: project.id,
    title: 'Today completed',
    completed: true,
    completedAt: Date.now(),
  });
  store.addTask({ projectId: project.id, title: 'Overdue pending', dueDate: date });
  const focused = store.addTask({ projectId: project.id, title: 'Past focus only' });
  store.addTask({ projectId: inbox.id, title: 'Imported pending', reminderId: 'remote' });
  store.addSession({
    id: 'history-session',
    taskId: focused.id,
    mode: 'free',
    targetSeconds: 0,
    startedAt: yesterday.getTime(),
    endedAt: yesterday.getTime() + 60000,
    seconds: 60,
    segments: [{ start: yesterday.getTime(), end: yesterday.getTime() + 60000 }],
  });
  store.close();
  const history = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await history.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await expect(win.locator('.project-tree')).not.toContainText('미리알림');
    await expect(win.locator('.project-tree')).not.toContainText('Past completed');
    await expect(win.locator('.project-tree')).toContainText('Overdue pending');
    await expect(win.locator('.day-finished')).toContainText('Today completed');
    await win.getByRole('button', { name: '모든 업무', exact: false }).click();
    await expect(win.locator('.task-board')).not.toContainText('Past completed');
    await expect(win.locator('.task-board')).toContainText('Imported pending');
    await win.getByLabel('지난 완료 업무 포함').check();
    await expect(win.locator('.task-board')).toContainText('Past completed');
    await win.locator('.main-nav').getByRole('button', { name: '오늘', exact: true }).click();
    await win.getByLabel('기록 날짜').fill(date);
    await expect(win.locator('.day-finished')).toContainText('Past completed');
    await expect(win.locator('.day-line')).toContainText('Past focus only');
    await expect(win.locator('.project-tree')).not.toContainText('Overdue pending');
    await win.screenshot({ path: 'test-results/focusdesk-history.png' });
    await win.locator('.day-head').getByRole('button', { name: '오늘', exact: true }).click();
    await expect(win.locator('.day-main')).not.toContainText('Past completed');
    await expect(win.locator('.project-tree')).toContainText('Overdue pending');
  } finally {
    await history.close();
  }
});

test('header goal can be edited in place and persists independently of the viewed day', async () => {
  await page.getByRole('button', { name: '목표 수정', exact: true }).click();
  await page.getByLabel('목표명', { exact: true }).fill('Reading goal');
  await setDate(page, '목표 날짜', '2027-01-22');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.locator('.goal-button')).toContainText('Reading goal');
  const countdown = await page.locator('.goal-button b').innerText();
  await page.locator('.main-nav').getByRole('button', { name: '오늘', exact: true }).click();
  await page.getByLabel('기록 날짜').fill('2025-01-01');
  await expect(page.locator('.goal-button b')).toHaveText(countdown);
  await expect(page.getByText('LOCAL WORKSPACE', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/focusdesk-header-goal.png' });
  await app.close();
  app = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dataDir },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('.goal-button')).toContainText('Reading goal');
  const state = await page.evaluate(() => window.focusdesk.command('snapshot'));
  expect(state.settings.reminderListId).toBe('test-daily-todo');
  await page.getByRole('button', { name: '목표 수정', exact: true }).click();
  await page.getByLabel('목표명', { exact: true }).fill('Another goal');
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.locator('.goal-button')).toContainText('Reading goal');
  await page.getByRole('button', { name: '목표 수정', exact: true }).click();
  await page.getByRole('button', { name: '목표 지우기', exact: true }).click();
  await expect(page.locator('.goal-button')).toHaveText('목표 설정');
});

test('settings can create and bind a project to a separate reminder list', async () => {
  test.skip(!isMac, 'Apple reminder lists are a macOS feature');
  await page.evaluate(() =>
    window.focusdesk.command('settings:update', {
      appleEnabled: false,
      reminderListId: 'test-daily-todo',
    }),
  );
  await app.evaluate(async ({ app }) => {
    const { createRequire } = process.getBuiltinModule('module');
    const load = createRequire(app.getAppPath() + '/package.json');
    const { AppleBridge } = load('./electron/apple.cjs');
    globalThis.__originalAppleCall = AppleBridge.prototype.call;
    const records = new Map([
      [
        'homework-1',
        {
          id: 'homework-1',
          title: 'Imported homework',
          listId: 'homework-list',
          completed: false,
          dueDate: '2030-01-01',
          modified: 'v1',
        },
      ],
    ]);
    AppleBridge.prototype.call = async function (command, p = {}) {
      if (command === 'connect' || command === 'metadata')
        return {
          lists: [
            { id: 'test-daily-todo', title: 'Daily Todo' },
            { id: 'homework-list', title: '과제' },
          ],
          calendars: [],
        };
      if (command === 'reminders')
        return { reminders: [...records.values()].filter((r) => r.listId === p.listId) };
      if (command === 'events') return { events: [] };
      if (command === 'saveReminder') {
        const id = p.reminderId || 'new-' + records.size;
        records.set(id, { ...p, id, modified: 'v2' });
        return { id, modified: 'v2' };
      }
      throw new Error('Unexpected test command');
    };
  });
  try {
    await page.getByRole('button', { name: settingsName, exact: true }).click();
    await page.getByRole('button', { name: 'Apple 접근 권한 연결', exact: true }).click();
    await page.getByRole('button', { name: '+ 연동 추가', exact: true }).click();
    await page.getByLabel('별도 미리알림 목록 1', { exact: true }).selectOption('homework-list');
    await page.getByLabel('연결할 프로젝트 1', { exact: true }).selectOption('__new__');
    await page.getByLabel('새 연결 프로젝트 이름 1', { exact: true }).fill('과제 UI');
    await page.getByRole('button', { name: '저장하고 동기화', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('동기화했어요');
    await page.screenshot({ path: 'test-results/focusdesk-project-reminder-settings.png' });
    const state = await page.evaluate(() => window.focusdesk.command('snapshot'));
    const project = state.projects.find((p) => p.name === '과제 UI');
    expect(project).toBeTruthy();
    expect(state.settings.reminderListId).toBe('test-daily-todo');
    expect(state.settings.reminderLinks).toEqual([
      { listId: 'homework-list', projectId: project.id },
    ]);
    expect(state.tasks.find((t) => t.reminderId === 'homework-1').projectId).toBe(project.id);
    await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click();
    await page.getByRole('button', { name: '과제 UI에 업무 추가', exact: true }).click();
    await page.getByLabel('업무 이름').fill('New mapped task');
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect
      .poll(async () => {
        const s = await page.evaluate(() => window.focusdesk.command('snapshot'));
        return s.tasks.find((t) => t.title === 'New mapped task')?.reminderId;
      })
      .toBeTruthy();
    const after = await page.evaluate(() => window.focusdesk.command('snapshot'));
    expect(after.tasks.find((t) => t.title === 'New mapped task').reminderListId).toBe(
      'homework-list',
    );
  } finally {
    await page.evaluate(() => window.focusdesk.command('settings:update', { appleEnabled: false }));
    await app.evaluate(async ({ app }) => {
      const { createRequire } = process.getBuiltinModule('module');
      const load = createRequire(app.getAppPath() + '/package.json');
      load('./electron/apple.cjs').AppleBridge.prototype.call = globalThis.__originalAppleCall;
      delete globalThis.__originalAppleCall;
    });
  }
});

test('settings imports portable focus records into an existing task and exports without Apple identifiers', async () => {
  const { Store } = require('../electron/store.cjs'),
    { exportRecords } = require('../electron/records.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-transfer-ui-'));
  const input = path.join(dir, 'source.json'),
    output = path.join(dir, 'exported.json');
  const source = new Store(':memory:', { seed: false });
  const project = source.addProject({ name: 'Project Alpha' }),
    task = source.addLocalTask({ projectId: project.id, title: 'Sample task' });
  const start = Date.now() - 3600000;
  source.addSession({
    id: 'portable-ui-session',
    taskId: task.id,
    mode: 'free',
    targetSeconds: 0,
    startedAt: start,
    endedAt: start + 600000,
    seconds: 600,
    segments: [{ start, end: start + 600000 }],
  });
  fs.writeFileSync(input, JSON.stringify(exportRecords(source)));
  source.close();
  testWorkspace(path.join(dir, 'target-data'));
  const transfer = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: path.join(dir, 'target-data') },
  });
  try {
    await transfer.evaluate(
      ({ dialog }, paths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.input] });
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths.output });
      },
      { input, output },
    );
    const win = await transfer.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const before = await win.evaluate(() => window.focusdesk.command('snapshot'));
    const existing = before.tasks.find((t) => t.title === 'Sample task');
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    await win.getByRole('button', { name: '기록 가져오기', exact: true }).click();
    await expect(win.locator('.record-import-preview')).toContainText('추가할 기록 1개');
    await expect(win.getByLabel('Sample task 기록을 연결할 업무', { exact: true })).toHaveValue(
      existing.id,
    );
    await win.screenshot({ path: 'test-results/focusdesk-record-import.png' });
    await win.getByRole('button', { name: '기록 합치기', exact: true }).click();
    await expect(win.locator('.record-transfer [role=status]')).toContainText(
      '집중 기록 1개를 추가했어요',
    );
    const after = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(after.sessions).toHaveLength(1);
    expect(after.sessions[0].taskId).toBe(existing.id);
    expect(after.tasks).toEqual(before.tasks);
    expect(after.settings).toEqual(before.settings);
    await win.getByRole('button', { name: '기록 내보내기', exact: true }).click();
    await expect(win.locator('.record-transfer [role=status]')).toContainText(
      '집중 기록 1개를 내보냈어요',
    );
    const exported = JSON.parse(fs.readFileSync(output, 'utf8'));
    expect(exported.sessions[0].id).toBe('portable-ui-session');
    expect(exported.tasks[0].reminderId).toBeUndefined();
    expect(exported.settings).toBeUndefined();
    await win.getByRole('button', { name: '기록 가져오기', exact: true }).click();
    await expect(win.locator('.record-import-preview')).toContainText('추가할 기록 0개');
    await expect(win.getByRole('button', { name: '기록 합치기', exact: true })).toBeDisabled();
    await win
      .locator('.record-transfer')
      .getByRole('button', { name: '취소', exact: true })
      .click();
    fs.writeFileSync(input, 'not JSON');
    await win.getByRole('button', { name: '기록 가져오기', exact: true }).click();
    await expect(win.locator('.record-transfer [role=status]')).toContainText(
      '기록 파일을 읽을 수 없어요',
    );
    expect((await win.evaluate(() => window.focusdesk.command('snapshot'))).sessions).toHaveLength(
      1,
    );
  } finally {
    await transfer.close();
  }
});

test('manual focus records update daily totals, validate overlaps, cross midnight and persist after restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-manual-'));
  testWorkspace(dir);
  const launch = () =>
    electron.launch({
      args: [path.resolve('.')],
      env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
    });
  let manual = await launch();
  try {
    let win = await manual.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const initial = await win.evaluate(() => window.focusdesk.command('snapshot'));
    const task = initial.tasks.find((task) => task.title === 'Sample task'),
      other = initial.tasks.find((task) => task.title === 'Another task');
    // A session started elsewhere brings its task into view; the record form then follows the
    // task picked afterwards. Picking a completed task leaves the session being timed alone.
    await win.evaluate(
      async (ids) => {
        await window.focusdesk.command('task:complete', { id: ids.task, completed: true });
        await window.focusdesk.command('timer:start', { taskId: ids.other, mode: 'free' });
        await window.focusdesk.command('timer:pause');
      },
      { task: task.id, other: other.id },
    );
    await expect(win.locator('.task-name')).toContainText('Another task');
    await win.locator('.task-tree-row', { hasText: 'Sample task' }).click();
    await expect(win.locator('.task-name')).toContainText('Sample task');
    const before = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(before.timer.taskId).toBe(other.id);
    const past = new Date();
    past.setDate(past.getDate() - 2);
    const key = (date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const date = key(past);
    past.setDate(past.getDate() + 1);
    const next = key(past);
    await win.getByLabel('기록 날짜', { exact: true }).fill(date);
    await win.getByRole('button', { name: '기록 추가', exact: true }).click();
    let form = win.getByRole('dialog', { name: '집중 세션 추가' });
    await expect(form.getByLabel('업무', { exact: true })).toHaveValue(task.id);
    await expect(form.getByLabel('시작 일시')).toHaveValue(`${date}T09:00`);
    await form.getByLabel('종료 일시').fill(`${date}T08:00`);
    await expect(form.getByRole('button', { name: '기록 저장' })).toBeDisabled();
    await expect(form.getByRole('alert')).toContainText('종료 일시는 시작보다 뒤');
    await form.getByLabel('종료 일시').fill(`${date}T10:30`);
    await expect(form.locator('.manual-session-duration')).toContainText('1시간 30분');
    await win.screenshot({ path: 'test-results/focusdesk-manual-session-form.png' });
    await form.getByRole('button', { name: '기록 저장' }).click();
    await expect(form).toHaveCount(0);
    await expect(win.locator('.day-focus')).toHaveText('1시간 30분');
    await expect(win.locator('.day-record')).toHaveCount(1);
    await expect(win.locator('.day-record')).toContainText('직접 추가');
    await expect(win.locator('.day-line')).toContainText('Sample task');
    await expect(win.locator('.day-act:not(.running)')).toHaveCount(1);
    await expect(win.locator('.day-week button[aria-pressed="true"] u')).toHaveCount(1);
    const saved = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(saved.sessions[0].seconds).toBe(5400);
    expect(saved.tasks).toEqual(before.tasks);
    expect(saved.timer.id).toBe(before.timer.id);
    expect(saved.timer.status).toBe('paused');
    await win.getByRole('button', { name: '기록 추가', exact: true }).click();
    form = win.getByRole('dialog', { name: '집중 세션 추가' });
    await form.getByLabel('시작 일시').fill(`${date}T10:00`);
    await form.getByLabel('종료 일시').fill(`${date}T10:15`);
    await form.getByRole('button', { name: '기록 저장' }).click();
    await expect(form.getByRole('alert')).toContainText('기존 집중 기록과 시간이 겹쳐요');
    expect((await win.evaluate(() => window.focusdesk.command('snapshot'))).sessions).toHaveLength(
      1,
    );
    await form.getByLabel('시작 일시').fill(`${date}T23:50`);
    await form.getByLabel('종료 일시').fill(`${next}T00:20`);
    await form.getByRole('button', { name: '기록 저장' }).click();
    await expect(win.locator('.day-focus')).toHaveText('1시간 40분');
    await win.getByLabel('기록 날짜', { exact: true }).fill(next);
    await expect(win.locator('.day-focus')).toHaveText('20분');
    await expect(win.locator('.day-record')).toHaveCount(1);
    await win.getByRole('button', { name: '기록 추가', exact: true }).click();
    form = win.getByRole('dialog', { name: '집중 세션 추가' });
    await form.getByLabel('종료 일시').fill('2099-01-01T12:00');
    await expect(form.getByRole('button', { name: '기록 저장' })).toBeDisabled();
    await form.getByRole('button', { name: '취소', exact: true }).click();
    await manual.close();
    manual = await launch();
    win = await manual.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await win.getByLabel('기록 날짜', { exact: true }).fill(next);
    await expect(win.locator('.day-focus')).toHaveText('20분');
    expect((await win.evaluate(() => window.focusdesk.command('snapshot'))).sessions).toHaveLength(
      2,
    );
    await win.getByRole('button', { name: /집중 세션 삭제$/ }).click();
    await win.getByRole('button', { name: '삭제 확인', exact: true }).click();
    await expect(win.locator('.day-focus')).toHaveText('0분');
    await win.getByLabel('기록 날짜', { exact: true }).fill(date);
    await expect(win.locator('.day-focus')).toHaveText('1시간 30분');
    await win.locator('.day-records').scrollIntoViewIfNeeded();
    await win.screenshot({ path: 'test-results/focusdesk-manual-session-history.png' });
  } finally {
    await manual.close();
  }
});

test('new users set their own name and goal, read the guide, and start with an empty persistent workspace', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-welcome-'));
  const launch = () =>
    electron.launch({
      args: [path.resolve('.')],
      env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
    });
  let welcome = await launch();
  try {
    let win = await welcome.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await welcome.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(1100, 720),
    );
    await expect(win.getByRole('heading', { name: '사용자 명을 입력해주세요' })).toBeVisible();
    const initial = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(initial.projects).toEqual([]);
    expect(initial.tasks).toEqual([]);
    expect(initial.sessions).toEqual([]);
    expect(initial.onboarded).toBe(false);
    await expect(win.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
    await win.getByLabel('사용자 명', { exact: true }).fill(' @새 사용자 ');
    // The field already shows an @ of its own.
    await expect(win.getByLabel('사용자 명', { exact: true })).toHaveValue('새 사용자 ');
    await win.screenshot({ path: 'test-results/archive-onboarding-name.png' });
    await win.getByRole('button', { name: '다음', exact: true }).click();
    await expect(win.getByRole('heading', { name: '어떤 용도로 쓰시나요?' })).toBeVisible();
    await expect(win.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
    await win
      .getByRole('group', { name: '사용 방식' })
      .getByRole('button', { name: /^업무/ })
      .click();
    await win.getByRole('button', { name: '다음', exact: true }).click();
    await expect(win.getByRole('heading', { name: '원하시는 목표가 있나요?' })).toBeVisible();
    await win.getByLabel('목표명').fill('책 한 권 읽기');
    await expect(win.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
    await setDate(win, '목표 날짜', '2030-06-01');
    await win.screenshot({ path: 'test-results/archive-onboarding-goal.png' });
    await win.getByRole('button', { name: '다음', exact: true }).click();
    for (const title of [
      '프로젝트를 만들고, 할 일을 담아요',
      '할 일을 선택하고, 집중을 시작해요',
      lastGuide.title,
    ]) {
      await expect(win.getByRole('heading', { name: title })).toBeVisible();
      const button = win.getByRole('button', {
        name: title === lastGuide.title ? '내 워크스페이스 열기' : '다음',
        exact: true,
      });
      const bounds = await button.boundingBox();
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(await win.evaluate(() => innerHeight));
      if (title === lastGuide.title)
        await win.screenshot({ path: 'test-results/archive-onboarding-guide.png' });
      await button.click();
    }
    // The user's name is the app's: it is shown, and changed, in the menu under the space's name.
    await win.locator('.space-button').click();
    await expect(win.getByRole('menu', { name: '워크스페이스' })).toContainText('@새 사용자');
    await win.keyboard.press('Escape');
    await expect(win.locator('.goal-button')).toContainText('책 한 권 읽기');
    await expect(win.getByRole('button', { name: /첫 프로젝트 만들기/ })).toBeVisible();
    const after = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(after.onboarded).toBe(true);
    expect(after.settings.username).toBe('새 사용자');
    expect(after.settings).toMatchObject({
      useMode: 'work',
      taskSort: 'due',
      queueSort: 'priority',
    });
    expect(after.projects).toEqual([]);
    expect(after.tasks).toEqual([]);
    expect(after.settings.appleEnabled).toBe(false);
    await win.getByRole('button', { name: '사용 안내', exact: true }).click();
    const guide = win.getByRole('dialog', { name: '사용 안내' });
    await guide.getByRole('button', { name: lastGuide.tab, exact: true }).click();
    await expect(guide).toContainText(lastGuide.text);
    await expect(guide).toContainText('집중 기록 옮기기');
    await guide.getByRole('button', { name: '닫기' }).click();
    await win.locator('.space-button').click();
    await win.getByRole('menuitem', { name: '사용자 명 수정' }).click();
    await win.getByLabel('사용자 명', { exact: true }).fill('새 이름');
    await win.getByRole('button', { name: '저장', exact: true }).click();
    await expect
      .poll(async () => (await win.evaluate(() => window.focusdesk.command('snapshot'))).settings)
      .toMatchObject({ username: '새 이름' });
    await welcome.close();
    welcome = await launch();
    win = await welcome.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await win.locator('.space-button').click();
    await expect(win.getByRole('menu', { name: '워크스페이스' })).toContainText('@새 이름');
    await win.keyboard.press('Escape');
    await expect(win.locator('.goal-button')).toContainText('책 한 권 읽기');
    await expect(win.locator('.onboarding-shell')).toHaveCount(0);
    await win.getByRole('button', { name: /첫 프로젝트 만들기/ }).click();
    await win.getByLabel('프로젝트 이름').fill('My first project');
    await win.getByRole('button', { name: '저장', exact: true }).click();
    await expect(win.locator('.project-tree')).toContainText('My first project');
    await win.screenshot({ path: 'test-results/archive-new-workspace.png' });
  } finally {
    await welcome.close();
  }
});

test('goal setup can be skipped and unfinished onboarding can be resumed without sample records', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-skip-'));
  const launch = () =>
    electron.launch({
      args: [path.resolve('.')],
      env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
    });
  let welcome = await launch();
  try {
    let win = await welcome.firstWindow();
    await win.getByLabel('사용자 명', { exact: true }).fill('Reader');
    await win.getByRole('button', { name: '다음', exact: true }).click();
    await welcome.close();
    welcome = await launch();
    win = await welcome.firstWindow();
    await expect(win.getByRole('heading', { name: '사용자 명을 입력해주세요' })).toBeVisible();
    await win.getByLabel('사용자 명', { exact: true }).fill('Reader');
    await win.getByRole('button', { name: '다음', exact: true }).click();
    await win
      .getByRole('group', { name: '사용 방식' })
      .getByRole('button', { name: /^공부/ })
      .click();
    await win.getByRole('button', { name: '다음', exact: true }).click();
    await win.getByLabel('목표명').fill('Discard this draft');
    await win.getByRole('button', { name: '나중에 설정', exact: true }).click();
    await win.getByRole('button', { name: '이전', exact: true }).click();
    await expect(win.getByLabel('목표명')).toHaveValue('');
    await win.getByRole('button', { name: '나중에 설정', exact: true }).click();
    await win.getByRole('button', { name: '다음', exact: true }).click();
    await win.getByRole('button', { name: '다음', exact: true }).click();
    await win.getByRole('button', { name: '내 워크스페이스 열기', exact: true }).click();
    await expect(win.locator('.goal-button')).toHaveText('목표 설정');
    const state = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(state.settings.username).toBe('Reader');
    expect(state.settings).toMatchObject({
      useMode: 'study',
      taskSort: 'recent',
      queueSort: 'added',
    });
    expect(state.settings.goalName).toBe('');
    expect(state.settings.goalDate).toBe('');
    expect(state.projects).toEqual([]);
  } finally {
    await welcome.close();
  }
});

test('packaged macOS ZIP preserves signatures and Calendar entitlements and launches its native bridge', async () => {
  const { execFileSync } = require('node:child_process');
  const archive = path.resolve(
    `release/${brand.program}-v${require('../package.json').version}-mac-arm64.zip`,
  );
  test.skip(!fs.existsSync(archive), 'Package first to verify the transfer archive');
  const extracted = fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-extracted-'));
  execFileSync('/usr/bin/ditto', ['-x', '-k', archive, extracted]);
  const bundle = path.join(extracted, `${brand.program}.app`);
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  const bridge = path.join(bundle, 'Contents/Resources/app/native/build/FocusdeskBridge');
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', bridge]);
  for (const target of [bundle, bridge]) {
    const entitlements = execFileSync(
      '/usr/bin/codesign',
      ['--display', '--entitlements', '-', '--xml', target],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    expect(entitlements).toMatch(
      /<key>com\.apple\.security\.personal-information\.calendars<\/key>\s*<true\s*\/>/,
    );
  }
  const info = JSON.parse(
    execFileSync(
      '/usr/bin/plutil',
      ['-convert', 'json', '-o', '-', path.join(bundle, 'Contents/Info.plist')],
      { encoding: 'utf8' },
    ),
  );
  expect(info.CFBundleIdentifier).toBe(brand.bundleId);
  expect(info.LSMinimumSystemVersion).toBe('14.0');
  expect(info.NSCalendarsFullAccessUsageDescription).toBeTruthy();
  const runtime = path.join(bundle, 'Contents/Resources/app');
  expect(fs.readdirSync(runtime).sort()).toEqual(['dist', 'electron', 'native', 'package.json']);
  expect(fs.existsSync(path.join(runtime, 'electron/store.cjs'))).toBe(true);
  expect(info.NSRemindersFullAccessUsageDescription).toBeTruthy();
  // An unsupported command returns an error without requesting permissions or reading records.
  const response = JSON.parse(
    execFileSync(bridge, ['test-unsupported-command'], {
      input: '{}',
      encoding: 'utf8',
      timeout: 10000,
    }),
  );
  expect(typeof response.error).toBe('string');
  const executable = path.join(bundle, 'Contents/MacOS/archive');
  const packed = await electron.launch({
    executablePath: executable,
    args: [],
    env: {
      ...process.env,
      FOCUSDESK_TEST: '1',
      FOCUSDESK_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-packaged-')),
    },
  });
  try {
    expect(await packed.evaluate(({ app }) => app.getName())).toBe(brand.name);
    expect(await packed.evaluate(({ app }) => app.getVersion())).toBe(
      require('../package.json').version,
    );
    const win = await packed.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await expect(win.getByRole('heading', { name: '사용자 명을 입력해주세요' })).toBeVisible();
    const state = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(state.apple.available).toBe(true);
    expect(state.sessions).toEqual([]);
    expect(state.projects).toEqual([]);
    expect(state.tasks).toEqual([]);
    expect(state.onboarded).toBe(false);
    expect(state.settings.appleEnabled).toBe(false);
    await expect(win.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
    await win.screenshot({ path: 'test-results/archive-packaged-welcome.png' });
  } finally {
    await packed.close();
  }
});

test('study options, timer extras, the day queue, session edits, statistics and exports work together', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-study-')),
    exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-export-'));
  testWorkspace(dir);
  // One finished 20-minute record, aligned to the minute, for the edit form and the statistics.
  const seededEnd = Math.floor((Date.now() - 600000) / 60000) * 60000;
  {
    const store = new Store(path.join(dir, 'focusdesk.sqlite'));
    const task = store.tasks().find((item) => item.title === 'Sample task');
    store.addManualSession({ taskId: task.id, startedAt: seededEnd - 1200000, endedAt: seededEnd });
    store.close();
  }
  const desktop = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await desktop.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    await expect(win.getByRole('heading', { name: /^\d+월 \d+일/ })).toBeVisible();
    const snapshot = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    let state = await snapshot();
    expect(state.settings).toMatchObject({
      studyStyle: '',
      defaultMode: 'pomo',
      defaultMinutes: 30,
      breakMode: 'off',
      overtime: false,
      dailyGoalType: 'none',
      clockDisplay: 'default',
      idleMinutes: 0,
      dayStartHour: 0,
    });
    expect(state.rest).toBeNull();
    expect(state.pendingRest).toBeNull();
    expect(state.shortcuts.toggle).toContain('Shift+P');
    await expect(win.getByRole('region', { name: '오늘 계획' })).toHaveCount(0);

    // A preset fills the options below it, and each of them can still be changed.
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    const settings = win.getByRole('dialog', { name: settingsName });
    await settings.getByRole('button', { name: /^뽀모도로형/ }).click();
    await expect(settings.getByRole('button', { name: /^뽀모도로형/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(settings.getByLabel('기본 뽀모도로 길이')).toHaveValue('25');
    const rest = settings.getByLabel('휴식 길이', { exact: true });
    await expect(rest).toHaveValue('5');
    await rest.fill('7');
    await rest.press('Enter');
    const length = settings.getByLabel('기본 뽀모도로 길이');
    await length.fill('999');
    await length.press('Enter');
    await expect(length).toHaveValue('25');
    await settings.getByLabel('시계 표시').selectOption('elapsed');
    await expect
      .poll(async () => (await snapshot()).settings)
      .toMatchObject({
        studyStyle: 'pomodoro',
        defaultMinutes: 25,
        breakMode: 'fixed',
        breakMinutes: 7,
        longBreakEvery: 4,
        dailyGoalType: 'sessions',
        dailyGoalTarget: 8,
        clockDisplay: 'elapsed',
      });
    await settings.getByRole('button', { name: '닫기' }).click();

    // The start form follows the default length, the clock counts up, and a running pomodoro can grow.
    await win.locator('.task-tree-row', { hasText: 'Sample task' }).click();
    const panel = win.getByRole('region', { name: '선택한 업무' }),
      bar = win.getByRole('region', { name: '집중 타이머' });
    await expect(bar.getByLabel('집중 시간 (분)')).toHaveValue('25');
    await expect(bar.locator('.timer-digits')).toHaveText('00:00');
    await expect(bar.getByRole('button', { name: '5분 연장' })).toHaveCount(0);
    await bar.getByRole('button', { name: '시작', exact: true }).click();
    await expect.poll(() => bar.locator('.timer-digits').innerText()).not.toBe('00:00');
    await bar.getByRole('button', { name: '5분 연장' }).click();
    await expect(bar.getByLabel('집중 시간 (분)')).toHaveValue('30');
    expect((await snapshot()).timer.targetSeconds).toBe(1800);

    // Progress, review count, the stuck flag and the day's queue belong to the task.
    await panel.getByRole('button', { name: '분량 정하기' }).click();
    await panel.getByLabel('전체 분량').fill('40');
    await panel.getByLabel('전체 분량').press('Enter');
    await panel.getByRole('button', { name: '분량 하나 늘리기' }).click();
    await panel.getByRole('button', { name: '분량 하나 늘리기' }).click();
    await panel.getByRole('button', { name: '회독 하나 늘리기' }).click();
    await panel.getByRole('button', { name: '막힘' }).click();
    await panel.getByRole('button', { name: '오늘 큐에' }).click();
    await expect(panel.getByRole('button', { name: '큐에서 빼기' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const plan = win.getByRole('region', { name: '오늘 계획' });
    await expect(plan).toContainText('하루 목표');
    await expect(plan).toContainText('오늘 큐');
    await expect(plan.locator('.queue-row')).toContainText('Sample task');
    await expect(plan.locator('.queue-row')).toContainText('2/40 · 1회독 · 막힘');
    await expect(plan.getByRole('button', { name: '다음 업무 시작' })).toHaveCount(0);
    await bar.getByRole('button', { name: '세션 종료' }).click();
    await expect(plan.getByRole('button', { name: '다음 업무 시작' })).toBeVisible();
    state = await snapshot();
    expect(state.timer).toBeNull();
    expect(state.rest).toBeNull();
    expect(state.tasks.find((task) => task.title === 'Sample task')).toMatchObject({
      progressDone: 2,
      progressTotal: 40,
      reviewCount: 1,
      stuck: true,
    });

    // Correcting a finished record keeps its task and replaces its times.
    if (new Date(seededEnd).getDate() !== new Date().getDate())
      await win.getByRole('button', { name: '이전 날' }).click();
    await win
      .locator('.day-record', { hasText: '직접 추가' })
      .getByRole('button', { name: /집중 세션 수정$/ })
      .click();
    const edit = win.getByRole('dialog', { name: '집중 세션 수정' });
    await expect(edit.getByLabel('업무', { exact: true })).toBeDisabled();
    await expect(edit.locator('.manual-session-duration strong')).toHaveText('20분');
    const local = (date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    await edit.getByLabel('종료 일시').fill(local(new Date(seededEnd - 300000)));
    await expect(edit.locator('.manual-session-duration strong')).toHaveText('15분');
    await edit.getByRole('button', { name: '기록 저장' }).click();
    await expect(win.locator('.toast')).toContainText('집중 기록을 수정했어요.');
    state = await snapshot();
    expect(state.sessions).toHaveLength(2);
    expect(state.sessions.find((session) => session.mode === 'manual')).toMatchObject({
      startedAt: seededEnd - 1200000,
      endedAt: seededEnd - 300000,
      seconds: 900,
    });

    // Statistics are for reading; exports are for other programs.
    await win.getByRole('button', { name: '통계', exact: true }).click();
    await expect(win.getByRole('heading', { name: '통계', exact: true })).toBeVisible();
    const numbers = win.getByRole('region', { name: '기간 요약' });
    await expect(numbers).toContainText('총 집중15분');
    await expect(numbers).toContainText('세션2개');
    await expect(win.getByRole('region', { name: '프로젝트별' })).toContainText('Project Alpha');
    await expect(win.getByRole('region', { name: '태그별' })).toContainText('#과제');
    await expect(win.getByRole('region', { name: '한 줄 요약' })).toContainText(
      '집중이 가장 많았던 시간대',
    );
    await expect(win.locator('.stats-heat i[data-level="4"]').first()).toBeVisible();
    await expect(win.locator('.stats-grid i[data-level="4"]')).toHaveCount(1);
    await win.getByRole('button', { name: '12주', exact: true }).click();
    await expect(win.getByRole('button', { name: '12주', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(win.getByRole('region', { name: '기간별 집중 시간' })).toContainText(
      '주별 집중 시간',
    );
    await expect(win.locator('.stats-bars>div')).toHaveCount(12);
    await win.screenshot({ path: 'test-results/archive-stats.png' });
    await win.getByRole('button', { name: 'AI용 요약 복사' }).click();
    await expect(win.locator('.toast')).toContainText('AI용 요약을 복사했어요.');
    const copied = await desktop.evaluate(({ clipboard }) => clipboard.readText());
    expect(copied).toContain('# 공부 기록 요약');
    expect(copied).toContain('Sample task (Project Alpha)');
    expect(copied).toContain('분량 2/40, 1회독, 막힘');
    await win.evaluate(
      (folder) => window.focusdesk.command('settings:update', { autoExportDir: folder }),
      exportDir,
    );
    await expect(win.locator('.stats-auto')).toContainText(exportDir);
    await expect
      .poll(() => fs.readdirSync(exportDir).sort(), { timeout: 15000 })
      .toEqual([
        `${brand.file}-export-README.md`,
        `${brand.file}-sessions.csv`,
        `${brand.file}-summary.json`,
        `${brand.file}-summary.md`,
      ]);
    expect(
      fs
        .readFileSync(path.join(exportDir, `${brand.file}-sessions.csv`), 'utf8')
        .trim()
        .split('\r\n'),
    ).toHaveLength(3);
    const summary = JSON.parse(
      fs.readFileSync(path.join(exportDir, `${brand.file}-summary.json`), 'utf8'),
    );
    expect(summary.format).toBe('archive-study-summary');
    expect(summary.last7Days.sessionCount).toBe(2);
    expect(summary.tasks.find((task) => task.title === 'Sample task')).toMatchObject({
      progress: '2/40',
      reviewCount: 1,
      stuck: true,
    });

    // Not everything gets done: importance, steps and postponing say what matters and what moves.
    await win.locator('.main-nav button').first().click();
    await win.locator('.day-head').getByRole('button', { name: '오늘', exact: true }).click();
    await panel
      .getByRole('group', { name: '중요도' })
      .getByRole('button', { name: '꼭', exact: true })
      .click();
    await expect(plan.locator('.queue-heading')).toContainText('꼭 0/1 · 전체 0/1');
    await expect(plan.locator('.queue-row .priority')).toHaveText('꼭');
    await panel.getByRole('button', { name: '단계 나누기' }).click();
    const step = panel.getByLabel('단계 추가');
    await step.fill('개념 정리');
    await step.press('Enter');
    await step.fill('문제 풀이');
    await step.press('Enter');
    await panel.getByRole('checkbox', { name: '개념 정리 완료' }).click();
    await expect(plan.locator('.queue-row')).toContainText('단계 1/2');
    await plan.getByRole('button', { name: 'Sample task 내일로 미루기' }).click();
    await expect(plan.locator('.queue-row')).toHaveCount(0);
    state = await snapshot();
    const moved = state.tasks.find((task) => task.title === 'Sample task');
    expect(moved).toMatchObject({ priority: 2, postponed: 1 });
    expect(moved.steps.map((item) => [item.title, item.done])).toEqual([
      ['개념 정리', true],
      ['문제 풀이', false],
    ]);
    await win.getByRole('button', { name: '다음 날' }).click();
    await expect(plan.locator('.queue-row')).toContainText('1번 미룸');
    await expect(plan.getByRole('button', { name: 'Sample task 내일로 미루기' })).toHaveCount(0);
    await win.getByRole('button', { name: /모든 업무/ }).click();
    await win.getByLabel('업무 정렬').selectOption('priority');
    await expect(
      win.locator('.task-card', { hasText: 'Sample task' }).locator('.priority'),
    ).toHaveText('꼭');
    await expect.poll(async () => (await snapshot()).settings.taskSort).toBe('priority');

    // Work mode drops the study-only counters, and importance can be set while writing a task.
    await expect(panel.getByRole('button', { name: '회독 하나 늘리기' })).toBeVisible();
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    await expect(settings.getByRole('heading', { name: '공부 방식' })).toBeVisible();
    await settings
      .getByRole('group', { name: '사용 방식' })
      .getByRole('button', { name: '업무', exact: true })
      .click();
    await expect(settings.getByRole('heading', { name: '작업 방식' })).toBeVisible();
    await expect
      .poll(async () => (await snapshot()).settings)
      .toMatchObject({ useMode: 'work', taskSort: 'due', queueSort: 'priority' });
    await settings.getByRole('button', { name: '닫기' }).click();
    await expect(panel.getByRole('button', { name: '회독 하나 늘리기' })).toHaveCount(0);
    await expect(panel.getByLabel('전체 분량')).toHaveCount(0);
    await expect(panel.getByRole('group', { name: '중요도' })).toBeVisible();
    await win.getByRole('button', { name: '새 업무', exact: true }).click();
    const writing = win.getByRole('dialog', { name: '새로운 업무' });
    await writing.getByLabel('업무 이름').fill('Urgent report');
    await writing
      .getByRole('group', { name: '중요도' })
      .getByRole('button', { name: '꼭', exact: true })
      .click();
    await writing.getByRole('button', { name: '저장', exact: true }).click();
    await expect
      .poll(
        async () =>
          (await snapshot()).tasks.find((task) => task.title === 'Urgent report')?.priority,
      )
      .toBe(2);
    await expect(
      win.locator('.task-card', { hasText: 'Urgent report' }).locator('.priority'),
    ).toHaveText('꼭');

    // A time plan reserves a slot on the timeline without counting as focus time.
    if (!isMac) {
      await win.locator('.main-nav button').first().click();
      await win.locator('.day-head').getByRole('button', { name: '오늘', exact: true }).click();
      await expect(win.locator('.day-item.plan')).toHaveCount(0);
      await panel.getByRole('button', { name: '시간 계획 추가' }).click();
      const planning = win.getByRole('dialog', { name: '시간 계획 추가' });
      await expect(planning.getByLabel('계획할 업무').locator('option:checked')).toHaveText(
        'Urgent report',
      );
      await planning.getByLabel('계획 길이').selectOption('90');
      await planning.getByRole('button', { name: '계획 저장' }).click();
      await expect(win.locator('.toast')).toContainText('시간 계획을 추가했어요.');
      const slot = win.locator('.day-item.plan');
      await expect(slot).toHaveCount(1);
      await expect(slot).toContainText('Urgent report');
      state = await snapshot();
      expect(state.plans).toHaveLength(1);
      expect(state.plans[0].endAt - state.plans[0].startAt).toBe(90 * 60000);
      expect(state.sessions).toHaveLength(2);
      // Choosing the plan on the timeline opens its task, and the plan is opened from there.
      await slot.locator('.day-open').click();
      await panel.getByRole('button', { name: /계획 열기$/ }).click();
      const detail = win.getByRole('dialog', { name: '시간 계획', exact: true });
      await expect(detail).toContainText('Urgent report');
      await detail.getByRole('button', { name: '계획 삭제' }).click();
      await expect(win.locator('.day-item.plan')).toHaveCount(0);
      expect((await snapshot()).plans).toEqual([]);
    }
    expect(errors).toEqual([]);
  } finally {
    await desktop.close();
  }
});

test('a narrow window folds up: the project list becomes a drawer, then workspace and timer take turns', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-narrow-'));
  testWorkspace(dir);
  const narrow = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await narrow.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const resize = (width, height) =>
      narrow.evaluate(
        ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),
        [width, height],
      );
    const size = () => win.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    // Nothing may be pushed out sideways, in the page or in any of its scrolling parts.
    const fits = () =>
      win.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(
            '.titlebar, .main-content, .insights, .day-scroll, .timer-bar',
          ),
        ].every((element) => element.scrollWidth <= element.clientWidth + 1),
      );
    const drawer = win.getByRole('button', { name: '프로젝트 목록', exact: true }),
      dayHeading = win.getByRole('heading', { name: /^\d+월 \d+일/ });
    // At the original's smallest size nothing changes: three columns and no drawer button.
    await resize(1000, 720);
    await expect.poll(async () => (await size()).width).toBe(1000);
    await expect(win.locator('.sidebar')).toBeVisible();
    await expect(drawer).toBeHidden();
    // Under 1000px wide the project list is a drawer; the workspace and the timer stay side by side.
    await resize(900, 640);
    await expect.poll(async () => (await size()).width).toBeLessThan(1000);
    await expect(win.locator('.sidebar')).toBeHidden();
    await drawer.click();
    await expect(win.locator('.sidebar')).toBeVisible();
    await win.locator('.task-tree-row', { hasText: 'Sample task' }).click();
    await expect(win.locator('.sidebar')).toBeHidden();
    const panel = win.getByRole('region', { name: '선택한 업무' }),
      bar = win.getByRole('region', { name: '집중 타이머' });
    await expect(panel).toBeVisible();
    await expect(dayHeading).toBeVisible();
    expect(await fits()).toBe(true);
    // Under 720px they take turns, switched from the bar at the bottom. A chosen task shows its timer.
    await resize(380, 560);
    await expect.poll(async () => (await size()).width).toBeLessThan(420);
    const small = await size();
    await expect(panel).toBeVisible();
    await expect(win.locator('.main-content')).toBeHidden();
    const start = await bar.getByRole('button', { name: '시작', exact: true }).boundingBox();
    expect(start.x).toBeGreaterThanOrEqual(0);
    expect(start.x + start.width).toBeLessThanOrEqual(small.width);
    // The strip keeps the list's button, clear of the window controls; the timer's own stay in the bar.
    const strip = await win
      .locator('.titlebar')
      .getByRole('button', { name: '프로젝트 목록', exact: true })
      .boundingBox();
    expect(strip.x).toBeGreaterThanOrEqual(0);
    expect(strip.x + strip.width).toBeLessThanOrEqual(small.width - (isMac ? 0 : 138));
    const mini = await bar.getByRole('button', { name: '미니 타이머', exact: true }).boundingBox();
    expect(mini.x).toBeGreaterThanOrEqual(0);
    expect(mini.x + mini.width).toBeLessThanOrEqual(small.width);
    // The goal is in the drawer, under the user's name.
    await drawer.click();
    await expect(win.getByRole('button', { name: '목표 수정', exact: true })).toBeInViewport();
    await win.keyboard.press('Escape');
    expect(await fits()).toBe(true);
    const turns = win.getByRole('navigation', { name: '화면 전환' });
    await expect(turns.getByRole('button', { name: '업무', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // The other button is named after the screen it brings back: today's day is 오늘.
    const screen = turns.getByRole('button').first();
    await expect(screen).toHaveText('오늘');
    await screen.click();
    await expect(dayHeading).toBeVisible();
    await expect(panel).toBeHidden();
    await expect(screen).toHaveAttribute('aria-pressed', 'true');
    // The screens are chosen in the drawer, which goes away once one is picked.
    for (const [name, shown] of [
      [/^모든 업무/, '모든 업무'],
      ['달력', '달력'],
      ['통계', '통계'],
      ['아카이브', '아카이브'],
      ['오늘', '오늘'],
    ]) {
      await drawer.click();
      await win.locator('.main-nav').getByRole('button', { name, exact: true }).click();
      await expect(win.locator('.sidebar')).toBeHidden();
      await expect(screen).toHaveText(shown);
      expect(await fits()).toBe(true);
    }
    await expect(turns).not.toContainText('작업공간');
    // Another day is not today: the button says which day, as the day's own heading does.
    await win.getByRole('button', { name: '이전 날', exact: true }).click();
    const other = (await dayHeading.textContent()).match(/^\d+월 \d+일/)[0];
    await expect(screen).toHaveText(other);
    await turns.getByRole('button', { name: '업무', exact: true }).click();
    await expect(screen).toHaveText(other);
    await screen.click();
    await win.locator('.day-move').getByRole('button', { name: '오늘', exact: true }).click();
    await expect(screen).toHaveText('오늘');
    // From the timer's turn, choosing a screen brings the workspace back.
    await turns.getByRole('button', { name: '업무', exact: true }).click();
    await expect(panel).toBeVisible();
    await drawer.click();
    await win.locator('.main-nav').getByRole('button', { name: '달력', exact: true }).click();
    await expect(win.getByRole('region', { name: '달력' })).toBeVisible();
    await expect(panel).toBeHidden();
    await drawer.click();
    await win.locator('.main-nav').getByRole('button', { name: '오늘', exact: true }).click();
    // Dialogs stay inside the window too.
    await drawer.click();
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    await expect(win.locator('.sidebar')).toBeHidden();
    const box = await win.getByRole('dialog', { name: settingsName }).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(small.width);
    expect(box.y + box.height).toBeLessThanOrEqual(small.height);
    await win.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
    await turns.getByRole('button', { name: '업무', exact: true }).click();
    await expect(panel).toBeVisible();
    await expect(win.locator('.main-content')).toBeHidden();
    await win.screenshot({ path: 'test-results/archive-narrow.png' });
  } finally {
    await narrow.close();
  }
});

test('lists and forms: periods, steps written like a document, drafts, menus, shortcuts and hand-made order', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-comfort-'));
  testWorkspace(dir);
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    const snapshot = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    const resize = (width, height) =>
      launched.evaluate(
        ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),
        [width, height],
      );
    const mod = isMac ? 'Meta' : 'Control';
    await resize(1280, 800);
    await expect.poll(() => win.evaluate(() => innerWidth)).toBeGreaterThan(1100);
    const sidebar = win.locator('.sidebar'),
      row = sidebar.locator('.task-tree-row', { hasText: 'Sample task' });

    // A right-click on a task in the project list offers what the main screen does.
    await row.click({ button: 'right' });
    await win
      .getByRole('menu', { name: 'Sample task' })
      .getByRole('menuitem', { name: '수정' })
      .click();
    const editing = win.getByRole('dialog', { name: '업무 수정' });
    await expect(editing).toBeVisible();

    // The deadline is the original's own date field. A task that runs over several days has a
    // first day too, in a field of the same kind under it.
    const due = editing.getByLabel(/^마감일/),
      start = editing.getByLabel(/^시작일/);
    await expect(due).toHaveValue('2030-06-15');
    await expect(due).toHaveAttribute('type', 'date');
    await expect(start).toHaveAttribute('type', 'date');
    await expect(start).toHaveValue('');
    await start.fill('2030-06-03');
    await due.fill('2030-06-05');
    await expect(editing.getByRole('button', { name: /^기간/ })).toHaveCount(0);

    // Steps are typed like lines: Enter ends one, Shift+Enter breaks the line inside it.
    await editing.getByLabel('단계 추가').click();
    await win.keyboard.type('1단계 개념');
    await win.keyboard.press('Enter');
    await win.keyboard.type('2단계 문제');
    await win.keyboard.press('Shift+Enter');
    await win.keyboard.type('홀수 번만');
    await win.keyboard.press('Enter');
    await win.keyboard.type('3단계 오답');
    await expect(editing.getByLabel('단계 2')).toHaveValue('2단계 문제\n홀수 번만');
    // A step already written is reworded in place.
    await editing.getByLabel('단계 1').click();
    await win.keyboard.press('End');
    await win.keyboard.type(' 읽기');
    // Enter inside a step splits it; Backspace at the start joins it to the one above again.
    await editing.getByLabel('단계 3').click();
    await win.keyboard.press('Home');
    for (let count = 0; count < 3; count++) await win.keyboard.press('ArrowRight');
    await win.keyboard.press('Enter');
    await expect(editing.getByLabel('단계 3')).toHaveValue('3단계');
    await expect(editing.getByLabel('단계 4')).toBeFocused();
    await win.keyboard.press('Backspace');
    await expect(editing.getByLabel('단계 3')).toHaveValue('3단계 오답');
    await expect(editing.getByLabel('단계 3')).toBeFocused();

    // A click beside the window closes it, as in the original. What was typed is kept, and the
    // app says so.
    await win.mouse.click(8, 400);
    await expect(editing).toBeHidden();
    await expect(win.locator('.toast')).toContainText('보관해 뒀어요');
    let state = await snapshot();
    expect(state.tasks.find((task) => task.title === 'Sample task').steps).toEqual([]);
    await row.click({ button: 'right' });
    await win.getByRole('menuitem', { name: '수정' }).click();
    await expect(editing.getByRole('status')).toContainText('불러왔어요');
    // Enter must not land on the button that throws the draft away.
    await expect(editing.getByLabel('업무 이름')).toBeFocused();
    await expect(editing.getByLabel('단계 1')).toHaveValue('1단계 개념 읽기');
    await expect(start).toHaveValue('2030-06-03');
    await expect(due).toHaveValue('2030-06-05');
    await editing.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editing).toBeHidden();
    state = await snapshot();
    let sample = state.tasks.find((task) => task.title === 'Sample task');
    expect([sample.startDate, sample.dueDate]).toEqual(['2030-06-03', '2030-06-05']);
    expect(sample.steps.map((step) => step.title)).toEqual([
      '1단계 개념 읽기',
      '2단계 문제\n홀수 번만',
      '3단계 오답',
    ]);
    // A task whose first day is still ahead says so in the list. The saved draft is gone.
    await expect(row).toContainText('06.03부터');
    const panel = win.getByRole('region', { name: '선택한 업무' }),
      bar = win.getByRole('region', { name: '집중 타이머' });
    await expect(panel.locator('.task-period')).toContainText('06.03–06.05');
    await panel.getByRole('button', { name: '선택한 업무 수정' }).click();
    await expect(editing.getByRole('status')).toHaveCount(0);
    await editing.getByRole('button', { name: '취소' }).click();

    // Steps are reworded in the panel too, and a tick is not lost by it.
    await panel.getByRole('checkbox', { name: '1단계 개념 읽기 완료' }).click();
    await panel.getByLabel('단계 3').click();
    await win.keyboard.press('End');
    await win.keyboard.type(' 노트');
    await win.keyboard.press('Enter');
    await win.keyboard.type('4단계 복습');
    await panel
      .getByLabel('업무 진행')
      .click({ position: { x: 5, y: 5 } })
      .catch(() => {});
    await expect
      .poll(async () =>
        (await snapshot()).tasks
          .find((task) => task.title === 'Sample task')
          .steps.map((step) => [step.title.split('\n')[0], step.done]),
      )
      .toEqual([
        ['1단계 개념 읽기', true],
        ['2단계 문제', false],
        ['3단계 오답 노트', false],
        ['4단계 복습', false],
      ]);

    // Saying which step a session is for is optional. Once chosen it is kept with the record.
    const choice = panel.getByLabel('지금 할 단계');
    await expect(choice).toHaveValue('');
    await choice.selectOption({ label: '2단계 문제' });
    await bar.getByRole('button', { name: '자율 측정' }).click();
    await bar.getByRole('button', { name: '시작', exact: true }).click();
    await expect(panel.locator('.step-row.current')).toContainText('지금');
    await win.waitForTimeout(1300);
    // Ticking that step off lines up the next one; the running session was still spent on this one.
    await panel.getByRole('checkbox', { name: /^2단계 문제/ }).click();
    await bar.getByRole('button', { name: '세션 종료' }).click();
    await expect(win.locator('.day-record').first()).toContainText('자율 측정 · 2단계 문제');
    state = await snapshot();
    sample = state.tasks.find((task) => task.title === 'Sample task');
    expect(state.sessions[0].stepTitle).toBe('2단계 문제\n홀수 번만');
    expect(sample.activeStep).toBe(sample.steps[2].id);
    await expect(choice).toHaveValue(sample.steps[2].id);

    // Shortcuts: new task, search, the views.
    await win.keyboard.press(`${mod}+n`);
    const creating = win.getByRole('dialog', { name: '새로운 업무' });
    await creating.getByLabel('업무 이름').fill('Second task');
    await creating.getByRole('button', { name: '저장', exact: true }).click();
    await expect(creating).toBeHidden();
    await win.keyboard.press(`${mod}+k`);
    await expect(win.getByLabel('업무 검색')).toBeFocused();
    await win.keyboard.press(`${mod}+2`);
    await expect(win.getByRole('region', { name: '달력' })).toBeVisible();
    await win.keyboard.press(`${mod}+3`);
    await expect(win.getByRole('heading', { name: '모든 업무' })).toBeVisible();
    await win.keyboard.press(`${mod}+1`);
    await expect(win.getByRole('heading', { name: /^\d+월 \d+일/ })).toBeVisible();

    // A new task goes to the end of its project, and nothing moves unless it is moved.
    const alpha = sidebar.locator('.project-group', { hasText: 'Project Alpha' });
    const taskNames = () => alpha.locator('.task-tree-row > span[title]').allInnerTexts();
    const projectNames = () => sidebar.locator('.project-toggle span[title]').allInnerTexts();
    expect(await taskNames()).toEqual(['Sample task', 'Second task']);
    await alpha.locator('.task-tree-row', { hasText: 'Second task' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: '위로 옮기기' }).click();
    await expect.poll(taskNames).toEqual(['Second task', 'Sample task']);
    // Dragging does the same.
    await alpha
      .locator('.task-tree-row', { hasText: 'Sample task' })
      .dragTo(alpha.locator('.task-tree-row', { hasText: 'Second task' }), {
        targetPosition: { x: 60, y: 4 },
      });
    await expect.poll(taskNames).toEqual(['Sample task', 'Second task']);
    expect(await projectNames()).toEqual(['Project Alpha', 'Project Beta', 'Project Gamma']);
    await sidebar
      .locator('.project-row', { hasText: 'Project Gamma' })
      .dragTo(sidebar.locator('.project-row', { hasText: 'Project Alpha' }), {
        targetPosition: { x: 60, y: 4 },
      });
    await expect.poll(projectNames).toEqual(['Project Gamma', 'Project Alpha', 'Project Beta']);
    // An automatic order can be chosen; moving anything by hand turns what is shown into the saved order.
    await sidebar.getByRole('button', { name: '목록 정렬' }).click();
    await win
      .getByRole('menu', { name: '목록 정렬' })
      .getByRole('menuitemradio', { name: '이름순' })
      .first()
      .click();
    await expect.poll(projectNames).toEqual(['Project Alpha', 'Project Beta', 'Project Gamma']);
    await sidebar.locator('.project-row', { hasText: 'Project Beta' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: '위로 옮기기' }).click();
    await expect.poll(projectNames).toEqual(['Project Beta', 'Project Alpha', 'Project Gamma']);
    await expect.poll(async () => (await snapshot()).settings.projectSort).toBe('manual');

    // Ctrl+B puts the list away; resting on its button shows it until the pointer is well clear.
    await win.keyboard.press(`${mod}+b`);
    await expect(sidebar).toBeHidden();
    const toggle = win
      .locator('.titlebar')
      .getByRole('button', { name: '프로젝트 목록', exact: true });
    await toggle.hover();
    await expect(sidebar).toBeVisible();
    await win.mouse.move(900, 500);
    await expect(sidebar).toBeHidden();
    await win.keyboard.press(`${mod}+b`);
    await expect(sidebar).toBeVisible();

    // In a narrow window the same button opens the drawer on hover, and a click keeps it there.
    await resize(900, 640);
    await expect.poll(() => win.evaluate(() => innerWidth)).toBeLessThan(1000);
    await expect(sidebar).toBeHidden();
    await toggle.hover();
    await expect(sidebar).toBeVisible();
    const drawer = await sidebar.boundingBox();
    // Overshooting the edge by a little must not take the list away.
    await win.mouse.move(drawer.x + drawer.width + 40, 300);
    await win.waitForTimeout(700);
    await expect(sidebar).toBeVisible();
    await win.mouse.move(drawer.x + drawer.width + 10, 320);
    await win.mouse.move(drawer.x + drawer.width + 320, 320);
    await expect(sidebar).toBeHidden();
    await toggle.click();
    await win.mouse.move(drawer.x + drawer.width + 320, 320);
    await win.waitForTimeout(700);
    await expect(sidebar).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(sidebar).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
  }
});

test('amounts count in a unit and give way to steps; a project make-up is saved and loaded into another', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-makeup-'));
  testWorkspace(dir);
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    const snapshot = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    await launched.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1280, 800),
    );
    await expect.poll(() => win.evaluate(() => innerWidth)).toBeGreaterThan(1100);
    const sidebar = win.locator('.sidebar'),
      panel = win.getByRole('region', { name: '선택한 업무' }),
      editing = win.getByRole('dialog', { name: '업무 수정' });
    const tasksIn = async (name) => {
      const state = await snapshot(),
        project = state.projects.find((item) => item.name === name);
      return state.tasks
        .filter((task) => task.projectId === project.id)
        .sort((a, b) => a.position - b.position);
    };

    // A task with no amount shows no "0 / 전체": only a way to set one up.
    await sidebar.locator('.task-tree-row', { hasText: 'Sample task' }).click();
    await expect(panel.getByRole('button', { name: '분량 정하기' })).toBeVisible();
    await expect(panel.getByRole('button', { name: '분량 하나 늘리기' })).toHaveCount(0);
    await panel.getByRole('button', { name: '선택한 업무 수정' }).click();
    await expect(editing.getByLabel('끝낸 분량')).toBeDisabled();
    await editing.getByLabel('전체 분량').fill('120');
    await editing.getByLabel('분량 단위').selectOption('문제');
    await editing.getByLabel('끝낸 분량').fill('45');
    await editing.getByRole('button', { name: '저장', exact: true }).click();
    await expect(panel.getByLabel('업무 진행')).toContainText('45/120문제');
    await panel.getByRole('button', { name: '분량 하나 늘리기' }).click();
    await win.getByRole('button', { name: /^모든 업무/ }).click();
    const card = win.locator('.task-card', { hasText: 'Sample task' });
    await expect(card).toContainText('46/120문제');
    // The total and its unit are changed where they are counted, too.
    await panel.getByRole('button', { name: '분량 고치기' }).click();
    await expect(panel.getByLabel('분량 단위')).toHaveValue('문제');
    await panel.getByLabel('전체 분량').fill('130');
    await panel.getByLabel('전체 분량').press('Enter');
    await expect(card).toContainText('46/130문제');
    await win.evaluate(async () => {
      const state = await window.focusdesk.command('snapshot'),
        task = state.tasks.find((item) => item.title === 'Sample task');
      await window.focusdesk.command('task:extras', { id: task.id, progressTotal: 120 });
    });
    await expect(card).toContainText('46/120문제');

    // Once the task has steps, they say how far along it is and the amount steps aside.
    await panel.getByRole('button', { name: '단계 나누기' }).click();
    await expect(panel.getByLabel('단계 추가')).toBeFocused();
    await win.keyboard.type('1장');
    await win.keyboard.press('Enter');
    await win.keyboard.type('2장');
    await win.keyboard.press('Enter');
    await expect(card).toContainText('단계 0/2');
    await expect(panel.getByRole('button', { name: '분량 하나 늘리기' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '분량 정하기' })).toHaveCount(0);
    await panel.getByRole('checkbox', { name: '1장 완료' }).click();
    await expect(card).toContainText('단계 1/2');
    await panel.getByRole('button', { name: '선택한 업무 수정' }).click();
    await expect(editing).toContainText('단계가 있어서 단계 진행으로 보여 줘요');
    await expect(editing.getByLabel('전체 분량')).toHaveCount(0);
    await editing.getByRole('button', { name: '취소' }).click();

    // The project's make-up is saved under a name from its right-click menu.
    const menuOf = async (name, item) => {
      await sidebar.locator('.project-row', { hasText: name }).click({ button: 'right' });
      await win.getByRole('menu', { name }).getByRole('menuitem', { name: item }).click();
    };
    await menuOf('Project Alpha', '구성 저장');
    const saving = win.getByRole('dialog', { name: '구성 저장' });
    await expect(saving.getByLabel('구성 이름')).toHaveValue('Project Alpha');
    await saving.getByLabel('구성 이름').fill('프젝1');
    await saving.getByRole('button', { name: '저장', exact: true }).click();
    await expect(win.locator('.toast')).toContainText('‘프젝1’ 구성을 저장했어요. 업무 1개');

    // A new project can start from it: the same tasks and steps, with nothing done yet.
    await sidebar.getByRole('button', { name: '새 프로젝트', exact: true }).click();
    const creating = win.getByRole('dialog', { name: '새 프로젝트' });
    await creating.getByLabel('프로젝트 이름').fill('프젝2');
    await creating.getByLabel('저장한 구성').selectOption({ label: '프젝1 · 업무 1개' });
    await creating.getByRole('button', { name: '저장', exact: true }).click();
    await expect(win.locator('.toast')).toContainText('업무 1개를 불러왔어요');
    // The task had a deadline when it was saved. The old date is not carried over; instead the
    // app says so at once and takes this round's dates in one place.
    const dating = win.getByRole('dialog', { name: '날짜 정하기' });
    await expect(dating).toContainText('불러온 업무 1개는 저장할 때 날짜가 있었어요');
    await expect(dating.getByRole('button', { name: '날짜 없이 두기' })).toBeVisible();
    await dating.getByLabel('Sample task 마감일').fill('2031-03-05');
    // Closed by a click beside it, the dates typed so far are still there when it is opened again.
    await win.mouse.click(8, 400);
    await expect(dating).toBeHidden();
    await sidebar.locator('.project-row', { hasText: '프젝2' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: '날짜 정하기' }).click();
    await expect(dating.getByLabel('Sample task 마감일')).toHaveValue('2031-03-05');
    await dating.getByRole('button', { name: '저장', exact: true }).click();
    await expect(dating).toBeHidden();
    await expect(win.locator('.toast')).toContainText('날짜를 정했어요');
    expect((await tasksIn('프젝2'))[0]).toMatchObject({ dueDate: '2031-03-05', needsDate: false });
    await win.evaluate(async () => {
      const state = await window.focusdesk.command('snapshot'),
        project = state.projects.find((item) => item.name === '프젝2'),
        task = state.tasks.find((item) => item.projectId === project.id);
      await window.focusdesk.command('task:dates', {
        items: [{ id: task.id, startDate: '', dueDate: '' }],
      });
    });
    const copy = (await tasksIn('프젝2'))[0];
    expect(copy).toMatchObject({
      title: 'Sample task',
      completed: false,
      dueDate: '',
      progressDone: 0,
      progressTotal: 120,
      progressUnit: '문제',
      tags: ['과제'],
    });
    expect(copy.steps.map((step) => [step.title, step.done])).toEqual([
      ['1장', false],
      ['2장', false],
    ]);
    await expect(sidebar.locator('.project-group', { hasText: '프젝2' })).toContainText(
      'Sample task',
    );

    // Loading into a project that already has tasks adds to the end and changes nothing there.
    await menuOf('Project Beta', '구성 불러오기');
    const loading = win.getByRole('dialog', { name: '구성 불러오기' });
    await expect(loading.getByRole('radio')).toBeChecked();
    await loading.getByRole('button', { name: '불러오기' }).click();
    await expect
      .poll(async () => (await tasksIn('Project Beta')).map((task) => task.title))
      .toEqual(['Another task', 'Sample task']);
    // Putting the dates off leaves the task marked, in the list and in the project's menu.
    await dating.getByRole('button', { name: '나중에 정하기' }).click();
    await expect(win.locator('.toast')).toContainText('‘날짜 미정’으로 보여요');
    const beta = sidebar.locator('.project-group', { hasText: 'Project Beta' });
    await expect(beta.locator('.task-tree-row', { hasText: 'Sample task' })).toContainText(
      '날짜 미정',
    );
    await menuOf('Project Beta', '날짜 정하기 (1)');
    await dating.getByRole('button', { name: '날짜 없이 두기' }).click();
    await expect(beta.locator('.task-tree-row', { hasText: 'Sample task' })).not.toContainText(
      '날짜 미정',
    );
    await sidebar.locator('.project-row', { hasText: 'Project Beta' }).click({ button: 'right' });
    await expect(win.getByRole('menuitem', { name: /날짜 정하기/ })).toHaveCount(0);
    await win.keyboard.press('Escape');
    // The original still has its tick and its amount.
    const original = (await tasksIn('Project Alpha'))[0];
    expect([original.progressDone, original.steps[0].done]).toEqual([46, true]);

    // A saved make-up is deleted from the same window, after being asked twice.
    await menuOf('Project Beta', '구성 불러오기');
    await loading.getByRole('button', { name: '프젝1 구성 삭제', exact: true }).click();
    await loading.getByRole('button', { name: '프젝1 구성 삭제 확인' }).click();
    await expect(loading).toContainText('저장한 구성이 없어요');
    expect((await snapshot()).templates).toEqual([]);
    await loading.getByRole('button', { name: '닫기' }).last().click();
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
  }
});

test('the timer heading moves on to another task: same project, another project, search, keys and the shortcut', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-switch-'));
  testWorkspace(dir);
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  const [alpha, beta] = store.projects();
  store.addTask({ projectId: alpha.id, title: 'Alpha notes' });
  store.addTask({
    projectId: alpha.id,
    title: 'Done today',
    completed: true,
    completedAt: Date.now(),
  });
  store.addTask({
    projectId: alpha.id,
    title: 'Done long ago',
    completed: true,
    completedAt: Date.now() - 5 * 86400000,
  });
  store.addTask({ projectId: beta.id, title: 'Beta reading', tags: ['읽기'] });
  store.close();
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    const mod = isMac ? 'Meta' : 'Control';
    const resize = (width, height) =>
      launched.evaluate(
        ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),
        [width, height],
      );
    const size = () => win.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const snapshot = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    const panel = win.getByRole('region', { name: '선택한 업무' }),
      bar = win.getByRole('region', { name: '집중 타이머' });
    const picker = win.getByRole('dialog', { name: '업무 바꾸기' });
    const rows = picker.getByRole('option');
    const titles = () => picker.locator('.picker-row .row-title').allInnerTexts();
    const byTask = win.getByRole('button', { name: /^업무 바꾸기/ });
    const byProject = win.getByRole('button', { name: /^프로젝트 바꾸기/ });
    // Inside the window, whatever its size.
    const inWindow = async () => {
      const box = await picker.boundingBox(),
        area = await size();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(48);
      expect(box.x + box.width).toBeLessThanOrEqual(area.width);
      expect(box.y + box.height).toBeLessThanOrEqual(area.height);
    };
    await resize(1280, 800);
    await expect(win.getByRole('heading', { name: /^\d+월 \d+일/ })).toBeVisible();

    // With no task chosen the shortcut brings the list: the projects first, then one's tasks.
    await win.keyboard.press(`${mod}+p`);
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('combobox', { name: '업무 찾기' })).toBeFocused();
    await expect(picker.getByRole('listbox', { name: '프로젝트' })).toBeVisible();
    expect(await titles()).toEqual(['Project Alpha', 'Project Beta', 'Project Gamma']);
    await expect(rows.filter({ hasText: 'Project Alpha' })).toContainText('2개');
    await expect(rows.filter({ hasText: 'Project Gamma' })).toContainText('0개');
    // The same shortcut puts it away again; so does Escape.
    await win.keyboard.press(`${mod}+p`);
    await expect(picker).toBeHidden();
    await win.keyboard.press(`${mod}+p`);
    await expect(picker).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(picker).toBeHidden();

    // In a one-column window with nothing chosen there is no timer to open it from: the shortcut
    // still brings the list, at the top of the window, and it works by keyboard alone.
    await resize(380, 560);
    await expect.poll(async () => (await size()).width).toBeLessThan(420);
    await expect(panel).toBeHidden();
    await win.keyboard.press(`${mod}+p`);
    await expect(picker).toBeVisible();
    await inWindow();
    await win.keyboard.press('ArrowDown');
    await expect(rows.filter({ hasText: 'Project Beta' })).toHaveAttribute('aria-selected', 'true');
    await win.keyboard.press('ArrowRight');
    await expect(picker.getByRole('listbox', { name: 'Project Beta의 업무' })).toBeVisible();
    expect(await titles()).toEqual(['Another task', 'Beta reading']);
    await expect(rows.filter({ hasText: 'Another task' })).toHaveAttribute('aria-selected', 'true');
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('Enter');
    await expect(picker).toBeHidden();
    await expect(panel).toBeVisible();
    await expect(win.locator('.task-name')).toContainText('Beta reading');
    // Opened from the task's name it is as wide as the panel and stays inside the window.
    await byTask.click();
    await inWindow();
    await expect(rows.filter({ hasText: 'Beta reading' })).toHaveAttribute('aria-current', 'true');
    await win.keyboard.press('Escape');
    await expect(byTask).toBeFocused();
    await resize(1280, 800);
    await expect.poll(async () => (await size()).width).toBeGreaterThan(999);

    // The task's name lists its own project, in the order of the project list: one click to a neighbour.
    await byTask.click();
    expect(await titles()).toEqual(
      await win
        .locator('.project-group', { hasText: 'Project Beta' })
        .locator('.task-tree-row > span[title]')
        .allInnerTexts(),
    );
    await rows.filter({ hasText: 'Another task' }).click();
    await expect(win.locator('.task-name')).toContainText('Another task');
    await expect(win.locator('.task-tree-row.selected')).toContainText('Another task');

    // The task being timed carries the clock in the list, and so does its project.
    await bar.getByRole('button', { name: '자율 측정', exact: true }).click();
    await bar.getByRole('button', { name: '시작', exact: true }).click();
    await expect.poll(async () => (await snapshot()).timer?.status).toBe('running');
    await byTask.click();
    await expect(rows.filter({ hasText: 'Another task' }).locator('.picker-clock')).toBeVisible();
    await win.keyboard.press('Escape');
    await byProject.click();
    await expect(picker.getByRole('listbox', { name: '프로젝트' })).toBeVisible();
    await expect(rows.filter({ hasText: 'Project Beta' }).locator('.picker-clock')).toBeVisible();
    await expect(rows.filter({ hasText: 'Project Beta' })).toHaveAttribute('aria-selected', 'true');
    await rows.filter({ hasText: 'Project Alpha' }).click();
    // Finished today stays, struck through at the bottom; finished on an earlier day is gone.
    expect(await titles()).toEqual(['Sample task', 'Alpha notes', 'Done today']);
    await expect(rows.filter({ hasText: 'Done today' })).toHaveClass(/done/);
    // Moving on to another task works as it does from the project list: the session being timed
    // is saved first.
    await rows.filter({ hasText: 'Alpha notes' }).click();
    await expect(win.locator('.task-name')).toContainText('Alpha notes');
    await expect(win.locator('.toast')).toContainText('이전 업무의 집중 기록을 저장했어요.');
    let state = await snapshot();
    expect(state.timer).toBeNull();
    expect(state.sessions.map((session) => session.taskId)).toEqual([
      state.tasks.find((t) => t.title === 'Another task').id,
    ]);
    // "다른 프로젝트" goes back out, onto the project just left.
    await byProject.click();
    await rows.filter({ hasText: 'Project Beta' }).click();
    await rows.filter({ hasText: '다른 프로젝트' }).click();
    await expect(rows.filter({ hasText: 'Project Beta' })).toHaveAttribute('aria-selected', 'true');
    // A click anywhere else closes it and changes nothing.
    await win.locator('.day-legend').click();
    await expect(picker).toBeHidden();
    await expect(win.locator('.task-name')).toContainText('Alpha notes');

    // The shortcut opens it on the task's own project; typing searches every project by task,
    // tag and project name, and it also unfolds a timer that was put away.
    await panel.getByRole('button', { name: '업무 접기' }).click();
    await expect(panel).toBeHidden();
    await win.keyboard.press(`${mod}+p`);
    await expect(panel).toBeVisible();
    await expect(picker.getByRole('listbox', { name: 'Project Alpha의 업무' })).toBeVisible();
    await expect(rows.filter({ hasText: 'Alpha notes' })).toHaveAttribute('aria-selected', 'true');
    await win.keyboard.type('beta');
    await expect(picker.getByRole('listbox', { name: '찾은 업무' })).toBeVisible();
    expect(await titles()).toEqual(['Another task', 'Beta reading']);
    await win.keyboard.press(`${mod}+a`);
    await win.keyboard.type('읽기');
    expect(await titles()).toEqual(['Beta reading']);
    await win.keyboard.press(`${mod}+a`);
    await win.keyboard.type('nothing like this');
    await expect(picker).toContainText('찾는 업무가 없어요.');
    await win.keyboard.press(`${mod}+a`);
    await win.keyboard.type('task');
    expect(await titles()).toEqual(['Sample task', 'Another task']);
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('Enter');
    await expect(picker).toBeHidden();
    await expect(win.locator('.task-name')).toContainText('Another task');
    await expect(bar.getByRole('button', { name: '시작', exact: true })).toBeVisible();
    // The same shortcut puts the list away.
    await win.keyboard.press(`${mod}+p`);
    await expect(picker).toBeVisible();
    await win.keyboard.press(`${mod}+p`);
    await expect(picker).toBeHidden();

    // "업무 추가" at the end of a project's tasks opens the task window for that project.
    await byProject.click();
    await rows.filter({ hasText: 'Project Gamma' }).click();
    expect(await titles()).toEqual([]);
    await rows.filter({ hasText: '업무 추가' }).click();
    const creating = win.getByRole('dialog', { name: '새로운 업무' });
    await creating.getByLabel('업무 이름').fill('Gamma first');
    await creating.getByRole('button', { name: '저장', exact: true }).click();
    await expect(creating).toBeHidden();
    await expect(win.locator('.task-name')).toContainText('Gamma first');
    state = await snapshot();
    expect(state.tasks.find((t) => t.title === 'Gamma first').projectId).toBe(
      state.projects.find((p) => p.name === 'Project Gamma').id,
    );
    await byTask.click();
    await win.screenshot({ path: 'test-results/archive-switch.png' });
    await win.keyboard.press('Escape');
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
  }
});

test('the mini timer keeps its bar at any size, may hang off the screen, names the project and switches work from its menus', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-mini-'));
  testWorkspace(dir);
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  const alpha = store.projects().find((p) => p.name === 'Project Alpha');
  store.addTask({ projectId: alpha.id, title: 'Alpha & notes' });
  store.addTask({
    projectId: alpha.id,
    title: 'Alpha done',
    completed: true,
    completedAt: Date.now(),
  });
  // The earlier mini timer had another shape; its size must not be carried over to the bar.
  store.setSetting('widgetBounds', { x: 60, y: 80, width: 440, height: 141 });
  store.close();
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    const snapshot = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    const opened = launched.waitForEvent('window');
    await win.getByRole('button', { name: '미니 타이머', exact: true }).click();
    let mini = await opened;
    await mini.waitForLoadState('domcontentloaded');
    mini.on('pageerror', (error) => errors.push(error.message));
    const bounds = () =>
      launched.evaluate(({ BrowserWindow }) => {
        const found = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes('widget'),
        );
        return { ...found.getBounds(), top: found.isAlwaysOnTop() };
      });
    // The bar as it was designed, where the mini timer was last left.
    expect(await bounds()).toMatchObject({ x: 60, y: 80, width: 320, height: 40, top: true });
    const menu = () => mini.evaluate(() => window.focusdesk.command('test:widget-menu'));
    const zoom = () => mini.evaluate(() => Number(document.documentElement.style.zoom));
    const barHeight = async () => (await mini.locator('.mini-timer-bar').boundingBox()).height;
    const resize = (edge, dx, dy) =>
      mini.evaluate(
        (args) =>
          window.focusdesk.command('widget:resize', {
            ...args,
            from: { x: screenX, y: screenY, width: innerWidth, height: innerHeight },
            save: true,
          }),
        { edge, dx, dy },
      );
    await mini.getByRole('button', { name: '위젯 메뉴' }).click();
    const items = await menu();
    expect(items[0]).toBe('메인 앱 열기');
    expect(items).toContain('기본 크기로 되돌리기');
    expect(items.at(-1)).toBe('위젯 숨기기');
    expect(items.some((item) => /테마|강조색/.test(item.label || item))).toBe(false);
    expect(await zoom()).toBe(1);
    expect(await barHeight()).toBe(34);
    // Any edge drags like a window's frame: the right edge makes it longer, not bigger.
    expect(await mini.locator('.mini-edge').count()).toBe(8);
    const right = await mini.locator('.mini-edge.e').boundingBox();
    await mini.mouse.move(right.x + right.width / 2, right.y + right.height / 2);
    await mini.mouse.down();
    await mini.mouse.move(right.x + right.width / 2 + 120, right.y + right.height / 2, {
      steps: 4,
    });
    await mini.mouse.up();
    await expect.poll(async () => (await bounds()).width).toBe(440);
    expect((await bounds()).height).toBe(40);
    expect(await zoom()).toBe(1);
    // The height sets how big the bar is drawn: everything in it grows together.
    const start = await bounds();
    // The drag starts from the size the page sees, which follows the window a moment later.
    await expect.poll(() => mini.evaluate(() => innerWidth)).toBe(440);
    await resize('se', 0, 20);
    await expect.poll(async () => (await bounds()).height).toBe(60);
    expect(await bounds()).toMatchObject({ x: start.x, y: start.y, width: 440 });
    await expect.poll(zoom).toBe(1.5);
    expect(await barHeight()).toBeCloseTo(51, 0);
    // Nothing spills out of the window.
    expect(
      await mini.evaluate(() => {
        const bar = document.querySelector('.mini-timer-bar');
        return (
          bar.scrollWidth <= bar.clientWidth && bar.getBoundingClientRect().right <= innerWidth
        );
      }),
    ).toBe(true);
    // The left and top edges move the window too, keeping the opposite sides in place.
    await resize('nw', 40, 10);
    await expect.poll(async () => (await bounds()).width).toBe(400);
    expect(await bounds()).toMatchObject({ x: start.x + 40, y: start.y + 10, height: 50 });
    // Never shorter than its parts need, never smaller than it was designed, never larger than useful.
    await resize('w', 300, 0);
    await expect.poll(async () => (await bounds()).width).toBe(360);
    await resize('se', -1000, -1000);
    await expect.poll(async () => (await bounds()).height).toBe(40);
    expect((await bounds()).width).toBe(288);
    expect(
      await mini.evaluate(() => {
        const bar = document.querySelector('.mini-timer-bar');
        return bar.scrollWidth <= bar.clientWidth;
      }),
    ).toBe(true);
    await resize('se', 5000, 5000);
    await expect.poll(async () => (await bounds()).height).toBe(120);
    expect((await bounds()).width).toBe(1440);
    // Ctrl + wheel grows it keeping the shape; the menu and settings bring back the first size.
    await mini.evaluate(() => window.focusdesk.command('widget:reset-size'));
    await expect.poll(async () => (await bounds()).width).toBe(320);
    expect((await bounds()).height).toBe(40);
    await mini.keyboard.down('Control');
    await mini.mouse.move(100, 20);
    await mini.mouse.wheel(0, -100);
    await mini.keyboard.up('Control');
    await expect.poll(async () => (await bounds()).width).toBe(336);
    expect((await bounds()).height).toBe(42);
    // The size and place are kept for next time.
    await resize('se', 64, 8);
    await expect.poll(async () => (await bounds()).height).toBe(50);
    const kept = await bounds();
    expect(kept.width).toBe(400);
    await launched.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes('widget'))
        .close(),
    );
    await expect.poll(() => launched.windows().length).toBe(1);
    const reopened = launched.waitForEvent('window');
    await win.getByRole('button', { name: '미니 타이머', exact: true }).click();
    mini = await reopened;
    await mini.waitForLoadState('domcontentloaded');
    mini.on('pageerror', (error) => errors.push(error.message));
    await expect.poll(bounds).toMatchObject({ ...kept, top: true });
    await expect.poll(zoom).toBe(1.25);
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    const settings = win.getByRole('dialog', { name: settingsName });
    // The mini timer has no colour of its own to set: it takes the workspace's.
    await expect(settings.locator('[data-settings="desktop"]')).not.toContainText('강조색');
    await settings.getByRole('button', { name: '기본 크기로 되돌리기' }).click();
    await expect.poll(async () => (await bounds()).width).toBe(320);
    expect((await bounds()).height).toBe(40);
    await settings.getByRole('button', { name: '닫기' }).click();

    // It may hang off a screen's edge, or over the taskbar, and stays on top; pushed so far it
    // would be lost, a strip of it comes back. Its top stays on the screen.
    const display = await launched.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds);
    const drop = (at) =>
      launched.evaluate(({ BrowserWindow }, at) => {
        const found = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes('widget'),
        );
        found.setPosition(at.x, at.y);
        found.emit('moved');
      }, at);
    const edgeX = display.x + display.width - 100,
      lowY = display.y + display.height - 60;
    await drop({ x: edgeX, y: lowY });
    await mini.waitForTimeout(200);
    expect(await bounds()).toMatchObject({ x: edgeX, y: lowY, top: true });
    await drop({ x: display.x + display.width + 500, y: display.y + display.height + 500 });
    await expect.poll(bounds).toMatchObject({
      x: display.x + display.width - 48,
      y: display.y + display.height - 48,
      top: true,
    });
    await drop({ x: display.x - 2000, y: display.y - 300 });
    await expect.poll(bounds).toMatchObject({ x: display.x - 320 + 48, y: display.y });
    await drop({ x: display.x + 40, y: display.y + 40 });

    // With nothing timed, the menu's "업무 바꾸기" and a right-click on the name pick a task
    // from any project.
    await expect(mini.locator('.mini-task-name')).toHaveText('업무 선택');
    await expect(mini.locator('.mini-project-name')).toHaveCount(0);
    await mini.getByRole('button', { name: '위젯 메뉴' }).click();
    const switching = (await menu()).find((item) => item.label === '업무 바꾸기').items;
    await mini.getByRole('button', { name: '메인 앱 열기' }).click({ button: 'right' });
    let list = await menu();
    expect(list[0]).toBe('고르면 바로 시작해요 (안내)');
    const alphaMenu = list.find((item) => item.label === 'Project Alpha');
    expect(switching.find((item) => item.label === 'Project Alpha')).toEqual(alphaMenu);
    // Open tasks in the list's order; finished ones stay out; '&' shows as itself.
    expect(alphaMenu.items).toEqual([
      'Sample task',
      process.platform === 'darwin' ? 'Alpha & notes' : 'Alpha && notes',
    ]);
    expect(list.find((item) => item.label === 'Project Gamma').items).toEqual([
      '남은 업무가 없어요 (안내)',
    ]);
    // Choosing starts timing it at once with the default way of measuring.
    let state = await snapshot();
    const sample = state.tasks.find((t) => t.title === 'Sample task'),
      notes = state.tasks.find((t) => t.title === 'Alpha & notes'),
      another = state.tasks.find((t) => t.title === 'Another task');
    await mini.evaluate(
      (id) => window.focusdesk.command('widget:start', { taskId: id }),
      sample.id,
    );
    await expect.poll(async () => (await snapshot()).timer?.taskId).toBe(sample.id);
    expect((await snapshot()).timer.mode).toBe(state.settings.defaultMode);
    // The bar names the task and, after it, the project.
    await expect(mini.locator('.mini-task-name')).toHaveText('Sample task');
    await expect(mini.locator('.mini-project-name')).toHaveText('Project Alpha');
    // The main window brings the task being timed into view.
    await expect(win.locator('.task-name')).toContainText('Sample task');

    // A right-click on the name lists the same project's tasks; switching saves the session and
    // starts the next.
    await mini.getByRole('button', { name: '메인 앱 열기' }).click({ button: 'right' });
    list = await menu();
    expect(list[0]).toBe('Project Alpha · 고르면 지금 세션을 저장하고 바로 시작해요 (안내)');
    expect(list.slice(2)).toEqual([
      '✓ Sample task',
      process.platform === 'darwin' ? 'Alpha & notes' : 'Alpha && notes',
    ]);
    await mini.waitForTimeout(1100);
    await mini.evaluate((id) => window.focusdesk.command('widget:start', { taskId: id }), notes.id);
    await expect.poll(async () => (await snapshot()).timer?.taskId).toBe(notes.id);
    state = await snapshot();
    expect(state.sessions.some((session) => session.taskId === sample.id)).toBe(true);
    await expect(win.locator('.task-name')).toContainText('Alpha & notes');
    // The menu lists every project, the current one marked, each opening onto its tasks.
    await mini.getByRole('button', { name: '위젯 메뉴' }).click();
    list = (await menu()).find((item) => item.label === '업무 바꾸기').items;
    expect(list.map((item) => item.label)).toEqual([
      '● Project Alpha',
      'Project Beta',
      'Project Gamma',
    ]);
    await mini.evaluate(
      (id) => window.focusdesk.command('widget:start', { taskId: id }),
      another.id,
    );
    await expect.poll(async () => (await snapshot()).timer?.taskId).toBe(another.id);
    await expect(mini.locator('.mini-task-name')).toHaveText('Another task');
    await expect(mini.locator('.mini-project-name')).toHaveText('Project Beta');
    await mini.screenshot({ path: 'test-results/archive-mini.png' });
    await mini.getByRole('button', { name: '세션 종료' }).click();
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
  }
});
test('the mini timer folds to a mark while the pointer is away and opens when it rests there', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-fold-'));
  testWorkspace(dir);
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  store.setSetting('miniBounds', { x: 300, y: 300, width: 320, height: 40 });
  store.close();
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    const opened = launched.waitForEvent('window');
    await win.getByRole('button', { name: '미니 타이머', exact: true }).click();
    const mini = await opened;
    await mini.waitForLoadState('domcontentloaded');
    mini.on('pageerror', (error) => errors.push(error.message));
    const widgetWindow = ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('widget'));
    const bounds = () =>
      launched.evaluate((electron, find) => eval(find)(electron).getBounds(), `(${widgetWindow})`);
    // The pointer is placed by hand; the answer says how the mini timer stands.
    const point = (at = {}) => win.evaluate((p) => window.focusdesk.command('test:pointer', p), at);
    const shell = mini.locator('.mini-timer-window'),
      bar = mini.locator('.mini-timer-bar'),
      barBox = () => bar.boundingBox();
    const stays = async (ms = 1200) => {
      await mini.waitForTimeout(ms);
      expect((await point()).folded).toBe(false);
    };
    // It appears as the whole bar. Until the pointer can be read, nothing folds.
    await expect(shell).not.toHaveClass(/folded/);
    expect(await point()).toEqual({ folded: false, clickThrough: false });
    expect((await barBox()).width).toBe(312);

    // The pointer away: after the moment it is given to be seen, only the bar's left end is left.
    await point({ x: 20, y: 20 });
    await expect(shell).toHaveClass(/folded/, { timeout: 10000 });
    await expect.poll(async () => (await barBox()).width).toBe(34);
    expect(await barBox()).toMatchObject({ x: 4, y: 3, height: 34 });
    // No digits and no names in view: the mark alone, here the empty dot of nothing being timed.
    await expect(mini.locator('.mini-mark .idle')).toBeVisible();
    await expect(mini.locator('.mini-session-time')).toBeHidden();
    await expect(mini.locator('.mini-controls')).toBeHidden();
    await expect(mini.locator('.mini-edge')).toHaveCount(0);
    // The window keeps its place and size, and lets clicks through its see-through part.
    expect(await bounds()).toMatchObject({ x: 300, y: 300, width: 320, height: 40 });
    await expect.poll(async () => (await point()).clickThrough).toBe(true);
    // Where the rest of the bar would be opens nothing.
    await point({ x: 560, y: 320 });
    await mini.waitForTimeout(600);
    expect(await point()).toEqual({ folded: true, clickThrough: true });
    // Beside the mark the window takes clicks again, before the pointer is on it.
    await point({ x: 300 + 42 + 8, y: 320 });
    await expect.poll(async () => (await point()).clickThrough).toBe(false);
    expect((await point()).folded).toBe(true);

    // Resting on the mark opens the bar, in the same place.
    await point({ x: 320, y: 320 });
    await expect(shell).not.toHaveClass(/folded/);
    await expect.poll(async () => (await barBox()).width).toBe(312);
    await expect(mini.locator('.mini-session-time')).toBeVisible();
    await expect(mini.locator('.mini-edge')).toHaveCount(8);
    expect(await bounds()).toMatchObject({ x: 300, y: 300, width: 320, height: 40 });
    // Slipping under the bar on the way along it to the stop button keeps it open.
    await point({ x: 580, y: 300 + 40 + 20 });
    await stays();
    // An edge being dragged keeps it open wherever the pointer goes meanwhile.
    const drag = (save) =>
      mini.evaluate(
        (save) =>
          window.focusdesk.command('widget:resize', {
            edge: 'e',
            from: { x: screenX, y: screenY, width: 320, height: 40 },
            dx: 40,
            dy: 0,
            save,
          }),
        save,
      );
    await drag(false);
    await point({ x: 20, y: 20 });
    await stays();
    // Let go, the pointer still away: it folds, and the mark is drawn for the size it has now.
    await drag(true);
    await expect(shell).toHaveClass(/folded/, { timeout: 5000 });
    expect(await bounds()).toMatchObject({ x: 300, y: 300, width: 360, height: 40 });

    // A click on the mark opens it at once.
    await mini.getByRole('button', { name: '미니 타이머 펼치기' }).click();
    await expect(shell).not.toHaveClass(/folded/);
    await point({ x: 320, y: 320 });
    await mini.evaluate(() => window.focusdesk.command('widget:reset-size'));
    await expect.poll(async () => (await bounds()).width).toBe(320);
    // The keyboard keeps it open while it is in use, and opens it; Escape lets it go.
    await point({ x: 20, y: 20 });
    await expect(shell).toHaveClass(/folded/, { timeout: 5000 });
    await mini.keyboard.press('Tab');
    await expect(shell).not.toHaveClass(/folded/);
    await stays();
    await mini.keyboard.press('Escape');
    await expect(shell).toHaveClass(/folded/, { timeout: 5000 });

    // "항상 펼쳐 두기" in its menu, the same as the setting, keeps the bar open as before.
    await win.evaluate(() => window.focusdesk.command('settings:update', { miniFold: false }));
    await expect(shell).not.toHaveClass(/folded/);
    await stays();
    await mini.getByRole('button', { name: '위젯 메뉴' }).click();
    const items = await mini.evaluate(() => window.focusdesk.command('test:widget-menu'));
    expect(items).toContain('✓ 항상 펼쳐 두기');
    expect(items.indexOf('✓ 항상 펼쳐 두기')).toBe(items.indexOf('기본 크기로 되돌리기') - 1);
    await win.evaluate(() => window.focusdesk.command('settings:update', { miniFold: true }));
    await expect(shell).toHaveClass(/folded/, { timeout: 5000 });

    // A bar left hanging off the left of the screen shows its mark at the screen's edge.
    const display = await launched.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds);
    await launched.evaluate(
      (electron, { find, x }) => {
        const found = eval(find)(electron);
        found.setPosition(x, 300);
        found.emit('moved');
      },
      { find: `(${widgetWindow})`, x: display.x - 200 },
    );
    await expect.poll(async () => (await bounds()).x).toBe(display.x - 200);
    await expect.poll(async () => (await barBox()).x).toBe(204);
    await point({ x: display.x + 20, y: 320 });
    await expect(shell).not.toHaveClass(/folded/);
    await expect.poll(async () => (await barBox()).x).toBe(4);
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
  }
});
test('the timeline places focus by its times, side by side only when times overlap', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-lane-'));
  testWorkspace(dir);
  const past = new Date();
  past.setDate(past.getDate() - 2);
  const at = (hour, minute) =>
    new Date(past.getFullYear(), past.getMonth(), past.getDate(), hour, minute).getTime();
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  const task = store.tasks().find((t) => t.title === 'Sample task');
  // A long session, one of a few minutes soon after it, then two of a minute each, a minute apart.
  for (const [from, to] of [
    [at(11, 23), at(11, 48)],
    [at(18, 3), at(19, 46)],
    [at(19, 58), at(20, 4)],
    [at(20, 30), at(20, 31)],
    [at(20, 32), at(20, 33)],
  ])
    store.addManualSession({ taskId: task.id, startedAt: from, endedAt: to });
  store.close();
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await launched.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1280, 860),
    );
    const pad = (value) => String(value).padStart(2, '0');
    await win
      .getByLabel('기록 날짜', { exact: true })
      .fill(`${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}`);
    const blocks = win.locator('.day-act');
    await expect(blocks).toHaveCount(5);
    const boxes = await blocks.evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { title: element.title, x: box.x, y: box.y, right: box.right, bottom: box.bottom };
      }),
    );
    const find = (time) => boxes.find((box) => box.title.includes(time));
    // None of these sessions share a minute, so all of them stay in the first lane, 40px wide.
    for (const box of boxes) {
      expect(Math.round(box.x)).toBe(Math.round(boxes[0].x));
      expect(Math.round(box.right - box.x)).toBe(40);
    }
    // Each starts where its time says: an hour is 62px, so two minutes are just over 2px.
    expect(find('20:32').y - find('20:30').y).toBeCloseTo((2 / 60) * 62, 0);
    expect(find('19:58').y - find('18:03').y).toBeCloseTo((115 / 60) * 62, 0);
    // A block is at least 4px tall, whatever its length.
    expect(find('20:30').bottom - find('20:30').y).toBeCloseTo(4, 0);
    await win.screenshot({ path: 'test-results/archive-timeline-short.png' });
  } finally {
    await launched.close();
  }
});
test('the day shows plans with the focus spent on them: start, finish and give a time from there', async () => {
  test.skip(isMac, 'Time plans are made in Apple’s calendar on a Mac');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-day-'));
  testWorkspace(dir);
  const at = (hour, minute = 0) => new Date().setHours(hour, minute, 0, 0);
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  const sample = store.tasks().find((t) => t.title === 'Sample task'),
    another = store.tasks().find((t) => t.title === 'Another task');
  store.addPlan({ taskId: sample.id, startAt: at(9), endAt: at(10) });
  store.addPlan({ taskId: another.id, startAt: at(9, 30), endAt: at(10, 30) });
  const yesterday = at(9) - 86400000;
  store.addManualSession({
    taskId: another.id,
    startedAt: yesterday,
    endedAt: yesterday + 1800000,
  });
  store.close();
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const snapshot = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    const item = win.locator('.day-item.plan', { hasText: 'Sample task' }),
      other = win.locator('.day-item.plan', { hasText: 'Another task' });
    await expect(win.locator('.day-meter')).toContainText('계획 2시간 중 0분 집중');
    // Two plans at once stand side by side.
    const x = async (locator) => (await locator.locator('.day-cap').boundingBox()).x;
    expect((await x(other)) - (await x(item))).toBeCloseTo(48, 0);
    // Both have a time, so the list beside the day is empty; it fills on a day without plans.
    const list = win.getByRole('region', { name: '시간을 안 정한 업무' });
    await expect(list.locator('li')).toHaveCount(0);
    await win.getByRole('button', { name: '이전 날', exact: true }).click();
    await expect(win.locator('.day-week button[aria-pressed="true"] u')).toHaveCount(1);
    await expect(win.locator('.day-item.loose')).toContainText('30분 집중');
    await expect(list.locator('li')).toHaveCount(2);
    // Its + opens the form for that task on the day being looked at.
    await list.getByRole('button', { name: 'Another task 시간 정하기' }).click();
    const form = win.getByRole('dialog', { name: '시간 계획 추가' });
    await expect(form.getByLabel('계획할 업무').locator('option:checked')).toHaveText(
      'Another task',
    );
    await form.getByRole('button', { name: '계획 저장' }).click();
    await expect(list.locator('li')).toHaveCount(1);
    await expect(other).toContainText('30분 집중');
    // Choosing a plan brings its start button; the round check finishes and reopens the task.
    await win.locator('.day-head').getByRole('button', { name: '오늘', exact: true }).click();
    await item.locator('.day-open').click();
    await item.getByRole('button', { name: 'Sample task 시작' }).click();
    await expect.poll(async () => (await snapshot()).timer?.taskId).toBe(sample.id);
    await win.getByRole('button', { name: '세션 종료', exact: true }).click();
    const check = item.getByRole('checkbox', { name: 'Sample task 완료' });
    await check.click();
    await expect(check).toBeChecked();
    expect((await snapshot()).tasks.find((t) => t.id === sample.id).completed).toBe(true);
    await check.click();
    await expect(check).not.toBeChecked();
  } finally {
    await launched.close();
  }
});
test('a new version is found, downloaded, offered in the header and put in place on restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-update-'));
  testWorkspace(dir);
  // The app's own folder, as unpacked from the release ZIP.
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-installed-'));
  fs.writeFileSync(path.join(target, EXE), 'exe');
  fs.mkdirSync(path.join(target, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(target, 'resources', 'app', 'package.json'), '{}');
  const current = require('../package.json').version;
  const release = { version: current, zip: fakeRelease(current) };
  const github = await fakeGitHub(release);
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: {
      ...process.env,
      FOCUSDESK_TEST: '1',
      FOCUSDESK_DATA_DIR: dir,
      ARCHIVE_UPDATE_BASE: github.base,
      ARCHIVE_UPDATE_PLATFORM: 'win32',
      ARCHIVE_UPDATE_TARGET: target,
    },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    // Tests never look by themselves; nothing is shown until there is something new.
    await expect(win.locator('.update-button')).toHaveCount(0);
    expect(github.requests).toEqual([]);
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    // Updates have their own part of the settings window.
    const settings = win
      .getByRole('dialog', { name: settingsName })
      .locator('[data-settings="update"]');
    await expect(settings.getByText(`지금 버전 ${current}`)).toBeVisible();
    await expect(settings.getByLabel('자동으로 확인하고 내려받기')).toBeChecked();
    await settings.getByRole('button', { name: '업데이트 확인' }).click();
    await expect(settings.getByRole('status')).toContainText('최신 버전이에요');
    // A newer one: downloaded, checked and kept; the header offers to restart into it.
    Object.assign(release, { version: '99.0.0', zip: fakeRelease('99.0.0') });
    await settings.getByRole('button', { name: '업데이트 확인' }).click();
    await expect(settings.getByRole('status')).toContainText('99.0.0 버전을 받아 뒀어요');
    const header = win.getByRole('button', { name: '새 버전 99.0.0 적용' });
    await expect(header).toBeVisible();
    expect(
      fs.readFileSync(path.join(dir, 'update', 'v99.0.0', `${PACKED}${process.arch}`, EXE), 'utf8'),
    ).toBe('exe 99.0.0');
    await settings.scrollIntoViewIfNeeded();
    await win.screenshot({ path: 'test-results/archive-update-settings.png' });
    await win.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
    await win.screenshot({ path: 'test-results/archive-update-ready.png' });
    // Restarting leaves the helper that copies the new version in (tests stop short of quitting).
    await header.click();
    await expect.poll(() => fs.existsSync(path.join(dir, 'update', 'apply.cjs'))).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'update', 'apply.cjs'), 'utf8')).toContain(
      'copyFileSync',
    );
    // Turned off, it stops looking by itself; the setting is kept.
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    // The box follows the saved setting, which comes back a moment after the click.
    await settings.getByLabel('자동으로 확인하고 내려받기').click();
    await expect
      .poll(() =>
        win.evaluate(() => window.focusdesk.command('snapshot').then((s) => s.settings.autoUpdate)),
      )
      .toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
    github.close();
  }
});

test('the calendar shows the month for planning and the settings window scrolls inside one size', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-calendar-'));
  testWorkspace(dir);
  const pad = (value) => String(value).padStart(2, '0');
  const now = new Date(),
    key = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const today = key(now),
    // A day in this month other than today, so both show up on the first page.
    other = key(new Date(now.getFullYear(), now.getMonth(), now.getDate() > 15 ? 3 : 25));
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  const [alpha] = store.projects();
  const due = store.addTask({ projectId: alpha.id, title: 'Report due', dueDate: other });
  store.addTask({
    projectId: alpha.id,
    title: 'Long project',
    startDate: today,
    dueDate: other > today ? other : today,
  });
  store.addTask({
    projectId: alpha.id,
    title: 'Done thing',
    dueDate: other,
    completed: true,
    completedAt: Date.now(),
  });
  const planAt = new Date(
    now.getFullYear(),
    now.getMonth(),
    Number(other.slice(8)),
    14,
    0,
  ).getTime();
  store.addPlan({ taskId: due.id, startAt: planAt, endAt: planAt + 3600000 });
  for (const title of ['Extra one', 'Extra two', 'Extra three'])
    store.addTask({ projectId: alpha.id, title, dueDate: other });
  store.setSetting('preferences', {
    ...store.getSetting('preferences', {}),
    goalName: '기말 시작',
    goalDate: other,
  });
  // An hour of focus today shades today's cell.
  store.addManualSession?.({
    taskId: due.id,
    startedAt: now.getTime() - 3 * 3600000,
    endedAt: now.getTime() - 2 * 3600000,
  });
  store.close();
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    await launched.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1280, 860),
    );
    await expect(win.getByRole('heading', { name: /^\d+월 \d+일/ })).toBeVisible();
    // Ctrl/Cmd+2 opens it, between the timeline and all tasks.
    await win.keyboard.press(`${isMac ? 'Meta' : 'Control'}+2`);
    const calendar = win.getByRole('region', { name: '달력' });
    await expect(calendar).toBeVisible();
    await expect(win.locator('.main-nav button')).toHaveText([
      '오늘',
      '달력',
      /^모든 업무/,
      '통계',
      '아카이브',
    ]);
    await expect(win.locator('.main-nav button.active')).toHaveText('달력');
    await expect(win.getByRole('heading', { name: '달력', exact: true })).toBeVisible();
    await expect(calendar.locator('.month-title')).toHaveText(
      `${now.getFullYear()}년 ${now.getMonth() + 1}월`,
    );
    await expect(calendar.locator(`.month-day[data-day="${today}"]`)).toHaveClass(/today/);
    const cell = calendar.locator(`.month-day[data-day="${other}"]`);
    // The goal first, then deadlines; four or more items fold the rest into "+N개 더".
    await expect(cell.locator('.month-item').first()).toHaveClass(/goal/);
    await expect(cell.locator('.month-item').first()).toHaveText('기말 시작');
    await expect(cell.locator('.month-item')).toHaveCount(2);
    await expect(cell.locator('.month-more')).toHaveText(/^\+\d+개 더$/);
    const start = calendar.locator(`.month-day[data-day="${today}"] .month-item.start`);
    if (other > today) await expect(start).toContainText('Long project');
    // A deadline opens its task in the timer panel; the date opens that day's timeline.
    await cell.locator('.month-item.due').first().click();
    await expect(win.locator('.task-name')).toBeVisible();
    await cell.locator('.month-date').click();
    await expect(
      win.getByRole('heading', {
        name: new RegExp(`^${Number(other.slice(5, 7))}월 ${Number(other.slice(8))}일 `),
      }),
    ).toBeVisible();
    await win.getByRole('button', { name: '달력', exact: true }).click();
    // Months move with ‹ › and come back with 이번 달.
    await calendar.getByRole('button', { name: '다음 달' }).click();
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    await expect(calendar.locator('.month-title')).toHaveText(
      `${next.getFullYear()}년 ${next.getMonth() + 1}월`,
    );
    await expect(calendar.locator(`.month-day[data-day="${key(next)}"]`)).not.toHaveClass(/other/);
    await calendar.getByRole('button', { name: '이번 달' }).click();
    await expect(calendar.locator('.month-title')).toHaveText(
      `${now.getFullYear()}년 ${now.getMonth() + 1}월`,
    );
    await win.screenshot({ path: 'test-results/archive-calendar.png' });
    // A narrow window shows dots instead of lines, inside the window.
    await launched.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(380, 640),
    );
    // A window this narrow shows the timer or the list; switch to the list.
    await win.getByRole('navigation', { name: '화면 전환' }).getByRole('button').first().click();
    await expect(cell.locator('.month-dots')).toBeVisible();
    await expect(cell.locator('.month-items')).toBeHidden();
    expect(
      await win.evaluate(
        () =>
          document.querySelector('.month-view').scrollWidth <=
          document.querySelector('.month-view').clientWidth,
      ),
    ).toBe(true);
    await win.screenshot({ path: 'test-results/archive-calendar-narrow.png' });
    await launched.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1280, 860),
    );

    // Settings are one window of one size: it never grows past the app's, and scrolls inside.
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    const settings = win.getByRole('dialog', { name: settingsName });
    const box = await settings.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(860);
    expect(await settings.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
      true,
    );
    await settings.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect(settings.locator('.version')).toBeInViewport();
    await expect(settings.locator('.version')).toHaveText(
      new RegExp(
        `^${brand.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} v\\d+ · \\d+\\.\\d+\\.\\d+$`,
      ),
    );
    expect(Math.round((await settings.boundingBox()).height)).toBe(Math.round(box.height));
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
  }
});

test('the theme chosen in settings changes the whole window at once and is kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-theme-'));
  testWorkspace(dir);
  // Playwright shows every page as light unless told not to; ARCHIVE_THEME would win over settings.
  const env = { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir };
  delete env.ARCHIVE_THEME;
  const launch = () => electron.launch({ colorScheme: null, args: [path.resolve('.')], env });
  const look = (win) =>
    win.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return [style.colorScheme, style.backgroundColor];
    });
  const light = ['light', 'rgb(255, 255, 255)'],
    dark = ['dark', 'rgb(29, 29, 29)'];
  let launched = await launch();
  try {
    let win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    const theme = win.getByRole('group', { name: '테마', exact: true });
    const choice = (name) => theme.getByRole('button', { name, exact: true });
    await expect(choice('시스템 설정')).toHaveAttribute('aria-pressed', 'true');
    await choice('어둡게').click();
    await expect.poll(() => look(win)).toEqual(dark);
    await choice('밝게').click();
    await expect.poll(() => look(win)).toEqual(light);
    await choice('어둡게').click();
    await expect(choice('어둡게')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => look(win)).toEqual(dark);
    await launched.close();
    launched = await launch();
    win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await expect.poll(() => look(win)).toEqual(dark);
  } finally {
    await launched.close();
  }
});

test("the accent colour is chosen from a row of colours, changes the window at once and is each workspace's own", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-accent-'));
  testWorkspace(dir);
  const env = { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir };
  const launch = async () => {
    const app = await electron.launch({ args: [path.resolve('.')], env });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    return [app, page];
  };
  // What the window is marked in: the attribute, and the colour the timer's block would be.
  const look = (win) =>
    win.evaluate(() => [
      document.documentElement.dataset.point || 'lime',
      getComputedStyle(document.documentElement).getPropertyValue('--point').trim(),
    ]);
  const state = (win) => win.evaluate(() => window.focusdesk.command('snapshot'));
  let [launched, win] = await launch();
  try {
    // Lime until another is chosen.
    expect((await look(win))[0]).toBe('lime');
    expect((await state(win)).settings.pointColor).toBe('lime');
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    const settings = win.getByRole('dialog', { name: settingsName });
    const row = settings.getByRole('group', { name: '강조색', exact: true });
    await expect(row.getByRole('button')).toHaveCount(8); // seven, and the way to any other
    await expect(row.getByRole('button', { name: '라임', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const lime = (await look(win))[1];
    await row.getByRole('button', { name: '분홍', exact: true }).click();
    await expect.poll(async () => (await look(win))[0]).toBe('pink');
    await expect(row.getByRole('button', { name: '분홍', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect((await look(win))[1]).not.toBe(lime);
    expect((await state(win)).settings.pointColor).toBe('pink');
    // Behind the + is any other colour, by dragging or by its code. What is written on it turns
    // white on a deep one and ink on a light one, and on the dark bar a deep one is lifted.
    const ink = (selector) =>
      win.evaluate((at) => {
        const style = getComputedStyle(document.querySelector(at));
        return ['--point', '--point-ink'].map((name) => {
          const probe = document.querySelector(at).appendChild(document.createElement('i'));
          probe.style.color = `oklch(from ${style.getPropertyValue(name)} l 0 0)`;
          const light = Number(/oklch\(([\d.]+)/.exec(getComputedStyle(probe).color)[1]);
          probe.remove();
          return light;
        });
      }, selector);
    await row.getByRole('button', { name: '직접 고르기', exact: true }).click();
    const code = settings.getByLabel('색 코드');
    await expect(code).toHaveValue('#ffa9d1');
    // Dragged, the app shows it at once and saves it when it is let go.
    const field = await settings.getByRole('slider', { name: '진하기와 밝기' }).boundingBox();
    await win.mouse.move(field.x + field.width * 0.9, field.y + 20);
    await win.mouse.down();
    await win.mouse.move(field.x + field.width * 0.8, field.y + 40, { steps: 3 });
    await expect.poll(async () => (await look(win))[0]).toBe('own');
    expect((await state(win)).settings.pointColor).toBe('pink');
    const dragged = await code.inputValue();
    expect(dragged).not.toBe('#ffa9d1');
    await win.mouse.up();
    await expect.poll(async () => (await state(win)).settings.pointColor).toBe(dragged);
    await expect(code).toHaveValue(dragged);
    await code.fill('#1b2a5b');
    await expect.poll(async () => (await state(win)).settings.pointColor).toBe('#1b2a5b');
    await expect(row.getByRole('button', { name: '#1b2a5b', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const [page, onPage] = await ink('.goal-button, .day-main'),
      [bar, onBar] = await ink('.timer-bar');
    expect([page < 0.4, onPage, bar >= 0.58, onBar]).toEqual([true, 1, true, 1]);
    await code.fill('#fff6c2');
    await expect.poll(async () => (await ink('.timer-bar'))[1]).toBeLessThan(0.3);
    // The code of one of the seven is that one.
    await code.fill('#ffa9d1');
    await expect.poll(async () => (await state(win)).settings.pointColor).toBe('pink');
    // Nothing that is not a colour is taken.
    await expect(
      win.evaluate(() => window.focusdesk.command('settings:update', { pointColor: 'red' })),
    ).rejects.toThrow(/설정 값/);
    await win.keyboard.press('Escape');
    // A new workspace is given its own: pressing one shows it behind the dialog at once, and
    // closing the dialog without making anything puts the open one's colour back.
    const space = win.locator('.space-button');
    const open = async () => {
      await space.click();
      await win.getByRole('menuitem', { name: '새 워크스페이스…', exact: true }).click();
      return win.getByRole('dialog', { name: '새 워크스페이스' });
    };
    let made = await open();
    await expect(
      made.getByRole('group', { name: '강조색' }).getByRole('button', { name: '라임' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect((await look(win))[0]).toBe('pink');
    await made.getByRole('button', { name: '하늘', exact: true }).click();
    await expect.poll(async () => (await look(win))[0]).toBe('sky');
    await made.getByRole('button', { name: '취소', exact: true }).click();
    await expect.poll(async () => (await look(win))[0]).toBe('pink');
    made = await open();
    await made.getByLabel('워크스페이스 이름').fill('겨울방학');
    await made.getByRole('button', { name: '직접 고르기', exact: true }).click();
    await made.getByLabel('색 코드').fill('#189d99');
    await expect.poll(async () => (await look(win))[0]).toBe('own');
    await made.getByRole('button', { name: '만들기', exact: true }).click();
    await expect(space).toHaveText('겨울방학');
    await expect.poll(async () => (await state(win)).settings.pointColor).toBe('#189d99');
    expect((await look(win))[0]).toBe('own');
    // One made without choosing is lime, whatever the one it was made from is marked in.
    made = await open();
    await made.getByLabel('워크스페이스 이름').fill('토익');
    await made.getByRole('button', { name: '만들기', exact: true }).click();
    await expect(space).toHaveText('토익');
    await expect.poll(async () => (await look(win))[0]).toBe('lime');
    // Each keeps its own, and the app comes back in the colour of the one it was left in.
    await space.click();
    await win.getByRole('menuitemradio', { name: '내 워크스페이스', exact: true }).click();
    await expect(space).toHaveText('내 워크스페이스');
    await expect.poll(async () => (await look(win))[0]).toBe('pink');
    await launched.close();
    [launched, win] = await launch();
    await expect(win.locator('.space-button')).toHaveText('내 워크스페이스');
    await expect.poll(async () => (await look(win))[0]).toBe('pink');
  } finally {
    await launched.close();
  }
});

test('spaces: a new one starts empty while the old one stays, statistics count the chosen ones, and a space is backed up before it can be deleted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-spaces-'));
  testWorkspace(dir);
  {
    // A record from before spaces, in the only database there was.
    const store = new Store(path.join(dir, 'focusdesk.sqlite')),
      end = Date.now() - 3600000;
    store.addManualSession({
      taskId: store.tasks().find((task) => task.title === 'Sample task').id,
      startedAt: end - 1500000,
      endedAt: end,
    });
    store.close();
  }
  const zip = path.join(dir, 'backup.zip'),
    mod = isMac ? 'Meta' : 'Control';
  const launch = async () => {
    const launched = await electron.launch({
      args: [path.resolve('.')],
      env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
    });
    await launched.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, zip);
    const page = await launched.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    return [launched, page];
  };
  let [launched, win] = await launch();
  try {
    const state = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    const item = (name) => win.getByRole('menuitem', { name, exact: true });
    const space = win.locator('.space-button'),
      toast = win.locator('.toast');
    // What was there is the first space, with everything in it.
    await expect(space).toHaveText('내 워크스페이스');
    await expect(win.locator('.project-toggle')).toHaveCount(3);
    let now = await state();
    expect(now.spaces.list.map((s) => [s.id, s.name, s.current, s.sessions])).toEqual([
      ['main', '내 워크스페이스', true, 1],
    ]);
    // A session being timed when another space is opened is saved where it was started.
    await win.evaluate(
      (taskId) => window.focusdesk.command('timer:start', { taskId, mode: 'free' }),
      now.tasks.find((task) => task.title === 'Sample task').id,
    );
    await space.click();
    const menu = win.getByRole('menu', { name: '워크스페이스' });
    await expect(menu.getByRole('menuitemradio', { name: '내 워크스페이스' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(menu).toContainText('@Test User');
    await item('새 워크스페이스…').click();
    const fresh = win.getByRole('dialog', { name: '새 워크스페이스' });
    await expect(fresh).toContainText('측정 중인 세션은 지금 워크스페이스에 저장하고 넘어가요.');
    const make = fresh.getByRole('button', { name: '만들기', exact: true });
    await expect(make).toBeDisabled();
    await fresh.getByLabel('워크스페이스 이름').fill('내 워크스페이스');
    await make.click();
    await expect(fresh.getByRole('alert')).toHaveText('같은 이름의 워크스페이스가 이미 있어요.');
    await fresh.getByLabel('워크스페이스 이름').fill('겨울방학');
    await fresh.getByLabel(/^목표 선택/).fill('토익 900점');
    await fresh.getByLabel('목표 날짜').fill('2031-02-20');
    await make.click();
    await expect(toast).toContainText(
      '‘겨울방학’ 워크스페이스에서 새로 시작해요. 측정 중이던 세션은 저장했어요.',
    );
    await expect(space).toHaveText('겨울방학');
    await expect(win.locator('.goal-button')).toContainText('토익 900점');
    await expect(win.getByRole('button', { name: /첫 프로젝트 만들기/ })).toBeVisible();
    now = await state();
    expect([now.projects, now.tasks, now.sessions, now.plans, now.timer]).toEqual([
      [],
      [],
      [],
      [],
      null,
    ]);
    // The app's settings came along; the first space kept its records, the timed session too.
    expect(now.onboarded).toBe(true);
    expect(now.settings.username).toBe('Test User');
    expect(now.spaces.list.map((s) => [s.name, s.current, s.sessions, s.goalName])).toEqual([
      ['내 워크스페이스', false, 2, ''],
      ['겨울방학', true, 0, '토익 900점'],
    ]);
    const winter = now.spaces.current;
    await win.evaluate(async () => {
      const api = window.focusdesk,
        end = Date.now() - 7200000;
      const project = await api.command('project:add', { name: '영어', color: '#4f83cc' });
      const task = await api.command('task:add', {
        projectId: project.id,
        title: '단어 외우기',
        notes: '',
        tags: [],
        dueDate: '',
      });
      await api.command('session:add', { taskId: task.id, startedAt: end - 600000, endedAt: end });
    });
    // Statistics: the open space, until others are ticked.
    await win.keyboard.press(`${mod}+4`);
    await expect(win.getByRole('heading', { name: '통계', exact: true })).toBeVisible();
    const byProject = win.getByRole('region', { name: '프로젝트별' }).locator('.stats-row');
    await expect(byProject).toHaveText(['영어10분']);
    const pick = win.getByRole('button', { name: /^통계에 넣을 워크스페이스/ });
    await expect(pick).toHaveText('겨울방학');
    await pick.click();
    const chosen = win.getByRole('group', { name: '통계에 넣을 워크스페이스' });
    await expect(chosen.getByRole('checkbox', { name: /겨울방학/ })).toBeDisabled();
    await chosen.getByRole('checkbox', { name: /내 워크스페이스/ }).check();
    await expect(pick).toHaveText('모든 워크스페이스');
    await expect(byProject).toHaveCount(2);
    await expect(byProject.filter({ hasText: 'Project Alpha' }).locator('small')).toHaveText(
      '내 워크스페이스',
    );
    await expect(byProject.filter({ hasText: '영어' }).locator('small')).toHaveText('겨울방학');
    await expect(chosen.getByRole('button', { name: '모두 선택' })).toBeDisabled();
    await win.keyboard.press('Escape');
    await expect(chosen).toHaveCount(0);
    expect((await state()).spaces.stats).toEqual(['main', winter]);
    await chosen.or(pick).first().click();
    await chosen.getByRole('checkbox', { name: /겨울방학/ }).uncheck();
    await expect(pick).toHaveText('내 워크스페이스');
    await expect(byProject).toHaveCount(1);
    await expect(byProject).toContainText('Project Alpha');
    await win.keyboard.press('Escape');
    // Back to the first space from the menu: its projects, and statistics of its own again.
    await win.keyboard.press(`${mod}+1`);
    await space.click();
    await menu.getByRole('menuitemradio', { name: '내 워크스페이스' }).click();
    await expect(toast).toContainText('‘내 워크스페이스’ 워크스페이스를 열었어요.');
    await expect(space).toHaveText('내 워크스페이스');
    await expect(win.locator('.project-toggle')).toHaveCount(3);
    await expect(win.locator('.goal-button')).toHaveText('목표 설정');
    now = await state();
    expect(now.sessions).toHaveLength(2);
    expect(now.spaces.stats).toEqual(['main']);
    // The settings: rename, and what cannot be deleted.
    await space.click();
    await item('워크스페이스 관리…').click();
    const part = win.getByRole('dialog', { name: settingsName }).getByRole('region', {
      name: '워크스페이스',
      exact: true,
    });
    const listed = part.locator('.space-row');
    await expect(listed).toHaveCount(2);
    await expect(listed.first()).toContainText('열려 있음');
    await expect(listed.first()).toContainText('프로젝트 3개 · 업무 2개 · 집중');
    await part.getByRole('button', { name: '겨울방학 워크스페이스 메뉴', exact: true }).click();
    await item('이름 바꾸기').click();
    await part.getByLabel('워크스페이스 이름').fill('방학');
    await part.getByRole('button', { name: '저장', exact: true }).click();
    await expect(listed.nth(1)).toContainText('방학프로젝트 1개 · 업무 1개 · 집중 10분');
    await part
      .getByRole('button', { name: '내 워크스페이스 워크스페이스 메뉴', exact: true })
      .click();
    await expect(item('삭제')).toBeDisabled();
    await win.keyboard.press('Escape');
    // Deleting: the backup comes first, on screen and in the main process.
    await part.getByRole('button', { name: '방학 워크스페이스 메뉴', exact: true }).click();
    await item('삭제').click();
    const remove = win.getByRole('dialog', { name: '워크스페이스 삭제' });
    await expect(remove).toContainText('방학 워크스페이스를 지울까요?');
    await expect(remove).toContainText('프로젝트 1개 · 업무 1개 · 집중 10분이 들어 있어요.');
    await expect(remove.getByRole('button', { name: '삭제', exact: true })).toBeDisabled();
    await expect(
      win.evaluate((id) => window.focusdesk.command('space:delete', { id }), winter),
    ).rejects.toThrow(/먼저 이 워크스페이스를 ZIP 파일로 내보내 주세요/);
    await expect(
      win.evaluate(() => window.focusdesk.command('space:delete', { id: 'main' })),
    ).rejects.toThrow(
      /먼저 이 워크스페이스를 ZIP 파일로 내보내 주세요|열려 있는 워크스페이스는 지울 수 없어요/,
    );
    await remove.getByRole('button', { name: 'ZIP으로 내보내기', exact: true }).click();
    await expect(remove).toContainText('백업 파일을 저장했어요');
    await expect(remove).toContainText('backup.zip');
    expect(fs.statSync(zip).size).toBeGreaterThan(1000);
    await remove.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(toast).toContainText('‘방학’ 워크스페이스를 지웠어요.');
    await expect(listed).toHaveCount(1);
    expect(fs.readdirSync(path.join(dir, 'spaces'))).toEqual([]);
    // The backup comes back as a space, with what was in it.
    await part.getByRole('button', { name: 'ZIP 가져오기', exact: true }).click();
    await expect(part.getByRole('status')).toContainText('‘방학’ 워크스페이스를 가져왔어요.');
    await expect(listed).toHaveCount(2);
    await part.getByRole('button', { name: '열기', exact: true }).click();
    await expect(space).toHaveText('방학');
    now = await state();
    expect(now.projects.map((project) => project.name)).toEqual(['영어']);
    expect(now.sessions).toHaveLength(1);
    expect(now.settings.goalName).toBe('토익 900점');
    // Started again, the app opens the space it was left in; the first database is where it
    // always was, whole, for a version from before spaces.
    await launched.close();
    [launched, win] = await launch();
    await expect(win.locator('.space-button')).toHaveText('방학');
    await expect(win.locator('.goal-button')).toContainText('토익 900점');
    const old = new Store(path.join(dir, 'focusdesk.sqlite'));
    expect(old.projects().map((project) => project.name)).toEqual([
      'Project Alpha',
      'Project Beta',
      'Project Gamma',
    ]);
    expect(old.sessions()).toHaveLength(2);
    old.close();
  } finally {
    await launched.close();
  }
});

test('Google Calendar: first run offers it, events join the timeline, plans are copied and removed, and signing out revokes access', async () => {
  test.skip(isMac, 'A Mac offers Apple’s calendar on the first run instead.');
  const day = new Date();
  const at = (hour, minute = 0) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).toISOString();
  const date = (offset) => {
    const value = new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset);
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  };
  const me = 'me@example.com',
    study = 'study@group.calendar.google.com',
    holidays = 'ko.south_korea#holiday@group.v.calendar.google.com';
  const google = await startFakeGoogle({
    calendars: [
      { id: me, summary: me, primary: true, accessRole: 'owner', selected: true },
      { id: study, summary: '스터디', accessRole: 'writer', selected: true },
      // Unticked in Google Calendar: not shown unless chosen.
      { id: holidays, summary: '대한민국의 휴일', accessRole: 'reader', selected: false },
    ],
    events: {
      [me]: [
        { id: 'e1', summary: '화학 실험', start: { dateTime: at(10) }, end: { dateTime: at(11) } },
        { id: 'e2', summary: '기말 주간', start: { date: date(0) }, end: { date: date(1) } },
        {
          id: 'e3',
          summary: '취소된 약속',
          status: 'cancelled',
          start: { dateTime: at(12) },
          end: { dateTime: at(13) },
        },
        {
          id: 'e4',
          summary: '거절한 회의',
          start: { dateTime: at(15) },
          end: { dateTime: at(16) },
          attendees: [{ email: me, self: true, responseStatus: 'declined' }],
        },
      ],
      [study]: [
        {
          id: 's1',
          summary: '스터디 모임',
          start: { dateTime: at(14) },
          end: { dateTime: at(15) },
        },
      ],
      [holidays]: [
        { id: 'h1', summary: '숨은 휴일', start: { dateTime: at(9) }, end: { dateTime: at(10) } },
      ],
    },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-google-'));
  const launch = () =>
    electron.launch({
      args: [path.resolve('.')],
      env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir, ...google.env },
    });
  let launched = await launch();
  try {
    let win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const errors = [];
    win.on('pageerror', (error) => errors.push(error.message));
    await launched.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(1280, 820),
    );
    const snapshot = () => win.evaluate(() => window.focusdesk.command('snapshot'));
    const next = () => win.getByRole('button', { name: '다음', exact: true }).click();

    // The first run asks about Google Calendar after the goal, and signs in from there.
    await win.getByLabel('사용자 명', { exact: true }).fill('구글');
    await next();
    await win
      .getByRole('group', { name: '사용 방식' })
      .getByRole('button', { name: /^공부/ })
      .click();
    await next();
    await win.getByRole('button', { name: '나중에 설정', exact: true }).click();
    await expect(win.getByRole('heading', { name: 'Google 캘린더를 연결할까요?' })).toBeVisible();
    await expect(win.getByRole('list', { name: '첫 실행 설정 단계' })).toContainText('캘린더 연결');
    await expect(win.getByRole('button', { name: '나중에 연결', exact: true })).toBeVisible();
    await win.getByRole('button', { name: 'Google 계정으로 연결', exact: true }).click();
    await expect(win.locator('.welcome-connected')).toContainText('연결했어요.');
    await expect(win.locator('.welcome-connected')).toContainText(me);
    await expect(win.getByRole('button', { name: '나중에 연결', exact: true })).toBeHidden();
    await win.screenshot({ path: 'test-results/archive-google-onboarding.png' });
    expect(google.state.grants).toEqual(['authorization_code']);
    let state = await snapshot();
    expect(state.settings.googleEnabled).toBe(true);
    expect(state.google).toMatchObject({ connected: true, account: me, waiting: false });
    // On to the three guide pages, then into the workspace.
    for (let page = 0; page < 4; page++)
      await win
        .getByRole('button', { name: page === 3 ? '내 워크스페이스 열기' : '다음', exact: true })
        .click();

    // The events of the calendars ticked in Google Calendar join the plan lane; cancelled events,
    // declined invitations and unticked calendars stay out.
    const planned = (window) => window.locator('.day-line');
    let lane = planned(win);
    await expect(lane).toContainText('화학 실험');
    await expect(lane).toContainText('스터디 모임');
    await expect(win.locator('.all-day')).toContainText('기말 주간');
    for (const hidden of ['취소된 약속', '거절한 회의', '숨은 휴일'])
      await expect(lane).not.toContainText(hidden);
    await expect(lane.locator('.day-item.event')).toHaveCount(2);
    const status = (window) => window.locator('.connection-status', { hasText: 'Google 캘린더' });
    await expect(status(win)).toContainText(/캘린더 연결됨 · 동기화 \d\d:\d\d/);
    // The sign-in is kept on disk, never in the clear inside the database.
    expect(fs.existsSync(path.join(dir, 'google-token.bin'))).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'focusdesk.sqlite')).includes('r-')).toBe(false);

    // A time plan is copied into Google Calendar, drawn once, and deleted from both places.
    const project = await win.evaluate(() =>
      window.focusdesk.command('project:add', { name: '화학' }),
    );
    await win.evaluate(
      (projectId) =>
        window.focusdesk.command('task:add', {
          projectId,
          title: '19장 문제',
          notes: '',
          tags: [],
        }),
      project.id,
    );
    // A project saved without a colour is still drawn in one, the first of the palette here.
    await expect(
      win.locator('.project-row', { hasText: '화학' }).locator('.project-toggle i'),
    ).toHaveAttribute('style', /#8a74cb/);
    await win.getByRole('button', { name: '시간 계획', exact: true }).click();
    let planning = win.getByRole('dialog', { name: '시간 계획 추가' });
    await expect(planning.getByLabel('Google 캘린더에도 넣기')).toBeChecked();
    await planning.getByRole('button', { name: '계획 저장' }).click();
    await expect(win.locator('.toast')).toContainText('Google 캘린더에도 넣었어요');
    state = await snapshot();
    expect(state.plans).toHaveLength(1);
    expect(google.state.created).toHaveLength(1);
    const copy = google.state.created[0];
    expect(copy.calendarId).toBe(me);
    expect(copy.event).toMatchObject({
      summary: '19장 문제',
      extendedProperties: { private: { archivePlanId: state.plans[0].id } },
      start: { dateTime: new Date(state.plans[0].startAt).toISOString() },
      end: { dateTime: new Date(state.plans[0].endAt).toISOString() },
    });
    expect(state.plans[0].googleEventId).toBe(copy.event.id);
    await expect
      .poll(async () =>
        (await snapshot()).google.events.some((e) => e.planId === state.plans[0].id),
      )
      .toBe(true);
    await expect(lane.locator('.day-item.plan', { hasText: '19장 문제' })).toHaveCount(1);
    await lane.locator('.day-item.plan', { hasText: '19장 문제' }).locator('.day-open').click();
    await win.getByRole('button', { name: /계획 열기$/ }).click();
    const detail = win.getByRole('dialog', { name: '시간 계획', exact: true });
    await expect(detail).toContainText('Google 캘린더에도 넣은 계획이에요.');
    await detail.getByRole('button', { name: '계획 삭제' }).click();
    await expect(win.locator('.toast')).toContainText('시간 계획을 삭제했어요.');
    expect(google.state.deleted.map((event) => event.id)).toEqual([copy.event.id]);
    expect((await snapshot()).plans).toEqual([]);
    await expect(lane.locator('.day-item.plan', { hasText: '19장 문제' })).toHaveCount(0);
    // Unticked, the plan stays in the app only.
    await win.getByRole('button', { name: '시간 계획', exact: true }).click();
    planning = win.getByRole('dialog', { name: '시간 계획 추가' });
    await planning.getByLabel('Google 캘린더에도 넣기').uncheck();
    await planning.getByRole('button', { name: '계획 저장' }).click();
    await expect(win.locator('.toast')).toHaveText(/시간 계획을 추가했어요\.$/);
    expect(google.state.created).toHaveLength(1);

    // Settings choose one calendar to show instead of every ticked one.
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    // Google Calendar has its own part of the settings window.
    const google_ = (window) =>
      window.getByRole('dialog', { name: settingsName }).locator('[data-settings="google"]');
    let settings = google_(win);
    await expect(settings.locator('.status-pill')).toHaveText('연결됨');
    await expect(settings.locator('.google-account')).toContainText(me);
    await expect(settings.getByLabel('보여 줄 캘린더').locator('option')).toHaveText([
      'Google 캘린더에서 표시 중인 캘린더 전체',
      me,
      '스터디',
      '대한민국의 휴일',
    ]);
    // Only calendars that can be written to take plans.
    await expect(settings.getByLabel('시간 계획을 넣을 캘린더').locator('option')).toHaveText([
      `기본 캘린더 (${me})`,
      '스터디',
    ]);
    await settings.getByLabel('보여 줄 캘린더').selectOption(study);
    await settings.getByRole('button', { name: '저장하고 동기화' }).click();
    await expect(settings.locator('.settings-message')).toContainText('동기화했어요');
    await settings.scrollIntoViewIfNeeded();
    await win.screenshot({ path: 'test-results/archive-google-settings.png' });
    await win.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
    await expect(lane).toContainText('스터디 모임');
    await expect(lane).not.toContainText('화학 실험');

    // The sign-in survives a restart: the app asks Google for a fresh access token.
    await launched.close();
    launched = await launch();
    win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    lane = planned(win);
    await expect(lane).toContainText('스터디 모임');
    expect(google.state.grants).toContain('refresh_token');

    // Signing out tells Google to forget the app and removes the sign-in from this computer.
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    settings = google_(win);
    await settings.getByRole('button', { name: '연결 해제' }).click();
    await expect(settings.locator('.status-pill')).toHaveText('미연결');
    expect(google.state.revoked).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, 'google-token.bin'))).toBe(false);
    await win.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
    await expect(lane).not.toContainText('스터디 모임');
    await expect(status(win)).toContainText('Google 캘린더 연결하기');
    // Beside the day it says how to bring the calendar back.
    const prompt = status(win);

    // Google lets the user untick a permission; the app says what it needs instead of half-working.
    google.state.granted = SCOPES[1];
    // The link opens the settings window at Google Calendar's part.
    await prompt.click();
    settings = google_(win);
    await expect(settings.getByRole('heading', { name: 'Google 캘린더' })).toBeInViewport();
    await settings.getByRole('button', { name: 'Google 계정 연결' }).click();
    await expect(settings.locator('.settings-message')).toContainText('모두 허용해야 연결돼요');
    await expect(settings.locator('.status-pill')).toHaveText('미연결');
    google.state.granted = SCOPES.join(' ');
    await settings.getByRole('button', { name: 'Google 계정 연결' }).click();
    await expect(settings.locator('.status-pill')).toHaveText('연결됨');
    expect(errors).toEqual([]);
  } finally {
    await launched.close();
    await google.close();
  }
});

test('a build without Google sign-in details takes them in settings', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-google-client-'));
  testWorkspace(dir);
  const launched = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await launched.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await win.getByRole('button', { name: settingsName, exact: true }).click();
    const settings = win
      .getByRole('dialog', { name: settingsName })
      .locator('[data-settings="google"]');
    await expect(settings).toContainText('이 빌드에는 Google 연결 정보가 들어 있지 않아요.');
    await settings.getByLabel('클라이언트 ID').fill('not-a-client');
    await settings.getByRole('button', { name: '연결 정보 저장' }).click();
    await expect(settings.locator('.settings-message')).toContainText('apps.googleusercontent.com');
    await settings.getByLabel('클라이언트 ID').fill('123-abc.apps.googleusercontent.com');
    await settings.getByLabel('클라이언트 보안 비밀번호').fill('GOCSPX-test');
    await settings.getByRole('button', { name: '연결 정보 저장' }).click();
    await expect(settings.getByRole('button', { name: 'Google 계정 연결' })).toBeVisible();
    await expect(settings).toContainText('직접 넣은 연결 정보를 쓰고 있어요.');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'google-client.json'), 'utf8'))).toEqual({
      clientId: '123-abc.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-test',
    });
    await settings.getByRole('button', { name: '연결 정보 지우기' }).click();
    await expect(settings.getByLabel('클라이언트 ID')).toBeVisible();
    expect(fs.existsSync(path.join(dir, 'google-client.json'))).toBe(false);
  } finally {
    await launched.close();
  }
});

test('Windows build hides Apple features, keeps header actions clear of the caption buttons and fits small screens', async () => {
  test.skip(isMac, 'macOS keeps the Apple integration and traffic-light title bar');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-windows-'));
  testWorkspace(dir);
  const desktop = await electron.launch({
    args: [path.resolve('.')],
    env: { ...process.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: dir },
  });
  try {
    const win = await desktop.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await expect(win.getByRole('heading', { name: /^\d+월 \d+일/ })).toBeVisible();
    expect(
      await win.evaluate(() => [
        window.focusdesk.platform,
        document.documentElement.dataset.platform,
      ]),
    ).toEqual([process.platform, process.platform]);
    // The native caption buttons own the top-right corner; nothing to press may lie under them.
    const header = await win.evaluate(() => {
      const area = navigator.windowControlsOverlay.getTitlebarAreaRect();
      return {
        overlay: navigator.windowControlsOverlay.visible,
        areaRight: area.x + area.width,
        width: innerWidth,
        under: [...document.querySelectorAll('button, input')].filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.right > area.x + area.width && box.top < area.height;
        }).length,
      };
    });
    expect(header.overlay).toBe(true);
    expect(header.areaRight).toBeLessThan(header.width);
    expect(header.under).toBe(0);
    await expect(win.locator('.connection-status')).toHaveCount(0);
    await expect(win.locator('.day-item')).toHaveCount(0);
    await win.locator('.task-tree-row', { hasText: 'Sample task' }).click();
    await expect(win.getByRole('region', { name: '집중 타이머' })).toBeVisible();
    await expect(win.getByRole('button', { name: '작업 시간 예약' })).toHaveCount(0);
    await expect(win.getByRole('button', { name: '업무 완료', exact: true })).toBeVisible();
    await win.getByRole('button', { name: '설정', exact: true }).click();
    const settings = win.getByRole('dialog', { name: '설정', exact: true });
    await expect(settings).toContainText('집중 기록 옮기기');
    await expect(settings).toContainText('이 PC에 안전하게 보관');
    await expect(settings).toContainText('PC가 절전 모드에 들어가면');
    await expect(settings).not.toContainText('Apple');
    await expect(settings).not.toContainText('Mac이');
    await win.screenshot({ path: 'test-results/archive-windows-settings.png' });
    await settings.getByRole('button', { name: '닫기' }).click();
    // A 1080p laptop at 150% scaling has a work area of roughly 1280×672.
    await desktop.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows()[0];
      main.setMinimumSize(1000, 600);
      main.setSize(1280, 672);
    });
    await expect.poll(() => win.evaluate(() => innerHeight)).toBeLessThanOrEqual(672);
    const viewport = await win.evaluate(() => ({
      height: innerHeight,
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    for (const name of ['시작', '설정']) {
      const bounds = await win.getByRole('button', { name, exact: true }).boundingBox();
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
    }
    expect(viewport.scroll).toBeLessThanOrEqual(viewport.width);
    await win.screenshot({ path: 'test-results/archive-windows-small.png' });
  } finally {
    await desktop.close();
  }
});

test('started under its new name for the first time, the app opens the records it had under the old one', async () => {
  const earlier = brand.before.data[0];
  test.skip(!earlier, 'The app has had one name only');
  // The system's folder for app data, with what the app left there under its earlier name.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-rename-')),
    before = path.join(root, earlier),
    after = path.join(root, brand.data);
  testWorkspace(before);
  const base = { ...process.env, FOCUSDESK_TEST: '1' };
  delete base.FOCUSDESK_DATA_DIR;
  const launch = (env) => electron.launch({ args: [path.resolve('.')], env: { ...base, ...env } });
  // Under the earlier name: something kept by the interface, and something the system encrypted
  // for the app, as the Google sign-in is. Its key is in the folder too.
  let run = await launch({ FOCUSDESK_DATA_DIR: before }),
    secret = null;
  try {
    const win = await run.firstWindow();
    await expect(win.getByText('Project Alpha').first()).toBeVisible();
    await win.evaluate(() => localStorage.setItem('archive:rename-test', 'kept'));
    secret = await run.evaluate(({ safeStorage }) =>
      safeStorage.isEncryptionAvailable()
        ? safeStorage.encryptString('a sign-in').toString('base64')
        : null,
    );
  } finally {
    await run.close();
  }
  // The system can encrypt on Windows; a hosted Linux machine has no keyring to do it with.
  if (process.platform === 'win32') expect(secret).toBeTruthy();
  const untouched = fs.readFileSync(path.join(before, 'focusdesk.sqlite'));
  // The new name, on the same system folder.
  run = await launch({ ARCHIVE_APP_DATA: root });
  try {
    const win = await run.firstWindow();
    await expect(win.getByText('Project Alpha').first()).toBeVisible();
    expect(path.resolve(await run.evaluate(({ app }) => app.getPath('userData')))).toBe(
      path.resolve(after),
    );
    expect(await win.evaluate(() => localStorage.getItem('archive:rename-test'))).toBe('kept');
    if (secret)
      expect(
        await run.evaluate(
          ({ safeStorage }, text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
          secret,
        ),
      ).toBe('a sign-in');
    // What is done from here on is kept in the new folder.
    await win.evaluate(() =>
      window.focusdesk.command('project:add', { name: 'Project Delta', color: '#8a74cb' }),
    );
    await expect(win.getByText('Project Delta').first()).toBeVisible();
  } finally {
    await run.close();
  }
  expect(fs.readFileSync(path.join(before, 'focusdesk.sqlite')).equals(untouched)).toBe(true);
  // Started again, it opens its own records and does not take the old ones a second time.
  run = await launch({ ARCHIVE_APP_DATA: root });
  try {
    const win = await run.firstWindow();
    await expect(win.getByText('Project Delta').first()).toBeVisible();
  } finally {
    await run.close();
  }
});

test('packaged Windows app contains only runtime files and starts with an empty workspace', async () => {
  const folder = fs.existsSync('release')
    ? fs.readdirSync('release').find((name) => name.startsWith(PACKED))
    : null;
  test.skip(!folder, 'Package first (npm run package or npm run package:win)');
  const app = path.resolve('release', folder),
    runtime = path.join(app, 'resources/app');
  expect(fs.existsSync(path.join(app, EXE))).toBe(true);
  expect(fs.readdirSync(runtime).sort()).toEqual(['assets', 'dist', 'electron', 'package.json']);
  expect(fs.readdirSync(path.join(runtime, 'assets'))).toEqual(['archive.ico']);
  expect(fs.existsSync(path.join(runtime, 'electron/store.cjs'))).toBe(true);
  const described = JSON.parse(fs.readFileSync(path.join(runtime, 'package.json'), 'utf8'));
  expect(described.version).toBe(require('../package.json').version);
  // An earlier version's updater reads the program's name here when it has been renamed.
  expect(described.program).toBe(brand.program);
  if (process.platform !== 'win32') return; // A cross-built app can only be launched on Windows.
  const packed = await electron.launch({
    executablePath: path.join(app, EXE),
    args: [],
    env: {
      ...process.env,
      FOCUSDESK_TEST: '1',
      FOCUSDESK_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'focusdesk-packaged-')),
    },
  });
  try {
    expect(await packed.evaluate(({ app }) => app.getName())).toBe(brand.name);
    const win = await packed.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await expect(win.getByRole('heading', { name: '사용자 명을 입력해주세요' })).toBeVisible();
    const state = await win.evaluate(() => window.focusdesk.command('snapshot'));
    expect(state.apple.available).toBe(false);
    expect(state.sessions).toEqual([]);
    expect(state.projects).toEqual([]);
    expect(state.tasks).toEqual([]);
    expect(state.onboarded).toBe(false);
  } finally {
    await packed.close();
  }
});

/** Every process on this Windows machine: its id, its parent's, its name and its program. */
function windowsProcesses() {
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "Get-CimInstance Win32_Process | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId, $_.ParentProcessId, $_.Name, $_.ExecutablePath }",
    ],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
  );
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, parent, name, ...exe] = line.split('|');
      return { pid: Number(pid), parent: Number(parent), name, exe: exe.join('|') };
    });
}
// A console program started by a program that has no console gets a console of its own, and on a
// desktop that is a terminal window. These are what would then appear under the updater.
const consoleHosts = /^(conhost|openconsole|windowsterminal|cmd|powershell|pwsh)\.exe$/i;

test('on Windows the packaged app replaces itself with a new version and comes back, opening no console', async () => {
  test.skip(process.platform !== 'win32', 'The app replaces itself on Windows only');
  const folder = fs.existsSync('release')
    ? fs.readdirSync('release').find((name) => name.startsWith(PACKED))
    : null;
  test.skip(!folder, 'Package first (npm run package:win)');
  test.setTimeout(300000);
  const version = require('../package.json').version,
    arch = folder.replace(PACKED, ''),
    packaged = path.resolve('release', folder);
  // The release as GitHub would serve it: the very ZIP the build made.
  const zip = fs.readFileSync(
    path.resolve('release', `${brand.program}-v${version}-windows-${arch}.zip`),
  );
  const github = await fakeGitHub({ version, zip, arch });
  // Folders with a space in their names, as a user's often have.
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'archive update data ')),
    target = fs.mkdtempSync(path.join(os.tmpdir(), 'archive installed '));
  // The installed app is an older version that is running: a real program started from its
  // folder, which quits after a few seconds.
  fs.copyFileSync(process.execPath, path.join(target, EXE));
  fs.mkdirSync(path.join(target, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(
    path.join(target, 'resources', 'app', 'package.json'),
    JSON.stringify({ version: '0.0.1' }),
  );
  const old = spawn(path.join(target, EXE), ['-e', 'setTimeout(() => {}, 5000)'], {
    stdio: 'ignore',
  });
  const quit = new Promise((resolve) => old.once('exit', () => resolve(Date.now())));
  let helper = null;
  // Everything started from the two folders, and any console found under one of them. Process
  // ids are handed out again once a process is gone, so each look judges by the program a
  // process runs at that moment, never by an id remembered from before.
  const family = new Map(),
    consoles = [];
  const under = (file) =>
    [target, data].some((root) => file.toLowerCase().startsWith(root.toLowerCase() + path.sep));
  const look = () => {
    const now = windowsProcesses();
    const ours = new Set(
      now.filter((item) => item.exe && under(item.exe) && item.pid !== old.pid).map((i) => i.pid),
    );
    for (const item of now) {
      if (ours.has(item.pid)) family.set(item.pid, item);
      if (ours.has(item.parent) && consoleHosts.test(item.name)) consoles.push(item.name);
    }
  };
  const app = () =>
    [...family.values()].filter(
      (item) => item.exe.toLowerCase() === path.join(target, EXE).toLowerCase(),
    );
  try {
    const updater = new Updater({
      version: '0.0.1',
      userData: data,
      target,
      mode: 'auto',
      arch,
      base: github.base,
      // Started exactly as the app starts it. The new version then comes up as a test would run
      // it, with its records in this test's folder.
      spawn: (command, args, options) =>
        (helper = spawn(command, args, {
          ...options,
          env: { ...options.env, FOCUSDESK_TEST: '1', FOCUSDESK_DATA_DIR: data },
        })),
    });
    await updater.check({ manual: true });
    expect(updater.state).toMatchObject({ status: 'ready', latest: version });
    const plan = updater.apply({ relaunch: true });
    expect(plan.command).toBe(path.join(data, 'update', `v${version}`, `${PACKED}${arch}`, EXE));
    expect(helper.pid).toBeGreaterThan(0);
    const done = new Promise((resolve) => helper.once('exit', () => resolve(Date.now())));
    // Watch every process that comes from the two folders until the new version is up.
    const read = () => {
      try {
        return JSON.parse(
          fs.readFileSync(path.join(target, 'resources', 'app', 'package.json'), 'utf8'),
        ).version;
      } catch {
        return '';
      }
    };
    await expect
      .poll(
        () => {
          look();
          return read() === version && app().length > 0;
        },
        { timeout: 240000, intervals: [500] },
      )
      .toBe(true);
    // It waited for the old version to quit before touching its folder.
    expect(await done).toBeGreaterThanOrEqual(await quit);
    expect(fs.statSync(path.join(target, EXE)).size).toBe(
      fs.statSync(path.join(packaged, EXE)).size,
    );
    expect(fs.existsSync(path.join(target, 'resources', 'app', 'electron', 'main.cjs'))).toBe(true);
    // The new version runs as the app itself: it opens its own records, and once it is up the
    // download it came from is cleared away.
    await expect
      .poll(() => fs.existsSync(path.join(data, 'focusdesk.sqlite')), { timeout: 60000 })
      .toBe(true);
    await expect
      .poll(() => fs.existsSync(path.join(data, 'update')), { timeout: 60000 })
      .toBe(false);
    look();
    // Nothing that belongs to a console was started by the helper or by the app.
    expect(consoles).toEqual([]);
    // The app's first process is the one the helper started; the rest are the app's own.
    const ids = new Set(app().map((item) => item.pid));
    expect(
      app()
        .filter((item) => !ids.has(item.parent))
        .map((item) => item.parent),
    ).toEqual([helper.pid]);
    // For the record: the way it was done before does show up in this check when the machine
    // gives consoles to such programs.
    const before = spawn('cmd.exe', ['/d', '/c', 'ping -n 5 127.0.0.1 >nul'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const now = windowsProcesses();
    const below = new Set([before.pid]);
    for (let pass = 0; pass < 3; pass++)
      for (const item of now) if (below.has(item.parent)) below.add(item.pid);
    test.info().annotations.push({
      type: 'processes under a console-less cmd.exe',
      description: now
        .filter((item) => below.has(item.pid))
        .map((item) => item.name)
        .join(', '),
    });
  } finally {
    github.close();
    look();
    for (const pid of family.keys())
      try {
        execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
      } catch {
        // Already gone.
      }
    old.kill();
  }
});
