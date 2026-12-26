import {
  useEffect,
  useLayoutEffect,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { Snapshot } from './types';
import { clock, countdownStep, elapsed, recordDay, secondsInDay, segments } from './utils';

type Props = {
  data: Snapshot;
  now: number;
  error: string;
  command: (name: string, payload?: unknown) => void;
  clearError: () => void;
};

const api = window.focusdesk;
// The bar is drawn at this height and zoomed to whatever the window is.
const HEIGHT = 40;
/** Keeps the bar's look at any window size: everything grows and shrinks together. */
function useZoom() {
  useLayoutEffect(() => {
    const apply = () => {
      document.documentElement.style.zoom = String(innerHeight / HEIGHT);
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
          className={`mini-edge ${edge}`}
          data-edge={edge}
          title="끌어서 크기 조절"
          onPointerDown={drag(edge)}
        />
      ))}
    </>
  );
}

export default function MiniTimer({ data, now, error, command, clearError }: Props) {
  useZoom();
  const timer = data.timer;
  const task = data.tasks.find((item) => item.id === timer?.taskId);
  const project = data.projects.find((item) => item.id === task?.projectId);
  const projectName = project
    ? project.isInbox
      ? '미분류'
      : project.name.replace('[Coursework] ', '')
    : '';
  const measured = elapsed(timer, now);
  const display = data.settings.clockDisplay;
  const seconds =
    timer?.mode === 'pomo' && display !== 'elapsed'
      ? Math.ceil(Math.max(0, timer.targetSeconds - measured))
      : measured;
  // With no session running, a break in progress takes over the readout.
  const rest = timer ? null : data.rest;
  const restSeconds = rest ? Math.max(0, rest.remainingSeconds - (now - rest.serverNow) / 1000) : 0;
  const running = timer?.status === 'running';
  const today = recordDay(now);
  const completed = data.sessions.filter((session) => secondsInDay(session, today) > 0);
  const total =
    completed.reduce((sum, session) => sum + secondsInDay(session, today), 0) +
    secondsInDay({ segments: segments(timer, now) }, today);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const remainingFraction =
    timer?.mode === 'pomo'
      ? countdownStep(timer.targetSeconds - measured, timer.targetSeconds).fraction
      : 0;
  const timingLabel = !timer
    ? '준비'
    : timer.status === 'paused'
      ? '일시정지'
      : timer.mode === 'pomo' && display !== 'elapsed'
        ? '남은 시간'
        : '경과 시간';

  return (
    <div className="mini-timer-window">
      <div
        className="mini-timer-bar pc"
        style={{ '--pc': project?.color || 'var(--bar-2)' } as CSSProperties}
        aria-label="미니 타이머"
      >
        <div className="mini-play">
          {timer?.mode === 'pomo' && (
            <svg
              className="mini-pomo-circle"
              viewBox="0 0 28 28"
              role="img"
              aria-label={`남은 시간 ${Math.round(remainingFraction * 100)}%`}
            >
              <circle cx="14" cy="14" r="13" />
              <circle
                cx="14"
                cy="14"
                r="13"
                pathLength={1}
                strokeDasharray={`${remainingFraction} 1`}
              />
            </svg>
          )}
          <button
            aria-label={running ? '일시정지' : '계속하기'}
            title={running ? '일시정지' : '계속하기'}
            disabled={!timer}
            onClick={() => command(running ? 'timer:pause' : 'timer:resume')}
          >
            <svg className={running ? '' : 'play'} viewBox="0 0 16 16" aria-hidden="true">
              {running ? <path d="M2 1h4v14H2zM10 1h4v14h-4z" /> : <path d="M3 0.5v15l12-7.5z" />}
            </svg>
          </button>
        </div>
        <button
          className="mini-session"
          aria-label="메인 앱 열기"
          title={
            task
              ? `${task.title}${projectName ? ` · ${projectName}` : ''} · ${timingLabel} · 메인 앱 열기 · 우클릭: 업무 바꾸기`
              : '업무 선택 · 메인 앱 열기 · 우클릭: 업무 고르기'
          }
          onClick={() => command('main:show')}
          // The task's name is also where to move on from: its menu lists the tasks to switch to.
          onContextMenu={(event) => {
            event.preventDefault();
            command('widget:tasks');
          }}
        >
          <strong className="mini-session-time">
            {rest
              ? clock(restSeconds)
              : !timer
                ? '00:00'
                : display === 'hidden'
                  ? '· · ·'
                  : clock(seconds)}
          </strong>
          <span className="mini-task-line">
            <span className="mini-task-name">
              {rest ? (rest.long ? '긴 휴식' : '휴식') : task?.title || '업무 선택'}
            </span>
            {!rest && task && projectName && (
              <span className="mini-project-name">{projectName}</span>
            )}
          </span>
        </button>

        <div className="mini-total" title="오늘 실제 집중한 시간 · 일시정지 시간 제외">
          <span className="mini-metric-label">오늘</span>
          <strong>
            {hours > 0 && (
              <>
                {hours}
                <span>h </span>
              </>
            )}
            {minutes}
            <span>m</span>
          </strong>
        </div>

        {error && (
          <button className="mini-error" role="alert" title={error} onClick={clearError}>
            !
          </button>
        )}
        <div className="mini-controls">
          <button
            aria-label="세션 종료"
            title="세션 종료"
            disabled={!timer}
            onClick={() => command('timer:stop')}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <rect x="3" y="3" width="10" height="10" rx="1" />
            </svg>
          </button>
          <button aria-label="위젯 메뉴" title="위젯 메뉴" onClick={() => command('widget:menu')}>
            <MoreHorizontal />
          </button>
        </div>
      </div>
      <Edges />
    </div>
  );
}
