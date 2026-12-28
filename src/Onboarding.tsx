import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, LoaderCircle, Target } from 'lucide-react';
import type { Snapshot } from './types';
import { errors, dayKey, goalCountdown } from './utils';
import { GuidePage, guidePages } from './UsageGuide';
import { GoogleConnect } from './GoogleSettings';
import { isMac } from './platform';
import { usePhone } from './phone';
import { DateRow } from './PhoneField';
import './onboarding.css';

const api = window.focusdesk;

export type WelcomeProfile = {
  username: string;
  goalName: string;
  goalDate: string;
  goalEndDate: string;
  useMode: 'study' | 'work';
};

/** Goals to start from on a phone: a tap fills the name in. */
const GOALS = ['기말고사', '토익 900점', '책 한 권 읽기', '밤식빵 가게 열기'];
/** The highlighter the app's mark is made with, drawn lying where it stopped. */
function Pen() {
  return (
    <svg className="welcome-pen" viewBox="-30 -84 60 96" aria-hidden="true">
      <g transform="rotate(40)">
        <rect className="pen-body" x="-12" y="-80" width="24" height="56" rx="6.5" />
        <rect className="pen-seam" x="-12" y="-66" width="24" height="1.6" />
        <rect className="pen-band" x="-12" y="-39" width="24" height="9.5" />
        <path className="pen-body" d="M-12-26h24l-4.5 14h-15z" />
        <path className="pen-tip" d="M-6.5-12h13v9.5l-13 6z" />
      </g>
    </svg>
  );
}
/**
 * What a day looks like here, for a phone's first screen: capsules drawn like the real ones,
 * fading out down the screen, and what is being worked on now marked, as the app marks what is
 * now.
 */
function WelcomeDay() {
  const rows = [
    ['09:00', '밤', '#d79127', 100, '09:00 – 10:00 · 1시간', '거래처 견적 정리', '50분 집중'],
    ['10:30', '공', '#4f83cc', 33, '10:30 – 11:30 · 1시간', '라플라스 변환 3장 문제', '20분 집중'],
    ['15:00', '회', '#2d9c75', 0, '15:00 – 16:00 · 1시간', 'RLC 회로 과제', ''],
    ['16:30', '밤', '#d79127', 0, '16:30 – 17:30 · 1시간', '납품 계약서 검토', ''],
  ] as const;
  return (
    <div className="welcome-day" aria-hidden="true">
      {rows.map(([at, letter, color, done, when, title, focus]) => (
        <div
          className={`wd-row pc${done === 100 ? ' done' : ''}`}
          key={at}
          style={{ '--pc': color, '--done': `${done}%` } as React.CSSProperties}
        >
          <time>{at}</time>
          <i>
            <u />
            <b className={done === 100 ? 'over' : undefined}>{letter}</b>
          </i>
          <p>
            <small>{when}</small>
            {done > 0 && done < 100 ? (
              <strong>
                <mark className="pt">{title}</mark>
                <Pen />
              </strong>
            ) : (
              <strong>{title}</strong>
            )}
            {focus && <em>{focus}</em>}
          </p>
          <s>{done === 100 && <Check size={14} strokeWidth={3} />}</s>
        </div>
      ))}
    </div>
  );
}

const DAY = 86400000;
/**
 * The weeks from this one to the goal's, with the days still to go marked the way a pen marks
 * them on a paper calendar. Far goals leave out the weeks in between.
 */
function GoalDays({ goal }: { goal: string }) {
  const now = new Date(),
    today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12),
    first = new Date(today.getTime() - today.getDay() * DAY),
    from = dayKey(today),
    to = goal >= from ? goal : '';
  const [y, m, d] = to ? to.split('-').map(Number) : [0, 0, 0],
    weeks = to
      ? Math.floor(Math.round((new Date(y, m - 1, d, 12).getTime() - first.getTime()) / DAY) / 7) +
        1
      : 1;
  // Six weeks fit; past that the first three and the last two are shown, with a gap between.
  const shown =
    weeks > 6
      ? [0, 1, 2, -1, weeks - 2, weeks - 1]
      : Array.from({ length: Math.max(2, weeks) }, (_, week) => week);
  return (
    <div className="goal-days num" aria-hidden="true">
      <p>
        {[...'일월화수목금토'].map((day) => (
          <span key={day}>{day}</span>
        ))}
      </p>
      {shown.map((week) =>
        week < 0 ? (
          <i key="gap" />
        ) : (
          <p key={week}>
            {Array.from({ length: 7 }, (_, index) => {
              const date = new Date(first.getTime() + (week * 7 + index) * DAY),
                key = dayKey(date);
              const marked = to ? key >= from && key <= to : key === from;
              return (
                <span
                  key={key}
                  className={`${marked ? 'on' : ''}${key === from ? ' from' : ''}${key === to ? ' to' : ''}`}
                >
                  <b>{date.getDate()}</b>
                </span>
              );
            })}
          </p>
        ),
      )}
    </div>
  );
}

/**
 * A wide window's other half: the day the answers lead to, drawn as a window of the app, with
 * the name and the goal on it as they are typed.
 */
function WelcomeSide({
  name,
  goal,
  date,
  end,
}: {
  name: string;
  goal: string;
  date: string;
  end: string;
}) {
  const now = new Date();
  return (
    <aside className="welcome-side" aria-hidden="true">
      <div className="welcome-window">
        <p className="ww-head num">
          <strong>
            {now.getMonth() + 1}월 {now.getDate()}일
          </strong>
          <span>{'일월화수목금토'[now.getDay()]}요일</span>
        </p>
        <p className="ww-who num">
          {name.trim() && <span>@{name.trim()}</span>}
          {goal.trim() && <span>{goal.trim()}</span>}
          {goal.trim() && date && <b>{goalCountdown(date, dayKey(now), end)}</b>}
        </p>
        <WelcomeDay />
      </div>
    </aside>
  );
}

export default function Onboarding({
  data,
  onFinish,
}: {
  data: Snapshot;
  onFinish: (profile: WelcomeProfile) => Promise<void>;
}) {
  const preferences = data.settings;
  // The calendar this computer can connect: Apple's on a Mac, Google's elsewhere. A build that
  // can connect neither skips the question.
  const calendar = isMac
    ? data.apple.available
      ? 'apple'
      : null
    : data.google.available
      ? 'google'
      : null;
  const steps = [
    '사용자 이름',
    '사용 방식',
    '나의 목표',
    ...(calendar ? ['캘린더 연결'] : []),
    '프로젝트 만들기',
    '집중 시간 측정',
    guidePages[2].short,
  ];
  // The guide pages follow the questions.
  const guideFrom = calendar ? 4 : 3;
  const calendarConnected =
    calendar === 'apple'
      ? data.settings.appleEnabled
      : !!data.settings.googleEnabled && data.google.connected;
  const [step, setStep] = useState(0),
    [username, setUsername] = useState(preferences.username || ''),
    [goalName, setGoalName] = useState(preferences.goalName || ''),
    [goalDate, setGoalDate] = useState(preferences.goalDate || ''),
    [goalEnd, setGoalEnd] = useState(preferences.goalEndDate || ''),
    [useMode, setUseMode] = useState<'' | 'study' | 'work'>(preferences.useMode),
    [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const content = useRef<HTMLElement>(null),
    saving = useRef(false);
  // A phone has its own top line: the way back, how far along, and the way past a question.
  const phone = usePhone();
  const name = username.trim().replace(/^@+/, '').trim();
  const goalValid = (!goalName.trim() && !goalDate) || (!!goalName.trim() && !!goalDate);
  useEffect(() => {
    content.current?.scrollTo({ top: 0 });
    content.current?.querySelector<HTMLElement>('input,h1,h2')?.focus({ preventScroll: true });
  }, [step]);
  const skipGoal = () => {
    setGoalName('');
    setGoalDate('');
    setGoalEnd('');
    setStep(3);
  };
  async function next(event: FormEvent) {
    event.preventDefault();
    if (saving.current || !name || (step === 1 && !useMode) || (step === 2 && !goalValid)) return;
    setError('');
    if (step < steps.length - 1) {
      setStep(step + 1);
      return;
    }
    if (!useMode) return;
    saving.current = true;
    setBusy(true);
    try {
      await onFinish({
        username: name,
        goalName: goalName.trim(),
        goalDate,
        // A last day kept from before only stands while it is after the goal's day.
        goalEndDate: goalDate && goalEnd > goalDate ? goalEnd : '',
        useMode,
      });
    } catch (error) {
      setError(errors(error));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="onboarding-shell">
      <header className="welcome-titlebar">
        <span>{__APP_NAME__}</span>
        <small>v{__APP_VERSION__.split('.')[1]}</small>
      </header>
      <form className="welcome-form" onSubmit={(event) => void next(event)}>
        {phone && (
          <div className="welcome-top">
            {step > 0 ? (
              <button
                type="button"
                className="welcome-prev"
                aria-label="이전"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep(step - 1);
                }}
              >
                <ArrowLeft size={20} />
              </button>
            ) : (
              <b className="welcome-mark">{__APP_NAME__}</b>
            )}
            <div
              className="welcome-bar"
              role="progressbar"
              aria-label="첫 실행 설정"
              aria-valuemin={1}
              aria-valuemax={steps.length}
              aria-valuenow={step + 1}
            >
              <i style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
            </div>
            {step === 2 ? (
              <button type="button" className="welcome-skip" onClick={skipGoal}>
                나중에 설정
              </button>
            ) : (
              <span className="welcome-skip" />
            )}
          </div>
        )}
        <main className="welcome-content" ref={content}>
          <p className="welcome-step num" aria-hidden="true">
            <span className="welcome-bar">
              <i style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
            </span>
            {step + 1} / {steps.length}
          </p>
          {/* The names of the steps are for screen readers; the count above is what shows. */}
          <ol className="welcome-steps" aria-label="첫 실행 설정 단계">
            {steps.map((title, index) => (
              <li key={title} aria-current={index === step ? 'step' : undefined}>
                {title}
              </li>
            ))}
          </ol>
          {step === 0 ? (
            <section className="welcome-fields">
              <h1 tabIndex={-1}>
                <mark className="pt">사용자 명</mark>을 입력해주세요
              </h1>
              <p>
                워크스페이스 메뉴에 표시할 이름이에요.
                <br />
                언제든 그 메뉴에서 바꿀 수 있어요.
              </p>
              <label className="field">
                <span>사용자 명</span>
                <div className="username-input">
                  <span>@</span>
                  <input
                    aria-label="사용자 명"
                    required
                    maxLength={40}
                    autoComplete="nickname"
                    placeholder="사용할 이름"
                    value={username}
                    onChange={(event) => setUsername(event.target.value.replace(/^\s*@+/, ''))}
                  />
                </div>
              </label>
              {phone && <WelcomeDay />}
            </section>
          ) : step === 1 ? (
            <section className="welcome-fields">
              <h1 tabIndex={-1}>
                어떤 <mark className="pt">용도</mark>로 쓰시나요?
              </h1>
              <p>
                고른 쪽에 맞춰 화면과 기본값을 준비해요.
                <br />
                설정에서 언제든 바꿀 수 있어요.
              </p>
              <div className="welcome-modes" role="group" aria-label="사용 방식">
                <button
                  type="button"
                  aria-pressed={useMode === 'study'}
                  onClick={() => setUseMode('study')}
                >
                  <i />
                  <strong>{useMode === 'study' ? <mark className="pt">공부</mark> : '공부'}</strong>
                  <span>과목과 시험 준비. 분량과 회독을 함께 기록해요.</span>
                  {phone && (
                    <em className="welcome-sample" aria-hidden="true">
                      <b>기말 오답 정리</b>
                      <small>45/120문제</small>
                      <small>2회독</small>
                    </em>
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={useMode === 'work'}
                  onClick={() => setUseMode('work')}
                >
                  <i />
                  <strong>{useMode === 'work' ? <mark className="pt">업무</mark> : '업무'}</strong>
                  <span>일과 프로젝트. 마감과 중요도 순으로 정리해요.</span>
                  {phone && (
                    <em className="welcome-sample" aria-hidden="true">
                      <b>납품 계약서 검토</b>
                      <small>마감 12월 31일</small>
                      <small>꼭</small>
                    </em>
                  )}
                </button>
              </div>
            </section>
          ) : step === 2 ? (
            <section className="welcome-fields">
              <h1 tabIndex={-1}>
                원하시는 <mark className="pt">목표</mark>가 있나요?
              </h1>
              <p>
                목표 이름과 날짜를 적으면
                <br />
                상단에서 남은 날짜를 함께 확인할 수 있어요.
              </p>
              <label className="field">
                <span>
                  목표명 <small>선택</small>
                </span>
                <input
                  maxLength={60}
                  placeholder="예: 이번 달 책 한 권 읽기"
                  value={goalName}
                  onChange={(event) => setGoalName(event.target.value)}
                />
              </label>
              {phone && (
                <div className="welcome-goals">
                  {GOALS.map((goal) => (
                    <button
                      type="button"
                      key={goal}
                      aria-pressed={goalName === goal}
                      onClick={() => setGoalName(goal)}
                    >
                      {goal}
                    </button>
                  ))}
                </div>
              )}
              <div className={phone ? 'field-rows' : undefined}>
                <DateRow
                  label="목표 날짜"
                  hint="선택"
                  title="목표 날짜"
                  icon={<Target size={20} />}
                  empty="날짜 고르기"
                  required={!!goalName.trim()}
                  value={goalDate}
                  onChange={setGoalDate}
                />
              </div>
              {goalName.trim() && goalDate && (
                <div className="goal-preview">
                  <strong>{goalName.trim()}</strong>
                  <b>{goalCountdown(goalDate, dayKey(new Date()), goalEnd)}</b>
                </div>
              )}
              {!goalValid && (
                <p className="form-hint">목표명과 날짜를 함께 입력하거나, 나중에 설정해 주세요.</p>
              )}
              <GoalDays goal={goalDate} />
            </section>
          ) : step === 3 && calendar ? (
            <section className="welcome-fields">
              <h1 tabIndex={-1}>
                {calendar === 'apple' ? 'Apple ' : 'Google '}
                <mark className="pt">캘린더</mark>를 연결할까요?
              </h1>
              <p>
                연결하면 캘린더 일정이 타임라인에 함께 보이고,
                <br />
                {calendar === 'apple'
                  ? '업무 시간을 캘린더에 예약할 수 있어요.'
                  : '시간 계획을 Google 캘린더에도 넣을 수 있어요.'}
              </p>
              <div className="welcome-calendar">
                {calendarConnected ? (
                  <p className="welcome-connected" role="status">
                    <Check size={14} />
                    <b>연결했어요.</b>
                    {calendar === 'google' && data.google.account && (
                      <span>{data.google.account}</span>
                    )}
                  </p>
                ) : calendar === 'google' ? (
                  <GoogleConnect data={data} label="Google 계정으로 연결" onError={setError} />
                ) : (
                  <button
                    type="button"
                    className="primary"
                    disabled={connecting}
                    onClick={() => {
                      setError('');
                      setConnecting(true);
                      // macOS asks for permission to the calendars on the first connection.
                      api
                        .command('apple:connect')
                        .then(() => api.command('settings:update', { appleEnabled: true }))
                        .then(() => api.command('apple:sync').catch(() => undefined))
                        .catch((error) => setError(errors(error)))
                        .finally(() => setConnecting(false));
                    }}
                  >
                    {connecting ? <LoaderCircle size={15} className="spin" /> : null}
                    {connecting ? '연결하는 중…' : 'Apple 캘린더 연결'}
                  </button>
                )}
              </div>
              <p className="form-hint">
                {calendar === 'apple'
                  ? '미리 알림 목록과 보여 줄 캘린더는 설정 및 연동에서 고를 수 있어요.'
                  : '보여 줄 캘린더는 설정 → Google 캘린더에서 고를 수 있어요. 나중에 연결해도 돼요.'}
              </p>
            </section>
          ) : (
            <GuidePage index={step - guideFrom} />
          )}
          {step === steps.length - 1 && (
            <p className="welcome-later">설정과 사용 안내는 시작한 뒤에도 다시 열 수 있어요.</p>
          )}
        </main>
        <footer className="welcome-footer">
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <div>
            {step > 0 && !phone && (
              <button
                type="button"
                className="muted-button welcome-back"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep(step - 1);
                }}
              >
                이전
              </button>
            )}
            {step === 2 && !phone && (
              <button type="button" className="muted-button" onClick={skipGoal}>
                나중에 설정
              </button>
            )}
            {step === 3 && calendar && !calendarConnected && (
              <button
                type="button"
                className="muted-button"
                onClick={() => {
                  if (data.google.waiting) void api.command('google:cancel');
                  setError('');
                  setStep(4);
                }}
              >
                나중에 연결
              </button>
            )}
            <button
              className="primary"
              disabled={
                busy ||
                !name ||
                (step === 1 && !useMode) ||
                (step === 2 && !goalValid) ||
                (step === 3 && !!calendar && (data.google.waiting || connecting))
              }
            >
              {busy ? <LoaderCircle size={15} className="spin" /> : null}
              {step === steps.length - 1 ? '내 워크스페이스 열기' : '다음'}
            </button>
          </div>
        </footer>
      </form>
      {!phone && <WelcomeSide name={username} goal={goalName} date={goalDate} end={goalEnd} />}
    </div>
  );
}
