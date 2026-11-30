import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BriefcaseBusiness,
  Check,
  ChevronLeft,
  GraduationCap,
  LoaderCircle,
} from 'lucide-react';
import type { Preferences } from './types';
import { errors, dayKey, goalCountdown } from './utils';
import { GuidePage, guidePages } from './UsageGuide';
import './onboarding.css';

export type WelcomeProfile = {
  username: string;
  goalName: string;
  goalDate: string;
  useMode: 'study' | 'work';
};
const steps = [
  '사용자 이름',
  '사용 방식',
  '나의 목표',
  '프로젝트 만들기',
  '집중 시간 측정',
  guidePages[2].short,
];

export default function Onboarding({
  preferences,
  onFinish,
}: {
  preferences: Preferences;
  onFinish: (profile: WelcomeProfile) => Promise<void>;
}) {
  const [step, setStep] = useState(0),
    [username, setUsername] = useState(preferences.username || ''),
    [goalName, setGoalName] = useState(preferences.goalName || ''),
    [goalDate, setGoalDate] = useState(preferences.goalDate || ''),
    [useMode, setUseMode] = useState<'' | 'study' | 'work'>(preferences.useMode);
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
      await onFinish({ username: name, goalName: goalName.trim(), goalDate, useMode });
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
        <small>v5</small>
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
                <label className="field">
                  <span>
                    목표 날짜 <small>선택</small>
                  </span>
                  <input
                    type="date"
                    required={!!goalName.trim()}
                    value={goalDate}
                    onChange={(event) => setGoalDate(event.target.value)}
                  />
                </label>
                {goalName.trim() && goalDate && (
                  <div className="goal-preview">
                    <strong>{goalName.trim()}</strong>
                    <b>{goalCountdown(goalDate, dayKey(new Date()))}</b>
                  </div>
                )}
                {!goalValid && (
                  <p className="form-hint">
                    목표명과 날짜를 함께 입력하거나, 나중에 설정해 주세요.
                  </p>
                )}
              </section>
            ) : (
              <GuidePage index={step - 3} />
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
                    setStep(3);
                  }}
                >
                  나중에 설정
                </button>
              )}
              <button
                className="primary"
                disabled={busy || !name || (step === 1 && !useMode) || (step === 2 && !goalValid)}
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
