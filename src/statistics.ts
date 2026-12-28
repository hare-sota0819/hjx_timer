// Statistics and exports. Everything here is a pure function of the snapshot so
// the same numbers feed the stats screen (for people) and the export files (for
// spreadsheets, scripts and AI assistants). No value imports: tests load this
// file directly with Node.
import type { Plan, Preferences, Project, Session, Task } from './types';

const HOUR = 3600000;
const pad = (value: number) => String(value).padStart(2, '0');
const calendarKey = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const fromKey = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** The study day a moment belongs to: hours before `startHour` count toward the previous date. */
export function studyDay(timestamp: number, startHour = 0) {
  return calendarKey(new Date(timestamp - startHour * HOUR));
}
export function studyDayStart(key: string, startHour = 0) {
  return fromKey(key).getTime() + startHour * HOUR;
}
export function shiftDay(key: string, days: number) {
  const date = fromKey(key);
  date.setDate(date.getDate() + days);
  return calendarKey(date);
}
export function dayList(from: string, to: string) {
  const days: string[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day);
  return days;
}
export function formatDuration(seconds: number) {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}시간 ${minutes % 60}분` : `${minutes}분`;
}

export type Source = { sessions: Session[]; tasks: Task[]; projects: Project[]; plans?: Plan[] };
export type DayTotal = { day: string; seconds: number; sessions: number };
export type Summary = {
  from: string;
  to: string;
  days: DayTotal[];
  totalSeconds: number;
  sessionCount: number;
  activeDays: number;
  averageSessionSeconds: number;
  longestSessionSeconds: number;
  byProject: { id: string; name: string; color: string; seconds: number }[];
  byTag: { tag: string; seconds: number }[];
  byHour: number[];
  byWeekday: number[];
  heat: number[][];
};

/** Totals for the study days `from`..`to` (inclusive). Weekdays run Monday (0) to Sunday (6). */
export function summarize(source: Source, from: string, to: string, startHour = 0): Summary {
  const start = studyDayStart(from, startHour),
    end = studyDayStart(shiftDay(to, 1), startHour);
  const days = new Map<string, DayTotal>(
    dayList(from, to).map((day) => [day, { day, seconds: 0, sessions: 0 }]),
  );
  const tasks = new Map(source.tasks.map((task) => [task.id, task])),
    projects = new Map(source.projects.map((project) => [project.id, project]));
  const projectSeconds = new Map<string, number>(),
    tagSeconds = new Map<string, number>();
  const byHour: number[] = Array(24).fill(0),
    byWeekday: number[] = Array(7).fill(0),
    heat: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0));
  let totalSeconds = 0,
    sessionCount = 0,
    longestSessionSeconds = 0;
  for (const session of source.sessions) {
    let inRange = 0;
    for (const segment of session.segments) {
      let cursor = Math.max(segment.start, start);
      const stop = Math.min(segment.end, end);
      // Walk hour by hour so a long block is credited to every hour and day it touches.
      while (cursor < stop) {
        const date = new Date(cursor),
          nextHour = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
            date.getHours() + 1,
          ).getTime();
        const until = Math.min(stop, nextHour),
          seconds = (until - cursor) / 1000,
          day = studyDay(cursor, startHour),
          weekday = (fromKey(day).getDay() + 6) % 7;
        const bucket = days.get(day);
        if (bucket) bucket.seconds += seconds;
        byHour[date.getHours()] += seconds;
        byWeekday[weekday] += seconds;
        heat[weekday][date.getHours()] += seconds;
        inRange += seconds;
        cursor = until;
      }
    }
    if (inRange <= 0) continue;
    totalSeconds += inRange;
    sessionCount += 1;
    longestSessionSeconds = Math.max(longestSessionSeconds, inRange);
    const startDay = days.get(studyDay(Math.max(session.startedAt, start), startHour));
    if (startDay) startDay.sessions += 1;
    const task = tasks.get(session.taskId),
      projectId = task?.projectId || '';
    projectSeconds.set(projectId, (projectSeconds.get(projectId) || 0) + inRange);
    for (const tag of task?.tags || []) tagSeconds.set(tag, (tagSeconds.get(tag) || 0) + inRange);
  }
  const dayTotals = [...days.values()];
  return {
    from,
    to,
    days: dayTotals,
    totalSeconds,
    sessionCount,
    activeDays: dayTotals.filter((day) => day.seconds > 0).length,
    averageSessionSeconds: sessionCount ? totalSeconds / sessionCount : 0,
    longestSessionSeconds,
    byProject: [...projectSeconds]
      .map(([id, seconds]) => {
        const project = projects.get(id);
        return {
          id,
          name: project ? (project.isInbox ? '미분류' : project.name) : '기타',
          color: project?.color || '#9aaaac',
          seconds,
        };
      })
      .sort((a, b) => b.seconds - a.seconds),
    byTag: [...tagSeconds]
      .map(([tag, seconds]) => ({ tag, seconds }))
      .sort((a, b) => b.seconds - a.seconds),
    byHour,
    byWeekday,
    heat,
  };
}

/** Every study day that has at least one recorded second. */
export function activeDays(sessions: Session[], startHour = 0) {
  const days = new Set<string>();
  for (const session of sessions)
    for (const segment of session.segments) {
      days.add(studyDay(segment.start, startHour));
      days.add(studyDay(Math.max(segment.start, segment.end - 1), startHour));
    }
  return days;
}
/** Consecutive active days ending today, or yesterday when today has no record yet. */
export function streak(days: Set<string>, today: string) {
  let day = days.has(today) ? today : shiftDay(today, -1),
    count = 0;
  while (days.has(day)) {
    count += 1;
    day = shiftDay(day, -1);
  }
  return count;
}

export type GoalProgress = {
  type: 'time' | 'sessions' | 'tasks';
  value: number;
  target: number;
  min: number;
  ratio: number;
  reachedMin: boolean;
  reached: boolean;
  text: string;
};
/** Progress toward the daily goal. Time goals are counted in minutes. */
export function goalProgress(
  settings: Preferences,
  day: { seconds: number; sessions: number; tasksCompleted: number },
): GoalProgress | null {
  const type = settings.dailyGoalType;
  if (type === 'none') return null;
  const value =
      type === 'time'
        ? Math.floor(day.seconds / 60)
        : type === 'sessions'
          ? day.sessions
          : day.tasksCompleted,
    target = settings.dailyGoalTarget,
    min = Math.min(settings.dailyGoalMin, target);
  const unit = (amount: number) =>
    type === 'time'
      ? formatDuration(amount * 60)
      : `${amount}${type === 'sessions' ? '세션' : '개'}`;
  return {
    type,
    value,
    target,
    min,
    ratio: Math.min(1, value / target),
    reachedMin: min > 0 && value >= min,
    reached: value >= target,
    text: `${unit(value)} / ${unit(target)}`,
  };
}

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
/** Short sentences about one period compared with the period before it. Rule-based; no AI involved. */
export function insights(current: Summary, previous: Summary, streakDays: number): string[] {
  const lines: string[] = [];
  if (current.totalSeconds < 60) return lines;
  if (previous.totalSeconds >= 60) {
    const diff = current.totalSeconds - previous.totalSeconds;
    lines.push(
      Math.abs(diff) < 60
        ? '이전 같은 기간과 집중 시간이 거의 같아요.'
        : `이전 같은 기간보다 ${formatDuration(Math.abs(diff))} ${diff > 0 ? '더' : '덜'} 집중했어요.`,
    );
  }
  const top = current.byProject[0];
  if (top && current.byProject.length > 1)
    lines.push(
      `가장 많이 쓴 프로젝트는 ${top.name}(${Math.round((top.seconds / current.totalSeconds) * 100)}%)예요.`,
    );
  const hour = current.byHour.indexOf(Math.max(...current.byHour));
  lines.push(`집중이 가장 많았던 시간대는 ${hour}시대예요.`);
  if (current.days.length >= 7) {
    const weekday = current.byWeekday.indexOf(Math.max(...current.byWeekday));
    lines.push(`요일로는 ${WEEKDAYS[weekday]}요일에 가장 많이 했어요.`);
  }
  lines.push(
    `세션은 평균 ${formatDuration(current.averageSessionSeconds)}, 가장 긴 세션은 ${formatDuration(current.longestSessionSeconds)}이었어요.`,
  );
  if (streakDays >= 2) lines.push(`${streakDays}일 연속으로 기록하고 있어요.`);
  return lines;
}

// ---- Exports -------------------------------------------------------------

const stamp = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${calendarKey(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};
const cell = (value: string | number) => {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** One row per finished session. Starts with a BOM so Excel reads the Korean text. */
export function sessionsCsv(source: Source, startHour = 0) {
  const tasks = new Map(source.tasks.map((task) => [task.id, task])),
    projects = new Map(source.projects.map((project) => [project.id, project]));
  const rows = [
    [
      'study_day',
      'start',
      'end',
      'focus_seconds',
      'focus_minutes',
      'mode',
      'project',
      'task',
      'tags',
      'task_completed',
      'session_id',
      'step',
    ],
  ];
  for (const session of [...source.sessions].sort((a, b) => a.startedAt - b.startedAt)) {
    const task = tasks.get(session.taskId),
      project = task ? projects.get(task.projectId) : undefined;
    rows.push([
      studyDay(session.startedAt, startHour),
      stamp(session.startedAt),
      stamp(session.endedAt),
      String(Math.round(session.seconds)),
      (session.seconds / 60).toFixed(1),
      session.mode,
      project ? (project.isInbox ? '미분류' : project.name) : '',
      task?.title || '',
      (task?.tags || []).join(' '),
      task?.completed ? 'yes' : 'no',
      session.id,
      // The step the session was spent on, when one was chosen. Its first line is enough to tell.
      (
        task?.steps?.find((step) => step.id === session.stepId)?.title ||
        session.stepTitle ||
        ''
      ).split('\n')[0],
    ]);
  }
  return '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

const compact = (summary: Summary) => ({
  from: summary.from,
  to: summary.to,
  totalSeconds: Math.round(summary.totalSeconds),
  sessionCount: summary.sessionCount,
  activeDays: summary.activeDays,
  averageSessionSeconds: Math.round(summary.averageSessionSeconds),
  longestSessionSeconds: Math.round(summary.longestSessionSeconds),
  days: summary.days.map((day) => ({
    day: day.day,
    seconds: Math.round(day.seconds),
    sessions: day.sessions,
  })),
  byProject: summary.byProject.map((item) => ({
    project: item.name,
    seconds: Math.round(item.seconds),
  })),
  byTag: summary.byTag.map((item) => ({ tag: item.tag, seconds: Math.round(item.seconds) })),
  byHourOfDay: summary.byHour.map(Math.round),
  byWeekday: Object.fromEntries(
    ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((name, index) => [
      name,
      Math.round(summary.byWeekday[index]),
    ]),
  ),
});

const PRIORITY_NAMES: ('optional' | 'normal' | 'must')[] = ['optional', 'normal', 'must'];

/** A compact, self-describing summary meant to be handed to an AI assistant or a script. */
export function aiSummary(source: Source, settings: Preferences, now: number) {
  const startHour = settings.dayStartHour,
    today = studyDay(now, startHour);
  const totals = new Map<string, number>();
  for (const session of source.sessions)
    totals.set(session.taskId, (totals.get(session.taskId) || 0) + session.seconds);
  const projects = new Map(source.projects.map((project) => [project.id, project]));
  return {
    format: 'archive-study-summary',
    useMode: settings.useMode === 'work' ? 'work' : 'study',
    version: 1,
    generatedAt: new Date(now).toISOString(),
    today,
    dayStartHour: startHour,
    units: 'durations are seconds; days are study days (YYYY-MM-DD)',
    dailyGoal:
      settings.dailyGoalType === 'none'
        ? null
        : {
            type: settings.dailyGoalType,
            target: settings.dailyGoalTarget,
            minimum: settings.dailyGoalMin,
            unit: settings.dailyGoalType === 'time' ? 'minutes' : 'count',
          },
    streakDays: streak(activeDays(source.sessions, startHour), today),
    last7Days: compact(summarize(source, shiftDay(today, -6), today, startHour)),
    last30Days: compact(summarize(source, shiftDay(today, -29), today, startHour)),
    // Time plans from today's start through the next seven days.
    upcomingPlans: (source.plans ?? [])
      .filter(
        (plan) =>
          plan.endAt > studyDayStart(today, startHour) &&
          plan.startAt < studyDayStart(shiftDay(today, 8), startHour),
      )
      .slice(0, 100)
      .map((plan) => ({
        task: source.tasks.find((task) => task.id === plan.taskId)?.title || '',
        start: stamp(plan.startAt).slice(0, 16),
        end: stamp(plan.endAt).slice(0, 16),
      })),
    tasks: source.tasks
      .filter((task) => !task.archived)
      .slice(0, 300)
      .map((task) => ({
        title: task.title,
        project: projects.get(task.projectId)?.name || '',
        tags: task.tags,
        startDate: task.startDate || null,
        dueDate: task.dueDate || null,
        completed: task.completed,
        totalFocusSeconds: Math.round(totals.get(task.id) || 0),
        progress: task.progressTotal
          ? `${task.progressDone}/${task.progressTotal}${task.progressUnit || ''}`
          : null,
        reviewCount: task.reviewCount,
        stuck: task.stuck,
        priority: PRIORITY_NAMES[task.priority] ?? 'normal',
        steps: task.steps?.length
          ? `${task.steps.filter((step) => step.done).length}/${task.steps.length}`
          : null,
        postponedCount: task.postponed ?? 0,
      })),
  };
}

/** The same summary as readable Markdown, short enough to paste into a chat. */
export function aiMarkdown(source: Source, settings: Preferences, now: number) {
  const data = aiSummary(source, settings, now),
    week = data.last7Days,
    month = data.last30Days;
  const lines = [
    `# ${data.useMode === 'work' ? '작업' : '공부'} 기록 요약 (${data.today} 기준)`,
    '',
    `- 최근 7일: ${formatDuration(week.totalSeconds)}, ${week.sessionCount}세션, ${week.activeDays}일 기록`,
    `- 최근 30일: ${formatDuration(month.totalSeconds)}, ${month.sessionCount}세션, ${month.activeDays}일 기록`,
    `- 연속 기록: ${data.streakDays}일`,
  ];
  if (data.dailyGoal)
    lines.push(
      `- 하루 목표: ${data.dailyGoal.type === 'time' ? formatDuration(data.dailyGoal.target * 60) : `${data.dailyGoal.target}${data.dailyGoal.type === 'sessions' ? '세션' : '개 업무'}`}`,
    );
  lines.push(
    '',
    '## 최근 7일',
    '',
    '| 날짜 | 집중 | 세션 |',
    '|---|---|---|',
    ...week.days.map((day) => `| ${day.day} | ${formatDuration(day.seconds)} | ${day.sessions} |`),
  );
  if (month.byProject.length)
    lines.push(
      '',
      '## 프로젝트별 (최근 30일)',
      '',
      ...month.byProject.map((item) => `- ${item.project}: ${formatDuration(item.seconds)}`),
    );
  if (data.upcomingPlans.length)
    lines.push(
      '',
      '## 시간 계획 (오늘부터 7일)',
      '',
      ...data.upcomingPlans.map((plan) => `- ${plan.start} ~ ${plan.end.slice(11)}: ${plan.task}`),
    );
  // Must-do tasks lead the list, so a reader with little room still sees what matters.
  const rank = { must: 0, normal: 1, optional: 2 };
  const open = data.tasks
    .filter((task) => !task.completed)
    .sort((a, b) => rank[a.priority] - rank[b.priority])
    .slice(0, 15);
  if (open.length)
    lines.push(
      '',
      '## 진행 중인 업무',
      '',
      ...open.map(
        (task) =>
          `- ${task.title}${task.project ? ` (${task.project})` : ''}: ${formatDuration(task.totalFocusSeconds)}${task.progress ? `, 분량 ${task.progress}` : ''}${task.reviewCount ? `, ${task.reviewCount}회독` : ''}${task.stuck ? ', 막힘' : ''}${task.priority === 'must' ? ', 꼭' : task.priority === 'optional' ? ', 여유되면' : ''}${task.steps ? `, 단계 ${task.steps}` : ''}${task.postponedCount ? `, ${task.postponedCount}번 미룸` : ''}${task.startDate ? `, 시작 ${task.startDate}` : ''}${task.dueDate ? `, 마감 ${task.dueDate}` : ''}`,
      ),
    );
  return lines.join('\n') + '\n';
}

export const EXPORT_README = `# ${__APP_NAME__} 내보내기 파일

${__APP_NAME__} 앱이 만든 공부 기록 파일입니다. 사람이 보는 통계는 앱의 통계 화면에 있고,
이 폴더의 파일은 스프레드시트·스크립트·AI 비서가 읽기 위한 것입니다.

- ${__APP_FILE__}-sessions.csv: 끝난 집중 세션이 한 줄에 하나씩 있습니다.
  study_day(집계 날짜), start, end, focus_seconds, focus_minutes,
  mode(pomo 뽀모도로 / free 자율 측정 / manual 직접 입력·수정), project, task, tags,
  task_completed, session_id, step(세션에서 고른 단계, 없으면 빈칸)
- ${__APP_FILE__}-summary.json: 최근 7일·30일 집계와 업무 목록입니다. 시간은 모두 초 단위이고,
  업무의 startDate는 시작일, dueDate는 마감일이며 정하지 않았으면 null입니다.
  업무의 priority는 must(꼭) / normal(보통) / optional(여유되면), postponedCount는 미룬 횟수입니다.
  byHourOfDay는 0시~23시, byWeekday는 mon~sun 합계입니다.
- ${__APP_FILE__}-summary.md: 같은 내용을 사람이 읽기 쉽게 줄인 요약입니다. AI에게 그대로 붙여 넣을 수 있습니다.

집계 날짜(study day)는 설정의 "하루 시작 시각"을 따릅니다. 예를 들어 4시로 두면
새벽 2시 기록은 전날로 들어갑니다. 파일은 기록이 바뀔 때마다 통째로 다시 씁니다.
`;

/** Every file written by "자동 내보내기". */
export function exportFiles(source: Source, settings: Preferences, now: number) {
  return [
    { name: `${__APP_FILE__}-sessions.csv`, content: sessionsCsv(source, settings.dayStartHour) },
    {
      name: `${__APP_FILE__}-summary.json`,
      content: JSON.stringify(aiSummary(source, settings, now), null, 2) + '\n',
    },
    { name: `${__APP_FILE__}-summary.md`, content: aiMarkdown(source, settings, now) },
    { name: `${__APP_FILE__}-export-README.md`, content: EXPORT_README },
  ];
}
