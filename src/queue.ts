import type { Snapshot, Task } from './types';

/**
 * The tasks queued for a day, in the order they will be worked on. With carry-over on, unfinished
 * tasks from earlier days stay in today's queue, except optional ones: those are meant to be dropped.
 */
export function dayQueue(data: Snapshot, day: string, today: string): Task[] {
  const carried = (task: Task) =>
    data.settings.queueCarryOver &&
    day === today &&
    !!task.queueDay &&
    task.queueDay < day &&
    !task.completed &&
    task.priority > 0;
  return data.tasks
    .filter(
      (task) =>
        !task.archived &&
        data.projects.some((project) => project.id === task.projectId && !project.archived) &&
        (task.queueDay === day || carried(task)),
    )
    .sort((a, b) => a.queuedAt - b.queuedAt);
}
