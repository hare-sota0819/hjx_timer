import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { colourCode } from './utils';

const HUES = [
    '빨강',
    '다홍',
    '주황',
    '노랑',
    '연두',
    '초록',
    '청록',
    '하늘',
    '파랑',
    '보라',
    '분홍',
    '회색',
  ],
  TONES = ['아주 밝은', '밝은', '중간', '짙은', '아주 짙은'],
  ACROSS = HUES.length;

/** Any colour at all: a grid to press or slide across, a hue to a column and a step deeper with
    each row, and under it what the colour looks like in use and a code to type. */
export function ColourPanel({
  rows,
  value,
  look,
  onChange,
}: {
  /** Five rows of twelve colours. */
  rows: string[][];
  value: string;
  look: ReactNode;
  onChange: (colour: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const cells = rows.flat(),
    at = cells.indexOf(value);
  const pick = (colour: string) => {
    setTyped(null);
    if (colour !== value) onChange(colour);
  };
  // A finger or the mouse can be drawn across the grid, and the colour follows it.
  const slide = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.buttons) return;
    const cell = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-cell]');
    if (cell && event.currentTarget.contains(cell)) pick(cells[Number(cell.dataset.cell)]);
  };
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -ACROSS, ArrowDown: ACROSS }[event.key];
    if (!by) return;
    event.preventDefault();
    const from = Number((event.target as HTMLElement).dataset.cell),
      to = from + by;
    if (to < 0 || to >= cells.length) return;
    if (Math.abs(by) === 1 && Math.floor(to / ACROSS) !== Math.floor(from / ACROSS)) return;
    event.currentTarget.querySelector<HTMLElement>(`[data-cell="${to}"]`)?.focus();
    pick(cells[to]);
  };
  return (
    <div className="color-own">
      <div
        className="color-grid"
        role="group"
        aria-label="직접 고르기"
        onPointerDown={(event) =>
          // Without this a touch keeps to the cell it began on.
          (event.target as HTMLElement).releasePointerCapture?.(event.pointerId)
        }
        onPointerMove={slide}
        onKeyDown={step}
      >
        {cells.map((colour, i) => {
          const label = `${TONES[Math.floor(i / ACROSS)]} ${HUES[i % ACROSS]}`;
          return (
            <button
              type="button"
              key={colour}
              data-cell={i}
              tabIndex={i === Math.max(0, at) ? 0 : -1}
              aria-label={label}
              aria-pressed={i === at}
              title={label}
              style={{ background: colour }}
              onClick={() => pick(colour)}
            />
          );
        })}
      </div>
      <div className="color-code">
        {look}
        <label>
          <span>색 코드</span>
          <input
            value={typed ?? value}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            onChange={(event) => {
              const colour = colourCode(event.target.value);
              // Three digits may be the first half of six: they wait for the field to be left.
              if (colour && event.target.value.replace('#', '').trim().length === 6) pick(colour);
              setTyped(event.target.value);
            }}
            onKeyDown={(event) => {
              // Enter takes the code in first; pressed again it saves the project.
              if (event.key !== 'Enter' || typed === null) return;
              event.preventDefault();
              event.currentTarget.blur();
              event.currentTarget.focus();
            }}
            onBlur={() => {
              const colour = typed === null ? '' : colourCode(typed);
              if (colour) pick(colour);
              setTyped(null);
            }}
          />
        </label>
      </div>
    </div>
  );
}
