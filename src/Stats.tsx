import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Session, Snapshot } from './types';
import {
  aiMarkdown,
  aiSummary,
  exportFiles,
  sessionsCsv,
  shiftDay,
  studyDay,
  summarize,
} from './statistics';
import { errors, fromDay, hm, secondsInDay, segments, shortDay, span, timeOf } from './utils';
import { Mark, Segmented } from './ui';

const api = window.focusdesk;
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
/** Keeps the auto-export folder current: it is rewritten shortly after records or tasks change. */
export function useAutoExport(data: Snapshot | null) {
  const signature = data?.settings.autoExportDir
    ? [
        data.settings.autoExportDir,
        data.settings.dayStartHour,
        data.sessions.length,
        data.plans.length,
        data.sessions[0]?.id,
        data.tasks.length,
        data.tasks.filter((task) => task.completed).length,
        data.tasks.reduce((sum, task) => sum + task.progressDone + task.reviewCount, 0),
      ].join('|')
    : '';
  useEffect(() => {
    if (!data || !signature) return;
    const timeout = setTimeout(() => {
      void api
        .command('export:auto', { files: exportFiles(data, data.settings, Date.now()) })
        .catch(() => {});
    }, 2000);
    return () => clearTimeout(timeout);
  }, [signature]);
}

/** "이번 주는 지난주보다 1시간 40분 더 집중했어요." — one sentence, measured to the minute. */
function compare(seconds: number, before: number, subject: string, other: string, joiner: string) {
  const now = Math.floor(seconds / 60),
    then = Math.floor(before / 60);
  if (!now && !then) return `${subject} 아직 집중 기록이 없어요.`;
  if (now === then) return `${subject} ${other}${joiner} 같은 시간 집중했어요.`;
  return `${subject} ${other}보다 ${span(Math.abs(now - then) * 60)} ${now > then ? '더' : '덜'} 집중했어요.`;
}

export default function Stats({
  data,
  now,
  onToast,
  onError,
}: {
  data: Snapshot;
  now: number;
  onToast: (message: string) => void;
  onError: (message: string) => void;
}) {
  const startHour = data.settings.dayStartHour,
    today = studyDay(now, startHour);
  const [unit, setUnit] = useState<'day' | 'week'>('week'),
    [anchor, setAnchor] = useState(today);
  // The session being timed counts too, refreshed once a minute. Exports stay limited to finished sessions.
  const minute = Math.floor(now / 60000) * 60000;
  const source = useMemo(() => {
    const parts = segments(data.timer, minute).filter((part) => part.end > part.start);
    if (!data.timer || !parts.length) return data;
    const live: Session = {
      id: 'live',
      taskId: data.timer.taskId,
      mode: data.timer.mode,
      targetSeconds: data.timer.targetSeconds,
      startedAt: parts[0].start,
      endedAt: parts[parts.length - 1].end,
      seconds: parts.reduce((sum, part) => sum + (part.end - part.start) / 1000, 0),
      segments: parts,
      stepId: data.timer.stepId || '',
      stepTitle: '',
    };
    return { ...data, sessions: [live, ...data.sessions] };
  }, [data.sessions, data.tasks, data.projects, data.timer?.id, data.timer?.status, minute]);
  const settings = data.settings,
    goal = settings.dailyGoalType === 'time' ? settings.dailyGoalTarget * 60 : 0,
    floor = goal ? Math.min(goal, settings.dailyGoalMin * 60) : 0;
  // Weeks run Monday to Sunday.
  const monday = shiftDay(anchor, -((fromDay(anchor).getDay() + 6) % 7)),
    thisWeek = monday === shiftDay(today, -((fromDay(today).getDay() + 6) % 7));
  const week = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = shiftDay(monday, index);
      return { day, future: day > today, summary: summarize(source, day, day, startHour) };
    });
    const total = summarize(source, monday, shiftDay(monday, 6), startHour);
    // Against last week, only the same stretch of days is compared while this week is still running.
    const reach = thisWeek ? (fromDay(today).getDay() + 6) % 7 : 6;
    const before = summarize(
      source,
      shiftDay(monday, -7),
      shiftDay(monday, -7 + reach),
      startHour,
    ).totalSeconds;
    return { days, total, before };
  }, [source, monday, today, startHour, thisWeek]);
  const dayView = useMemo(() => {
    const summary = summarize(source, anchor, anchor, startHour),
      before = summarize(source, shiftDay(anchor, -1), shiftDay(anchor, -1), startHour);
    const sessions = source.sessions.filter(
      (session) => studyDay(session.startedAt, startHour) === anchor,
    );
    const longest = [...sessions].sort((a, b) => b.seconds - a.seconds)[0],
      first = [...sessions].sort((a, b) => a.startedAt - b.startedAt)[0];
    const byTask = new Map<string, number>();
    for (const session of source.sessions) {
      const seconds = secondsInDay(session, anchor);
      if (seconds > 0) byTask.set(session.taskId, (byTask.get(session.taskId) || 0) + seconds);
    }
    return {
      summary,
      before: before.totalSeconds,
      sessions,
      longest,
      first,
      tasks: [...byTask].sort((a, b) => b[1] - a[1]),
    };
  }, [source, anchor, startHour]);
  const projectOf = (id: string) => data.projects.find((project) => project.id === id);
  const shown = unit === 'week' ? week.total : dayView.summary;
  const columns = week.total.byProject.slice(0, 3);
  const scale = goal || Math.max(1, ...week.days.map((item) => item.summary.totalSeconds));
  const save = async (name: string, content: string) => {
    try {
      const result = await api.command<{ path: string } | null>('export:save', { name, content });
      if (result) onToast('파일을 저장했어요.');
    } catch (error) {
      onError(errors(error));
    }
  };
  const dayLabel = fromDay(anchor).toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });
  const left = goal - dayView.summary.totalSeconds;
  return (
    <div className="stats-view">
      <div className="view-heading">
        <h1 className="visually-hidden">통계</h1>
        <Segmented
          label="통계 기간"
          value={unit}
          options={[
            ['day', '일'],
            ['week', '주'],
          ]}
          onChange={setUnit}
        />
        <button
          className="step"
          aria-label={unit === 'week' ? '이전 주' : '이전 날'}
          onClick={() => setAnchor(shiftDay(anchor, unit === 'week' ? -7 : -1))}
        >
          ‹
        </button>
        <b>
          {unit === 'week' ? `${shortDay(monday)} – ${shortDay(shiftDay(monday, 6))}` : dayLabel}
        </b>
        <button
          className="step"
          aria-label={unit === 'week' ? '다음 주' : '다음 날'}
          disabled={(unit === 'week' ? shiftDay(monday, 7) : shiftDay(anchor, 1)) > today}
          onClick={() => setAnchor(shiftDay(anchor, unit === 'week' ? 7 : 1))}
        >
          ›
        </button>
        {anchor !== today && (
          <button className="link" onClick={() => setAnchor(today)}>
            {unit === 'week' ? '이번 주' : '오늘'}
          </button>
        )}
      </div>
      <section aria-label="한 줄 요약">
        <p className="stats-sentence">
          {unit === 'week'
            ? thisWeek
              ? compare(week.total.totalSeconds, week.before, '이번 주는', '지난주', '와')
              : compare(week.total.totalSeconds, week.before, '이 주는', '그 전 주', '와')
            : anchor === today
              ? compare(dayView.summary.totalSeconds, dayView.before, '오늘은', '어제', '와')
              : compare(dayView.summary.totalSeconds, dayView.before, '이날은', '전날', '과')}
        </p>
        <p className="stats-sub">
          {unit === 'week'
            ? `${thisWeek ? '이번 주' : '이 주'} ${span(week.total.totalSeconds)} · ${thisWeek ? '지난주 같은 요일까지' : '그 전 주'} ${span(week.before)}`
            : `${anchor === today ? '오늘' : '이날'} ${span(dayView.summary.totalSeconds)} · ${anchor === today ? '어제' : '전날'} ${span(dayView.before)}${
                goal && anchor === today
                  ? left > 0
                    ? ` · 하루 목표까지 ${span(left)} 남음`
                    : ' · 하루 목표 달성'
                  : ''
              }`}
        </p>
      </section>
      {unit === 'week' ? (
        <section
          className="stats-week"
          aria-label="요일별 집중 시간"
          style={
            {
              '--stats-columns': `76px minmax(0, 1fr) ${'50px '.repeat(columns.length)}56px`,
            } as CSSProperties
          }
        >
          <div className="stats-row head">
            <span>요일</span>
            <span>
              {goal
                ? `하루 목표 ${span(goal)}${floor && floor < goal ? ` (점선 최소선 ${span(floor)})` : ''}`
                : '집중 시간'}
            </span>
            {columns.map((project) => (
              <span className="cell" key={project.id} title={project.name}>
                <Mark project={projectOf(project.id)} />
              </span>
            ))}
            <span className="cell">합계</span>
          </div>
          {week.days.map(({ day, future, summary }, index) => (
            <div
              className={`stats-row${day === today ? ' today' : ''}${future ? ' future' : ''}`}
              key={day}
            >
              <span>
                {WEEKDAYS[index]} {shortDay(day)}
              </span>
              <div className="stats-bar">
                <i style={{ width: `${Math.min(1, summary.totalSeconds / scale) * 100}%` }} />
                {goal > 0 && floor > 0 && floor < goal && (
                  <u className="floor" style={{ left: `${(floor / goal) * 100}%` }} />
                )}
                {goal > 0 && <u className="target" />}
              </div>
              {columns.map((project) => (
                <span className="cell" key={project.id}>
                  {future
                    ? '—'
                    : hm(summary.byProject.find((item) => item.id === project.id)?.seconds || 0)}
                </span>
              ))}
              <b className="cell">{future ? '—' : hm(summary.totalSeconds)}</b>
            </div>
          ))}
          <div className="stats-row total">
            <b>합계</b>
            <span className="quiet">
              {goal
                ? `${floor && floor < goal ? `최소선 넘긴 날 ${week.days.filter((item) => item.summary.totalSeconds >= floor).length}일 · ` : ''}목표 채운 날 ${week.days.filter((item) => item.summary.totalSeconds >= goal).length}일`
                : `기록한 날 ${week.total.activeDays}일 · 세션 ${week.total.sessionCount}개`}
            </span>
            {columns.map((project) => (
              <b className="cell" key={project.id}>
                {hm(project.seconds)}
              </b>
            ))}
            <b className="cell">{hm(week.total.totalSeconds)}</b>
          </div>
        </section>
      ) : (
        <section className="stats-tiles" aria-label="기간 요약">
          <div>
            <small>집중 세션</small>
            <b>{dayView.sessions.length}개</b>
          </div>
          <div>
            <small>가장 긴 세션</small>
            {dayView.longest ? (
              <>
                <b>{span(dayView.longest.seconds)}</b>{' '}
                <span className="quiet">
                  {timeOf(dayView.longest.startedAt)}–{timeOf(dayView.longest.endedAt)}
                </span>
              </>
            ) : (
              <b>—</b>
            )}
          </div>
          <div>
            <small>첫 시작</small>
            <b>{dayView.first ? timeOf(dayView.first.startedAt) : '—'}</b>
          </div>
        </section>
      )}
      <section aria-label="프로젝트별">
        <div className="section-header">
          <h2>프로젝트별 비율</h2>
        </div>
        {shown.byProject.length === 0 && <p className="quiet-empty">첫 세션부터 채워질 거예요.</p>}
        {shown.byProject.map((project) => {
          const share = shown.totalSeconds ? project.seconds / shown.totalSeconds : 0,
            real = projectOf(project.id);
          return (
            <div className="project-stat" key={project.id}>
              <Mark project={real} />
              <span className="row-title">{real?.isInbox ? '미분류' : project.name}</span>
              <div className="stat-track">
                <i style={{ width: `${share * 100}%`, background: real?.color || undefined }} />
              </div>
              <span className="cell">{hm(project.seconds)}</span>
              <b className="cell">{Math.round(share * 100)}%</b>
            </div>
          );
        })}
      </section>
      {unit === 'day' && dayView.tasks.length > 0 && (
        <section className="stats-tasks" aria-label="업무별">
          <div className="section-header">
            <h2>업무별</h2>
          </div>
          {dayView.tasks.map(([id, seconds]) => {
            const task = data.tasks.find((item) => item.id === id);
            return (
              <div className="stats-task" key={id}>
                <Mark project={projectOf(task?.projectId || '')} />
                <span className="row-title">{task?.title || '보관한 업무'}</span>
                <span className="row-end">{span(seconds)}</span>
              </div>
            );
          })}
        </section>
      )}
      <section className="stats-export" aria-label="내보내기">
        <div className="section-header">
          <h2>내보내기</h2>
          <span>스프레드시트 · 스크립트 · AI용</span>
        </div>
        <p className="view-note">
          이 화면은 사람이 보는 통계예요. 아래 파일은 다른 프로그램이나 AI가 읽기 좋게 만든
          기록이에요.
        </p>
        <div className="stats-export-buttons">
          <button
            className="button"
            onClick={() => void save(`archive-sessions-${today}.csv`, sessionsCsv(data, startHour))}
          >
            세션 CSV
          </button>
          <button
            className="button"
            onClick={() =>
              void save(
                `archive-summary-${today}.json`,
                JSON.stringify(aiSummary(data, data.settings, now), null, 2) + '\n',
              )
            }
          >
            AI용 JSON
          </button>
          <button
            className="button"
            onClick={() => {
              void api.command('export:copy', { text: aiMarkdown(data, data.settings, now) }).then(
                () => onToast('AI용 요약을 복사했어요.'),
                (error) => onError(errors(error)),
              );
            }}
          >
            AI용 요약 복사
          </button>
        </div>
        <div className="stats-auto">
          <span>
            자동 내보내기
            <small>
              {data.settings.autoExportDir || '폴더를 정하면 기록이 바뀔 때마다 파일을 다시 써요.'}
            </small>
          </span>
          {data.settings.autoExportDir ? (
            <button
              className="link"
              onClick={() =>
                void api
                  .command('settings:update', { autoExportDir: '' })
                  .catch((error) => onError(errors(error)))
              }
            >
              해제
            </button>
          ) : (
            <button
              className="link"
              onClick={() =>
                void api.command('export:pickDir').catch((error) => onError(errors(error)))
              }
            >
              폴더 선택
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
