import { useRef, useState, type FormEvent } from 'react';
import { CalendarDays, ListChecks, LoaderCircle } from 'lucide-react';
import type { Snapshot } from './types';
import { dayKey, duration, errors, fromDay, recordDay } from './utils';
import { usePhone } from './phone';
import { ChoiceRow, DateRow, Segments, StartWheel } from './PhoneField';

export type PlanInput = { taskId: string; startAt: number; endAt: number; google: boolean };
const pad = (value: number) => String(value).padStart(2, '0');
const timeText = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const LENGTHS = [
  [30, '30분'],
  [45, '45분'],
  [60, '1시간'],
  [90, '1시간 30분'],
  [120, '2시간'],
  [180, '3시간'],
] as const;
// The same lengths, short enough to stand side by side on a phone.
const SHORT: Record<number, string> = { 90: '1.5시간' };

/** Reserves a block of time for a task. A plan is an intention; it never counts as focus time. */
export default function PlanForm({
  data,
  day,
  taskId,
  close,
  onSave,
}: {
  data: Snapshot;
  day: string;
  taskId?: string;
  close: () => void;
  onSave: (input: PlanInput) => Promise<void>;
}) {
  const projects = data.projects.filter((project) => !project.archived);
  // With Google Calendar connected the plan can be copied into it, as the settings choose by default.
  const googleOn = !!data.settings.googleEnabled && data.google.connected;
  const [google, setGoogle] = useState(data.settings.googlePlans);
  const open = data.tasks.filter(
    (task) =>
      !task.archived &&
      !task.completed &&
      projects.some((project) => project.id === task.projectId),
  );
  // Today starts at the next half hour; any other day at 9:00.
  const [first] = useState(() =>
    day === recordDay(Date.now())
      ? Math.ceil((Date.now() + 60000) / 1800000) * 1800000
      : fromDay(day).getTime() + 9 * 3600000,
  );
  const [selected, setSelected] = useState(
    open.find((task) => task.id === taskId)?.id || open[0]?.id || '',
  );
  const [date, setDate] = useState(dayKey(new Date(first))),
    [start, setStart] = useState(timeText(first)),
    [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const saving = useRef(false);
  const startAt = new Date(`${date}T${start}`).getTime(),
    endAt = startAt + minutes * 60000;
  const valid = Number.isFinite(startAt) && !!selected;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving.current || !valid) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave({ taskId: selected, startAt, endAt, google: googleOn && google });
    } catch (error) {
      setError(errors(error));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const phone = usePhone();
  const fields = phone ? (
    <>
      <div className="field-rows">
        <ChoiceRow
          label="업무"
          title="계획할 업무"
          icon={<ListChecks size={20} />}
          required
          disabled={busy || !open.length}
          empty="진행 중인 업무 없음"
          value={selected}
          onChange={setSelected}
          options={projects.flatMap((project) =>
            open
              .filter((task) => task.projectId === project.id)
              .map((task) => ({
                value: task.id,
                label: task.title,
                group: project.isInbox ? '미분류' : project.name,
                color: project.color,
              })),
          )}
        />
        <DateRow
          label="날짜"
          title="계획 날짜"
          icon={<CalendarDays size={20} />}
          required
          disabled={busy}
          value={date}
          onChange={setDate}
        />
      </div>
      <h3 className="field-title">시작</h3>
      <div className="field-card">
        <StartWheel label="시작 시각" value={start} minutes={minutes} onChange={setStart} />
      </div>
      <h3 className="field-title">길이</h3>
      <Segments
        label="계획 길이"
        disabled={busy}
        value={String(minutes)}
        onChange={(value) => setMinutes(Number(value))}
        options={LENGTHS.map(([value, label]) => ({
          value: String(value),
          label: SHORT[value] || label,
        }))}
      />
    </>
  ) : null;
  return (
    <form className="manual-session-form" onSubmit={(event) => void submit(event)}>
      {fields}
      {!phone && (
        <>
          <label className="field">
            <span>업무</span>
            <select
              aria-label="계획할 업무"
              required
              value={selected}
              disabled={busy || !open.length}
              onChange={(event) => setSelected(event.target.value)}
            >
              {!open.length && <option value="">진행 중인 업무 없음</option>}
              {projects.map((project) => {
                const tasks = open.filter((task) => task.projectId === project.id);
                return tasks.length ? (
                  <optgroup key={project.id} label={project.isInbox ? '미분류' : project.name}>
                    {tasks.map((task) => (
                      <option key={task.id} value={task.id}>
                        {task.title}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </label>
          <div className="form-grid plan-time-fields">
            <label className="field">
              <span>날짜</span>
              <input
                type="date"
                aria-label="계획 날짜"
                required
                value={date}
                disabled={busy}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label className="field">
              <span>시작</span>
              <input
                type="time"
                aria-label="시작 시각"
                required
                value={start}
                disabled={busy}
                onChange={(event) => setStart(event.target.value)}
              />
            </label>
            <label className="field">
              <span>길이</span>
              <select
                aria-label="계획 길이"
                value={minutes}
                disabled={busy}
                onChange={(event) => setMinutes(Number(event.target.value))}
              >
                {LENGTHS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="field manual-session-duration" aria-live="polite">
              <span>계획한 시간</span>
              <strong>
                {Number.isFinite(startAt)
                  ? `${timeText(startAt)} – ${timeText(endAt)} · ${duration(minutes * 60)}`
                  : '—'}
              </strong>
            </div>
          </div>
        </>
      )}
      {googleOn && (
        <label className="completed-visibility">
          <input
            type="checkbox"
            aria-label="Google 캘린더에도 넣기"
            checked={google}
            disabled={busy}
            onChange={(event) => setGoogle(event.target.checked)}
          />
          Google 캘린더에도 넣기
        </label>
      )}
      <p className="form-hint">
        계획은 하루 시간표에 옅은 색으로 표시되고, 시작 시각에 알려 드려요. 집중 기록에는 들어가지
        않아요.
      </p>
      {!open.length && <p className="field-error">진행 중인 업무를 먼저 추가해 주세요.</p>}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary" disabled={busy} onClick={close}>
          취소
        </button>
        <button className="primary" disabled={busy || !valid}>
          {busy && <LoaderCircle className="spin" size={15} />}
          계획 저장
        </button>
      </div>
    </form>
  );
}
