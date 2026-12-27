import { useRef, useState, type FormEvent } from 'react';
import { Clock, Flag, Folder, Hourglass, ListChecks, LoaderCircle } from 'lucide-react';
import type { Session, Snapshot } from './types';
import { dayKey, duration, errors, recordDay } from './utils';
import { usePhone } from './phone';
import { ChoiceRow, DateTimeRow } from './PhoneField';

type SessionInput = { taskId: string; startedAt: number; endedAt: number };
function localDateTime(date: Date) {
  return `${dayKey(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// With `session`, the form corrects that record's start and end instead of adding a new one.
export default function SessionForm({
  data,
  day,
  taskId,
  session,
  close,
  onSave,
}: {
  data: Snapshot;
  day: string;
  taskId?: string;
  session?: Session;
  close: () => void;
  onSave: (input: SessionInput) => Promise<void>;
}) {
  const initialTask =
    data.tasks.find((task) => task.id === (session?.taskId || taskId)) ||
    data.tasks.find(
      (task) =>
        !task.archived &&
        !task.completed &&
        data.projects.some((project) => project.id === task.projectId && !project.archived),
    ) ||
    data.tasks[0];
  const [projectId, setProjectId] = useState(initialTask?.projectId || data.projects[0]?.id || '');
  const [selectedTaskId, setSelectedTaskId] = useState(initialTask?.id || '');
  const [initialEnd] = useState(() =>
    session
      ? new Date(session.endedAt)
      : day === recordDay(Date.now())
        ? new Date(Math.floor(Date.now() / 60000) * 60000)
        : new Date(`${day}T09:30`),
  );
  const [initialStart] = useState(() =>
    localDateTime(new Date(session ? session.startedAt : initialEnd.getTime() - 30 * 60000)),
  );
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(() => localDateTime(initialEnd));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const saving = useRef(false);
  // The fields hold minutes; an untouched field keeps the record's exact second so it cannot drift into a neighbour.
  const startedAt =
      session && start === initialStart ? session.startedAt : new Date(start).getTime(),
    endedAt =
      session && end === localDateTime(initialEnd) ? session.endedAt : new Date(end).getTime();
  const validDates =
    Number.isFinite(startedAt) &&
    Number.isFinite(endedAt) &&
    localDateTime(new Date(startedAt)) === start &&
    localDateTime(new Date(endedAt)) === end;
  const validation = !validDates
    ? '시작과 종료 일시를 입력해 주세요.'
    : endedAt <= startedAt
      ? '종료 일시는 시작보다 뒤여야 해요.'
      : endedAt > Date.now()
        ? '아직 지나지 않은 시간은 기록할 수 없어요.'
        : '';
  const hasTask = data.tasks.some(
    (task) => task.id === selectedTaskId && task.projectId === projectId,
  );
  function changeProject(id: string) {
    setProjectId(id);
    const tasks = data.tasks.filter((task) => task.projectId === id);
    setSelectedTaskId(
      (tasks.find((task) => !task.completed && !task.archived) || tasks[0])?.id || '',
    );
    setError('');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving.current || validation || !hasTask) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave({ taskId: selectedTaskId, startedAt, endedAt });
    } catch (error) {
      setError(errors(error));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const phone = usePhone();
  const fields = phone ? (
    <div className="field-rows">
      <ChoiceRow
        label="프로젝트"
        title="프로젝트"
        icon={<Folder size={20} />}
        required
        disabled={busy || !!session}
        empty="프로젝트 없음"
        value={projectId}
        onChange={changeProject}
        options={data.projects.map((project) => ({
          value: project.id,
          label: project.isInbox ? '미분류' : project.name,
          color: project.color,
          note: project.archived ? '보관됨' : '',
        }))}
      />
      <ChoiceRow
        label="업무"
        title="업무"
        icon={<ListChecks size={20} />}
        required
        disabled={busy || !!session || !data.tasks.some((task) => task.projectId === projectId)}
        empty="업무 없음"
        value={selectedTaskId}
        onChange={(value) => {
          setSelectedTaskId(value);
          setError('');
        }}
        options={data.tasks
          .filter((task) => task.projectId === projectId)
          .map((task) => ({
            value: task.id,
            label: task.title,
            note: task.archived ? '보관됨' : task.completed ? '완료' : '',
          }))}
      />
      <DateTimeRow
        label="시작"
        title="시작 일시"
        icon={<Clock size={20} />}
        required
        disabled={busy}
        max={localDateTime(new Date())}
        value={start}
        onChange={(value) => {
          setStart(value);
          setError('');
        }}
      />
      <DateTimeRow
        label="종료"
        title="종료 일시"
        icon={<Flag size={20} />}
        required
        disabled={busy}
        max={localDateTime(new Date())}
        value={end}
        onChange={(value) => {
          setEnd(value);
          setError('');
        }}
      />
      <div className="field manual-session-duration" aria-live="polite">
        <span>
          <i className="field-row-icon" aria-hidden="true">
            <Hourglass size={20} />
          </i>
          집중 시간
        </span>
        <strong>
          {validDates && endedAt > startedAt ? duration((endedAt - startedAt) / 1000) : '—'}
        </strong>
      </div>
    </div>
  ) : null;
  return (
    <form className="manual-session-form" onSubmit={(event) => void submit(event)}>
      {fields}
      {!phone && (
        <>
          <label className="field">
            <span>프로젝트</span>
            <select
              aria-label="프로젝트"
              required
              value={projectId}
              disabled={busy || !!session}
              onChange={(event) => changeProject(event.target.value)}
            >
              {!data.projects.length && <option value="">프로젝트 없음</option>}
              {data.projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.isInbox ? '미분류' : project.name}
                  {project.archived ? ' · 보관됨' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>업무</span>
            <select
              aria-label="업무"
              required
              value={selectedTaskId}
              disabled={
                busy || !!session || !data.tasks.some((task) => task.projectId === projectId)
              }
              onChange={(event) => {
                setSelectedTaskId(event.target.value);
                setError('');
              }}
            >
              {!data.tasks.some((task) => task.projectId === projectId) && (
                <option value="">업무 없음</option>
              )}
              {data.tasks
                .filter((task) => task.projectId === projectId)
                .map((task) => (
                  <option key={task.id} value={task.id}>
                    {task.title}
                    {task.archived ? ' · 보관됨' : task.completed ? ' · 완료' : ''}
                  </option>
                ))}
            </select>
          </label>
          <div className="form-grid">
            <label className="field">
              <span>시작 일시</span>
              <input
                type="datetime-local"
                required
                min="1970-01-01T00:00"
                max={localDateTime(new Date())}
                value={start}
                disabled={busy}
                onChange={(event) => {
                  setStart(event.target.value);
                  setError('');
                }}
              />
            </label>
            <label className="field">
              <span>종료 일시</span>
              <input
                type="datetime-local"
                required
                min="1970-01-01T00:00"
                max={localDateTime(new Date())}
                value={end}
                disabled={busy}
                onChange={(event) => {
                  setEnd(event.target.value);
                  setError('');
                }}
              />
            </label>
          </div>
          <div className="field manual-session-duration" aria-live="polite">
            <span>집중 시간</span>
            <strong>
              {validDates && endedAt > startedAt ? duration((endedAt - startedAt) / 1000) : '—'}
            </strong>
          </div>
        </>
      )}
      <p className="form-hint">
        {session
          ? '끄는 걸 잊었거나 늦게 켠 기록의 시작·종료 시각을 고쳐 주세요. 고친 기록은 일시정지 구간 없이 한 구간으로 저장돼요.'
          : '타이머를 켜지 못했던 시간을 기록해 주세요. 자정을 넘긴 기록은 날짜별로 나눠 집계돼요.'}
      </p>
      {!hasTask && <p className="field-error">이 프로젝트에 업무를 먼저 추가해 주세요.</p>}
      {(error || validation) && (
        <p className="field-error" role="alert">
          {error || validation}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary" disabled={busy} onClick={close}>
          취소
        </button>
        <button className="primary" disabled={busy || !!validation || !hasTask}>
          {busy && <LoaderCircle className="spin" size={15} />}기록 저장
        </button>
      </div>
    </form>
  );
}
