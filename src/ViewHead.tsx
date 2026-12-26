import type { ReactNode } from 'react';

/** The top of every view but the day: its title, then one line of quiet tools. */
export default function ViewHead({
  title,
  tools,
  children,
}: {
  title: ReactNode;
  tools: ReactNode;
  /** What only this view has, at the right end of the tools. */
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-heading">{typeof title === 'string' ? <h1>{title}</h1> : title}</div>
      <div className="page-tools">
        {tools}
        <div className="page-side">{children}</div>
      </div>
    </header>
  );
}
