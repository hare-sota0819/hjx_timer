import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, X } from 'lucide-react';

export type StepDraft = { id?: string; title: string; done: boolean };
type Row = StepDraft & { key: string };
const LIMIT = 30,
  LENGTH = 500;
let serial = 0;
const blank = (): Row => ({ key: `new:${++serial}`, title: '', done: false });
const written = (rows: Row[]) => rows.filter((row) => row.title.trim());
const signature = (steps: StepDraft[]) =>
  JSON.stringify(steps.map((step) => [step.id || '', step.title]));
/** Keeps one empty line at the end to type the next step into, while there is room for one. */
function withTail(rows: Row[]) {
  const last = rows.at(-1);
  if (last && !last.title) return rows;
  return written(rows).length < LIMIT ? [...rows, blank()] : rows;
}
/** Brings a saved list into the lines on screen without disturbing the line being typed in. */
function merge(old: Row[], incoming: StepDraft[], editing: boolean): Row[] {
  const mine = written(old);
  if (
    mine.length === incoming.length &&
    mine.every((row, index) => row.title.trim() === incoming[index].title)
  ) {
    // Same wording: take ids and ticks from the saved list, keep the lines and the caret.
    let index = 0;
    return old.map((row) => {
      if (!row.title.trim()) return row;
      const saved = incoming[index++];
      return { ...row, id: saved.id, done: saved.done };
    });
  }
  if (editing) {
    const saved = new Map(incoming.filter((step) => step.id).map((step) => [step.id, step]));
    return old.map((row) =>
      row.id && saved.has(row.id) ? { ...row, done: saved.get(row.id)!.done } : row,
    );
  }
  const keys = new Map(old.filter((row) => row.id).map((row) => [row.id, row.key]));
  return withTail(
    incoming.map((step) => ({ ...step, key: (step.id && keys.get(step.id)) || `new:${++serial}` })),
  );
}

/**
 * A task's steps, written like lines in a document. Enter ends a step and starts the next,
 * Shift+Enter breaks the line inside a step, Backspace at the start joins it to the one above.
 */
export default function StepsEditor({
  steps,
  onChange,
  commit = 'change',
  onToggle,
  activeId,
  note,
  autoFocus = false,
}: {
  steps: StepDraft[];
  /** The list after an edit, without empty lines. */
  onChange: (steps: StepDraft[]) => void;
  /** 'blur' hands a reworded step over when the caret leaves it; structure changes go at once. */
  commit?: 'change' | 'blur';
  /** Given where steps can be ticked off: a box is drawn before each one. */
  onToggle?: (id: string) => void;
  /** The step being worked on. */
  activeId?: string;
  /** A short remark after a step, e.g. the time spent on it. */
  note?: (step: StepDraft) => string;
  /** Start typing in the empty line as soon as the list appears. */
  autoFocus?: boolean;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    withTail(steps.map((step) => ({ ...step, key: step.id || `new:${++serial}` }))),
  );
  const root = useRef<HTMLDivElement>(null),
    sent = useRef(signature(steps)),
    focusAt = useRef<{ key: string; caret: number } | null>(null);
  const incoming = signature(steps) + steps.map((step) => +step.done).join('');
  useEffect(() => {
    if (autoFocus) root.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
  }, []);
  useEffect(() => {
    sent.current = signature(steps);
    setRows((old) => merge(old, steps, !!root.current?.contains(document.activeElement)));
  }, [incoming]);
  useLayoutEffect(() => {
    const target = focusAt.current;
    if (!target) return;
    focusAt.current = null;
    const field = root.current?.querySelector<HTMLTextAreaElement>(`[data-key="${target.key}"]`);
    field?.focus();
    field?.setSelectionRange(target.caret, target.caret);
  });

  const emit = (next: Row[]) => {
    const list = written(next).map(({ key: _key, ...step }) => ({
      ...step,
      title: step.title.trim(),
    }));
    if (signature(list) === sent.current) return;
    sent.current = signature(list);
    onChange(list);
  };
  const apply = (next: Row[], focus?: { key: string; caret: number }, now = true) => {
    const kept = withTail(next);
    setRows(kept);
    if (focus) focusAt.current = focus;
    if (now || commit === 'change') emit(kept);
  };
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>, index: number) => {
    const { selectionStart: from, selectionEnd: to, value } = event.currentTarget,
      row = rows[index];
    if (event.nativeEvent.isComposing) {
      // Enter that only finishes a Korean syllable must not end the step or save the form.
      if (event.key === 'Enter' && !event.shiftKey) event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!value.trim()) return;
      const head = value.slice(0, from),
        rest = value.slice(to),
        next = [...rows];
      const below = rows[index + 1];
      if (!rest && below && !below.title) {
        // The empty line below is already waiting.
        apply(next, { key: below.key, caret: 0 });
      } else if (written(rows).length >= LIMIT) {
        if (below) focusAt.current = { key: below.key, caret: 0 };
        setRows([...rows]);
      } else if (!head.trim()) {
        // Enter at the very start opens a line above; the step keeps its text and its tick.
        const above = blank();
        next.splice(index, 0, above);
        apply(next, { key: above.key, caret: 0 }, false);
      } else {
        const added = { ...blank(), title: rest };
        next[index] = { ...row, title: head };
        next.splice(index + 1, 0, added);
        apply(next, { key: added.key, caret: 0 });
      }
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Backspace' && from === 0 && to === 0 && index > 0) {
      event.preventDefault();
      const above = rows[index - 1],
        next = [...rows];
      next[index - 1] = { ...above, title: (above.title + value).slice(0, LENGTH) };
      next.splice(index, 1);
      apply(next, { key: above.key, caret: above.title.length });
    } else if (
      event.key === 'Delete' &&
      from === value.length &&
      to === value.length &&
      rows[index + 1]?.title
    ) {
      event.preventDefault();
      const next = [...rows];
      next[index] = { ...row, title: (value + rows[index + 1].title).slice(0, LENGTH) };
      next.splice(index + 1, 1);
      apply(next, { key: row.key, caret: value.length });
    } else if (event.key === 'ArrowUp' && index > 0 && !value.slice(0, from).includes('\n')) {
      event.preventDefault();
      focusAt.current = { key: rows[index - 1].key, caret: rows[index - 1].title.length };
      setRows([...rows]);
    } else if (
      event.key === 'ArrowDown' &&
      index + 1 < rows.length &&
      !value.slice(to).includes('\n')
    ) {
      event.preventDefault();
      focusAt.current = { key: rows[index + 1].key, caret: 0 };
      setRows([...rows]);
    }
  };

  return (
    <div
      className={`steps-editor${onToggle ? ' ticks' : ''}`}
      ref={root}
      role="group"
      aria-label="단계"
      onBlur={(event) => {
        // Leaving the list drops the lines left empty.
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        const kept = withTail(written(rows));
        setRows(kept);
        emit(kept);
      }}
    >
      {rows.map((row, index) => {
        const tail = index === rows.length - 1 && !row.title,
          remark = !tail && note ? note(row) : '';
        return (
          <div
            key={row.key}
            className={`step-row${row.done ? ' done' : ''}${tail ? ' tail' : ''}${row.id && row.id === activeId ? ' current' : ''}`}
          >
            {onToggle &&
              (tail || !row.title.trim() ? (
                <i className="box ghost" />
              ) : (
                <button
                  type="button"
                  className="step-tick"
                  role="checkbox"
                  aria-checked={row.done}
                  aria-label={`${row.title.trim()} ${row.done ? '완료 취소' : '완료'}`}
                  disabled={!row.id}
                  onClick={() => row.id && onToggle(row.id)}
                >
                  <i className={`box${row.done ? ' on' : ''}`}>{row.done && <Check size={10} />}</i>
                </button>
              ))}
            <textarea
              rows={1}
              data-key={row.key}
              value={row.title}
              maxLength={LENGTH}
              aria-label={tail ? '단계 추가' : `단계 ${index + 1}`}
              placeholder={tail ? '+ 단계 추가' : ''}
              onChange={(event) => {
                const next = rows.map((item, at) =>
                  at === index ? { ...item, title: event.target.value } : item,
                );
                apply(next, undefined, false);
              }}
              onKeyDown={(event) => keys(event, index)}
              onBlur={() => commit === 'blur' && emit(rows)}
            />
            {row.id && row.id === activeId && <b className="step-now">지금</b>}
            {remark && <small className="step-note">{remark}</small>}
            {!tail && (
              <button
                type="button"
                className="step-remove"
                aria-label={`${row.title.trim() || '빈'} 단계 삭제`}
                onClick={() => apply(rows.filter((_, at) => at !== index))}
              >
                <X size={11} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
