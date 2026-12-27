import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { Ctx } from './ctx';
import type { MenuEntry } from './ContextMenu';
import type { CalendarEvent, Plan, Session, Task } from './types';
import { isMac } from './platform';
import { usePhone, useSwipe } from './phone';
import PhoneLine from './PhoneDay';
import { DaySheet } from './PhoneField';
import { ChevronRight } from 'lucide-react';
import {
  completionDay,
  dayKey,
  dayRange,
  duration,
  fromDay,
  getDayStartHour,
  letterSpot,
  recordDay,
  secondsInDay,
  segments,
  span,
  stepLabel,
  timeOf,
} from './utils';

const HOUR = 62, // px
  LANE = 48,
  // A record of a few seconds is still a line that can be seen.
  LEAST = 4,
  // The height a capsule's letter needs, with a little air over and under it.
  LETTER = 18,
  NEUTRAL = 'var(--text-3)',
  EARLY = 10 * 60000;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pc = (color?: string) => ({ '--pc': color || NEUTRAL }) as React.CSSProperties;
const px = (ms: number) => (ms / 3600000) * HOUR;

/** A stretch of actual focus. */
export type Part = {
  key: string;
  start: number;
  end: number;
  color: string;
  task?: Task;
  running?: boolean;
  session?: Session;
};
/** One thing on the timeline: a plan with the focus spent on it, focus nobody planned, or a calendar event. */
export type Item = {
  key: string;
  kind: 'plan' | 'loose' | 'event';
  start: number;
  end: number;
  parts: Part[];
  task?: Task;
  plan?: Plan;
  event?: CalendarEvent;
  /** Where the drawing begins and ends: focus may start before its plan or run past it. */
  from: number;
  to: number;
  lane: number;
  lanes: number;
  /** Free height around it, which decides how much is written. */
  room: number;
};

function place(items: Omit<Item, 'from' | 'to' | 'lane' | 'lanes' | 'room'>[]): Item[] {
  const all = items
    .map((item): Item => {
      const from = Math.min(item.start, ...item.parts.map((part) => part.start)),
        to = Math.max(item.end, ...item.parts.map((part) => part.end));
      return { ...item, from, to, lane: 0, lanes: 1, room: 0 };
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);
  // Things that share a time stand side by side; everything else keeps to the first lane.
  let group: Item[] = [],
    ends: number[] = [];
  const close = () => {
    for (const item of group) item.lanes = ends.length;
    group = [];
    ends = [];
  };
  for (const item of all) {
    if (group.length && item.from >= Math.max(...ends)) close();
    let lane = ends.findIndex((end) => end <= item.from);
    if (lane < 0) lane = ends.length;
    ends[lane] = item.to;
    item.lane = lane;
    group.push(item);
  }
  close();
  for (const item of all) {
    const above = Math.max(-Infinity, ...all.filter((o) => o.to <= item.from).map((o) => o.to)),
      below = Math.min(Infinity, ...all.filter((o) => o.from >= item.to).map((o) => o.from));
    item.room = px(item.to - item.from) + Math.min(px(item.from - above), px(below - item.to), 200);
  }
  return all;
}

export default function DayView({
  ctx,
  setDay,
  search,
  setSearch,
  searchRef,
  matches,
  events,
  taskMenu,
  startSelected,
  newTask,
}: {
  ctx: Ctx;
  setDay: (day: string) => void;
  search: string;
  setSearch: (search: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  matches: (task: Task) => boolean;
  /** What the connected calendars hold, without the copies of the app's own plans. */
  events: CalendarEvent[];
  taskMenu: (event: MouseEvent, task: Task, first: MenuEntry[]) => void;
  /** The same as the timer's own start button. */
  startSelected: () => void;
  newTask: () => void;
}) {
  const { data, now, day, today, current, selectedId, run } = ctx;
  const scroller = useRef<HTMLDivElement>(null),
    strip = useRef<HTMLDivElement>(null),
    // A phone's browser draws the day as a list (PhoneDay); everything else is shared.
    phone = usePhone(),
    // The month a phone opens from the day's title.
    [jump, setJump] = useState(false);
  const range = dayRange(day),
    isToday = day === today,
    taskOf = (id?: string) => data.tasks.find((task) => task.id === id);
  const live = segments(current, now).filter((s) => s.end > range.start && s.start < range.end);
  const sessions = data.sessions.filter((s) => secondsInDay(s, day) > 0);
  const focus =
    sessions.reduce((sum, s) => sum + secondsInDay(s, day), 0) +
    secondsInDay({ segments: live }, day);

  // ---- The day's plans, records and events ----
  const plans = data.plans
    .filter((plan) => plan.endAt > range.start && plan.startAt < range.end)
    .filter((plan) => {
      const task = taskOf(plan.taskId);
      return !!task && !task.archived;
    });
  const planned = plans.reduce(
    (sum, p) => sum + (Math.min(p.endAt, range.end) - Math.max(p.startAt, range.start)) / 1000,
    0,
  );
  const clip = (s: { start: number; end: number }) => ({
    start: Math.max(range.start, s.start),
    end: Math.min(range.end, s.end),
  });
  const parts: Part[] = sessions.flatMap((session) => {
    const task = taskOf(session.taskId);
    return session.segments
      .filter((s) => s.end > range.start && s.start < range.end)
      .map((s, index) => ({
        key: `${session.id}:${index}`,
        ...clip(s),
        color: ctx.project(task)?.color || NEUTRAL,
        task,
        session,
      }));
  });
  const activeTask = taskOf(current?.taskId);
  live.forEach((s, index) =>
    parts.push({
      key: `live:${index}`,
      ...clip(s),
      color: ctx.project(activeTask)?.color || NEUTRAL,
      task: activeTask,
      running: true,
    }),
  );
  const shown = (task?: Task) => !search || !task || matches(task);
  const drafts: Parameters<typeof place>[0] = plans
    .filter((plan) => shown(taskOf(plan.taskId)))
    .map((plan) => ({
      key: `plan:${plan.id}`,
      kind: 'plan',
      ...clip({ start: plan.startAt, end: plan.endAt }),
      parts: [],
      task: taskOf(plan.taskId),
      plan,
    }));
  // Focus belongs to the plan of the same task it shares the most time with. Sitting down a few
  // minutes early, or once more right after, still counts as working on that plan.
  for (const part of parts.filter((p) => shown(p.task)).sort((a, b) => a.start - b.start)) {
    const shared = (item: (typeof drafts)[number]) =>
      Math.min(item.end, part.end) - Math.max(item.start, part.start);
    const home = drafts
      .filter(
        (item) => item.kind === 'plan' && item.task?.id === part.task?.id && shared(item) > -EARLY,
      )
      .sort((a, b) => shared(b) - shared(a))[0];
    const before = drafts.at(-1);
    if (home) home.parts.push(part);
    // Unplanned stretches too close together for a line of text each share one.
    else if (before?.kind === 'loose' && px(part.start - before.end) < 20) {
      before.parts.push(part);
      before.end = Math.max(before.end, part.end);
    } else
      drafts.push({
        key: `loose:${part.key}`,
        kind: 'loose',
        start: part.start,
        end: part.end,
        parts: [part],
        task: part.task,
      });
  }
  const dayEvents = events.filter((e) => e.end > range.start && e.start < range.end),
    allDay = dayEvents.filter((e) => e.allDay);
  for (const event of dayEvents)
    if (!event.allDay)
      drafts.push({ key: `event:${event.id}`, kind: 'event', ...clip(event), parts: [], event });
  const items = place(drafts);

  // Rows are hours since the day's start, so a day that begins at 4 a.m. still fills one column.
  const offset = getDayStartHour(),
    hours = (time: number) => (time - range.start) / 3600000;
  const first = Math.max(
      0,
      Math.floor(
        Math.min(8 - offset, ...items.map((i) => hours(i.from)), isToday ? hours(now) : 24),
      ),
    ),
    last = Math.min(
      24,
      Math.ceil(
        Math.max(18 - offset, ...items.map((i) => hours(i.to)), isToday ? hours(now) + 2 : 0),
      ),
    );
  const y = (time: number) => (hours(time) - first) * HOUR,
    height = (last - first) * HOUR,
    nowY = isToday ? y(now) : day < today ? height : 0;
  // Now sits a little below the middle, so what was done shows above it and what is next below.
  useLayoutEffect(() => {
    const inner = scroller.current;
    if (!inner || phone) return;
    const box =
      inner.scrollHeight > inner.clientHeight + 1 && getComputedStyle(inner).overflowY !== 'visible'
        ? inner
        : inner.closest<HTMLElement>('.main-content');
    if (!box) return;
    // When the whole page scrolls, the date stays at its top and covers that much of it.
    const head =
      box === inner ? 0 : (box.querySelector<HTMLElement>('.day-head')?.offsetHeight ?? 0);
    const above = box === inner ? 0 : inner.offsetTop - box.offsetTop - head;
    const target = isToday
      ? nowY - (box.clientHeight - head) * 0.64
      : items.length
        ? y(items[0].from) - HOUR
        : 0;
    // A page tall enough to show now from its top stays there, with the week in view.
    const near = box !== inner && isToday && above + head + nowY < box.clientHeight * 0.9;
    box.scrollTop = target > 0 && !near ? above + Math.floor(target / HOUR) * HOUR : 0;
  }, [day, current?.id]);

  // ---- The week the day is in ----
  const weekStart = (() => {
    const date = fromDay(day);
    date.setDate(date.getDate() - date.getDay());
    return dayKey(date);
  })();
  const week = useMemo(() => {
    const at = fromDay(weekStart);
    return WEEKDAYS.map((_, index) => {
      const date = new Date(at);
      date.setDate(at.getDate() + index);
      const key = dayKey(date),
        spent = new Map<string, number>();
      for (const session of data.sessions) {
        const seconds = secondsInDay(session, key);
        if (!seconds) continue;
        const project = data.tasks.find((t) => t.id === session.taskId)?.projectId || '';
        spent.set(project, (spent.get(project) || 0) + seconds);
      }
      return { key, date, spent };
    });
  }, [data.sessions, data.tasks, weekStart]);
  const days = week.map(({ key, date, spent }) => {
    const all = new Map(spent),
      more = current ? secondsInDay({ segments: segments(current, now) }, key) : 0;
    if (more && activeTask)
      all.set(activeTask.projectId, (all.get(activeTask.projectId) || 0) + more);
    return {
      key,
      date,
      bars: data.projects.flatMap((p) => (all.get(p.id) ? [[p, all.get(p.id)!] as const] : [])),
      total: [...all.values()].reduce((sum, seconds) => sum + seconds, 0),
    };
  });
  const busiest = Math.max(1, ...days.map((d) => d.total));

  const shift = (amount: number) => {
    const date = fromDay(day);
    date.setDate(date.getDate() + amount);
    setDay(dayKey(date));
  };
  useSwipe(strip, (step) => shift(step * 7), phone);
  useSwipe(scroller, shift, phone);
  const complete = (task: Task) =>
    void run('task:complete', { id: task.id, completed: !task.completed });
  const recordEntries = (session?: Session): MenuEntry[] =>
    session
      ? [
          { label: '기록 수정', onSelect: () => ctx.open({ type: 'editSession', session }) },
          {
            label: '기록 삭제',
            danger: true,
            onSelect: () => ctx.open({ type: 'deleteSession', session }),
          },
          null,
        ]
      : [];
  const date = fromDay(day);
  // Finished on this day without a place on its timeline.
  const finished = data.tasks.filter(
    (task) =>
      completionDay(task) === day && !plans.some((p) => p.taskId === task.id) && matches(task),
  );

  const partButton = (part: Part, item: Item) => (
    <button
      key={part.key}
      tabIndex={-1}
      className={`day-act pc${part.running ? ' running' : ''}`}
      style={{
        ...pc(part.color),
        top: px(part.start - item.from),
        height: Math.max(LEAST, px(part.end - part.start)),
      }}
      title={`${part.task?.title || '보관한 업무'}\n${timeOf(part.start)}–${timeOf(part.end)} · ${duration((part.end - part.start) / 1000)}`}
      onClick={() => part.task && ctx.selectTask(part.task)}
      onContextMenu={(event) =>
        part.task && taskMenu(event, part.task, recordEntries(part.session))
      }
    />
  );
  const itemMenu = (item: Item) => (event: MouseEvent) => {
    const { task, plan } = item;
    if (!task) return;
    const session = item.kind === 'loose' ? item.parts[0].session : undefined;
    taskMenu(event, task, [
      ...(plan
        ? [{ label: '계획 열기', onSelect: () => ctx.open({ type: 'planDetail', plan }) }, null]
        : []),
      ...recordEntries(session),
    ]);
  };
  const row = (item: Item) => {
    const { task, plan } = item,
      seconds = item.parts.reduce((sum, part) => sum + (part.end - part.start) / 1000, 0),
      isLive = item.parts.some((part) => part.running),
      selected = item.kind === 'plan' && task?.id === selectedId;
    const lines = item.room >= 58 ? 3 : item.room >= 40 ? 2 : 1;
    const times = `${timeOf(item.start)} – ${timeOf(item.end)}`;
    const spent =
      isLive && current ? (
        <strong>
          {current.status === 'running' ? '지금 집중 중' : '잠시 멈춤'} · {duration(seconds)}
        </strong>
      ) : seconds > 0 ? (
        <strong>{duration(seconds)} 집중</strong>
      ) : null;
    let text: ReactNode;
    if (item.kind === 'loose') {
      const names = [...new Set(item.parts.map((part) => part.task?.title || '보관한 업무'))];
      text = (
        <span className="s">
          {spent}
          <span>계획에 없던 시간 · {names.join(', ')}</span>
        </span>
      );
    } else {
      const title = task?.title || item.event?.title,
        where = task ? ctx.projectName(task) : item.event?.calendar;
      text =
        lines === 1 ? (
          <span className="one">
            <b>{title}</b>
            <span className="s">
              {times}
              {spent}
            </span>
          </span>
        ) : (
          <>
            {lines === 3 && (
              <span className="w">
                {times} · {span((item.end - item.start) / 1000)}
                {plan ? ' 계획' : ''}
              </span>
            )}
            <b>{title}</b>
            <span className="s">
              <span>{lines === 2 ? times : where}</span>
              {spent}
            </span>
          </>
        );
    }
    const middle = item.kind === 'plan' ? (item.start + item.end) / 2 : (item.from + item.to) / 2;
    const open = itemMenu(item);
    // A capsule with room for it carries its project's first letter (the task's, with no project).
    // Not while the start button stands there.
    const project = ctx.project(task),
      letter =
        item.kind === 'plan' &&
        px(item.end - item.start) >= 36 &&
        !(selected && task && !task.completed && current?.taskId !== task.id)
          ? [...(project && !project.isInbox ? project.name : task?.title || '').trim()][0] || ''
          : '';
    // It stands clear of the edge between what was focused on and what is still only planned.
    const spot =
      letter &&
      letterSpot(
        px(item.end - item.start),
        item.parts.map((part) => [
          px(part.start - item.start),
          px(part.start - item.start) + Math.max(LEAST, px(part.end - part.start)),
        ]),
        LETTER,
      );
    return (
      <div
        key={item.key}
        className={`day-item ${item.kind} pc${selected ? ' selected' : ''}${task?.completed ? ' done' : ''}`}
        style={
          {
            ...pc(ctx.project(task)?.color),
            top: y(item.from),
            height: px(item.to - item.from),
            '--lane': `${item.lane * LANE}px`,
            '--lanes': item.lanes,
            '--column': item.lane,
          } as React.CSSProperties
        }
      >
        {item.kind !== 'loose' && (
          <button
            className="day-cap"
            tabIndex={-1}
            style={{ top: px(item.start - item.from), height: px(item.end - item.start) }}
            title={`${task?.title || item.event?.title}\n${times}`}
            onClick={() => task && ctx.selectTask(task)}
            onContextMenu={open}
          />
        )}
        {item.parts.map((part) => partButton(part, item))}
        {spot && (
          <b
            className={`day-letter${spot.on < 0 ? '' : ' over pc'}`}
            style={{
              ...(spot.on < 0 ? {} : pc(item.parts[spot.on].color)),
              top: px(item.start - item.from) + spot.y,
            }}
            aria-hidden="true"
          >
            {letter}
          </b>
        )}
        {selected && task && !task.completed && current?.taskId !== task.id && (
          <button
            className="day-start"
            style={{ top: px(middle - item.from) }}
            aria-label={`${task.title} 시작`}
            title="집중 시작"
            onClick={startSelected}
          >
            <svg viewBox="0 0 13 16" aria-hidden="true">
              <path d="M0 0v16l13-8z" />
            </svg>
          </button>
        )}
        <div
          className={`day-text lines-${lines}${item.lane < item.lanes - 1 ? ' shared' : ''}`}
          style={{ top: px(middle - item.from), maxHeight: Math.max(18, item.room) }}
        >
          {task ? (
            <button
              className="day-open num"
              onClick={() => ctx.selectTask(task)}
              onContextMenu={open}
            >
              {text}
            </button>
          ) : (
            <div className="day-open num">{text}</div>
          )}
          {item.kind === 'plan' && task && (
            <button
              className="day-check"
              role="checkbox"
              aria-checked={task.completed}
              aria-label={`${task.title} 완료`}
              title={task.completed ? '완료 취소' : '완료'}
              onClick={() => complete(task)}
            >
              {task.completed && (
                <svg viewBox="0 0 26 26" aria-hidden="true">
                  <path d="M7.5 13.5l4 4 7.5-8.5" />
                </svg>
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <header className="day-head">
        <div className="day-date" title={`@${day.replaceAll('-', '').slice(2)} · 날짜 고르기`}>
          <h1>
            {date.getMonth() + 1}월 {date.getDate()}일 <span>{WEEKDAYS[date.getDay()]}요일</span>
          </h1>
          {phone ? (
            // The whole title is the button: it opens a month to jump to a day.
            <button
              type="button"
              className="day-jump"
              aria-label={`${date.getMonth() + 1}월 ${date.getDate()}일, 날짜 고르기`}
              onClick={() => setJump(true)}
            >
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          ) : (
            <input
              type="date"
              aria-label="기록 날짜"
              value={day}
              onChange={(event) => {
                if (event.target.value) setDay(event.target.value);
              }}
            />
          )}
          {phone && jump && (
            <DaySheet
              title="날짜 고르기"
              value={day}
              onPick={(next) => {
                setDay(next);
                setJump(false);
              }}
              onClose={() => setJump(false)}
            />
          )}
        </div>
        <div className="day-move">
          <button aria-label="이전 날" title="이전 날" onClick={() => shift(-1)}>
            <svg viewBox="0 0 8 14" aria-hidden="true">
              <path d="M7 1L1 7l6 6" />
            </svg>
          </button>
          <button className={isToday ? 'here' : ''} onClick={() => setDay(recordDay(Date.now()))}>
            오늘
          </button>
          <button aria-label="다음 날" title="다음 날" onClick={() => shift(1)}>
            <svg viewBox="0 0 8 14" aria-hidden="true">
              <path d="M1 1l6 6-6 6" />
            </svg>
          </button>
        </div>
        <div className="day-meter">
          <p className="num">
            {planned > 0 && <>계획 {span(planned)} 중 </>}
            <strong className="day-focus" aria-label={`선택한 날짜의 집중 시간 ${span(focus)}`}>
              {span(focus)}
            </strong>{' '}
            집중
          </p>
          {planned > 0 && (
            <div>
              <b style={{ width: `${Math.min(100, (focus / planned) * 100)}%` }} />
            </div>
          )}
        </div>
      </header>
      <div className="day-week" role="group" aria-label="이번 주" ref={strip}>
        {days.map((d) => (
          <button
            key={d.key}
            className={`${d.key === day ? 'on' : ''}${d.key === today ? ' today' : ''}${d.total ? '' : ' off'}`}
            aria-pressed={d.key === day}
            aria-label={`${d.date.getMonth() + 1}월 ${d.date.getDate()}일 ${WEEKDAYS[d.date.getDay()]}요일, 집중 ${span(d.total)}`}
            title={d.bars.map(([p, s]) => `${p.isInbox ? '미분류' : p.name} ${span(s)}`).join('\n')}
            onClick={() => setDay(d.key)}
          >
            <span className="num">
              {WEEKDAYS[d.date.getDay()]} <b>{d.date.getDate()}</b>
            </span>
            <i>
              {d.bars.map(([p, seconds]) => (
                <u
                  key={p.id}
                  className="pc"
                  style={{ ...pc(p.color), width: `${(seconds / busiest) * 100}%` }}
                />
              ))}
            </i>
          </button>
        ))}
      </div>
      <div className="day-tools">
        {!isMac && <button onClick={() => ctx.open({ type: 'plan' })}>시간 계획</button>}
        <button onClick={() => ctx.open({ type: 'addSession' })}>기록 추가</button>
        <button onClick={newTask}>새 업무</button>
        <input
          ref={searchRef}
          type="search"
          aria-label="업무 검색"
          placeholder="업무, 태그 검색"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <p className="day-legend">
          <i className="light" />
          계획
          <i />
          실제 집중
        </p>
      </div>
      {allDay.length > 0 && (
        <p className="all-day">
          <span>종일</span>
          {allDay.map((event) => (
            <b key={event.id}>{event.title}</b>
          ))}
        </p>
      )}
      <div className="day-scroll" ref={scroller}>
        {phone ? (
          <PhoneLine
            items={items}
            ctx={ctx}
            isToday={isToday}
            past={day < today}
            search={search}
            onMenu={itemMenu}
            onCheck={complete}
          />
        ) : (
          <div className="day-line" style={{ height }}>
            {Array.from({ length: last - first + 1 }, (_, index) => index).map((index) =>
              isToday && Math.abs(index * HOUR - nowY) < 13 ? null : (
                <time key={index} className="num" style={{ top: index * HOUR }}>
                  {String((first + index + offset) % 24).padStart(2, '0')}:00
                </time>
              ),
            )}
            <div className="day-spine past" style={{ height: nowY }} />
            <div className="day-spine" style={{ top: nowY, height: height - nowY }} />
            {items.map(row)}
            {items.length === 0 && (
              <p className="day-empty">
                {search
                  ? '이날 시간표에는 찾는 업무가 없어요.'
                  : isToday
                    ? '아직 비어 있어요. 오른쪽 목록에서 ＋를 누르면 시간을 정할 수 있어요.'
                    : '이날은 계획도 기록도 없어요.'}
              </p>
            )}
            {isToday && (
              <div className="day-now" style={{ top: nowY }}>
                <time className="num">{timeOf(now)}</time>
                <i />
              </div>
            )}
          </div>
        )}
        {finished.length > 0 && (
          <section className="day-finished" aria-label="시간 계획 없이 끝낸 업무">
            <h2>시간 계획 없이 끝낸 업무</h2>
            {finished.map((task) => (
              <button key={task.id} onClick={() => ctx.selectTask(task)}>
                <b>{task.title}</b>
                <span>
                  {ctx.projectName(task)}
                  {task.completedAt ? '' : ' · 마감일 기준'}
                </span>
              </button>
            ))}
          </section>
        )}
        {sessions.length > 0 && (
          <section className="day-records" aria-label="집중 기록">
            <h2>
              집중 기록 <em className="num">{sessions.length}</em>
            </h2>
            {sessions.map((session) => {
              const task = taskOf(session.taskId),
                title = task?.title || '보관한 업무',
                step = stepLabel(task, session.stepId, session.stepTitle);
              return (
                <div key={session.id} className="day-record">
                  <button
                    className="open"
                    title={title}
                    onClick={() => task && ctx.selectTask(task)}
                    onContextMenu={(event) =>
                      task
                        ? taskMenu(event, task, recordEntries(session))
                        : ctx.menu(
                            event,
                            title,
                            recordEntries(session).filter((entry) => entry),
                          )
                    }
                  >
                    <time className="num">
                      {timeOf(session.startedAt)}–{timeOf(session.endedAt)}
                    </time>
                    <span>
                      <b>{title}</b>
                      <small>
                        {ctx.projectName(task)} ·{' '}
                        {session.mode === 'manual'
                          ? '직접 추가'
                          : session.mode === 'pomo'
                            ? '뽀모도로'
                            : '자율 측정'}
                        {step && ` · ${step}`}
                      </small>
                    </span>
                    <strong className="num">{duration(secondsInDay(session, day))}</strong>
                  </button>
                  <button
                    aria-label={`${title} ${timeOf(session.startedAt)} 집중 세션 수정`}
                    onClick={() => ctx.open({ type: 'editSession', session })}
                  >
                    수정
                  </button>
                  <button
                    aria-label={`${title} ${timeOf(session.startedAt)} 집중 세션 삭제`}
                    onClick={() => ctx.open({ type: 'deleteSession', session })}
                  >
                    삭제
                  </button>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </>
  );
}
