import MiniTimer from './MiniTimer';
import SessionForm from './SessionForm';
import PlanForm from './PlanForm';
import Onboarding from './Onboarding';
import UsageGuide from './UsageGuide';
import Stats, { useAutoExport } from './Stats';
import StudySettings, { modeDefaults } from './StudySettings';
import { TimerExtras, DayPlan, PriorityBadge, PRIORITIES } from './StudyPanels';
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
import {
  BookOpen,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowUpRight,
  Archive,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock3,
  Folder,
  FolderPlus,
  LayoutDashboard,
  Link2,
  LoaderCircle,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Square,
  Timer,
  Trash2,
  X,
  ExternalLink,
  Pencil,
  PanelTop,
  Sun,
  Moon,
  Bell,
  CheckCircle2,
  ChartColumn,
  Coffee,
} from 'lucide-react';
import type {
  Project,
  Task,
  Session,
  Snapshot,
  Plan,
  Preferences,
  TimerState,
  CalendarEvent,
} from './types';
import { isMac, deviceName, settingsLabel } from './platform';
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
  recordDay,
  setDayStartHour,
  getDayStartHour,
  sortTasks,
} from './utils';
const api = window.focusdesk;
const isWidget = new URLSearchParams(location.search).has('widget');
type DialogState =
  | { type: 'task'; task?: Task; projectId?: string }
  | { type: 'project'; project?: Project }
  | { type: 'addSession' }
  | { type: 'plan'; taskId?: string }
  | { type: 'planDetail'; plan: Plan }
  | { type: 'editSession'; session: Session }
  | { type: 'deleteSession'; session: Session }
  | { type: 'goal' }
  | { type: 'settings' }
  | { type: 'profile' }
  | { type: 'guide' }
  | { type: 'schedule'; task: Task }
  | null;
const colors = ['#ac9ae6', '#82afd1', '#9abbab', '#d6ab79', '#cc92a6', '#a0b6cf'];
function IconButton({
  label,
  children,
  onClick,
  className = '',
  disabled = false,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function FocusReadout({
  mode,
  target,
  seconds,
  display = 'default',
  note,
}: {
  mode: 'pomo' | 'free';
  target: number;
  seconds: number;
  display?: Preferences['clockDisplay'];
  note?: string;
}) {
  const step = countdownStep(seconds, target),
    angle = step.fraction * 360;
  // 'elapsed' counts a pomodoro up; 'hidden' keeps only the circle so the clock is not a distraction.
  const digits =
    display === 'hidden'
      ? '· · ·'
      : clock(
          mode === 'pomo'
            ? display === 'elapsed'
              ? target - step.remaining
              : step.remaining
            : seconds,
        );
  const label =
    display === 'hidden'
      ? '숫자 숨김'
      : note || (mode === 'pomo' && display !== 'elapsed' ? '남은 시간' : '경과 시간');
  return (
    <div className={`focus-readout ${mode === 'free' ? 'focus-readout-free' : ''}`}>
      {mode === 'pomo' && (
        <div
          className="focus-circle"
          role="img"
          aria-label={`남은 시간 ${step.remaining}초`}
          data-remaining-seconds={step.remaining}
          style={{
            background: `conic-gradient(var(--mint) 0deg ${angle}deg, transparent ${angle}deg 360deg)`,
          }}
        />
      )}
      <div className="focus-readout-center">
        <div className={`timer-digits${display === 'hidden' ? ' timer-digits-hidden' : ''}`}>
          {digits}
        </div>
        <span>{label}</span>
      </div>
    </div>
  );
}
function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const old = document.activeElement as HTMLElement | null;
    const panel = ref.current;
    panel?.querySelector<HTMLElement>('input,button,select')?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        const els = Array.from(
          panel?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),textarea,select,a[href]',
          ) || [],
        );
        const first = els[0],
          last = els.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      old?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={ref} className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <IconButton label="닫기" onClick={onClose}>
            <X />
          </IconButton>
        </header>
        {children}
      </div>
    </div>
  );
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
    [view, setView] = useState<'timeline' | 'tasks' | 'stats' | 'archive'>('timeline'),
    [busy, setBusy] = useState(false),
    [showPastCompleted, setShowPastCompleted] = useState(false);
  const soundRef = useRef({ sound: 'system', volume: 60 });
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
  useAutoExport(isWidget ? null : data);
  async function run<T = unknown>(name: string, payload?: unknown): Promise<T | undefined> {
    try {
      return await api.command<T>(name, payload);
    } catch (e) {
      setError(errors(e));
      return undefined;
    }
  }
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(errors(e));
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return (
      <div className="loading">
        <div className="brand-mark">
          <Timer />
        </div>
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
      setOpenFolders((old) => new Set([...old, t.projectId]));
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
        preferences={data.settings}
        onFinish={async ({ useMode, ...profile }) => {
          await api.command('settings:update', modeDefaults(useMode));
          await api.command('onboarding:done', profile);
        }}
      />
    );
  return (
    <div className="desktop-app">
      <header className="titlebar">
        <button
          className="window-title workspace-name"
          aria-label="사용자 명 수정"
          title="사용자 명 수정"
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
                ? `${data.settings.goalName} · ${data.settings.goalDate} · 클릭하여 수정`
                : '목표명과 목표 날짜 설정'
            }
            onClick={() => setDialog({ type: 'goal' })}
          >
            {data.settings.goalName && data.settings.goalDate ? (
              <>
                <strong>{data.settings.goalName}</strong>
                <b>{goalCountdown(data.settings.goalDate, dayKey(new Date(now)))}</b>
              </>
            ) : (
              <span>목표 설정</span>
            )}
          </button>
          <button onClick={() => void run('widget:show')} title="플로팅 위젯 열기">
            <PanelTop size={14} /> 미니 타이머
          </button>
        </div>
      </header>
      <div className="app-layout">
        <aside className="sidebar">
          <nav className="main-nav">
            <button
              className={view === 'timeline' ? 'active' : ''}
              onClick={() => setView('timeline')}
            >
              <LayoutDashboard />
              {'@' + day.replaceAll('-', '').slice(2)}
            </button>
            <button className={view === 'tasks' ? 'active' : ''} onClick={() => setView('tasks')}>
              <CheckCheck />
              모든 업무<span>{pendingTasks.length}</span>
            </button>
            <button className={view === 'stats' ? 'active' : ''} onClick={() => setView('stats')}>
              <ChartColumn />
              통계
            </button>
            <button
              className={view === 'archive' ? 'active' : ''}
              onClick={() => setView('archive')}
            >
              <Archive />
              아카이브
            </button>
          </nav>
          <div className="sidebar-section-title">
            <span>프로젝트</span>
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
            {activeProjects.map((p) => (
              <div className="project-group" key={p.id}>
                <div className="project-row">
                  <button
                    className="project-toggle"
                    onClick={() =>
                      setOpenFolders((old) => {
                        const next = new Set(old);
                        next.has(p.id) ? next.delete(p.id) : next.add(p.id);
                        return next;
                      })
                    }
                  >
                    <ChevronRight className={openFolders.has(p.id) ? 'rotated' : ''} size={12} />
                    <Folder size={15} style={{ color: p.color }} />
                    <span title={p.name}>{p.name}</span>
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
                    {allTasks
                      .filter((t) => t.projectId === p.id && visibleOnDay(t) && matching(t))
                      .map((t) => (
                        <button
                          className={`task-tree-row ${selectedId === t.id ? 'selected' : ''} ${t.completed ? 'completed' : ''}`}
                          key={t.id}
                          onClick={() => void selectTask(t)}
                        >
                          <span
                            className="task-tree-dot"
                            style={{ background: current?.taskId === t.id ? p.color : undefined }}
                          >
                            {t.completed ? <Check size={10} /> : null}
                          </span>
                          <span title={t.title}>{t.title}</span>
                          <small>
                            {current?.taskId === t.id ? (
                              <span className="equalizer">
                                <i />
                                <i />
                                <i />
                              </span>
                            ) : t.dueDate ? (
                              t.dueDate.slice(5).replace('-', '.')
                            ) : (
                              '·'
                            )}
                          </small>
                        </button>
                      ))}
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
          <button className="sidebar-help" onClick={() => setDialog({ type: 'guide' })}>
            <BookOpen />
            사용 안내
          </button>
          <div className="sidebar-bottom">
            <button onClick={openSettings}>
              <Settings2 />
              {settingsLabel}
            </button>
            <IconButton label="보관한 업무" onClick={() => setView('archive')}>
              <Archive />
            </IconButton>
          </div>
        </aside>
        <main className="main-content">
          <div className="page-header">
            <div className={`page-heading ${view === 'timeline' ? 'date-heading' : ''}`}>
              {view !== 'timeline' && (
                <p>
                  {view === 'tasks'
                    ? 'ONE THING AT A TIME'
                    : view === 'stats'
                      ? 'YOUR TIME, IN NUMBERS'
                      : 'YOUR WORK, KEPT SAFE'}
                </p>
              )}
              <h1>
                {view === 'timeline'
                  ? '@' + day.replaceAll('-', '').slice(2)
                  : view === 'tasks'
                    ? '모든 업무'
                    : view === 'stats'
                      ? '통계'
                      : '아카이브'}
              </h1>
              {view === 'timeline' && (
                <span
                  className="header-focus-time"
                  aria-label={`선택한 날짜의 집중 시간 ${focusTimeLabel}`}
                  title="선택한 날짜의 집중 시간"
                >
                  {focusTimeLabel}
                </span>
              )}
            </div>
            <div className="page-actions">
              <div className="search-box">
                <Search size={15} />
                <input
                  aria-label="업무 검색"
                  placeholder="업무, 태그 검색"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <IconButton label="검색 지우기" onClick={() => setSearch('')}>
                    <X />
                  </IconButton>
                )}
              </div>
              <button
                className="button-light"
                onClick={() =>
                  setDialog(
                    activeProjects.length
                      ? {
                          type: 'task',
                          projectId:
                            (!project?.isInbox ? project?.id : undefined) || activeProjects[0]?.id,
                        }
                      : { type: 'project' },
                  )
                }
              >
                <Plus size={15} />새 업무
              </button>
            </div>
          </div>
          {current && (
            <button
              className="live-strip"
              onClick={() => {
                setSelectedId(current.taskId);
                setShowTimer(true);
              }}
            >
              <span className={`live-dot ${current.status === 'paused' ? 'paused' : ''}`} />
              <span>
                {activeTask?.title}
                <small>
                  {current.status === 'running' ? '집중 중' : '일시정지'} ·{' '}
                  {current.mode === 'pomo' ? '뽀모도로' : '자율 측정'}
                </small>
              </span>
              <strong>
                {data.settings.clockDisplay === 'hidden'
                  ? '· · ·'
                  : clock(
                      current.mode === 'pomo' && data.settings.clockDisplay !== 'elapsed'
                        ? Math.ceil(current.targetSeconds - currentElapsed)
                        : currentElapsed,
                    )}
              </strong>
              <ArrowUpRight size={15} />
            </button>
          )}
          {!current && data.rest && (
            <button
              className="live-strip rest-strip"
              onClick={() => {
                setSelectedId(data.rest!.taskId);
                setShowTimer(true);
              }}
            >
              <Coffee size={15} />
              <span>
                {data.rest.long ? '긴 휴식' : '휴식'}
                <small>끝나면 알려 드려요</small>
              </span>
              <strong>
                {clock(
                  Math.max(0, data.rest.remainingSeconds - (now - data.rest.serverNow) / 1000),
                )}
              </strong>
              <ArrowUpRight size={15} />
            </button>
          )}
          {view === 'timeline' ? (
            <>
              <div className="timeline-toolbar">
                <div className="date-navigation">
                  <IconButton label="이전 날" onClick={() => shiftDay(-1)}>
                    <ChevronLeft />
                  </IconButton>
                  <label className="date-picker">
                    <CalendarDays size={15} />
                    <span>
                      {fromDay(day).toLocaleDateString('ko-KR', {
                        month: 'long',
                        day: 'numeric',
                        weekday: 'long',
                      })}
                    </span>
                    <input
                      type="date"
                      aria-label="기록 날짜"
                      value={day}
                      onChange={(e) => {
                        if (e.target.value) setDay(e.target.value);
                      }}
                    />
                  </label>
                  <IconButton label="다음 날" onClick={() => shiftDay(1)}>
                    <ChevronRight />
                  </IconButton>
                  <button className="today-button" onClick={() => setDay(recordDay(Date.now()))}>
                    오늘
                  </button>
                </div>
                <div className="timeline-legend">
                  {!isMac && (
                    <button
                      className="session-add-button"
                      onClick={() => setDialog({ type: 'plan' })}
                    >
                      <Plus size={13} />
                      시간 계획
                    </button>
                  )}
                  {(isMac || dayPlans.length > 0) && (
                    <span>
                      <i className="planned-dot" />
                      계획
                    </span>
                  )}
                  <span>
                    <i className="actual-dot" />
                    집중 기록
                  </span>
                </div>
              </div>
              <DayPlan
                data={data}
                day={day}
                today={recordDay(now)}
                seconds={totalToday}
                sessions={sessionsToday.filter((s) => recordDay(s.startedAt) === day).length}
                onOpen={(t) => void selectTask(t)}
                run={run}
              />
              <section className="day-task-history" aria-label="이날의 업무">
                <div className="section-header">
                  <h2>{day === recordDay(now) ? '오늘 수행한 업무' : '이날 수행한 업무'}</h2>
                  <span>{performedTasks.length}개</span>
                </div>
                {performedTasks.length ? (
                  performedTasks.map((t) => (
                    <button className="day-task-row" key={t.id} onClick={() => void selectTask(t)}>
                      {completionDay(t) === day ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}
                      <span>
                        <strong>{t.title}</strong>
                        <small>
                          {data.projects.find((p) => p.id === t.projectId)?.isInbox
                            ? '미분류'
                            : data.projects.find((p) => p.id === t.projectId)?.name}
                          {completionDay(t) === day
                            ? ` · ${t.completedAt ? '완료' : '완료 · 마감일 기준'}`
                            : ''}
                        </small>
                      </span>
                      {dayTaskSeconds(t.id) > 0 && <b>{duration(dayTaskSeconds(t.id))}</b>}
                    </button>
                  ))
                ) : (
                  <p className="quiet-empty">이날 집중하거나 완료한 업무가 없어요.</p>
                )}
              </section>
              <Timeline
                data={data}
                day={day}
                now={now}
                onTask={(t) => void selectTask(t)}
                onPlan={(plan) => setDialog({ type: 'planDetail', plan })}
                onConnect={openSettings}
                search={search}
              />
              <section className="session-history">
                <div className="section-header">
                  <h2>집중 세션</h2>
                  <div className="session-history-actions">
                    <span>{sessionsToday.length}개 완료</span>
                    <button
                      className="session-add-button"
                      onClick={() => setDialog({ type: 'addSession' })}
                    >
                      <Plus size={13} />
                      기록 추가
                    </button>
                  </div>
                </div>
                {sessionsToday.length === 0 ? (
                  <p className="quiet-empty">세션을 마치거나 기록을 직접 추가하면 여기에 쌓여요.</p>
                ) : (
                  sessionsToday.map((s) => {
                    const task = data.tasks.find((t) => t.id === s.taskId),
                      p = data.projects.find((p) => p.id === task?.projectId);
                    return (
                      <div key={s.id} className="session-row">
                        <button
                          className="session-open"
                          onClick={() => task && void selectTask(task)}
                        >
                          <span className="session-color" style={{ background: p?.color }} />
                          <span>
                            <strong>{task?.title || '보관한 업무'}</strong>
                            <small>
                              {p?.name} ·{' '}
                              {s.mode === 'manual'
                                ? '직접 추가'
                                : s.mode === 'pomo'
                                  ? '뽀모도로'
                                  : '자율 측정'}
                            </small>
                          </span>
                          <time>
                            {timeOf(s.startedAt)}–{timeOf(s.endedAt)}
                          </time>
                          <b>{duration(secondsInDay(s, day))}</b>
                          <ChevronRight size={14} />
                        </button>
                        <IconButton
                          label={`${task?.title || '업무'} ${timeOf(s.startedAt)} 집중 세션 수정`}
                          className="session-edit"
                          onClick={() => setDialog({ type: 'editSession', session: s })}
                        >
                          <Pencil />
                        </IconButton>
                        <IconButton
                          label={`${task?.title || '업무'} ${timeOf(s.startedAt)} 집중 세션 삭제`}
                          className="session-delete"
                          onClick={() => setDialog({ type: 'deleteSession', session: s })}
                        >
                          <Trash2 />
                        </IconButton>
                      </div>
                    );
                  })
                )}
              </section>
            </>
          ) : view === 'stats' ? (
            <Stats data={data} now={now} onToast={setToast} onError={setError} />
          ) : (
            <>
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
                  <select
                    aria-label="업무 정렬"
                    value={data.settings.taskSort}
                    onChange={(e) => void run('settings:update', { taskSort: e.target.value })}
                  >
                    <option value="recent">최근 수정순</option>
                    <option value="priority">중요도순</option>
                    <option value="due">마감순</option>
                  </select>
                </div>
              )}
              <ProjectBoard
                data={data}
                archived={view === 'archive'}
                sort={view === 'archive' ? 'recent' : data.settings.taskSort}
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
          {selected && showTimer ? (
            <section className="timer-panel" aria-label="집중 타이머">
              <div className="timer-panel-top">
                <span>
                  <b style={{ background: project?.color }} />
                  {project?.name.replace('[Coursework] ', '')}
                </span>
                <IconButton label="타이머 접기" onClick={() => setShowTimer(false)}>
                  <ChevronDown />
                </IconButton>
              </div>
              <div className="timer-task-name">
                <h2>{selected.title}</h2>
                <IconButton
                  label="선택한 업무 수정"
                  onClick={() => setDialog({ type: 'task', task: selected })}
                >
                  <Pencil />
                </IconButton>
              </div>
              <div className="mode-toggle" role="group" aria-label="측정 모드">
                <button
                  aria-pressed={timerMode === 'pomo'}
                  disabled={!!current && current.taskId === selectedId}
                  onClick={() => setMode('pomo')}
                >
                  <Timer size={13} />
                  뽀모도로
                </button>
                <button
                  aria-pressed={timerMode === 'free'}
                  disabled={!!current && current.taskId === selectedId}
                  onClick={() => setMode('free')}
                >
                  <Clock3 size={13} />
                  자율 측정
                </button>
              </div>
              {timerMode === 'pomo' && (
                <div className="duration-control">
                  <label htmlFor="session-minutes">이번 세션</label>
                  <div>
                    <input
                      id="session-minutes"
                      aria-label="집중 시간 (분)"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={3}
                      value={current?.taskId === selectedId ? current.targetSeconds / 60 : minutes}
                      disabled={!!current && current.taskId === selectedId}
                      onChange={(e) => {
                        if (/^\d{0,3}$/.test(e.target.value)) setMinutes(e.target.value);
                      }}
                    />
                    <span>분</span>
                  </div>
                  {!validMinutes && (
                    <small className="field-error">1–240분으로 입력해 주세요.</small>
                  )}
                </div>
              )}
              <FocusReadout
                mode={timerMode}
                target={target}
                seconds={timerSeconds}
                display={data.settings.clockDisplay}
                note={
                  current?.taskId === selectedId && current.overtimeFrom
                    ? `목표 ${Math.round(current.overtimeFrom / 60)}분 넘김`
                    : undefined
                }
              />
              <div className="timer-buttons">
                <button
                  className="primary"
                  disabled={
                    busy ||
                    selected.completed ||
                    selected.archived ||
                    (timerMode === 'pomo' && !validMinutes)
                  }
                  onClick={() => void toggleTimer()}
                >
                  {current?.taskId === selectedId && current.status === 'running' ? (
                    <Pause size={15} />
                  ) : (
                    <Play size={15} />
                  )}{' '}
                  {current?.taskId === selectedId
                    ? current.status === 'running'
                      ? '일시정지'
                      : '시작'
                    : '시작'}
                </button>
                <button
                  className="timer-stop"
                  aria-label="세션 종료"
                  disabled={!current || current.taskId !== selectedId || busy}
                  onClick={() => void run('timer:stop')}
                >
                  <Square size={13} />
                  종료
                </button>
              </div>
              <TimerExtras data={data} task={selected} now={now} day={recordDay(now)} run={run} />
              <div className="task-total">
                <span>이 업무 누적</span>
                <strong>{duration(taskSeconds(selected.id))}</strong>
              </div>
              <div className="timer-task-actions">
                {isMac && (
                  <button
                    className="wide-secondary"
                    onClick={() => setDialog({ type: 'schedule', task: selected })}
                  >
                    <CalendarDays size={13} />
                    작업 시간 예약
                  </button>
                )}
                {!isMac && !selected.completed && (
                  <button
                    className="wide-secondary"
                    onClick={() => setDialog({ type: 'plan', taskId: selected.id })}
                  >
                    <CalendarDays size={13} />
                    시간 계획
                  </button>
                )}
                <button
                  className="wide-secondary"
                  onClick={() =>
                    void run('task:complete', { id: selected.id, completed: !selected.completed })
                  }
                >
                  <Check size={13} />
                  {selected.completed ? '완료 취소' : '업무 완료'}
                </button>
              </div>
              {(selected.tags.length > 0 || selected.notes) && (
                <div className="timer-task-details">
                  {selected.tags.length > 0 && (
                    <div className="tags">
                      {selected.tags.map((t) => (
                        <button key={t} onClick={() => setSearch(t)}>
                          #{t}
                        </button>
                      ))}
                    </div>
                  )}
                  {selected.notes && <p className="task-notes">{selected.notes}</p>}
                </div>
              )}
              {selected.reminderId && (
                <span className="linked-label">
                  <Link2 size={11} />
                  미리알림 연결됨{selected.dirty ? ' · 변경 대기' : ''}
                </span>
              )}
            </section>
          ) : (
            <button
              className="timer-placeholder"
              onClick={() => {
                if (selected) setShowTimer(true);
                else if (pendingTasks[0]) void selectTask(pendingTasks[0]);
              }}
            >
              <Timer />
              <span>
                {selected ? '집중 타이머 다시 열기' : '업무를 선택하고 집중을 시작하세요'}
              </span>
            </button>
          )}
          <div className="insights-heading">
            <span>하루의 흐름</span>
            <Sun size={15} />
          </div>
          <section className="summary-card due-card">
            <div className="card-heading">
              <h2>다가오는 마감</h2>
              <Clock3 size={14} />
            </div>
            {pendingTasks
              .filter((t) => t.dueDate)
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
              .slice(0, 5)
              .map((t) => (
                <button className="due-row" key={t.id} onClick={() => void selectTask(t)}>
                  <span>
                    <strong>{t.title}</strong>
                    <small>
                      {data.projects
                        .find((p) => p.id === t.projectId)
                        ?.name.replace('[Coursework] ', '')}
                    </small>
                  </span>
                  <span className={`due-badge ${t.dueDate <= dayKey(new Date()) ? 'urgent' : ''}`}>
                    {dueLabel(t.dueDate)}
                  </span>
                </button>
              ))}
            {!pendingTasks.some((t) => t.dueDate) && (
              <p className="card-hint">정해진 마감이 없어요.</p>
            )}
          </section>
          <section className="summary-card">
            <div className="card-heading">
              <h2>프로젝트별 집중</h2>
              <Folder size={14} />
            </div>
            {data.projects
              .filter((p) => !p.isInbox || projectSeconds(p.id) > 0)
              .map((p) => {
                const sec = projectSeconds(p.id);
                return (
                  <div className="project-stat" key={p.id}>
                    <div>
                      <span>
                        <i style={{ background: p.color }} />
                        {p.isInbox ? '미분류' : p.name.replace('[Coursework] ', '')}
                      </span>
                      <b>{shortDuration(sec)}</b>
                    </div>
                    <div className="stat-track">
                      <span
                        style={{
                          width: totalToday ? `${(sec / totalToday) * 100}%` : '0%',
                          background: p.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            {totalToday === 0 && <p className="card-hint">첫 세션부터 채워질 거예요.</p>}
          </section>
          {isMac && (
            <button className="connection-status" onClick={openSettings}>
              <Link2 size={15} />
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
              <ChevronRight size={14} />
            </button>
          )}
        </aside>
      </div>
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
          <CheckCircle2 size={16} />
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
              await api.command('plan:add', fields);
              setDay(recordDay(fields.startAt));
              setView('timeline');
              setDialog(null);
              setToast('시간 계획을 추가했어요.');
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
            <div className="modal-actions">
              <button
                className="muted-button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await api.command('plan:delete', { id: dialog.plan.id });
                    setDialog(null);
                    setToast('시간 계획을 삭제했어요.');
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
          onSave={async (fields) => {
            await act(async () => {
              const task = await api.command<Task>(dialog.task ? 'task:update' : 'task:add', {
                ...fields,
                ...(dialog.task ? { id: dialog.task.id } : {}),
              });
              setSelectedId(task.id);
              setShowTimer(true);
              setOpenFolders((old) => new Set([...old, task.projectId]));
              setDialog(null);
              setToast('업무를 저장했어요.');
            });
          }}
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
          busy={busy}
          onSave={(fields) =>
            act(async () => {
              const result = await api.command<Project>(
                dialog.project ? 'project:update' : 'project:add',
                { ...fields, ...(dialog.project ? { id: dialog.project.id } : {}) },
              );
              if (result) setOpenFolders((old) => new Set([...old, result.id]));
              setDialog(null);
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
          busy={busy}
          close={() => setDialog(null)}
          save={(name, date) =>
            act(async () => {
              await api.command('goal:update', { name, date });
              setDialog(null);
            })
          }
        />
      )}
      {dialog?.type === 'settings' && (
        <SettingsDialog data={data} close={() => setDialog(null)} onError={setError} />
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
    </div>
  );
}
function Timeline({
  data,
  day,
  now,
  onTask,
  onPlan,
  onConnect,
  search,
}: {
  data: Snapshot;
  day: string;
  now: number;
  onTask: (t: Task) => void;
  onPlan: (plan: Plan) => void;
  onConnect: () => void;
  search: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const range = dayRange(day),
    toMinute = (n: number) => (n - range.start) / 60000;
  type Block = {
    id: string;
    start: number;
    end: number;
    title: string;
    subtitle: string;
    color: string;
    task?: Task;
    plan?: Plan;
    running?: boolean;
  };
  const actual: Block[] = [];
  for (const s of data.sessions) {
    const t = data.tasks.find((t) => t.id === s.taskId),
      p = data.projects.find((p) => p.id === t?.projectId);
    if (
      search &&
      t &&
      !`${t.title} ${t.tags.join(' ')}`.toLowerCase().includes(search.toLowerCase())
    )
      continue;
    for (const [index, seg] of s.segments.entries())
      if (seg.end > range.start && seg.start < range.end)
        actual.push({
          id: `${s.id}:${index}`,
          start: Math.max(range.start, seg.start),
          end: Math.min(range.end, seg.end),
          title: t?.title || '보관한 업무',
          subtitle: p?.name.replace('[Coursework] ', '') || '',
          color: p?.color || '#ac9ae6',
          task: t,
        });
  }
  if (data.timer) {
    const t = data.tasks.find((t) => t.id === data.timer?.taskId),
      p = data.projects.find((p) => p.id === t?.projectId);
    for (const [i, s] of segments(data.timer, now).entries())
      if (s.end > range.start && s.start < range.end)
        actual.push({
          id: `live:${i}`,
          start: Math.max(range.start, s.start),
          end: Math.min(range.end, s.end),
          title: t?.title || '집중 중',
          subtitle: data.timer.status === 'running' ? '집중 중' : '일시정지',
          color: p?.color || '#a0c0ac',
          task: t,
          running: true,
        });
  }
  const planned: Block[] = data.apple.events
    .filter((e) => !e.allDay && e.end > range.start && e.start < range.end)
    .map((e) => ({
      id: e.id,
      start: Math.max(e.start, range.start),
      end: Math.min(e.end, range.end),
      title: e.title,
      subtitle: e.calendar,
      color: '#9aaaac',
    }));
  // Plans made in the app share the lane with calendar events.
  const localPlans = data.plans.filter(
    (plan) => plan.endAt > range.start && plan.startAt < range.end,
  );
  for (const plan of localPlans) {
    const t = data.tasks.find((t) => t.id === plan.taskId),
      p = data.projects.find((p) => p.id === t?.projectId);
    if (!t || t.archived) continue;
    if (search && !`${t.title} ${t.tags.join(' ')}`.toLowerCase().includes(search.toLowerCase()))
      continue;
    planned.push({
      id: `plan:${plan.id}`,
      start: Math.max(plan.startAt, range.start),
      end: Math.min(plan.endAt, range.end),
      title: t.title,
      subtitle: p?.name.replace('[Coursework] ', '') || '',
      color: p?.color || '#9aaaac',
      task: t,
      plan,
    });
  }
  const showPlanned = isMac || localPlans.length > 0;
  const allDay = data.apple.events.filter(
    (e) => e.allDay && e.end > range.start && e.start < range.end,
  );
  // Rows are hours since the day's start, so a day that begins at 4 a.m. still fills one column.
  const offset = getDayStartHour(),
    nowHour = Math.floor(toMinute(now) / 60);
  const all = [...actual, ...planned];
  const isToday = day === recordDay(now);
  const currentMinute = toMinute(now);
  const earliest = all.length
    ? Math.floor(Math.min(...all.map((b) => toMinute(b.start))) / 60)
    : 9 - offset;
  const latest = all.length
    ? Math.ceil(Math.max(...all.map((b) => toMinute(b.end))) / 60)
    : 18 - offset;
  const startHour = Math.max(0, Math.min(9 - offset, earliest, isToday ? nowHour : 9 - offset));
  const endHour = Math.min(24, Math.max(18 - offset, latest, isToday ? nowHour + 2 : 18 - offset));
  const hourHeight = 66,
    height = (endHour - startHour) * hourHeight;
  useEffect(() => {
    if (scrollRef.current) {
      const target = isToday && (data.timer || actual.length) ? currentMinute : startHour * 60;
      scrollRef.current.scrollTop = Math.max(
        0,
        ((target - startHour * 60 - 120) / 60) * hourHeight,
      );
    }
  }, [day, data.timer?.id]);
  const renderBlocks = (blocks: Block[], isPlan: boolean) => {
    const sorted = [...blocks].sort((a, b) => a.start - b.start),
      ends: number[] = [];
    const positioned = sorted.map((b) => {
      let lane = ends.findIndex((end) => end <= b.start);
      if (lane < 0) lane = ends.length;
      ends[lane] = b.end;
      return { ...b, lane };
    });
    const lanes = Math.max(1, ends.length);
    return positioned.map((b) => {
      const h = Math.max(4, ((b.end - b.start) / 3600000) * hourHeight),
        small = h < 42;
      return (
        <button
          key={b.id}
          className={`timeline-block ${isPlan ? 'planned' : 'actual'} ${b.running ? 'running' : ''} ${small ? 'short' : ''}`}
          style={
            {
              top: ((toMinute(b.start) - startHour * 60) / 60) * hourHeight,
              height: h,
              left: `calc(${(b.lane / lanes) * 100}% + 4px)`,
              width: `calc(${100 / lanes}% - 8px)`,
              '--event-color': b.color,
            } as CSSProperties
          }
          title={`${b.title}\n${timeOf(b.start)}–${timeOf(b.end)} · ${duration((b.end - b.start) / 1000)}`}
          onClick={() => {
            if (b.plan) onPlan(b.plan);
            else if (b.task) onTask(b.task);
          }}
        >
          <strong>{b.title}</strong>
          {!small && (
            <>
              <span>
                {timeOf(b.start)} – {timeOf(b.end)}
              </span>
              <small>
                {b.subtitle}
                <b>{shortDuration((b.end - b.start) / 1000)}</b>
              </small>
            </>
          )}
        </button>
      );
    });
  };
  return (
    <div className={`timeline-shell${showPlanned ? '' : ' single-lane'}`}>
      <div className="timeline-columns-heading">
        <span />
        {showPlanned && (
          <span>
            <CalendarDays size={13} />
            계획한 시간
          </span>
        )}
        <span>
          <Timer size={13} />
          실제 집중
        </span>
      </div>
      {allDay.length > 0 && (
        <div className="all-day-row">
          <span>종일</span>
          {allDay.map((e) => (
            <span key={e.id}>{e.title}</span>
          ))}
        </div>
      )}
      <div className="timeline-scroll" ref={scrollRef}>
        <div className="time-grid" style={{ height }}>
          {Array.from({ length: endHour - startHour + 1 }, (_, i) => (
            <div className="hour-line" style={{ top: i * hourHeight }} key={i}>
              <time>{String((startHour + i + offset) % 24).padStart(2, '0')}:00</time>
            </div>
          ))}
          <div className="timeline-lanes">
            {showPlanned && (
              <div className="timeline-lane">
                {renderBlocks(planned, true)}
                {isMac && planned.length === 0 && (
                  <div className="lane-empty planned-empty">
                    <CalendarDays size={24} />
                    <strong>
                      {data.settings.appleEnabled ? '여유로운 일정이에요' : '계획을 위한 자리'}
                    </strong>
                    <span>
                      {data.settings.appleEnabled
                        ? '이날 등록된 일정이 없어요.'
                        : '애플 캘린더를 연결하면\n예정된 일정이 여기에 보여요.'}
                    </span>
                    {!data.settings.appleEnabled && (
                      <button onClick={onConnect}>
                        캘린더 연결 <ArrowUpRight size={12} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="timeline-lane">
              {renderBlocks(actual, false)}
              {actual.length === 0 && (
                <div className="lane-empty">
                  <div className="empty-orbit">
                    <span />
                    <Timer size={25} />
                  </div>
                  <strong>작은 시작이 쌓이는 곳</strong>
                  <span>{'업무를 선택하고 집중을 시작하면\n나만의 타임라인이 만들어져요.'}</span>
                </div>
              )}
            </div>
          </div>
          {isToday && currentMinute >= startHour * 60 && currentMinute < endHour * 60 && (
            <div
              className="now-line"
              style={{ top: ((currentMinute - startHour * 60) / 60) * hourHeight }}
            >
              <span>{timeOf(now)}</span>
              <i />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
function TaskDialog({
  task,
  projectId,
  data,
  close,
  onSave,
  onArchive,
  busy,
}: {
  task?: Task;
  projectId?: string;
  data: Snapshot;
  close: () => void;
  onSave: (fields: {
    title: string;
    projectId: string;
    notes: string;
    tags: string[];
    dueDate: string;
    priority: number;
  }) => Promise<void>;
  onArchive: () => Promise<void>;
  busy: boolean;
}) {
  const [title, setTitle] = useState(task?.title || ''),
    [project, setProject] = useState(
      task?.projectId ||
        projectId ||
        data.projects.find((p) => !p.archived && !p.isInbox)?.id ||
        '',
    ),
    [notes, setNotes] = useState(task?.notes || ''),
    [tags, setTags] = useState(task?.tags.join(', ') || ''),
    [due, setDue] = useState(task?.dueDate || ''),
    [priority, setPriority] = useState(task?.priority ?? 1),
    [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void onSave({
      title,
      projectId: project,
      notes,
      tags: tags
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean),
      dueDate: due,
      priority,
    });
  };
  return (
    <Modal title={task ? '업무 수정' : '새로운 업무'} onClose={close}>
      <form onSubmit={submit}>
        <label className="field">
          <span>업무 이름</span>
          <input
            required
            maxLength={500}
            placeholder="무엇에 집중할까요?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>프로젝트</span>
            <select required value={project} onChange={(e) => setProject(e.target.value)}>
              {data.projects
                .filter((p) => !p.archived && (!p.isInbox || p.id === task?.projectId))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.isInbox ? '미분류' : p.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>
              마감일 <small>선택</small>
            </span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
        </div>
        <div className="field">
          <span>중요도</span>
          <div className="priority-toggle" role="group" aria-label="중요도">
            {PRIORITIES.map((item) => (
              <button
                type="button"
                key={item.value}
                aria-pressed={priority === item.value}
                onClick={() => setPriority(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span>
            태그 <small>쉼표로 구분</small>
          </span>
          <input
            value={tags}
            maxLength={500}
            onChange={(e) => setTags(e.target.value)}
            placeholder="과제, 코딩, 읽기"
          />
        </label>
        <label className="field">
          <span>메모</span>
          <textarea
            rows={4}
            maxLength={20000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="다음에 할 일, 기억해 둘 내용을 적어 주세요."
          />
        </label>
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
            '이 PC에 저장돼요.'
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
              <Archive size={14} />
              앱에서 보관
            </button>
          )}
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={busy || !title.trim()}>
            {busy ? <LoaderCircle className="spin" size={15} /> : null}저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ProjectDialog({
  project,
  taskCount,
  sessionCount,
  close,
  busy,
  onSave,
  onArchive,
  onDelete,
}: {
  project?: Project;
  taskCount: number;
  sessionCount: number;
  close: () => void;
  busy: boolean;
  onSave: (fields: { name: string; color: string }) => Promise<void>;
  onArchive: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(project?.name || ''),
    [color, setColor] = useState(project?.color || colors[0]),
    [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <Modal
      title={confirmDelete ? '프로젝트 삭제' : project ? '프로젝트 수정' : '새 프로젝트'}
      onClose={close}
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
            void onSave({ name, color });
          }}
        >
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
              {colors.map((c) => (
                <button
                  type="button"
                  aria-label={`색상 ${c}`}
                  aria-pressed={c === color}
                  key={c}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                >
                  {c === color && <Check size={16} />}
                </button>
              ))}
            </div>
          </div>
          {project && (
            <div className="project-lifecycle">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void onArchive()}
              >
                <Archive size={14} />
                {project.archived ? '프로젝트 복원' : '프로젝트 보관'}
              </button>
              <button
                type="button"
                className="danger-link"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={14} />
                프로젝트 삭제
              </button>
              <p>보관하면 업무와 집중 기록을 유지한 채 목록에서 숨겨요.</p>
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={close}>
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
  command: (name: string, payload: unknown) => void;
}) {
  const groups = data.projects
    .map((project) => ({
      project,
      tasks: sortTasks(
        data.tasks.filter(
          (t) =>
            t.projectId === project.id &&
            (archived ? project.archived || t.archived : !project.archived && !t.archived) &&
            matching(t),
        ),
        sort,
      ),
    }))
    .filter(({ project, tasks }) => tasks.length > 0 || (archived && project.archived));
  return (
    <div className="task-board">
      {groups.map(({ project: p, tasks }) => (
        <section key={p.id}>
          <div className="section-header">
            <h2>
              {p.isInbox ? (
                <CheckCheck size={16} />
              ) : (
                <Folder size={16} style={{ color: p.color }} />
              )}
              {p.isInbox ? '미분류 업무' : p.name}
              {p.archived && <small className="archive-badge">보관됨</small>}
            </h2>
            <div className="archive-actions">
              <span>{tasks.length}개</span>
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
            </div>
          </div>
          {tasks.map((t) => (
            <div className={`task-card ${t.completed ? 'is-completed' : ''}`} key={t.id}>
              <button
                className="task-check"
                disabled={archived}
                aria-label={`${t.title} ${t.completed ? '완료 취소' : '완료'}`}
                onClick={() => command('task:complete', { id: t.id, completed: !t.completed })}
              >
                {t.completed ? <CheckCircle2 /> : <Circle />}
              </button>
              <button className="task-card-main" disabled={archived} onClick={() => selectTask(t)}>
                <strong>
                  <PriorityBadge task={t} />
                  {t.title}
                </strong>
                <span>
                  {t.tags.map((tag) => (
                    <small key={tag}>#{tag}</small>
                  ))}
                  {t.dueDate && (
                    <small
                      className={t.dueDate < dayKey(new Date()) && !t.completed ? 'overdue' : ''}
                    >
                      {t.dueDate} · {dueLabel(t.dueDate)}
                    </small>
                  )}
                </span>
              </button>
              <span className="task-card-duration">{duration(taskSeconds(t.id))}</span>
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
          ))}
          {p.archived && tasks.length === 0 && (
            <p className="quiet-empty">보관된 프로젝트예요. 복원하면 업무를 추가할 수 있어요.</p>
          )}
        </section>
      ))}
      {groups.length === 0 && (
        <div className="large-empty">
          <Archive size={30} />
          <h2>{archived ? '보관한 프로젝트나 업무가 없어요' : '표시할 업무가 없어요'}</h2>
        </div>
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
  save: (username: string) => Promise<void>;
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
  busy,
  close,
  save,
}: {
  name: string;
  date: string;
  busy: boolean;
  close: () => void;
  save: (name: string, date: string) => Promise<void>;
}) {
  const [goalName, setGoalName] = useState(name),
    [goalDate, setGoalDate] = useState(date);
  return (
    <Modal title="목표 설정" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(goalName, goalDate);
        }}
      >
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
        <label className="field">
          <span>목표 날짜</span>
          <input
            type="date"
            required
            value={goalDate}
            onChange={(e) => setGoalDate(e.target.value)}
          />
        </label>
        {goalName.trim() && goalDate && (
          <div className="goal-preview">
            <strong>{goalName.trim()}</strong>
            <b>{goalCountdown(goalDate, dayKey(new Date()))}</b>
          </div>
        )}
        <div className="modal-actions">
          {name && (
            <button
              type="button"
              className="muted-button"
              disabled={busy}
              onClick={() => void save('', '')}
            >
              목표 지우기
            </button>
          )}
          <button type="button" className="secondary" onClick={close}>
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
}: {
  data: Snapshot;
  close: () => void;
  onError: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [list, setList] = useState(data.settings.reminderListId || ''),
    [links, setLinks] = useState<{ listId: string; projectId: string; newProjectName?: string }[]>(
      data.settings.reminderLinks || [],
    ),
    [calendar, setCalendar] = useState(data.settings.eventCalendarId || ''),
    [message, setMessage] = useState('');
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
    <Modal title={settingsLabel} onClose={close}>
      <div className="settings-content">
        <StudySettings data={data} onError={onError} />
        <RecordTransfer data={data} />
        {isMac && (
          <div className="settings-section">
            <div className="settings-title">
              <div className="settings-icon">
                <Link2 />
              </div>
              <div>
                <h3>Apple 미리알림 · 캘린더</h3>
                <p>계획과 실행을 한곳에서 이어가세요.</p>
              </div>
              <span className={`status-pill ${data.settings.appleEnabled ? 'connected' : ''}`}>
                {data.settings.appleEnabled ? '연결됨' : '미연결'}
              </span>
            </div>
            <p className="settings-description">
              새 업무는 기본 미리알림 목록에 저장돼요. 프로젝트별 연동을 지정하면 해당 프로젝트의 새
              업무는 지정한 별도 목록에 저장돼요. 제목은 [생성일–마감일] [프로젝트명] 업무명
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
              {busy ? <LoaderCircle className="spin" size={15} /> : <Link2 size={15} />}{' '}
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
                    예: 과제 목록 ↔ 과제 프로젝트. 가져온 업무의 수정·마감일·완료 상태를 양방향으로
                    반영해요.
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
                    <RefreshCw size={14} className={busy ? 'spin' : ''} />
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
        <div className="settings-section">
          <label className="setting-toggle">
            <span>
              <Bell size={17} />
              <span>
                데스크톱 알림<small>집중 완료 · 오늘 마감 · 지난 마감</small>
              </span>
            </span>
            <input
              type="checkbox"
              checked={data.settings.notifications}
              onChange={(e) =>
                void api
                  .command('settings:update', { notifications: e.target.checked })
                  .catch((e) => onError(errors(e)))
              }
            />
          </label>
          <p className="form-hint">
            {isMac ? 'Mac이 잠들면' : 'PC가 절전 모드에 들어가면'} 측정은 자동 일시정지돼요. 앱
            재시작 시 마지막 기록 지점에서 복구돼요.
          </p>
        </div>
        <div className="settings-section storage-section">
          <div>
            <h3>이 {deviceName}에 안전하게 보관</h3>
            <p>프로젝트와 집중 기록은 로컬 SQLite에 저장돼요.</p>
          </div>
          <button
            className="secondary"
            onClick={() => void api.command('data:show').catch((e) => onError(errors(e)))}
          >
            <Folder size={14} />
            저장 폴더
          </button>
        </div>
        <p className="version">archive v5 · 0.5.0</p>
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
          <ArrowUpFromLine size={14} />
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
          <ArrowDownToLine size={14} />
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
              {busy ? <LoaderCircle size={14} className="spin" /> : null}기록 합치기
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
            <CalendarDays />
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
          <CalendarDays size={34} />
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
