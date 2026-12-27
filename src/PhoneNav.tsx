import type { MouseEvent, ReactNode } from 'react';

export type PhoneTab = 'today' | 'tasks' | 'calendar' | 'stats';

// The glyphs are the app's own shapes: the capsule on the day's line, the round tick of a task,
// the month's grid and the bars of the statistics.
// Drawn in outline, and filled in on the screen being looked at (.f fills, .k is cut out of it;
// .line is only the outline's and .solid only the filled one's).
const glyphs: Record<PhoneTab | 'more', ReactNode> = {
  today: (
    <>
      <rect className="f" x="4" y="3.5" width="5.5" height="8.5" rx="2.75" />
      <circle className="f" cx="6.75" cy="17.75" r="2.75" />
      <path d="M14 7.75h6M14 17.75h6" />
    </>
  ),
  tasks: (
    <>
      <circle className="f" cx="12" cy="12" r="8.5" />
      <path className="k" d="m8.4 12.3 2.5 2.5 4.8-5.3" />
    </>
  ),
  calendar: (
    <>
      <rect className="f" x="3.5" y="5" width="17" height="15" rx="3.5" />
      <path className="k" d="M3.5 10.25h17" />
      <path d="M8 3v3.5M16 3v3.5" />
    </>
  ),
  stats: (
    <>
      <path className="line" d="M6 20v-6.5M12 20V4.5M18 20v-10.5" />
      <rect className="solid" x="4" y="13" width="4" height="7.5" rx="1.5" />
      <rect className="solid" x="10" y="4" width="4" height="16.5" rx="1.5" />
      <rect className="solid" x="16" y="9" width="4" height="11.5" rx="1.5" />
    </>
  ),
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
  more,
  onTab,
  onMore,
  onAdd,
}: {
  tab: PhoneTab | null;
  /** 더보기, or a page opened from it, is what is shown. */
  more: boolean;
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
        <button aria-current={more ? 'page' : undefined} onClick={onMore}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {glyphs.more}
          </svg>
          더보기
        </button>
      </nav>
    </>
  );
}
