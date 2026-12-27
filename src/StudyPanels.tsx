import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronRight,
  CircleAlert,
  Flag,
  ListPlus,
  ListTree,
  Minus,
  Play,
  Plus,
  Repeat,
  X,
} from 'lucide-react';
import type { Snapshot, Task } from './types';
import type { MenuEntry } from './ContextMenu';
import { goalProgress, shiftDay, studyDay } from './statistics';
import StepsEditor from './StepsEditor';
import { dayQueue } from './queue';
import { UNITS } from './ui';
import { shortDay, shortDuration } from './utils';
import { usePhone } from './phone';
import { useHold } from './phone-drag';
import { ChoiceRow } from './PhoneField';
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

/** The selected task's own details: importance, amount, review count, flags and steps. */
export function TimerExtras({
  data,
  task,
  day,
  run,
  seconds,
  onNext,
  onToast,
}: {
  data: Snapshot;
  task: Task;
  day: string;
  run: Run;
  /** Everything timed on a task so far, the running session included. */
  seconds: (id: string) => number;
  /** Moves on to the next task in today's queue. */
  onNext: () => void;
  onToast: (message: string) => void;
}) {
  const timer = data.timer;
  // On a phone every row starts with a small picture of what it is.
  const phone = usePhone(),
    lead = (icon: ReactNode) =>
      phone ? (
        <i className="row-icon" aria-hidden="true">
          {icon}
        </i>
      ) : null;
  // Steps stay out of sight until a task has some or the user asks for them.
  const [stepsFor, setStepsFor] = useState('');
  // The amount being set up: a total and what it counts.
  const [amount, setAmount] = useState<{ total: string; unit: string } | null>(null);
  useEffect(() => setAmount(null), [task.id]);
  const extras = (patch: Record<string, unknown>) =>
    void run('task:extras', { id: task.id, ...patch });
  const saveAmount = () => {
    const total = Math.min(100000, Number(amount?.total) || 0);
    if (total) extras({ progressTotal: total, progressUnit: amount?.unit || '' });
    setAmount(null);
  };
  const queue = dayQueue(data, day, day),
    queued = queue.some((item) => item.id === task.id),
    // "Next" always means moving on from the task on screen.
    next = queue.find(
      (item) => !item.completed && item.id !== task.id && item.id !== timer?.taskId,
    );
  // Amount and review count are study habits; work mode leaves them out.
  const study = data.settings.useMode !== 'work';
  const showSteps = task.steps.length > 0 || stepsFor === task.id;
  // Which step the session is for: the running session's own, otherwise the one set for the next.
  const own = timer?.taskId === task.id,
    chosenStep = (own ? timer.stepId : task.activeStep) || '',
    stepChoices = task.steps.filter((item) => !item.done || item.id === chosenStep);
  const recorded = data.sessions.filter((s) => s.taskId === task.id),
    liveSeconds = seconds(task.id) - recorded.reduce((sum, s) => sum + s.seconds, 0);
  const stepSeconds = (id?: string) =>
    id
      ? recorded.filter((s) => s.stepId === id).reduce((sum, s) => sum + s.seconds, 0) +
        (own && timer.stepId === id ? liveSeconds : 0)
      : 0;
  return (
    <div className="timer-extras">
      <div className="task-progress" aria-label="업무 진행">
        <div className="priority-row">
          <span>{lead(<Flag size={20} />)}중요도</span>
          <div className="segmented" role="group" aria-label="중요도">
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
        </div>
        {/* With steps the steps say how far along the task is, so the amount gives way. */}
        {study && task.steps.length === 0 && (
          <div className="stepper">
            <span>{lead(<BookOpen size={20} />)}분량</span>
            {amount ? null : task.progressTotal > 0 ? (
              <>
                <button
                  aria-label="분량 하나 줄이기"
                  disabled={task.progressDone <= 0}
                  onClick={() => extras({ progressStep: -1 })}
                >
                  <Minus size={14} />
                </button>
                <b>{task.progressDone}</b>
                <i>/</i>
                <button
                  className="amount-total"
                  aria-label="분량 고치기"
                  title="전체 분량과 단위 고치기"
                  onClick={() =>
                    setAmount({ total: String(task.progressTotal), unit: task.progressUnit })
                  }
                >
                  {task.progressTotal}
                  {task.progressUnit}
                </button>
                <button
                  aria-label="분량 하나 늘리기"
                  disabled={task.progressDone >= task.progressTotal}
                  onClick={() => extras({ progressStep: 1 })}
                >
                  <Plus size={14} />
                </button>
              </>
            ) : (
              <button
                className="amount-total"
                aria-label="분량 정하기"
                title="문제 수나 쪽수처럼 셀 수 있는 양을 정해 두고 어디까지 했는지 세요"
                onClick={() => setAmount({ total: '', unit: task.progressUnit })}
              >
                + 문제·쪽 수
              </button>
            )}
            {amount && (
              <span
                className="amount-setup field"
                onBlur={(event) => {
                  // Moving between the number and its unit is still setting it up.
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                    saveAmount();
                }}
              >
                <input
                  aria-label="전체 분량"
                  inputMode="numeric"
                  autoFocus
                  placeholder="전체"
                  value={amount.total}
                  onChange={(event) =>
                    setAmount({
                      ...amount,
                      total: event.target.value.replace(/\D/g, '').slice(0, 6),
                    })
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') saveAmount();
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      setAmount(null);
                    }
                  }}
                />
                <select
                  aria-label="분량 단위"
                  value={amount.unit}
                  onChange={(event) => setAmount({ ...amount, unit: event.target.value })}
                >
                  <option value="">단위</option>
                  {[...new Set([...UNITS, amount.unit])].filter(Boolean).map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </span>
            )}
          </div>
        )}
        {study && (
          <div className="stepper">
            <span>{lead(<Repeat size={20} />)}회독</span>
            <button
              aria-label="회독 하나 줄이기"
              disabled={task.reviewCount <= 0}
              onClick={() => extras({ reviewStep: -1 })}
            >
              <Minus size={14} />
            </button>
            <b>{task.reviewCount}</b>
            <button aria-label="회독 하나 늘리기" onClick={() => extras({ reviewStep: 1 })}>
              <Plus size={14} />
            </button>
          </div>
        )}
        {phone ? (
          // A thumb gets rows: two things to switch, and two ways on.
          <div className="task-rows">
            <label className="study-toggle">
              <span>{lead(<ListPlus size={20} />)}오늘 큐에 담기</span>
              <input
                type="checkbox"
                checked={queued}
                disabled={task.completed}
                onChange={() => {
                  extras({ queueDay: queued ? '' : day });
                  if (!queued) onToast('오늘 큐에 담았어요.');
                }}
              />
            </label>
            <label className="study-toggle">
              <span>{lead(<CircleAlert size={20} />)}막힘</span>
              <input
                type="checkbox"
                checked={task.stuck}
                onChange={() => extras({ stuck: !task.stuck })}
              />
            </label>
            {next && (
              <button onClick={onNext}>
                <span>{lead(<Play size={20} />)}다음 업무 시작</span>
                <em>{next.title}</em>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            )}
            {!showSteps && (
              <button onClick={() => setStepsFor(task.id)}>
                <span>{lead(<ListTree size={20} />)}단계 나누기</span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <div className="task-actions">
            <button
              className="chip"
              aria-pressed={task.stuck}
              onClick={() => extras({ stuck: !task.stuck })}
            >
              막힘
            </button>
            <button
              className="chip"
              aria-pressed={queued}
              disabled={task.completed}
              onClick={() => {
                extras({ queueDay: queued ? '' : day });
                if (!queued) onToast('오늘 큐에 담았어요.');
              }}
            >
              {queued ? '큐에서 빼기' : '오늘 큐에'}
            </button>
            {next && (
              <button className="chip" title={`오늘 큐 다음 업무 · ${next.title}`} onClick={onNext}>
                다음 업무 시작
              </button>
            )}
            {!showSteps && (
              <button className="chip" onClick={() => setStepsFor(task.id)}>
                단계 나누기
              </button>
            )}
          </div>
        )}
        {task.postponed > 0 && (
          <p className="task-postponed">
            {task.queueDay > day ? `${shortDay(task.queueDay)} 큐로 미뤄 둔 업무예요 · ` : ''}
            {task.postponed}번 미룸
          </p>
        )}
        {showSteps && (
          <div className="task-steps" role="group" aria-label="업무 단계">
            <div className="task-steps-heading">
              <span>단계</span>
              <b>
                {task.steps.filter((step) => step.done).length}/{task.steps.length}
              </b>
            </div>
            {/* Which step the next session counts toward; choosing one is optional. */}
            {stepChoices.length > 0 && phone && (
              <div className="field-rows step-choice">
                <ChoiceRow
                  label="지금 할 단계"
                  title="지금 할 단계"
                  value={chosenStep}
                  onChange={(activeStep) => extras({ activeStep })}
                  options={[
                    { value: '', label: '고르지 않음' },
                    ...stepChoices.map((item) => ({
                      value: item.id,
                      label: item.title.split('\n')[0],
                    })),
                  ]}
                />
              </div>
            )}
            {stepChoices.length > 0 && !phone && (
              <label className="field step-choice">
                <span>지금 할 단계</span>
                <select
                  aria-label="지금 할 단계"
                  value={chosenStep}
                  onChange={(event) => extras({ activeStep: event.target.value })}
                >
                  <option value="">고르지 않음</option>
                  {stepChoices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title.split('\n')[0]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <StepsEditor
              key={task.id}
              steps={task.steps}
              commit="blur"
              autoFocus={stepsFor === task.id && !task.steps.length}
              onChange={(steps) => extras({ steps: steps.map(({ id, title }) => ({ id, title })) })}
              onToggle={(id) => extras({ toggleStep: id })}
              activeId={chosenStep}
              note={(step) => {
                const spent = stepSeconds(step.id);
                return spent >= 60 ? shortDuration(spent) : '';
              }}
            />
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
  menu,
}: {
  data: Snapshot;
  day: string;
  today: string;
  seconds: number;
  sessions: number;
  onOpen: (task: Task) => void;
  run: Run;
  /** On a phone a row's small buttons give way to one that opens them as a menu. */
  menu?: (event: MouseEvent, label: string, items: MenuEntry[]) => void;
}) {
  const settings = data.settings,
    startHour = settings.dayStartHour;
  // With carry-over on, unfinished tasks from earlier days stay in today's queue. Optional
  // tasks are the exception: they are the ones meant to be dropped.
  const stored = dayQueue(data, day, today);
  // An order just made by hand shows at once; the store's own follows it.
  const [placed, setPlaced] = useState<string[] | null>(null);
  const queue = placed
    ? [...stored].sort((a, b) => placed.indexOf(a.id) - placed.indexOf(b.id))
    : stored;
  const move = (index: number, step: number) => {
    const ids = queue.map((task) => task.id);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    void run('queue:order', { ids });
  };
  // On a phone a row is held and carried to its place; the others step aside as it passes.
  const list = useRef<HTMLDivElement>(null),
    sortable = !!menu && day === today && queue.length > 1;
  const rowsOf = () => [...(list.current?.querySelectorAll<HTMLElement>('.queue-row') ?? [])];
  const boxes = useRef<{ top: number; height: number }[]>([]);
  /** Where a row carried `dy` from place `index` would be put down. */
  const landing = (index: number, dy: number) => {
    const own = boxes.current[index],
      middle = own.top + own.height / 2 + dy;
    let to = index;
    boxes.current.forEach((box, other) => {
      if (other < index && middle < box.top + box.height / 2) to = Math.min(to, other);
      if (other > index && middle > box.top + box.height / 2) to = Math.max(to, other);
    });
    return to;
  };
  const settle = () => {
    list.current?.classList.remove('sorting');
    for (const row of rowsOf()) row.style.transform = '';
  };
  useHold(
    list,
    '.queue-row',
    {
      lift: () => {
        boxes.current = rowsOf().map((row) => ({ top: row.offsetTop, height: row.offsetHeight }));
        list.current?.classList.add('sorting');
      },
      move: (row, dy) => {
        const rows = rowsOf(),
          index = rows.indexOf(row);
        if (index < 0) return;
        const own = boxes.current[index],
          first = boxes.current[0],
          last = boxes.current[rows.length - 1];
        const y = Math.min(
          last.top + last.height - own.top - own.height + 8,
          Math.max(first.top - own.top - 8, dy),
        );
        const to = landing(index, y);
        rows.forEach((other, at) => {
          other.style.transform =
            other === row
              ? `translateY(${y}px)`
              : at >= to && at < index
                ? `translateY(${own.height}px)`
                : at <= to && at > index
                  ? `translateY(${-own.height}px)`
                  : '';
        });
      },
      drop: (row, dy) => {
        const index = rowsOf().indexOf(row),
          to = index < 0 ? index : landing(index, dy);
        settle();
        if (to === index) return;
        const ids = queue.map((task) => task.id);
        ids.splice(to, 0, ...ids.splice(index, 1));
        setPlaced(ids);
        void run('queue:order', { ids }).then(() => setPlaced(null));
      },
      rest: settle,
    },
    sortable,
  );
  const postpone = (task: Task) =>
    void run('task:extras', { id: task.id, queueDay: shiftDay(today, 1), postpone: true });
  const rowMenu = (task: Task, index: number) => (event: MouseEvent) => {
    event.preventDefault();
    menu?.(event, task.title, [
      ...(day === today && queue.length > 1
        ? [
            { label: '위로 옮기기', disabled: index === 0, onSelect: () => move(index, -1) },
            {
              label: '아래로 옮기기',
              disabled: index === queue.length - 1,
              onSelect: () => move(index, 1),
            },
            null,
          ]
        : []),
      ...(day === today && !task.completed
        ? [{ label: '내일로 미루기', onSelect: () => postpone(task) }]
        : []),
      {
        label: '큐에서 빼기',
        onSelect: () => void run('task:extras', { id: task.id, queueDay: '' }),
      },
    ]);
  };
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
        <div className="queue" ref={list}>
          <div className="queue-heading">
            <h2>{day === today ? '오늘 큐' : '이날 큐'}</h2>
            {/* The whole list is rarely finished, so the must-do count comes first. */}
            <span>
              {must.length > 0 && `꼭 ${mustDone}/${must.length} · 전체 `}
              {done}/{queue.length}
            </span>
            {must.length > 0 && mustDone === must.length && <em>꼭 할 일 끝</em>}
            {day === today && next && !data.timer && (
              <button className="text-button" onClick={() => void start()}>
                다음 업무 시작
              </button>
            )}
          </div>
          {queue.length ? (
            queue.map((task, index) => (
              <div
                className={`queue-row ${task.completed ? 'done' : ''}`}
                key={task.id}
                data-hold={sortable ? '' : undefined}
                onContextMenu={menu && rowMenu(task, index)}
              >
                <span>{task.completed ? <Check size={11} /> : index + 1}</span>
                <button onClick={() => onOpen(task)}>
                  <strong>
                    <PriorityBadge task={task} />
                    {task.title}
                  </strong>
                  <small>
                    {data.projects.find((project) => project.id === task.projectId)?.name}
                    {task.progressTotal
                      ? ` · ${task.progressDone}/${task.progressTotal}${task.progressUnit || ''}`
                      : ''}
                    {task.reviewCount ? ` · ${task.reviewCount}회독` : ''}
                    {task.stuck ? ' · 막힘' : ''}
                    {task.steps.length
                      ? ` · 단계 ${task.steps.filter((step) => step.done).length}/${task.steps.length}`
                      : ''}
                    {task.postponed ? ` · ${task.postponed}번 미룸` : ''}
                  </small>
                </button>
                {day === today && queue.length > 1 && (
                  <>
                    <button
                      className="icon-button"
                      aria-label={`${task.title} 위로`}
                      title="위로"
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp />
                    </button>
                    <button
                      className="icon-button"
                      aria-label={`${task.title} 아래로`}
                      title="아래로"
                      disabled={index === queue.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown />
                    </button>
                  </>
                )}
                {day === today && !task.completed && (
                  <button
                    className="text-button"
                    aria-label={`${task.title} 내일로 미루기`}
                    title="내일 큐로 미루기"
                    onClick={() => postpone(task)}
                  >
                    내일로
                  </button>
                )}
                {menu && (
                  <button
                    className="queue-more"
                    data-no-hold=""
                    aria-label={`${task.title} 순서와 미루기`}
                    aria-haspopup="menu"
                    onClick={rowMenu(task, index)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="5.5" cy="12" r="1.6" />
                      <circle cx="12" cy="12" r="1.6" />
                      <circle cx="18.5" cy="12" r="1.6" />
                    </svg>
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
              업무를 고르고 ‘오늘 큐에’를 누르면 여기에 순서대로 쌓여요.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
