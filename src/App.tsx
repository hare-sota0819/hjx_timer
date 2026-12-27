import MiniTimer from './MiniTimer';
import DayView from './DayView';
import TimerBar from './TimerBar';
import PhoneNav, { type PhoneTab } from './PhoneNav';
import PhoneSheet from './PhoneSheet';
import { Choice, ChoiceRow, DateRow, DateTimeRow } from './PhoneField';
import { isWeb, usePhone } from './phone';
import { TaskPanel, Unscheduled } from './DaySide';
import SessionForm from './SessionForm';
import PlanForm from './PlanForm';
import Onboarding from './Onboarding';
import UsageGuide from './UsageGuide';
import Stats, { useAutoExport } from './Stats';
import StudySettings, { modeDefaults, Section } from './StudySettings';
import SettingsNav from './SettingsNav';
import { DayPlan, PriorityBadge, PRIORITIES } from './StudyPanels';
import TemplateDialog, { DatesDialog } from './TemplateDialog';
import TaskPicker, { SWITCH, type PickerState } from './TaskPicker';
import GoogleSettings from './GoogleSettings';
import UpdateSettings, { updateLine } from './UpdateSettings';
import CalendarView from './CalendarView';
import ViewHead from './ViewHead';
import { DeleteSpaceDialog, NewSpaceDialog, SpaceButton, SpaceSettings } from './Spaces';
import ContextMenu, { menuPoint, type MenuEntry, type MenuState } from './ContextMenu';
import StepsEditor, { type StepDraft } from './StepsEditor';
import { forgetDrafts, useDraft } from './draft';
import { overlayOpen } from './overlay';
import { dayQueue } from './queue';
import { arrangeProjects, arrangeTasks, PROJECT_ORDERS, TASK_ORDERS } from './order';
import { DraftNote, IconButton, Modal, UNITS } from './ui';
import { playSound } from './sound';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
} from 'react';
import {
  Archive,
  BookOpen,
  CalendarArrowUp,
  CalendarDays,
  ChevronRight,
  Flag,
  Folder,
  LayoutTemplate,
  ListChecks,
  LoaderCircle,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  Settings,
  Target,
  X,
} from 'lucide-react';
import type {
  Project,
  Task,
  Snapshot,
  Plan,
  Preferences,
  CalendarEvent,
  DialogState,
  SettingsPage,
  Space,
  TemplateSummary,
} from './types';
import type { Ctx } from './ctx';
import { isMac, deviceName, keyLabel, settingsLabel } from './platform';
import { applyPoint } from './Point';
import {
  clock,
  dayKey,
  fromDay,
  duration,
  elapsed,
  segments,
  secondsInDay,
  timeOf,
  errors,
  completionDay,
  taskVisibleOnDay,
  goalCountdown,
  goalPeriod,
  recordDay,
  setDayStartHour,
  sortTasks,
  notStarted,
  periodText,
  amountText,
  shortDay,
  withColours,
  PROJECT_COLOURS,
} from './utils';
const api = window.focusdesk;
const isWidget = new URLSearchParams(location.search).has('widget');
/** What loading a make-up reports: how many tasks, and which still need their dates. */
type Loaded = { added: number; undated: string[] };
// Below this width the project list is a drawer; it must match the stylesheet.
const NARROW = '(max-width: 999px)',
  SINGLE = '(max-width: 719px)';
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
const colors = PROJECT_COLOURS;
// What each of the six is called, for a pointer resting on it and for a screen reader.
const COLOUR_NAMES = ['보라', '파랑', '초록', '주황', '분홍', '회색'];
export default function App() {
  const [data, setData] = useState<Snapshot | null>(null),
    [error, setError] = useState(''),
    [toast, setToast] = useState(''),
    [now, setNow] = useState(Date.now()),
    [selectedId, setSelectedId] = useState<string | null>(null),
    [openFolders, setOpenFolders] = useState<Set<string>>(new Set()),
    [showTimer, setShowTimer] = useState(true),
    // A phone's timer, opened from its bar into a sheet.
    [timerSheet, setTimerSheet] = useState(false),
    // In a one-column window: the task list in the workspace's place, with no task chosen.
    [showList, setShowList] = useState(false),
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
    // What is being dragged in the project list, and the row it would land before or after.
    [drag, setDrag] = useState<{ kind: 'project' | 'task'; id: string; home: string } | null>(null),
    [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  // A session started outside this window (the mini timer, the queue) brings its task into view.
  const timedTask = useRef<string | null>(null);
  useEffect(() => {
    const id = data?.timer?.taskId || null;
    if (id && id !== timedTask.current && !isWidget) setSelectedId(id);
    timedTask.current = id;
  }, [data?.timer?.taskId]);
  // Another space has other projects and records: its day starts from today, with nothing chosen.
  const openSpace = useRef<string | null>(null);
  useEffect(() => {
    const id = data?.spaces.current || null;
    if (id && openSpace.current && id !== openSpace.current && !isWidget) {
      setSelectedId(data?.timer?.taskId || null);
      setOpenFolders(new Set(data?.projects.map((p) => p.id)));
      setDay(recordDay(Date.now()));
      setView('timeline');
      setSearch('');
      setShowPastCompleted(false);
      setPicker(null);
      forgetDrafts();
    }
    openSpace.current = id;
  }, [data?.spaces.current]);
  const soundRef = useRef({ sound: 'system', volume: 60 });
  const narrow = useMedia(NARROW),
    // One column: the workspace and the timer take turns.
    single = useMedia(SINGLE),
    // In a phone's browser: tabs along the bottom instead of the two-way switch.
    phone = usePhone(),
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
      applyPoint(s.settings.pointColor);
      setData(withColours(s));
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
  // Choosing a screen or opening a window from the drawer puts the drawer away; in a one-column
  // window the chosen screen takes the timer's place.
  const shownView = useRef(view);
  useEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    setSidebar(false);
    setShowList(false);
    if (single) setShowTimer(false);
  }, [view]);
  useEffect(() => {
    // On a phone 더보기 is a page: a window opened from it closes back onto it.
    if (dialog && !phone) setSidebar(false);
  }, [dialog]);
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
        <p>{error || '워크스페이스를 여는 중…'}</p>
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
  const workedIds = new Set(sessionsToday.map((s) => s.taskId));
  if (current && liveToday > 0) workedIds.add(current.taskId);
  const visibleOnDay = (t: Task) => taskVisibleOnDay(t, day, recordDay(now), workedIds.has(t.id));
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
  const validMinutes =
    Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 240;
  async function selectTask(t: Task) {
    if (t.archived || data?.projects.find((p) => p.id === t.projectId)?.archived) {
      setView('archive');
      return;
    }
    await act(async () => {
      if (current && current.taskId !== t.id && !t.completed) {
        await api.command('timer:stop');
        setToast('이전 업무의 집중 기록을 저장했어요.');
      }
      setSelectedId(t.id);
      setShowTimer(true);
      // A phone shows the task as a sheet over whatever page is open, 더보기 included.
      if (!phone) setSidebar(false);
      setOpenFolders((old) => new Set([...old, t.projectId]));
    });
  }
  // "바로 시작" in a menu: open the task and start it with the default mode and length.
  async function startTask(t: Task) {
    if (t.completed || t.archived || !data) return;
    await act(async () => {
      if (current && current.taskId !== t.id) {
        await api.command('timer:stop');
        setToast('이전 업무의 집중 기록을 저장했어요.');
      }
      setSelectedId(t.id);
      setShowTimer(true);
      // A phone shows the task as a sheet over whatever page is open, 더보기 included.
      if (!phone) setSidebar(false);
      setOpenFolders((old) => new Set([...old, t.projectId]));
      if (current?.taskId !== t.id)
        await api.command('timer:start', {
          taskId: t.id,
          mode: data.settings.defaultMode,
          minutes: data.settings.defaultMinutes,
        });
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
  // The day screen has its own row of tools; the other views share this one.
  const viewTools = (
    <>
      <button onClick={newTask}>새 업무</button>
      <span className="search-box">
        <input
          ref={searchRef}
          aria-label="업무 검색"
          placeholder="업무, 태그 검색"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {search && (
          <IconButton label="검색 지우기" onClick={() => setSearch('')}>
            <X />
          </IconButton>
        )}
      </span>
    </>
  );
  const views = ['timeline', 'calendar', 'tasks', 'stats', 'archive'] as const;
  shortcut.current = (event) => {
    if (!(isMac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
    if (isWidget || !data.onboarded || dialog || overlayOpen()) return;
    const digit = /^Digit([1-5])$/.exec(event.code);
    if (event.code === 'KeyB') toggleSidebar(true);
    else if (event.code === 'KeyN') newTask();
    else if (event.code === 'KeyK' || event.code === 'KeyF') {
      // In a one-column window the search box is behind the timer.
      if (!searchRef.current?.offsetParent) {
        setShowTimer(false);
        setShowList(false);
      }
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
    } else if (digit) setView(views[Number(digit[1]) - 1]);
    else return;
    event.preventDefault();
  };
  if (isWidget)
    return (
      <MiniTimer
        data={data}
        now={now}
        error={error}
        command={(name, payload) => void run(name, payload)}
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
  const today = recordDay(now),
    calendarDay = dayKey(new Date(now));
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
  // The project list: in the order it is set to, with rows that can be dragged to a new place.
  const settings = data.settings;
  const shownProjects = arrangeProjects(activeProjects, settings.projectSort),
    listed = (p: Project) =>
      arrangeTasks(
        allTasks.filter((t) => t.projectId === p.id && visibleOnDay(t) && matching(t)),
        settings.listSort,
      );
  const queue = dayQueue(data, today, today);
  const moved = (ids: string[], id: string, targetId: string, after: boolean) => {
    const rest = ids.filter((item) => item !== id);
    rest.splice(rest.indexOf(targetId) + (after ? 1 : 0), 0, id);
    return rest;
  };
  // Moving anything by hand makes the arrangement on screen the saved one, with that item in its
  // new place. The main process switches the list to the hand-made order in the same step.
  const placeProject = (id: string, targetId: string, after: boolean) =>
    void run('order:set', {
      projects: moved(
        shownProjects.map((p) => p.id),
        id,
        targetId,
        after,
      ),
    });
  const placeTask = (p: Project, id: string, targetId: string, after: boolean) => {
    const tasks: Record<string, string[]> = {};
    if (settings.listSort !== 'manual')
      for (const other of activeProjects) tasks[other.id] = listed(other).map((t) => t.id);
    tasks[p.id] = moved(
      listed(p).map((t) => t.id),
      id,
      targetId,
      after,
    );
    void run('order:set', { tasks });
  };
  const dropClass = (id: string) =>
    `${drag?.id === id ? ' dragging' : ''}${over?.id === id ? (over.after ? ' drop-after' : ' drop-before') : ''}`;
  const hoverRow = (event: DragEvent<HTMLElement>, id: string) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect(),
      after = event.clientY > rect.top + rect.height / 2;
    if (over?.id !== id || over.after !== after) setOver({ id, after });
  };
  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };
  const sortMenu = (event: MouseEvent) =>
    ctx.menu(event, '목록 정렬', [
      { heading: '프로젝트 순서' },
      ...PROJECT_ORDERS.map(([value, label]) => ({
        label,
        checked: settings.projectSort === value,
        onSelect: () => void run('settings:update', { projectSort: value }),
      })),
      null,
      { heading: '업무 순서' },
      ...TASK_ORDERS.map(([value, label]) => ({
        label,
        checked: settings.listSort === value,
        onSelect: () => void run('settings:update', { listSort: value }),
      })),
    ]);
  const projectMenu = (event: MouseEvent, p: Project) => {
    const at = shownProjects.indexOf(p),
      // Loaded from a make-up and still without the dates they had there.
      undated = data.tasks.filter(
        (t) => t.projectId === p.id && t.needsDate && !t.archived && !t.completed,
      );
    ctx.menu(event, p.name, [
      { label: '프로젝트 수정', onSelect: () => ctx.open({ type: 'project', project: p }) },
      { label: '업무 추가', onSelect: () => ctx.open({ type: 'task', projectId: p.id }) },
      null,
      // The project's tasks and steps, kept under a name for the next project like it.
      {
        label: '구성 저장',
        disabled: !data.tasks.some((t) => t.projectId === p.id && !t.archived),
        onSelect: () => ctx.open({ type: 'template', mode: 'save', project: p }),
      },
      {
        label: '구성 불러오기',
        disabled: data.templates.length === 0,
        onSelect: () => ctx.open({ type: 'template', mode: 'load', project: p }),
      },
      ...(undated.length
        ? [
            {
              label: `날짜 정하기 (${undated.length})`,
              onSelect: () => ctx.open({ type: 'dates', taskIds: undated.map((t) => t.id) }),
            },
          ]
        : []),
      null,
      {
        label: '위로 옮기기',
        disabled: at <= 0,
        onSelect: () => placeProject(p.id, shownProjects[at - 1].id, false),
      },
      {
        label: '아래로 옮기기',
        disabled: at >= shownProjects.length - 1,
        onSelect: () => placeProject(p.id, shownProjects[at + 1].id, true),
      },
      null,
      {
        label: '프로젝트 보관',
        onSelect: () => {
          void run('project:archive', { id: p.id, archived: true });
          setToast('프로젝트를 보관했어요. 아카이브에서 복원할 수 있어요.');
        },
      },
    ]);
  };
  const taskMenu = (event: MouseEvent, p: Project, task: Task, first: MenuEntry[] = []) => {
    const open = listed(p).filter((t) => !t.completed),
      at = open.findIndex((t) => t.id === task.id),
      queued = queue.some((t) => t.id === task.id);
    const entries: MenuEntry[] = [
      ...first,
      { label: '수정', onSelect: () => ctx.open({ type: 'task', task }) },
    ];
    if (!task.completed) {
      if (current?.taskId !== task.id)
        entries.push({ label: '바로 시작', onSelect: () => void startTask(task) });
      entries.push({
        label: queued ? '오늘 큐에서 빼기' : '오늘 큐에 담기',
        onSelect: () => {
          void run('task:extras', { id: task.id, queueDay: queued ? '' : today });
          if (!queued) setToast('오늘 큐에 담았어요.');
        },
      });
    }
    entries.push({
      label: task.completed ? '완료 취소' : '업무 완료',
      onSelect: () => void run('task:complete', { id: task.id, completed: !task.completed }),
    });
    if (!task.completed && at >= 0)
      entries.push(
        null,
        {
          label: '위로 옮기기',
          disabled: at <= 0,
          onSelect: () => placeTask(p, task.id, open[at - 1].id, false),
        },
        {
          label: '아래로 옮기기',
          disabled: at >= open.length - 1,
          onSelect: () => placeTask(p, task.id, open[at + 1].id, true),
        },
      );
    entries.push(null, {
      label: '보관',
      onSelect: () => {
        void run('task:archive', { id: task.id, archived: true });
        setToast('업무를 앱에서 보관했어요. 집중 기록은 유지돼요.');
      },
    });
    ctx.menu(event, task.title, entries);
  };
  // Apple's calendar on a Mac and Google's anywhere. A Google event made from one of the app's
  // plans is the plan itself, drawn once.
  const googleOn = !!settings.googleEnabled && data.google.connected;
  const calendarEvents: CalendarEvent[] = [
    ...(isMac ? data.apple.events : []),
    ...(googleOn
      ? data.google.events.filter(
          (event) => !event.planId || !data.plans.some((plan) => plan.id === event.planId),
        )
      : []),
  ];
  // Under the name of the open space: the others to move to, and the way to a new one. The
  // user's own name is the app's, not a space's, and is changed from here too.
  const enterSpace = (space: Space) =>
    void act(async () => {
      const result = await api.command<{ saved: boolean }>('space:open', { id: space.id });
      setToast(
        `‘${space.name}’ 워크스페이스를 열었어요.${result.saved ? ' 측정 중이던 세션은 저장했어요.' : ''}`,
      );
    });
  const spaceMenu: Pick<MenuState, 'label' | 'items'> = {
    label: '워크스페이스',
    items: [
      { heading: '워크스페이스' },
      ...data.spaces.list.map((space) => ({
        label: space.name,
        checked: space.current,
        onSelect: () => {
          if (!space.current) enterSpace(space);
        },
      })),
      // In a browser there is one workspace for now.
      ...(isWeb
        ? []
        : [
            null,
            { label: '새 워크스페이스…', onSelect: () => ctx.open({ type: 'space' }) },
            {
              label: '워크스페이스 관리…',
              onSelect: () => ctx.open({ type: 'settings', page: 'spaces' }),
            },
          ]),
      null,
      { heading: `@${data.settings.username || 'archive'}` },
      { label: '사용자 명 수정', onSelect: () => ctx.open({ type: 'profile' }) },
    ],
  };
  // On a phone the selected task comes up as a sheet, and the lists are a screen of their own.
  const sideShown = phone ? showList : showList || !!(showTimer && selected);
  const phoneTab: PhoneTab | null = sideShown
    ? 'tasks'
    : view === 'timeline'
      ? 'today'
      : view === 'calendar' || view === 'stats'
        ? view
        : null;
  // What the open screen is called: as the list of screens names it, or the day that is shown.
  const shownDate = fromDay(day);
  const screenName =
    view === 'timeline'
      ? day === today
        ? '오늘'
        : `${shownDate.getMonth() + 1}월 ${shownDate.getDate()}일`
      : { calendar: '달력', tasks: '모든 업무', stats: '통계', archive: '아카이브' }[view];
  return (
    <div
      className={`desktop-app${phone ? ' phone' : ''}${sideShown ? '' : ' panel-closed'}${sidebar ? ' sidebar-open' : ''}${sidebar === 'pinned' ? ' sidebar-pinned' : ''}${sidebarHidden ? ' sidebar-hidden' : ''}`}
    >
      <header className="titlebar">
        {/* The project list's button, only while the list is a drawer or put away. */}
        <button
          ref={toggleRef}
          className="icon-button sidebar-toggle"
          aria-label="프로젝트 목록"
          aria-expanded={drawer ? !!sidebar : true}
          title={`프로젝트 목록 (${keyLabel('B')})`}
          onPointerEnter={(event) => {
            // Resting on the button is enough; passing over it on the way elsewhere is not.
            if (event.pointerType !== 'mouse' || sidebar || !drawer) return;
            clearTimeout(hoverTimer.current);
            hoverTimer.current = window.setTimeout(() => setSidebar((now) => now || 'hover'), 120);
          }}
          onPointerLeave={() => clearTimeout(hoverTimer.current)}
          onClick={() => toggleSidebar()}
        >
          <PanelLeft />
        </button>
      </header>
      <div className="app-layout">
        <aside className="sidebar">
          {phone && <h1 className="phone-title">더보기</h1>}
          <div className="side-me">
            <SpaceButton
              space={data.spaces.list.find((space) => space.current)}
              onOpen={(at) => setMenu({ x: at.left, y: at.bottom + 4, ...spaceMenu })}
            />
            <button
              className="goal-button"
              aria-label="목표 수정"
              title={
                data.settings.goalDate
                  ? `${data.settings.goalName} · ${goalPeriod(data.settings.goalDate, data.settings.goalEndDate)} · 클릭하여 수정`
                  : '목표명과 목표 날짜 설정'
              }
              onClick={() => setDialog({ type: 'goal' })}
            >
              {data.settings.goalName && data.settings.goalDate ? (
                <>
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
          </div>
          <nav className="main-nav">
            <button
              className={view === 'timeline' ? 'active' : ''}
              data-nav="timeline"
              onClick={() => {
                setView('timeline');
                setDay(recordDay(Date.now()));
              }}
            >
              오늘
            </button>
            <button
              className={view === 'calendar' ? 'active' : ''}
              data-nav="calendar"
              onClick={() => setView('calendar')}
            >
              달력
            </button>
            <button className={view === 'tasks' ? 'active' : ''} onClick={() => setView('tasks')}>
              {phone && (
                <i className="more-tile" aria-hidden="true">
                  <ListChecks size={18} />
                </i>
              )}
              모든 업무<span>{pendingTasks.length}</span>
              {phone && <ChevronRight className="more-go" size={18} aria-hidden="true" />}
            </button>
            <button
              className={view === 'stats' ? 'active' : ''}
              data-nav="stats"
              onClick={() => setView('stats')}
            >
              통계
            </button>
            <button
              className={view === 'archive' ? 'active' : ''}
              onClick={() => setView('archive')}
            >
              {phone && (
                <i className="more-tile" aria-hidden="true">
                  <Archive size={18} />
                </i>
              )}
              아카이브
              {phone && <ChevronRight className="more-go" size={18} aria-hidden="true" />}
            </button>
          </nav>
          <div className="sidebar-section-title">
            <span>프로젝트</span>
            <button
              className="icon-button sidebar-sort"
              aria-label="목록 정렬"
              aria-haspopup="menu"
              title="목록 순서"
              onClick={sortMenu}
            >
              순서
            </button>
            <IconButton label="새 프로젝트" onClick={() => setDialog({ type: 'project' })}>
              <Plus />
            </IconButton>
          </div>
          <div className="project-tree">
            {activeProjects.length === 0 && (
              <button
                className="project-empty-start"
                onClick={() => setDialog({ type: 'project' })}
              >
                아직 프로젝트가 없어요.
                <span>
                  <Plus size={13} />첫 프로젝트 만들기
                </span>
              </button>
            )}
            {shownProjects.map((p) => (
              <div
                className={`project-group${dropClass(p.id)}`}
                key={p.id}
                onDragOver={(event) => {
                  if (drag?.kind === 'project' && drag.id !== p.id) hoverRow(event, p.id);
                }}
                onDrop={(event) => {
                  if (drag?.kind !== 'project' || over?.id !== p.id) return;
                  event.preventDefault();
                  placeProject(drag.id, p.id, over.after);
                  endDrag();
                }}
              >
                <div
                  className="project-row"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', p.name);
                    setDrag({ kind: 'project', id: p.id, home: '' });
                  }}
                  onDragEnd={endDrag}
                  onContextMenu={(event) => projectMenu(event, p)}
                >
                  <button
                    className="project-toggle"
                    aria-expanded={openFolders.has(p.id)}
                    onClick={() =>
                      setOpenFolders((old) => {
                        const next = new Set(old);
                        next.has(p.id) ? next.delete(p.id) : next.add(p.id);
                        return next;
                      })
                    }
                  >
                    {phone ? (
                      // The same letter the project's capsules carry on the day.
                      <b className="more-tile pc" style={{ '--pc': p.color } as CSSProperties}>
                        {[...p.name.trim()][0]}
                      </b>
                    ) : (
                      <i className="pc" style={{ '--pc': p.color } as CSSProperties} />
                    )}
                    <span title={p.name}>{p.name}</span>
                    <em>{pendingTasks.filter((t) => t.projectId === p.id).length || ''}</em>
                  </button>
                  <IconButton
                    label={`${p.name} 수정`}
                    className="project-edit"
                    onClick={() => setDialog({ type: 'project', project: p })}
                  >
                    <MoreHorizontal />
                  </IconButton>
                  <IconButton
                    label={`${p.name}에 업무 추가`}
                    onClick={() => setDialog({ type: 'task', projectId: p.id })}
                  >
                    <Plus />
                  </IconButton>
                </div>
                {openFolders.has(p.id) && (
                  <div className="project-tasks">
                    {listed(p).map((t) => {
                      // A task whose first day is still ahead waits, dimmed, until then.
                      const waiting = !t.completed && notStarted(t, calendarDay);
                      return (
                        <button
                          className={`task-tree-row ${selectedId === t.id ? 'selected' : ''} ${t.completed ? 'completed' : ''}${waiting ? ' upcoming' : ''}${dropClass(t.id)}`}
                          key={t.id}
                          draggable={!t.completed}
                          onClick={() => void selectTask(t)}
                          onContextMenu={(event) => taskMenu(event, p, t)}
                          onDragStart={(event) => {
                            event.stopPropagation();
                            event.dataTransfer.effectAllowed = 'move';
                            event.dataTransfer.setData('text/plain', t.title);
                            setDrag({ kind: 'task', id: t.id, home: p.id });
                          }}
                          onDragEnd={endDrag}
                          onDragOver={(event) => {
                            // Tasks are reordered inside their own project, among the unfinished ones.
                            if (
                              drag?.kind === 'task' &&
                              drag.home === p.id &&
                              drag.id !== t.id &&
                              !t.completed
                            )
                              hoverRow(event, t.id);
                          }}
                          onDrop={(event) => {
                            if (drag?.kind !== 'task' || over?.id !== t.id) return;
                            event.preventDefault();
                            event.stopPropagation();
                            placeTask(p, drag.id, t.id, over.after);
                            endDrag();
                          }}
                        >
                          <span title={t.title}>{t.title}</span>
                          <small>
                            {current?.taskId === t.id ? (
                              <b>{current.status === 'running' ? '집중 중' : '멈춤'}</b>
                            ) : waiting ? (
                              `${shortDay(t.startDate)}부터`
                            ) : t.dueDate ? (
                              t.dueDate.slice(5).replace('-', '.')
                            ) : t.needsDate ? (
                              '날짜 미정'
                            ) : null}
                          </small>
                        </button>
                      );
                    })}
                    {!data.tasks.some((t) => t.projectId === p.id) && (
                      <button
                        className="empty-project"
                        onClick={() => setDialog({ type: 'task', projectId: p.id })}
                      >
                        + 첫 업무 추가
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="side-foot">
            {/* A new version: ready to put in place, or (on a Mac) out on GitHub. */}
            {(data.update.status === 'ready' || data.update.status === 'available') && (
              <button
                className="update-button"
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
            <button onClick={() => setDialog({ type: 'guide' })}>
              {phone && (
                <i className="more-tile" aria-hidden="true">
                  <BookOpen size={18} />
                </i>
              )}
              사용 안내
              {phone && <ChevronRight className="more-go" size={18} aria-hidden="true" />}
            </button>
            <button onClick={openSettings}>
              {phone && (
                <i className="more-tile" aria-hidden="true">
                  <Settings size={18} />
                </i>
              )}
              {settingsLabel}
              {phone && <ChevronRight className="more-go" size={18} aria-hidden="true" />}
            </button>
          </div>
        </aside>
        <main
          key={view}
          className={`main-content ${view === 'timeline' ? 'day-main' : `view-main view-${view}`}`}
        >
          {view === 'timeline' ? (
            <DayView
              ctx={ctx}
              setDay={setDay}
              search={search}
              setSearch={setSearch}
              searchRef={searchRef}
              matches={matching}
              events={calendarEvents}
              taskMenu={(event, task, first) => {
                const p = projectOf(task);
                if (p) taskMenu(event, p, task, first);
              }}
              startSelected={() => void toggleTimer()}
              newTask={newTask}
            />
          ) : view === 'calendar' ? (
            <CalendarView
              ctx={ctx}
              tools={viewTools}
              openDay={(key) => {
                setDay(key);
                setView('timeline');
              }}
            />
          ) : view === 'stats' ? (
            <Stats data={data} now={now} tools={viewTools} onToast={setToast} onError={setError} />
          ) : (
            <>
              <ViewHead
                title={view === 'tasks' ? '모든 업무' : '아카이브'}
                tools={viewTools}
                back={phone ? { label: '더보기', onClick: () => setSidebar('pinned') } : undefined}
              >
                {view === 'tasks' && (
                  <div className="task-filters">
                    <label className="completed-visibility">
                      <input
                        type="checkbox"
                        checked={showPastCompleted}
                        onChange={(e) => setShowPastCompleted(e.target.checked)}
                      />
                      지난 완료 업무 포함
                    </label>
                    <Choice
                      title="업무 정렬"
                      value={data.settings.taskSort}
                      onChange={(taskSort) => void run('settings:update', { taskSort })}
                      options={[
                        { value: 'recent', label: '목록 순서' },
                        { value: 'priority', label: '중요도순' },
                        { value: 'due', label: '마감순' },
                      ]}
                    />
                  </div>
                )}
              </ViewHead>
              <ProjectBoard
                data={data}
                archived={view === 'archive'}
                sort={view === 'archive' ? 'recent' : data.settings.taskSort}
                onMenu={(event, p, t) => taskMenu(event, p, t)}
                matching={(t) =>
                  matching(t) &&
                  (view === 'archive' ||
                    showPastCompleted ||
                    !t.completed ||
                    completionDay(t) === recordDay(now))
                }
                taskSeconds={taskSeconds}
                selectTask={(t) => void selectTask(t)}
                editProject={(p) => setDialog({ type: 'project', project: p })}
                editTask={(t) => setDialog({ type: 'task', task: t })}
                command={(name, payload) => void run(name, payload)}
              />
            </>
          )}
        </main>
        <aside className="insights">
          {phone && <h1 className="phone-title">업무</h1>}
          {phone ? null : selected && showTimer ? (
            <TaskPanel
              ctx={ctx}
              task={selected}
              onNext={() => void startNext()}
              onFold={() => setShowTimer(false)}
              onTag={setSearch}
            />
          ) : (
            selected && (
              <button
                className="task-fold"
                {...{ [SWITCH]: 'any' }}
                onClick={() => setShowTimer(true)}
              >
                {selected.title} 펼치기
              </button>
            )
          )}
          {view === 'timeline' && (
            <DayPlan
              data={data}
              day={day}
              today={today}
              seconds={totalToday}
              sessions={sessionsToday.filter((s) => recordDay(s.startedAt) === day).length}
              onOpen={(t) => void selectTask(t)}
              run={run}
              menu={phone ? ctx.menu : undefined}
            />
          )}
          <Unscheduled ctx={ctx} tasks={pendingTasks.filter(matching)} newTask={newTask} />
          {isMac && (
            <button className="connection-status" onClick={openSettings}>
              <span>
                Apple 연동
                <small>
                  {data.apple.error
                    ? '연결 상태 확인 필요'
                    : data.settings.appleEnabled
                      ? '미리알림 · 캘린더 연결됨'
                      : '미리알림과 캘린더 연결하기'}
                </small>
              </span>
            </button>
          )}
          {/* Google Calendar, wherever it can be connected: on Windows it stands in for Apple's. */}
          {(settings.googleEnabled || (!isMac && data.google.available)) && (
            <button
              className="connection-status"
              onClick={() => setDialog({ type: 'settings', page: 'google' })}
            >
              <span>
                Google 캘린더
                <small>
                  {!settings.googleEnabled
                    ? 'Google 캘린더 연결하기'
                    : data.google.error || !data.google.connected
                      ? '연결 상태 확인 필요'
                      : data.google.busy
                        ? '동기화 중…'
                        : data.google.lastSync
                          ? `캘린더 연결됨 · 동기화 ${timeOf(data.google.lastSync)}`
                          : '캘린더 연결됨'}
                </small>
              </span>
            </button>
          )}
        </aside>
      </div>
      <button
        className="sidebar-backdrop"
        aria-label="프로젝트 목록 닫기"
        onClick={() => setSidebar(false)}
      />
      {/* In a single-column window the workspace and the tasks take turns; this is the switch. */}
      {phone ? (
        <PhoneNav
          tab={sidebar ? null : phoneTab}
          more={!!sidebar || (!sideShown && (view === 'tasks' || view === 'archive'))}
          onTab={(tab) => {
            setSidebar(false);
            if (tab === 'today' && phoneTab === 'today') setDay(recordDay(Date.now()));
            setShowTimer(false);
            setShowList(tab === 'tasks');
            if (tab !== 'tasks') setView(tab === 'today' ? 'timeline' : tab);
          }}
          onMore={() => toggleSidebar()}
          onAdd={(event) =>
            ctx.menu(event, '추가', [
              { label: '새 업무', onSelect: newTask },
              { label: '시간 계획', onSelect: () => setDialog({ type: 'plan' }) },
              { label: '집중 기록 추가', onSelect: () => setDialog({ type: 'addSession' }) },
              null,
              { label: '새 프로젝트', onSelect: () => setDialog({ type: 'project' }) },
            ])
          }
        />
      ) : (
        // In a single-column window the open screen and the tasks take turns; this is the switch.
        // Its first button carries the name of the screen it brings back.
        <nav className="fold-switch" aria-label="화면 전환">
          <button
            aria-pressed={!sideShown}
            onClick={() => {
              setShowTimer(false);
              setShowList(false);
            }}
          >
            {screenName}
          </button>
          <button
            aria-pressed={sideShown}
            onClick={() => {
              setShowTimer(true);
              setShowList(true);
            }}
          >
            업무
          </button>
        </nav>
      )}
      <TimerBar
        ctx={ctx}
        selected={selected}
        mode={mode}
        setMode={setMode}
        minutes={minutes}
        setMinutes={setMinutes}
        validMinutes={validMinutes}
        busy={busy}
        onToggle={() =>
          // An open session comes first, even while another (finished) task is being looked at.
          current
            ? void act(async () => {
                await api.command(current.status === 'running' ? 'timer:pause' : 'timer:resume');
              })
            : void toggleTimer()
        }
        onOpen={(task) => {
          setSelectedId(task.id);
          setShowTimer(true);
        }}
        sheet={timerSheet}
        setSheet={setTimerSheet}
      />
      {phone && selected && showTimer && (
        <PhoneSheet
          label={selected.title}
          className="task-sheet"
          onClose={() => setShowTimer(false)}
        >
          <TaskPanel
            ctx={ctx}
            task={selected}
            onNext={() => void startNext()}
            onFold={() => setShowTimer(false)}
            onTag={(tag) => {
              setSearch(tag);
              setShowTimer(false);
            }}
            onFocus={() => {
              // Its own session is opened; anything else is started with the bar's settings.
              if (current?.taskId !== selected.id) void toggleTimer();
              setShowTimer(false);
              setTimerSheet(true);
            }}
          />
        </PhoneSheet>
      )}
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <IconButton label="오류 닫기" onClick={() => setError('')}>
            <X />
          </IconButton>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {dialog?.type === 'guide' && (
        <Modal title="사용 안내" size="guide" onClose={() => setDialog(null)}>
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
        <Modal title="시간 계획" size="confirm" onClose={() => setDialog(null)}>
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
                className="danger-link"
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
          fresh={
            colors.find((c) => !data.projects.some((p) => !p.archived && p.color === c)) ||
            colors[data.projects.length % colors.length]
          }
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
                  : '프로젝트를 보관했어요. 아카이브에서 복원할 수 있어요.',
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
        <Modal title="집중 세션 삭제" size="confirm" onClose={() => setDialog(null)}>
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
          open={setDialog}
          toast={setToast}
        />
      )}
      {dialog?.type === 'space' && (
        <NewSpaceDialog
          data={data}
          close={() => setDialog(dialog.back ? { type: 'settings', page: 'spaces' } : null)}
          done={(message) => {
            setDialog(null);
            setToast(message);
          }}
        />
      )}
      {dialog?.type === 'spaceDelete' && (
        <DeleteSpaceDialog
          space={dialog.space}
          close={() => setDialog({ type: 'settings', page: 'spaces' })}
          done={(message) => {
            setDialog({ type: 'settings', page: 'spaces' });
            setToast(message);
          }}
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
type TaskFields = {
  title: string;
  projectId: string;
  notes: string;
  tags: string[];
  dueDate: string;
  startDate: string;
  priority: number;
};
/** What is saved after the task itself: its amount, review count, stuck flag and steps. */
type TaskProgress = {
  progressDone: number;
  progressTotal: number;
  progressUnit: string;
  reviewCount: number;
  stuck: boolean;
  /** The whole list as written. A step that keeps its id keeps its tick. */
  steps: { id?: string; title: string }[];
};
type TaskForm = {
  title: string;
  project: string;
  notes: string;
  tags: string;
  due: string;
  start: string;
  priority: number;
  done: string;
  total: string;
  unit: string;
  review: number;
  stuck: boolean;
  steps: StepDraft[];
};
function TaskDialog({
  task,
  projectId,
  data,
  close,
  notify,
  onSave,
  onArchive,
  busy,
}: {
  task?: Task;
  projectId?: string;
  data: Snapshot;
  close: () => void;
  notify: (message: string) => void;
  /** Resolves to whether the task was saved. */
  onSave: (fields: TaskFields, progress: TaskProgress) => Promise<boolean>;
  onArchive: () => Promise<void>;
  busy: boolean;
}) {
  const study = data.settings.useMode !== 'work';
  const draft = useDraft<TaskForm>(task ? `task:${task.id}` : 'task:new', {
    title: task?.title || '',
    project:
      task?.projectId ||
      projectId ||
      data.projects.find((p) => !p.archived && !p.isInbox)?.id ||
      '',
    notes: task?.notes || '',
    tags: task?.tags.join(', ') || '',
    due: task?.dueDate || '',
    start: task?.startDate || '',
    priority: task?.priority ?? 1,
    done: String(task?.progressDone || ''),
    total: String(task?.progressTotal || ''),
    unit: task?.progressUnit || '',
    review: task?.reviewCount || 0,
    stuck: task?.stuck || false,
    // Steps already saved keep their id; the ones typed here get one when the task is saved.
    steps: (task?.steps || []).map(({ id, title, done }) => ({ id, title, done })),
  });
  const form = draft.value,
    set = draft.set;
  const [error, setError] = useState('');
  // A new task on a phone asks for its name, project, deadline and importance; the rest waits
  // behind one line until it is wanted, or is already there because something is in it.
  const phone = usePhone();
  const [more, setMore] = useState(
    () =>
      !!task ||
      !!(form.start || form.tags || form.notes || form.total || form.review || form.stuck) ||
      form.steps.length > 0,
  );
  const all = more || !phone;
  // Closing without saving keeps what was typed; the next time this window opens it is back.
  const leave = () => {
    if (draft.dirty) notify('쓰던 내용은 보관해 뒀어요. 다시 열면 이어서 쓸 수 있어요.');
    close();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const amount = Math.min(100000, Number(form.total) || 0);
    const saved = await onSave(
      {
        title: form.title,
        projectId: form.project,
        notes: form.notes,
        tags: form.tags
          .split(',')
          .map((t) => t.trim().replace(/^#/, ''))
          .filter(Boolean),
        dueDate: form.due,
        startDate: form.start,
        priority: form.priority,
      },
      {
        progressTotal: amount,
        progressDone: Math.min(amount || 100000, Number(form.done) || 0),
        progressUnit: form.unit,
        reviewCount: form.review,
        stuck: form.stuck,
        steps: form.steps
          .filter((step) => step.title.trim())
          .map(({ id, title }) => ({ id, title: title.trim() })),
      },
    );
    if (saved) draft.clear();
  };
  const digits = (field: 'done' | 'total') => (e: { target: { value: string } }) =>
    set({ [field]: e.target.value.replace(/\D/g, '').slice(0, 6) });
  // With steps, how far along the task is reads from the steps; an amount would say it twice.
  const stepped = form.steps.some((step) => step.title.trim());
  return (
    <Modal title={task ? '업무 수정' : '새로운 업무'} size="form" onClose={leave}>
      <form onSubmit={(e) => void submit(e)}>
        {draft.restored && <DraftNote reset={draft.reset} />}
        <label className="field">
          <span>업무 이름</span>
          <input
            required
            maxLength={500}
            placeholder="무엇에 집중할까요?"
            value={form.title}
            onChange={(e) => set({ title: e.target.value })}
            autoFocus
          />
        </label>
        <div className={phone ? 'field-rows' : 'form-grid'}>
          <ChoiceRow
            label="프로젝트"
            title="프로젝트"
            icon={<Folder size={20} />}
            required
            value={form.project}
            onChange={(project) => set({ project })}
            options={data.projects
              .filter((p) => !p.archived && (!p.isInbox || p.id === task?.projectId))
              .map((p) => ({
                value: p.id,
                label: p.isInbox ? '미분류' : p.name,
                color: p.color,
              }))}
          />
          <DateRow
            label="마감일"
            hint={task?.needsDate ? '불러온 업무예요 · 날짜를 정해 주세요' : '선택'}
            title="마감일"
            icon={<CalendarDays size={20} />}
            empty={task?.needsDate ? '날짜를 정해 주세요' : '없음'}
            value={form.due}
            onChange={(due) => set({ due })}
          />
          <div className="field">
            <span>
              {phone && (
                <i className="field-row-icon" aria-hidden="true">
                  <Flag size={20} />
                </i>
              )}
              중요도
            </span>
            <div className="segmented" role="group" aria-label="중요도">
              {PRIORITIES.map((item) => (
                <button
                  type="button"
                  key={item.value}
                  aria-pressed={form.priority === item.value}
                  onClick={() => set({ priority: item.value })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {/* A task that runs over several days also has a first day. */}
          {all && (
            <DateRow
              label="시작일"
              hint="선택"
              title="시작일"
              icon={<CalendarArrowUp size={20} />}
              value={form.start}
              onChange={(start) => set({ start })}
            />
          )}
        </div>
        {!all && (
          <button type="button" className="form-more" onClick={() => setMore(true)}>
            시작일, 태그, {study ? '분량, ' : ''}단계, 메모 정하기
          </button>
        )}
        {all && (
          <label className="field">
            <span>
              태그 <small>쉼표로 구분</small>
            </span>
            <input
              value={form.tags}
              maxLength={500}
              onChange={(e) => set({ tags: e.target.value })}
              placeholder="과제, 코딩, 읽기"
            />
          </label>
        )}
        {all && study && (
          <div className="form-grid amount-row">
            <div className="field">
              <span>
                분량 <small>선택 · 문제나 쪽처럼 셀 수 있을 때</small>
              </span>
              {stepped ? (
                <p className="field-note">단계가 있어서 단계 진행으로 보여 줘요.</p>
              ) : (
                <div className="inline-fields">
                  <input
                    aria-label="끝낸 분량"
                    inputMode="numeric"
                    value={form.done}
                    placeholder="0"
                    disabled={!form.total}
                    onChange={digits('done')}
                  />
                  <span>/</span>
                  <input
                    aria-label="전체 분량"
                    inputMode="numeric"
                    value={form.total}
                    placeholder="전체"
                    onChange={digits('total')}
                  />
                  <select
                    aria-label="분량 단위"
                    value={form.unit}
                    onChange={(e) => set({ unit: e.target.value })}
                  >
                    <option value="">단위</option>
                    {[...new Set([...UNITS, form.unit])].filter(Boolean).map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="field">
              <span>회독 · 막힘</span>
              <div className="inline-fields">
                <button
                  type="button"
                  className="secondary square"
                  aria-label="회독 하나 줄이기"
                  disabled={form.review <= 0}
                  onClick={() => set({ review: form.review - 1 })}
                >
                  −
                </button>
                <b>{form.review}회독</b>
                <button
                  type="button"
                  className="secondary square"
                  aria-label="회독 하나 늘리기"
                  disabled={form.review >= 1000}
                  onClick={() => set({ review: form.review + 1 })}
                >
                  +
                </button>
                <label className="completed-visibility">
                  <input
                    type="checkbox"
                    checked={form.stuck}
                    onChange={(e) => set({ stuck: e.target.checked })}
                  />
                  막힌 업무로 표시
                </label>
              </div>
            </div>
          </div>
        )}
        {all && (
          <div className="field">
            <span>단계 나누기 {!phone && <small>Enter 다음 단계 · Shift+Enter 줄바꿈</small>}</span>
            <StepsEditor steps={form.steps} onChange={(steps) => set({ steps })} />
          </div>
        )}
        {all && (
          <label className="field">
            <span>메모</span>
            <textarea
              rows={3}
              maxLength={20000}
              value={form.notes}
              onChange={(e) => set({ notes: e.target.value })}
              placeholder="다음에 할 일, 기억해 둘 내용을 적어 주세요."
            />
          </label>
        )}
        <p className="form-hint">
          {isMac ? (
            <>
              {task?.reminderId
                ? '제목·메모·마감일·완료 상태는 연결된 미리알림에 반영돼요.'
                : data.settings.appleEnabled && data.settings.reminderListId && !task
                  ? '선택한 미리알림 목록에 [생성일–마감일] [프로젝트명] 업무명으로 생성돼요.'
                  : 'Mac에 저장돼요. 새 업무는 미리알림 연동을 켜면 선택한 목록에도 생성돼요.'}{' '}
              프로젝트와 태그는 이 앱에서 관리해요.
            </>
          ) : (
            `이 ${deviceName}에 저장돼요.`
          )}
        </p>
        {error && <p className="field-error">{error}</p>}
        <div className="modal-actions">
          {task && !task.archived && (
            <button
              type="button"
              className="muted-button"
              onClick={() => {
                void onArchive().catch((e) => setError(errors(e)));
              }}
            >
              앱에서 보관
            </button>
          )}
          <button type="button" className="secondary" onClick={leave}>
            취소
          </button>
          <button className="primary" disabled={busy || !form.title.trim()}>
            {busy ? <LoaderCircle className="spin" size={15} /> : null}저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ProjectDialog({
  project,
  fresh,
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
  /** The colour a new project starts in: the first of the six that no open project has. */
  fresh: string;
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
  const phone = usePhone();
  const draft = useDraft(project ? `project:${project.id}` : 'project:new', {
    name: project?.name || '',
    color: project?.color || fresh,
    // A saved make-up to start a new project from; '' for an empty one.
    template: '',
  });
  const { name, color } = draft.value,
    template = templates.some((item) => item.id === draft.value.template)
      ? draft.value.template
      : '',
    setName = (value: string) => draft.set({ name: value }),
    setColor = (value: string) => draft.set({ color: value });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const leave = () => {
    if (draft.dirty) notify('쓰던 내용은 보관해 뒀어요. 다시 열면 이어서 쓸 수 있어요.');
    close();
  };
  return (
    <Modal
      title={confirmDelete ? '프로젝트 삭제' : project ? '프로젝트 수정' : '새 프로젝트'}
      onClose={leave}
      size={confirmDelete ? 'confirm' : undefined}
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
            void onSave({ name, color, mark: project?.mark || '', template }).then(
              (saved) => saved && draft.clear(),
            );
          }}
        >
          {draft.restored && <DraftNote reset={draft.reset} />}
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
            <span>프로젝트 색상</span>
            <div className="color-options">
              {[...new Set([...colors, ...(project?.color ? [project.color] : [])])].map((c) => (
                <button
                  type="button"
                  className="pc"
                  aria-label={`색상 ${COLOUR_NAMES[colors.indexOf(c)] || c}`}
                  aria-pressed={c === color}
                  title={COLOUR_NAMES[colors.indexOf(c)]}
                  key={c}
                  style={{ '--pc': c } as CSSProperties}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>
          {!project && templates.length > 0 && (
            <div className={phone ? 'field-rows' : undefined}>
              <ChoiceRow
                label="저장한 구성에서 시작"
                hint="선택"
                title="저장한 구성"
                name="저장한 구성"
                icon={<LayoutTemplate size={20} />}
                value={template}
                onChange={(value) => draft.set({ template: value })}
                options={[
                  { value: '', label: '빈 프로젝트' },
                  ...templates.map((item) => ({
                    value: item.id,
                    label: item.name,
                    note: `업무 ${item.taskCount}개`,
                  })),
                ]}
              />
            </div>
          )}
          {project && !project.archived && (
            <div className="setting-row">
              <span>
                구성
                <small>업무와 단계, 순서를 이름 붙여 저장해 두고 비슷한 프로젝트에 불러와요.</small>
              </span>
              <div className="setting-controls">
                <button
                  type="button"
                  className="text-button"
                  disabled={!taskCount}
                  onClick={() => openTemplate('save')}
                >
                  구성 저장
                </button>
                <button
                  type="button"
                  className="text-button"
                  disabled={!templates.length}
                  onClick={() => openTemplate('load')}
                >
                  구성 불러오기
                </button>
              </div>
            </div>
          )}
          {project && (
            <div className="setting-row">
              <span>
                보관
                <small>보관하면 업무와 집중 기록을 유지한 채 목록에서 숨겨요.</small>
              </span>
              <div className="setting-controls">
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => void onArchive()}
                >
                  {project.archived ? '프로젝트 복원' : '프로젝트 보관'}
                </button>
              </div>
            </div>
          )}
          <div className="modal-actions">
            {project && (
              <button
                type="button"
                className="danger-link"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                프로젝트 삭제
              </button>
            )}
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
function ProjectBoard({
  data,
  archived,
  sort,
  matching,
  taskSeconds,
  selectTask,
  editProject,
  editTask,
  onMenu,
  command,
}: {
  data: Snapshot;
  archived: boolean;
  sort: Preferences['taskSort'];
  matching: (t: Task) => boolean;
  taskSeconds: (id: string) => number;
  selectTask: (t: Task) => void;
  editProject: (p: Project) => void;
  editTask: (t: Task) => void;
  /** The right-click menu of a task that is not put away. */
  onMenu: (event: MouseEvent, p: Project, t: Task) => void;
  command: (name: string, payload: unknown) => void;
}) {
  // Amount and review count are study habits; work mode leaves them out.
  const study = data.settings.useMode !== 'work';
  // '목록 순서' follows the project list: its order of projects, and of the tasks inside each.
  const projects = archived
    ? data.projects
    : arrangeProjects(data.projects, data.settings.projectSort);
  const groups = projects
    .map((project) => {
      const tasks = data.tasks.filter(
        (t) =>
          t.projectId === project.id &&
          (archived ? project.archived || t.archived : !project.archived && !t.archived) &&
          matching(t),
      );
      return {
        project,
        tasks:
          sort === 'recent' && !archived
            ? arrangeTasks(tasks, data.settings.listSort)
            : sortTasks(tasks, sort),
      };
    })
    .filter(({ project, tasks }) => tasks.length > 0 || (archived && project.archived));
  return (
    <div className="task-board">
      {groups.map(({ project: p, tasks }) => (
        <section key={p.id} className="pc" style={{ '--pc': p.color } as CSSProperties}>
          <header className={`board-head${p.isInbox ? ' inbox' : ''}`}>
            <i />
            <h2>{p.isInbox ? '미분류 업무' : p.name}</h2>
            <span>{tasks.length}개</span>
            {p.archived && <span className="archive-badge">보관됨</span>}
            {p.archived && (
              <button
                className="text-button"
                onClick={() => command('project:archive', { id: p.id, archived: false })}
              >
                프로젝트 복원
              </button>
            )}
            {!p.isInbox && (
              <IconButton label={`${p.name} 수정`} onClick={() => editProject(p)}>
                <MoreHorizontal />
              </IconButton>
            )}
          </header>
          {tasks.map((t) => {
            const late = !archived && !t.completed && !!t.dueDate && t.dueDate < dayKey(new Date()),
              seconds = taskSeconds(t.id);
            return (
              <div
                className={`task-card ${t.completed ? 'is-completed' : ''}`}
                key={t.id}
                onContextMenu={archived ? undefined : (event) => onMenu(event, p, t)}
              >
                <button
                  className="task-check"
                  disabled={archived}
                  aria-label={`${t.title} ${t.completed ? '완료 취소' : '완료'}`}
                  onClick={() => command('task:complete', { id: t.id, completed: !t.completed })}
                >
                  {t.completed && (
                    <svg viewBox="0 0 26 26" aria-hidden="true">
                      <path d="M7.5 13.5l4 4 7.5-8.5" />
                    </svg>
                  )}
                </button>
                <button
                  className="task-card-main"
                  disabled={archived}
                  onClick={() => selectTask(t)}
                >
                  <strong>
                    <PriorityBadge task={t} />
                    {t.title}
                  </strong>
                  <span>
                    {t.tags.map((tag) => (
                      <small key={tag}>#{tag}</small>
                    ))}
                    {/* How far along: by steps when the task has them, otherwise by its amount. */}
                    {t.steps.length > 0 ? (
                      <small>
                        단계 {t.steps.filter((step) => step.done).length}/{t.steps.length}
                      </small>
                    ) : (
                      study && amountText(t) && <small>{amountText(t)}</small>
                    )}
                    {study && t.reviewCount > 0 && <small>{t.reviewCount}회독</small>}
                    {t.stuck && !t.completed && <small>막힘</small>}
                    {/* A task with a first day shows its whole period; otherwise its deadline. */}
                    {(t.startDate || t.dueDate) && (
                      <small className={`when${late ? ' overdue' : ''}`}>{periodText(t)}</small>
                    )}
                    {t.needsDate && !t.completed && <small className="when">날짜 미정</small>}
                  </span>
                </button>
                <span className="task-card-duration">{seconds >= 1 && duration(seconds)}</span>
                {archived ? (
                  !p.archived && (
                    <button
                      className="text-button"
                      onClick={() => command('task:archive', { id: t.id, archived: false })}
                    >
                      복원
                    </button>
                  )
                ) : (
                  <IconButton label={`${t.title} 수정`} onClick={() => editTask(t)}>
                    <Pencil />
                  </IconButton>
                )}
              </div>
            );
          })}
          {p.archived && tasks.length === 0 && (
            <p className="quiet-empty">보관된 프로젝트예요. 복원하면 업무를 추가할 수 있어요.</p>
          )}
        </section>
      ))}
      {groups.length === 0 && (
        <p className="large-empty">
          {archived ? '보관한 프로젝트나 업무가 없어요' : '표시할 업무가 없어요'}
        </p>
      )}
    </div>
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
        <p className="form-hint">워크스페이스 메뉴에 표시되는 이름이에요.</p>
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
  const phone = usePhone();
  const draft = useDraft('goal', { name, date, end });
  const { name: goalName, date: goalDate, end: goalEnd } = draft.value,
    setGoalName = (value: string) => draft.set({ name: value });
  const leave = () => {
    if (draft.dirty) notify('쓰던 내용은 보관해 뒀어요. 다시 열면 이어서 쓸 수 있어요.');
    close();
  };
  const finish = (saved: boolean) => saved && draft.clear();
  return (
    <Modal title="목표 설정" onClose={leave}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(goalName, goalDate, goalEnd).then(finish);
        }}
      >
        {draft.restored && <DraftNote reset={draft.reset} />}
        <label className="field">
          <span>목표명</span>
          <input
            autoFocus
            required
            maxLength={60}
            placeholder="예: 이번 달 책 한 권 읽기"
            value={goalName}
            onChange={(e) => setGoalName(e.target.value)}
          />
        </label>
        <div className={phone ? 'field-rows' : 'form-grid'}>
          <DateRow
            label="목표 날짜"
            title="목표 날짜"
            icon={<Target size={20} />}
            required
            empty="날짜 고르기"
            value={goalDate}
            onChange={(date) => draft.set({ date })}
          />
          {/* A goal that runs over several days also has a last day. */}
          <DateRow
            label="끝나는 날"
            hint="선택 · 며칠에 걸친 목표일 때"
            title="끝나는 날"
            icon={<Flag size={20} />}
            min={goalDate || undefined}
            value={goalEnd}
            onChange={(end) => draft.set({ end })}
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
  initialPage,
  open,
  toast,
}: {
  data: Snapshot;
  close: () => void;
  onError: (s: string) => void;
  /** The part to bring into view when the window opens from a link to it. */
  initialPage?: SettingsPage;
  /** Opens another window in this one's place. */
  open: (dialog: DialogState) => void;
  toast: (message: string) => void;
}) {
  const work = data.settings.useMode === 'work';
  const pages: [SettingsPage, string][] = [
    ['screen', '화면'],
    ['study', work ? '작업 방식' : '공부 방식'],
    ['timer', '타이머'],
    ['rest', '휴식'],
    ['sound', '알림음 · 기록'],
    ['goal', '하루 목표'],
    ['desktop', '데스크톱'],
    ['spaces', '워크스페이스'],
    ['records', '집중 기록'],
    ...(isMac ? [['apple', 'Apple 연동'] as [SettingsPage, string]] : []),
    ['google', 'Google 캘린더'],
    ['update', '업데이트'],
    ['about', '정보'],
  ];
  const [busy, setBusy] = useState(false),
    [list, setList] = useState(data.settings.reminderListId || ''),
    [links, setLinks] = useState<{ listId: string; projectId: string; newProjectName?: string }[]>(
      data.settings.reminderLinks || [],
    ),
    [calendar, setCalendar] = useState(data.settings.eventCalendarId || ''),
    [message, setMessage] = useState(''),
    [failure, setFailure] = useState('');
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    setFailure('');
    try {
      await fn();
    } catch (e) {
      setFailure(errors(e));
    } finally {
      setBusy(false);
    }
  }
  const problem = failure || (!message && data.apple.error) || '';
  return (
    <Modal title={settingsLabel} size="settings" onClose={close}>
      <SettingsNav pages={pages} initial={initialPage} />
      <div className="settings-content">
        <StudySettings data={data} onError={onError} />
        <SpaceSettings data={data} open={open} toast={toast} />
        <RecordTransfer data={data} />
        {isMac && (
          <Section
            page="apple"
            title="Apple 미리알림 · 캘린더"
            status={problem ? '연결 오류' : data.settings.appleEnabled ? '연결됨' : '미연결'}
            tone={problem ? 'bad' : data.settings.appleEnabled ? 'ok' : undefined}
          >
            <p className="settings-description">
              계획과 실행을 한곳에서 이어가세요. 새 업무는 기본 미리알림 목록에 저장돼요. 프로젝트별
              연동을 지정하면 해당 프로젝트의 새 업무는 지정한 별도 목록에 저장돼요. 제목은
              [생성일–마감일] [프로젝트명] 업무명 형식이며, 마감일이 없으면 생성일만 표시해요.
              제목·메모·마감일·완료 상태를 양방향으로 동기화해요.
            </p>
            {!data.apple.available && (
              <p className="field-error">
                애플 연동 모듈이 준비되지 않았어요. 앱 빌드 상태를 확인해 주세요.
              </p>
            )}
            <div className="setting-row">
              <span>접근 권한</span>
              <button
                className="secondary"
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
            </div>
            {data.apple.connected && (
              <>
                <label className="setting-row study-field">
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
                  <div className="setting-row">
                    <span>
                      프로젝트별 미리알림 연동
                      <small>
                        예: 과제 목록 ↔ 과제 프로젝트. 가져온 업무의 수정·마감일·완료 상태를
                        양방향으로 반영해요.
                      </small>
                    </span>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => setLinks([...links, { listId: '', projectId: '' }])}
                    >
                      + 연동 추가
                    </button>
                  </div>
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
                                      projectId: e.target.value === '__new__' ? '' : e.target.value,
                                      newProjectName: e.target.value === '__new__' ? '' : undefined,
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
                                disabled={links.some((r, i) => i !== index && r.projectId === p.id)}
                              >
                                {p.name}
                                {p.archived ? ' (보관됨)' : ''}
                              </option>
                            ))}
                          <option value="__new__">+ 새 프로젝트 만들기</option>
                        </select>
                      </label>
                      <IconButton
                        label={`연동 ${index + 1} 제거`}
                        disabled={busy}
                        onClick={() => setLinks(links.filter((_, i) => i !== index))}
                      >
                        <X />
                      </IconButton>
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
                  <p className="form-hint">연동을 제거해도 가져온 업무와 Apple 원본은 유지돼요.</p>
                </div>
                <label className="setting-row study-field">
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
                  {data.apple.lastSync && (
                    <span>
                      마지막 동기화 {new Date(data.apple.lastSync).toLocaleString('ko-KR')}
                    </span>
                  )}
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
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        const saved = await api.command<Preferences>('settings:update', {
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
                </div>
              </>
            )}
            {(problem || message) && (
              <p className={`settings-message ${problem ? 'bad' : ''}`} role="status">
                {problem || message}
              </p>
            )}
            <p className="settings-description">
              원본에서도 수정된 업무는 자동으로 덮어쓰지 않고 충돌을 알려줘요. 앱의 ‘보관’은 애플
              미리알림을 삭제하지 않아요.
            </p>
          </Section>
        )}
        <GoogleSettings data={data} />
        <UpdateSettings data={data} />
        <Section page="about" title="정보">
          <div className="setting-row">
            <span>
              이 {deviceName}에 안전하게 보관
              <small>
                {isWeb
                  ? '프로젝트와 집중 기록은 이 브라우저 안에만 저장돼요.'
                  : '프로젝트와 집중 기록은 로컬 SQLite에 저장돼요.'}
              </small>
            </span>
            {!isWeb && (
              <button
                className="secondary"
                onClick={() => void api.command('data:show').catch((e) => onError(errors(e)))}
              >
                저장 폴더
              </button>
            )}
          </div>
          <div className="setting-row">
            <span>버전</span>
            <p className="version">
              archive v{__APP_VERSION__.split('.')[1]} · {__APP_VERSION__}
            </p>
          </div>
        </Section>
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
    [message, setMessage] = useState(''),
    [failure, setFailure] = useState('');
  useEffect(
    () => () => {
      void api.command('records:cancel').catch(() => {});
    },
    [],
  );
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    setFailure('');
    try {
      await fn();
    } catch (error) {
      setFailure(errors(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section
      page="records"
      title="집중 기록 옮기기"
      label="집중 기록 옮기기"
      className="record-transfer"
    >
      <div className="setting-row">
        <span>
          내보내기
          <small>종료한 세션만 내보내요. 측정 중이라면 세션을 종료한 뒤 내보내 주세요.</small>
        </span>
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
      </div>
      <div className="setting-row">
        <span>
          가져오기
          <small>
            {isMac ? '다른 Mac에서' : '다른 PC나 Mac에서'} 내보낸 파일을 가져와 집중 기록을 합쳐요.
            이미 가져온 기록과 이 {deviceName}에서 삭제한 기록은 건너뛰어요.
          </small>
        </span>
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
      {preview && (
        <div className="record-import-preview">
          <strong>
            추가할 기록 {preview.count}개 · {duration(preview.seconds)}
          </strong>
          <p>
            기존·삭제 기록 {preview.skipped}개 제외. 연결할 업무를 확인해 주세요.{' '}
            {isMac
              ? '새 업무는 원래 프로젝트에 추가되며 미리알림에는 자동 생성되지 않아요.'
              : '새 업무는 원래 프로젝트에 추가돼요.'}
          </p>
          <div className="record-import-tasks">
            {preview.tasks.map((t) => (
              <label className="setting-row study-field" key={t.id}>
                <span>
                  {t.title}
                  <small>
                    {t.projectName} · {t.count}개 · {duration(t.seconds)}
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
              {busy ? <LoaderCircle size={14} className="spin" /> : null}기록 합치기
            </button>
          </div>
        </div>
      )}
      {(failure || message) && (
        <p className={`settings-message ${failure ? 'bad' : ''}`} role="status">
          {failure || message}
        </p>
      )}
    </Section>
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
