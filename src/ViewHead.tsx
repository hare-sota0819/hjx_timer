import type { ReactNode } from 'react';

/** The top of every view but the day: its title, then one line of quiet tools. */
export default function ViewHead({
  title,
  tools,
  back,
  children,
}: {
  title: ReactNode;
  tools: ReactNode;
  /** On a phone, the way back to the page this one was opened from. */
  back?: { label: string; onClick: () => void };
  /** What only this view has, at the right end of the tools. */
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      {back && (
        <button type="button" className="page-back" onClick={back.onClick}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
          {back.label}
        </button>
      )}
      <div className="page-heading">{typeof title === 'string' ? <h1>{title}</h1> : title}</div>
      <div className="page-tools">
        {tools}
        <div className="page-side">{children}</div>
      </div>
    </header>
  );
}
