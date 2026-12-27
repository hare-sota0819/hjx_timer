import type { ReactNode } from 'react';
import { CalendarClock, Clock, Pencil, Tag, X } from 'lucide-react';
import type { Ctx } from './ctx';
import type { Task } from './types';
import { TimerExtras } from './StudyPanels';
import { SWITCH } from './TaskPicker';
import { isMac, keyLabel } from './platform';
import {
  compareDue,
  dayKey,
  daysBetween,
  dayRange,
  duration,
  fromDay,
  periodText,
  timeOf,
} from './utils';

const pc = (color?: string) => ({ '--pc': color || 'var(--text-3)' }) as React.CSSProperties;

/** The selected task: what it is, how far along it is, and what can be done with it. */
export function TaskPanel({
  ctx,
  task,
  onNext,
  onFold,
  onTag,
  onFocus,
}: {
  ctx: Ctx;
  task: Task;
  onNext: () => void;
  onFold: () => void;
  onTag: (tag: string) => void;
  /** On a phone, where the panel is a sheet: starts this task, or opens its running timer. */
  onFocus?: () => void;
}) {
  const { data, run } = ctx,
    range = dayRange(ctx.day),
    calendarDay = dayKey(new Date(ctx.now));
  const plans = data.plans
    .filter(
      (plan) => plan.taskId === task.id && plan.endAt > range.start && plan.startAt < range.end,
    )
    .sort((a, b) => a.startAt - b.startAt);
  const period = [periodText(task, calendarDay), task.needsDate ? '날짜 미정' : '']
    .filter(Boolean)
    .join(' · ');
  // In a phone's sheet every row starts with a small picture of what it is.
  const lead = (icon: ReactNode) =>
    onFocus ? (
      <i className="row-icon" aria-hidden="true">
        {icon}
      </i>
    ) : null;
  return (
    <section className="task-panel" aria-label="선택한 업무">
      <div className="task-panel-top">
        {/* The project and the task are also where to move on from: each opens the list to pick another. */}
        <button
          type="button"
          className="switch pc"
          style={pc(ctx.project(task)?.color)}
          aria-haspopup="dialog"
          aria-label={`프로젝트 바꾸기: ${ctx.projectName(task)}`}
          title="다른 프로젝트의 업무 고르기"
          {...{ [SWITCH]: 'project' }}
          onClick={(event) => ctx.pick(event.currentTarget)}
        >
          <i />
          <span>{ctx.projectName(task)}</span>
        </button>
        <button
          className={`quiet${onFocus ? ' round' : ''}`}
          aria-label="선택한 업무 수정"
          onClick={() => ctx.open({ type: 'task', task })}
        >
          {onFocus ? <Pencil size={18} /> : '수정'}
        </button>
        <button
          className={`quiet${onFocus ? ' round' : ''}`}
          aria-label={onFocus ? '닫기' : '업무 접기'}
          onClick={onFold}
        >
          {onFocus ? <X size={20} /> : '접기'}
        </button>
      </div>
      <h2 className="task-name">
        <button
          type="button"
          className="switch"
          aria-haspopup="dialog"
          aria-label={`업무 바꾸기: ${task.title}`}
          title={`${task.title} · 이 프로젝트의 다른 업무 고르기 (${keyLabel('P')})`}
          {...{ [SWITCH]: 'task' }}
          onClick={(event) => ctx.pick(event.currentTarget, task.projectId)}
        >
          {task.title}
        </button>
      </h2>
      {!task.completed && period && <p className="task-period num">{period}</p>}
      {onFocus && !task.completed && (
        <button className="primary task-focus" onClick={onFocus}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 1.2v13.6L14.5 8z" />
          </svg>
          {ctx.current?.taskId === task.id
            ? ctx.current.status === 'running'
              ? `집중 중 · ${ctx.chip}`
              : `잠시 멈춤 · ${ctx.chip}`
            : '집중 시작'}
        </button>
      )}
      <TimerExtras
        data={data}
        task={task}
        day={ctx.today}
        run={run}
        seconds={ctx.taskSeconds}
        onNext={onNext}
        onToast={ctx.toast}
      />
      <div className="side-row">
        <span>{lead(<Clock size={20} />)}이 업무 누적</span>
        <b className="num">{duration(ctx.taskSeconds(task.id))}</b>
      </div>
      {isMac ? (
        <div className="side-row">
          <span>작업 시간</span>
          <button onClick={() => ctx.open({ type: 'schedule', task })}>작업 시간 예약</button>
        </div>
      ) : (
        (plans.length > 0 || !task.completed) && (
          <div className="side-row">
            <span>{lead(<CalendarClock size={20} />)}시간 계획</span>
            {plans.map((plan) => (
              <button
                key={plan.id}
                className="num"
                aria-label={`${timeOf(plan.startAt)}–${timeOf(plan.endAt)} 계획 열기`}
                onClick={() => ctx.open({ type: 'planDetail', plan })}
              >
                {timeOf(plan.startAt)}–{timeOf(plan.endAt)}
              </button>
            ))}
            {!task.completed && (
              <button
                aria-label="시간 계획 추가"
                onClick={() => ctx.open({ type: 'plan', taskId: task.id })}
              >
                추가
              </button>
            )}
          </div>
        )
      )}
      {task.tags.length > 0 && (
        <div className="side-row">
          <span>{lead(<Tag size={20} />)}태그</span>
          {task.tags.map((tag) => (
            <button key={tag} onClick={() => onTag(tag)}>
              #{tag}
            </button>
          ))}
        </div>
      )}
      {task.notes && <p className="task-memo">{task.notes}</p>}
      {task.reminderId && (
        <p className="task-memo">미리알림 연결됨{task.dirty ? ' · 변경 대기' : ''}</p>
      )}
      <button
        className="secondary wide task-finish"
        onClick={() => void run('task:complete', { id: task.id, completed: !task.completed })}
      >
        {task.completed ? '완료 취소' : '업무 완료'}
      </button>
    </section>
  );
}

/** "마감 내일", "마감 12월 30일": near and missed deadlines stand out. */
function due(date: string, today: string): ReactNode {
  const left = daysBetween(today, date);
  if (left > 1) {
    const at = fromDay(date);
    return `마감 ${at.getMonth() + 1}월 ${at.getDate()}일`;
  }
  return (
    <>
      마감 <strong>{left === 1 ? '내일' : left === 0 ? '오늘' : `${-left}일 지남`}</strong>
    </>
  );
}

/** Unfinished work with no time set on the day being looked at, the nearest deadline first. */
export function Unscheduled({
  ctx,
  tasks,
  newTask,
}: {
  ctx: Ctx;
  tasks: Task[];
  newTask: () => void;
}) {
  const range = dayRange(ctx.day),
    calendarDay = dayKey(new Date(ctx.now));
  const planned = new Set(
    ctx.data.plans
      .filter((plan) => plan.endAt > range.start && plan.startAt < range.end)
      .map((plan) => plan.taskId),
  );
  const list = tasks.filter((task) => !planned.has(task.id)).sort(compareDue);
  return (
    <section className="unscheduled" aria-label="시간을 안 정한 업무">
      <h2>
        시간을 안 정한 업무<em className="num">{list.length}</em>
      </h2>
      {list.length > 0 && (
        <p className="side-hint">
          ＋를 누르면 {ctx.day === ctx.today ? '오늘' : '이날'} 시간표에 넣을 수 있어요
        </p>
      )}
      <button className="new-task" onClick={newTask}>
        새 업무 추가<span aria-hidden="true">＋</span>
      </button>
      <ul>
        {list.map((task) => (
          <li
            key={task.id}
            className={`pc${ctx.selectedId === task.id ? ' selected' : ''}`}
            style={pc(ctx.project(task)?.color)}
          >
            <i />
            <button className="un-open" title={task.title} onClick={() => ctx.selectTask(task)}>
              <b>{task.title}</b>
              <span>
                {ctx.projectName(task)}
                {task.dueDate && <> · {due(task.dueDate, calendarDay)}</>}
              </span>
            </button>
            <button
              className="un-add"
              aria-label={`${task.title} 시간 정하기`}
              title="시간 정하기"
              onClick={() =>
                ctx.open(isMac ? { type: 'schedule', task } : { type: 'plan', taskId: task.id })
              }
            >
              <svg viewBox="0 0 12 12" aria-hidden="true">
                <path d="M6 1v10M1 6h10" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
