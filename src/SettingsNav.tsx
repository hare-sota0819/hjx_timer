import { useEffect, useRef, useState } from 'react';
import type { SettingsPage } from './types';

/**
 * The names of the settings' parts beside them: a click brings one to the top, and the one being
 * read is marked. The dialog itself scrolls, so the list only watches it.
 */
export default function SettingsNav({
  pages,
  initial,
}: {
  pages: [SettingsPage, string][];
  /** The part to bring into view when the window opens from a link to it. */
  initial?: SettingsPage;
}) {
  const nav = useRef<HTMLElement>(null),
    // Where the last click left the dialog: a short part near the end cannot reach the top, and
    // still counts as the current one until the reader scrolls on.
    settled = useRef(-1);
  const [current, setCurrent] = useState<SettingsPage>(initial || pages[0][0]);
  const sheet = () => nav.current!.closest<HTMLElement>('.modal')!;
  const show = (page: SettingsPage) => {
    sheet().querySelector(`[data-settings="${page}"]`)?.scrollIntoView({ block: 'start' });
    settled.current = sheet().scrollTop;
    setCurrent(page);
  };
  useEffect(() => {
    const scroller = sheet();
    const follow = () => {
      if (scroller.scrollTop === settled.current) return;
      settled.current = -1;
      const line = scroller.getBoundingClientRect().top + 160;
      // A part that is not shown here (the web app leaves some out) is never the one being read.
      const shown = [...scroller.querySelectorAll<HTMLElement>('[data-settings]')].filter(
          (part) => part.offsetHeight,
        ),
        passed = shown.filter((part) => part.getBoundingClientRect().top <= line);
      // The last parts are too short to reach the line: at the end, the last one is being read.
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      // Before any part has reached the line, the first one is the one being read.
      const page = atEnd
        ? pages.at(-1)![0]
        : ((passed.at(-1) ?? shown[0])?.dataset.settings as SettingsPage);
      if (page) setCurrent(page);
    };
    if (initial) show(initial);
    else follow();
    scroller.addEventListener('scroll', follow);
    return () => scroller.removeEventListener('scroll', follow);
  }, []);
  // In a narrow window the names are a strip that scrolls sideways.
  useEffect(() => {
    const strip = nav.current!,
      name = strip.querySelector<HTMLElement>('[aria-current]');
    if (name) strip.scrollLeft = name.offsetLeft - (strip.clientWidth - name.offsetWidth) / 2;
  }, [current]);
  return (
    <nav className="settings-nav" aria-label="설정 항목" ref={nav}>
      <div>
        {pages.map(([page, name]) => (
          <button
            key={page}
            type="button"
            data-page={page}
            aria-current={page === current || undefined}
            onClick={() => show(page)}
          >
            {name}
          </button>
        ))}
      </div>
    </nav>
  );
}
