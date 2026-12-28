import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Project, Session, Snapshot, SpaceRecords, Task } from './types';
import {
  activeDays,
  aiMarkdown,
  aiSummary,
  exportFiles,
  formatDuration,
  insights,
  sessionsCsv,
  shiftDay,
  streak,
  studyDay,
  summarize,
} from './statistics';
import { errors, hm, segments, shortDay, withColours } from './utils';
import ViewHead from './ViewHead';
import { SpacePicker } from './Spaces';
import './features.css';

const api = window.focusdesk;
const RANGES = [
  { days: 7, label: '7일' },
  { days: 30, label: '30일' },
  { days: 84, label: '12주' },
];
const pc = (color: string) => ({ '--pc': color }) as CSSProperties;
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

export default function Stats({
  data,
  now,
  tools,
  onToast,
  onError,
}: {
  data: Snapshot;
  now: number;
  tools: ReactNode;
  onToast: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [range, setRange] = useState(7);
  const startHour = data.settings.dayStartHour,
    today = studyDay(now, startHour);
  // The spaces that are counted: the open one comes with every snapshot, the others are read when
  // they are chosen. They do not change while they are closed.
  const { current: openId, stats: chosen, list: spaces } = data.spaces;
  const [others, setOthers] = useState<SpaceRecords[]>([]);
  const choose = (ids: string[]) =>
    void api
      .command<SpaceRecords[]>('space:stats', { ids })
      .then(setOthers, (error) => onError(errors(error)));
  useEffect(() => {
    if (chosen.some((id) => id !== openId)) choose(chosen);
    else setOthers([]);
  }, [openId]);
  // Several spaces as one: what they hold is told apart by the space it is in, and a project's
  // name says which space it belongs to.
  const scope = useMemo(() => {
    if (chosen.length === 1 && chosen[0] === openId)
      return { ...data, spaceOf: new Map<string, string>() };
    const parts: SpaceRecords[] = spaces.flatMap((space) =>
      !chosen.includes(space.id)
        ? []
        : space.id === openId
          ? [{ ...space, projects: data.projects, tasks: data.tasks, sessions: data.sessions }]
          : others.filter((other) => other.id === space.id).map(withColours),
    );
    const projects: Project[] = [],
      tasks: Task[] = [],
      sessions: Session[] = [],
      spaceOf = new Map<string, string>();
    for (const part of parts) {
      const key = (id: string) => `${part.id}/${id}`;
      for (const project of part.projects) {
        projects.push({ ...project, id: key(project.id) });
        spaceOf.set(key(project.id), part.name);
      }
      for (const task of part.tasks)
        tasks.push({ ...task, id: key(task.id), projectId: key(task.projectId) });
      for (const session of part.sessions)
        sessions.push({ ...session, id: key(session.id), taskId: key(session.taskId) });
    }
    sessions.sort((a, b) => b.startedAt - a.startedAt);
    return { projects, tasks, sessions, plans: [], spaceOf };
  }, [data.sessions, data.tasks, data.projects, others, chosen.join('|'), openId]);
  const several = scope.spaceOf.size > 0;
  // The session being timed counts too, refreshed once a minute. Exports stay limited to finished sessions.
  const minute = Math.floor(now / 60000) * 60000;
  const source = useMemo(() => {
    const parts = segments(data.timer, minute).filter((part) => part.end > part.start);
    if (!data.timer || !parts.length || !chosen.includes(openId)) return scope;
    const live: Session = {
      id: 'live',
      taskId: several ? `${openId}/${data.timer.taskId}` : data.timer.taskId,
      mode: data.timer.mode,
      targetSeconds: data.timer.targetSeconds,
      startedAt: parts[0].start,
      endedAt: parts[parts.length - 1].end,
      seconds: parts.reduce((sum, part) => sum + (part.end - part.start) / 1000, 0),
      segments: parts,
      stepId: data.timer.stepId || '',
      stepTitle: '',
    };
    return { ...scope, sessions: [live, ...scope.sessions] };
  }, [scope, data.timer?.id, data.timer?.status, minute]);
  const view = useMemo(() => {
    const current = summarize(source, shiftDay(today, -(range - 1)), today, startHour),
      previous = summarize(
        source,
        shiftDay(today, -(2 * range - 1)),
        shiftDay(today, -range),
        startHour,
      );
    // One bar a day; twelve weeks read better as weekly totals than as 84 thin bars.
    const size = range === 84 ? 7 : 1,
      bars = Array.from({ length: range / size }, (_, index) => {
        const from = current.days[index * size].day,
          part = summarize(source, from, shiftDay(from, size - 1), startHour);
        return {
          label: shortDay(from),
          seconds: part.totalSeconds,
          // The same order in every bar, the period's biggest project at the bottom.
          parts: current.byProject
            .flatMap((project) => part.byProject.find((item) => item.id === project.id) || [])
            .reverse(),
        };
      });
    const streakDays = streak(activeDays(source.sessions, startHour), today);
    return {
      current,
      previous,
      bars,
      streakDays,
      grid: summarize(source, shiftDay(today, -83), today, startHour).days,
      notes: insights(current, previous, streakDays),
    };
  }, [source, range, today, startHour]);
  const { current, bars, grid } = view;
  const barMax = Math.max(1, ...bars.map((bar) => bar.seconds)),
    gridMax = Math.max(1, ...grid.map((day) => day.seconds)),
    heatMax = Math.max(1, ...current.heat.flat());
  const [y, m, d] = grid[0].day.split('-').map(Number),
    gridOffset = (new Date(y, m - 1, d).getDay() + 6) % 7;
  const level = (value: number, max: number) =>
    value <= 0 ? 0 : Math.min(4, Math.ceil((value / max) * 4));
  const save = async (name: string, content: string) => {
    try {
      const result = await api.command<{ path: string } | null>('export:save', { name, content });
      if (result) onToast('파일을 저장했어요.');
    } catch (error) {
      onError(errors(error));
    }
  };
  const numbers = [
    ['총 집중', formatDuration(current.totalSeconds)],
    ['기록한 날', `${current.activeDays}일`],
    [
      '하루 평균',
      formatDuration(current.activeDays ? current.totalSeconds / current.activeDays : 0),
    ],
    ['세션', `${current.sessionCount}개`],
    ['평균 세션', formatDuration(current.averageSessionSeconds)],
    ['최장 세션', formatDuration(current.longestSessionSeconds)],
    ['연속 기록', `${view.streakDays}일`],
  ];
  return (
    <div className="stats-view">
      <ViewHead title="통계" tools={tools}>
        {spaces.length > 1 && <SpacePicker spaces={spaces} chosen={chosen} onChange={choose} />}
        <div className="segmented" role="group" aria-label="통계 기간">
          {RANGES.map((item) => (
            <button
              key={item.days}
              aria-pressed={range === item.days}
              onClick={() => setRange(item.days)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </ViewHead>
      <section className="stats-numbers" aria-label="기간 요약">
        {numbers.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </section>
      <section aria-label="기간별 집중 시간">
        <h2>{range === 84 ? '주별 집중 시간' : '날짜별 집중 시간'}</h2>
        <div
          className={`stats-bars${bars.length > 12 ? ' many' : ''}${current.totalSeconds ? '' : ' none'}`}
        >
          {bars.map((bar, index) => (
            <div key={bar.label} title={`${bar.label} · ${formatDuration(bar.seconds)}`}>
              <div>
                {/* Thirty bars leave room for one figure: the longest day's. */}
                {bar.seconds >= 60 && (bars.length <= 12 || bar.seconds === barMax) && (
                  <b>{hm(bar.seconds)}</b>
                )}
                {bar.parts.map((part) => (
                  <i
                    key={part.id}
                    className="pc"
                    style={{ ...pc(part.color), height: `${(part.seconds / barMax) * 100}%` }}
                  />
                ))}
              </div>
              <span>
                {bars.length <= 12 || (bars.length - 1 - index) % 5 === 0 ? bar.label : ''}
              </span>
            </div>
          ))}
        </div>
      </section>
      <div className="stats-columns">
        <section aria-label="프로젝트별">
          <h2>프로젝트별</h2>
          {current.byProject.length ? (
            current.byProject.map((item) => (
              <div className="stats-row pc" style={pc(item.color)} key={item.id}>
                <span>
                  {item.name}
                  {several && <small>{scope.spaceOf.get(item.id)}</small>}
                </span>
                <b>{formatDuration(item.seconds)}</b>
                <div>
                  <em style={{ width: `${(item.seconds / current.totalSeconds) * 100}%` }} />
                </div>
              </div>
            ))
          ) : (
            <p className="quiet-empty">이 기간에 기록이 없어요.</p>
          )}
        </section>
        <section aria-label="태그별">
          <h2>태그별</h2>
          {current.byTag.length ? (
            current.byTag.slice(0, 8).map((item) => (
              <div className="stats-row" key={item.tag}>
                <span>#{item.tag}</span>
                <b>{formatDuration(item.seconds)}</b>
                <div>
                  <em style={{ width: `${(item.seconds / current.totalSeconds) * 100}%` }} />
                </div>
              </div>
            ))
          ) : (
            <p className="quiet-empty">태그가 달린 기록이 없어요.</p>
          )}
        </section>
      </div>
      {view.notes.length > 0 && (
        <section aria-label="한 줄 요약">
          <h2>한 줄 요약</h2>
          <ul className="stats-notes">
            {view.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="stats-when">
        <section aria-label="요일과 시간대">
          <h2>
            언제 집중했나 <small>요일 × 시간대</small>
          </h2>
          <div className="stats-heat">
            {current.heat.map((row, weekday) => (
              <div key={weekday}>
                <span>{WEEKDAYS[weekday]}</span>
                {row.map((seconds, hour) => (
                  <i
                    key={hour}
                    data-level={level(seconds, heatMax)}
                    title={`${WEEKDAYS[weekday]} ${hour}시 · ${formatDuration(seconds)}`}
                  />
                ))}
              </div>
            ))}
            <div className="stats-heat-axis" aria-hidden="true">
              <span />
              {[0, 6, 12, 18].map((hour) => (
                <span key={hour}>{hour}시</span>
              ))}
            </div>
          </div>
        </section>
        <section aria-label="최근 12주">
          <h2>최근 12주</h2>
          <div className="stats-grid">
            {Array.from({ length: gridOffset }, (_, index) => (
              <i key={`pad${index}`} className="empty" />
            ))}
            {grid.map((day) => (
              <i
                key={day.day}
                data-level={level(day.seconds, gridMax)}
                title={`${day.day} · ${formatDuration(day.seconds)}`}
              />
            ))}
          </div>
          <p className="stats-grid-axis">
            <span>{shortDay(grid[0].day)}</span>
            <span>{shortDay(today)}</span>
          </p>
        </section>
      </div>
      <section className="stats-export" aria-label="내보내기">
        <h2>
          내보내기 <small>스프레드시트 · 스크립트 · AI용</small>
        </h2>
        <p>
          이 화면은 사람이 보는 통계예요. 아래 파일은 다른 프로그램이나 AI가 읽기 좋게 만든
          기록이에요.
        </p>
        <div className="stats-export-buttons">
          <button
            className="secondary"
            onClick={() =>
              void save(`${__APP_FILE__}-sessions-${today}.csv`, sessionsCsv(scope, startHour))
            }
          >
            세션 CSV
          </button>
          <button
            className="secondary"
            onClick={() =>
              void save(
                `${__APP_FILE__}-summary-${today}.json`,
                JSON.stringify(aiSummary(scope, data.settings, now), null, 2) + '\n',
              )
            }
          >
            AI용 JSON
          </button>
          <button
            className="secondary"
            onClick={() => {
              void api.command('export:copy', { text: aiMarkdown(scope, data.settings, now) }).then(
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
              className="text-button"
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
              className="text-button"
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
