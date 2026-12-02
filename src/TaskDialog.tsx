import { type FormEvent, useState } from 'react';
import type { Snapshot, Task } from './types';
import { isMac } from './platform';
import { PeriodField } from './DateField';
import StepsEditor, { type StepDraft } from './StepsEditor';
import { useDraft } from './draft';
import { Modal, PRIORITIES, Segmented, UNITS } from './ui';
import { errors } from './utils';

export type TaskFields = {
  title: string;
  projectId: string;
  notes: string;
  tags: string[];
  dueDate: string;
  startDate: string;
  priority: number;
};
/** What is saved after the task itself: its amount, review count, stuck flag and steps. */
export type TaskProgress = {
  progressDone: number;
  progressTotal: number;
  progressUnit: string;
  reviewCount: number;
  stuck: boolean;
  /** The whole list as written. A step that keeps its id keeps its tick. */
  steps: { id?: string; title: string }[];
};
type Form = {
  title: string;
  project: string;
  notes: string;
  tags: string;
  due: string;
  start: string;
  priority: number;
  done: string;
  total: string;
  unit: string;
  review: number;
  stuck: boolean;
  steps: StepDraft[];
};

export default function TaskDialog({
  task,
  projectId,
  data,
  close,
  notify,
  onSave,
  onArchive,
  busy,
}: {
  task?: Task;
  projectId?: string;
  data: Snapshot;
  close: () => void;
  notify: (message: string) => void;
  /** Resolves to whether the task was saved. */
  onSave: (fields: TaskFields, progress: TaskProgress) => Promise<boolean>;
  onArchive: () => Promise<void>;
  busy: boolean;
}) {
  const study = data.settings.useMode !== 'work';
  const draft = useDraft<Form>(task ? `task:${task.id}` : 'task:new', {
    title: task?.title || '',
    project:
      task?.projectId ||
      projectId ||
      data.projects.find((p) => !p.archived && !p.isInbox)?.id ||
      '',
    notes: task?.notes || '',
    tags: task?.tags.join(', ') || '',
    due: task?.dueDate || '',
    start: task?.startDate || '',
    priority: task?.priority ?? 1,
    done: String(task?.progressDone || ''),
    total: String(task?.progressTotal || ''),
    unit: task?.progressUnit || '',
    review: task?.reviewCount || 0,
    stuck: task?.stuck || false,
    // Steps already saved keep their id; the ones typed here get one when the task is saved.
    steps: (task?.steps || []).map(({ id, title, done }) => ({ id, title, done })),
  });
  const form = draft.value,
    set = draft.set;
  const [error, setError] = useState('');
  // Closing without saving keeps what was typed; the next time this window opens it is back.
  const leave = () => {
    if (draft.dirty) notify('쓰던 내용은 보관해 뒀어요. 다시 열면 이어서 쓸 수 있어요.');
    close();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const amount = Math.min(100000, Number(form.total) || 0);
    const saved = await onSave(
      {
        title: form.title,
        projectId: form.project,
        notes: form.notes,
        tags: form.tags
          .split(',')
          .map((t) => t.trim().replace(/^#/, ''))
          .filter(Boolean),
        dueDate: form.due,
        startDate: form.start,
        priority: form.priority,
      },
      {
        progressTotal: amount,
        progressDone: Math.min(amount || 100000, Number(form.done) || 0),
        progressUnit: form.unit,
        reviewCount: form.review,
        stuck: form.stuck,
        steps: form.steps
          .filter((step) => step.title.trim())
          .map(({ id, title }) => ({ id, title: title.trim() })),
      },
    );
    if (saved) draft.clear();
  };
  const digits = (field: 'done' | 'total') => (e: { target: { value: string } }) =>
    set({ [field]: e.target.value.replace(/\D/g, '').slice(0, 6) });
  // With steps, how far along the task is reads from the steps; an amount would say it twice.
  const stepped = form.steps.some((step) => step.title.trim());
  return (
    <Modal title={task ? '업무 수정' : '새로운 업무'} onClose={leave} guard={draft.dirty}>
      <form onSubmit={(e) => void submit(e)}>
        {draft.restored && (
          <p className="draft-note" role="status">
            저장하지 않고 닫았던 내용을 불러왔어요.
            <button type="button" className="link" onClick={draft.reset}>
              지우고 처음부터
            </button>
          </p>
        )}
        <label className="field">
          <span>업무 이름</span>
          <input
            required
            maxLength={500}
            placeholder="무엇에 집중할까요?"
            value={form.title}
            onChange={(e) => set({ title: e.target.value })}
            autoFocus
          />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>프로젝트</span>
            <select
              required
              value={form.project}
              onChange={(e) => set({ project: e.target.value })}
            >
              {data.projects
                .filter((p) => !p.archived && (!p.isInbox || p.id === task?.projectId))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.isInbox ? '미분류' : p.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="field">
            <span>중요도</span>
            <Segmented
              label="중요도"
              className="priority-toggle"
              value={form.priority}
              options={PRIORITIES}
              onChange={(priority) => set({ priority })}
            />
          </div>
        </div>
        <div className="form-grid">
          <div className="field">
            <span>
              기간{' '}
              <small>
                {task?.needsDate ? '불러온 업무예요 · 날짜를 정해 주세요' : '마감일만 정해도 돼요'}
              </small>
            </span>
            <PeriodField
              label="기간"
              placeholder="정하지 않음"
              period={{ start: form.start, end: form.due }}
              primary="end"
              names={{ start: '시작', end: '마감' }}
              onChange={(period) => set({ start: period.start, due: period.end })}
            />
          </div>
          <label className="field">
            <span>
              태그 <small>쉼표로 구분</small>
            </span>
            <input
              value={form.tags}
              maxLength={500}
              onChange={(e) => set({ tags: e.target.value })}
              placeholder="과제, 코딩, 읽기"
            />
          </label>
        </div>
        {study && (
          <div className="form-grid three amount-row">
            <div className="field">
              <span>
                분량 <small>선택 · 문제나 쪽처럼 셀 수 있을 때</small>
              </span>
              {stepped ? (
                <p className="field-note">단계가 있어서 단계 진행으로 보여 줘요.</p>
              ) : (
                <div className="inline-fields">
                  <input
                    aria-label="끝낸 분량"
                    inputMode="numeric"
                    value={form.done}
                    placeholder="0"
                    disabled={!form.total}
                    onChange={digits('done')}
                  />
                  <span>/</span>
                  <input
                    aria-label="전체 분량"
                    inputMode="numeric"
                    value={form.total}
                    placeholder="전체"
                    onChange={digits('total')}
                  />
                  <select
                    aria-label="분량 단위"
                    value={form.unit}
                    onChange={(e) => set({ unit: e.target.value })}
                  >
                    <option value="">단위</option>
                    {[...new Set([...UNITS, form.unit])].filter(Boolean).map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="field">
              <span>회독</span>
              <div className="inline-fields">
                <button
                  type="button"
                  className="secondary square"
                  aria-label="회독 하나 줄이기"
                  disabled={form.review <= 0}
                  onClick={() => set({ review: form.review - 1 })}
                >
                  −
                </button>
                <b>{form.review}회독</b>
                <button
                  type="button"
                  className="secondary square"
                  aria-label="회독 하나 늘리기"
                  disabled={form.review >= 1000}
                  onClick={() => set({ review: form.review + 1 })}
                >
                  +
                </button>
              </div>
            </div>
            <div className="field">
              <span>막힘</span>
              <label className="check-label tall">
                <input
                  type="checkbox"
                  checked={form.stuck}
                  onChange={(e) => set({ stuck: e.target.checked })}
                />
                막힌 업무로 표시
              </label>
            </div>
          </div>
        )}
        <div className="field">
          <span>
            단계 나누기 <small>Enter 다음 단계 · Shift+Enter 줄바꿈</small>
          </span>
          <StepsEditor steps={form.steps} onChange={(steps) => set({ steps })} />
        </div>
        <label className="field">
          <span>메모</span>
          <textarea
            rows={3}
            maxLength={20000}
            value={form.notes}
            onChange={(e) => set({ notes: e.target.value })}
            placeholder="다음에 할 일, 기억해 둘 내용을 적어 주세요."
          />
        </label>
        <p className="form-hint">
          {isMac ? (
            <>
              {task?.reminderId
                ? '제목·메모·마감일·완료 상태는 연결된 미리알림에 반영돼요.'
                : data.settings.appleEnabled && data.settings.reminderListId && !task
                  ? '선택한 미리알림 목록에 [생성일–마감일] [프로젝트명] 업무명으로 생성돼요.'
                  : 'Mac에 저장돼요. 새 업무는 미리알림 연동을 켜면 선택한 목록에도 생성돼요.'}{' '}
              프로젝트와 태그는 이 앱에서 관리해요.
            </>
          ) : (
            '이 PC에 저장돼요.'
          )}
        </p>
        {error && <p className="field-error">{error}</p>}
        <div className="modal-actions">
          {task && !task.archived && (
            <button
              type="button"
              className="muted-button"
              onClick={() => {
                void onArchive().catch((e) => setError(errors(e)));
              }}
            >
              앱에서 보관
            </button>
          )}
          <button type="button" className="secondary" onClick={leave}>
            취소
          </button>
          <button className="primary" disabled={busy || !form.title.trim()}>
            저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
