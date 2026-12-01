import type { Snapshot } from './types';
import { Mark, TimerDigits } from './ui';
import { clock, elapsed, hm, recordDay, secondsInDay, segments } from './utils';

type Props = {
  data: Snapshot;
  now: number;
  error: string;
  command: (name: string) => void;
  clearError: () => void;
};

/** The small always-on-top window: the clock, three controls, and the task being timed. */
export default function MiniTimer({ data, now, error, command, clearError }: Props) {
  const timer = data.timer;
  const task = data.tasks.find((item) => item.id === timer?.taskId),
    project = data.projects.find((item) => item.id === task?.projectId);
  const measured = elapsed(timer, now);
  const display = data.settings.clockDisplay;
  const counting = timer?.mode === 'pomo' && display !== 'elapsed';
  const seconds = counting ? Math.ceil(Math.max(0, timer.targetSeconds - measured)) : measured;
  // With no session running, a break in progress takes over the readout.
  const rest = timer ? null : data.rest;
  const restSeconds = rest ? Math.max(0, rest.remainingSeconds - (now - rest.serverNow) / 1000) : 0;
  const today = recordDay(now);
  const total =
    data.sessions.reduce((sum, session) => sum + secondsInDay(session, today), 0) +
    secondsInDay({ segments: segments(timer, now) }, today);
  const paused = timer?.status === 'paused';
  const label = rest
    ? rest.long
      ? '긴 휴식'
      : '휴식'
    : !timer
      ? '업무 선택 · 메인 창 열기'
      : `${paused ? '일시정지 · ' : counting ? '' : '경과 · '}${task?.title || '집중 중'}`;
  return (
    <div className="mini-timer-window">
      <div
        className="mini-timer-bar"
        aria-label="미니 타이머"
        data-mode={timer?.mode || (rest ? 'rest' : 'ready')}
      >
        <div className="mini-top">
          <div className="mini-session-time">
            <TimerDigits
              muted={paused || (!timer && !rest)}
              text={
                rest
                  ? clock(restSeconds)
                  : !timer
                    ? '00:00'
                    : display === 'hidden'
                      ? '· · ·'
                      : clock(seconds)
              }
            />
          </div>
          <div className="mini-controls">
            <button
              className={paused ? 'filled' : ''}
              aria-label={timer?.status === 'running' ? '일시정지' : '계속하기'}
              title={timer?.status === 'running' ? '일시정지' : '계속하기'}
              disabled={!timer}
              onClick={() => command(timer?.status === 'running' ? 'timer:pause' : 'timer:resume')}
            >
              {timer?.status === 'running' ? '‖' : '▶'}
            </button>
            <button
              aria-label="세션 종료"
              title="세션 종료"
              disabled={!timer}
              onClick={() => command('timer:stop')}
            >
              종료
            </button>
            {error ? (
              <button className="mini-error filled" role="alert" title={error} onClick={clearError}>
                !
              </button>
            ) : (
              <button
                aria-label="미니 타이머 메뉴"
                title="메뉴"
                onClick={() => command('widget:menu')}
              >
                ···
              </button>
            )}
          </div>
        </div>
        <button
          className="mini-session"
          aria-label="메인 창 열기"
          title={task ? `${task.title} · 메인 창 열기` : '업무 선택 · 메인 창 열기'}
          onClick={() => command('main:show')}
        >
          {task && <Mark project={project} />}
          <span className="mini-task-name">{label}</span>
          <span className="mini-total" title="오늘 실제 집중한 시간 · 일시정지 시간 제외">
            오늘 {hm(total)}
          </span>
        </button>
      </div>
    </div>
  );
}
