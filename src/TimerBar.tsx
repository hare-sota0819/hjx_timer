import { useRef } from 'react';
import type { Ctx } from './ctx';
import { isWeb, usePhone, usePullDown } from './phone';
import type { Task } from './types';
import { SWITCH } from './TaskPicker';
import { clock, countdownStep, elapsed, span, timeOf } from './utils';

/**
 * The timer, along the bottom of the window in every view. While a session is open it shows that
 * session's task; otherwise it is ready to start the selected one.
 */
export default function TimerBar({
  ctx,
  selected,
  mode,
  setMode,
  minutes,
  setMinutes,
  validMinutes,
  busy,
  onToggle,
  onOpen,
  sheet = false,
  setSheet = () => {},
}: {
  ctx: Ctx;
  selected?: Task;
  mode: 'pomo' | 'free';
  setMode: (mode: 'pomo' | 'free') => void;
  minutes: string;
  setMinutes: (minutes: string) => void;
  validMinutes: boolean;
  busy: boolean;
  /** Starts the selected task, or pauses and resumes the open session. */
  onToggle: () => void;
  /** Brings the bar's task into view. */
  onOpen: (task: Task) => void;
  /** On a phone: whether the bar is opened into a sheet, and the way to say so. */
  sheet?: boolean;
  setSheet?: (open: boolean) => void;
}) {
  const { data, now, current, run } = ctx,
    settings = data.settings;
  // On a phone the bar is one line; pressing it opens the whole timer as a sheet.
  const phone = usePhone(),
    open = phone && sheet;
  const bar = useRef<HTMLElement>(null),
    grip = useRef<HTMLButtonElement>(null);
  usePullDown(grip, bar, () => setSheet(false), open);
  const task = current ? data.tasks.find((t) => t.id === current.taskId) : selected,
    rest = current ? null : data.rest,
    pending = current || rest ? null : data.pendingRest;
  const running = current?.status === 'running',
    shownMode = current ? current.mode : mode,
    spent = elapsed(current, now),
    target = current ? current.targetSeconds : Math.max(1, Number(minutes) || 30) * 60;
  const step = rest
    ? countdownStep(rest.remainingSeconds - (now - rest.serverNow) / 1000, rest.seconds)
    : countdownStep(target - spent, target);
  const countdown = !!rest || shownMode === 'pomo';
  // 'elapsed' counts a pomodoro up; 'hidden' keeps only the line so the clock is no distraction.
  const hidden = !rest && settings.clockDisplay === 'hidden',
    digits = hidden
      ? '· · ·'
      : countdown
        ? clock(
            !rest && settings.clockDisplay === 'elapsed' ? target - step.remaining : step.remaining,
          )
        : clock(spent);
  const breakAfter =
    settings.breakMode === 'fixed'
      ? ` 뒤 ${settings.breakMinutes}분 쉬기`
      : settings.breakMode === 'ratio'
        ? ' 뒤 쉬기'
        : '';
  // Past an hour the numerals are two more, and the phone's large ones are set smaller for it.
  const long = digits.length > 5 && !hidden ? ' long' : '';
  // How far a countdown has come, and what it counts toward.
  const done = `${countdown ? (1 - step.fraction) * 100 : 0}%`,
    goal = rest
      ? `${Math.round(rest.seconds / 60)}분 휴식`
      : countdown
        ? `${Math.round(target / 60)}분 집중${breakAfter}`
        : '경과 시간';
  /** What is going on, and after it the detail a one-line bar can do without. */
  const status = (): [string, string?] => {
    if (rest)
      return [
        `${rest.long ? '긴 휴식' : '휴식'} 중`,
        ` · ${timeOf(now + step.remaining * 1000)}에 끝나요`,
      ];
    if (!task) return [''];
    const name = ctx.projectName(task);
    if (!current) return [name, ` · 이 업무 누적 ${span(ctx.taskSeconds(task.id))}`];
    if (!running) return [`${name} · 잠시 멈춤`];
    if (current.overtimeFrom)
      return [`${name} · 집중 중`, ` · 목표 ${Math.round(current.overtimeFrom / 60)}분 넘김`];
    return current.mode === 'pomo'
      ? [
          `${name} · 집중 중`,
          ` · ${timeOf(now + step.remaining * 1000)}에 끝나${breakAfter ? '고 쉬어요' : '요'}`,
        ]
      : [`${name} · 집중 중`];
  };
  const [state, detail] = status();
  // Which step of the task the session counts toward, said on a phone's opened timer.
  const stepId = current ? current.stepId : task?.activeStep,
    stepTitle = task?.steps.find((item) => item.id === stepId)?.title.split('\n')[0];
  const blocked =
    busy ||
    (!current && (!task || task.completed || task.archived || (mode === 'pomo' && !validMinutes)));
  return (
    <>
      {/* The sheet leaves the bar's place in the row; the gap keeps what is above from jumping. */}
      {open && (
        <button className="bar-scrim" aria-label="타이머 접기" onClick={() => setSheet(false)} />
      )}
      {open && <div className="bar-gap" />}
      <section
        ref={bar}
        className={`timer-bar${open ? ' open' : ''}${current ? ' busy' : ''}${rest ? ' resting' : ''}`}
        aria-label="집중 타이머"
      >
        {open && (
          <button
            ref={grip}
            className="sheet-grab"
            aria-label="타이머 접기"
            onClick={() => setSheet(false)}
          >
            <i />
          </button>
        )}
        <div
          className="bar-task pc"
          style={{ '--pc': ctx.project(task)?.color || 'var(--bar-2)' } as React.CSSProperties}
        >
          {task ? (
            <button
              className="bar-open"
              title={task.title}
              aria-expanded={phone ? open : undefined}
              onClick={() => {
                if (phone && !open) return setSheet(true);
                setSheet(false);
                onOpen(task);
              }}
            >
              <i />
              <span>
                <b>{task.title}</b>
                <small className="num">
                  {state}
                  {detail && <em>{detail}</em>}
                </small>
              </span>
            </button>
          ) : (
            <button
              className="bar-open bar-none"
              aria-haspopup="dialog"
              {...{ [SWITCH]: 'any' }}
              onClick={(event) => ctx.pick(event.currentTarget)}
            >
              {state ? (
                <>
                  {state}
                  {detail}
                </>
              ) : phone ? (
                '집중할 업무 고르기'
              ) : (
                '업무를 고르면 여기서 집중을 시작해요'
              )}
            </button>
          )}
        </div>
        <div className="bar-clock">
          <button
            className={`bar-play${running ? ' on' : ''}`}
            aria-label={running ? '일시정지' : '시작'}
            title={running ? '일시정지' : '시작'}
            disabled={blocked}
            onClick={onToggle}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              {running ? <path d="M2 1h4v14H2zM10 1h4v14h-4z" /> : <path d="M3 0.5v15l12-7.5z" />}
            </svg>
          </button>
          {/* The time, on a block that is marked as far as the session has come: lit while it
              runs, dim while it waits, grey for a break. Without a goal there is no share to
              show, so the whole block is lit for as long as the session runs. */}
          <div
            className={`bar-time${rest ? ' rest' : running ? ' on' : current ? ' held' : ''}${countdown ? '' : ' free'}`}
            style={{ '--done': done } as React.CSSProperties}
          >
            {countdown && (
              <div
                className="timer-progress"
                role="progressbar"
                aria-label={rest ? '휴식' : '집중'}
                aria-valuemin={0}
                aria-valuemax={rest ? rest.seconds : target}
                aria-valuenow={(rest ? rest.seconds : target) - step.remaining}
                data-remaining-seconds={step.remaining}
              >
                <b style={{ width: done }} />
              </div>
            )}
            <div className="bar-face">
              <strong className={`timer-digits num${long}`}>{digits}</strong>
              <small className="num">{goal}</small>
            </div>
            {/* The same again in ink, seen only where the mark has reached. */}
            {running && countdown && (
              <div className="bar-face bar-ink" aria-hidden="true">
                <strong className={`num${long}`}>{digits}</strong>
                <small className="num">{goal}</small>
              </div>
            )}
          </div>
        </div>
        {open && task && current && (
          <dl className="bar-facts">
            {stepTitle && (
              <div>
                <dt>지금 할 단계</dt>
                <dd>{stepTitle}</dd>
              </div>
            )}
            <div>
              <dt>이 업무 누적</dt>
              <dd className="num">{span(ctx.taskSeconds(task.id))}</dd>
            </div>
          </dl>
        )}
        <div className="bar-options">
          {rest && (
            <button className="bar-skip" onClick={() => void run('break:skip')}>
              휴식 건너뛰기
            </button>
          )}
          {pending && (
            <>
              <button className="strong bar-rest" onClick={() => void run('break:start')}>
                {pending.long ? '긴 휴식' : '휴식'} {Math.round(pending.seconds / 60)}분 시작
              </button>
              <button className="bar-skip" onClick={() => void run('break:skip')}>
                휴식 건너뛰기
              </button>
            </>
          )}
          {current && (
            <button
              className="strong bar-stop"
              aria-label="세션 종료"
              disabled={busy}
              onClick={() => void run('timer:stop')}
            >
              종료
            </button>
          )}
          {current?.mode === 'pomo' && (
            <button className="bar-extend" onClick={() => void run('timer:extend', { minutes: 5 })}>
              5분 연장
            </button>
          )}
          <div className="bar-mode" role="group" aria-label="측정 모드">
            <button
              aria-pressed={shownMode === 'pomo'}
              disabled={!!current}
              onClick={() => setMode('pomo')}
            >
              뽀모도로
            </button>
            {shownMode === 'pomo' && (
              <label className={validMinutes ? '' : 'wrong'}>
                <input
                  aria-label="집중 시간 (분)"
                  aria-invalid={!validMinutes}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={3}
                  value={current ? current.targetSeconds / 60 : minutes}
                  disabled={!!current}
                  onChange={(event) => {
                    if (/^\d{0,3}$/.test(event.target.value)) setMinutes(event.target.value);
                  }}
                />
                {validMinutes ? '분' : '1–240분으로'}
              </label>
            )}
            <button
              aria-pressed={shownMode === 'free'}
              disabled={!!current}
              onClick={() => setMode('free')}
            >
              자율 측정
            </button>
          </div>
          {!isWeb && (
            <button title="플로팅 위젯 열기" onClick={() => void run('widget:show')}>
              미니 타이머
            </button>
          )}
        </div>
      </section>
    </>
  );
}
