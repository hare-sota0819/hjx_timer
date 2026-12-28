import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CalendarEvent, Plan, Task } from './types';
import type { Ctx } from './ctx';
import { isMac } from './platform';
import { IconButton } from './ui';
import { dayKey, fromDay, hm, recordDay, secondsInDay, segments, timeOf } from './utils';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
// Lines a day shows before the rest fold into "+N".
const LINES = 3;

type Item = {
  id: string;
  kind: 'goal' | 'event' | 'due' | 'start' | 'plan';
  label: string;
  /** Clock time for plans and timed events. */
  at?: number;
  task?: Task;
  plan?: Plan;
  done?: boolean;
};

const monthOf = (key: string) => key.slice(0, 7);
const shiftMonth = (month: string, by: number) => {
  const [year, value] = month.split('-').map(Number),
    date = new Date(year, value - 1 + by, 1);
  return dayKey(date).slice(0, 7);
};
const shiftDay = (key: string, by: number) => {
  const date = fromDay(key);
  date.setDate(date.getDate() + by);
  return dayKey(date);
};

/**
 * The month at a glance, for planning: each day's deadlines, time plans, calendar events and
 * the goal, with the focus time recorded that day shading the cell. A day opens its timeline.
 */
export default function CalendarView({
  ctx,
  openDay,
}: {
  ctx: Ctx;
  openDay: (day: string) => void;
}) {
  const { data, day, today, now } = ctx;
  const [month, setMonth] = useState(monthOf(day));
  const first = fromDay(`${month}-01`),
    start = shiftDay(`${month}-01`, -first.getDay());
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0),
    weeks = Math.ceil((first.getDay() + last.getDate()) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, index) => shiftDay(start, index));
  const settings = data.settings;

  // What sits on each day. Archived work and archived projects stay off the calendar.
  const live = new Set(data.projects.filter((project) => !project.archived).map((p) => p.id));
  const tasks = data.tasks.filter((task) => !task.archived && live.has(task.projectId));
  const googleOn = !!settings.googleEnabled && data.google.connected;
  const events: CalendarEvent[] = [
    ...(isMac && settings.appleEnabled ? data.apple.events : []),
    // A Google event made from one of the app's plans is that plan, shown once.
    ...(googleOn
      ? data.google.events.filter(
          (event) => !event.planId || !data.plans.some((plan) => plan.id === event.planId),
        )
      : []),
  ];
  const goalEnd = settings.goalEndDate || settings.goalDate || '';
  const itemsOf = (key: string): Item[] => {
    const items: Item[] = [];
    if (settings.goalName && settings.goalDate && key >= settings.goalDate && key <= goalEnd)
      items.push({ id: 'goal', kind: 'goal', label: settings.goalName });
    const { start: from, end: to } = {
      start: fromDay(key).getTime(),
      end: fromDay(shiftDay(key, 1)).getTime(),
    };
    for (const event of events)
      if (
        event.allDay ? event.start < to && event.end > from : dayKey(new Date(event.start)) === key
      )
        items.push({
          id: event.id,
          kind: 'event',
          label: event.title,
          at: event.allDay ? undefined : event.start,
        });
    for (const task of tasks) {
      if (task.dueDate === key)
        items.push({
          id: `due:${task.id}`,
          kind: 'due',
          label: task.title,
          task,
          done: task.completed,
        });
      else if (task.startDate === key && task.dueDate !== key)
        items.push({
          id: `start:${task.id}`,
          kind: 'start',
          label: task.title,
          task,
          done: task.completed,
        });
    }
    for (const plan of data.plans)
      if (recordDay(plan.startAt) === key) {
        const task = tasks.find((item) => item.id === plan.taskId);
        if (task)
          items.push({
            id: `plan:${plan.id}`,
            kind: 'plan',
            label: task.title,
            at: plan.startAt,
            task,
            plan,
          });
      }
    const order = { goal: 0, event: 1, due: 2, start: 3, plan: 4 };
    // All-day things first, then by the clock.
    return items.sort(
      (a, b) =>
        (a.at === undefined ? 0 : 1) - (b.at === undefined ? 0 : 1) ||
        (a.at ?? 0) - (b.at ?? 0) ||
        order[a.kind] - order[b.kind],
    );
  };

  // Focus recorded per day, the running session included, shading the cells like a heatmap.
  const live_ = { segments: segments(data.timer, now) };
  const focus = new Map(
    days.map((key) => [
      key,
      data.sessions.reduce((sum, session) => sum + secondsInDay(session, key), 0) +
        secondsInDay(live_, key),
    ]),
  );
  const inMonth = days.filter((key) => monthOf(key) === month);
  const most = Math.max(0, ...inMonth.map((key) => focus.get(key) || 0));
  const goal = settings.dailyGoalType === 'time' ? settings.dailyGoalTarget * 60 : 0;
  // Against the day's goal when there is one, otherwise against the month's best day.
  const level = (seconds: number) =>
    seconds <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((seconds / (goal || most || 1)) * 4)));
  const monthFocus = inMonth.reduce((sum, key) => sum + (focus.get(key) || 0), 0),
    monthDue = tasks.filter(
      (task) => task.dueDate && monthOf(task.dueDate) === month && !task.completed,
    ).length;

  const open = (item: Item, key: string) => {
    if (item.plan) ctx.open({ type: 'planDetail', plan: item.plan });
    else if (item.task) ctx.selectTask(item.task);
    else if (item.kind === 'goal') ctx.open({ type: 'goal' });
    else openDay(key);
  };
  const [year, number] = month.split('-').map(Number);
  return (
    <section
      className="month-view"
      aria-label="달력"
      onKeyDown={(event) => {
        if (event.key === 'PageUp' || event.key === 'PageDown') {
          event.preventDefault();
          setMonth(shiftMonth(month, event.key === 'PageUp' ? -1 : 1));
        }
      }}
    >
      <div className="timeline-toolbar month-head">
        <div className="date-navigation">
          <IconButton label="이전 달" onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft />
          </IconButton>
          <h2 className="month-title">
            {year}년 {number}월
          </h2>
          <IconButton label="다음 달" onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight />
          </IconButton>
          <button className="today-button" onClick={() => setMonth(monthOf(today))}>
            이번 달
          </button>
        </div>
        <span className="month-summary">
          이달 집중 <b>{hm(monthFocus)}</b> · 남은 마감 <b>{monthDue}개</b>
        </span>
      </div>
      <div className="timeline-legend month-legend" aria-hidden="true">
        <span>
          <i className="month-key due" />
          마감
        </span>
        <span>
          <i className="month-key plan" />
          시간 계획
        </span>
        <span>
          <i className="month-key event" />
          캘린더 일정
        </span>
        <span>
          <i className="month-key heat" />
          진할수록 오래 집중한 날
        </span>
      </div>
      <div className="month-grid" role="grid" aria-label={`${year}년 ${number}월`}>
        <div className="month-week" role="row">
          {WEEKDAYS.map((name) => (
            <span key={name} className="month-weekday" role="columnheader">
              {name}
            </span>
          ))}
        </div>
        {Array.from({ length: weeks }, (_, week) => (
          <div className="month-week" role="row" key={week}>
            {days.slice(week * 7, week * 7 + 7).map((key) => {
              const date = fromDay(key),
                items = itemsOf(key),
                seconds = focus.get(key) || 0,
                shown = items.slice(0, items.length > LINES ? LINES - 1 : LINES);
              return (
                <div
                  key={key}
                  role="gridcell"
                  className={`month-day${monthOf(key) === month ? '' : ' other'}${key === today ? ' today' : ''}${key === day ? ' picked' : ''}`}
                  data-level={level(seconds)}
                  data-day={key}
                >
                  <button
                    className="month-date"
                    aria-label={`${date.getMonth() + 1}월 ${date.getDate()}일 ${WEEKDAYS[date.getDay()]}요일${seconds ? `, 집중 ${hm(seconds)}` : ''}${items.length ? `, ${items.length}개` : ''} · 타임라인 열기`}
                    title="이날 타임라인 열기"
                    onClick={() => openDay(key)}
                  >
                    <b>{date.getDate()}</b>
                    {seconds > 0 && <span className="month-focus">{hm(seconds)}</span>}
                  </button>
                  <ul className="month-items">
                    {shown.map((item) => (
                      <li key={item.id}>
                        <button
                          className={`month-item ${item.kind}${item.done ? ' done' : ''}`}
                          title={`${item.at !== undefined ? `${timeOf(item.at)} ` : ''}${item.label}${item.kind === 'start' ? ' 시작' : item.kind === 'due' ? ' 마감' : ''}`}
                          onClick={() => open(item, key)}
                        >
                          {item.task && item.kind !== 'plan' && (
                            <i
                              className="month-dot"
                              style={{ background: ctx.project(item.task)?.color }}
                            />
                          )}
                          {item.at !== undefined && (
                            <span className="month-time">{timeOf(item.at)}</span>
                          )}
                          <span className="month-label">{item.label}</span>
                          {item.kind === 'start' && <span className="month-tag">시작</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {items.length > shown.length && (
                    <button className="month-more" onClick={() => openDay(key)}>
                      +{items.length - shown.length}개 더
                    </button>
                  )}
                  {/* In a narrow window the lines give way to one dot per item. */}
                  {items.length > 0 && (
                    <span className="month-dots" aria-hidden="true">
                      {items.slice(0, 4).map((item) => (
                        <i key={item.id} className={item.kind} />
                      ))}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
