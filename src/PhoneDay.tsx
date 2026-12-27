import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Ctx } from './ctx';
import type { Item } from './DayView';
import { useHold } from './phone-drag';
import type { Task } from './types';
import { dayRange, duration, letterSpot, span, timeOf } from './utils';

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
// The height a capsule's letter needs, with a little air over and under it.
const LETTER = 20;
const until = (ms: number) => (ms < MINUTE ? '곧' : `${span(ms / 1000)} 뒤에`);
// A plan carried by a finger moves five minutes for every few pixels: about a row for an hour.
const STEP = 5 * MINUTE,
  PX_PER_STEP = 7;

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
  // A plan being carried to another time: the day is drawn as it would be with the plan there.
  const [drag, setDrag] = useState<{ key: string; shift: number; dropped?: boolean } | null>(null);
  const carried = drag && items.find((item) => item.key === drag.key && item.kind === 'plan');
  const list = items
    .map((item) =>
      item === carried
        ? {
            ...item,
            start: item.start + drag!.shift,
            end: item.end + drag!.shift,
            from: item.start + drag!.shift,
            to: item.end + drag!.shift,
            parts: drag!.dropped ? item.parts : [],
          }
        : item,
    )
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const here = useRef<HTMLElement | null>(null),
    top = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement | null>(null),
    fingerY = useRef(0);
  const placePill = () => {
    if (pill.current) pill.current.style.transform = `translate3d(0, ${fingerY.current}px, 0)`;
  };
  /** How far a carried plan has gone, in whole steps and never out of its day. */
  const shiftOf = (item: Item, dy: number) => {
    const range = dayRange(day),
      start = Math.round((item.start + (dy / PX_PER_STEP) * STEP) / STEP) * STEP;
    return Math.min(range.end - (item.end - item.start), Math.max(range.start, start)) - item.start;
  };
  const planOf = (row: HTMLElement) =>
    items.find((item) => item.key === row.dataset.key && item.kind === 'plan' && item.plan);
  useHold(
    top,
    '.pd-row.plan[data-key]',
    {
      lift: (row) => !!planOf(row) && !drag,
      move: (row, dy, y) => {
        const item = planOf(row);
        if (!item) return;
        fingerY.current = y;
        placePill();
        const shift = shiftOf(item, dy);
        setDrag((old) =>
          old?.key === item.key && old.shift === shift ? old : { key: item.key, shift },
        );
      },
      drop: (row, dy) => {
        const item = planOf(row),
          shift = item ? shiftOf(item, dy) : 0;
        if (!item?.plan || !shift) return setDrag(null);
        // It stays where it was put until the store says so too.
        setDrag({ key: item.key, shift, dropped: true });
        void ctx
          .run('plan:move', {
            id: item.plan.id,
            startAt: item.plan.startAt + shift,
            endAt: item.plan.endAt + shift,
          })
          .then(() => setDrag(null));
      },
      rest: () => setDrag(null),
    },
    true,
    `${day} ${list.length > 0}`,
  );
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
          {!search && <i className="pt-cap" aria-hidden="true" />}
          <b>
            {search ? (
              '찾는 업무가 없어요'
            ) : isToday ? (
              <>
                아직 <mark className="pt">비어 있는</mark> 하루예요
              </>
            ) : (
              '계획도 기록도 없는 날이에요'
            )}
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
          letter = [...(project && !project.isInbox ? project.name : task?.title || '').trim()][0],
          // It stands clear of the colour's edge, on whichever side of it is nearer the middle.
          spot = letter && letterSpot(height, [[0, fill * height]], LETTER);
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
        // Where a carried plan would land: an empty outline, with its times beside it.
        const slot = !!drag && !drag.dropped && item.key === drag.key;
        return (
          <Fragment key={item.key}>
            <div
              className={`pd-row ${item.kind} pc${task?.completed ? ' done' : ''}${live ? ' live' : ''}${behind ? ' behind' : ''}${inside ? ' inside' : ''}${slot ? ' slot' : ''}`}
              style={{ ...pc(project?.color), '--h': `${height}px` } as React.CSSProperties}
              data-key={item.kind === 'plan' && item.plan ? item.key : undefined}
              data-hold={item.kind === 'plan' && item.plan ? '' : undefined}
            >
              {/* Its start, unless now is so close under it that the two would overlap. */}
              {(slot || !(inside && nowY < NEAR)) && (
                <time className="pd-at num">
                  {timeOf(item.kind === 'plan' ? item.start : item.from)}
                </time>
              )}
              {slot && <time className="pd-at to num">{timeOf(item.end)}</time>}
              {inside && !slot && mark(item.from, item.to, height)}
              {inside && !slot && <i className="pd-tick" style={{ top: Math.round(nowY) }} />}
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
                  <>
                    <i style={{ height: `${fill * 100}%` }} />
                    {spot && (
                      <b className={spot.on < 0 ? undefined : 'over'} style={{ top: spot.y }}>
                        {letter}
                      </b>
                    )}
                  </>
                )}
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
                {!fresh && !(slot && end === item.to) && (
                  <time className="pd-at num">{timeOf(end)}</time>
                )}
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
      {carried &&
        !drag!.dropped &&
        createPortal(
          <div
            className="pd-pill pc"
            style={pc(ctx.project(carried.task)?.color)}
            ref={(element) => {
              pill.current = element;
              placePill();
            }}
          >
            <i>
              <b>
                {
                  [
                    ...(ctx.project(carried.task) && !ctx.project(carried.task)!.isInbox
                      ? ctx.project(carried.task)!.name
                      : carried.task?.title || ''
                    ).trim(),
                  ][0]
                }
              </b>
            </i>
            <span className="num">
              <small>
                {timeOf(carried.start + drag!.shift)} – {timeOf(carried.end + drag!.shift)} ·{' '}
                {span((carried.end - carried.start) / 1000)}
              </small>
              <b>{carried.task?.title}</b>
            </span>
          </div>,
          document.querySelector('.desktop-app') ?? document.body,
        )}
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
