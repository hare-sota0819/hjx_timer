import { useEffect, useState } from 'react';
import type { Session, Task } from './types';
import type { Ctx } from './Workspace';
import { isMac, keyLabel } from './platform';
import StepsEditor from './StepsEditor';
import { SWITCH } from './TaskPicker';
import { Importance, Mark, Segmented, Stuck, TimerDigits, UNITS } from './ui';
import { dayQueue } from './queue';
import {
  amountText,
  clock,
  countdownStep,
  completionDay,
  duration,
  periodText,
  shortDay,
  span,
  timeOf,
} from './utils';

/** The right-hand panel: one task, its clock, and what is left of it. */
export default function TimerPanel({
  ctx,
  task,
  mode,
  setMode,
  minutes,
  setMinutes,
  validMinutes,
  seconds,
  target,
  busy,
  finished,
  clearFinished,
  toggleTimer,
  switchAndStart,
  startNext,
  collapse,
  onTag,
}: {
  ctx: Ctx;
  task: Task;
  mode: 'pomo' | 'free';
  setMode: (mode: 'pomo' | 'free') => void;
  minutes: string;
  setMinutes: (minutes: string) => void;
  validMinutes: boolean;
  /** Remaining seconds of a pomodoro, or elapsed seconds of a free session. */
  seconds: number;
  target: number;
  busy: boolean;
  /** The session that just ended, while its summary is still showing. */
  finished: Session | null;
  clearFinished: () => void;
  toggleTimer: () => void;
  switchAndStart: () => void;
  startNext: () => void;
  collapse: () => void;
  onTag: (tag: string) => void;
}) {
  const { data, current, today, run } = ctx;
  const settings = data.settings,
    project = ctx.project(task),
    study = settings.useMode !== 'work';
  const own = current?.taskId === task.id,
    other = !!current && !own,
    otherTask = other ? data.tasks.find((t) => t.id === current.taskId) : undefined;
  const extras = (patch: Record<string, unknown>) =>
    void run('task:extras', { id: task.id, ...patch });
  // The amount being set up in the panel: a total and what it counts.
  const [amount, setAmount] = useState<{ total: string; unit: string } | null>(null);
  useEffect(() => setAmount(null), [task.id]);
  const saveAmount = () => {
    const total = Math.min(100000, Number(amount?.total) || 0);
    if (total) extras({ progressTotal: total, progressUnit: amount?.unit || '' });
    setAmount(null);
  };
  // Which step the session is for: the running session's own, otherwise the one set for the next.
  const chosenStep = (own ? current.stepId : task.activeStep) || '',
    stepChoices = task.steps.filter((item) => !item.done || item.id === chosenStep);
  const recorded = data.sessions.filter((s) => s.taskId === task.id),
    liveSeconds = ctx.taskSeconds(task.id) - recorded.reduce((sum, s) => sum + s.seconds, 0);
  const stepSeconds = (id?: string) =>
    id
      ? recorded.filter((s) => s.stepId === id).reduce((sum, s) => sum + s.seconds, 0) +
        (own && current.stepId === id ? liveSeconds : 0)
      : 0;
  const queue = dayQueue(data, today, today),
    queued = queue.some((t) => t.id === task.id),
    // "Next" always means moving on from the task on screen.
    next = queue.find((t) => !t.completed && t.id !== task.id && t.id !== current?.taskId);
  const summary = finished && finished.taskId === task.id && !current ? finished : null;

  const step = countdownStep(seconds, target),
    display = settings.clockDisplay;
  const digits =
    display === 'hidden'
      ? '· · ·'
      : clock(
          mode === 'pomo'
            ? display === 'elapsed'
              ? target - step.remaining
              : step.remaining
            : seconds,
        );
  const caption = !own ? (
    '시작 전'
  ) : current.status === 'paused' ? (
    <>
      <b>일시정지</b> <span className="quiet">· 멈춘 시간은 기록에서 빠져요</span>
    </>
  ) : display === 'hidden' ? (
    '숫자 숨김 · 측정 중'
  ) : current.overtimeFrom ? (
    `목표 ${Math.round(current.overtimeFrom / 60)}분 넘김 · 계속 측정 중`
  ) : mode === 'pomo' ? (
    `뽀모도로 ${Math.round(target / 60)}분 중 ${display === 'elapsed' ? '지난 시간' : '남은 시간'}`
  ) : (
    `경과 시간 · ${settings.freeCapMinutes ? `${settings.freeCapMinutes}분에 알림` : '제한 없음'}`
  );

  const head = (
    <>
      <div className="timer-panel-top">
        {/* The project and the task are also where to move on from: each opens the list to pick another. */}
        <button
          type="button"
          className="switch"
          aria-haspopup="dialog"
          aria-label={`프로젝트 바꾸기: ${ctx.projectName(task)}`}
          title="다른 프로젝트의 업무 고르기"
          {...{ [SWITCH]: 'project' }}
          onClick={(event) => ctx.pick(event.currentTarget)}
        >
          <Mark project={project} />
          <span>{ctx.projectName(task)}</span>
        </button>
        {!task.completed && (task.dueDate || task.startDate || task.needsDate) && (
          <span>
            {[
              periodText(task).replace(' · ', task.dueDate ? ' 마감 · ' : ' · '),
              task.needsDate ? '날짜 미정' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
        <button className="link push" aria-label="타이머 접기" onClick={collapse}>
          접기
        </button>
      </div>
      <div className="timer-task-name">
        <h2 className={task.completed ? 'struck' : ''}>
          <button
            type="button"
            className="switch"
            aria-haspopup="dialog"
            aria-label={`업무 바꾸기: ${task.title}`}
            title={`${task.title} · 이 프로젝트의 다른 업무 고르기 (${keyLabel('P')})`}
            {...{ [SWITCH]: 'task' }}
            onClick={(event) => ctx.pick(event.currentTarget, task.projectId)}
          >
            <span>{task.title}</span>
          </button>
        </h2>
        {task.completed ? <b>완료</b> : <Importance task={task} />}
        {!task.completed && task.stuck && <Stuck />}
        <button
          className="link push"
          aria-label="선택한 업무 수정"
          onClick={() => ctx.open({ type: 'task', task })}
        >
          수정
        </button>
      </div>
      {(task.tags.length > 0 || task.reminderId) && (
        <div className="tags">
          {task.tags.map((tag) => (
            <button key={tag} title="누르면 이 태그로 검색" onClick={() => onTag(tag)}>
              #{tag}
            </button>
          ))}
          {task.reminderId && (
            <span className="linked-label push">
              미리알림 연결됨{task.dirty ? ' · 변경 대기' : ''}
            </span>
          )}
        </div>
      )}
    </>
  );

  if (task.completed)
    return (
      <section className="timer-panel" aria-label="집중 타이머">
        {head}
        <p className="timer-info">
          {completionDay(task) ? `${shortDay(completionDay(task))} 완료 · ` : ''}누적{' '}
          {span(ctx.taskSeconds(task.id))}
          {study && amountText(task) && ` · ${amountText(task)}`}
          {study && task.reviewCount > 0 && ` · ${task.reviewCount}회독`}
        </p>
        <div className="timer-buttons">
          <button className="button primary large" disabled>
            시작
          </button>
          <button
            className="button large side wide"
            disabled={busy}
            onClick={() => void run('task:complete', { id: task.id, completed: false })}
          >
            완료 취소
          </button>
        </div>
        {task.notes && <p className="task-notes">메모 · {task.notes}</p>}
      </section>
    );

  const rest = data.rest,
    pending = data.pendingRest;
  return (
    <section className="timer-panel" aria-label="집중 타이머">
      {head}
      {rest && (
        <div className="panel-strip rest-banner" role="status">
          <b className="chip chip-fill">
            {clock(Math.max(0, rest.remainingSeconds - (ctx.now - rest.serverNow) / 1000))}
          </b>
          <span>{rest.long ? '긴 휴식' : '휴식'} 중 · 끝나면 알려 드려요</span>
          <button className="link" onClick={() => void run('break:skip')}>
            건너뛰기
          </button>
        </div>
      )}
      {!rest && pending && (
        <div className="panel-strip rest-banner" role="status">
          <span>
            {pending.long ? '긴 휴식' : '휴식'} {Math.round(pending.seconds / 60)}분
          </span>
          <button className="link" aria-label="휴식 시작" onClick={() => void run('break:start')}>
            휴식 시작
          </button>
          <button
            className="link"
            aria-label="휴식 건너뛰기"
            onClick={() => void run('break:skip')}
          >
            건너뛰기
          </button>
        </div>
      )}
      {summary ? (
        <>
          <TimerDigits
            text={clock(
              summary.mode === 'pomo'
                ? Math.max(0, summary.targetSeconds - summary.seconds)
                : summary.seconds,
            )}
          />
          <p className="timer-caption">
            <b>
              {summary.seconds < 60 ? duration(summary.seconds) : span(summary.seconds)} 집중을
              기록했어요
            </b>{' '}
            <span className="quiet">
              · {timeOf(summary.startedAt)}–{timeOf(summary.endedAt)}
            </span>
          </p>
          {study && task.progressTotal > 0 && task.steps.length === 0 && (
            <label className="panel-strip progress-ask">
              <span>어디까지 했나요?</span>
              <input
                aria-label="끝낸 분량"
                inputMode="numeric"
                key={`${task.id}:${task.progressDone}`}
                defaultValue={task.progressDone}
                onBlur={(event) => {
                  const done = Math.min(
                    task.progressTotal,
                    Number(event.target.value.replace(/\D/g, '')) || 0,
                  );
                  if (done !== task.progressDone) extras({ progressDone: done });
                  else event.target.value = String(done);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
              />
              <span>
                / {task.progressTotal}
                {task.progressUnit}
              </span>
            </label>
          )}
          {next && (
            <>
              <p className="next-label">오늘 큐 다음 업무</p>
              <div className="next-task">
                <Mark project={ctx.project(next)} />
                <b className="row-title">{next.title}</b>
                <Importance task={next} />
                {next.stuck && <Stuck />}
              </div>
            </>
          )}
          <div className="timer-buttons">
            {next ? (
              <button className="button primary large" disabled={busy} onClick={startNext}>
                다음 업무 시작
              </button>
            ) : (
              <button
                className="button primary large"
                aria-haspopup="dialog"
                {...{ [SWITCH]: 'next' }}
                onClick={(event) => ctx.pick(event.currentTarget, task.projectId)}
              >
                업무 고르기
              </button>
            )}
            <button
              className="button large side wide"
              disabled={busy || (mode === 'pomo' && !validMinutes)}
              onClick={toggleTimer}
            >
              {mode === 'pomo' && validMinutes ? `${Number(minutes)}분 ` : ''}한 번 더
            </button>
          </div>
          <button className="link back-to-timer" onClick={clearFinished}>
            시간·방식 바꿔서 시작하기
          </button>
        </>
      ) : other ? (
        <>
          <button
            className="panel-strip running-elsewhere"
            onClick={() => otherTask && ctx.selectTask(otherTask)}
          >
            <b className={`chip ${current.status === 'running' ? 'chip-fill' : 'chip-line'}`}>
              {ctx.chip}
            </b>
            <span>
              지금 “{otherTask?.title || '다른 업무'}”{' '}
              {current.status === 'running' ? '측정 중' : '일시정지'}
            </span>
            <u>가기</u>
          </button>
          <TimerDigits text={digits} muted />
          <div className="timer-buttons">
            <button
              className="button primary large"
              disabled={busy || (mode === 'pomo' && !validMinutes)}
              onClick={switchAndStart}
            >
              이 업무로 전환해 시작
            </button>
          </div>
          <p className="timer-hint">
            전환하면 지금 재던 기록을 저장하고 이 업무를 {mode === 'pomo' ? `${minutes}분 ` : ''}
            {mode === 'pomo' ? '뽀모도로' : '자율 측정'}로 시작해요.
          </p>
        </>
      ) : (
        <>
          <Segmented
            label="측정 모드"
            className="mode-toggle"
            value={mode}
            disabled={own}
            options={[
              ['pomo', '뽀모도로'],
              ['free', '자율 측정'],
            ]}
            onChange={setMode}
          />
          {mode === 'pomo' && (
            <div className="duration-control">
              <label htmlFor="session-minutes">이번 세션</label>
              <input
                id="session-minutes"
                aria-label="집중 시간 (분)"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={3}
                value={own ? Math.round(current.targetSeconds / 60) : minutes}
                disabled={own}
                onChange={(e) => {
                  if (/^\d{0,3}$/.test(e.target.value)) setMinutes(e.target.value);
                }}
              />
              <span>{own ? '분 · 진행 중에는 잠김' : '분 (1–240분)'}</span>
              {!own && !validMinutes && (
                <small className="field-error">1–240분으로 입력해 주세요.</small>
              )}
            </div>
          )}
          {stepChoices.length > 0 && (
            <div className="duration-control step-choice">
              <label htmlFor="session-step">단계</label>
              <select
                id="session-step"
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
              <span>선택 사항</span>
            </div>
          )}
          <TimerDigits
            text={digits}
            muted={own && current.status === 'paused'}
            remaining={mode === 'pomo' ? step.remaining : undefined}
          />
          <p className="timer-caption">{caption}</p>
          <div className="timer-buttons">
            <button
              className="button primary large"
              disabled={busy || (mode === 'pomo' && !own && !validMinutes)}
              onClick={toggleTimer}
            >
              {own ? (current.status === 'running' ? '일시정지' : '계속') : '시작'}
            </button>
            <button
              className="button large side"
              aria-label="세션 종료"
              disabled={!own || busy}
              onClick={() => void run('timer:stop')}
            >
              종료
            </button>
            {mode === 'pomo' && (
              <button
                className="button large side"
                aria-label="5분 연장"
                disabled={!own || busy}
                onClick={() => void run('timer:extend', { minutes: 5 })}
              >
                +5분
              </button>
            )}
          </div>
          {!own && (
            <p className="timer-hint">
              {mode === 'pomo'
                ? '끝나면 알려 드려요. 일시정지한 시간은 기록에서 빠져요.'
                : '끝낼 때까지 재요. 일시정지한 시간은 기록에서 빠져요.'}
            </p>
          )}
        </>
      )}
      <div className="task-total">
        <span>이 업무 오늘 {span(ctx.dayTaskSeconds(task.id))}</span>
        <span>누적 {span(ctx.taskSeconds(task.id))}</span>
      </div>
      {study && (
        <div className={`task-progress${task.steps.length ? ' two' : ''}`} aria-label="업무 진행">
          {/* With steps the steps say how far along the task is, so the amount gives way. */}
          {task.steps.length === 0 && (
            <div>
              <small>분량</small>
              {task.progressTotal > 0 ? (
                <span className="stepper">
                  <button
                    aria-label="분량 하나 줄이기"
                    disabled={task.progressDone <= 0}
                    onClick={() => extras({ progressStep: -1 })}
                  >
                    −
                  </button>
                  <b>{task.progressDone}</b>
                  <i>/</i>
                  <span>
                    {task.progressTotal}
                    {task.progressUnit}
                  </span>
                  <button
                    aria-label="분량 하나 늘리기"
                    disabled={task.progressDone >= task.progressTotal}
                    onClick={() => extras({ progressStep: 1 })}
                  >
                    +
                  </button>
                </span>
              ) : amount ? (
                <span
                  className="stepper amount-setup"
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
                    {UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </span>
              ) : (
                <button
                  className="link"
                  aria-label="분량 정하기"
                  title="문제 수나 쪽수처럼 셀 수 있는 양을 정해 두고 어디까지 했는지 세요"
                  onClick={() => setAmount({ total: '', unit: task.progressUnit })}
                >
                  + 문제·쪽 수
                </button>
              )}
            </div>
          )}
          <div>
            <small>회독</small>
            <span className="stepper">
              <button
                aria-label="회독 하나 줄이기"
                disabled={task.reviewCount <= 0}
                onClick={() => extras({ reviewStep: -1 })}
              >
                −
              </button>
              <b>{task.reviewCount}회독</b>
              <button aria-label="회독 하나 늘리기" onClick={() => extras({ reviewStep: 1 })}>
                +
              </button>
            </span>
          </div>
          <button
            className="stuck-toggle"
            aria-label="막힘"
            aria-pressed={task.stuck}
            onClick={() => extras({ stuck: !task.stuck })}
          >
            <small>막힘</small>
            <span>
              <i className={`box${task.stuck ? ' on' : ''}`} />
              {task.stuck ? '표시됨' : '표시'}
            </span>
          </button>
        </div>
      )}
      <div className="task-steps" role="group" aria-label="업무 단계">
        <div className="task-steps-heading">
          <span>단계 나누기</span>
          <span>
            {task.steps.filter((item) => item.done).length} / {task.steps.length}
          </span>
        </div>
        <StepsEditor
          key={task.id}
          steps={task.steps}
          commit="blur"
          onChange={(steps) => extras({ steps: steps.map(({ id, title }) => ({ id, title })) })}
          onToggle={(id) => extras({ toggleStep: id })}
          activeId={chosenStep}
          note={(step) => {
            const spent = stepSeconds(step.id);
            return spent >= 60 ? span(spent) : '';
          }}
        />
      </div>
      {task.notes && (
        <p className="task-notes" title={task.notes}>
          메모 · {task.notes}
        </p>
      )}
      <div className="timer-task-actions">
        <button
          className="button"
          onClick={() => {
            extras({ queueDay: queued ? '' : today });
            if (!queued) ctx.toast('오늘 큐에 담았어요.');
          }}
        >
          {queued ? '오늘 큐에서 빼기' : '오늘 큐에 담기'}
        </button>
        <button className="button" disabled={busy || !next} onClick={startNext}>
          다음 업무 시작
        </button>
        <button
          className="button quiet"
          disabled={busy}
          onClick={() => void run('task:complete', { id: task.id, completed: true })}
        >
          업무 완료
        </button>
        {isMac ? (
          <button className="button quiet" onClick={() => ctx.open({ type: 'schedule', task })}>
            작업 시간 예약
          </button>
        ) : (
          <button
            className="button quiet"
            onClick={() => ctx.open({ type: 'plan', taskId: task.id })}
          >
            시간 계획
          </button>
        )}
      </div>
      {task.postponed > 0 && (
        <p className="timer-hint">
          {task.queueDay > today ? `${shortDay(task.queueDay)} 큐로 미뤄 둔 업무예요 · ` : ''}
          {task.postponed}번 미룸
        </p>
      )}
    </section>
  );
}
