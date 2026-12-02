import type { Preferences, Project, Task } from './types';
import { compareDue } from './utils';

/** A project's tasks in the order the list is set to. Finished ones sink to the bottom. */
export function arrangeTasks(tasks: Task[], order: Preferences['listSort']) {
  const list = [...tasks];
  if (order === 'manual') list.sort((a, b) => a.position - b.position);
  else if (order === 'due') list.sort((a, b) => compareDue(a, b) || a.position - b.position);
  else if (order === 'priority')
    list.sort((a, b) => b.priority - a.priority || compareDue(a, b) || a.position - b.position);
  else if (order === 'name') list.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  // 'recent' keeps the order tasks arrive in: most recently changed first.
  return list.sort((a, b) => +a.completed - +b.completed);
}
export function arrangeProjects(projects: Project[], order: Preferences['projectSort']) {
  if (order === 'name') return [...projects].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  if (order === 'created') return [...projects].sort((a, b) => a.createdAt - b.createdAt);
  return projects;
}
export const PROJECT_ORDERS: [Preferences['projectSort'], string][] = [
  ['manual', '직접 정한 순서'],
  ['name', '이름순'],
  ['created', '만든 순'],
];
export const TASK_ORDERS: [Preferences['listSort'], string][] = [
  ['manual', '직접 정한 순서'],
  ['due', '마감순'],
  ['priority', '중요도순'],
  ['name', '이름순'],
  ['recent', '최근 고친 순'],
];
