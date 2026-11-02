import { MoreHorizontal, Pause, Play, Square } from 'lucide-react';
import type { Snapshot } from './types';
import { clock, countdownStep, dayKey, elapsed, secondsInDay, segments } from './utils';

type Props = {
  data: Snapshot;
  now: number;
  error: string;
  command: (name: string) => void;
  clearError: () => void;
};

export default function MiniTimer({ data, now, error, command, clearError }: Props) {
  const timer = data.timer;
  const task = data.tasks.find(item => item.id === timer?.taskId);
  const measured = elapsed(timer, now);
  const seconds = timer?.mode === 'pomo'
    ? Math.ceil(Math.max(0, timer.targetSeconds - measured))
    : measured;
  const today = dayKey(new Date(now));
  const completed = data.sessions.filter(session => secondsInDay(session, today) > 0);
  const total = completed.reduce((sum, session) => sum + secondsInDay(session, today), 0)
    + secondsInDay({ segments: segments(timer, now) }, today);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const remainingFraction = timer?.mode === 'pomo'
    ? countdownStep(timer.targetSeconds - measured, timer.targetSeconds).fraction : 0;
  const timingLabel = !timer ? '준비' : timer.status === 'paused' ? '일시정지'
    : timer.mode === 'pomo' ? '남은 시간' : '경과 시간';

  return (
    <div className="mini-timer-window">
      <div className="mini-timer-bar" aria-label="미니 타이머">
        <button className="mini-session" aria-label="메인 앱 열기"
          title={task ? `${task.title} · ${timingLabel} · 메인 앱 열기` : '업무 선택 · 메인 앱 열기'}
          onClick={() => command('main:show')}>
          {timer?.mode === 'pomo' && <span className="mini-pomo-circle" role="img"
            aria-label={`남은 시간 ${Math.round(remainingFraction * 100)}%`}
            style={{background: `conic-gradient(#ddf780 0deg ${remainingFraction * 360}deg, transparent ${remainingFraction * 360}deg 360deg)`}} />}
          <span className="mini-session-readout">
            <strong className="mini-session-time">{timer ? clock(seconds) : '00:00'}</strong>
            <span className="mini-task-name">{task?.title || '업무 선택'}</span>
          </span>
        </button>

        <div className="mini-total" title="오늘 실제 집중한 시간 · 일시정지 시간 제외">
          <strong>{hours > 0 && <>{hours}<span>h </span></>}{minutes}<span>m</span></strong>
          <span className="mini-metric-label">TODAY</span>
        </div>

        <div className="mini-controls">
          <button aria-label={timer?.status === 'running' ? '일시정지' : '계속하기'}
            title={timer?.status === 'running' ? '일시정지' : '계속하기'} disabled={!timer}
            onClick={() => command(timer?.status === 'running' ? 'timer:pause' : 'timer:resume')}>
            {timer?.status === 'running' ? <Pause /> : <Play />}
          </button>
          <button aria-label="세션 종료" title="세션 종료" disabled={!timer}
            onClick={() => command('timer:stop')}><Square /></button>
          <button aria-label="위젯 메뉴" title="위젯 메뉴" onClick={() => command('widget:menu')}>
            <MoreHorizontal />
          </button>
        </div>
        {error && <button className="mini-error" role="alert" title={error} onClick={clearError}>!</button>}
      </div>
    </div>
  );
}
