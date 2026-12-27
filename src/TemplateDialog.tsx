import { useState } from 'react';
import type { Project, Task, TemplateSummary } from './types';
import { useDraft } from './draft';
import { usePhone } from './phone';
import { DraftNote, Modal } from './ui';
import { shortDay, dayKey } from './utils';

/**
 * Saves a project's make-up (its tasks, in order, with their steps) under a name, or adds a
 * saved one to a project. What was done stays behind: no dates, ticks or focus records.
 */
export default function TemplateDialog({
  mode,
  project,
  taskCount,
  templates,
  busy,
  close,
  onSave,
  onLoad,
  onDelete,
}: {
  mode: 'save' | 'load';
  project: Project;
  /** How many of the project's tasks would be saved. */
  taskCount: number;
  templates: TemplateSummary[];
  busy: boolean;
  close: () => void;
  onSave: (name: string) => Promise<unknown>;
  onLoad: (id: string) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
}) {
  const phone = usePhone();
  const [name, setName] = useState(project.name.slice(0, 60)),
    [chosen, setChosen] = useState(templates[0]?.id || ''),
    // Deleting a saved make-up cannot be undone, so it is asked twice.
    [removing, setRemoving] = useState('');
  const taken = templates.some((template) => template.name === name.trim());
  // The one that was chosen may have just been deleted.
  const picked = templates.some((template) => template.id === chosen)
    ? chosen
    : templates[0]?.id || '';
  if (mode === 'save')
    return (
      <Modal title="구성 저장" onClose={close}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void onSave(name);
          }}
        >
          <p className="form-hint">
            ‘{project.name}’의 업무 {taskCount}개를 순서와 단계까지 저장해요. 비슷한 프로젝트를
            시작할 때 그대로 불러올 수 있어요.
          </p>
          <label className="field">
            <span>구성 이름</span>
            <input
              autoFocus
              required
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <p className="form-hint">
            {taken
              ? '같은 이름의 구성이 있어요. 저장하면 지금 내용으로 바뀌어요.'
              : '날짜, 완료 표시, 회독, 집중 기록은 담지 않아요.'}
          </p>
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={close}>
              취소
            </button>
            <button className="primary" disabled={busy || !name.trim() || !taskCount}>
              {taken ? '바꿔서 저장' : '저장'}
            </button>
          </div>
        </form>
      </Modal>
    );
  return (
    <Modal title="구성 불러오기" onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (picked) void onLoad(picked);
        }}
      >
        {templates.length === 0 ? (
          <p className="form-hint">
            저장한 구성이 없어요. 프로젝트를 {phone ? '길게 눌러' : '우클릭해'} ‘구성 저장’을 누르면
            여기에 생겨요.
          </p>
        ) : (
          <>
            <p className="form-hint">
              고른 구성의 업무가 ‘{project.name}’ 맨 아래에 추가돼요. 지금 있는 업무는 그대로예요.
            </p>
            <div className="template-list" role="radiogroup" aria-label="저장한 구성">
              {templates.map((template) => (
                <div className="template-row" key={template.id}>
                  <label>
                    <input
                      type="radio"
                      name="template"
                      checked={picked === template.id}
                      onChange={() => setChosen(template.id)}
                    />
                    <b>{template.name}</b>
                    <span>
                      업무 {template.taskCount}개
                      {template.stepCount > 0 && ` · 단계 ${template.stepCount}개`} ·{' '}
                      {shortDay(dayKey(new Date(template.savedAt)))} 저장
                    </span>
                  </label>
                  {removing === template.id ? (
                    <>
                      <button
                        type="button"
                        className="text-button confirm"
                        disabled={busy}
                        aria-label={`${template.name} 구성 삭제 확인`}
                        onClick={() => {
                          setRemoving('');
                          void onDelete(template.id);
                        }}
                      >
                        삭제 확인
                      </button>
                      <button type="button" className="text-button" onClick={() => setRemoving('')}>
                        그만
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="text-button"
                      aria-label={`${template.name} 구성 삭제`}
                      onClick={() => setRemoving(template.id)}
                    >
                      삭제
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={close}>
            {templates.length ? '취소' : '닫기'}
          </button>
          {templates.length > 0 && (
            <button className="primary" disabled={busy || !picked}>
              불러오기
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** A task's first day and its deadline, either of which may be empty. */
type Period = { start: string; end: string };

/**
 * Shown after a make-up is loaded: the tasks that had dates when they were saved come back
 * without them, and this is where they get their own. "Later" keeps them marked as undated.
 */
export function DatesDialog({
  tasks,
  busy,
  close,
  onSave,
}: {
  tasks: Task[];
  busy: boolean;
  close: () => void;
  onSave: (items: { id: string; startDate: string; dueDate: string }[]) => Promise<unknown>;
}) {
  // Dates typed here are kept if the window is closed before they are saved.
  const draft = useDraft<Record<string, Period>>(
    `dates:${tasks
      .map((task) => task.id)
      .sort()
      .join(',')}`,
    Object.fromEntries(
      tasks.map((task) => [task.id, { start: task.startDate, end: task.dueDate }]),
    ),
  );
  const dates = draft.value;
  const chosen = tasks.filter((task) => dates[task.id]?.start || dates[task.id]?.end).length;
  return (
    <Modal title="날짜 정하기" size="form" onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void Promise.resolve(
            onSave(
              tasks.map((task) => ({
                id: task.id,
                startDate: dates[task.id]?.start || '',
                dueDate: dates[task.id]?.end || '',
              })),
            ),
          ).then(
            (saved) => saved !== false && draft.clear(),
            () => {},
          );
        }}
      >
        {draft.restored && <DraftNote reset={draft.reset} />}
        <p className="form-hint">
          불러온 업무 {tasks.length}개는 저장할 때 날짜가 있었어요. 지난 날짜는 가져오지 않았으니
          이번 날짜를 정해 주세요. 비워 둔 업무는 날짜 없이 둬요.
        </p>
        <div className="dates-list">
          {tasks.map((task) => (
            <div className="dates-row" key={task.id}>
              <b title={task.title}>{task.title}</b>
              <label>
                <span>시작일</span>
                <input
                  type="date"
                  aria-label={`${task.title} 시작일`}
                  max={dates[task.id]?.end || undefined}
                  value={dates[task.id]?.start || ''}
                  onChange={(event) =>
                    draft.set({ [task.id]: { ...dates[task.id], start: event.target.value } })
                  }
                />
              </label>
              <label>
                <span>마감일</span>
                <input
                  type="date"
                  aria-label={`${task.title} 마감일`}
                  min={dates[task.id]?.start || undefined}
                  value={dates[task.id]?.end || ''}
                  onChange={(event) =>
                    draft.set({ [task.id]: { ...dates[task.id], end: event.target.value } })
                  }
                />
              </label>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="muted-button" onClick={close}>
            나중에 정하기
          </button>
          <button className="primary" disabled={busy}>
            {chosen ? '저장' : '날짜 없이 두기'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
