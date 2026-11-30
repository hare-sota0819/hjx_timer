import { useState } from 'react';
import {
  Check,
  ChevronsRight,
  Coffee,
  Flag,
  ListChecks,
  ListPlus,
  ListX,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import type { Snapshot, Task } from './types';
import { goalProgress, shiftDay, studyDay } from './statistics';
import { clock } from './utils';
import './features.css';

type Run = <T = unknown>(name: string, payload?: unknown) => Promise<T | undefined>;

// Not every task gets done. 'Optional' marks the ones that may be dropped when the day runs out.
export const PRIORITIES = [
  { value: 2, label: '꼭' },
  { value: 1, label: '보통' },
  { value: 0, label: '여유되면' },
];
export function PriorityBadge({ task }: { task: Task }) {
  if (task.priority === 1) return null;
  return (
    <i className={`priority ${task.priority === 2 ? 'must' : 'optional'}`}>
      {task.priority === 2 ? '꼭' : '여유되면'}
    </i>
  );
}

/** Under the timer buttons: break status, +5 minutes, and the selected task's own details. */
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
  // Steps stay out of sight until a task has some or the user asks for them.
  const [stepsFor, setStepsFor] = useState(''),
    [stepTitle, setStepTitle] = useState('');
  const extras = (patch: Record<string, unknown>) =>
    void run('task:extras', { id: task.id, ...patch });
  const queued = task.queueDay === day;
  // Amount and review count are study habits; work mode leaves them out.
  const study = data.settings.useMode !== 'work';
  const showSteps = task.steps.length > 0 || stepsFor === task.id;
  const addStep = () => {
    const title = stepTitle.trim();
    if (!title) return;
    setStepTitle('');
    extras({ addStep: title });
  };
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
        <div className="priority-toggle" role="group" aria-label="중요도">
          <span>중요도</span>
          {PRIORITIES.map((item) => (
            <button
              key={item.value}
              aria-pressed={task.priority === item.value}
              onClick={() => extras({ priority: item.value })}
            >
              {item.label}
            </button>
          ))}
        </div>
        {study && (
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
                if (total !== task.progressTotal)
                  extras({ progressTotal: Math.min(100000, total) });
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
        )}
        {study && (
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
        )}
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
          {!showSteps && (
            <button className="chip" onClick={() => setStepsFor(task.id)}>
              <ListChecks size={11} />
              단계 나누기
            </button>
          )}
        </div>
        {showSteps && (
          <div className="task-steps" role="group" aria-label="업무 단계">
            <div className="task-steps-heading">
              <span>단계</span>
              <b>
                {task.steps.filter((step) => step.done).length}/{task.steps.length}
              </b>
            </div>
            {task.steps.map((step) => (
              <div className={`task-step ${step.done ? 'done' : ''}`} key={step.id}>
                <button
                  role="checkbox"
                  aria-checked={step.done}
                  aria-label={`${step.title} ${step.done ? '완료 취소' : '완료'}`}
                  onClick={() => extras({ toggleStep: step.id })}
                >
                  {step.done && <Check size={10} />}
                </button>
                <span>{step.title}</span>
                <button
                  aria-label={`${step.title} 단계 삭제`}
                  onClick={() => extras({ removeStep: step.id })}
                >
                  <X size={11} />
                </button>
              </div>
            ))}
            {task.steps.length < 30 && (
              <input
                aria-label="단계 추가"
                placeholder="단계를 적고 Enter"
                maxLength={200}
                value={stepTitle}
                autoFocus={stepsFor === task.id && !task.steps.length}
                onChange={(event) => setStepTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) addStep();
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Above the day's records: the daily goal bar and the day's queue. */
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
  // With carry-over on, unfinished tasks from earlier days stay in today's queue. Optional
  // tasks are the exception: they are the ones meant to be dropped.
  const carried = (task: Task) =>
    settings.queueCarryOver &&
    day === today &&
    !!task.queueDay &&
    task.queueDay < day &&
    !task.completed &&
    task.priority > 0;
  const queue = data.tasks
    .filter((task) => live(task) && (task.queueDay === day || carried(task)))
    .sort(
      (a, b) =>
        (settings.queueSort === 'priority' ? b.priority - a.priority : 0) ||
        a.queuedAt - b.queuedAt,
    );
  const tasksCompleted = data.tasks.filter(
    (task) => task.completed && task.completedAt && studyDay(task.completedAt, startHour) === day,
  ).length;
  const goal = goalProgress(settings, { seconds, sessions, tasksCompleted });
  const next = queue.find((task) => !task.completed);
  const must = queue.filter((task) => task.priority === 2),
    mustDone = must.filter((task) => task.completed).length,
    done = queue.filter((task) => task.completed).length;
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
            {/* The whole list is rarely finished, so the must-do count comes first. */}
            <span>
              {must.length > 0 && `꼭 ${mustDone}/${must.length} · 전체 `}
              {done}/{queue.length}
            </span>
            {must.length > 0 && mustDone === must.length && <em>꼭 할 일 끝</em>}
            {queue.length > 1 && (
              <button
                className="chip"
                aria-pressed={settings.queueSort === 'priority'}
                onClick={() =>
                  void run('settings:update', {
                    queueSort: settings.queueSort === 'priority' ? 'added' : 'priority',
                  })
                }
              >
                중요도순
              </button>
            )}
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
                  <strong>
                    <PriorityBadge task={task} />
                    {task.title}
                  </strong>
                  <small>
                    {data.projects.find((project) => project.id === task.projectId)?.name}
                    {task.progressTotal ? ` · ${task.progressDone}/${task.progressTotal}` : ''}
                    {task.reviewCount ? ` · ${task.reviewCount}회독` : ''}
                    {task.stuck ? ' · 막힘' : ''}
                    {task.steps.length
                      ? ` · 단계 ${task.steps.filter((step) => step.done).length}/${task.steps.length}`
                      : ''}
                    {task.postponed ? ` · ${task.postponed}번 미룸` : ''}
                  </small>
                </button>
                {day === today && !task.completed && (
                  <button
                    className="text-button"
                    aria-label={`${task.title} 내일로 미루기`}
                    title="내일 큐로 미루기"
                    onClick={() =>
                      void run('task:extras', {
                        id: task.id,
                        queueDay: shiftDay(today, 1),
                        postpone: true,
                      })
                    }
                  >
                    내일로
                  </button>
                )}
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
