import type { MouseEvent, ReactNode } from 'react';

export type PhoneTab = 'today' | 'tasks' | 'calendar' | 'stats';

// The glyphs are the app's own shapes: the capsule on the day's line, the round tick of a task,
// the month's grid and the bars of the statistics.
const glyphs: Record<PhoneTab | 'more', ReactNode> = {
  today: (
    <>
      <rect x="4" y="3.5" width="5" height="8" rx="2.5" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <path d="M13.5 7.5h6.5M13.5 17.5h6.5" />
    </>
  ),
  tasks: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12.2 2.4 2.4 4.6-5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="3" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  stats: <path d="M5 20v-6M12 20V5M19 20v-10" />,
  more: <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />,
};
const tabs: [PhoneTab, string][] = [
  ['today', '오늘'],
  ['tasks', '업무'],
  ['calendar', '달력'],
  ['stats', '통계'],
];

/**
 * A phone's way around the app: the screens along the bottom, the project list behind "더보기",
 * and one round button for adding something.
 */
export default function PhoneNav({
  tab,
  onTab,
  onMore,
  onAdd,
}: {
  tab: PhoneTab | null;
  onTab: (tab: PhoneTab) => void;
  onMore: () => void;
  /** Opens the list of things to add, at the button. */
  onAdd: (event: MouseEvent) => void;
}) {
  return (
    <>
      <button className="phone-add" aria-label="추가" aria-haspopup="menu" onClick={onAdd}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <nav className="phone-tabs" aria-label="화면 전환">
        {tabs.map(([id, label]) => (
          <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => onTab(id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {glyphs[id]}
            </svg>
            {label}
          </button>
        ))}
        <button aria-haspopup="dialog" onClick={onMore}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {glyphs.more}
          </svg>
          더보기
        </button>
      </nav>
    </>
  );
}
