import { useEffect, useState, type ReactNode } from 'react';
import type { SettingsPage, Snapshot, StudyPreferences } from './types';
import { isMac } from './platform';
import { errors } from './utils';
import { playSound } from './sound';
import './features.css';
import { isWeb } from './phone';
import { Choice as ListChoice } from './PhoneField';
import { PointPicker, tryPoint } from './Point';

const api = window.focusdesk;
type Patch = Partial<StudyPreferences>;

// A preset only fills in the options below it; every one of them can still be changed afterwards.
const PRESETS: {
  id: 'pomodoro' | 'quota' | 'free';
  name: string;
  description: string;
  values: Patch;
}[] = [
  {
    id: 'pomodoro',
    name: '뽀모도로형',
    description: '25분 집중, 5분 휴식을 반복해요. 4번마다 길게 쉬어요.',
    values: {
      defaultMode: 'pomo',
      defaultMinutes: 25,
      overtime: false,
      breakMode: 'fixed',
      breakMinutes: 5,
      longBreakMinutes: 15,
      longBreakEvery: 4,
      autoStartBreak: true,
      autoStartNext: false,
      freeCapMinutes: 0,
      dailyGoalType: 'sessions',
      dailyGoalTarget: 8,
      dailyGoalMin: 1,
    },
  },
  {
    id: 'quota',
    name: '할당량형',
    description: '시간표 없이 오늘 끝낼 업무를 큐에 담아 하나씩 끝내요.',
    values: {
      defaultMode: 'free',
      overtime: true,
      breakMode: 'ratio',
      breakRatio: 5,
      autoStartBreak: false,
      autoStartNext: false,
      freeCapMinutes: 120,
      dailyGoalType: 'tasks',
      dailyGoalTarget: 4,
      dailyGoalMin: 1,
    },
  },
  {
    id: 'free',
    name: '자유 기록형',
    description: '제한 없이 재고, 하루에 쌓인 시간만 봐요.',
    values: {
      defaultMode: 'free',
      overtime: true,
      breakMode: 'off',
      freeCapMinutes: 0,
      dailyGoalType: 'time',
      dailyGoalTarget: 180,
      dailyGoalMin: 0,
    },
  },
];
// Choosing a mode sets the defaults that differ between the two; each can still be changed.
export function modeDefaults(mode: 'study' | 'work'): Patch {
  return mode === 'work'
    ? { useMode: 'work', taskSort: 'due', queueSort: 'priority' }
    : { useMode: 'study', taskSort: 'recent', queueSort: 'added' };
}
const THEMES: [StudyPreferences['theme'], string][] = [
  ['system', '시스템 설정'],
  ['light', '밝게'],
  ['dark', '어둡게'],
];
const GOAL_UNITS = { none: '', time: '분', sessions: '세션', tasks: '개' };

/** One part of the settings: its name, how it stands in a word, and its rows. */
export function Section({
  page,
  title,
  label,
  status,
  tone,
  className = '',
  children,
}: {
  page: SettingsPage;
  title: string;
  label?: string;
  status?: string;
  tone?: 'ok' | 'bad';
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`settings-section ${className}`} data-settings={page} aria-label={label}>
      <div className="settings-title">
        <h3>{title}</h3>
        {status && <span className={`status-pill ${tone || ''}`}>{status}</span>}
      </div>
      {children}
    </section>
  );
}
export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="setting-row study-toggle">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}
export function Choice<T extends string | number>({
  label,
  hint,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: [T, string][];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <label className="setting-row study-field">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <ListChoice
        title={label}
        value={String(value)}
        disabled={disabled}
        onChange={(next) => onChange(options.find(([option]) => String(option) === next)![0])}
        options={options.map(([option, text]) => ({ value: String(option), label: text }))}
      />
    </label>
  );
}
// Typing is local; the value is saved when the field loses focus and is inside the allowed range.
function NumberSetting({
  label,
  hint,
  value,
  min,
  max,
  unit,
  onCommit,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const next = Number(text);
    if (/^\d+$/.test(text) && next >= min && next <= max) {
      if (next !== value) onCommit(next);
    } else setText(String(value));
  };
  return (
    <label className="setting-row study-field">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <div className="study-number">
        <input
          aria-label={label}
          inputMode="numeric"
          value={text}
          onChange={(event) => setText(event.target.value.replace(/\D/g, '').slice(0, 4))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        <em>{unit}</em>
      </div>
    </label>
  );
}

export default function StudySettings({
  data,
  onError,
}: {
  data: Snapshot;
  onError: (message: string) => void;
}) {
  const settings = data.settings,
    work = settings.useMode === 'work';
  const update = (patch: Patch) => {
    void api.command('settings:update', patch).catch((error) => onError(errors(error)));
  };
  // Closed in the middle of a drag, the colour goes back to the saved one.
  useEffect(() => () => tryPoint(null), []);
  // Number fields are keyed by their saved value so a preset or another window refreshes what is typed.
  const number = (
    key: keyof StudyPreferences,
    label: string,
    min: number,
    max: number,
    unit: string,
    hint?: string,
  ) => (
    <NumberSetting
      key={`${key}:${settings[key]}`}
      label={label}
      hint={hint}
      value={settings[key] as number}
      min={min}
      max={max}
      unit={unit}
      onCommit={(value) => update({ [key]: value })}
    />
  );
  const keys = (shortcut: string) => shortcut.replace('CommandOrControl', 'Ctrl');
  return (
    <>
      <Section page="screen" title="화면" label="화면">
        {/* A phone follows its own setting. */}
        {!isWeb && (
          <div className="setting-row">
            <span>
              테마
              <small>시스템 설정을 고르면 컴퓨터의 밝은 모드와 어두운 모드를 따라가요.</small>
            </span>
            <div className="segmented" role="group" aria-label="테마">
              {THEMES.map(([value, name]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={settings.theme === value}
                  onClick={() => update({ theme: value })}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="setting-row point-row">
          <span>
            강조색
            <small>
              {isWeb
                ? '타이머와 지금 표시에 쓰는 색이에요.'
                : '워크스페이스마다 따로 정할 수 있어요.'}
            </small>
          </span>
          <PointPicker
            value={settings.pointColor}
            onChange={(pointColor) => {
              // The picker shows it already; it is let go of once it is saved, or could not be.
              if (pointColor === settings.pointColor) return tryPoint(null);
              api.command('settings:update', { pointColor }).catch((error) => {
                tryPoint(null);
                onError(errors(error));
              });
            }}
          />
        </div>
      </Section>

      <Section
        page="study"
        title={work ? '작업 방식' : '공부 방식'}
        label={work ? '작업 방식' : '공부 방식'}
      >
        <div className="setting-row">
          <span>
            사용 방식
            <small>
              {work ? '업무: 마감과 중요도 순으로 정리해요.' : '공부: 분량과 회독을 함께 기록해요.'}
            </small>
          </span>
          <div className="segmented" role="group" aria-label="사용 방식">
            <button
              type="button"
              aria-pressed={!work}
              onClick={() => update(modeDefaults('study'))}
            >
              공부
            </button>
            <button type="button" aria-pressed={work} onClick={() => update(modeDefaults('work'))}>
              업무
            </button>
          </div>
        </div>
        <p className="settings-description">
          하나를 고르면 아래 옵션이 한 번에 맞춰져요. 고른 뒤에도 하나씩 바꿀 수 있어요.
        </p>
        <div className="study-presets" role="group" aria-label="방식 프리셋">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={settings.studyStyle === preset.id}
              onClick={() => update({ ...preset.values, studyStyle: preset.id })}
            >
              <strong>{preset.name}</strong>
              <span>{preset.description}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section page="timer" title="타이머">
        <Choice
          label="기본 측정 방식"
          value={settings.defaultMode}
          options={[
            ['pomo', '뽀모도로'],
            ['free', '자율 측정'],
          ]}
          onChange={(value) => update({ defaultMode: value })}
        />
        {number('defaultMinutes', '기본 뽀모도로 길이', 1, 240, '분')}
        {number('freeCapMinutes', '자율 측정 상한 알림 (0은 끔)', 0, 600, '분')}
        <Choice
          label="시계 표시"
          value={settings.clockDisplay}
          options={[
            ['default', '기본 (뽀모도로는 남은 시간)'],
            ['elapsed', '항상 경과 시간'],
            ['hidden', '숫자 숨김'],
          ]}
          onChange={(value) => update({ clockDisplay: value })}
        />
        <Toggle
          label="뽀모도로가 끝나도 계속 측정"
          hint="목표 시간에 알림만 보내고, 직접 종료할 때까지 이어서 재요."
          checked={settings.overtime}
          onChange={(value) => update({ overtime: value })}
        />
      </Section>

      <Section page="rest" title="휴식">
        <Choice
          label="휴식 방식"
          value={settings.breakMode}
          options={[
            ['off', '휴식 타이머 안 씀'],
            ['fixed', '정해진 시간'],
            ['ratio', '집중한 만큼'],
          ]}
          onChange={(value) => update({ breakMode: value })}
        />
        {settings.breakMode === 'fixed' && (
          <>
            {number('breakMinutes', '휴식 길이', 1, 60, '분')}
            {number('longBreakMinutes', '긴 휴식 길이', 1, 90, '분')}
            {number('longBreakEvery', '긴 휴식 주기', 2, 12, '번마다')}
          </>
        )}
        {settings.breakMode === 'ratio' &&
          number('breakRatio', '집중 몇 분에 1분 휴식', 2, 10, '분')}
        {settings.breakMode !== 'off' && (
          <>
            <Toggle
              label="세션이 끝나면 휴식 자동 시작"
              checked={settings.autoStartBreak}
              onChange={(value) => update({ autoStartBreak: value })}
            />
            <Toggle
              label="휴식이 끝나면 같은 업무 자동 재개"
              checked={settings.autoStartNext}
              onChange={(value) => update({ autoStartNext: value })}
            />
          </>
        )}
      </Section>

      <Section page="sound" title="알림음 · 기록">
        <Choice
          label="소리"
          value={settings.sound}
          options={[
            ['system', '시스템 알림음'],
            ['chime', '차임'],
            ['bell', '벨'],
            ['soft', '부드럽게'],
            ['none', '무음'],
          ]}
          onChange={(value) => {
            update({ sound: value });
            playSound(value, settings.soundVolume);
          }}
        />
        {settings.sound !== 'system' && settings.sound !== 'none' && (
          <label className="setting-row study-field">
            <span>음량</span>
            <input
              aria-label="음량"
              type="range"
              min={0}
              max={100}
              step={10}
              value={settings.soundVolume}
              onChange={(event) => {
                const value = Number(event.target.value);
                update({ soundVolume: value });
                playSound(settings.sound, value);
              }}
            />
          </label>
        )}
        {/* A phone has no keyboard or mouse to watch. */}
        {!isWeb &&
          number(
            'idleMinutes',
            '자리 비움 자동 일시정지 (0은 끔)',
            0,
            60,
            '분',
            '키보드와 마우스 입력이 없을 때 멈추고 그 시간을 기록에서 빼요. 책으로 공부할 때는 꺼 두세요.',
          )}
        <Choice
          label="하루 시작 시각"
          hint="하루 시작 시각 전의 기록은 전날로 집계돼요."
          value={settings.dayStartHour}
          options={Array.from(
            { length: 13 },
            (_, hour) => [hour, hour === 0 ? '자정 (0시)' : `오전 ${hour}시`] as [number, string],
          )}
          onChange={(value) => update({ dayStartHour: value })}
        />
        <p className="settings-description">
          {isWeb
            ? '화면을 끄거나 다른 앱으로 가도 측정은 시계대로 이어져요.'
            : `${isMac ? 'Mac이 잠들면' : 'PC가 절전 모드에 들어가면'} 측정은 자동 일시정지돼요. 앱 재시작 시 마지막 기록 지점에서 복구돼요.`}
        </p>
      </Section>

      <Section page="goal" title="하루 목표">
        <Choice
          label="목표 기준"
          value={settings.dailyGoalType}
          options={[
            ['none', '목표 없음'],
            ['time', '집중 시간'],
            ['sessions', '세션 수'],
            ['tasks', '완료한 업무 수'],
          ]}
          onChange={(value) =>
            update({
              dailyGoalType: value,
              dailyGoalTarget: value === 'time' ? 180 : value === 'sessions' ? 8 : 4,
              dailyGoalMin: value === 'time' ? 0 : 1,
            })
          }
        />
        {settings.dailyGoalType !== 'none' && (
          <>
            {number('dailyGoalTarget', '목표', 1, 1440, GOAL_UNITS[settings.dailyGoalType])}
            {number(
              'dailyGoalMin',
              '최소선 (0은 없음)',
              0,
              1440,
              GOAL_UNITS[settings.dailyGoalType],
            )}
          </>
        )}
        <Toggle
          label="못 끝낸 큐 업무를 다음 날로 넘기기"
          hint="‘여유되면’ 업무는 넘기지 않아요. 끄면 그날 큐는 그날로 끝나요."
          checked={settings.queueCarryOver}
          onChange={(value) => update({ queueCarryOver: value })}
        />
      </Section>

      <Section page="desktop" title="데스크톱">
        <Toggle
          label="데스크톱 알림"
          hint="집중 완료 · 오늘 마감 · 지난 마감"
          checked={settings.notifications}
          onChange={(value) =>
            void api
              .command('settings:update', { notifications: value })
              .catch((error) => onError(errors(error)))
          }
        />
        <Toggle
          label="전역 단축키"
          hint={`일시정지·계속 ${keys(data.shortcuts.toggle)} · 종료 ${keys(data.shortcuts.stop)} · 미니 타이머 ${keys(data.shortcuts.widget)}`}
          checked={settings.shortcuts}
          onChange={(value) => update({ shortcuts: value })}
        />
        <Toggle
          label="로그인할 때 자동 실행"
          hint="창 없이 트레이에서 시작해요."
          checked={settings.openAtLogin}
          onChange={(value) => update({ openAtLogin: value })}
        />
        <div className="setting-row">
          <span>
            미니 타이머 크기
            <small>
              가장자리나 모서리를 끌거나 Ctrl을 누른 채 휠을 돌리면 모양은 그대로 크기만 바뀌어요.
            </small>
          </span>
          <button
            type="button"
            className="secondary"
            onClick={() => void api.command('widget:reset-size')}
          >
            기본 크기로 되돌리기
          </button>
        </div>
      </Section>
    </>
  );
}
