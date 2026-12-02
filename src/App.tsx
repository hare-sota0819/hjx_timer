import MiniTimer from './MiniTimer';
import SessionForm from './SessionForm';
import PlanForm from './PlanForm';
import Onboarding from './Onboarding';
import UsageGuide from './UsageGuide';
import Stats, { useAutoExport } from './Stats';
import StudySettings, { modeDefaults } from './StudySettings';
import TaskDialog from './TaskDialog';
import TemplateDialog, { DatesDialog } from './TemplateDialog';
import TimerPanel from './TimerPanel';
import TaskPicker, { SWITCH, type PickerState } from './TaskPicker';
import GoogleSettings from './GoogleSettings';
import UpdateSettings, { updateLine } from './UpdateSettings';
import CalendarView from './CalendarView';
import ContextMenu, { menuPoint, type MenuState } from './ContextMenu';
import { PeriodField } from './DateField';
import { useDraft } from './draft';
import { overlayOpen } from './overlay';
import {
  ArchiveView,
  DayHeader,
  DayRecords,
  SearchView,
  Sidebar,
  TasksView,
  Timeline,
  type Ctx,
} from './Workspace';
import { MARKS, Mark, Modal, SWATCHES } from './ui';
import { dayQueue } from './queue';
import { playSound } from './sound';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react';
import type {
  Plan,
  Project,
  Task,
  Session,
  Snapshot,
  DialogState,
  SettingsPage,
  TemplateSummary,
  TimerState,
} from './types';
import { isMac, deviceName, keyLabel, settingsLabel } from './platform';
import {
  clock,
  dayKey,
  fromDay,
  dayRange,
  duration,
  shortDuration,
  elapsed,
  segments,
  secondsInDay,
  timeOf,
  dueLabel,
  errors,
  countdownStep,
  completionDay,
  taskVisibleOnDay,
  goalCountdown,
  goalPeriod,
  recordDay,
  setDayStartHour,
  getDayStartHour,
  sortTasks,
} from './utils';
const api = window.focusdesk;
const isWidget = new URLSearchParams(location.search).has('widget');
// The mini timer's window is transparent around its rounded corners.
if (isWidget) document.documentElement.classList.add('widget');
/** What loading a make-up reports: how many tasks, and which still need their dates. */
type Loaded = { added: number; undated: string[] };
// Below this width the project list is a drawer; it must match the stylesheet.
const NARROW = '(max-width: 1039px)';
const HIDDEN_KEY = 'archive:sidebar-hidden';
function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query),
      update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}
export default function App() {
  const [data, setData] = useState<Snapshot | null>(null),
    [error, setError] = useState(''),
    [toast, setToast] = useState(''),
    [now, setNow] = useState(Date.now()),
    [selectedId, setSelectedId] = useState<string | null>(null),
    [openFolders, setOpenFolders] = useState<Set<string>>(new Set()),
    [showTimer, setShowTimer] = useState(true),
    [mode, setMode] = useState<'pomo' | 'free'>('pomo'),
    [minutes, setMinutes] = useState('30'),
    [day, setDay] = useState(dayKey(new Date())),
    [dialog, setDialog] = useState<DialogState>(null),
    [search, setSearch] = useState(''),
    [view, setView] = useState<'timeline' | 'calendar' | 'tasks' | 'stats' | 'archive'>('timeline'),
    [busy, setBusy] = useState(false),
    [showPastCompleted, setShowPastCompleted] = useState(false),
    // The project list as a drawer over the workspace: in a narrow window, or when it was put
    // away. 'hover' is a look that goes away by itself; 'pinned' stays until it is closed.
    [sidebar, setSidebar] = useState<false | 'hover' | 'pinned'>(false),
    [sidebarHidden, setSidebarHidden] = useState(() => {
      try {
        return localStorage.getItem(HIDDEN_KEY) === '1';
      } catch {
        return false;
      }
    }),
    [menu, setMenu] = useState<MenuState | null>(null),
    // The list for moving to another task, while it is open.
    [picker, setPicker] = useState<PickerState | null>(null),
    // The session that just ended: its summary stays in the panel until something else starts.
    [finished, setFinished] = useState<Session | null>(null);
  // A session started outside this window (the mini timer, the queue) brings its task into view.
  const timedTask = useRef<string | null>(null);
  useEffect(() => {
    const id = data?.timer?.taskId || null;
    if (id && id !== timedTask.current && !isWidget) setSelectedId(id);
    timedTask.current = id;
  }, [data?.timer?.taskId]);
  const timerMemory = useRef<{ last: TimerState | null; ended: TimerState | null }>({
    last: null,
    ended: null,
  });
  const soundRef = useRef({ sound: 'system', volume: 60 });
  const narrow = useMedia(NARROW),
    drawer = narrow || sidebarHidden;
  const toggleRef = useRef<HTMLButtonElement>(null),
    searchRef = useRef<HTMLInputElement>(null),
    hoverTimer = useRef<number | undefined>(undefined),
    shortcut = useRef<(event: KeyboardEvent) => void>(() => {});
  // The day boundary and alert sound follow the settings in every snapshot, before anything renders from it.
  useEffect(() => {
    if (!api) {
      setError('데스크톱 앱에서 실행해 주세요.');
      return;
    }
    const update = (s: Snapshot) => {
      setDayStartHour(s.settings.dayStartHour);
      soundRef.current = { sound: s.settings.sound, volume: s.settings.soundVolume };
      setData(s);
      setNow(Date.now());
    };
    const off = api.onState(update),
      notice = api.onNotice(setToast),
      sound = isWidget
        ? () => {}
        : api.onSound(() => playSound(soundRef.current.sound, soundRef.current.volume));
    api
      .command<Snapshot>('snapshot')
      .then((s) => {
        update(s);
        setDay(recordDay(Date.now()));
        setOpenFolders(new Set(s.projects.map((p) => p.id)));
        if (s.timer) {
          setSelectedId(s.timer.taskId);
          setMode(s.timer.mode);
          setMinutes(String(s.timer.targetSeconds / 60 || 30));
        }
      })
      .catch((e) => setError(errors(e)));
    const interval = setInterval(() => setNow(Date.now()), 250);
    return () => {
      off();
      notice();
      sound();
      clearInterval(interval);
    };
  }, []);
  useEffect(() => {
    if (
      data &&
      selectedId &&
      !data.tasks.some(
        (t) =>
          t.id === selectedId &&
          !t.archived &&
          data.projects.some((p) => p.id === t.projectId && !p.archived),
      )
    )
      setSelectedId(null);
  }, [data, selectedId]);
  useEffect(() => {
    if (selectedId && showTimer) document.querySelector('.insights')?.scrollTo({ top: 0 });
  }, [selectedId, showTimer]);
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(''), 5500);
    return () => clearTimeout(timeout);
  }, [toast]);
  // The start form follows the default mode and length from settings until a session is running.
  useEffect(() => {
    if (data && !data.timer) {
      setMode(data.settings.defaultMode);
      setMinutes(String(data.settings.defaultMinutes));
    }
  }, [data?.settings.defaultMode, data?.settings.defaultMinutes]);
  useEffect(() => {
    if (!data) return;
    const memory = timerMemory.current;
    if (data.timer) {
      if (memory.last?.id !== data.timer.id) setFinished(null);
      memory.ended = null;
    } else if (memory.last) memory.ended = memory.last;
    memory.last = data.timer;
    const ended = memory.ended;
    if (!ended) return;
    const session = data.sessions.find(
      (s) =>
        s.id === ended.id ||
        (s.taskId === ended.taskId && Math.abs(s.startedAt - ended.startedAt) < 2000),
    );
    if (session) {
      // A session stopped within a minute was a false start; it gets no summary.
      if (session.seconds >= 60) setFinished(session);
      memory.ended = null;
    }
  }, [data?.timer?.id, data?.sessions.length]);
  // Light, dark, or whatever the system is set to; the stylesheet reads the result from the root element.
  const appearance = data?.settings.appearance ?? 'system';
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme =
        appearance === 'system' ? (media.matches ? 'dark' : 'light') : appearance;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [appearance]);
  useEffect(() => {
    if (!sidebar) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !overlayOpen()) setSidebar(false);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [sidebar]);
  // A drawer opened by resting the pointer on its button closes by itself, but only once the
  // pointer is well clear of it: overshooting the edge by a little must not take the list away.
  useEffect(() => {
    if (sidebar !== 'hover') return;
    const SLACK = 72;
    let timer: number | undefined;
    const near = (x: number, y: number) =>
      // A menu opened from the list keeps it there.
      overlayOpen() ||
      [document.querySelector('.sidebar'), toggleRef.current].some((element) => {
        const rect = element?.getBoundingClientRect();
        return (
          !!rect &&
          x >= rect.left - SLACK &&
          x <= rect.right + SLACK &&
          y >= rect.top - SLACK &&
          y <= rect.bottom + SLACK
        );
      });
    const stay = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const leave = (after: number) => {
      if (timer === undefined)
        timer = window.setTimeout(
          () => setSidebar((now) => (now === 'hover' ? false : now)),
          after,
        );
    };
    const move = (event: PointerEvent) =>
      near(event.clientX, event.clientY) ? stay() : leave(280);
    // Out of the window altogether, e.g. over the title bar: wait a little longer.
    const out = () => leave(700);
    document.addEventListener('pointermove', move);
    document.documentElement.addEventListener('pointerleave', out);
    return () => {
      stay();
      document.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', out);
    };
  }, [sidebar]);
  useEffect(() => {
    if (!drawer) setSidebar(false);
  }, [drawer]);
  useEffect(() => {
    try {
      localStorage.setItem(HIDDEN_KEY, sidebarHidden ? '1' : '0');
    } catch {
      /* the list simply comes back next time */
    }
  }, [sidebarHidden]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => shortcut.current(event);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  useAutoExport(isWidget ? null : data);
  async function run<T = unknown>(name: string, payload?: unknown): Promise<T | undefined> {
    try {
      return await api.command<T>(name, payload);
    } catch (e) {
      setError(errors(e));
      return undefined;
    }
  }
  /** Runs one action at a time and resolves to whether it went through. */
  async function act(fn: () => Promise<void>) {
    if (busy) return false;
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errors(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return (
      <div className="loading">
        <h1>archive</h1>
        <p>{error || '당신의 작업 공간을 여는 중…'}</p>
      </div>
    );
  const current = data.timer,
    selected = data.tasks.find((t) => t.id === selectedId),
    activeTask = data.tasks.find((t) => t.id === current?.taskId),
    project = data.projects.find((p) => p.id === selected?.projectId),
    activeProject = data.projects.find((p) => p.id === activeTask?.projectId),
    currentElapsed = elapsed(current, now);
  const activeProjects = data.projects.filter((p) => !p.archived && !p.isInbox);
  const allTasks = data.tasks.filter(
      (t) => !t.archived && data.projects.some((p) => p.id === t.projectId && !p.archived),
    ),
    pendingTasks = allTasks.filter((t) => !t.completed),
    matching = (t: Task) =>
      `${t.title} ${t.tags.join(' ')} ${data.projects.find((p) => p.id === t.projectId)?.name}`
        .toLowerCase()
        .includes(search.toLowerCase());
  const activeSegments = segments(current, now),
    sessionsToday = data.sessions.filter((s) => secondsInDay(s, day) > 0),
    liveToday = secondsInDay({ segments: activeSegments }, day),
    totalToday = sessionsToday.reduce((sum, s) => sum + secondsInDay(s, day), 0) + liveToday;
  const viewedRange = dayRange(day),
    dayPlans = data.plans.filter(
      (plan) => plan.endAt > viewedRange.start && plan.startAt < viewedRange.end,
    );
  const focusMinutes = Math.floor(totalToday / 60),
    focusTimeLabel = `${Math.floor(focusMinutes / 60)}시간 ${focusMinutes % 60}분`;
  const workedIds = new Set(sessionsToday.map((s) => s.taskId));
  if (current && liveToday > 0) workedIds.add(current.taskId);
  const visibleOnDay = (t: Task) => taskVisibleOnDay(t, day, recordDay(now), workedIds.has(t.id));
  const performedTasks = data.tasks.filter(
    (t) => (workedIds.has(t.id) || completionDay(t) === day) && matching(t),
  );
  const dayTaskSeconds = (id: string) =>
    sessionsToday.filter((s) => s.taskId === id).reduce((sum, s) => sum + secondsInDay(s, day), 0) +
    (current?.taskId === id ? liveToday : 0);
  const taskSeconds = (id: string) =>
    data.sessions.filter((s) => s.taskId === id).reduce((sum, s) => sum + s.seconds, 0) +
    (current?.taskId === id ? currentElapsed : 0);
  const projectSeconds = (id: string) =>
    sessionsToday.reduce(
      (sum, s) =>
        sum +
        (data.tasks.find((t) => t.id === s.taskId)?.projectId === id ? secondsInDay(s, day) : 0),
      0,
    ) + (activeProject?.id === id ? liveToday : 0);
  const timerMode = current?.taskId === selectedId ? current.mode : mode;
  const timerSeconds =
    current?.taskId === selectedId
      ? timerMode === 'pomo'
        ? Math.max(0, current.targetSeconds - currentElapsed)
        : currentElapsed
      : timerMode === 'pomo'
        ? Math.max(0, Number(minutes) || 0) * 60
        : 0;
  const target =
    current?.taskId === selectedId
      ? current.targetSeconds
      : Math.max(1, Number(minutes) || 30) * 60;
  const validMinutes =
    Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 240;
  // Looking at another task never stops the clock; only "전환해 시작" does.
  async function selectTask(t: Task) {
    if (t.archived || data?.projects.find((p) => p.id === t.projectId)?.archived) {
      setSearch('');
      setView('archive');
      return;
    }
    if (t.id !== selectedId) setFinished(null);
    setSelectedId(t.id);
    setShowTimer(true);
    setSidebar(false);
    setOpenFolders((old) => new Set([...old, t.projectId]));
  }
  // "시작" in a list: open the task, and start it straight away when nothing else is being timed.
  async function startTask(t: Task) {
    await selectTask(t);
    if (current || t.completed || t.archived || !data) return;
    await act(async () => {
      await api.command('timer:start', {
        taskId: t.id,
        mode: data.settings.defaultMode,
        minutes: data.settings.defaultMinutes,
      });
    });
  }
  async function switchAndStart() {
    if (!selected || selected.completed) return;
    await act(async () => {
      if (current) {
        await api.command('timer:stop');
        setToast('이전 업무의 집중 기록을 저장했어요.');
      }
      await api.command('timer:start', { taskId: selected.id, mode, minutes: Number(minutes) });
    });
  }
  // Moves on to the first unfinished task in today's queue that is not the one on screen.
  async function startNext() {
    if (!data) return;
    const next = dayQueue(data, recordDay(now), recordDay(now)).find(
      (t) => !t.completed && t.id !== selectedId && t.id !== current?.taskId,
    );
    if (!next) return;
    await act(async () => {
      await api.command('queue:next', { skip: selectedId || '' });
      if (current) setToast('이전 업무의 집중 기록을 저장했어요.');
      setSelectedId(next.id);
      setShowTimer(true);
      setOpenFolders((old) => new Set([...old, next.projectId]));
    });
  }
  async function toggleTimer() {
    await act(async () => {
      if (current?.taskId === selectedId)
        await api.command(current.status === 'running' ? 'timer:pause' : 'timer:resume');
      else if (selected && !selected.completed) {
        if (current) await api.command('timer:stop');
        await api.command('timer:start', { taskId: selected.id, mode, minutes: Number(minutes) });
      }
    });
  }
  function shiftDay(amount: number) {
    const date = fromDay(day);
    date.setDate(date.getDate() + amount);
    setDay(dayKey(date));
  }
  const openSettings = () => setDialog({ type: 'settings' });
  const newTask = () =>
    setDialog(
      activeProjects.length
        ? {
            type: 'task',
            projectId: (!project?.isInbox ? project?.id : undefined) || activeProjects[0]?.id,
          }
        : { type: 'project' },
    );
  // Ctrl+B (or the button): shows and hides the project list, whichever form it is in.
  const toggleSidebar = (byKeyboard = false) => {
    clearTimeout(hoverTimer.current);
    if (!narrow) {
      setSidebarHidden(!sidebarHidden);
      setSidebar(false);
      return;
    }
    const open = sidebar !== 'pinned';
    setSidebar(open ? 'pinned' : false);
    if (open && byKeyboard)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>('.sidebar .project-tree button')?.focus(),
      );
  };
  const views = ['timeline', 'calendar', 'tasks', 'stats', 'archive'] as const;
  shortcut.current = (event) => {
    if (!(isMac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
    if (isWidget || !data.onboarded || dialog || overlayOpen()) return;
    const digit = /^Digit([1-5])$/.exec(event.code);
    if (event.code === 'KeyB') toggleSidebar(true);
    else if (event.code === 'KeyN') newTask();
    else if (event.code === 'KeyK' || event.code === 'KeyF') {
      // In a one-column window the search box is behind the timer.
      if (!searchRef.current?.offsetParent) setShowTimer(false);
      requestAnimationFrame(() => {
        searchRef.current?.focus();
        searchRef.current?.select();
      });
    } else if (event.code === 'Comma') openSettings();
    else if (event.code === 'KeyE' && selected) setDialog({ type: 'task', task: selected });
    else if (event.code === 'KeyP') {
      // Under the task's name when the timer shows one, otherwise at the top of the window.
      setShowTimer(true);
      setSidebar(false);
      requestAnimationFrame(() => {
        const anchor = [
          ...document.querySelectorAll<HTMLElement>(`[${SWITCH}="task"], [${SWITCH}="any"]`),
        ].find((element) => element.offsetParent);
        setPicker({
          anchor: anchor || null,
          projectId: anchor?.getAttribute(SWITCH) === 'task' ? selected?.projectId : undefined,
        });
      });
    } else if (digit) {
      setView(views[Number(digit[1]) - 1]);
      setSearch('');
    } else return;
    event.preventDefault();
  };
  if (isWidget)
    return (
      <MiniTimer
        data={data}
        now={now}
        error={error}
        command={(name) => void run(name)}
        clearError={() => setError('')}
      />
    );
  if (!data.onboarded)
    return (
      <Onboarding
        data={data}
        onFinish={async ({ useMode, ...profile }) => {
          await api.command('settings:update', modeDefaults(useMode));
          await api.command('onboarding:done', profile);
        }}
      />
    );
  const today = recordDay(now);
  const chip = !current
    ? ''
    : data.settings.clockDisplay === 'hidden'
      ? '· · ·'
      : clock(
          current.mode === 'pomo' && data.settings.clockDisplay !== 'elapsed'
            ? Math.ceil(current.targetSeconds - currentElapsed)
            : currentElapsed,
        );
  const projectOf = (task?: Task | null) => data.projects.find((p) => p.id === task?.projectId);
  const ctx: Ctx = {
    data,
    now,
    day,
    today,
    current,
    selectedId,
    chip,
    project: projectOf,
    projectName: (task) => {
      const found = projectOf(task);
      return found ? (found.isInbox ? '미분류' : found.name.replace('[Coursework] ', '')) : '';
    },
    selectTask: (task) => void selectTask(task),
    startTask: (task) => void startTask(task),
    open: (next) => {
      setSidebar(false);
      setDialog(next);
    },
    menu: (event, label, items) => {
      event.preventDefault();
      setMenu({ ...menuPoint(event), label, items });
    },
    // Pressing the control that opened the list closes it again.
    pick: (anchor, projectId) =>
      setPicker((old) => (old && old.anchor === anchor ? null : { anchor, projectId })),
    run,
    toast: setToast,
    taskSeconds,
    dayTaskSeconds,
    projectSeconds,
  };
  const summary = finished && data.sessions.some((s) => s.id === finished.id) ? finished : null;
  const tabs: [typeof view, string][] = [
    ['timeline', '타임라인'],
    ['calendar', '달력'],
    ['tasks', '모든 업무'],
    ['stats', '통계'],
    ['archive', '보관한 업무'],
  ];
  return (
    <div
      className={`desktop-app${showTimer ? '' : ' panel-closed'}${sidebar ? ' sidebar-open' : ''}${sidebar === 'pinned' ? ' sidebar-pinned' : ''}${sidebarHidden ? ' sidebar-hidden' : ''}`}
    >
      <header className="titlebar">
        <button
          ref={toggleRef}
          className="button small sidebar-toggle"
          aria-expanded={!!sidebar}
          title={`프로젝트 목록 (${keyLabel('B')})`}
          onPointerEnter={(event) => {
            // Resting on the button is enough; passing over it on the way elsewhere is not.
            if (event.pointerType !== 'mouse' || sidebar) return;
            clearTimeout(hoverTimer.current);
            hoverTimer.current = window.setTimeout(() => setSidebar((now) => now || 'hover'), 120);
          }}
          onPointerLeave={() => clearTimeout(hoverTimer.current)}
          onClick={() => toggleSidebar()}
        >
          프로젝트
        </button>
        <button
          className="workspace-name"
          aria-label="사용자 명 수정"
          title="사용자 이름 수정"
          onClick={() => setDialog({ type: 'profile' })}
        >
          @{data.settings.username || 'archive'}
        </button>
        <div className="titlebar-right">
          <button
            className="goal-button"
            aria-label="목표 수정"
            title={
              data.settings.goalDate
                ? `${data.settings.goalName} · ${goalPeriod(data.settings.goalDate, data.settings.goalEndDate)} · 눌러서 수정`
                : '목표명과 목표 날짜 설정'
            }
            onClick={() => setDialog({ type: 'goal' })}
          >
            {data.settings.goalName && data.settings.goalDate ? (
              <>
                <span>목표</span>
                <strong>{data.settings.goalName}</strong>
                <b>
                  {goalCountdown(
                    data.settings.goalDate,
                    dayKey(new Date(now)),
                    data.settings.goalEndDate,
                  )}
                </b>
              </>
            ) : (
              <span>목표 설정</span>
            )}
          </button>
          {data.settings.googleEnabled && (!isMac || !data.settings.appleEnabled) ? (
            <button
              className="connection-status"
              title="Google 캘린더"
              onClick={() => setDialog({ type: 'settings', page: 'google' })}
            >
              {data.google.error || !data.google.connected
                ? '동기화 확인 필요'
                : data.google.busy
                  ? '동기화 중…'
                  : data.google.lastSync
                    ? `동기화 ${timeOf(data.google.lastSync)}`
                    : '동기화 대기'}
            </button>
          ) : (
            isMac && (
              <button className="connection-status" onClick={openSettings}>
                {data.apple.error
                  ? '동기화 확인 필요'
                  : !data.settings.appleEnabled
                    ? 'Apple 연동 꺼짐'
                    : data.apple.busy
                      ? '동기화 중…'
                      : data.apple.lastSync
                        ? `동기화 ${timeOf(data.apple.lastSync)}`
                        : '동기화 대기'}
              </button>
            )
          )}
          {/* A new version: ready to put in place, or (on a Mac) out on GitHub. */}
          {(data.update.status === 'ready' || data.update.status === 'available') && (
            <button
              className="button small update-button"
              title={updateLine(data.update)}
              onClick={() =>
                void run(
                  data.update.status === 'ready' && data.update.mode === 'auto'
                    ? 'update:apply'
                    : 'update:open',
                )
              }
            >
              {data.update.status === 'ready' && data.update.mode === 'auto'
                ? `새 버전 ${data.update.latest} 적용`
                : `새 버전 ${data.update.latest}`}
            </button>
          )}
          <button
            className="button small mini-button"
            title="항상 위에 떠 있는 작은 타이머"
            onClick={() => void run('widget:show')}
          >
            미니 타이머
          </button>
          <button
            className="button small"
            title={`${settingsLabel} (${keyLabel(',')})`}
            onClick={openSettings}
          >
            {settingsLabel}
          </button>
        </div>
      </header>
      <Sidebar
        ctx={ctx}
        projects={activeProjects}
        tasksOf={(p) =>
          allTasks.filter((t) => t.projectId === p.id && visibleOnDay(t) && matching(t))
        }
        onCollapse={drawer ? undefined : () => setSidebarHidden(true)}
        openFolders={openFolders}
        toggleFolder={(id) =>
          setOpenFolders((old) => {
            const next = new Set(old);
            if (!next.delete(id)) next.add(id);
            return next;
          })
        }
      />
      <button
        className="sidebar-backdrop"
        aria-label="프로젝트 목록 닫기"
        onClick={() => setSidebar(false)}
      />
      <main className="main-content">
        <nav className="main-nav" aria-label="화면">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              className={view === id && !search ? 'active' : ''}
              aria-current={view === id && !search ? 'page' : undefined}
              onClick={() => {
                setView(id);
                setSearch('');
              }}
            >
              {label}
            </button>
          ))}
          <div className="nav-tools">
            <div className="search-box">
              <input
                ref={searchRef}
                aria-label="업무 검색"
                title={`검색 (${keyLabel('K')})`}
                placeholder="업무, 태그 검색"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button aria-label="검색 지우기" onClick={() => setSearch('')}>
                  ×
                </button>
              )}
            </div>
            <button
              className="button primary small"
              aria-label="새 업무"
              title={`새 업무 (${keyLabel('N')})`}
              onClick={newTask}
            >
              + 새 업무
            </button>
          </div>
        </nav>
        <div className="main-view">
          {search ? (
            <SearchView
              ctx={ctx}
              search={search}
              tasks={allTasks.filter(matching)}
              clear={() => setSearch('')}
            />
          ) : view === 'timeline' ? (
            <>
              <DayHeader ctx={ctx} seconds={totalToday} setDay={setDay} />
              <Timeline ctx={ctx} />
              <DayRecords ctx={ctx} performed={performedTasks} sessions={sessionsToday} />
            </>
          ) : view === 'calendar' ? (
            <CalendarView
              ctx={ctx}
              openDay={(key) => {
                setDay(key);
                setView('timeline');
              }}
            />
          ) : view === 'tasks' ? (
            <TasksView
              ctx={ctx}
              tasks={allTasks}
              showPast={showPastCompleted}
              setShowPast={setShowPastCompleted}
            />
          ) : view === 'stats' ? (
            <Stats data={data} now={now} onToast={setToast} onError={setError} />
          ) : (
            <ArchiveView ctx={ctx} />
          )}
        </div>
      </main>
      {showTimer ? (
        <aside className="insights">
          {selected ? (
            <TimerPanel
              ctx={ctx}
              task={selected}
              mode={timerMode}
              setMode={setMode}
              minutes={minutes}
              setMinutes={setMinutes}
              validMinutes={validMinutes}
              seconds={timerSeconds}
              target={target}
              busy={busy}
              finished={summary}
              clearFinished={() => setFinished(null)}
              toggleTimer={() => void toggleTimer()}
              switchAndStart={() => void switchAndStart()}
              startNext={() => void startNext()}
              collapse={() => setShowTimer(false)}
              onTag={setSearch}
            />
          ) : (
            <section className="timer-placeholder" aria-label="집중 타이머">
              <div className="timer-panel-top">
                <span>집중 타이머</span>
                <button className="link push" onClick={() => setShowTimer(false)}>
                  접기
                </button>
              </div>
              {current && activeTask && (
                <button
                  className="panel-strip running-elsewhere"
                  onClick={() => void selectTask(activeTask)}
                >
                  <b className={`chip ${current.status === 'running' ? 'chip-fill' : 'chip-line'}`}>
                    {chip}
                  </b>
                  <span>
                    지금 “{activeTask.title}”{' '}
                    {current.status === 'running' ? '측정 중' : '일시정지'}
                  </span>
                  <u>가기</u>
                </button>
              )}
              <p>업무를 선택하고 집중을 시작하세요.</p>
              {pendingTasks.length > 0 && (
                <button
                  className="button"
                  aria-haspopup="dialog"
                  title={`프로젝트와 업무 목록에서 고르기 (${keyLabel('P')})`}
                  {...{ [SWITCH]: 'any' }}
                  onClick={(event) => ctx.pick(event.currentTarget)}
                >
                  업무 고르기
                </button>
              )}
              <button
                className={`button${pendingTasks.length ? ' quiet' : ''}`}
                onClick={() => {
                  if (pendingTasks[0]) void selectTask(pendingTasks[0]);
                  else
                    setDialog(
                      activeProjects.length
                        ? { type: 'task', projectId: activeProjects[0].id }
                        : { type: 'project' },
                    );
                }}
              >
                {pendingTasks[0]
                  ? '남은 업무 열기'
                  : activeProjects.length
                    ? '+ 첫 업무 추가'
                    : '+ 첫 프로젝트 만들기'}
              </button>
            </section>
          )}
        </aside>
      ) : (
        <button className="panel-tab" onClick={() => setShowTimer(true)}>
          집중 타이머 열기{current ? ` · ${chip}` : ''}
        </button>
      )}
      {/* In a single-column window the workspace and the timer take turns; this is the switch. */}
      <nav className="fold-switch" aria-label="화면 전환">
        <button aria-pressed={!(showTimer && selected)} onClick={() => setShowTimer(false)}>
          작업공간
        </button>
        <button
          aria-pressed={!!(showTimer && selected)}
          disabled={!selected}
          title={selected ? undefined : '업무를 선택하면 열려요'}
          onClick={() => setShowTimer(true)}
        >
          집중 타이머
          {current && (
            <b className={`chip ${current.status === 'running' ? 'chip-fill' : 'chip-line'}`}>
              {chip}
            </b>
          )}
        </button>
      </nav>
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button className="link" aria-label="오류 닫기" onClick={() => setError('')}>
            닫기
          </button>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {dialog?.type === 'guide' && (
        <Modal title="사용 안내" onClose={() => setDialog(null)}>
          <UsageGuide />
        </Modal>
      )}
      {dialog?.type === 'profile' && (
        <ProfileDialog
          username={data.settings.username || ''}
          busy={busy}
          close={() => setDialog(null)}
          save={(username) =>
            act(async () => {
              await api.command('profile:update', { username });
              setDialog(null);
            })
          }
        />
      )}
      {dialog?.type === 'addSession' && (
        <Modal title="집중 세션 추가" onClose={() => setDialog(null)}>
          <SessionForm
            data={data}
            day={day}
            taskId={selectedId || undefined}
            close={() => setDialog(null)}
            onSave={async (fields) => {
              await api.command('session:add', fields);
              setDay(recordDay(fields.startedAt));
              setDialog(null);
              setToast('집중 기록을 추가했어요.');
            }}
          />
        </Modal>
      )}
      {dialog?.type === 'editSession' && (
        <Modal title="집중 세션 수정" onClose={() => setDialog(null)}>
          <SessionForm
            data={data}
            day={day}
            session={dialog.session}
            close={() => setDialog(null)}
            onSave={async (fields) => {
              await api.command('session:update', {
                id: dialog.session.id,
                startedAt: fields.startedAt,
                endedAt: fields.endedAt,
              });
              setDialog(null);
              setToast('집중 기록을 수정했어요.');
            }}
          />
        </Modal>
      )}
      {dialog?.type === 'plan' && (
        <Modal title="시간 계획 추가" onClose={() => setDialog(null)}>
          <PlanForm
            data={data}
            day={day}
            taskId={dialog.taskId || selectedId || undefined}
            close={() => setDialog(null)}
            onSave={async (fields) => {
              const plan = await api.command<Plan & { googleError?: string }>('plan:add', fields);
              setDay(recordDay(fields.startAt));
              setView('timeline');
              setDialog(null);
              setToast(
                plan.googleError
                  ? `시간 계획은 저장했지만 Google 캘린더에는 넣지 못했어요. ${plan.googleError}`
                  : plan.googleEventId
                    ? '시간 계획을 추가하고 Google 캘린더에도 넣었어요.'
                    : '시간 계획을 추가했어요.',
              );
            }}
          />
        </Modal>
      )}
      {dialog?.type === 'planDetail' && (
        <Modal title="시간 계획" onClose={() => setDialog(null)}>
          <div className="delete-confirmation">
            <h3>{data.tasks.find((t) => t.id === dialog.plan.taskId)?.title || '업무'}</h3>
            <p>
              {new Date(dialog.plan.startAt).toLocaleDateString('ko-KR')} ·{' '}
              {timeOf(dialog.plan.startAt)}–{timeOf(dialog.plan.endAt)} ·{' '}
              {duration((dialog.plan.endAt - dialog.plan.startAt) / 1000)}
            </p>
            {dialog.plan.googleEventId && (
              <p className="form-hint">
                Google 캘린더에도 넣은 계획이에요. 삭제하면 Google 캘린더의 일정도 지워져요.
              </p>
            )}
            <div className="modal-actions">
              <button
                className="muted-button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const result = await api.command<{ googleError?: string } | null>(
                      'plan:delete',
                      { id: dialog.plan.id },
                    );
                    setDialog(null);
                    setToast(
                      result?.googleError
                        ? `시간 계획을 삭제했어요. Google 캘린더의 일정은 지우지 못했어요. ${result.googleError}`
                        : '시간 계획을 삭제했어요.',
                    );
                  })
                }
              >
                계획 삭제
              </button>
              <button className="secondary" onClick={() => setDialog(null)}>
                닫기
              </button>
              <button
                className="primary"
                onClick={() => {
                  const task = data.tasks.find((t) => t.id === dialog.plan.taskId);
                  setDialog(null);
                  if (task) void selectTask(task);
                }}
              >
                업무 열기
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dialog?.type === 'task' && (
        <TaskDialog
          key={dialog.task?.id || 'new'}
          task={dialog.task}
          projectId={dialog.projectId}
          data={data}
          close={() => setDialog(null)}
          notify={setToast}
          onSave={(fields, progress) =>
            act(async () => {
              const task = await api.command<Task>(dialog.task ? 'task:update' : 'task:add', {
                ...fields,
                ...(dialog.task ? { id: dialog.task.id } : {}),
              });
              await api.command('task:extras', { id: task.id, ...progress });
              setSelectedId(task.id);
              setShowTimer(true);
              setOpenFolders((old) => new Set([...old, task.projectId]));
              setDialog(null);
              setToast('업무를 저장했어요.');
            })
          }
          onArchive={async () => {
            if (dialog.task) {
              await api.command('task:archive', { id: dialog.task.id, archived: true });
              setDialog(null);
              setToast('업무를 앱에서 보관했어요. 집중 기록은 유지돼요.');
            }
          }}
          busy={busy}
        />
      )}
      {dialog?.type === 'project' && (
        <ProjectDialog
          project={dialog.project}
          taskCount={data.tasks.filter((t) => t.projectId === dialog.project?.id).length}
          sessionCount={
            data.sessions.filter((s) =>
              data.tasks.some((t) => t.id === s.taskId && t.projectId === dialog.project?.id),
            ).length
          }
          close={() => setDialog(null)}
          notify={setToast}
          busy={busy}
          templates={data.templates}
          openTemplate={(mode) =>
            dialog.project && setDialog({ type: 'template', mode, project: dialog.project })
          }
          onSave={({ template, ...fields }) =>
            act(async () => {
              const result = await api.command<Project>(
                dialog.project ? 'project:update' : 'project:add',
                { ...fields, ...(dialog.project ? { id: dialog.project.id } : {}) },
              );
              if (result) setOpenFolders((old) => new Set([...old, result.id]));
              // A new project can start from a saved make-up.
              if (result && template && !dialog.project) {
                const loaded = await api.command<Loaded>('template:apply', {
                  id: template,
                  projectId: result.id,
                });
                setToast(`업무 ${loaded.added}개를 불러왔어요.`);
                // Tasks that had dates come back without them: ask for this round's.
                setDialog(
                  loaded.undated.length ? { type: 'dates', taskIds: loaded.undated } : null,
                );
              } else setDialog(null);
            })
          }
          onArchive={() =>
            act(async () => {
              if (!dialog.project) return;
              await api.command('project:archive', {
                id: dialog.project.id,
                archived: !dialog.project.archived,
              });
              setToast(
                dialog.project.archived
                  ? '프로젝트를 복원했어요.'
                  : '프로젝트를 보관했어요. ‘보관한 업무’에서 복원할 수 있어요.',
              );
              setDialog(null);
            })
          }
          onDelete={() =>
            act(async () => {
              if (!dialog.project) return;
              await api.command('project:delete', { id: dialog.project.id });
              setDialog(null);
              setToast('프로젝트와 앱 내 집중 기록을 삭제했어요.');
            })
          }
        />
      )}
      {dialog?.type === 'deleteSession' && (
        <Modal title="집중 세션 삭제" onClose={() => setDialog(null)}>
          <div className="delete-confirmation">
            <h3>{data.tasks.find((t) => t.id === dialog.session.taskId)?.title || '집중 기록'}</h3>
            <p>
              {new Date(dialog.session.startedAt).toLocaleDateString('ko-KR')} ·{' '}
              {timeOf(dialog.session.startedAt)}–{timeOf(dialog.session.endedAt)} ·{' '}
              {duration(dialog.session.seconds)}
            </p>
            <p>이 집중 기록을 삭제할까요? 누적 집중 시간에서도 제외돼요. 업무는 그대로 유지돼요.</p>
            <div className="modal-actions">
              <button className="secondary" disabled={busy} onClick={() => setDialog(null)}>
                취소
              </button>
              <button
                className="danger-button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await api.command('session:delete', { id: dialog.session.id });
                    setDialog(null);
                    setToast('집중 세션을 삭제했어요.');
                  })
                }
              >
                삭제 확인
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dialog?.type === 'goal' && (
        <GoalDialog
          name={data.settings.goalName || ''}
          date={data.settings.goalDate || ''}
          end={data.settings.goalEndDate || ''}
          busy={busy}
          close={() => setDialog(null)}
          notify={setToast}
          save={(name, date, endDate) =>
            act(async () => {
              await api.command('goal:update', { name, date, endDate });
              setDialog(null);
            })
          }
        />
      )}
      {dialog?.type === 'settings' && (
        <SettingsDialog
          data={data}
          initialPage={dialog.page}
          close={() => setDialog(null)}
          onError={setError}
        />
      )}
      {dialog?.type === 'schedule' && (
        <ScheduleDialog
          task={dialog.task}
          connected={data.settings.appleEnabled}
          close={() => setDialog(null)}
          onSettings={openSettings}
          onSave={async (fields) => {
            await act(async () => {
              await api.command('apple:schedule', { taskId: dialog.task.id, ...fields });
              setDialog(null);
              setToast('애플 캘린더에 작업 시간을 예약했어요.');
            });
          }}
          busy={busy}
        />
      )}
      {dialog?.type === 'template' && (
        <TemplateDialog
          mode={dialog.mode}
          project={dialog.project}
          taskCount={
            data.tasks.filter((t) => t.projectId === dialog.project.id && !t.archived).length
          }
          templates={data.templates}
          busy={busy}
          close={() => setDialog(null)}
          onSave={(name) =>
            act(async () => {
              const saved = await api.command<TemplateSummary>('template:save', {
                projectId: dialog.project.id,
                name,
              });
              setDialog(null);
              setToast(`‘${saved.name}’ 구성을 저장했어요. 업무 ${saved.taskCount}개`);
            })
          }
          onLoad={(id) =>
            act(async () => {
              const loaded = await api.command<Loaded>('template:apply', {
                id,
                projectId: dialog.project.id,
              });
              setOpenFolders((old) => new Set([...old, dialog.project.id]));
              setDialog(loaded.undated.length ? { type: 'dates', taskIds: loaded.undated } : null);
              setToast(`업무 ${loaded.added}개를 불러왔어요.`);
            })
          }
          onDelete={(id) => act(async () => void (await api.command('template:delete', { id })))}
        />
      )}
      {dialog?.type === 'dates' && (
        <DatesDialog
          tasks={dialog.taskIds
            .map((id) => data.tasks.find((t) => t.id === id))
            .filter((t): t is Task => !!t && !t.archived)}
          busy={busy}
          close={() => {
            setDialog(null);
            setToast('날짜를 안 정한 업무는 목록에 ‘날짜 미정’으로 보여요.');
          }}
          onSave={(items) =>
            act(async () => {
              await api.command('task:dates', { items });
              setDialog(null);
              setToast(
                items.some((item) => item.dueDate || item.startDate)
                  ? '날짜를 정했어요.'
                  : '날짜 없이 두었어요.',
              );
            })
          }
        />
      )}
      {menu && <ContextMenu menu={menu} close={() => setMenu(null)} />}
      {picker && (
        <TaskPicker
          key={picker.projectId || 'projects'}
          ctx={ctx}
          {...picker}
          close={() => setPicker(null)}
        />
      )}
    </div>
  );
}
function ProjectDialog({
  project,
  taskCount,
  sessionCount,
  close,
  notify,
  busy,
  templates,
  openTemplate,
  onSave,
  onArchive,
  onDelete,
}: {
  project?: Project;
  taskCount: number;
  sessionCount: number;
  close: () => void;
  notify: (message: string) => void;
  busy: boolean;
  templates: TemplateSummary[];
  openTemplate: (mode: 'save' | 'load') => void;
  onSave: (fields: {
    name: string;
    color: string;
    mark: string;
    template: string;
  }) => Promise<boolean>;
  onArchive: () => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}) {
  // A new project starts without a colour; its shape is picked for it unless one is chosen here.
  const draft = useDraft(project ? `project:${project.id}` : 'project:new', {
    name: project?.name || '',
    color: project?.color || '',
    mark: project?.mark || '',
    // A saved make-up to start a new project from; '' for an empty one.
    template: '',
  });
  const { name, color, mark } = draft.value,
    template = templates.some((item) => item.id === draft.value.template)
      ? draft.value.template
      : '',
    setName = (value: string) => draft.set({ name: value }),
    setColor = (value: string) => draft.set({ color: value }),
    setMark = (value: string) => draft.set({ mark: value });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const custom = !!color && !SWATCHES.some(([, value]) => value === color);
  const leave = () => {
    if (draft.dirty) notify('쓰던 내용은 보관해 뒀어요. 다시 열면 이어서 쓸 수 있어요.');
    close();
  };
  return (
    <Modal
      title={confirmDelete ? '프로젝트 삭제' : project ? '프로젝트 수정' : '새 프로젝트'}
      onClose={leave}
      size="narrow"
      guard={draft.dirty}
    >
      {confirmDelete ? (
        <div className="delete-confirmation">
          <h3>{project?.name}</h3>
          <p>
            업무 {taskCount}개와 집중 기록 {sessionCount}개가 이 앱에서 영구 삭제돼요. 삭제한 기록은
            복원할 수 없어요.
          </p>
          {isMac && (
            <p>
              Apple 미리알림과 캘린더의 원본은 유지돼요. 연결된 미리알림은 다시 가져오지 않아요.
            </p>
          )}
          <div className="modal-actions">
            <button className="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>
              돌아가기
            </button>
            <button className="danger-button" disabled={busy} onClick={() => void onDelete()}>
              삭제 확인
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSave({ name, color, mark, template }).then((saved) => saved && draft.clear());
          }}
        >
          {draft.restored && (
            <p className="draft-note" role="status">
              저장하지 않고 닫았던 내용을 불러왔어요.
              <button type="button" className="link" onClick={draft.reset}>
                지우고 처음부터
              </button>
            </p>
          )}
          <label className="field">
            <span>프로젝트 이름</span>
            <input
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 새 프로젝트"
              autoFocus
            />
          </label>
          <div className="field">
            <span>도형</span>
            <div className="mark-options" role="group" aria-label="도형">
              {MARKS.map(([shape, label]) => (
                <button
                  type="button"
                  key={shape}
                  aria-label={label}
                  title={label}
                  aria-pressed={shape === mark}
                  onClick={() => setMark(shape)}
                >
                  <Mark shape={shape} color={shape === mark ? color : ''} />
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>색</span>
            <div className="color-options" role="group" aria-label="색">
              <button
                type="button"
                className="none"
                aria-label="색 없음"
                title="색 없음"
                aria-pressed={!color}
                onClick={() => setColor('')}
              >
                없음
              </button>
              {SWATCHES.map(([label, value]) => (
                <button
                  type="button"
                  key={value}
                  aria-label={label}
                  title={label}
                  aria-pressed={value === color}
                  style={{ background: value }}
                  onClick={() => setColor(value)}
                />
              ))}
              <label className={`color-custom${custom ? ' on' : ''}`}>
                {custom && <i style={{ background: color }} />}
                직접 고르기
                <input
                  type="color"
                  aria-label="색 직접 고르기"
                  value={color || '#808080'}
                  onChange={(e) => setColor(e.target.value)}
                />
              </label>
            </div>
          </div>
          {!project && templates.length > 0 && (
            <label className="field">
              <span>
                저장한 구성에서 시작 <small>선택</small>
              </span>
              <select
                aria-label="저장한 구성"
                value={template}
                onChange={(e) => draft.set({ template: e.target.value })}
              >
                <option value="">빈 프로젝트</option>
                {templates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · 업무 {item.taskCount}개
                  </option>
                ))}
              </select>
            </label>
          )}
          {project && !project.archived && (
            <div className="project-lifecycle">
              <div>
                <button
                  type="button"
                  className="secondary"
                  disabled={!taskCount}
                  onClick={() => openTemplate('save')}
                >
                  구성 저장
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!templates.length}
                  onClick={() => openTemplate('load')}
                >
                  구성 불러오기
                </button>
              </div>
              <p>업무와 단계, 순서를 이름 붙여 저장해 두고 비슷한 프로젝트에 불러와요.</p>
            </div>
          )}
          {project && (
            <div className="project-lifecycle">
              <div>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void onArchive()}
                >
                  {project.archived ? '프로젝트 복원' : '프로젝트 보관'}
                </button>
                <button
                  type="button"
                  className="danger-link"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  프로젝트 삭제
                </button>
              </div>
              <p>보관하면 업무와 집중 기록을 유지한 채 목록에서 숨겨요.</p>
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={leave}>
              취소
            </button>
            <button className="primary" disabled={busy || !name.trim()}>
              저장
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
function ProfileDialog({
  username,
  busy,
  close,
  save,
}: {
  username: string;
  busy: boolean;
  close: () => void;
  save: (username: string) => Promise<unknown>;
}) {
  const [name, setName] = useState(username);
  return (
    <Modal title="사용자 명 수정" onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save(name);
        }}
      >
        <label className="field">
          <span>사용자 명</span>
          <input
            autoFocus
            required
            maxLength={40}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p className="form-hint">작업공간 상단에 표시되는 이름이에요.</p>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={busy || !name.trim().replace(/^@+/, '').trim()}>
            저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
function GoalDialog({
  name,
  date,
  end,
  busy,
  close,
  notify,
  save,
}: {
  name: string;
  date: string;
  end: string;
  busy: boolean;
  close: () => void;
  notify: (message: string) => void;
  save: (name: string, date: string, end: string) => Promise<boolean>;
}) {
  const draft = useDraft('goal', { name, date, end });
  const { name: goalName, date: goalDate, end: goalEnd } = draft.value;
  const leave = () => {
    if (draft.dirty) notify('쓰던 내용은 보관해 뒀어요. 다시 열면 이어서 쓸 수 있어요.');
    close();
  };
  const finish = (saved: boolean) => saved && draft.clear();
  return (
    <Modal title="목표 설정" onClose={leave} guard={draft.dirty}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(goalName, goalDate, goalEnd).then(finish);
        }}
      >
        {draft.restored && (
          <p className="draft-note" role="status">
            저장하지 않고 닫았던 내용을 불러왔어요.
            <button type="button" className="link" onClick={draft.reset}>
              지우고 처음부터
            </button>
          </p>
        )}
        <label className="field">
          <span>목표명</span>
          <input
            autoFocus
            required
            maxLength={60}
            placeholder="예: 이번 달 책 한 권 읽기"
            value={goalName}
            onChange={(e) => draft.set({ name: e.target.value })}
          />
        </label>
        <div className="field">
          <span>
            목표 날짜 <small>며칠에 걸친 목표는 끝나는 날도</small>
          </span>
          <PeriodField
            label="목표 날짜"
            period={{ start: goalDate, end: goalEnd }}
            primary="start"
            names={{ start: '목표일', end: '끝나는 날' }}
            required
            onChange={(period) => draft.set({ date: period.start, end: period.end })}
          />
        </div>
        {goalName.trim() && goalDate && (
          <div className="goal-preview">
            <strong>{goalName.trim()}</strong>
            <b>{goalCountdown(goalDate, dayKey(new Date()), goalEnd)}</b>
          </div>
        )}
        <div className="modal-actions">
          {name && (
            <button
              type="button"
              className="muted-button"
              disabled={busy}
              onClick={() => void save('', '', '').then(finish)}
            >
              목표 지우기
            </button>
          )}
          <button type="button" className="secondary" onClick={leave}>
            취소
          </button>
          <button className="primary" disabled={busy || !goalName.trim() || !goalDate}>
            저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
function SettingsDialog({
  data,
  close,
  onError,
  initialPage = 'study',
}: {
  data: Snapshot;
  close: () => void;
  onError: (s: string) => void;
  initialPage?: SettingsPage;
}) {
  const [busy, setBusy] = useState(false),
    [list, setList] = useState(data.settings.reminderListId || ''),
    [links, setLinks] = useState<{ listId: string; projectId: string; newProjectName?: string }[]>(
      data.settings.reminderLinks || [],
    ),
    [calendar, setCalendar] = useState(data.settings.eventCalendarId || ''),
    [message, setMessage] = useState(''),
    [page, setPage] = useState<SettingsPage>(initialPage);
  const pages: [SettingsPage, string][] = [
    ['study', data.settings.useMode === 'work' ? '작업 방식' : '공부 방식'],
    ['detail', '타이머와 휴식'],
    ...(isMac ? ([['apple', 'Apple 연동']] as [SettingsPage, string][]) : []),
    ['google', 'Google 캘린더'],
    ['records', '기록과 저장'],
    ['update', '업데이트'],
  ];
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setMessage(errors(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={settingsLabel} onClose={close} size="settings">
      <div className="settings-layout">
        <nav className="settings-menu" aria-label="설정 메뉴">
          {pages.map(([id, label]) => (
            <button key={id} aria-pressed={page === id} onClick={() => setPage(id)}>
              {label}
            </button>
          ))}
        </nav>
        {/* Each page starts at its top; the window keeps its size and only this side scrolls. */}
        <div className="settings-content" key={page}>
          {page === 'study' && <StudySettings data={data} onError={onError} page="main" />}
          {page === 'detail' && <StudySettings data={data} onError={onError} page="detail" />}
          {page === 'records' && <RecordTransfer data={data} />}
          {page === 'google' && <GoogleSettings data={data} />}
          {page === 'update' && <UpdateSettings data={data} />}
          {isMac && page === 'apple' && (
            <div className="settings-section">
              <div className="settings-title">
                <div>
                  <h3>Apple 미리알림 · 캘린더</h3>
                  <p>계획과 실행을 한곳에서 이어가세요.</p>
                </div>
                <span className={`status-pill ${data.settings.appleEnabled ? 'connected' : ''}`}>
                  {data.settings.appleEnabled ? '연결됨' : '미연결'}
                </span>
              </div>
              <p className="settings-description">
                새 업무는 기본 미리알림 목록에 저장돼요. 프로젝트별 연동을 지정하면 해당 프로젝트의
                새 업무는 지정한 별도 목록에 저장돼요. 제목은 [생성일–마감일] [프로젝트명] 업무명
                형식이며, 마감일이 없으면 생성일만 표시해요. 제목·메모·마감일·완료 상태를 양방향으로
                동기화해요.
              </p>
              {!data.apple.available && (
                <p className="field-error">
                  애플 연동 모듈이 준비되지 않았어요. 앱 빌드 상태를 확인해 주세요.
                </p>
              )}
              <button
                className="secondary wide"
                disabled={busy || !data.apple.available}
                onClick={() =>
                  void perform(async () => {
                    await api.command('apple:connect');
                    setMessage('권한이 연결됐어요. 연동할 목록을 선택해 주세요.');
                  })
                }
              >
                {data.apple.connected ? '권한 및 목록 새로고침' : 'Apple 접근 권한 연결'}
              </button>
              {data.apple.connected && (
                <>
                  <label className="field">
                    <span>기본으로 연동할 미리알림 목록</span>
                    <select value={list} onChange={(e) => setList(e.target.value)}>
                      <option value="">미리알림 연동 안 함</option>
                      {data.apple.lists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="reminder-project-links">
                    <div className="section-header">
                      <h3>프로젝트별 미리알림 연동</h3>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => setLinks([...links, { listId: '', projectId: '' }])}
                      >
                        + 연동 추가
                      </button>
                    </div>
                    <p className="form-hint">
                      예: 과제 목록 ↔ 과제 프로젝트. 가져온 업무의 수정·마감일·완료 상태를
                      양방향으로 반영해요.
                    </p>
                    {links.map((link, index) => (
                      <div className="reminder-link-row" key={index}>
                        <label className="field">
                          <span>미리알림 목록</span>
                          <select
                            aria-label={`별도 미리알림 목록 ${index + 1}`}
                            disabled={busy}
                            value={link.listId}
                            onChange={(e) =>
                              setLinks(
                                links.map((l, i) =>
                                  i === index ? { ...l, listId: e.target.value } : l,
                                ),
                              )
                            }
                          >
                            <option value="">목록 선택</option>
                            {data.apple.lists.map((l) => (
                              <option
                                key={l.id}
                                value={l.id}
                                disabled={
                                  l.id === list ||
                                  links.some((r, i) => i !== index && r.listId === l.id)
                                }
                              >
                                {l.title}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="field">
                          <span>앱 프로젝트</span>
                          <select
                            aria-label={`연결할 프로젝트 ${index + 1}`}
                            disabled={busy}
                            value={
                              link.projectId || (link.newProjectName !== undefined ? '__new__' : '')
                            }
                            onChange={(e) =>
                              setLinks(
                                links.map((l, i) =>
                                  i === index
                                    ? {
                                        ...l,
                                        projectId:
                                          e.target.value === '__new__' ? '' : e.target.value,
                                        newProjectName:
                                          e.target.value === '__new__' ? '' : undefined,
                                      }
                                    : l,
                                ),
                              )
                            }
                          >
                            <option value="">프로젝트 선택</option>
                            {data.projects
                              .filter((p) => !p.isInbox && (!p.archived || p.id === link.projectId))
                              .map((p) => (
                                <option
                                  key={p.id}
                                  value={p.id}
                                  disabled={links.some(
                                    (r, i) => i !== index && r.projectId === p.id,
                                  )}
                                >
                                  {p.name}
                                  {p.archived ? ' (보관됨)' : ''}
                                </option>
                              ))}
                            <option value="__new__">+ 새 프로젝트 만들기</option>
                          </select>
                        </label>
                        <button
                          type="button"
                          className="text-button"
                          aria-label={`연동 ${index + 1} 제거`}
                          disabled={busy}
                          onClick={() => setLinks(links.filter((_, i) => i !== index))}
                        >
                          제거
                        </button>
                        {link.newProjectName !== undefined && (
                          <label className="field new-link-project">
                            <span>새 프로젝트 이름</span>
                            <input
                              aria-label={`새 연결 프로젝트 이름 ${index + 1}`}
                              maxLength={100}
                              disabled={busy}
                              placeholder="예: 과제"
                              value={link.newProjectName}
                              onChange={(e) =>
                                setLinks(
                                  links.map((l, i) =>
                                    i === index ? { ...l, newProjectName: e.target.value } : l,
                                  ),
                                )
                              }
                            />
                          </label>
                        )}
                      </div>
                    ))}
                    <p className="form-hint">
                      연동을 제거해도 가져온 업무와 Apple 원본은 유지돼요.
                    </p>
                  </div>
                  <label className="field">
                    <span>표시할 캘린더</span>
                    <select value={calendar} onChange={(e) => setCalendar(e.target.value)}>
                      <option value="">전체 보기 · 기본 캘린더에 예약</option>
                      {data.apple.calendars.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                          {c.writable ? '' : ' (읽기 전용)'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="settings-buttons">
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          const saved = await api.command<Snapshot['settings']>('settings:update', {
                            appleEnabled: true,
                            reminderListId: list,
                            eventCalendarId: calendar,
                            reminderLinks: links,
                          });
                          setLinks(saved.reminderLinks || []);
                          await api.command('apple:sync');
                          setMessage('동기화했어요. 이후 1분마다 자동으로 확인해요.');
                        })
                      }
                    >
                      저장하고 동기화
                    </button>
                    {data.settings.appleEnabled && (
                      <button
                        className="muted-button"
                        onClick={() =>
                          void perform(async () => {
                            await api.command('settings:update', { appleEnabled: false });
                            setMessage('자동 연동을 중지했어요. 가져온 업무는 유지돼요.');
                          })
                        }
                      >
                        연동 중지
                      </button>
                    )}
                  </div>
                </>
              )}
              {data.apple.lastSync && (
                <p className="form-hint">
                  마지막 동기화 {new Date(data.apple.lastSync).toLocaleString('ko-KR')}
                </p>
              )}
              {(message || data.apple.error) && (
                <p className="settings-message" role="status">
                  {message || data.apple.error}
                </p>
              )}
              <p className="form-hint">
                원본에서도 수정된 업무는 자동으로 덮어쓰지 않고 충돌을 알려줘요. 앱의 ‘보관’은 애플
                미리알림을 삭제하지 않아요.
              </p>
            </div>
          )}
          {page === 'records' && (
            <>
              <div className="settings-section storage-section">
                <div>
                  <h3>이 {deviceName}에 안전하게 보관</h3>
                  <p>프로젝트와 집중 기록은 로컬 SQLite에 저장돼요.</p>
                </div>
                <button
                  className="secondary"
                  onClick={() => void api.command('data:show').catch((e) => onError(errors(e)))}
                >
                  저장 폴더 열기
                </button>
              </div>
              <p className="form-hint">
                {isMac ? 'Mac이 잠들면' : 'PC가 절전 모드에 들어가면'} 측정은 자동 일시정지돼요. 앱
                재시작 시 마지막 기록 지점에서 복구돼요.
              </p>
              <p className="version">archive · {__APP_VERSION__}</p>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
type RecordPreview = {
  token: string;
  count: number;
  skipped: number;
  seconds: number;
  tasks: {
    id: string;
    title: string;
    projectName: string;
    targetTaskId: string;
    count: number;
    seconds: number;
  }[];
};
function RecordTransfer({ data }: { data: Snapshot }) {
  const [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<RecordPreview | null>(null),
    [targets, setTargets] = useState<Record<string, string>>({}),
    [message, setMessage] = useState('');
  useEffect(
    () => () => {
      void api.command('records:cancel').catch(() => {});
    },
    [],
  );
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (error) {
      setMessage(errors(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-section record-transfer" aria-label="집중 기록 옮기기">
      <h3>집중 기록 옮기기</h3>
      <p className="settings-description">
        {isMac ? '다른 Mac에서' : '다른 PC나 Mac에서'} 내보낸 파일을 가져와 집중 기록을 합쳐요. 이미
        가져온 기록과 이 {deviceName}에서 삭제한 기록은 건너뛰어요.
      </p>
      <div className="settings-buttons">
        <button
          className="secondary"
          disabled={busy || !!preview}
          onClick={() =>
            void perform(async () => {
              const result = await api.command<{ count: number } | null>('records:export');
              if (result) setMessage(`집중 기록 ${result.count}개를 내보냈어요.`);
            })
          }
        >
          기록 내보내기
        </button>
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              setPreview(null);
              const result = await api.command<RecordPreview | null>('records:preview');
              if (result) {
                setPreview(result);
                setTargets(Object.fromEntries(result.tasks.map((t) => [t.id, t.targetTaskId])));
              }
            })
          }
        >
          기록 가져오기
        </button>
      </div>
      <p className="form-hint">
        종료한 세션만 내보내요. 측정 중이라면 세션을 종료한 뒤 내보내 주세요.
      </p>
      {preview && (
        <div className="record-import-preview">
          <strong>
            추가할 기록 {preview.count}개 · {duration(preview.seconds)}
          </strong>
          <p className="form-hint">
            기존·삭제 기록 {preview.skipped}개 제외. 연결할 업무를 확인해 주세요.{' '}
            {isMac
              ? '새 업무는 원래 프로젝트에 추가되며 미리알림에는 자동 생성되지 않아요.'
              : '새 업무는 원래 프로젝트에 추가돼요.'}
          </p>
          <div className="record-import-tasks">
            {preview.tasks.map((t) => (
              <label className="field" key={t.id}>
                <span>
                  {t.projectName} · {t.title}
                  <small>
                    {t.count}개 · {duration(t.seconds)}
                  </small>
                </span>
                <select
                  aria-label={`${t.title} 기록을 연결할 업무`}
                  disabled={busy}
                  value={targets[t.id] || ''}
                  onChange={(e) => setTargets({ ...targets, [t.id]: e.target.value })}
                >
                  <option value="" disabled={data.tasks.some((task) => task.id === t.id)}>
                    새 업무로 추가
                  </option>
                  {data.projects.map((p) => (
                    <optgroup label={p.name + (p.archived ? ' (보관됨)' : '')} key={p.id}>
                      {data.tasks
                        .filter((task) => task.projectId === p.id)
                        .map((task) => (
                          <option value={task.id} key={task.id}>
                            {task.title}
                            {task.archived ? ' (보관됨)' : ''}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="settings-buttons">
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void perform(async () => {
                  await api.command('records:cancel');
                  setPreview(null);
                })
              }
            >
              취소
            </button>
            <button
              className="primary"
              disabled={busy || preview.count === 0}
              onClick={() =>
                void perform(async () => {
                  const result = await api.command<{ added: number; skipped: number }>(
                    'records:import',
                    {
                      token: preview.token,
                      mappings: preview.tasks.map((t) => ({
                        sourceTaskId: t.id,
                        targetTaskId: targets[t.id] || '',
                      })),
                    },
                  );
                  setPreview(null);
                  setMessage(
                    `집중 기록 ${result.added}개를 추가했어요. 기존·삭제 기록 ${result.skipped}개는 건너뛰었어요.`,
                  );
                })
              }
            >
              기록 합치기
            </button>
          </div>
        </div>
      )}
      {message && (
        <p className="settings-message" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
function ScheduleDialog({
  task,
  connected,
  close,
  onSettings,
  onSave,
  busy,
}: {
  task: Task;
  connected: boolean;
  close: () => void;
  onSettings: () => void;
  onSave: (fields: { start: string; end: string }) => Promise<void>;
  busy: boolean;
}) {
  const initial = new Date();
  initial.setMinutes(Math.ceil(initial.getMinutes() / 15) * 15, 0, 0);
  const [start, setStart] = useState(
      `${dayKey(initial)}T${String(initial.getHours()).padStart(2, '0')}:${String(initial.getMinutes()).padStart(2, '0')}`,
    ),
    [minutes, setMinutes] = useState('60');
  return (
    <Modal title="작업 시간 예약" onClose={close}>
      {connected ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const begin = new Date(start);
            void onSave({
              start: begin.toISOString(),
              end: new Date(begin.getTime() + Number(minutes) * 60000).toISOString(),
            });
          }}
        >
          <div className="schedule-task">
            <strong>{task.title}</strong>
          </div>
          <label className="field">
            <span>시작 시간</span>
            <input
              type="datetime-local"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label className="field">
            <span>예정 시간 (분)</span>
            <input
              type="number"
              required
              min="1"
              max="1440"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </label>
          <p className="form-hint">
            선택한 애플 캘린더에 일정이 생성돼요. 집중 기록은 타이머로 측정하거나 별도로 직접 추가할
            수 있어요.
          </p>
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={close}>
              취소
            </button>
            <button className="primary" disabled={busy}>
              캘린더에 예약
            </button>
          </div>
        </form>
      ) : (
        <div className="connect-prompt">
          <h3>먼저 캘린더를 연결해 주세요.</h3>
          <p>시간을 예약하고, 실제 집중 기록과 나란히 볼 수 있어요.</p>
          <button className="primary" onClick={onSettings}>
            설정에서 연결
          </button>
        </div>
      )}
    </Modal>
  );
}
