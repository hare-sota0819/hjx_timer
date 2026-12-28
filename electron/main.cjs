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
  net,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { Spaces } = require('./spaces.cjs');
const { Timer } = require('./timer.cjs');
const { AppleBridge } = require('./apple.cjs');
const { GoogleCalendar } = require('./google.cjs');
const { Updater } = require('./updater.cjs');
const { spawn } = require('node:child_process');
const {
  exportRecords,
  previewRecords,
  importRecords,
  validateRecords,
  MAX_BYTES,
} = require('./records.cjs');
const { createExtras } = require('./extras.cjs');
const { withDefaults, pickPreferences } = require('./prefs.cjs');
const { createFold, inside } = require('./mini.cjs');
const brand = require('./brand.cjs');
const { adopt, sweep } = require('./adopt.cjs');
app.setName(brand.name);
// Windows goes by this for the taskbar button, pins and starting at login. Electron would make
// it up from the name; it is given so that it stays the same when the name changes.
if (process.platform === 'win32') app.setAppUserModelId(brand.id);
const testing = !!process.env.FOCUSDESK_TEST;
// The rename test starts the app on a folder of its own in place of the system's one.
if (testing && process.env.ARCHIVE_APP_DATA) app.setPath('appData', process.env.ARCHIVE_APP_DATA);
// The public app uses a separate data directory from the personal build.
app.setPath('userData', path.join(app.getPath('appData'), brand.data));
if (process.env.FOCUSDESK_DATA_DIR) app.setPath('userData', process.env.FOCUSDESK_DATA_DIR);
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
let spaces,
  store,
  timer,
  apple,
  google,
  updater,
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
// Spaces that were written to a backup file since the app started, and where: a space can only
// be deleted once its backup is there.
const backups = new Map();
/**
 * Records kept under an earlier name of the app come along the first time this name starts. If
 * they cannot be brought over the app closes instead of opening empty, which would look like
 * everything was lost; they are still where they were, and the next start tries again.
 */
function carryOver() {
  if (process.env.FOCUSDESK_DATA_DIR) return true;
  try {
    adopt({ root: app.getPath('appData'), to: brand.data, from: brand.before.data });
    return true;
  } catch (error) {
    dialog.showErrorBox(
      brand.name,
      `예전 기록을 새 폴더로 가져오지 못해 앱을 닫아요. 기록은 원래 폴더에 그대로 있어요. 잠시 뒤 다시 실행해 주세요.\n\n${error?.message || error}`,
    );
    return false;
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else if (!carryOver()) app.exit(1);
else {
  app.on('second-instance', (_event, argv) => {
    showMain();
    if (argv.includes('--show-widget')) showWidget();
  });
  app
    .whenReady()
    .then(() => {
      fs.mkdirSync(app.getPath('userData'), { recursive: true });
      // The records are kept in spaces; `store` is always the one that is open.
      spaces = new Spaces(app.getPath('userData'));
      store = spaces.store;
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
      // Updates: downloaded and applied on Windows, announced on macOS. Development runs and tests
      // never ask GitHub; tests point it at a fake one.
      const fakeUpdates = testing ? process.env.ARCHIVE_UPDATE_BASE : '';
      const updatePlatform = (testing && process.env.ARCHIVE_UPDATE_PLATFORM) || process.platform;
      updater = new Updater({
        version: app.getVersion(),
        userData: app.getPath('userData'),
        target: (testing && process.env.ARCHIVE_UPDATE_TARGET) || path.dirname(process.execPath),
        // The program as it is installed. It is this version's own name unless the person has
        // renamed the file, and then it is that file the update has to replace.
        program:
          app.isPackaged && !testing
            ? path.basename(process.execPath, path.extname(process.execPath))
            : brand.program,
        mode:
          !app.isPackaged && !fakeUpdates
            ? 'none'
            : updatePlatform === 'win32'
              ? 'auto'
              : updatePlatform === 'darwin'
                ? 'manual'
                : 'none',
        base: fakeUpdates || undefined,
        fetch: testing ? globalThis.fetch : (url, options) => net.fetch(url, options),
        spawn: testing ? null : spawn,
        onChange: () => broadcast(),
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
      // What an earlier name of the app had downloaded is cleared once the helper that put this
      // version in place has had time to close.
      if (!process.env.FOCUSDESK_DATA_DIR)
        setTimeout(
          () => sweep({ root: app.getPath('appData'), to: brand.data, from: brand.before.data }),
          5000,
        ).unref();
      if (process.argv.includes('--show-widget')) showWidget();
      if (appleOn())
        apple
          .sync()
          .then(broadcast)
          .catch(() => broadcast());
      syncGoogle(true);
      // A quarter of a minute after starting, then every six hours.
      if (!testing) {
        const look = () => {
          if (withDefaults(store.getSetting('preferences', {})).autoUpdate) void updater.check();
        };
        setTimeout(look, 15000);
        setInterval(look, 6 * 60 * 60 * 1000);
      }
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
// The workspace is light or dark as chosen in settings, or as the system is: ink for the caption
// buttons, paper behind the page. ARCHIVE_THEME=light or dark wins, e.g. for taking pictures of both.
const ink = () => (nativeTheme.shouldUseDarkColors ? '#adadab' : '#666664');
const paper = () => (nativeTheme.shouldUseDarkColors ? '#1d1d1d' : '#ffffff');
// The strip along the top that moves the window; the caption buttons sit in it.
const STRIP = 32;
function applyAppearance() {
  const forced = process.env.ARCHIVE_THEME;
  // Every window's page follows this, the mini timer's too.
  nativeTheme.themeSource = ['light', 'dark'].includes(forced)
    ? forced
    : withDefaults(store.getSetting('preferences', {})).theme;
  syncChrome();
}
function syncChrome() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(paper());
    if (!isMac)
      mainWindow.setTitleBarOverlay({ color: '#00000000', symbolColor: ink(), height: STRIP });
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
    update: updater.publicState(),
    widgetVisible: !!widget && !widget.isDestroyed() && widget.isVisible(),
    spaces: { current: spaces.index.current, stats: spaces.stats(), list: spaces.list() },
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
/**
 * Opens another space. A session being timed belongs to the space it was started in, so it is
 * saved there first, as it is when another task is chosen. Returns whether one was saved.
 */
function openSpace(id) {
  if (id === spaces.index.current) return false;
  if (!spaces.find(id)) throw new Error('워크스페이스를 찾을 수 없어요.');
  // What Apple's reminders bring in belongs to the space the sync began in.
  if (apple.busy)
    throw new Error('미리알림을 맞추는 중이에요. 끝난 뒤에 워크스페이스를 바꿔 주세요.');
  const saved = !!(timer.state && stopSession());
  extras.clearBreak();
  pendingRecordImport = null;
  spaces.open(id);
  timer.load();
  // Apple's lists and calendars are tied to a space; one that has none shows none.
  if (appleOn())
    apple
      .sync()
      .then(broadcast)
      .catch(() => broadcast());
  else apple.state = { ...apple.state, events: [], lastSync: null, error: null };
  return saved;
}
/** A name that every file system takes, for the backup a space is written to. */
const fileName = (name) =>
  name
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 40) || 'space';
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
        titleBarOverlay: { color: '#00000000', symbolColor: ink(), height: STRIP },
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
    title: brand.name,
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
  if (testing) return;
  // The pointer leaves the bar for the menu: the bar waits for the menu to close.
  fold.hold('menu', true);
  Menu.buildFromTemplate(template).popup({
    window: widget,
    callback: () => fold.hold('menu', false),
  });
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
/**
 * The Windows taskbar is topmost too and comes up over anything when it is clicked, without the
 * mini timer ever losing focus. While the timer reaches over the taskbar or a screen's edge it
 * takes its place back every second; inside the usable area nothing needs doing.
 */
let topGuard = null;
function guardTop() {
  clearInterval(topGuard);
  topGuard = null;
  if (isMac) return;
  topGuard = setInterval(() => {
    if (!widget || widget.isDestroyed()) {
      clearInterval(topGuard);
      topGuard = null;
      return;
    }
    if (!widget.isVisible()) return;
    const bounds = widget.getBounds(),
      area = screen.getDisplayMatching(bounds).workArea;
    if (
      bounds.x < area.x ||
      bounds.y < area.y ||
      bounds.x + bounds.width > area.x + area.width ||
      bounds.y + bounds.height > area.y + area.height
    )
      widget.moveTop();
  }, 1000);
}
// The mini timer is a bar, 320 × 40 as it was designed. Any edge or corner drags it to another
// size: its height sets how big everything in it is drawn, extra width goes to the task's name.
const WIDGET = { width: 320, height: 40 },
  // Never drawn smaller than it was designed: only a little shorter along its length.
  WIDGET_MIN = { width: 288, height: 40 },
  WIDGET_MAX = { width: 1440, height: 120 },
  // The bar's parts need this much width for each unit of height, and gain nothing past the other.
  WIDGET_NARROWEST = 7.2,
  WIDGET_WIDEST = 16,
  // Pushed past a screen's edge, this much of it stays on the screen so it can be pulled back.
  WIDGET_VISIBLE = 48;
const clampSize = (value, min, max) => Math.round(Math.min(max, Math.max(min, value)));
/** A size the bar can be drawn at: tall enough to read, and long enough for its height. */
function widgetSize(width, height) {
  const tall = clampSize(height, WIDGET_MIN.height, WIDGET_MAX.height);
  return {
    width: clampSize(
      width,
      Math.max(WIDGET_MIN.width, tall * WIDGET_NARROWEST),
      Math.min(WIDGET_MAX.width, tall * WIDGET_WIDEST),
    ),
    height: tall,
  };
}
/** Keeps a part of the mini timer on the screen it is mostly on; the rest may hang off. */
function reachable(bounds) {
  const area = screen.getDisplayMatching(bounds).bounds;
  return {
    ...bounds,
    x: Math.min(
      Math.max(bounds.x, area.x - bounds.width + WIDGET_VISIBLE),
      area.x + area.width - WIDGET_VISIBLE,
    ),
    // The top stays on the screen: that is where it is picked up again.
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - WIDGET_VISIBLE),
  };
}
/**
 * The size kept from last time. Sizes of the earlier mini timer, which had another shape, are
 * kept under another name and are not read: the bar starts at the size it was designed at.
 */
function savedWidgetSize() {
  const saved = store.getSetting('miniBounds');
  if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height))
    return widgetSize(saved.width, saved.height);
  return { ...WIDGET };
}
/**
 * Folding. While the pointer is away only the bar's left end is drawn: a mark, 42 wide for every
 * 40 of height. The window keeps its size and place, so nothing jumps when the bar opens under
 * the pointer; folded, it lets clicks through to whatever is under its see-through part.
 */
const MARK = 42 / 40,
  // Around the mark the window takes clicks again a little before the pointer arrives.
  MARK_REACH = 12,
  LOOK_MS = 50;
const fold = createFold();
let looking = null,
  clickThrough = false,
  // Tests put the pointer where they need it; until they do, nothing folds under them.
  testPointer = null;
const pointer = () => (testing ? testPointer : screen.getCursorScreenPoint());
const foldingOn = () => withDefaults(store.getSetting('preferences', {})).miniFold;
/** Where the mark is drawn for a bar: its left end, or the screen's edge if that end hangs off. */
function markOf(bounds) {
  const width = Math.round(bounds.height * MARK),
    area = screen.getDisplayMatching(bounds).bounds;
  return {
    x: Math.min(Math.max(bounds.x, area.x), bounds.x + bounds.width - width),
    y: bounds.y,
    width,
    height: bounds.height,
  };
}
/** Tells the mini timer's page what to draw: the bar, or the mark and how far along the bar. */
function drawFold() {
  if (!widget || widget.isDestroyed()) return;
  const bounds = widget.getBounds();
  widget.webContents.send(
    'focusdesk:fold',
    fold.open ? null : { shift: markOf(bounds).x - bounds.x },
  );
}
/** Opens the bar now and keeps it for a moment: it has just appeared, or was asked for. */
function greetWidget() {
  fold.greet();
  drawFold();
  lookAtPointer();
}
function lookAtPointer() {
  if (!widget || widget.isDestroyed()) return;
  const point = pointer(),
    bounds = widget.getBounds(),
    mark = markOf(bounds);
  if (widget.isVisible() && fold.look(point, bounds, mark)) drawFold();
  const through = !fold.open && !fold.folding && !inside(mark, point, MARK_REACH);
  if (through === clickThrough) return;
  clickThrough = through;
  widget.setIgnoreMouseEvents(through);
}
function watchPointer() {
  clearInterval(looking);
  clickThrough = false;
  fold.hold('pinned', !foldingOn());
  looking = setInterval(lookAtPointer, LOOK_MS);
}
function saveWidgetBounds() {
  if (!widget || widget.isDestroyed()) return;
  store.setSetting('miniBounds', widget.getBounds());
}
function setWidgetBounds(bounds, save) {
  if (!widget || widget.isDestroyed()) return;
  widget.setBounds(reachable(bounds));
  // Folded, the mark is drawn where the bar's left end is now.
  drawFold();
  keepOnTop();
  if (save) saveWidgetBounds();
}
/**
 * Drags an edge or corner: `edge` names the sides that move (n, e, s, w), `from` is the window as
 * the drag began, dx and dy how far the pointer has gone. The opposite sides stay where they are.
 */
function resizeWidget(edge, from, dx, dy, save) {
  if (
    !widget ||
    widget.isDestroyed() ||
    typeof edge !== 'string' ||
    !/^[nesw]{1,2}$/.test(edge) ||
    !from ||
    ![from.x, from.y, from.width, from.height, dx, dy].every(Number.isFinite)
  )
    return;
  // The bar stays open while an edge is dragged, wherever the pointer goes meanwhile.
  fold.hold('resize', !save);
  let width = from.width,
    height = from.height;
  if (edge.includes('e')) width += dx;
  if (edge.includes('w')) width -= dx;
  if (edge.includes('s')) height += dy;
  if (edge.includes('n')) height -= dy;
  ({ width, height } = widgetSize(width, height));
  setWidgetBounds(
    {
      x: Math.round(edge.includes('w') ? from.x + from.width - width : from.x),
      y: Math.round(edge.includes('n') ? from.y + from.height - height : from.y),
      width,
      height,
    },
    save,
  );
}
/** Ctrl + wheel and the menu: a new size from the top-left corner, keeping the shape. */
function scaleWidget(factor, save) {
  if (!widget || widget.isDestroyed() || !Number.isFinite(factor)) return;
  const bounds = widget.getBounds();
  const ratio = Math.min(
    Math.max(factor, WIDGET_MIN.width / bounds.width, WIDGET_MIN.height / bounds.height),
    WIDGET_MAX.width / bounds.width,
    WIDGET_MAX.height / bounds.height,
  );
  setWidgetBounds({ ...bounds, ...widgetSize(bounds.width * ratio, bounds.height * ratio) }, save);
}
/** Back to the bar it was designed as, where it is; closed, it opens that size next time. */
function resetWidgetSize() {
  if (widget && !widget.isDestroyed()) setWidgetBounds({ ...widget.getBounds(), ...WIDGET }, true);
  else store.setSetting('miniBounds', { ...(store.getSetting('miniBounds') || {}), ...WIDGET });
}
function showWidget() {
  if (widget && !widget.isDestroyed()) {
    widget.show();
    greetWidget();
    keepOnTop();
    broadcast();
    return;
  }
  // Default corner: under the macOS menu bar, or above the Windows taskbar clear of other apps' caption buttons.
  const area = screen.getPrimaryDisplay().workArea,
    size = savedWidgetSize();
  // Where it was left; the earlier mini timer's place stands in until this one has been moved.
  const saved =
    store.getSetting('miniBounds') ||
    store.getSetting('widgetBounds') ||
    store.getSetting('widgetPosition');
  // Where it was left, even hanging off an edge, as long as enough of it is on a screen still
  // connected; otherwise the default corner.
  const visible = (d) =>
    Math.min(saved.x + size.width, d.bounds.x + d.bounds.width) - Math.max(saved.x, d.bounds.x) >=
      WIDGET_VISIBLE &&
    saved.y >= d.bounds.y &&
    saved.y <= d.bounds.y + d.bounds.height - WIDGET_VISIBLE;
  const candidate =
    saved &&
    Number.isFinite(saved.x) &&
    Number.isFinite(saved.y) &&
    screen.getAllDisplays().some(visible)
      ? { x: saved.x, y: saved.y }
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
    // The bar has rounded corners, so the window around them is see-through. macOS draws its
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
  fold.greet();
  watchPointer();
  widget.once('ready-to-show', () => {
    widget.showInactive();
    // Open for a moment from when it can be seen; then it folds to its mark.
    fold.greet();
    keepOnTop();
    broadcast();
  });
  widget.on('moved', () => {
    if (!widget || widget.isDestroyed()) return;
    // It may hang off a screen's edge, over the taskbar too (it stays above it); pushed so far
    // that it would be lost, a strip of it is brought back.
    const bounds = widget.getBounds(),
      kept = reachable(bounds);
    if (kept.x !== bounds.x || kept.y !== bounds.y) widget.setPosition(kept.x, kept.y);
    drawFold();
    saveWidgetBounds();
    keepOnTop();
  });
  // Another app taking the focus can push a topmost window down on Windows; take the place back.
  widget.on('blur', keepOnTop);
  guardTop();
  widget.on('closed', () => {
    clearInterval(topGuard);
    topGuard = null;
    clearInterval(looking);
    looking = null;
    fold.reset();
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
  tray.setToolTip(brand.name);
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
      ? `${brand.name} · ${(store.task(t.taskId)?.title || '업무').slice(0, 40)} · ${t.status === 'paused' ? '일시정지 · ' : ''}${t.mode === 'pomo' ? `${Math.ceil(sec / 60)}분 남음` : `${Math.floor(sec / 60)}분 경과`}`
      : brand.name;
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
      { label: `${brand.name} 열기`, click: showMain },
      { label: '미니 타이머', click: showWidget },
      { type: 'separator' },
      {
        label: t?.status === 'running' ? '일시정지' : '계속하기',
        enabled: !!t,
        click: () => (timer.state?.status === 'running' ? timer.pause() : timer.resume()),
      },
      { label: '세션 종료', enabled: !!t, click: () => stopSession() },
      { type: 'separator' },
      { label: `${brand.name} 종료`, click: () => app.quit() },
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
            { label: '메인 앱 열기', click: showMain },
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
            // Moving on to another task without opening the main window.
            { label: '업무 바꾸기', submenu: [...widgetProjects()] },
            { type: 'separator' },
            {
              label: '항상 펼쳐 두기',
              type: 'checkbox',
              checked: !foldingOn(),
              click: () => {
                store.updatePreferences({ miniFold: !foldingOn() });
                fold.hold('pinned', !foldingOn());
                broadcast();
              },
            },
            { label: '기본 크기로 되돌리기', click: resetWidgetSize },
            { label: '위젯 숨기기', click: () => widget?.close() },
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
        // Tests stand in for the pointer: a point on the screen, or nothing for one that cannot
        // be read. The answer says how the mini timer stands.
        case 'test:pointer':
          if (!testing) throw new Error('지원하지 않는 요청이에요.');
          if ('x' in p || 'clear' in p)
            testPointer = Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
          return { folded: !fold.open, clickThrough };
        // The mark was clicked, or reached with the keyboard.
        case 'widget:open':
          if (event.sender.id !== widget?.webContents.id) break;
          if (fold.openNow()) drawFold();
          lookAtPointer();
          return null;
        // The page keeps the bar open while the keyboard is in it or it shows an error.
        case 'widget:hold':
          if (event.sender.id !== widget?.webContents.id) break;
          fold.hold('page', !!p.on);
          return null;
        case 'main:show':
          showMain();
          break;
        // Dragging an edge or a corner sends sizes as it goes and saves the last one.
        case 'widget:resize':
          if (event.sender.id !== widget?.webContents.id) break;
          resizeWidget(p.edge, p.from, Number(p.dx), Number(p.dy), !!p.save);
          return null;
        case 'widget:scale':
          if (event.sender.id !== widget?.webContents.id) break;
          scaleWidget(Number(p.factor), !!p.save);
          return null;
        case 'widget:reset-size':
          resetWidgetSize();
          break;
        case 'update:check':
          result = await updater.check({ manual: true });
          break;
        // Quits and comes back as the new version. A session being timed is paused first, as on
        // any quit, and can be resumed after.
        case 'update:apply': {
          if (event.sender.id !== mainWindow?.webContents.id) break;
          if (updater.state.status !== 'ready') throw new Error('적용할 새 버전이 없어요.');
          if (timer.state?.status === 'running' && !testing) {
            const { response } = await dialog.showMessageBox(mainWindow, {
              type: 'question',
              buttons: ['다시 시작', '나중에'],
              defaultId: 0,
              cancelId: 1,
              message: `${updater.state.latest} 버전으로 다시 시작할까요?`,
              detail: '측정 중인 세션은 일시정지해 두고, 다시 켜지면 이어서 측정할 수 있어요.',
            });
            if (response !== 0) return null;
          }
          const plan = updater.apply({ relaunch: true });
          if (testing) return plan;
          if (plan)
            setImmediate(() => {
              app.quit();
              // The new version is copied in only once this one is gone. Everything worth
              // keeping is saved as quitting starts, so a quit that stalls is cut short.
              setTimeout(() => app.exit(0), 8000);
            });
          return null;
        }
        case 'update:open':
          void shell.openExternal(updater.state.url);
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
          fold.hold('pinned', !foldingOn());
          if (p.autoUpdate === true && !testing) void updater.check();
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
        case 'plan:move': {
          const before = store.plan(String(p.id || ''));
          const plan = (await extras.command('plan:move', p)).result;
          result = plan;
          // Its copy in Google Calendar is made again at the new time; the plan moves either way.
          if (before?.googleEventId && google.enabled())
            try {
              await google.deletePlan(before);
              store.linkPlan(plan.id, { googleEventId: '', googleCalendarId: '' });
              result = store.linkPlan(plan.id, await google.addPlan(plan, store.task(plan.taskId)));
              syncGoogle(true);
            } catch (error) {
              result = { ...store.plan(plan.id), googleError: error.message };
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
            defaultPath: path.join(app.getPath('documents'), `${brand.file}-focus-${stamp}.json`),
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
        // Spaces are made, opened and removed from the main window only.
        case 'space:open':
        case 'space:add':
        case 'space:rename':
        case 'space:export':
        case 'space:import':
        case 'space:delete':
        case 'space:stats': {
          if (event.sender.id !== mainWindow?.webContents.id)
            throw new Error('메인 앱에서 워크스페이스를 바꿔 주세요.');
          if (command === 'space:open') result = { saved: openSpace(text(p.id, 100)) };
          else if (command === 'space:add') {
            // Checked before anything is made: a goal is optional, a wrong one is not.
            const goal = store.validateGoal(
              p.goalName ?? '',
              p.goalDate ?? '',
              p.goalEndDate ?? '',
            );
            const colour = pickPreferences({ pointColor: p.pointColor });
            const made = spaces.add(p.name);
            const saved = openSpace(made.id);
            if (goal.name)
              store.setSetting('preferences', {
                ...store.getSetting('preferences', {}),
                goalName: goal.name,
                goalDate: goal.date,
                goalEndDate: goal.endDate,
              });
            // The colour it is marked in, where one was chosen with its name.
            if (colour.pointColor) store.updatePreferences(colour);
            result = { id: made.id, saved };
          } else if (command === 'space:rename') result = spaces.rename(text(p.id, 100), p.name);
          else if (command === 'space:export') {
            const space = spaces.find(text(p.id, 100));
            if (!space) throw new Error('워크스페이스를 찾을 수 없어요.');
            const stamp = new Date().toLocaleDateString('sv-SE');
            const chosen = await dialog.showSaveDialog(mainWindow, {
              title: '워크스페이스 내보내기',
              defaultPath: path.join(
                app.getPath('documents'),
                `${brand.file}-${fileName(space.name)}-${stamp}.zip`,
              ),
              filters: [{ name: `${brand.name} 워크스페이스`, extensions: ['zip'] }],
            });
            if (chosen.canceled || !chosen.filePath) return null;
            spaces.exportTo(space.id, chosen.filePath, { version: app.getVersion() });
            backups.set(space.id, chosen.filePath);
            return { name: space.name, path: chosen.filePath };
          } else if (command === 'space:import') {
            const chosen = await dialog.showOpenDialog(mainWindow, {
              title: '워크스페이스 가져오기',
              properties: ['openFile'],
              filters: [{ name: `${brand.name} 워크스페이스`, extensions: ['zip'] }],
            });
            if (chosen.canceled || !chosen.filePaths.length) return null;
            result = await spaces.importFrom(chosen.filePaths[0]);
          } else if (command === 'space:delete') {
            const id = text(p.id, 100),
              backup = backups.get(id);
            // The backup comes first, and has to be there still. Only a space with nothing in
            // it goes without one.
            if (
              !spaces.list().find((space) => space.id === id)?.empty &&
              (!backup || !fs.existsSync(backup))
            )
              throw new Error('먼저 이 워크스페이스를 ZIP 파일로 내보내 주세요.');
            // Into the recycle bin, where the system keeps it a while longer.
            await spaces.remove(id, testing ? undefined : (file) => shell.trashItem(file));
            backups.delete(id);
            result = null;
          } else {
            const chosen = spaces.setStats(p.ids);
            broadcast();
            return spaces.records(chosen);
          }
          break;
        }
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
  // A new version waiting is put in place as the app closes; it opens next time it is started.
  if (!testing && updater?.state.status === 'ready') updater.apply({ relaunch: false });
  extras?.dispose();
  if (timer?.state) timer.pause();
  clearInterval(tickHandle);
  clearInterval(syncHandle);
});
app.on('will-quit', () => {
  spaces?.close();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
