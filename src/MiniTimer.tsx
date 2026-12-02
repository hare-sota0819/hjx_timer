import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Snapshot } from './types';
import { elapsed, hm, recordDay, secondsInDay, segments } from './utils';

type Props = {
  data: Snapshot;
  now: number;
  error: string;
  command: (name: string) => void;
  clearError: () => void;
};

// One minute of tape at its first size.
const CELL = 48;
const api = window.focusdesk;

/**
 * The window can take any shape. A wide one shows the strip it was designed as (440 × 141);
 * a square or tall one stacks the tape over the buttons (280 × 200 at least). Either way
 * everything is drawn at those measures and zoomed to the window, and what is left over goes
 * to the tape: more minutes along a long strip, bigger numbers in a square.
 */
type Layout = { kind: 'strip' | 'stack'; zoom: number; width: number; height: number; k: number };
const STRIP = { width: 440, height: 141 },
  STACK = { width: 280, height: 200 };
function fit(width: number, height: number): Layout {
  if (width / height >= 2.8) {
    const zoom = height / STRIP.height;
    return { kind: 'strip', zoom, width: width / zoom, height: height / zoom, k: 1 };
  }
  let zoom = width / STACK.width;
  if (height / zoom < STACK.height) zoom = height / STACK.height;
  const inner = { width: width / zoom, height: height / zoom };
  // The tape gets the height the buttons and the task line leave, and keeps at least four
  // minutes in view across the width.
  const room = Math.min((inner.height - 122) / 72, (inner.width - 40) / (CELL * 4));
  return { kind: 'stack', zoom, ...inner, k: Math.min(2.4, Math.max(0.75, room)) };
}
function useLayout() {
  const [layout, setLayout] = useState(() => fit(innerWidth, innerHeight));
  useLayoutEffect(() => {
    const apply = () => {
      const next = fit(innerWidth, innerHeight);
      document.documentElement.style.zoom = String(next.zoom);
      setLayout(next);
    };
    apply();
    addEventListener('resize', apply);
    return () => removeEventListener('resize', apply);
  }, []);
  // Ctrl + wheel grows or shrinks it, keeping the shape.
  useEffect(() => {
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      void api.command('widget:scale', { factor: event.deltaY < 0 ? 1.05 : 1 / 1.05, save: true });
    };
    addEventListener('wheel', wheel, { passive: false });
    return () => removeEventListener('wheel', wheel);
  }, []);
  return layout;
}

const EDGES = ['n', 'e', 's', 'w', 'ne', 'se', 'sw', 'nw'] as const;
/** Every edge and corner resizes the window, as a window's frame would. */
function Edges() {
  const drag = (edge: (typeof EDGES)[number]) => (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget,
      from = { x: screenX, y: screenY, width: innerWidth, height: innerHeight },
      startX = event.screenX,
      startY = event.screenY;
    handle.setPointerCapture(event.pointerId);
    let frame = 0,
      dx = 0,
      dy = 0;
    const send = (save: boolean) => void api.command('widget:resize', { edge, from, dx, dy, save });
    const move = (next: PointerEvent) => {
      dx = next.screenX - startX;
      dy = next.screenY - startY;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => send(false));
    };
    const end = () => {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', move);
      send(true);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end, { once: true });
    handle.addEventListener('pointercancel', end, { once: true });
  };
  return (
    <>
      {EDGES.map((edge) => (
        <span
          key={edge}
          className={`tape-edge ${edge}`}
          data-edge={edge}
          title="끌어서 크기 조절"
          onPointerDown={drag(edge)}
        />
      ))}
    </>
  );
}

/**
 * A ruler of minutes that drifts left under a fixed line: the minute passing the line is the one
 * being worked in. It moves 0.8px a second, so the time is there when looked for and never pulls
 * the eye. Each number brightens as it nears the line and fades as it leaves, so one minute hands
 * over to the next gradually instead of switching at once.
 */
function Tape({
  seconds,
  read,
  numbers,
  k,
}: {
  /** Seconds measured so far, as of the last render: decides which minutes are drawn. */
  seconds: number;
  /** Reads the seconds measured right now, for each frame. */
  read: () => number;
  /** Off when the settings hide the clock: the tape still moves, without its numbers. */
  numbers: boolean;
  /** How much bigger than its first size the tape is drawn. */
  k: number;
}) {
  const strip = useRef<HTMLDivElement>(null),
    tape = useRef<HTMLDivElement>(null),
    reader = useRef(read),
    cell = CELL * k;
  reader.current = read;
  const [width, setWidth] = useState(360);
  useLayoutEffect(() => {
    const element = tape.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const place = (still: boolean) => {
    const minutes = Math.max(0, reader.current() / 60);
    // Asked for less motion, the tape steps once a minute instead of drifting.
    const at = still ? Math.floor(minutes) : minutes;
    const value = `translateX(${(-at * cell).toFixed(2)}px)`;
    const element = strip.current;
    if (!element) return;
    // Paused, the values stay the same and nothing is redrawn.
    if (element.style.transform !== value) element.style.transform = value;
    for (const child of element.children as HTMLCollectionOf<HTMLElement>) {
      const near = Math.max(0, 1 - Math.abs(Number(child.dataset.minute) - at)).toFixed(3);
      if (child.dataset.near !== near) {
        child.dataset.near = near;
        child.style.setProperty('--near', near);
      }
    }
  };
  useLayoutEffect(() => place(matchMedia('(prefers-reduced-motion: reduce)').matches));
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = requestAnimationFrame(function draw() {
      place(still.matches);
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  // Enough minutes either side of the line to fill the tape, however long it is.
  const range = Math.ceil(width / 2 / cell) + 1,
    minute = Math.floor(Math.max(0, seconds) / 60),
    cells = [];
  for (let value = Math.max(0, minute - range); value <= minute + range; value++)
    cells.push(
      <div
        key={value}
        className={`tape-cell${value === minute ? ' now' : ''}`}
        data-minute={value}
        style={{ left: value * cell }}
      >
        {numbers && <span className="tape-label">{value}</span>}
        <i className="tape-tick major" />
        <i className="tape-tick q1" />
        <i className="tape-tick q2" />
        <i className="tape-tick q3" />
      </div>,
    );
  return (
    <div className="tape" ref={tape} aria-hidden="true" style={{ ['--k' as string]: k }}>
      <div className="tape-strip" ref={strip}>
        {cells}
      </div>
      <div className="tape-line" />
    </div>
  );
}

/** The small always-on-top window: the tape, three controls, and the task being timed. */
export default function MiniTimer({ data, now, error, command, clearError }: Props) {
  const layout = useLayout();
  const timer = data.timer;
  const task = data.tasks.find((item) => item.id === timer?.taskId),
    project = data.projects.find((item) => item.id === task?.projectId);
  // With no session running, a break in progress takes over the tape.
  const rest = timer ? null : data.rest;
  const restLeft = (at: number) =>
    rest ? Math.max(0, rest.remainingSeconds - (at - rest.serverNow) / 1000) : 0;
  const measure = (at: number) =>
    rest ? Math.max(0, rest.seconds - restLeft(at)) : elapsed(timer, at);
  const seconds = measure(now);
  const today = recordDay(now);
  const total =
    data.sessions.reduce((sum, session) => sum + secondsInDay(session, today), 0) +
    secondsInDay({ segments: segments(timer, now) }, today);
  const running = timer?.status === 'running',
    paused = timer?.status === 'paused';
  // The line under the tape names what is being timed: its project, then the task, with the
  // pause and a pomodoro's length where they apply.
  const projectName = timer && project ? (project.isInbox ? '미분류' : project.name) : '';
  const label = rest
    ? `${rest.long ? '긴 휴식' : '휴식'} · ${Math.ceil(restLeft(now) / 60)}분 남음`
    : !timer
      ? '업무 선택'
      : `${task?.title || '집중 중'}${timer.mode === 'pomo' ? ` · ${Math.round(timer.targetSeconds / 60)}분 목표` : ''}${paused ? ' · 일시정지' : ''}`;
  return (
    <div className="mini-timer-window">
      <div
        className="tape-timer"
        aria-label="미니 타이머"
        data-theme={data.settings.widgetTheme}
        data-accent={data.settings.widgetAccent}
        data-mode={timer?.mode || (rest ? 'rest' : 'ready')}
        data-status={timer?.status || (rest ? 'rest' : 'idle')}
        data-layout={layout.kind}
        style={{
          width: layout.width,
          height: layout.height,
          // The resize edges stay six screen pixels wide at any zoom.
          ['--edge' as string]: `${6 / layout.zoom}px`,
          ['--corner' as string]: `${14 / layout.zoom}px`,
        }}
      >
        <div className="tape-row">
          <div className="tape-area">
            <Tape
              seconds={seconds}
              read={() => measure(Date.now())}
              numbers={data.settings.clockDisplay !== 'hidden'}
              k={layout.k}
            />
          </div>
          <div className="tape-buttons">
            <button
              className="tape-button"
              aria-label={running ? '일시정지' : '재개'}
              title={running ? '일시정지' : '재개'}
              disabled={!timer}
              onClick={() => command(running ? 'timer:pause' : 'timer:resume')}
            >
              {running ? (
                <>
                  <span className="tape-bar" />
                  <span className="tape-bar" />
                </>
              ) : (
                <span className="tape-play" />
              )}
            </button>
            <button
              className="tape-button text"
              aria-label="세션 종료"
              title="세션 종료"
              disabled={!timer}
              onClick={() => command('timer:stop')}
            >
              종료
            </button>
            {error ? (
              <button
                className="tape-button alert"
                role="alert"
                title={error}
                aria-label={`오류: ${error}`}
                onClick={clearError}
              >
                !
              </button>
            ) : (
              <button
                className="tape-button more"
                aria-label="미니 타이머 메뉴"
                title="메뉴"
                onClick={() => command('widget:menu')}
              >
                ···
              </button>
            )}
          </div>
        </div>
        {/* The square switches project, the name another task of the same project; both start
            timing right away. Going back to the main window is the first item under ···. */}
        <div className="tape-foot">
          <button
            className="tape-project"
            aria-label="프로젝트 바꾸기"
            title={
              project
                ? `${project.isInbox ? '미분류' : project.name} · 프로젝트 바꾸기`
                : '프로젝트 고르기'
            }
            onClick={() => command('widget:projects')}
          >
            <span
              className="tape-category"
              style={project?.color ? { background: project.color } : undefined}
            />
            {projectName && <span className="tape-project-name">{projectName}</span>}
          </button>
          {projectName && (
            <span className="tape-dot" aria-hidden="true">
              ·
            </span>
          )}
          <button
            className="tape-subject"
            aria-label={task ? `업무 바꾸기: ${task.title}` : '업무 고르기'}
            title={task ? `${task.title} · 같은 프로젝트의 다른 업무로 바꾸기` : '업무 고르기'}
            onClick={() => command(task ? 'widget:tasks' : 'widget:projects')}
          >
            {label}
          </button>
          <span className="tape-today" title="오늘 실제 집중한 시간 · 일시정지 시간 제외">
            오늘 {hm(total)}
          </span>
        </div>
        <span className="sr-only">{Math.floor(seconds / 60)}분 경과</span>
        <Edges />
      </div>
    </div>
  );
}
