import type { MouseEvent } from 'react';
import type { DialogState, Project, Snapshot, Task, TimerState } from './types';
import type { MenuEntry } from './ContextMenu';

type Run = <T = unknown>(name: string, payload?: unknown) => Promise<T | undefined>;
/** What the parts of the workspace outside App need to draw themselves and to act. */
export type Ctx = {
  data: Snapshot;
  now: number;
  /** The day being looked at, and the day it is now. */
  day: string;
  today: string;
  current: TimerState | null;
  selectedId: string | null;
  /** The running clock as a short label, e.g. "18:42". */
  chip: string;
  project: (task?: Task | null) => Project | undefined;
  projectName: (task?: Task | null) => string;
  selectTask: (task: Task) => void;
  startTask: (task: Task) => void;
  open: (dialog: DialogState) => void;
  /** Opens a menu at the pointer, for a right-click or a menu button. */
  menu: (event: MouseEvent, label: string, items: MenuEntry[]) => void;
  /** Opens the list for moving to another task, under the control that asks: a project's tasks, or the projects. */
  pick: (anchor: HTMLElement | null, projectId?: string) => void;
  run: Run;
  toast: (message: string) => void;
  taskSeconds: (id: string) => number;
  dayTaskSeconds: (id: string) => number;
  projectSeconds: (id: string) => number;
};
