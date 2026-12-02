import {
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type {
  DialogState,
  Plan,
  Preferences,
  Project,
  Session,
  Snapshot,
  Task,
  TimerState,
} from './types';
import type { MenuEntry } from './ContextMenu';
import { DateField } from './DateField';
import { isMac, keyLabel } from './platform';
import { Importance, Mark, Segmented, Stuck } from './ui';
import { dayQueue } from './queue';
import { shiftDay as shiftKey } from './statistics';
import {
  amountText,
  compareDue,
  completionDay,
  dayKey,
  dayRange,
  fromDay,
  getDayStartHour,
  hm,
  notStarted,
  periodText,
  recordDay,
  secondsInDay,
  segments,
  shortDay,
  sortTasks,
  span,
  stepLabel,
  timeOf,
} from './utils';

type Run = <T = unknown>(name: string, payload?: unknown) => Promise<T | undefined>;
/** What every part of the workspace needs to draw itself and to act. */
export type Ctx = {
  data: Snapshot;
  now: number;
  /** The day being looked at, and the day it is now. */
  day: string;
  today: string;
  current: TimerState | null;
  selectedId: string | null;
  /** The running clock as a short label, e.g. "18:42". */
  chip: string;
  project: (task?: Task | null) => Project | undefined;
  projectName: (task?: Task | null) => string;
  selectTask: (task: Task) => void;
  startTask: (task: Task) => void;
  open: (dialog: DialogState) => void;
  /** Opens a menu at the pointer, for a right-click or a menu button. */
  menu: (event: MouseEvent, label: string, items: MenuEntry[]) => void;
  /** Opens the list for moving to another task, under the control that asks: a project's tasks, or the projects. */
  pick: (anchor: HTMLElement | null, projectId?: string) => void;
  run: Run;
  toast: (message: string) => void;
  taskSeconds: (id: string) => number;
  dayTaskSeconds: (id: string) => number;
  projectSeconds: (id: string) => number;
};

/** The small label that shows a task is being timed right now. */
function ClockChip({ ctx }: { ctx: Ctx }) {
  return (
    <b
      className={`chip clock-chip ${ctx.current?.status === 'running' ? 'chip-fill' : 'chip-line'}`}
    >
      {ctx.chip}
    </b>
  );
}
function TaskMeta({ ctx, task }: { ctx: Ctx; task: Task }) {
  return (
    <>
      <Mark project={ctx.project(task)} />
      <b className="row-title">{task.title}</b>
      {ctx.current?.taskId === task.id && <ClockChip ctx={ctx} />}
      <Importance task={task} />
      {task.stuck && <Stuck />}
    </>
  );
}
const tagsText = (task: Task) => task.tags.map((tag) => `#${tag}`).join(' ');

/** A project's tasks in the order the list is set to. Finished ones sink to the bottom. */
export function arrangeTasks(tasks: Task[], order: Preferences['listSort']) {
  const list = [...tasks];
  if (order === 'manual') list.sort((a, b) => a.position - b.position);
  else if (order === 'due') list.sort((a, b) => compareDue(a, b) || a.position - b.position);
  else if (order === 'priority')
    list.sort((a, b) => b.priority - a.priority || compareDue(a, b) || a.position - b.position);
  else if (order === 'name') list.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  // 'recent' keeps the order tasks arrive in: most recently changed first.
  return list.sort((a, b) => +a.completed - +b.completed);
}
export function arrangeProjects(projects: Project[], order: Preferences['projectSort']) {
  if (order === 'name') return [...projects].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  if (order === 'created') return [...projects].sort((a, b) => a.createdAt - b.createdAt);
  return projects;
}
const PROJECT_ORDERS: [Preferences['projectSort'], string][] = [
  ['manual', '직접 정한 순서'],
  ['name', '이름순'],
  ['created', '만든 순'],
];
const TASK_ORDERS: [Preferences['listSort'], string][] = [
  ['manual', '직접 정한 순서'],
  ['due', '마감순'],
  ['priority', '중요도순'],
  ['name', '이름순'],
  ['recent', '최근 고친 순'],
];

export function Sidebar({
  ctx,
  projects,
  tasksOf,
  openFolders,
  toggleFolder,
  onCollapse,
}: {
  ctx: Ctx;
  projects: Project[];
  tasksOf: (project: Project) => Task[];
  openFolders: Set<string>;
  toggleFolder: (id: string) => void;
  /** Puts the list away; absent while it is already a drawer. */
  onCollapse?: () => void;
}) {
  const { data, current, selectedId, today } = ctx;
  const settings = data.settings,
    calendarDay = dayKey(new Date(ctx.now));
  // What is being dragged, and the row it would land before or after.
  const [drag, setDrag] = useState<{ kind: 'project' | 'task'; id: string; home: string } | null>(
      null,
    ),
    [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const shown = arrangeProjects(projects, settings.projectSort),
    listed = (project: Project) => arrangeTasks(tasksOf(project), settings.listSort);
  const queue = dayQueue(data, today, today);
  const moved = (ids: string[], id: string, target: string, after: boolean) => {
    const rest = ids.filter((item) => item !== id);
    rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, id);
    return rest;
  };
  // Moving anything by hand makes the arrangement on screen the saved one, with that item in its
  // new place. The main process switches the list to the hand-made order in the same step.
  const placeProject = (id: string, target: string, after: boolean) =>
    void ctx.run('order:set', {
      projects: moved(
        shown.map((p) => p.id),
        id,
        target,
        after,
      ),
    });
  const placeTask = (project: Project, id: string, target: string, after: boolean) => {
    const tasks: Record<string, string[]> = {};
    if (settings.listSort !== 'manual')
      for (const other of projects) tasks[other.id] = listed(other).map((t) => t.id);
    tasks[project.id] = moved(
      listed(project).map((t) => t.id),
      id,
      target,
      after,
    );
    void ctx.run('order:set', { tasks });
  };
  const dropClass = (id: string) =>
    `${drag?.id === id ? ' dragging' : ''}${over?.id === id ? (over.after ? ' drop-after' : ' drop-before') : ''}`;
  const hover = (event: DragEvent<HTMLElement>, id: string) => {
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
        onSelect: () => void ctx.run('settings:update', { projectSort: value }),
      })),
      null,
      { heading: '업무 순서' },
      ...TASK_ORDERS.map(([value, label]) => ({
        label,
        checked: settings.listSort === value,
        onSelect: () => void ctx.run('settings:update', { listSort: value }),
      })),
    ]);
  const projectMenu = (event: MouseEvent, project: Project) => {
    const at = shown.indexOf(project),
      // Loaded from a make-up and still without the dates they had there.
      undated = data.tasks.filter(
        (t) => t.projectId === project.id && t.needsDate && !t.archived && !t.completed,
      );
    ctx.menu(event, project.name, [
      { label: '프로젝트 수정', onSelect: () => ctx.open({ type: 'project', project }) },
      { label: '업무 추가', onSelect: () => ctx.open({ type: 'task', projectId: project.id }) },
      null,
      // The project's tasks and steps, kept under a name for the next project like it.
      {
        label: '구성 저장',
        disabled: !data.tasks.some((t) => t.projectId === project.id && !t.archived),
        onSelect: () => ctx.open({ type: 'template', mode: 'save', project }),
      },
      {
        label: '구성 불러오기',
        disabled: data.templates.length === 0,
        onSelect: () => ctx.open({ type: 'template', mode: 'load', project }),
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
        onSelect: () => placeProject(project.id, shown[at - 1].id, false),
      },
      {
        label: '아래로 옮기기',
        disabled: at >= shown.length - 1,
        onSelect: () => placeProject(project.id, shown[at + 1].id, true),
      },
      null,
      {
        label: '프로젝트 보관',
        onSelect: () => {
          void ctx.run('project:archive', { id: project.id, archived: true });
          ctx.toast('프로젝트를 보관했어요. ‘보관한 업무’에서 복원할 수 있어요.');
        },
      },
    ]);
  };
  const taskMenu = (event: MouseEvent, project: Project, task: Task) => {
    const open = listed(project).filter((t) => !t.completed),
      at = open.indexOf(task),
      queued = queue.some((t) => t.id === task.id);
    ctx.menu(event, task.title, [
      { label: '수정', onSelect: () => ctx.open({ type: 'task', task }) },
      ...(!task.completed && !current
        ? [{ label: '바로 시작', onSelect: () => ctx.startTask(task) }]
        : []),
      ...(!task.completed
        ? [
            {
              label: queued ? '오늘 큐에서 빼기' : '오늘 큐에 담기',
              onSelect: () => {
                void ctx.run('task:extras', { id: task.id, queueDay: queued ? '' : today });
                if (!queued) ctx.toast('오늘 큐에 담았어요.');
              },
            },
          ]
        : []),
      {
        label: task.completed ? '완료 취소' : '업무 완료',
        onSelect: () => void ctx.run('task:complete', { id: task.id, completed: !task.completed }),
      },
      ...(!task.completed
        ? [
            null,
            {
              label: '위로 옮기기',
              disabled: at <= 0,
              onSelect: () => placeTask(project, task.id, open[at - 1].id, false),
            },
            {
              label: '아래로 옮기기',
              disabled: at >= open.length - 1,
              onSelect: () => placeTask(project, task.id, open[at + 1].id, true),
            },
          ]
        : []),
      null,
      {
        label: '보관',
        onSelect: () => {
          void ctx.run('task:archive', { id: task.id, archived: true });
          ctx.toast('업무를 앱에서 보관했어요. 집중 기록은 유지돼요.');
        },
      },
    ]);
  };
  return (
    <aside className="sidebar">
      <div className="sidebar-heading">
        <span>프로젝트</span>
        <button className="link" aria-haspopup="menu" title="목록 순서" onClick={sortMenu}>
          정렬
        </button>
        {onCollapse && (
          <button className="link" title={`목록 접기 (${keyLabel('B')})`} onClick={onCollapse}>
            접기
          </button>
        )}
        <span className="push">오늘</span>
      </div>
      <div className="project-tree">
        {projects.length === 0 && (
          <button className="project-empty-start" onClick={() => ctx.open({ type: 'project' })}>
            아직 프로젝트가 없어요.
            <span>+ 첫 프로젝트 만들기</span>
          </button>
        )}
        {shown.map((p) => {
          const open = openFolders.has(p.id);
          return (
            <div
              className={`project-group${dropClass(p.id)}`}
              key={p.id}
              onDragOver={(event) => {
                if (drag?.kind === 'project' && drag.id !== p.id) hover(event, p.id);
              }}
              onDrop={(event) => {
                if (drag?.kind !== 'project' || over?.id !== p.id) return;
                event.preventDefault();
                placeProject(drag.id, p.id, over.after);
                endDrag();
              }}
            >
              <div
                className={`project-row${open ? ' open' : ''}`}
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
                  aria-expanded={open}
                  onClick={() => toggleFolder(p.id)}
                >
                  <span className="caret">{open ? '▾' : '▸'}</span>
                  <Mark project={p} />
                  <span className="project-name" title={p.name}>
                    {p.name}
                  </span>
                  <span className="project-time">{hm(ctx.projectSeconds(p.id))}</span>
                </button>
                <button
                  className="row-tool"
                  aria-label={`${p.name} 수정`}
                  title="프로젝트 수정 · 보관 · 삭제"
                  onClick={() => ctx.open({ type: 'project', project: p })}
                >
                  ···
                </button>
                <button
                  className="row-tool"
                  aria-label={`${p.name}에 업무 추가`}
                  title="업무 추가"
                  onClick={() => ctx.open({ type: 'task', projectId: p.id })}
                >
                  +
                </button>
              </div>
              {open &&
                listed(p).map((t) => {
                  const waiting = !t.completed && notStarted(t, calendarDay);
                  return (
                    <button
                      className={`task-tree-row${selectedId === t.id ? ' selected' : ''}${t.completed ? ' completed' : ''}${waiting ? ' upcoming' : ''}${dropClass(t.id)}`}
                      key={t.id}
                      draggable={!t.completed}
                      onClick={() => ctx.selectTask(t)}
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
                          hover(event, t.id);
                      }}
                      onDrop={(event) => {
                        if (drag?.kind !== 'task' || over?.id !== t.id) return;
                        event.preventDefault();
                        event.stopPropagation();
                        placeTask(p, drag.id, t.id, over.after);
                        endDrag();
                      }}
                    >
                      <span className="task-tree-title" title={t.title}>
                        {t.title}
                      </span>
                      {current?.taskId === t.id ? (
                        <ClockChip ctx={ctx} />
                      ) : t.completed ? (
                        <span className="task-tree-note">완료</span>
                      ) : t.stuck ? (
                        <Stuck />
                      ) : waiting ? (
                        <span className="task-tree-note">{shortDay(t.startDate)}부터</span>
                      ) : t.needsDate ? (
                        <span className="task-tree-note">날짜 미정</span>
                      ) : null}
                    </button>
                  );
                })}
              {open && !data.tasks.some((t) => t.projectId === p.id) && (
                <button
                  className="empty-project"
                  onClick={() => ctx.open({ type: 'task', projectId: p.id })}
                >
                  + 첫 업무 추가
                </button>
              )}
            </div>
          );
        })}
        {projects.length > 0 && (
          <button
            className="project-add"
            aria-label="프로젝트 추가"
            onClick={() => ctx.open({ type: 'project' })}
          >
            + 프로젝트 추가
          </button>
        )}
      </div>
      <button className="sidebar-help" onClick={() => ctx.open({ type: 'guide' })}>
        사용 안내
      </button>
    </aside>
  );
}

/** The date, the day's total, and how far along the daily goal it is. */
export function DayHeader({
  ctx,
  seconds,
  setDay,
}: {
  ctx: Ctx;
  seconds: number;
  setDay: (day: string) => void;
}) {
  const { data, day, today } = ctx;
  const minutes = Math.floor(seconds / 60),
    settings = data.settings;
  // Only a goal measured in time is drawn; it is the one a day's total can be read against.
  const goal = settings.dailyGoalType === 'time' ? settings.dailyGoalTarget * 60 : 0,
    floor = goal ? Math.min(goal, settings.dailyGoalMin * 60) : 0;
  return (
    <div className="day-header">
      <div className="day-row">
        <button className="step" aria-label="이전 날" onClick={() => setDay(shiftKey(day, -1))}>
          ‹
        </button>
        <h1>
          <DateField label="기록 날짜" className="date-heading" value={day} onChange={setDay}>
            {fromDay(day).toLocaleDateString('ko-KR', {
              month: 'long',
              day: 'numeric',
              weekday: 'long',
            })}
          </DateField>
        </h1>
        <button className="step" aria-label="다음 날" onClick={() => setDay(shiftKey(day, 1))}>
          ›
        </button>
        <button className="link today-button" onClick={() => setDay(recordDay(Date.now()))}>
          오늘
        </button>
        <div
          className="header-focus-time"
          aria-label={`선택한 날짜의 집중 시간 ${Math.floor(minutes / 60)}시간 ${minutes % 60}분`}
        >
          <span className="quiet">{day === today ? '오늘 누적' : '이날 누적'}</span>
          <b>{Math.floor(minutes / 60)}</b>
          <span>시간</span>
          <b>{minutes % 60}</b>
          <span>분</span>
          {goal > 0 && <span className="quiet">/ 하루 목표 {span(goal)}</span>}
        </div>
      </div>
      {goal > 0 && (
        <div
          className="goal-bar"
          role="img"
          aria-label={`하루 목표 ${span(goal)} 중 ${span(seconds)}`}
        >
          <div className="goal-track">
            <i style={{ width: `${Math.min(1, seconds / goal) * 100}%` }} />
            {floor > 0 && floor < goal && (
              <u className="floor" style={{ left: `${(floor / goal) * 100}%` }} />
            )}
            <u className="target" />
          </div>
          <div className="goal-labels">
            <span>0</span>
            {floor > 0 && floor < goal && (
              <span className="floor" style={{ left: `${(floor / goal) * 100}%` }}>
                {seconds >= floor ? <b>최소선 {span(floor)} 넘김</b> : `최소선 ${span(floor)}`}
              </span>
            )}
            <span className="target">
              {seconds >= goal ? <b>목표선 {span(goal)} 달성</b> : `목표선 ${span(goal)}`}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

type Block = {
  id: string;
  start: number;
  end: number;
  title: string;
  note: string;
  /** Shown at the right end in place of the block's length. */
  tail?: string;
  project?: Project;
  task?: Task;
  plan?: Plan;
  running?: boolean;
};
/** One stretch of focus on the timeline. Kept apart from the lane so its look can be swapped. */
function SessionBlock({
  block,
  style,
  planned,
  onClick,
}: {
  block: Block;
  style: CSSProperties;
  planned: boolean;
  onClick: () => void;
}) {
  const length = span((block.end - block.start) / 1000);
  return (
    <button
      className={`timeline-block ${planned ? 'planned' : 'actual'}${block.running ? ' running' : ''}`}
      style={style}
      title={`${block.title} · ${timeOf(block.start)}–${block.running ? '' : timeOf(block.end)} · ${block.running ? '진행 중' : length}`}
      onClick={onClick}
    >
      {!planned && <Mark project={block.project} />}
      <b className="row-title">{block.title}</b>
      <span className="block-note">
        {timeOf(block.start)}–{block.running ? '' : timeOf(block.end)} · {block.note}
      </span>
      {!planned && <b className="block-length">{block.tail ?? length}</b>}
    </button>
  );
}

const HOUR = 48;
export function Timeline({ ctx }: { ctx: Ctx }) {
  const { data, day, now } = ctx;
  const range = dayRange(day),
    toMinute = (time: number) => (time - range.start) / 60000;
  const actual: Block[] = [];
  for (const session of data.sessions) {
    const task = data.tasks.find((t) => t.id === session.taskId);
    for (const [index, segment] of session.segments.entries())
      if (segment.end > range.start && segment.start < range.end)
        actual.push({
          id: `${session.id}:${index}`,
          start: Math.max(range.start, segment.start),
          end: Math.min(range.end, segment.end),
          title: task?.title || '보관한 업무',
          note: [
            session.mode === 'manual'
              ? '직접 추가'
              : session.mode === 'pomo'
                ? '뽀모도로'
                : '자율 측정',
            stepLabel(task, session.stepId, session.stepTitle),
          ]
            .filter(Boolean)
            .join(' · '),
          project: ctx.project(task),
          task,
        });
  }
  if (data.timer) {
    const task = data.tasks.find((t) => t.id === data.timer?.taskId);
    const live = segments(data.timer, now);
    for (const [index, segment] of live.entries())
      if (segment.end > range.start && segment.start < range.end) {
        const last = index === live.length - 1;
        actual.push({
          id: `live:${index}`,
          start: Math.max(range.start, segment.start),
          end: Math.min(range.end, segment.end),
          title: task?.title || '집중 중',
          note: [
            !last ? '이어서 측정' : data.timer.status === 'running' ? '진행 중' : '일시정지',
            stepLabel(task, data.timer.stepId),
          ]
            .filter(Boolean)
            .join(' · '),
          tail: !last
            ? undefined
            : data.settings.clockDisplay === 'hidden'
              ? ''
              : `${ctx.chip} ${data.timer.mode === 'pomo' && data.settings.clockDisplay === 'default' ? '남음' : '경과'}`,
          project: ctx.project(task),
          task,
          running: last,
        });
      }
  }
  // Apple's calendar on a Mac and Google's anywhere. A Google event made from one of the app's
  // plans is the plan itself, drawn once below.
  const googleOn = !!data.settings.googleEnabled && data.google.connected;
  const events = [
    ...(isMac ? data.apple.events : []),
    ...(googleOn
      ? data.google.events.filter(
          (event) => !event.planId || !data.plans.some((plan) => plan.id === event.planId),
        )
      : []),
  ];
  const planned: Block[] = events
    .filter((event) => !event.allDay && event.end > range.start && event.start < range.end)
    .map((event) => ({
      id: event.id,
      start: Math.max(event.start, range.start),
      end: Math.min(event.end, range.end),
      title: event.title,
      note: event.calendar || '캘린더',
    }));
  // Plans made in the app share the lane with calendar events.
  const plans = data.plans.filter((plan) => plan.endAt > range.start && plan.startAt < range.end);
  for (const plan of plans) {
    const task = data.tasks.find((t) => t.id === plan.taskId);
    if (!task || task.archived) continue;
    planned.push({
      id: `plan:${plan.id}`,
      start: Math.max(plan.startAt, range.start),
      end: Math.min(plan.endAt, range.end),
      title: task.title,
      note: '계획',
      project: ctx.project(task),
      task,
      plan,
    });
  }
  // Where a calendar could be connected the lane is always there, to say so when it is empty.
  const calendarHere = isMac || data.google.available;
  const showPlanned = calendarHere || plans.length > 0 || events.length > 0;
  const allDay = events.filter(
    (event) => event.allDay && event.end > range.start && event.start < range.end,
  );
  // Rows are hours since the day's start, so a day that begins at 4 a.m. still fills one column.
  const offset = getDayStartHour(),
    isToday = day === recordDay(now),
    nowMinute = toMinute(now),
    nowHour = Math.floor(nowMinute / 60);
  const all = [...actual, ...planned];
  const earliest = all.length
    ? Math.floor(Math.min(...all.map((b) => toMinute(b.start))) / 60)
    : 8 - offset;
  const latest = all.length
    ? Math.ceil(Math.max(...all.map((b) => toMinute(b.end))) / 60)
    : 18 - offset;
  const startHour = Math.max(0, Math.min(8 - offset, earliest, isToday ? nowHour : 24));
  const endHour = Math.min(24, Math.max(18 - offset, latest, isToday ? nowHour + 1 : 0));
  const top = (minute: number) => ((minute - startHour * 60) / 60) * HOUR;
  const nowTop = top(nowMinute),
    showNow = isToday && nowMinute >= startHour * 60 && nowMinute <= endHour * 60;
  // A block is never drawn shorter than one line, so a few-minute session takes more room than
  // its time. Blocks share the width only where they meet on screen, and only with the blocks
  // they meet: a crowded evening doesn't halve the morning.
  const MIN_BLOCK = 20;
  const lane = (blocks: Block[], isPlan: boolean) => {
    const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end);
    const placed: { block: Block; y: number; height: number; column: number; group: number }[] = [];
    const groups: number[] = [];
    let bottoms: number[] = [],
      groupBottom = -Infinity;
    for (const block of sorted) {
      const y = top(toMinute(block.start)),
        height = Math.max(MIN_BLOCK, ((block.end - block.start) / 3600000) * HOUR);
      // A block below everything drawn so far starts a new group with the full width.
      if (y >= groupBottom) {
        groups.push(0);
        bottoms = [];
        groupBottom = y + height;
      } else groupBottom = Math.max(groupBottom, y + height);
      let column = bottoms.findIndex((bottom) => bottom <= y);
      if (column < 0) column = bottoms.length;
      bottoms[column] = y + height;
      const group = groups.length - 1;
      groups[group] = Math.max(groups[group], column + 1);
      placed.push({ block, y, height, column, group });
    }
    return placed.map(({ block, y, height, column, group }) => (
      <SessionBlock
        key={block.id}
        block={block}
        planned={isPlan}
        style={{
          top: y,
          height,
          left: `${(column / groups[group]) * 100}%`,
          width: `${100 / groups[group]}%`,
        }}
        onClick={() => {
          if (block.plan) ctx.open({ type: 'planDetail', plan: block.plan });
          else if (block.task) ctx.selectTask(block.task);
        }}
      />
    ));
  };
  const hours = [];
  for (let hour = startHour; hour <= endHour; hour++) hours.push(hour);
  return (
    <section className={`timeline-shell${showPlanned ? '' : ' single-lane'}`} aria-label="타임라인">
      <div className="timeline-columns-heading">
        <span />
        {showPlanned && <span>{calendarHere ? '계획 · 캘린더' : '계획'}</span>}
        <span>집중 기록</span>
        {!isMac && (
          <button
            className="link"
            aria-label="시간 계획"
            onClick={() => ctx.open({ type: 'plan' })}
          >
            + 시간 계획
          </button>
        )}
      </div>
      {allDay.length > 0 && (
        <div className="timeline-allday">
          <span>종일</span>
          {allDay.map((event) => (
            <span className="chip chip-dash" key={event.id}>
              {event.title}
            </span>
          ))}
        </div>
      )}
      <div className="timeline-body" style={{ height: (endHour - startHour) * HOUR }}>
        {hours.map((hour) => {
          const y = (hour - startHour) * HOUR;
          return (
            <div className="timeline-hour" key={hour} style={{ top: y }}>
              {/* The current time takes the place of an hour label it would sit on. */}
              {!(showNow && Math.abs(y - nowTop) < 16) && (
                <span>{String((hour + offset) % 24).padStart(2, '0')}:00</span>
              )}
            </div>
          );
        })}
        {showPlanned && (
          <div className="timeline-lane planned-lane">
            {lane(planned, true)}
            {planned.length === 0 && (
              <p className="lane-empty">
                {isMac && !data.settings.appleEnabled && !googleOn ? (
                  <button
                    className="link"
                    onClick={() => ctx.open({ type: 'settings', page: 'apple' })}
                  >
                    캘린더를 연결하면 예정된 일정이 여기에 보여요.
                  </button>
                ) : !isMac && data.google.available && !googleOn ? (
                  <button
                    className="link"
                    onClick={() => ctx.open({ type: 'settings', page: 'google' })}
                  >
                    Google 캘린더를 연결하면 예정된 일정이 여기에 보여요.
                  </button>
                ) : (
                  '이날 예정된 일정이 없어요.'
                )}
              </p>
            )}
          </div>
        )}
        <div className="timeline-lane actual-lane">
          {lane(actual, false)}
          {actual.length === 0 && (
            <p className="lane-empty">
              업무를 선택하고 집중을 시작하면 나만의 타임라인이 만들어져요.
            </p>
          )}
        </div>
        {showNow && (
          <>
            <div className="now-line" style={{ top: nowTop }} />
            <b className="now-label" style={{ top: nowTop - 9 }}>
              {timeOf(now)}
            </b>
          </>
        )}
      </div>
    </section>
  );
}

/** Below the timeline: what was worked on that day, and each session. */
export function DayRecords({
  ctx,
  performed,
  sessions,
}: {
  ctx: Ctx;
  performed: Task[];
  sessions: Session[];
}) {
  const { data, day, today, current, now } = ctx;
  const liveSeconds = current ? secondsInDay({ segments: segments(current, now) }, day) : 0;
  const liveTask = data.tasks.find((t) => t.id === current?.taskId);
  const kind = (session: Session, task?: Task) =>
    [
      session.mode === 'manual'
        ? '직접 추가'
        : session.mode === 'pomo'
          ? `뽀모도로 ${Math.round(session.targetSeconds / 60)}분`
          : '자율 측정',
      stepLabel(task, session.stepId, session.stepTitle),
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <>
      <section className="day-task-history" aria-label="이날의 업무">
        <div className="section-header">
          <h2>{day === today ? '오늘 수행한 업무' : '이날 수행한 업무'}</h2>
          <span>{performed.length}개</span>
        </div>
        {performed.length ? (
          performed.map((t) => {
            const done = completionDay(t) === day;
            return (
              <button
                className={`day-task-row${done ? ' completed' : ''}`}
                key={t.id}
                onClick={() => ctx.selectTask(t)}
              >
                <Mark project={ctx.project(t)} />
                {done ? (
                  <span className="row-title struck">{t.title}</span>
                ) : (
                  <>
                    <b className="row-title">{t.title}</b>
                    <Importance task={t} />
                    {t.stuck && <Stuck />}
                  </>
                )}
                <span className="row-note">
                  {ctx.projectName(t)}
                  {done
                    ? ` · ${day === today ? '오늘 완료' : '완료'}${t.completedAt ? '' : ' · 마감일 기준'}`
                    : current?.taskId === t.id
                      ? ' · 진행 중'
                      : ''}
                </span>
                {ctx.dayTaskSeconds(t.id) > 0 && (
                  <b className="row-end">{span(ctx.dayTaskSeconds(t.id))}</b>
                )}
              </button>
            );
          })
        ) : (
          <p className="quiet-empty">이날 집중하거나 완료한 업무가 없어요.</p>
        )}
      </section>
      <section className="session-history" aria-label="집중 세션">
        <div className="section-header">
          <h2>집중 세션</h2>
          <span>
            {sessions.length}개 완료{liveSeconds > 0 ? ' · 1개 진행 중' : ''}
          </span>
          <button
            className="button small"
            aria-label="기록 추가"
            onClick={() => ctx.open({ type: 'addSession' })}
          >
            + 기록 추가
          </button>
        </div>
        {current && liveSeconds > 0 && (
          <div className="session-live">
            <button className="session-open" onClick={() => liveTask && ctx.selectTask(liveTask)}>
              <b>{timeOf(current.startedAt)}–지금</b>
              <Mark project={ctx.project(liveTask)} />
              <b className="row-title">{liveTask?.title || '집중 중'}</b>
              <span className="row-note">
                {current.mode === 'pomo'
                  ? `뽀모도로 ${Math.round(current.targetSeconds / 60)}분`
                  : '자율 측정'}
                {stepLabel(liveTask, current.stepId) && ` · ${stepLabel(liveTask, current.stepId)}`}
              </span>
              <b className="row-end">{span(liveSeconds)}</b>
            </button>
          </div>
        )}
        {sessions.length === 0 && liveSeconds === 0 ? (
          <p className="quiet-empty">세션을 마치거나 기록을 직접 추가하면 여기에 쌓여요.</p>
        ) : (
          [...sessions]
            .sort((a, b) => b.startedAt - a.startedAt)
            .map((s) => {
              const task = data.tasks.find((t) => t.id === s.taskId),
                name = `${task?.title || '업무'} ${timeOf(s.startedAt)} 집중 세션`;
              return (
                <div key={s.id} className="session-row">
                  <button className="session-open" onClick={() => task && ctx.selectTask(task)}>
                    <time>
                      {timeOf(s.startedAt)}–{timeOf(s.endedAt)}
                    </time>
                    <Mark project={ctx.project(task)} />
                    <span className="row-title">{task?.title || '보관한 업무'}</span>
                    <span className="row-note">{kind(s, task)}</span>
                    <span className="row-end">{span(secondsInDay(s, day))}</span>
                  </button>
                  <button
                    className="link session-edit"
                    aria-label={`${name} 수정`}
                    onClick={() => ctx.open({ type: 'editSession', session: s })}
                  >
                    수정
                  </button>
                  <button
                    className="link session-delete"
                    aria-label={`${name} 삭제`}
                    onClick={() => ctx.open({ type: 'deleteSession', session: s })}
                  >
                    삭제
                  </button>
                </div>
              );
            })
        )}
      </section>
    </>
  );
}

function TaskLine({ ctx, task, children }: { ctx: Ctx; task: Task; children?: ReactNode }) {
  return (
    <div className="task-card simple">
      <button className="task-open" onClick={() => ctx.selectTask(task)}>
        <TaskMeta ctx={ctx} task={task} />
      </button>
      {children}
    </div>
  );
}
function CompletedLine({ ctx, task }: { ctx: Ctx; task: Task }) {
  const day = completionDay(task);
  return (
    <div className="task-card completed">
      <button
        className="check done"
        aria-label={`${task.title} 완료 취소`}
        onClick={() => void ctx.run('task:complete', { id: task.id, completed: false })}
      />
      <button className="task-open" onClick={() => ctx.selectTask(task)}>
        <span className="row-title struck">{task.title}</span>
        <span className="row-note">
          {ctx.projectName(task)} · {day === ctx.today ? '오늘 완료' : `완료 ${shortDay(day)}`} ·
          누적 {hm(ctx.taskSeconds(task.id))}
        </span>
      </button>
      <button
        className="link"
        onClick={() => void ctx.run('task:complete', { id: task.id, completed: false })}
      >
        완료 취소
      </button>
    </div>
  );
}

/** Every task that is still open, with today's queue on top. */
export function TasksView({
  ctx,
  tasks,
  showPast,
  setShowPast,
}: {
  ctx: Ctx;
  tasks: Task[];
  showPast: boolean;
  setShowPast: (value: boolean) => void;
}) {
  const { data, today } = ctx;
  const byDue = data.settings.taskSort === 'due',
    study = data.settings.useMode !== 'work';
  const pending = tasks.filter((t) => !t.completed),
    completed = tasks.filter(
      (t) => t.completed && (showPast || completionDay(t) === recordDay(ctx.now)),
    );
  const queue = dayQueue(data, today, today),
    must = queue.filter((t) => t.priority === 2);
  const order = (ids: string[]) => void ctx.run('queue:order', { ids });
  const move = (index: number, step: number) => {
    const ids = queue.map((t) => t.id);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    order(ids);
  };
  // Deadlines are calendar dates, so they are read against the calendar day.
  const calendarDay = dayKey(new Date(ctx.now)),
    sunday = shiftKey(calendarDay, (7 - new Date(ctx.now).getDay()) % 7);
  const groups: [string, Task[]][] = [
    ['마감 지남', []],
    ['이번 주', []],
    ['이후', []],
    ['마감 없음', []],
  ];
  for (const task of [...pending].sort(compareDue))
    groups[
      !task.dueDate ? 3 : task.dueDate < calendarDay ? 0 : task.dueDate <= sunday ? 1 : 2
    ][1].push(task);
  return (
    <div className="task-board">
      <div className="view-heading">
        <h1>모든 업무</h1>
        <span className="quiet">남은 업무 {pending.length}개</span>
        <Segmented
          label="업무 정렬"
          className="push"
          value={byDue ? 'due' : 'priority'}
          options={[
            ['priority', '중요도순'],
            ['due', '마감순'],
          ]}
          onChange={(value) => void ctx.run('settings:update', { taskSort: value })}
        />
        <label className="check-label">
          <input
            type="checkbox"
            checked={showPast}
            onChange={(e) => setShowPast(e.target.checked)}
          />
          지난 완료 업무 포함
        </label>
      </div>
      {(queue.length > 0 || data.settings.studyStyle === 'quota') && (
        <section className="queue" aria-label="오늘 계획">
          <div className="section-header queue-heading">
            <h2>오늘 큐</h2>
            <span>
              {queue.length}개 · 위에서부터 차례로
              {must.length > 0 && ` · 꼭 ${must.filter((t) => t.completed).length}/${must.length}`}
            </span>
          </div>
          {queue.length === 0 && (
            <p className="quiet-empty">
              업무를 고르고 타이머 아래 ‘오늘 큐에 담기’를 누르면 여기에 순서대로 쌓여요.
            </p>
          )}
          {queue.map((t, index) => (
            <div className={`queue-row${t.completed ? ' done' : ''}`} key={t.id}>
              <b className="queue-index">{index + 1}</b>
              <button className="task-open" onClick={() => ctx.selectTask(t)}>
                <Mark project={ctx.project(t)} />
                {t.completed ? (
                  <span className="row-title struck">{t.title}</span>
                ) : (
                  <b className="row-title">{t.title}</b>
                )}
                {ctx.current?.taskId === t.id && <ClockChip ctx={ctx} />}
                <Importance task={t} />
                {t.postponed > 0 && <span className="row-note">{t.postponed}번 미룸</span>}
              </button>
              <span className="queue-tools">
                <button
                  aria-label={`${t.title} 위로`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  ↑
                </button>
                <button
                  aria-label={`${t.title} 아래로`}
                  disabled={index === queue.length - 1}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
                {!t.completed && (
                  <button
                    aria-label={`${t.title} 내일로 미루기`}
                    onClick={() =>
                      void ctx.run('task:extras', {
                        id: t.id,
                        queueDay: shiftKey(today, 1),
                        postpone: true,
                      })
                    }
                  >
                    내일로
                  </button>
                )}
                <button
                  aria-label={`${t.title} 큐에서 빼기`}
                  onClick={() => void ctx.run('task:extras', { id: t.id, queueDay: '' })}
                >
                  빼기
                </button>
              </span>
            </div>
          ))}
        </section>
      )}
      {byDue ? (
        groups
          .filter(([, list]) => list.length)
          .map(([name, list]) => (
            <section key={name} aria-label={name}>
              <div className="section-header">
                <h2>{name}</h2>
              </div>
              {list.map((t) => (
                <TaskLine ctx={ctx} task={t} key={t.id}>
                  {t.dueDate && t.dueDate < calendarDay ? (
                    <b className="row-end">{periodText(t, calendarDay)}</b>
                  ) : t.dueDate || t.startDate ? (
                    <span className="row-end">{periodText(t, calendarDay)}</span>
                  ) : t.needsDate ? (
                    <span className="row-end chip chip-dash">날짜 미정</span>
                  ) : (
                    <span className="row-end quiet">마감 없음</span>
                  )}
                </TaskLine>
              ))}
            </section>
          ))
      ) : (
        <section aria-label="남은 업무">
          <div className={`task-table-head${study ? '' : ' work'}`}>
            <span />
            <span>업무</span>
            {study && <span>진행</span>}
            {study && <span>회독</span>}
            <span>기간 · 마감</span>
            <span>누적</span>
            <span />
            <span />
          </div>
          {sortTasks(pending, 'priority').map((t) => (
            <div className={`task-card${study ? '' : ' work'}`} key={t.id}>
              <button
                className="check"
                aria-label={`${t.title} 완료`}
                onClick={() => void ctx.run('task:complete', { id: t.id, completed: true })}
              />
              <button className="task-open stacked" onClick={() => ctx.selectTask(t)}>
                <span className="task-line">
                  <TaskMeta ctx={ctx} task={t} />
                </span>
                <small>
                  {ctx.projectName(t)}
                  {t.tags.length > 0 && ` · ${tagsText(t)}`}
                </small>
              </button>
              {/* How far along: by steps when the task has them, otherwise by its amount. */}
              {study &&
                (t.steps.length || t.progressTotal ? (
                  <span className="amount cell-extra">
                    {t.steps.length
                      ? `단계 ${t.steps.filter((step) => step.done).length}/${t.steps.length}`
                      : amountText(t)}
                    <i>
                      <i
                        style={{
                          width: `${
                            Math.min(
                              1,
                              t.steps.length
                                ? t.steps.filter((step) => step.done).length / t.steps.length
                                : t.progressDone / t.progressTotal,
                            ) * 100
                          }%`,
                        }}
                      />
                    </i>
                  </span>
                ) : (
                  <span className="quiet cell-extra">—</span>
                ))}
              {study &&
                (t.reviewCount ? (
                  <span className="cell-extra">{t.reviewCount}회독</span>
                ) : (
                  <span className="quiet cell-extra">—</span>
                ))}
              {t.dueDate && t.dueDate < calendarDay ? (
                <b>{periodText(t, calendarDay)}</b>
              ) : t.dueDate || t.startDate ? (
                <span>{periodText(t, calendarDay)}</span>
              ) : t.needsDate ? (
                <span>
                  <span className="chip chip-dash">날짜 미정</span>
                </span>
              ) : (
                <span className="quiet">마감 없음</span>
              )}
              <span className="cell-extra">{hm(ctx.taskSeconds(t.id))}</span>
              <button
                className="button small"
                aria-label={`${t.title} 시작`}
                onClick={() => ctx.startTask(t)}
              >
                시작
              </button>
              <button
                className="link cell-extra"
                aria-label={`${t.title} 수정`}
                onClick={() => ctx.open({ type: 'task', task: t })}
              >
                수정
              </button>
            </div>
          ))}
          {pending.length === 0 && (
            <p className="quiet-empty">남은 업무가 없어요. ‘+ 새 업무’로 추가해 보세요.</p>
          )}
        </section>
      )}
      {completed.map((t) => (
        <CompletedLine ctx={ctx} task={t} key={t.id} />
      ))}
      <p className="view-note">
        {byDue
          ? '마감이 빠른 순으로 묶어 보여 줘요. 줄을 누르면 타이머 패널에 열려요.'
          : '꼭, 보통, 여유되면 순이고 같은 중요도 안에서는 마감이 빠른 순이에요. 원을 누르면 완료, 줄을 누르면 타이머 패널에 열려요.'}
      </p>
    </div>
  );
}

/** Projects and tasks put away. Their focus records are kept. */
export function ArchiveView({ ctx }: { ctx: Ctx }) {
  const { data } = ctx;
  const groups = data.projects
    .map((project) => ({
      project,
      tasks: data.tasks.filter(
        (task) => task.projectId === project.id && (project.archived || task.archived),
      ),
    }))
    .filter((group) => group.project.archived || group.tasks.length);
  return (
    <div className="task-board archive">
      <div className="view-heading">
        <h1>보관한 업무</h1>
      </div>
      {groups.length === 0 && <p className="quiet-empty">보관한 프로젝트나 업무가 없어요.</p>}
      {groups.map(({ project, tasks }) => (
        <section key={project.id} aria-label={project.name}>
          <div className="section-header">
            <Mark project={project} />
            <h2>{project.isInbox ? '미분류' : project.name}</h2>
            <span>
              {project.archived ? '보관한 프로젝트 · 업무' : '업무만 보관 ·'} {tasks.length}개
            </span>
            {project.archived && (
              <>
                <button
                  className="link push"
                  onClick={() =>
                    void ctx.run('project:archive', { id: project.id, archived: false })
                  }
                >
                  프로젝트 복원
                </button>
                <button
                  className="row-tool"
                  aria-label={`${project.name} 수정`}
                  title="수정 · 삭제"
                  onClick={() => ctx.open({ type: 'project', project })}
                >
                  ···
                </button>
              </>
            )}
          </div>
          {tasks.map((t) => (
            <div className={`task-card simple${t.completed ? ' completed' : ''}`} key={t.id}>
              <i className={`check static${t.completed ? ' done' : ''}`} />
              <span className={`row-title${t.completed ? ' struck' : ''}`}>{t.title}</span>
              {t.completed && completionDay(t) && (
                <span className="row-note">완료 {shortDay(completionDay(t))}</span>
              )}
              <span className="row-end quiet">{span(ctx.taskSeconds(t.id))}</span>
              {t.archived && !project.archived && (
                <button
                  className="link"
                  aria-label={`${t.title} 복원`}
                  onClick={() => void ctx.run('task:archive', { id: t.id, archived: false })}
                >
                  복원
                </button>
              )}
            </div>
          ))}
        </section>
      ))}
      <p className="view-note">
        보관해도 집중 기록과 통계는 그대로예요. 프로젝트를 복원하면 안의 업무도 함께 돌아와요.
      </p>
    </div>
  );
}

/** What the search box found, across every project. */
export function SearchView({
  ctx,
  search,
  tasks,
  clear,
}: {
  ctx: Ctx;
  search: string;
  tasks: Task[];
  clear: () => void;
}) {
  const open = tasks.filter((t) => !t.completed),
    done = tasks.filter((t) => t.completed);
  return (
    <div className="task-board search-results">
      <div className="view-heading">
        <h1>‘{search}’ 검색</h1>
        <span className="quiet">업무 {tasks.length}개</span>
        <button className="link push" onClick={clear}>
          검색 지우기
        </button>
      </div>
      {tasks.length === 0 && <p className="quiet-empty">찾는 업무가 없어요.</p>}
      {open.map((t) => (
        <TaskLine ctx={ctx} task={t} key={t.id}>
          <span className="row-note">
            {ctx.projectName(t)}
            {t.tags.length > 0 && ` · ${tagsText(t)}`}
          </span>
          {(t.dueDate || t.startDate) && <span className="row-end">{periodText(t)}</span>}
        </TaskLine>
      ))}
      {done.map((t) => (
        <div className="task-card simple completed" key={t.id}>
          <button className="task-open" onClick={() => ctx.selectTask(t)}>
            <Mark project={ctx.project(t)} />
            <span className="row-title struck">{t.title}</span>
            <span className="row-note">
              {ctx.projectName(t)}
              {t.tags.length > 0 && ` · ${tagsText(t)}`} · 완료
            </span>
          </button>
        </div>
      ))}
      <p className="view-note">
        업무 이름, 태그, 프로젝트 이름에서 찾아요. 보관한 업무는 ‘보관한 업무’에서 볼 수 있어요.
      </p>
    </div>
  );
}
