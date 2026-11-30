import { Check, ChevronsRight, Coffee, Flag, ListPlus, ListX, Minus, Plus, X } from 'lucide-react';
import type { Snapshot, Task } from './types';
import { goalProgress, studyDay } from './stats';
import { clock } from './utils';
import './features.css';

type Run = <T = unknown>(name: string, payload?: unknown) => Promise<T | undefined>;

/** Under the timer buttons: break status, +5 minutes, and the selected task's progress. */
export function TimerExtras({
  data,
  task,
  now,
  day,
  run,
}: {
  data: Snapshot;
  task: Task;
  now: number;
  day: string;
  run: Run;
}) {
  const timer = data.timer,
    rest = data.rest,
    pending = data.pendingRest;
  const extras = (patch: Partial<Task> & { progressStep?: number; reviewStep?: number }) =>
    void run('task:extras', { id: task.id, ...patch });
  const queued = task.queueDay === day;
  return (
    <div className="timer-extras">
      {rest && (
        <div className="rest-banner" role="status">
          <Coffee size={14} />
          <span>
            {rest.long ? '긴 휴식' : '휴식'}{' '}
            <b>{clock(Math.max(0, rest.remainingSeconds - (now - rest.serverNow) / 1000))}</b>
          </span>
          <button onClick={() => void run('break:skip')}>건너뛰기</button>
        </div>
      )}
      {!rest && pending && (
        <div className="rest-banner" role="status">
          <Coffee size={14} />
          <span>
            {pending.long ? '긴 휴식' : '휴식'} {Math.round(pending.seconds / 60)}분
          </span>
          <button onClick={() => void run('break:start')}>시작</button>
          <button aria-label="휴식 건너뛰기" onClick={() => void run('break:skip')}>
            <X size={12} />
          </button>
        </div>
      )}
      {timer?.taskId === task.id && timer.mode === 'pomo' && (
        <button className="wide-secondary" onClick={() => void run('timer:extend', { minutes: 5 })}>
          <Plus size={13} />
          5분 연장
        </button>
      )}
      <div className="task-progress" aria-label="업무 진행">
        <div className="stepper">
          <span>분량</span>
          <button
            aria-label="분량 하나 줄이기"
            disabled={task.progressDone <= 0}
            onClick={() => extras({ progressStep: -1 })}
          >
            <Minus size={11} />
          </button>
          <b>{task.progressDone}</b>
          <i>/</i>
          <input
            aria-label="전체 분량"
            inputMode="numeric"
            key={task.id + ':' + task.progressTotal}
            defaultValue={task.progressTotal || ''}
            placeholder="전체"
            onBlur={(event) => {
              const total = Number(event.target.value.replace(/\D/g, '')) || 0;
              if (total !== task.progressTotal) extras({ progressTotal: Math.min(100000, total) });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
          <button
            aria-label="분량 하나 늘리기"
            disabled={!!task.progressTotal && task.progressDone >= task.progressTotal}
            onClick={() => extras({ progressStep: 1 })}
          >
            <Plus size={11} />
          </button>
        </div>
        <div className="stepper">
          <span>회독</span>
          <button
            aria-label="회독 하나 줄이기"
            disabled={task.reviewCount <= 0}
            onClick={() => extras({ reviewStep: -1 })}
          >
            <Minus size={11} />
          </button>
          <b>{task.reviewCount}</b>
          <button aria-label="회독 하나 늘리기" onClick={() => extras({ reviewStep: 1 })}>
            <Plus size={11} />
          </button>
        </div>
        <div>
          <button
            className="chip"
            aria-pressed={task.stuck}
            onClick={() => extras({ stuck: !task.stuck })}
          >
            <Flag size={11} />
            막힘
          </button>
          <button
            className="chip"
            aria-pressed={queued}
            disabled={task.completed}
            onClick={() => extras({ queueDay: queued ? '' : day })}
          >
            {queued ? <ListX size={11} /> : <ListPlus size={11} />}
            {queued ? '큐에서 빼기' : '오늘 큐에'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Above the day's records: the daily goal bar and today's queue. */
export function DayPlan({
  data,
  day,
  today,
  seconds,
  sessions,
  onOpen,
  run,
}: {
  data: Snapshot;
  day: string;
  today: string;
  seconds: number;
  sessions: number;
  onOpen: (task: Task) => void;
  run: Run;
}) {
  const settings = data.settings,
    startHour = settings.dayStartHour;
  const live = (task: Task) =>
    !task.archived &&
    data.projects.some((project) => project.id === task.projectId && !project.archived);
  // With carry-over on, unfinished tasks queued on earlier days stay in today's queue.
  const queue = data.tasks
    .filter(
      (task) =>
        live(task) &&
        (task.queueDay === day ||
          (settings.queueCarryOver &&
            day === today &&
            task.queueDay &&
            task.queueDay < day &&
            !task.completed)),
    )
    .sort((a, b) => a.queuedAt - b.queuedAt);
  const tasksCompleted = data.tasks.filter(
    (task) => task.completed && task.completedAt && studyDay(task.completedAt, startHour) === day,
  ).length;
  const goal = goalProgress(settings, { seconds, sessions, tasksCompleted });
  const next = queue.find((task) => !task.completed);
  if (!goal && !queue.length && settings.studyStyle !== 'quota') return null;
  const start = async () => {
    if (!next || data.timer) return;
    await run('timer:start', {
      taskId: next.id,
      mode: settings.defaultMode,
      minutes: settings.defaultMinutes,
    });
    onOpen(next);
  };
  return (
    <section className="day-plan" aria-label="오늘 계획">
      {goal && (
        <div className="goal-bar">
          <div>
            <span>하루 목표</span>
            <b>{goal.text}</b>
            {goal.reached ? (
              <em className="done">달성</em>
            ) : goal.reachedMin ? (
              <em>최소선 통과</em>
            ) : null}
          </div>
          <div className="goal-track">
            <i style={{ width: `${goal.ratio * 100}%` }} />
            {goal.min > 0 && goal.min < goal.target && (
              <u style={{ left: `${(goal.min / goal.target) * 100}%` }} />
            )}
          </div>
        </div>
      )}
      {(queue.length > 0 || settings.studyStyle === 'quota') && (
        <div className="queue">
          <div className="queue-heading">
            <h2>{day === today ? '오늘 큐' : '이날 큐'}</h2>
            <span>
              {queue.filter((task) => task.completed).length}/{queue.length}
            </span>
            {day === today && next && !data.timer && (
              <button className="text-button" onClick={() => void start()}>
                <ChevronsRight size={13} />
                다음 업무 시작
              </button>
            )}
          </div>
          {queue.length ? (
            queue.map((task, index) => (
              <div className={`queue-row ${task.completed ? 'done' : ''}`} key={task.id}>
                <span>{task.completed ? <Check size={11} /> : index + 1}</span>
                <button onClick={() => onOpen(task)}>
                  <strong>{task.title}</strong>
                  <small>
                    {data.projects.find((project) => project.id === task.projectId)?.name}
                    {task.progressTotal ? ` · ${task.progressDone}/${task.progressTotal}` : ''}
                    {task.reviewCount ? ` · ${task.reviewCount}회독` : ''}
                    {task.stuck ? ' · 막힘' : ''}
                  </small>
                </button>
                <button
                  className="icon-button"
                  aria-label={`${task.title} 큐에서 빼기`}
                  title="큐에서 빼기"
                  onClick={() => void run('task:extras', { id: task.id, queueDay: '' })}
                >
                  <X />
                </button>
              </div>
            ))
          ) : (
            <p className="quiet-empty">
              업무를 고르고 타이머 아래 ‘오늘 큐에’를 누르면 여기에 순서대로 쌓여요.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
