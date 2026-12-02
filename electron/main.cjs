const {
  app,
  BrowserWindow,
  ipcMain,
  Tray,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  screen,
  shell,
  dialog,
  globalShortcut,
  clipboard,
  nativeTheme,
  safeStorage,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { Store } = require('./store.cjs');
const { Timer } = require('./timer.cjs');
const { AppleBridge } = require('./apple.cjs');
const { GoogleCalendar } = require('./google.cjs');
const {
  exportRecords,
  previewRecords,
  importRecords,
  validateRecords,
  MAX_BYTES,
} = require('./records.cjs');
const { createExtras } = require('./extras.cjs');
const { withDefaults } = require('./prefs.cjs');
app.setName('archive');
// The public app uses a separate data directory from the personal build.
app.setPath('userData', path.join(app.getPath('appData'), 'archive'));
if (process.env.FOCUSDESK_DATA_DIR) app.setPath('userData', process.env.FOCUSDESK_DATA_DIR);
const testing = !!process.env.FOCUSDESK_TEST;
// macOS keeps its menu-bar timer and the EventKit bridge. Windows (and Linux)
// get native caption buttons, a tray icon and no Apple integration.
const isMac = process.platform === 'darwin';
const iconFile = path.join(
  __dirname,
  '..',
  'assets',
  process.platform === 'win32' ? 'archive.ico' : 'archive.png',
);
const appleOn = () => isMac && !!store.getSetting('preferences', {}).appleEnabled;
let store,
  timer,
  apple,
  google,
  extras,
  mainWindow,
  widget,
  tray,
  quitting = false,
  tickHandle,
  syncHandle;
// Started at login: stay in the tray until the user opens the window.
let startHidden = process.argv.includes('--hidden');
let pendingRecordImport = null;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    showMain();
    if (argv.includes('--show-widget')) showWidget();
  });
  app
    .whenReady()
    .then(() => {
      fs.mkdirSync(app.getPath('userData'), { recursive: true });
      store = new Store(path.join(app.getPath('userData'), 'focusdesk.sqlite'));
      apple = new AppleBridge(store, app.getAppPath());
      google = new GoogleCalendar(store, {
        userData: app.getPath('userData'),
        appPath: app.getAppPath(),
        safeStorage,
        testing,
        onChange: () => broadcast(),
        // Tests have no browser: they follow Google's redirect back to the app themselves.
        open: (url) =>
          testing && process.env.ARCHIVE_GOOGLE_BASE
            ? fetch(url).then(() => undefined)
            : shell.openExternal(url),
      });
      timer = new Timer(store, {
        onChange: broadcast,
        overtime: () => !!extras?.prefs().overtime,
        onOvertime: (state) => {
          const task = store.task(state.taskId);
          notify('목표 시간 도달', `${task?.title || '업무'} · 계속 측정하고 있어요.`);
          play('complete');
          notice('목표 시간을 채웠어요. 종료할 때까지 계속 측정해요.');
        },
        onComplete: (session) => {
          const task = store.task(session.taskId);
          notify(
            '집중 완료',
            `${task?.title || '업무'} · ${Math.round(session.seconds / 60)}분 집중했어요.`,
          );
          play('complete');
          notice('집중 시간이 끝났어요. 세션을 저장했어요.');
          extras?.onSessionEnd(session, { completed: true });
          broadcast();
        },
      });
      extras = createExtras({
        app,
        store,
        timer,
        dialog,
        clipboard,
        powerMonitor,
        globalShortcut,
        notify,
        notice,
        play,
        broadcast,
        stopSession,
        toggleWidget: () => (widget && !widget.isDestroyed() ? widget.close() : showWidget()),
        mainWindow: () => mainWindow,
        testing,
      });
      applyAppearance();
      nativeTheme.on('updated', syncChrome);
      setupIPC();
      createMain();
      createTray();
      extras.applyPrefs();
      if (process.argv.includes('--show-widget')) showWidget();
      if (appleOn())
        apple
          .sync()
          .then(broadcast)
          .catch(() => broadcast());
      syncGoogle(true);
      if (timer.state?.recovered) notice('앱이 종료되기 전 세션을 일시정지 상태로 복구했어요.');
      tickHandle = setInterval(() => {
        timer.tick();
        extras.tick();
        updateTray();
        checkDue();
      }, 1000);
      syncHandle = setInterval(() => {
        if (appleOn())
          apple
            .sync()
            .then(broadcast)
            .catch(() => broadcast());
        syncGoogle();
      }, 60000);
      powerMonitor.on('suspend', () => {
        timer.pause();
        notice(
          isMac
            ? 'Mac이 잠자기에 들어가 세션을 일시정지했어요.'
            : 'PC가 절전 모드에 들어가 세션을 일시정지했어요.',
        );
      });
      app.on('activate', showMain);
    })
    .catch((error) => {
      console.error(error);
      app.quit();
    });
}
// The layout folds down to a single column, so the window may be made narrow enough to sit
// beside another app.
const MIN_SIZE = { width: 360, height: 420 };
// The window chrome follows the chosen appearance: ink for the caption buttons, paper behind the page.
const ink = () => (nativeTheme.shouldUseDarkColors ? '#f2f2f2' : '#111111');
const paper = (panel = false) =>
  nativeTheme.shouldUseDarkColors ? (panel ? '#161616' : '#0e0e0e') : panel ? '#ffffff' : '#f3f3f3';
function applyAppearance() {
  const wanted = withDefaults(store.getSetting('preferences', {})).appearance;
  if (nativeTheme.themeSource !== wanted) nativeTheme.themeSource = wanted;
  syncChrome();
}
function syncChrome() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(paper());
    if (!isMac)
      mainWindow.setTitleBarOverlay({ color: '#00000000', symbolColor: ink(), height: 48 });
  }
}
function snapshot() {
  const base = store.snapshot();
  return {
    ...base,
    settings: withDefaults(base.settings),
    ...(extras ? extras.snapshot() : {}),
    timer: timer.snapshot(),
    apple: { ...apple.state, busy: apple.busy },
    google: google.publicState(),
    widgetVisible: !!widget && !widget.isDestroyed() && widget.isVisible(),
  };
}
// Google Calendar is read every five minutes, and at once after a change made in the app.
function syncGoogle(force = false, minAge) {
  if (google?.enabled())
    google
      .sync({ force, minAge })
      .then(broadcast)
      .catch(() => broadcast());
}
function broadcast() {
  if (!store || !timer) return;
  const state = snapshot();
  for (const win of BrowserWindow.getAllWindows())
    if (!win.isDestroyed()) win.webContents.send('focusdesk:state', state);
  updateTray();
}
function notice(message) {
  for (const win of BrowserWindow.getAllWindows())
    if (!win.isDestroyed()) win.webContents.send('focusdesk:notice', message);
}
function notify(title, body) {
  if (testing || !store.getSetting('preferences', { notifications: true }).notifications) return;
  // An in-app sound replaces the system one, so the notification itself stays quiet.
  const quiet = withDefaults(store.getSetting('preferences', {})).sound !== 'system';
  // Windows toasts need a Start Menu shortcut that a portable ZIP does not have; tray balloons do not.
  // A failed balloon must not break the timer tick that raised it, so fall back to a toast.
  if (process.platform === 'win32' && tray && !tray.isDestroyed()) {
    try {
      tray.displayBalloon({
        iconType: 'custom',
        icon: iconFile,
        title,
        content: body,
        noSound: quiet,
      });
      return;
    } catch (error) {
      console.error(error);
    }
  }
  if (Notification.isSupported()) new Notification({ title, body, silent: quiet }).show();
}
// The main window plays the chosen in-app sound; it keeps running while hidden in the tray.
function play(kind) {
  if (testing || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('focusdesk:sound', kind);
}
// Ending a session by hand can earn a break, exactly like a finished pomodoro.
function stopSession() {
  const session = timer.stop();
  if (session) {
    extras?.onSessionEnd(session, { completed: false });
    broadcast();
  }
  return session;
}
function load(win, isWidget = false) {
  const dev = process.env.FOCUSDESK_DEV_URL;
  if (dev) win.loadURL(dev + (isWidget ? '?widget=1' : ''));
  else
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      query: isWidget ? { widget: '1' } : {},
    });
}
function secure(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('did-finish-load', () => {
    broadcast();
  });
}
function createMain() {
  // Scaled Windows laptops can have a work area smaller than the macOS default size.
  const area = screen.getPrimaryDisplay().workAreaSize;
  const frame = isMac
    ? {
        width: 1440,
        height: 960,
        minWidth: MIN_SIZE.width,
        minHeight: MIN_SIZE.height,
        titleBarStyle: 'hiddenInset',
        trafficLightPosition: { x: 20, y: 20 },
      }
    : {
        width: Math.min(1440, area.width),
        height: Math.min(960, area.height),
        minWidth: Math.min(MIN_SIZE.width, area.width),
        minHeight: Math.min(MIN_SIZE.height, area.height),
        titleBarStyle: 'hidden',
        titleBarOverlay: { color: '#00000000', symbolColor: ink(), height: 48 },
        icon: iconFile,
      };
  // Reopen where the window was left, unless that monitor is gone.
  const saved = store.getSetting('windowBounds');
  const restored =
    saved &&
    screen
      .getAllDisplays()
      .some(
        (d) =>
          saved.x >= d.workArea.x - 20 &&
          saved.y >= d.workArea.y - 20 &&
          saved.x + saved.width <= d.workArea.x + d.workArea.width + 20 &&
          saved.y + saved.height <= d.workArea.y + d.workArea.height + 20,
      )
      ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
      : {};
  mainWindow = new BrowserWindow({
    ...frame,
    ...restored,
    show: false,
    title: 'archive',
    backgroundColor: paper(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  secure(mainWindow);
  load(mainWindow);
  mainWindow.once('ready-to-show', () => {
    if (!startHidden) mainWindow.show();
    startHidden = false;
  });
  // Coming back to the app after a minute or more brings Google Calendar up to date.
  mainWindow.on('focus', () => syncGoogle(false, 60000));
  mainWindow.on('close', (event) => {
    if (!mainWindow.isMinimized()) store.setSetting('windowBounds', mainWindow.getNormalBounds());
    if (!quitting) {
      event.preventDefault();
      mainWindow.hide();
      if (timer.state) showWidget();
    }
  });
}
function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) createMain();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}
// Menus opened from the mini timer. Tests read the last one instead of a native pop-up.
let lastWidgetMenu = [];
const menuText = (value, length = 40) => {
  const short = value.length > length ? `${value.slice(0, length - 1)}…` : value;
  // Windows reads '&' in a menu label as a keyboard hint; doubled it shows as itself.
  return isMac ? short : short.replace(/&/g, '&&');
};
function popupWidgetMenu(template) {
  if (!widget || widget.isDestroyed()) return;
  const flat = (items) =>
    items.map((item) =>
      item.type === 'separator'
        ? '—'
        : item.submenu
          ? { label: item.label, items: flat(item.submenu) }
          : `${item.checked ? '✓ ' : ''}${item.label}${item.enabled === false ? ' (안내)' : ''}`,
    );
  lastWidgetMenu = flat(template);
  if (!testing) Menu.buildFromTemplate(template).popup({ window: widget });
}
const widgetHint = () =>
  timer.snapshot() ? '고르면 지금 세션을 저장하고 바로 시작해요' : '고르면 바로 시작해요';
/** A project's open tasks, in the order the list shows them, each starting the timer. */
function widgetTasks(projectId) {
  const active = timer.snapshot();
  const tasks = store
    .tasks()
    .filter((task) => task.projectId === projectId && !task.archived && !task.completed)
    .sort((a, b) => a.position - b.position);
  return tasks.length
    ? tasks.map((task) => ({
        label: menuText(task.title),
        type: 'radio',
        checked: active?.taskId === task.id,
        click: () => {
          try {
            widgetStart(task.id);
          } catch (error) {
            notice(error.message);
          }
        },
      }))
    : [{ label: '남은 업무가 없어요', enabled: false }];
}
function widgetProjects() {
  const active = store.task(timer.snapshot()?.taskId || '');
  const projects = store
    .projects()
    .filter(
      (project) =>
        !project.archived &&
        (!project.isInbox || store.tasks().some((task) => task.projectId === project.id)),
    );
  return projects.length
    ? projects.map((project) => ({
        label: `${active?.projectId === project.id ? '● ' : ''}${menuText(project.isInbox ? '미분류' : project.name)}`,
        submenu: widgetTasks(project.id),
      }))
    : [{ label: '프로젝트가 없어요. 메인 창에서 만들어 주세요.', enabled: false }];
}
/**
 * Starts timing a task from the mini timer. A session already running is saved first and the
 * new one keeps its way of measuring; otherwise the defaults from settings apply.
 */
function widgetStart(taskId) {
  const active = timer.snapshot();
  if (active?.taskId === taskId) return active;
  const prefs = withDefaults(store.getSetting('preferences', {}));
  const mode = active ? active.mode : prefs.defaultMode,
    minutes =
      active?.mode === 'pomo' ? Math.round(active.targetSeconds / 60) : prefs.defaultMinutes;
  if (active) stopSession();
  extras.clearBreak();
  const result = timer.start(taskId, mode, minutes);
  broadcast();
  return result;
}
/**
 * Keeps the mini timer above other windows. Windows needs the highest topmost level and a nudge
 * back to the top of that band; macOS floats it above ordinary windows, below menus.
 */
function keepOnTop() {
  if (!widget || widget.isDestroyed()) return;
  widget.setAlwaysOnTop(true, isMac ? 'floating' : 'screen-saver');
  if (!isMac && widget.isVisible()) widget.moveTop();
}
// The mini timer: the tape design's widget, to the pixel, at the size the user chose.
const WIDGET = { width: 440, height: 141 };
function widgetSize(scale = withDefaults(store.getSetting('preferences', {})).widgetScale / 100) {
  return {
    width: Math.round(WIDGET.width * scale),
    height: Math.round(WIDGET.height * scale),
  };
}
/** Resizes the mini timer from its top-left corner, keeping it on the screen it is on. */
function scaleWidget(scale, save) {
  if (!widget || widget.isDestroyed() || !Number.isFinite(scale)) return;
  const clamped = Math.min(1.5, Math.max(0.5, scale)),
    size = widgetSize(clamped),
    [x, y] = widget.getPosition(),
    area = screen.getDisplayMatching(widget.getBounds()).workArea;
  widget.setBounds({
    x: Math.max(area.x, Math.min(x, area.x + area.width - size.width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - size.height)),
    ...size,
  });
  keepOnTop();
  if (save) {
    store.updatePreferences({ widgetScale: Math.round(clamped * 100) });
    broadcast();
  }
}
function showWidget() {
  if (widget && !widget.isDestroyed()) {
    widget.show();
    keepOnTop();
    broadcast();
    return;
  }
  // Default corner: under the macOS menu bar, or above the Windows taskbar clear of other apps' caption buttons.
  const area = screen.getPrimaryDisplay().workArea,
    size = widgetSize();
  const saved = store.getSetting('widgetPosition');
  const candidate =
    saved &&
    screen
      .getAllDisplays()
      .some(
        (d) =>
          saved.x >= d.workArea.x &&
          saved.y >= d.workArea.y &&
          saved.x + size.width <= d.workArea.x + d.workArea.width &&
          saved.y + size.height <= d.workArea.y + d.workArea.height,
      )
      ? saved
      : {
          x: area.x + area.width - size.width - 16,
          y: isMac ? area.y + 12 : area.y + area.height - size.height - 12,
        };
  widget = new BrowserWindow({
    ...size,
    x: candidate.x,
    y: candidate.y,
    resizable: false,
    minimizable: false,
    maximizable: false,
    frame: false,
    // The tape has rounded corners, so the window around them is see-through. macOS draws its
    // shadow from the visible shape; Windows draws none for a see-through window.
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: isMac,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  keepOnTop();
  widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  secure(widget);
  load(widget, true);
  widget.once('ready-to-show', () => {
    widget.showInactive();
    keepOnTop();
    broadcast();
  });
  widget.on('moved', () => {
    if (!widget || widget.isDestroyed()) return;
    // Dropped over the taskbar or past a screen edge, it slides back into the usable area: the
    // taskbar is topmost too, and Windows would otherwise draw it over the timer.
    const bounds = widget.getBounds(),
      area = screen.getDisplayMatching(bounds).workArea;
    const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - bounds.width)),
      y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - bounds.height));
    if (x !== bounds.x || y !== bounds.y) widget.setPosition(x, y);
    store.setSetting('widgetPosition', { x, y });
    keepOnTop();
  });
  // Another app taking the focus can push a topmost window down on Windows; take the place back.
  widget.on('blur', keepOnTop);
  widget.on('closed', () => {
    widget = null;
    broadcast();
  });
}
function createTray() {
  // macOS shows the running time as menu-bar text; other platforms need a visible icon.
  if (isMac) {
    const image = nativeImage.createFromDataURL(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKElEQVQ4T2NkoBAwUqifYdQAhsEwYMTE/////2NgYGAAsdEACjQgBgAAdFEEH2mQ9b0AAAAASUVORK5CYII=',
    );
    image.setTemplateImage(true);
    tray = new Tray(image);
  } else tray = new Tray(iconFile);
  tray.setToolTip('archive');
  tray.on('click', showMain);
  updateTray();
}
let trayTip, trayMenuState;
function updateTray() {
  if (!tray || !timer) return;
  const t = timer.snapshot();
  const sec = t
    ? t.mode === 'pomo'
      ? Math.max(0, t.targetSeconds - t.elapsedSeconds)
      : t.elapsedSeconds
    : 0;
  if (isMac)
    tray.setTitle(
      t
        ? `${t.status === 'paused' ? 'Ⅱ ' : ''}${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
        : '◷',
    );
  else {
    // A tooltip does not refresh while it is open, so keep minute precision and only touch it when the text changes.
    const tip = t
      ? `archive · ${(store.task(t.taskId)?.title || '업무').slice(0, 40)} · ${t.status === 'paused' ? '일시정지 · ' : ''}${t.mode === 'pomo' ? `${Math.ceil(sec / 60)}분 남음` : `${Math.floor(sec / 60)}분 경과`}`
      : 'archive';
    if (tip !== trayTip) {
      trayTip = tip;
      tray.setToolTip(tip);
    }
  }
  // Rebuild the menu only when its labels change; replacing it every second would close a menu the user has open.
  const menuState = t ? t.status : 'idle';
  if (menuState === trayMenuState) return;
  trayMenuState = menuState;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'archive 열기', click: showMain },
      { label: '미니 타이머', click: showWidget },
      { type: 'separator' },
      {
        label: t?.status === 'running' ? '일시정지' : '계속하기',
        enabled: !!t,
        click: () => (timer.state?.status === 'running' ? timer.pause() : timer.resume()),
      },
      { label: '세션 종료', enabled: !!t, click: () => stopSession() },
      { type: 'separator' },
      { label: 'archive 종료', click: () => app.quit() },
    ]),
  );
}
function checkDue() {
  const now = new Date();
  if (now.getSeconds() !== 0) return;
  const day = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  for (const task of store
    .tasks()
    .filter(
      (t) =>
        !t.archived &&
        !store.projects().find((p) => p.id === t.projectId)?.archived &&
        !t.completed &&
        t.dueDate &&
        t.dueDate <= day,
    )) {
    const key = `due:${day}:${task.id}`;
    if (!store.getSetting(key)) {
      notify(task.dueDate < day ? '마감이 지난 업무' : '오늘 마감', task.title);
      store.setSetting(key, true);
    }
  }
}
function text(value, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error('입력 내용을 확인해 주세요.');
  return value.trim();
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
function setupIPC() {
  ipcMain.handle('focusdesk:command', async (event, command, p = {}) => {
    if (![mainWindow?.webContents.id, widget?.webContents.id].includes(event.sender.id))
      throw new Error('허용되지 않은 창입니다.');
    try {
      let result;
      switch (command) {
        case 'snapshot':
          return snapshot();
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
        case 'task:add': {
          result = store.addLocalTask(taskInput(p));
          if (p.priority !== undefined)
            result = store.updateTaskExtras(result.id, { priority: p.priority });
          break;
        }
        case 'task:update':
          // Saving the task's own window settles its dates, set or not.
          result = store.updateTask(text(p.id), { ...taskInput(p), needsDate: false });
          if (p.priority !== undefined)
            result = store.updateTaskExtras(result.id, { priority: p.priority });
          break;
        case 'task:complete': {
          const id = text(p.id);
          if (timer.state?.taskId === id) timer.stop();
          result = store.updateTask(id, { completed: !!p.completed });
          break;
        }
        case 'task:archive': {
          const id = text(p.id);
          if (timer.state?.taskId === id) timer.stop();
          result = store.updateTask(id, { archived: !!p.archived });
          break;
        }
        case 'session:add': {
          if (event.sender.id !== mainWindow?.webContents.id)
            throw new Error('메인 앱에서 집중 기록을 추가해 주세요.');
          result = store.addManualSession(p);
          break;
        }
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
        case 'widget:show':
          showWidget();
          break;
        case 'widget:hide':
          widget?.close();
          break;
        case 'widget:menu': {
          if (!widget || widget.isDestroyed()) break;
          const active = timer.snapshot();
          popupWidgetMenu([
            { label: '타이머로 돌아가기', click: showMain },
            { type: 'separator' },
            {
              label: active?.status === 'running' ? '일시정지' : '계속하기',
              enabled: !!active,
              click: () => (active?.status === 'running' ? timer.pause() : timer.resume()),
            },
            { label: '세션 종료', enabled: !!active, click: () => stopSession() },
            {
              label: '+5분 연장',
              enabled: active?.mode === 'pomo' && active.targetSeconds + 300 <= 14400,
              click: () => timer.extend(5),
            },
            {
              label: '다음 업무 시작',
              enabled: !!extras.nextQueued(),
              click: () => {
                extras.startNext();
                broadcast();
              },
            },
            { type: 'separator' },
            {
              label: '크기',
              submenu: [50, 60, 70, 80, 90, 100, 120, 150].map((percent) => ({
                label: `${percent}%`,
                type: 'radio',
                checked: withDefaults(store.getSetting('preferences', {})).widgetScale === percent,
                click: () => scaleWidget(percent / 100, true),
              })),
            },
            {
              label: '테마',
              submenu: [
                ['dark', '어둡게'],
                ['light', '밝게'],
                ['app', '앱 모양 따라가기'],
              ].map(([value, label]) => ({
                label,
                type: 'radio',
                checked: withDefaults(store.getSetting('preferences', {})).widgetTheme === value,
                click: () => {
                  store.updatePreferences({ widgetTheme: value });
                  broadcast();
                },
              })),
            },
            {
              label: '강조색',
              submenu: [
                ['mint', '민트'],
                ['red', '빨강'],
                ['blue', '파랑'],
                ['yellow', '노랑'],
                ['violet', '보라'],
                ['mono', '흑백'],
              ].map(([value, label]) => ({
                label,
                type: 'radio',
                checked: withDefaults(store.getSetting('preferences', {})).widgetAccent === value,
                click: () => {
                  store.updatePreferences({ widgetAccent: value });
                  broadcast();
                },
              })),
            },
            { label: '미니 타이머 닫기', click: () => widget?.close() },
          ]);
          break;
        }
        // The square switches project, the task's name another task of the same project.
        case 'widget:projects':
          popupWidgetMenu([
            { label: widgetHint(), enabled: false },
            { type: 'separator' },
            ...widgetProjects(),
          ]);
          break;
        case 'widget:tasks': {
          const task = store.task(timer.snapshot()?.taskId || '');
          const project = task && store.projects().find((item) => item.id === task.projectId);
          popupWidgetMenu(
            project
              ? [
                  { label: `${menuText(project.name)} · ${widgetHint()}`, enabled: false },
                  { type: 'separator' },
                  ...widgetTasks(project.id),
                ]
              : [
                  { label: widgetHint(), enabled: false },
                  { type: 'separator' },
                  ...widgetProjects(),
                ],
          );
          break;
        }
        case 'widget:start':
          if (event.sender.id !== widget?.webContents.id && !testing) break;
          result = widgetStart(text(p.taskId));
          break;
        case 'test:widget-menu':
          if (!testing) throw new Error('지원하지 않는 요청이에요.');
          return lastWidgetMenu;
        case 'main:show':
          showMain();
          break;
        // Dragging the corner sends sizes as it goes and saves the last one.
        case 'widget:scale':
          if (event.sender.id !== widget?.webContents.id) break;
          scaleWidget(Number(p.scale), !!p.save);
          return null;
        case 'onboarding:done':
        case 'profile:update': {
          if (event.sender.id !== mainWindow?.webContents.id)
            throw new Error('메인 앱에서 사용자 정보를 설정해 주세요.');
          result = store.updateProfile(p, { completeOnboarding: command === 'onboarding:done' });
          break;
        }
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
          applyAppearance();
          if (p.widgetScale !== undefined) scaleWidget(result.widgetScale / 100, false);
          break;
        case 'apple:connect':
          result = await apple.connect();
          break;
        case 'google:connect': {
          if (event.sender.id !== mainWindow?.webContents.id)
            throw new Error('메인 앱에서 Google 캘린더를 연결해 주세요.');
          result = await google.connect();
          store.updatePreferences({ googleEnabled: true });
          showMain();
          syncGoogle(true);
          break;
        }
        case 'google:cancel':
          google.cancel();
          break;
        case 'google:sync':
          result = await google.sync({ force: true });
          break;
        case 'google:disconnect':
          store.updatePreferences({ googleEnabled: false });
          result = await google.disconnect();
          break;
        case 'google:client': {
          if (event.sender.id !== mainWindow?.webContents.id)
            throw new Error('메인 앱에서 연결 정보를 넣어 주세요.');
          result = google.setClient(p);
          break;
        }
        case 'plan:add': {
          const plan = (await extras.command('plan:add', p)).result;
          result = plan;
          // The plan is kept even when Google is out of reach; the renderer says so.
          if (p.google && google.enabled())
            try {
              result = store.linkPlan(plan.id, await google.addPlan(plan, store.task(plan.taskId)));
              syncGoogle(true);
            } catch (error) {
              result = { ...plan, googleError: error.message };
            }
          break;
        }
        case 'plan:delete': {
          const plan = store.plan(String(p.id || ''));
          await extras.command('plan:delete', p);
          result = null;
          if (plan?.googleEventId && google.enabled())
            try {
              await google.deletePlan(plan);
              syncGoogle(true);
            } catch (error) {
              result = { googleError: error.message };
            }
          break;
        }
        case 'apple:sync':
          result = await apple.sync();
          break;
        case 'apple:schedule': {
          if (
            !Number.isFinite(Date.parse(p.start)) ||
            !Number.isFinite(Date.parse(p.end)) ||
            Date.parse(p.end) <= Date.parse(p.start)
          )
            throw new Error('예약 시간을 확인해 주세요.');
          result = await apple.schedule(p);
          await apple.sync();
          break;
        }
        case 'data:show':
          await shell.openPath(app.getPath('userData'));
          break;
        case 'records:export': {
          if (event.sender.id !== mainWindow?.webContents.id)
            throw new Error('메인 앱에서 기록을 내보내 주세요.');
          const stamp = new Date().toLocaleDateString('sv-SE');
          const chosen = await dialog.showSaveDialog(mainWindow, {
            title: '집중 기록 내보내기',
            defaultPath: path.join(app.getPath('documents'), `archive-focus-${stamp}.json`),
            filters: [{ name: '집중 기록', extensions: ['json'] }],
          });
          if (chosen.canceled || !chosen.filePath) return null;
          const records = exportRecords(store),
            temporary = chosen.filePath + '.' + randomUUID() + '.tmp';
          try {
            fs.writeFileSync(temporary, JSON.stringify(records), { flag: 'wx', mode: 0o600 });
            fs.renameSync(temporary, chosen.filePath);
          } finally {
            if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
          }
          return { count: records.sessions.length };
        }
        case 'records:preview': {
          if (event.sender.id !== mainWindow?.webContents.id)
            throw new Error('메인 앱에서 기록을 가져와 주세요.');
          pendingRecordImport = null;
          const chosen = await dialog.showOpenDialog(mainWindow, {
            title: '집중 기록 가져오기',
            properties: ['openFile'],
            filters: [{ name: '집중 기록', extensions: ['json'] }],
          });
          if (chosen.canceled || !chosen.filePaths.length) return null;
          const file = chosen.filePaths[0],
            stat = fs.statSync(file);
          if (!stat.isFile() || stat.size > MAX_BYTES)
            throw new Error('20MB 이하의 집중 기록 파일을 선택해 주세요.');
          let records;
          try {
            records = JSON.parse(fs.readFileSync(file, 'utf8'));
          } catch {
            throw new Error('기록 파일을 읽을 수 없어요. 원래 앱에서 다시 내보내 주세요.');
          }
          validateRecords(records);
          const preview = previewRecords(store, records),
            token = randomUUID();
          pendingRecordImport = { token, records };
          return { ...preview, token };
        }
        case 'records:import': {
          if (
            event.sender.id !== mainWindow?.webContents.id ||
            !pendingRecordImport ||
            p.token !== pendingRecordImport.token
          )
            throw new Error('가져올 기록 파일을 다시 선택해 주세요.');
          result = importRecords(store, pendingRecordImport.records, p.mappings);
          pendingRecordImport = null;
          break;
        }
        case 'records:cancel':
          pendingRecordImport = null;
          return null;
        default: {
          const extra = await extras.command(command, p);
          if (!extra) throw new Error('지원하지 않는 요청이에요.');
          if (extra.quiet) return extra.result;
          result = extra.result;
        }
      }
      broadcast();
      if (
        ['task:add', 'task:update', 'task:complete', 'project:update', 'project:archive'].includes(
          command,
        ) &&
        appleOn()
      )
        void apple
          .sync()
          .then(broadcast)
          .catch(() => broadcast());
      return result;
    } catch (error) {
      broadcast();
      throw new Error(error.message);
    }
  });
}
app.on('before-quit', () => {
  quitting = true;
  extras?.dispose();
  if (timer?.state) timer.pause();
  clearInterval(tickHandle);
  clearInterval(syncHandle);
});
app.on('will-quit', () => {
  store?.close();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
