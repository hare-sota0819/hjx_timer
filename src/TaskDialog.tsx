import { useState, type FormEvent } from 'react';
import type { Snapshot, Task } from './types';
import { isMac } from './platform';
import { Modal, PRIORITIES, Segmented } from './ui';
import { errors } from './utils';

export type TaskFields = {
  title: string;
  projectId: string;
  notes: string;
  tags: string[];
  dueDate: string;
  priority: number;
};
/** What is saved after the task itself: its amount, review count, stuck flag and steps. */
export type TaskProgress = {
  progressDone: number;
  progressTotal: number;
  reviewCount: number;
  stuck: boolean;
  addSteps: string[];
  removeSteps: string[];
};

export default function TaskDialog({
  task,
  projectId,
  data,
  close,
  onSave,
  onArchive,
  busy,
}: {
  task?: Task;
  projectId?: string;
  data: Snapshot;
  close: () => void;
  onSave: (fields: TaskFields, progress: TaskProgress) => Promise<void>;
  onArchive: () => Promise<void>;
  busy: boolean;
}) {
  const study = data.settings.useMode !== 'work';
  const [title, setTitle] = useState(task?.title || ''),
    [project, setProject] = useState(
      task?.projectId ||
        projectId ||
        data.projects.find((p) => !p.archived && !p.isInbox)?.id ||
        '',
    ),
    [notes, setNotes] = useState(task?.notes || ''),
    [tags, setTags] = useState(task?.tags.join(', ') || ''),
    [due, setDue] = useState(task?.dueDate || ''),
    [priority, setPriority] = useState(task?.priority ?? 1),
    [done, setDone] = useState(String(task?.progressDone || '')),
    [total, setTotal] = useState(String(task?.progressTotal || '')),
    [review, setReview] = useState(task?.reviewCount || 0),
    [stuck, setStuck] = useState(task?.stuck || false),
    // Steps already saved keep their id; the ones typed here get one when the task is saved.
    [steps, setSteps] = useState<{ id?: string; title: string; done: boolean }[]>(
      task?.steps || [],
    ),
    [stepTitle, setStepTitle] = useState(''),
    [error, setError] = useState('');
  const addStep = () => {
    const text = stepTitle.trim();
    if (!text || steps.length >= 30) return;
    setSteps([...steps, { title: text, done: false }]);
    setStepTitle('');
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount = Math.min(100000, Number(total) || 0);
    const pending = stepTitle.trim();
    void onSave(
      {
        title,
        projectId: project,
        notes,
        tags: tags
          .split(',')
          .map((t) => t.trim().replace(/^#/, ''))
          .filter(Boolean),
        dueDate: due,
        priority,
      },
      {
        progressTotal: amount,
        progressDone: Math.min(amount || 100000, Number(done) || 0),
        reviewCount: review,
        stuck,
        addSteps: [
          ...steps.filter((step) => !step.id).map((step) => step.title),
          ...(pending && steps.length < 30 ? [pending] : []),
        ],
        removeSteps: (task?.steps || [])
          .filter((old) => !steps.some((step) => step.id === old.id))
          .map((old) => old.id),
      },
    );
  };
  const digits = (set: (value: string) => void) => (e: { target: { value: string } }) =>
    set(e.target.value.replace(/\D/g, '').slice(0, 6));
  return (
    <Modal title={task ? '업무 수정' : '새로운 업무'} onClose={close}>
      <form onSubmit={submit}>
        <label className="field">
          <span>업무 이름</span>
          <input
            required
            maxLength={500}
            placeholder="무엇에 집중할까요?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>프로젝트</span>
            <select required value={project} onChange={(e) => setProject(e.target.value)}>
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
              value={priority}
              options={PRIORITIES}
              onChange={setPriority}
            />
          </div>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>
              마감일 <small>선택</small>
            </span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="field">
            <span>
              태그 <small>쉼표로 구분</small>
            </span>
            <input
              value={tags}
              maxLength={500}
              onChange={(e) => setTags(e.target.value)}
              placeholder="과제, 코딩, 읽기"
            />
          </label>
        </div>
        {study && (
          <div className="form-grid three">
            <div className="field">
              <span>분량</span>
              <div className="inline-fields">
                <input
                  aria-label="끝낸 분량"
                  inputMode="numeric"
                  value={done}
                  placeholder="0"
                  onChange={digits(setDone)}
                />
                <span>/</span>
                <input
                  aria-label="전체 분량"
                  inputMode="numeric"
                  value={total}
                  placeholder="전체"
                  onChange={digits(setTotal)}
                />
              </div>
            </div>
            <div className="field">
              <span>회독</span>
              <div className="inline-fields">
                <button
                  type="button"
                  className="secondary square"
                  aria-label="회독 하나 줄이기"
                  disabled={review <= 0}
                  onClick={() => setReview(review - 1)}
                >
                  −
                </button>
                <b>{review}회독</b>
                <button
                  type="button"
                  className="secondary square"
                  aria-label="회독 하나 늘리기"
                  disabled={review >= 1000}
                  onClick={() => setReview(review + 1)}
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
                  checked={stuck}
                  onChange={(e) => setStuck(e.target.checked)}
                />
                막힌 업무로 표시
              </label>
            </div>
          </div>
        )}
        <div className="field">
          <span>
            단계 나누기 <small>한 줄에 여러 일이 들어 있을 때</small>
          </span>
          <div className="step-editor">
            {steps.map((step, index) => (
              <div key={step.id || `new:${index}`} className={step.done ? 'done' : ''}>
                <span>{step.title}</span>
                <button
                  type="button"
                  aria-label={`${step.title} 단계 삭제`}
                  onClick={() => setSteps(steps.filter((_, at) => at !== index))}
                >
                  ×
                </button>
              </div>
            ))}
            {steps.length < 30 && (
              <input
                aria-label="단계 추가"
                placeholder="+ 단계 추가 (Enter)"
                maxLength={200}
                value={stepTitle}
                onChange={(e) => setStepTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    // Enter adds the step; it must not save the whole task.
                    e.preventDefault();
                    if (!e.nativeEvent.isComposing) addStep();
                  }
                }}
              />
            )}
          </div>
        </div>
        <label className="field">
          <span>메모</span>
          <textarea
            rows={3}
            maxLength={20000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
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
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={busy || !title.trim()}>
            저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
