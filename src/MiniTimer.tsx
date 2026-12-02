import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Snapshot } from './types';
import { elapsed, hm, recordDay, secondsInDay, segments } from './utils';

type Props = {
  data: Snapshot;
  now: number;
  error: string;
  command: (name: string) => void;
  clearError: () => void;
};

// One minute of tape, and how many minutes are kept either side of now.
const CELL = 48,
  RANGE = 6;
// The design's width. The window may be scaled from half to one and a half times it.
const WIDTH = 440,
  MIN = 0.5,
  MAX = 1.5;
const api = window.focusdesk;
const scaleTo = (scale: number, save: boolean) =>
  void api.command('widget:scale', { scale: Math.min(MAX, Math.max(MIN, scale)), save });

/**
 * The whole tape is drawn at the design's size and zoomed to fit the window, so every measure
 * keeps its proportion at any size. The corner grip and Ctrl + wheel resize the window.
 */
function useScale() {
  useLayoutEffect(() => {
    const fit = () => {
      document.documentElement.style.zoom = String(innerWidth / WIDTH);
    };
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, []);
  useEffect(() => {
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      scaleTo(innerWidth / WIDTH + (event.deltaY < 0 ? 0.05 : -0.05), true);
    };
    addEventListener('wheel', wheel, { passive: false });
    return () => removeEventListener('wheel', wheel);
  }, []);
}

/** The bottom-right corner: drag it to resize the mini timer, keeping its shape. */
function Grip() {
  return (
    <span
      className="tape-grip"
      title="끌어서 크기 조절 · Ctrl+휠로도 바꿀 수 있어요"
      onPointerDown={(event) => {
        event.preventDefault();
        const grip = event.currentTarget,
          from = event.screenX,
          width = innerWidth;
        grip.setPointerCapture(event.pointerId);
        let frame = 0,
          scale = width / WIDTH;
        const move = (next: PointerEvent) => {
          scale = (width + next.screenX - from) / WIDTH;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => scaleTo(scale, false));
        };
        const end = () => {
          cancelAnimationFrame(frame);
          scaleTo(scale, true);
          grip.removeEventListener('pointermove', move);
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', end, { once: true });
        grip.addEventListener('pointercancel', end, { once: true });
      }}
    />
  );
}

/**
 * A ruler of minutes that drifts left under a fixed line: the minute passing the line is the one
 * being worked in. Nothing on it changes but its position, 0.8px a second, so the time is there
 * when looked for and never pulls the eye. The minutes are rebuilt only when the minute turns.
 */
function Tape({
  seconds,
  read,
  numbers,
}: {
  /** Seconds measured so far, as of the last render: decides which minutes are drawn. */
  seconds: number;
  /** Reads the seconds measured right now, for each frame. */
  read: () => number;
  /** Off when the settings hide the clock: the tape still moves, without its numbers. */
  numbers: boolean;
}) {
  const strip = useRef<HTMLDivElement>(null),
    reader = useRef(read);
  reader.current = read;
  const place = (still: boolean) => {
    const minutes = Math.max(0, reader.current() / 60);
    // Asked for less motion, the tape steps once a minute instead of drifting.
    const x = (still ? Math.floor(minutes) : minutes) * CELL;
    const value = `translateX(${(-x).toFixed(2)}px)`;
    // Paused, the value stays the same and nothing is redrawn.
    if (strip.current && strip.current.style.transform !== value)
      strip.current.style.transform = value;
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
  const minute = Math.floor(Math.max(0, seconds) / 60),
    cells = [];
  for (let value = Math.max(0, minute - RANGE); value <= minute + RANGE; value++)
    cells.push(
      <div
        key={value}
        className={`tape-cell${value === minute ? ' now' : ''}`}
        style={{ left: value * CELL }}
      >
        {numbers && <span className="tape-label">{value}</span>}
        <i className="tape-tick major" />
        <i className="tape-tick q1" />
        <i className="tape-tick q2" />
        <i className="tape-tick q3" />
      </div>,
    );
  return (
    <div className="tape" aria-hidden="true">
      <div className="tape-strip" ref={strip}>
        {cells}
      </div>
      <div className="tape-line" />
    </div>
  );
}

/** The small always-on-top window: the tape, three controls, and the task being timed. */
export default function MiniTimer({ data, now, error, command, clearError }: Props) {
  useScale();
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
  const label = rest
    ? `${rest.long ? '긴 휴식' : '휴식'} · ${Math.ceil(restLeft(now) / 60)}분 남음`
    : !timer
      ? '업무 선택'
      : `${paused ? '일시정지' : timer.mode === 'pomo' ? `${Math.round(timer.targetSeconds / 60)}분 목표` : '경과'} · ${task?.title || '집중 중'}`;
  return (
    <div className="mini-timer-window">
      <div
        className="tape-timer"
        aria-label="미니 타이머"
        data-theme={data.settings.widgetTheme}
        data-accent={data.settings.widgetAccent}
        data-mode={timer?.mode || (rest ? 'rest' : 'ready')}
        data-status={timer?.status || (rest ? 'rest' : 'idle')}
      >
        <div className="tape-row">
          <Tape
            seconds={seconds}
            read={() => measure(Date.now())}
            numbers={data.settings.clockDisplay !== 'hidden'}
          />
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
          </button>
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
        <Grip />
      </div>
    </div>
  );
}
