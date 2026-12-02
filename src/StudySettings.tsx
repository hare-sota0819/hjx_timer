import { useState } from 'react';
import type { Snapshot, StudyPreferences, WidgetAccent } from './types';
import { errors } from './utils';
import { playSound } from './sound';
import { isMac } from './platform';
import { Segmented } from './ui';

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
    description: '25분 집중, 5분 휴식을 반복해요. 끝나면 다음 업무를 제안해요.',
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
    },
  },
  {
    id: 'quota',
    name: '할당량형',
    description: '오늘 큐에 담은 업무를 하나씩 끝내요. 끝나면 어디까지 했는지 물어요.',
    values: {
      defaultMode: 'free',
      overtime: true,
      breakMode: 'ratio',
      breakRatio: 5,
      autoStartBreak: false,
      autoStartNext: false,
      freeCapMinutes: 120,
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
    },
  },
];
// Choosing a mode sets the defaults that differ between the two; each can still be changed.
export function modeDefaults(mode: 'study' | 'work'): Patch {
  return mode === 'work'
    ? { useMode: 'work', taskSort: 'due' }
    : { useMode: 'study', taskSort: 'priority' };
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
    <label className="study-toggle">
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
const ACCENTS: [WidgetAccent, string][] = [
  ['mint', '민트'],
  ['red', '빨강'],
  ['blue', '파랑'],
  ['yellow', '노랑'],
  ['violet', '보라'],
  ['mono', '흑백'],
];
function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <label className="study-field">
      <span>{label}</span>
      <select
        aria-label={label}
        value={String(value)}
        onChange={(event) =>
          onChange(options.find(([option]) => String(option) === event.target.value)![0])
        }
      >
        {options.map(([option, text]) => (
          <option key={String(option)} value={String(option)}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
// Typing is local; the value is saved when the field loses focus and is inside the allowed range.
function NumberSetting({
  label,
  value,
  min,
  max,
  unit,
  onCommit,
}: {
  label: string;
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
    <label className="study-field">
      <span>{label}</span>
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

// Hours are typed, minutes are stored. Half hours are fine: "1.5".
function HoursSetting({
  label,
  minutes,
  max,
  onCommit,
}: {
  label: string;
  minutes: number;
  max: number;
  onCommit: (minutes: number) => void;
}) {
  const shown = String(Math.round((minutes / 60) * 100) / 100);
  const [text, setText] = useState(shown);
  const commit = () => {
    const next = Math.round(Number(text) * 60);
    if (/^\d{1,2}(\.\d{1,2})?$/.test(text) && next >= 0 && next <= max) {
      if (next !== minutes) onCommit(next);
      else setText(shown);
    } else setText(shown);
  };
  return (
    <label className="study-field">
      <span>{label}</span>
      <div className="study-number">
        <input
          aria-label={label}
          inputMode="decimal"
          value={text}
          onChange={(event) => setText(event.target.value.replace(/[^\d.]/g, '').slice(0, 5))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        <em>시간</em>
      </div>
    </label>
  );
}

const APPEARANCES: [StudyPreferences['appearance'], string][] = [
  ['light', '밝게'],
  ['dark', '어둡게'],
  ['system', '시스템 설정 따름'],
];

/** `main` is the page of choices most people make once; `detail` holds every other option. */
export default function StudySettings({
  data,
  onError,
  page,
}: {
  data: Snapshot;
  onError: (message: string) => void;
  page: 'main' | 'detail';
}) {
  const settings = data.settings,
    work = settings.useMode === 'work';
  const update = (patch: Patch & { notifications?: boolean }) => {
    void api.command('settings:update', patch).catch((error) => onError(errors(error)));
  };
  // Number fields are keyed by their saved value so a preset or another window refreshes what is typed.
  const number = (
    key: keyof StudyPreferences,
    label: string,
    min: number,
    max: number,
    unit: string,
  ) => (
    <NumberSetting
      key={`${key}:${settings[key]}`}
      label={label}
      value={settings[key] as number}
      min={min}
      max={max}
      unit={unit}
      onCommit={(value) => update({ [key]: value })}
    />
  );
  const goal = settings.dailyGoalType === 'time' ? settings.dailyGoalTarget : 0,
    floor = goal ? Math.min(goal, settings.dailyGoalMin) : 0;
  if (page === 'main')
    return (
      <section className="study-settings" aria-label={work ? '작업 방식' : '공부 방식'}>
        <h3>{work ? '작업 방식' : '공부 방식'}</h3>
        <p className="form-hint">
          프리셋을 고르면 타이머와 휴식 옵션이 한 번에 맞춰져요. 고른 뒤에도 ‘타이머와 휴식’에서
          하나씩 바꿀 수 있어요.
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
        <div className="study-grid goal-grid">
          <HoursSetting
            key={`goal:${goal}`}
            label="하루 목표"
            minutes={goal}
            max={1440}
            onCommit={(minutes) =>
              update(
                minutes
                  ? {
                      dailyGoalType: 'time',
                      dailyGoalTarget: minutes,
                      dailyGoalMin: Math.min(floor, minutes),
                    }
                  : { dailyGoalType: 'none' },
              )
            }
          />
          <HoursSetting
            key={`floor:${floor}`}
            label="최소선"
            minutes={floor}
            max={goal}
            onCommit={(minutes) => update({ dailyGoalMin: minutes })}
          />
          <div className="study-field">
            <span>용도</span>
            <Segmented
              label="사용 방식"
              value={work ? 'work' : 'study'}
              options={[
                ['study', '공부용'],
                ['work', '업무용'],
              ]}
              onChange={(value) => update(modeDefaults(value))}
            />
          </div>
        </div>
        <p className="form-hint">
          하루 목표를 0으로 두면 목표선 없이 누적 시간만 보여요. 최소선은 “이만큼만 해도 된 날”의
          기준이에요.{' '}
          {work
            ? '업무용은 분량·회독·막힘 칸을 숨겨요.'
            : '공부용은 분량·회독·막힘 칸을 함께 보여요.'}
        </p>
        <div className="setting-row">
          <span>
            세션 종료 · 마감 알림
            <small>
              집중 완료 · 오늘 마감 · 지난 마감을 {isMac ? 'Mac' : 'Windows'} 알림으로 알려요.
            </small>
          </span>
          <Segmented
            label="세션 종료 알림"
            value={settings.notifications ? 'on' : 'off'}
            options={[
              ['on', '켬'],
              ['off', '끔'],
            ]}
            onChange={(value) => update({ notifications: value === 'on' })}
          />
        </div>
        <h3>모양</h3>
        <div className="appearance-options" role="group" aria-label="모양">
          {APPEARANCES.map(([value, label]) => (
            <button
              type="button"
              key={value}
              className={`appearance-${value}`}
              aria-pressed={settings.appearance === value}
              onClick={() => update({ appearance: value })}
            >
              <span className="appearance-preview" aria-hidden="true">
                {value === 'system' ? (
                  <>
                    <i>18</i>
                    <i>42</i>
                  </>
                ) : (
                  <i>18:42</i>
                )}
              </span>
              <span>{label}</span>
            </button>
          ))}
        </div>
        <p className="form-hint">누르면 바로 적용돼요.</p>
      </section>
    );
  return (
    <section className="study-settings" aria-label="타이머와 휴식">
      <h3>타이머</h3>
      <div className="study-grid">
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
      </div>
      <Toggle
        label="뽀모도로가 끝나도 계속 측정"
        hint="목표 시간에 알림만 보내고, 직접 종료할 때까지 이어서 재요."
        checked={settings.overtime}
        onChange={(value) => update({ overtime: value })}
      />
      <h3>휴식</h3>
      <div className="study-grid">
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
      </div>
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
      <h3>알림음</h3>
      <div className="study-grid">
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
          <label className="study-field">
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
      </div>
      <h3>기록</h3>
      <div className="study-grid">
        {number('idleMinutes', '자리 비움 자동 일시정지 (0은 끔)', 0, 60, '분')}
        <Choice
          label="하루 시작 시각"
          value={settings.dayStartHour}
          options={Array.from(
            { length: 13 },
            (_, hour) => [hour, hour === 0 ? '자정 (0시)' : `오전 ${hour}시`] as [number, string],
          )}
          onChange={(value) => update({ dayStartHour: value })}
        />
      </div>
      <p className="form-hint">
        자리 비움은 키보드와 마우스 입력이 없을 때 멈추고 그 시간을 기록에서 빼요. 책으로 공부할
        때는 꺼 두세요. 하루 시작 시각 전의 기록은 전날로 집계돼요.
      </p>
      <Toggle
        label="못 끝낸 큐 업무를 다음 날로 넘기기"
        hint="‘여유되면’ 업무는 넘기지 않아요. 끄면 그날 큐는 그날로 끝나요."
        checked={settings.queueCarryOver}
        onChange={(value) => update({ queueCarryOver: value })}
      />
      <h3>데스크톱</h3>
      <Toggle
        label="전역 단축키"
        hint={`일시정지·계속 ${data.shortcuts.toggle.replace('CommandOrControl', 'Ctrl')} · 종료 ${data.shortcuts.stop.replace('CommandOrControl', 'Ctrl')} · 미니 타이머 ${data.shortcuts.widget.replace('CommandOrControl', 'Ctrl')}`}
        checked={settings.shortcuts}
        onChange={(value) => update({ shortcuts: value })}
      />
      <Toggle
        label="로그인할 때 자동 실행"
        hint="창 없이 트레이에서 시작해요."
        checked={settings.openAtLogin}
        onChange={(value) => update({ openAtLogin: value })}
      />
      <h3>미니 타이머</h3>
      <div className="study-grid">
        <Choice
          label="테마"
          value={settings.widgetTheme}
          options={[
            ['dark', '어둡게 (기본)'],
            ['light', '밝게'],
            ['app', '앱 모양 따라가기'],
          ]}
          onChange={(value) => update({ widgetTheme: value })}
        />
      </div>
      <div className="study-field">
        <span>강조색</span>
        <div className="accent-options" role="radiogroup" aria-label="미니 타이머 강조색">
          {ACCENTS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={settings.widgetAccent === value}
              aria-label={label}
              title={label}
              className={`accent-swatch ${value}`}
              onClick={() => update({ widgetAccent: value })}
            />
          ))}
        </div>
      </div>
      <div className="study-field">
        <span>크기와 모양</span>
        <p className="form-hint">
          창처럼 가장자리나 모서리를 끌어 크기와 모양을 바꿔요. 가로로 길면 한 줄로, 정사각형이나
          세로로 길면 테이프를 위에 크게 놓아요. Ctrl을 누른 채 휠을 돌리면 모양은 그대로 크기만
          바뀌어요.
        </p>
        <div>
          <button
            type="button"
            className="link"
            onClick={() => void window.focusdesk.command('widget:reset-size')}
          >
            기본 크기로 되돌리기
          </button>
        </div>
      </div>
    </section>
  );
}
