import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BriefcaseBusiness,
  Check,
  ChevronLeft,
  GraduationCap,
  LoaderCircle,
} from 'lucide-react';
import type { Snapshot } from './types';
import { PeriodField } from './DateField';
import { errors, dayKey, goalCountdown } from './utils';
import { GuidePage, guidePages } from './UsageGuide';
import { GoogleConnect } from './GoogleSettings';
import { isMac } from './platform';
import './onboarding.css';

const api = window.focusdesk;

export type WelcomeProfile = {
  username: string;
  goalName: string;
  goalDate: string;
  goalEndDate: string;
  useMode: 'study' | 'work';
};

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
  const name = username.trim().replace(/^@+/, '').trim();
  const goalValid = (!goalName.trim() && !goalDate) || (!!goalName.trim() && !!goalDate);
  useEffect(() => {
    content.current?.scrollTo({ top: 0 });
    content.current?.querySelector<HTMLElement>('input,h1,h2')?.focus({ preventScroll: true });
  }, [step]);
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
        goalEndDate: goalDate ? goalEnd : '',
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
        <span>archive</span>
        <small>v{__APP_VERSION__.split('.')[1]}</small>
      </header>
      <div className="welcome-layout">
        <aside className="welcome-sidebar">
          <div className="welcome-mark" />
          <h1>
            나의 시간을
            <br />
            쌓아가는 공간.
          </h1>
          <p>
            이름을 정하고,
            <br />
            나에게 맞는 작업공간을 준비해요.
          </p>
          <ol aria-label="첫 실행 설정 단계">
            {steps.map((title, index) => (
              <li
                key={title}
                className={index === step ? 'current' : index < step ? 'finished' : ''}
                aria-current={index === step ? 'step' : undefined}
              >
                <span>
                  {index < step ? <Check size={12} /> : String(index + 1).padStart(2, '0')}
                </span>
                {title}
              </li>
            ))}
          </ol>
          <small>
            설정과 사용 안내는
            <br />
            시작한 뒤에도 다시 열 수 있어요.
          </small>
        </aside>
        <form className="welcome-form" onSubmit={(event) => void next(event)}>
          <main className="welcome-content" ref={content}>
            <p className="welcome-step">
              GET STARTED · {String(step + 1).padStart(2, '0')} /{' '}
              {String(steps.length).padStart(2, '0')}
            </p>
            {step === 0 ? (
              <section className="welcome-fields">
                <h1 tabIndex={-1}>사용자 명을 입력해주세요</h1>
                <p>
                  작업공간 상단에 표시할 이름이에요.
                  <br />
                  언제든 이름을 눌러 바꿀 수 있어요.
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
                <div className="welcome-name-preview" aria-live="polite">
                  @{name || 'yourname'}
                </div>
              </section>
            ) : step === 1 ? (
              <section className="welcome-fields">
                <h1 tabIndex={-1}>어떤 용도로 쓰시나요?</h1>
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
                    <GraduationCap size={20} />
                    <strong>공부</strong>
                    <span>과목과 시험 준비. 분량과 회독을 함께 기록해요.</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={useMode === 'work'}
                    onClick={() => setUseMode('work')}
                  >
                    <BriefcaseBusiness size={20} />
                    <strong>업무</strong>
                    <span>일과 프로젝트. 마감과 중요도 순으로 정리해요.</span>
                  </button>
                </div>
              </section>
            ) : step === 2 ? (
              <section className="welcome-fields">
                <h1 tabIndex={-1}>원하시는 목표가 있나요?</h1>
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
                <div className="field">
                  <span>
                    목표 날짜 <small>선택 · 며칠에 걸친 목표는 끝나는 날도</small>
                  </span>
                  <PeriodField
                    label="목표 날짜"
                    period={{ start: goalDate, end: goalEnd }}
                    primary="start"
                    names={{ start: '목표일', end: '끝나는 날' }}
                    onChange={(period) => {
                      setGoalDate(period.start);
                      setGoalEnd(period.end);
                    }}
                  />
                </div>
                {goalName.trim() && goalDate && (
                  <div className="goal-preview">
                    <strong>{goalName.trim()}</strong>
                    <b>{goalCountdown(goalDate, dayKey(new Date()), goalEnd)}</b>
                  </div>
                )}
                {!goalValid && (
                  <p className="form-hint">
                    목표명과 날짜를 함께 입력하거나, 나중에 설정해 주세요.
                  </p>
                )}
              </section>
            ) : step === 3 && calendar ? (
              <section className="welcome-fields">
                <h1 tabIndex={-1}>
                  {calendar === 'apple' ? 'Apple 캘린더를' : 'Google 캘린더를'} 연결할까요?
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
          </main>
          <footer className="welcome-footer">
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
            <div>
              {step > 0 && (
                <button
                  type="button"
                  className="welcome-back"
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    setStep(step - 1);
                  }}
                >
                  <ChevronLeft size={15} />
                  이전
                </button>
              )}
              {step === 2 && (
                <button
                  type="button"
                  className="welcome-skip"
                  onClick={() => {
                    setGoalName('');
                    setGoalDate('');
                    setGoalEnd('');
                    setStep(3);
                  }}
                >
                  나중에 설정
                </button>
              )}
              {step === 3 && calendar && !calendarConnected && (
                <button
                  type="button"
                  className="welcome-skip"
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
                {step === steps.length - 1 ? '내 작업공간 열기' : '다음'}
                <ArrowRight size={15} />
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
