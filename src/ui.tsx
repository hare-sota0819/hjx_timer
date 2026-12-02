import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { Project, Task } from './types';
import { overlayOpen } from './overlay';

// A project is told apart by its shape first; colour is optional.
export const MARKS = [
  ['square', '네모'],
  ['circle', '원'],
  ['triangle', '세모'],
  ['diamond', '마름모'],
  ['squareOutline', '빈 네모'],
  ['circleOutline', '빈 원'],
] as const;
// Seven hues at one lightness and strength, so no project shouts over another.
export const SWATCHES = [
  ['빨강', '#cd605a'],
  ['주황', '#c26e12'],
  ['노랑', '#a18400'],
  ['초록', '#399d57'],
  ['청록', '#009fa0'],
  ['파랑', '#398ad6'],
  ['분홍', '#c35f92'],
] as const;

export function Mark({
  project,
  shape,
  color,
}: {
  project?: Pick<Project, 'mark' | 'color'> | null;
  shape?: string;
  color?: string;
}) {
  const kind = shape ?? project?.mark ?? 'square',
    tint = color ?? project?.color ?? '';
  return (
    <i
      className={`mark mark-${kind}${tint ? ' tinted' : ''}`}
      style={tint ? ({ '--mark': tint } as CSSProperties) : undefined}
      aria-hidden="true"
    />
  );
}

// What an amount can count. A task keeps its own word if it has another.
export const UNITS = ['문제', '쪽', '강', '장', '개', '단어'];
// Not every task gets done. 'Optional' marks the ones that may be dropped when the day runs out.
export const PRIORITIES: [number, string][] = [
  [2, '꼭'],
  [1, '보통'],
  [0, '여유되면'],
];
export function Importance({ task }: { task: Pick<Task, 'priority'> }) {
  if (task.priority === 2) return <b className="chip chip-fill priority must">꼭</b>;
  if (task.priority === 1) return <span className="chip chip-line priority">보통</span>;
  return <span className="priority optional">여유되면</span>;
}
export function Stuck() {
  return <b className="chip chip-dash stuck">막힘</b>;
}

/** Two or three choices side by side; the chosen one is filled. */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className = '',
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={`segmented ${className}`} role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button
          type="button"
          key={String(option)}
          aria-pressed={option === value}
          disabled={disabled}
          onClick={() => onChange(option)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The big clock. Every character sits in its own cell so the digits do not shift as they change. */
export function TimerDigits({
  text,
  muted = false,
  remaining,
}: {
  text: string;
  muted?: boolean;
  remaining?: number;
}) {
  return (
    <div
      className={`timer-digits${muted ? ' muted' : ''}${text.length > 5 ? ' long' : ''}`}
      data-remaining-seconds={remaining}
    >
      {[...text].map((character, index) => (
        <span key={index} className={/\d/.test(character) ? 'digit' : 'separator'}>
          {character}
        </span>
      ))}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  size = '',
  guard = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: '' | 'wide' | 'narrow' | 'settings';
  /** Something has been typed: a stray click beside the window must not close it. */
  guard?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const old = document.activeElement as HTMLElement | null;
    const panel = ref.current;
    // The close link comes first in the markup; typing should start in the first field instead.
    (
      panel?.querySelector<HTMLElement>(
        '.modal-body input,.modal-body select,.modal-body button',
      ) ?? panel?.querySelector<HTMLElement>('button')
    )?.focus();
    const key = (e: KeyboardEvent) => {
      // A calendar or menu open on top takes Escape for itself.
      if (e.key === 'Escape' && !overlayOpen()) close.current();
      if (e.key === 'Tab') {
        const els = Array.from(
          panel?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),textarea,select,a[href]',
          ) || [],
        );
        const first = els[0],
          last = els.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      old?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !guard && !overlayOpen()) onClose();
      }}
    >
      <div ref={ref} className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="link" onClick={onClose}>
            닫기
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
