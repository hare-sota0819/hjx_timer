import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { Ctx } from './ctx';
import type { Item } from './DayView';
import type { Task } from './types';
import { duration, span, timeOf } from './utils';

const NEUTRAL = 'var(--text-3)',
  MINUTE = 60000,
  // A break shorter than this is a pause between two things, not free time worth naming.
  GAP = 10 * MINUTE;
const pc = (color?: string) => ({ '--pc': color || NEUTRAL }) as React.CSSProperties;
/** How tall a capsule is drawn: it grows with its length, between a round one and a long one. */
const tall = (ms: number) => Math.round(Math.min(180, Math.max(48, 48 + (ms / MINUTE - 15) * 1.2)));
/** How much room a stretch with nothing in it gets: enough to read as a pause, never an hour's worth. */
const room = (ms: number) => Math.round(Math.min(84, 44 + (ms / MINUTE / 60) * 14));
// A time's label is a line of 16px; two closer than this would sit on each other.
const NEAR = 20;
const until = (ms: number) => (ms < MINUTE ? '곧' : `${span(ms / 1000)} 뒤에`);

/**
 * The day on a phone: its plans, records and events one under another in the order of their
 * times. A capsule is grey until it is worked on and fills with its project's colour as the focus
 * adds up; the hours in between are folded into a short dashed stretch that says how long they are.
 */
export default function PhoneLine({
  items,
  ctx,
  isToday,
  past,
  search,
  onMenu,
  onCheck,
}: {
  items: Item[];
  ctx: Ctx;
  isToday: boolean;
  /** A day before today: all of its line is behind. */
  past: boolean;
  search: string;
  onMenu: (item: Item) => (event: MouseEvent) => void;
  onCheck: (task: Task) => void;
}) {
  const { now, current, day } = ctx;
  const list = [...items].sort((a, b) => a.from - b.from || a.to - b.to);
  const here = useRef<HTMLElement | null>(null),
    top = useRef<HTMLDivElement>(null);
  const setHere = (element: HTMLElement | null) => {
    here.current = element;
  };
  // Which way the day was turned, so the new one can come in from that side.
  const [turn, setTurn] = useState({ day, from: '' });
  if (turn.day !== day) setTurn({ day, from: day > turn.day ? ' from-next' : ' from-prev' });
  // Now sits in view, with what was done above it and what is next below.
  useLayoutEffect(() => {
    const scroller = top.current?.closest('.main-content');
    if (!scroller) return;
    if (!here.current) scroller.scrollTo({ top: 0 });
    else {
      const box = here.current.getBoundingClientRect(),
        frame = scroller.getBoundingClientRect();
      scroller.scrollTop += box.top - frame.top - frame.height * 0.42;
    }
  }, [day]);

  /** The moment it is now, on a stretch of the line `height` tall that runs from `from` to `to`. */
  const mark = (from: number, to: number, height: number) => {
    const y = Math.round(
      Math.min(height - NEAR, Math.max(NEAR, ((now - from) / Math.max(1, to - from)) * height)),
    );
    return (
      <time className="pd-here num" ref={setHere} style={{ top: y }}>
        {timeOf(now)}
      </time>
    );
  };
  if (!list.length)
    return (
      <div className={`pd-line empty${turn.from}`} key={day} ref={top}>
        <p className="day-empty">
          <b>
            {search
              ? '찾는 업무가 없어요'
              : isToday
                ? '아직 비어 있는 하루예요'
                : '계획도 기록도 없는 날이에요'}
          </b>
          {search
            ? '이날 시간표에는 찾는 업무가 없어요.'
            : isToday
              ? '할 일에 시간을 정해 두면 여기에 차례로 놓여요.'
              : '이날 할 일에 시간을 정해 둘 수 있어요.'}
        </p>
        {!search && !past && (
          <button className="pd-plan" onClick={() => ctx.open({ type: 'plan' })}>
            시간 계획 넣기
          </button>
        )}
      </div>
    );
  const first = list[0];
  // How far the day has been spoken for by each point: one long plan can outlast those after it.
  let far = 0;
  const reach = list.map((item) => (far = Math.max(far, item.to)));
  return (
    <div className={`pd-line${turn.from}`} key={day} ref={top}>
      {isToday && now < first.from && (
        <div className="pd-gap lead">
          <i className="now" />
          <time className="pd-here num" ref={setHere}>
            {timeOf(now)}
          </time>
          <span>{until(first.from - now)} 첫 일정</span>
        </div>
      )}
      {list.map((item, index) => {
        const { task } = item,
          next = list[index + 1],
          seconds = item.parts.reduce((sum, part) => sum + (part.end - part.start) / 1000, 0),
          live = item.parts.some((part) => part.running),
          length = item.kind === 'plan' ? item.end - item.start : item.to - item.from,
          height = tall(length);
        // Grey until worked on; the colour comes down from the top as the focus adds up.
        const fill =
          item.kind === 'event'
            ? 0
            : item.kind === 'loose' || task?.completed
              ? 1
              : Math.min(1, (seconds * 1000) / Math.max(MINUTE, length));
        const project = ctx.project(task),
          letter = [...(project && !project.isInbox ? project.name : task?.title || '').trim()][0];
        const end = reach[index],
          gap = next ? next.from - end : 0,
          inside = isToday && now >= item.from && now < item.to,
          between = isToday && now >= end && (!next || now < next.from),
          behind = past || (isToday && item.to <= now);
        // Two things planned for the same time: said, since only one of them can be done.
        const clash =
          next && next.kind !== 'loose' && item.kind !== 'loose' ? item.to - next.from : 0;
        const nowY = inside ? ((now - item.from) / (item.to - item.from)) * height : -1;
        // Something being worked on ends at this very minute: its end and now are one time.
        const fresh = between && now - end < MINUTE;
        const title =
          item.kind === 'loose'
            ? [...new Set(item.parts.map((part) => part.task?.title || '보관한 업무'))].join(', ')
            : task?.title || item.event?.title;
        const words = (
          <Words item={item} title={title} seconds={seconds} live={live} current={current} />
        );
        const rest = next ? room(gap) : 44;
        return (
          <Fragment key={item.key}>
            <div
              className={`pd-row ${item.kind} pc${task?.completed ? ' done' : ''}${live ? ' live' : ''}${behind ? ' behind' : ''}${inside ? ' inside' : ''}`}
              style={{ ...pc(project?.color), '--h': `${height}px` } as React.CSSProperties}
            >
              {/* Its start, unless now is so close under it that the two would overlap. */}
              {!(inside && nowY < NEAR) && (
                <time className="pd-at num">
                  {timeOf(item.kind === 'plan' ? item.start : item.from)}
                </time>
              )}
              {inside && mark(item.from, item.to, height)}
              {inside && <i className="pd-tick" style={{ top: Math.round(nowY) }} />}
              <button
                className="pd-cap"
                tabIndex={-1}
                aria-hidden="true"
                onClick={() => task && ctx.selectTask(task)}
                onContextMenu={onMenu(item)}
              >
                {item.kind === 'event' ? (
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <rect x="3.5" y="4.5" width="13" height="12" rx="2.5" />
                    <path d="M3.5 8.5h13M7 3v3M13 3v3" />
                  </svg>
                ) : (
                  letter && <b>{letter}</b>
                )}
                {/* The colour comes down over the letter and carries it again in white. */}
                <i style={{ height: `${fill * 100}%` }}>
                  {item.kind !== 'event' && letter && <b>{letter}</b>}
                </i>
              </button>
              {task ? (
                <button
                  className="pd-text num"
                  onClick={() => ctx.selectTask(task)}
                  onContextMenu={onMenu(item)}
                >
                  {words}
                </button>
              ) : (
                <div className="pd-text num">{words}</div>
              )}
              {item.kind === 'plan' && task && (
                <button
                  className="pd-check"
                  role="checkbox"
                  aria-checked={task.completed}
                  aria-label={`${task.title} 완료`}
                  onClick={() => onCheck(task)}
                >
                  <i>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M7 12.5l3.5 3.5 6.5-7.5" />
                    </svg>
                  </i>
                </button>
              )}
            </div>
            {next && gap < GAP ? (
              <div
                className={`pd-join${behind ? ' behind' : ''}${clash >= MINUTE ? ' clash' : ''}`}
              >
                {clash >= MINUTE && <span>다음 일정과 {span(clash / 1000)} 겹쳐요</span>}
              </div>
            ) : (
              <div
                className={`pd-gap${next ? '' : ' end'}${behind && !between ? ' behind' : ''}${between && !fresh ? ' now' : ''}`}
                style={
                  {
                    '--h': `${rest}px`,
                    '--now': `${next ? Math.min(rest - NEAR, Math.max(NEAR, ((now - end) / Math.max(1, gap)) * rest)) : rest - NEAR}px`,
                  } as React.CSSProperties
                }
              >
                {!fresh && <time className="pd-at num">{timeOf(end)}</time>}
                {fresh ? (
                  <time className="pd-here num" ref={setHere}>
                    {timeOf(now)}
                  </time>
                ) : (
                  between &&
                  (next ? (
                    <>
                      <i
                        className="now"
                        style={{
                          height: Math.min(
                            rest - NEAR,
                            Math.max(NEAR, ((now - end) / Math.max(1, gap)) * rest),
                          ),
                        }}
                      />
                      {mark(end, next.from, rest)}
                    </>
                  ) : (
                    <>
                      <i className="now" style={{ height: rest - NEAR }} />
                      <time className="pd-here num" ref={setHere} style={{ top: rest - NEAR }}>
                        {timeOf(now)}
                      </time>
                    </>
                  ))
                )}
                {next ? (
                  <span>
                    {between
                      ? `${until(next.from - now)} 다음 일정`
                      : `빈 시간 ${span(gap / 1000)}`}
                  </span>
                ) : (
                  between && <span>오늘 계획은 여기까지예요</span>
                )}
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

function Words({
  item,
  title,
  seconds,
  live,
  current,
}: {
  item: Item;
  title?: string;
  seconds: number;
  live: boolean;
  current: Ctx['current'];
}) {
  const times =
    live && item.kind === 'loose'
      ? `${timeOf(item.from)}부터`
      : `${timeOf(item.kind === 'plan' ? item.start : item.from)} – ${timeOf(item.kind === 'plan' ? item.end : item.to)}`;
  return (
    <>
      <span className="w">
        {times}
        {item.kind === 'plan' && ` · ${span((item.end - item.start) / 1000)}`}
        {item.kind === 'event' && item.event?.calendar && ` · ${item.event.calendar}`}
      </span>
      <b>{title}</b>
      {(seconds > 0 || live) && (
        <span className="s">
          <strong>
            {live && current
              ? `${current.status === 'running' ? '지금 집중 중' : '잠시 멈춤'} · ${duration(seconds)}`
              : `${duration(seconds)} 집중`}
          </strong>
          {item.kind === 'loose' && !live && ' · 계획에 없던 시간'}
        </span>
      )}
    </>
  );
}
