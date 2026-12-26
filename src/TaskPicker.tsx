import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { Project, Task } from './types';
import type { Ctx } from './ctx';
import { arrangeProjects, arrangeTasks } from './order';
import { OVERLAY, placeInWindow } from './overlay';
import { isMac } from './platform';
import { PriorityBadge } from './StudyPanels';
import { completionDay, dayKey, notStarted, shortDay } from './utils';

/** What asked for the list, and the project whose tasks it starts on (the projects, if none). */
export type PickerState = { anchor: HTMLElement | null; projectId?: string };
/** Marks the controls that open the list, so pressing one again closes it instead of reopening. */
export const SWITCH = 'data-switch';

const pc = (project: Project) => ({ '--pc': project.color || '#8a8a88' }) as CSSProperties;

type Row =
  | { kind: 'back' }
  | { kind: 'project'; project: Project }
  | { kind: 'task'; task: Task; project: Project }
  | { kind: 'addTask'; project: Project }
  | { kind: 'addProject' };

/**
 * Moving on to another task without leaving the timer: one project's tasks, the projects to pick
 * another from, and a box that searches all of them. Choosing a task opens it in the panel the
 * way picking it anywhere else does: a session being timed on another task is saved first.
 */
export default function TaskPicker({
  ctx,
  anchor,
  projectId = '',
  close,
}: PickerState & { ctx: Ctx; close: () => void }) {
  const { data, current, selectedId, today } = ctx;
  const settings = data.settings,
    calendarDay = dayKey(new Date(ctx.now));
  // The project whose tasks are listed, the one last left, and the row the keyboard is on.
  const [inside, setInside] = useState(projectId),
    [left, setLeft] = useState(''),
    [query, setQuery] = useState(''),
    [cursor, setCursor] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);

  // The same tasks, in the same order, as the project list shows for today.
  const listed = (task: Task) =>
    !task.archived && (!task.completed || completionDay(task) === today || task.id === selectedId);
  const tasksOf = (project: Project) =>
    arrangeTasks(
      data.tasks.filter((task) => task.projectId === project.id && listed(task)),
      settings.listSort,
    );
  const projects = arrangeProjects(
    data.projects.filter(
      (project) => !project.archived && (!project.isInbox || tasksOf(project).length > 0),
    ),
    settings.projectSort,
  );
  const nameOf = (project: Project) => (project.isInbox ? '미분류' : project.name);
  const selected = data.tasks.find((task) => task.id === selectedId),
    opened = projects.find((project) => project.id === inside),
    words = query.trim().toLowerCase();
  const rows: Row[] = words
    ? projects.flatMap((project) =>
        tasksOf(project)
          .filter((task) =>
            `${task.title} ${task.tags.join(' ')} ${nameOf(project)}`.toLowerCase().includes(words),
          )
          .map((task): Row => ({ kind: 'task', task, project })),
      )
    : opened
      ? [
          { kind: 'back' },
          ...tasksOf(opened).map((task): Row => ({ kind: 'task', task, project: opened })),
          { kind: 'addTask', project: opened },
        ]
      : [...projects.map((project): Row => ({ kind: 'project', project })), { kind: 'addProject' }];
  // Where the keyboard starts: on the task or project already open, so the neighbours are one key away.
  const home = words
    ? 0
    : opened
      ? Math.max(
          1,
          rows.findIndex((row) => row.kind === 'task' && row.task.id === selectedId),
        )
      : Math.max(
          0,
          rows.findIndex(
            (row) => row.kind === 'project' && row.project.id === (left || selected?.projectId),
          ),
        );
  const active = Math.min(cursor ?? home, rows.length - 1);

  const enter = (id: string) => {
    setLeft(inside);
    setInside(id);
    setQuery('');
    setCursor(null);
    input.current?.focus();
  };
  const choose = (row?: Row) => {
    if (!row) return;
    if (row.kind === 'back') return enter('');
    if (row.kind === 'project') return enter(row.project.id);
    close();
    if (row.kind === 'task') ctx.selectTask(row.task);
    else if (row.kind === 'addTask') ctx.open({ type: 'task', projectId: row.project.id });
    else ctx.open({ type: 'project' });
  };

  useLayoutEffect(() => {
    const panel = box.current;
    if (!panel) return;
    const before = document.activeElement as HTMLElement | null;
    panel.showPopover?.();
    input.current?.focus();
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      // The control that opened it closes it by itself.
      if (!panel.contains(target) && !target.closest?.(`[${SWITCH}]`)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      // Back to where the keyboard was, unless something else has taken the focus meanwhile.
      // (The search box is still in the page at this point, and still holds it.)
      const now = document.activeElement;
      if (!now || now === document.body || panel.contains(now)) before?.focus?.();
    };
  }, []);
  // Under the control that opened it and as wide as the panel around that control. Without one in
  // sight (the shortcut, with the timer folded away) it sits at the top of the window instead.
  useLayoutEffect(() => {
    const panel = box.current;
    if (!panel) return;
    const place = () => {
      const edge = 8,
        shown = anchor?.isConnected && anchor.offsetParent ? anchor : null,
        frame = shown?.closest<HTMLElement>('.task-panel, .task-fold');
      const rect = shown?.getBoundingClientRect(),
        outer = frame?.getBoundingClientRect(),
        pad = frame ? parseFloat(getComputedStyle(frame).paddingLeft) || 0 : 0;
      const width = Math.min(
          innerWidth - edge * 2,
          outer ? Math.max(264, outer.width - pad * 2) : 400,
        ),
        top = rect ? rect.bottom + 4 : 60;
      panel.style.width = `${width}px`;
      // The list scrolls inside whatever room there is below, so it never jumps above its control.
      // Only the timer along the bottom has none there: its list opens upwards.
      const below = innerHeight - edge - top,
        room = rect && below < 168 ? Math.max(below, rect.top - 60) : below;
      panel.style.maxHeight = `${Math.max(168, Math.min(440, room))}px`;
      const at = placeInWindow(
        { width, height: panel.offsetHeight },
        rect && outer
          ? { left: outer.left + pad, top: rect.top, bottom: rect.bottom }
          : { left: (innerWidth - width) / 2, top },
      );
      panel.style.left = `${at.left}px`;
      panel.style.top = `${at.top}px`;
    };
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
  }, [anchor, inside, rows.length]);
  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, inside, words]);

  const keys = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) {
      // Enter that only finishes a Korean syllable must not pick a task yet.
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    const last = rows.length - 1,
      row = rows[active];
    if (event.key === 'Escape') {
      // Escape closes the list only; a drawer or window underneath stays.
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') close();
    else if (event.code === 'KeyP' && (isMac ? event.metaKey : event.ctrlKey)) {
      // The shortcut that opens the list also puts it away; it must not reach the window and reopen it.
      event.stopPropagation();
      close();
    } else if (event.key === 'ArrowDown') setCursor(active >= last ? 0 : active + 1);
    else if (event.key === 'ArrowUp') setCursor(active <= 0 ? last : active - 1);
    else if (event.key === 'Enter') choose(row);
    // With nothing typed there is no text for the arrows to move in: they go in and out of a project.
    else if (event.key === 'ArrowRight' && !query && row?.kind === 'project') choose(row);
    else if (event.key === 'ArrowLeft' && !query && opened) enter('');
    else return;
    event.preventDefault();
  };

  const note = (task: Task) =>
    current?.taskId === task.id ? (
      <b className={`picker-clock${current.status === 'running' ? '' : ' paused'}`}>{ctx.chip}</b>
    ) : task.completed ? (
      <span className="picker-note">완료</span>
    ) : task.stuck ? (
      <span className="picker-note stuck">막힘</span>
    ) : notStarted(task, calendarDay) ? (
      <span className="picker-note">{shortDay(task.startDate)}부터</span>
    ) : task.needsDate ? (
      <span className="picker-note">날짜 미정</span>
    ) : null;
  const option = (index: number) => ({
    id: `picker-row-${index}`,
    role: 'option',
    'aria-selected': index === active,
    tabIndex: -1,
    // The pointer and the arrow keys move the same highlight.
    onPointerMove: () => {
      if (index !== active) setCursor(index);
    },
    onClick: () => choose(rows[index]),
  });

  return (
    <div
      ref={box}
      popover="manual"
      className="task-picker"
      role="dialog"
      aria-label="업무 바꾸기"
      onKeyDown={keys}
      {...{ [OVERLAY]: '' }}
    >
      <input
        ref={input}
        role="combobox"
        aria-label="업무 찾기"
        aria-expanded="true"
        aria-controls="picker-rows"
        aria-activedescendant={rows.length ? `picker-row-${active}` : undefined}
        placeholder="업무, 태그, 프로젝트 이름으로 찾기"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(null);
        }}
      />
      {!words && (
        <div className="picker-heading">
          {opened ? (
            <>
              <i className="pc picker-dot" style={pc(opened)} />
              <b className="row-title">{nameOf(opened)}</b>
              <span className="push">
                남은 업무 {tasksOf(opened).filter((task) => !task.completed).length}개
              </span>
            </>
          ) : (
            <span>프로젝트</span>
          )}
        </div>
      )}
      <div
        id="picker-rows"
        className="picker-rows"
        role="listbox"
        aria-label={words ? '찾은 업무' : opened ? `${nameOf(opened)}의 업무` : '프로젝트'}
      >
        {rows.map((row, index) =>
          row.kind === 'back' ? (
            <button type="button" key="back" className="picker-row tool" {...option(index)}>
              <i>
                <ChevronLeft size={13} />
              </i>
              다른 프로젝트
            </button>
          ) : row.kind === 'project' ? (
            <button
              type="button"
              key={row.project.id}
              className={`picker-row${row.project.id === selected?.projectId ? ' here' : ''}`}
              {...option(index)}
            >
              <i>
                <b className="pc picker-dot" style={pc(row.project)} />
              </i>
              <span className="row-title">{nameOf(row.project)}</span>
              {current && tasksOf(row.project).some((task) => task.id === current.taskId) && (
                <b className={`picker-clock${current.status === 'running' ? '' : ' paused'}`}>
                  {ctx.chip}
                </b>
              )}
              <span className="picker-note push">
                {tasksOf(row.project).filter((task) => !task.completed).length}개
              </span>
              <span className="picker-note">
                <ChevronRight size={12} />
              </span>
            </button>
          ) : row.kind === 'task' ? (
            <button
              type="button"
              key={row.task.id}
              className={`picker-row${row.task.id === selectedId ? ' here' : ''}${row.task.completed ? ' done' : notStarted(row.task, calendarDay) ? ' later' : ''}`}
              aria-current={row.task.id === selectedId ? 'true' : undefined}
              {...option(index)}
            >
              <i>
                {words ? (
                  <b className="pc picker-dot" style={pc(row.project)} />
                ) : row.task.id === selectedId ? (
                  <Check size={12} />
                ) : null}
              </i>
              <span className="row-title" title={row.task.title}>
                {row.task.title}
              </span>
              {!row.task.completed && row.task.priority === 2 && <PriorityBadge task={row.task} />}
              {note(row.task)}
              {words && <span className="picker-note push">{nameOf(row.project)}</span>}
            </button>
          ) : (
            <button type="button" key={row.kind} className="picker-row tool" {...option(index)}>
              <i>
                <Plus size={13} />
              </i>
              {row.kind === 'addTask' ? '업무 추가' : '프로젝트 추가'}
            </button>
          ),
        )}
        {words && rows.length === 0 && <p className="picker-empty">찾는 업무가 없어요.</p>}
      </div>
      <p className="picker-hint">
        {words ? '↑↓ 고르기 · Enter 열기' : '↑↓ 고르기 · Enter 열기 · ←→ 프로젝트 드나들기'}
      </p>
    </div>
  );
}
