import { useState, type CSSProperties } from 'react';
import { Plus } from 'lucide-react';
import { ColourPanel } from './ColourPanel';
import { PROJECT_COLOURS } from './utils';

const pc = (color: string) => ({ '--pc': color }) as CSSProperties;
const NAMES = ['보라', '파랑', '초록', '주황', '분홍', '회색'];

/** Colours past the six: a hue to each column and a step deeper with each row, kept to tones that
    sit beside the six. Worked out in OKLCH, one lightness to a row; orange to yellow-green sit a
    little lighter, or they would read as brown. */
export const COLOUR_GRID = [
  '#faa2a4 #f8a788 #fcbc76 #ecc74a #bbd967 #85d2a0 #5fd3cf #72caf6 #9dbefb #c5b0f9 #efa2cd #b9bec6',
  '#e97c81 #e7835b #f49f2e #d6b026 #a4c345 #4fba7c #27b8b4 #29afe7 #72a0f5 #ab8eeb #dc7db5 #9da2a9',
  '#d15a63 #ce6234 #d0851e #b5951f #8aa62f #1f9f5e #1f9996 #1e92c1 #5283e0 #916fd4 #c35c9b #82868e',
  '#ac454d #aa4c23 #a86b16 #927717 #6e8522 #17804b #177b78 #16759c #3e69b9 #7558af #a0477d #686c73',
  '#84353b #833a1a #7e4f0e #6d590e #526319 #0f6238 #0f5f5d #0e5a79 #2f508f #5a4387 #7b3660 #4f5359',
].map((row) => row.split(' '));

/** The six colours to press, and behind the + a grid of others and a code to type. */
export function ProjectColourPicker({
  value,
  name,
  onChange,
}: {
  value: string;
  /** The project's name as it stands: its first letter shows how the colour carries it. */
  name: string;
  onChange: (colour: string) => void;
}) {
  const [open, setOpen] = useState(false),
    // The last colour from outside the six stays in the row while the dialog is open.
    [own, setOwn] = useState(PROJECT_COLOURS.includes(value) ? '' : value);
  const pick = (colour: string) => {
    if (!PROJECT_COLOURS.includes(colour)) setOwn(colour);
    if (colour !== value) onChange(colour);
  };
  const extra = PROJECT_COLOURS.includes(value) ? own : value;
  const swatch = (colour: string, label: string) => (
    <button
      type="button"
      className="pc"
      key={label}
      aria-label={`색상 ${label}`}
      aria-pressed={colour === value}
      title={label}
      style={pc(colour)}
      onClick={() => pick(colour)}
    />
  );
  const letter = [...name.trim()][0] || '가';
  return (
    <>
      <div className="color-options" role="group" aria-label="프로젝트 색상">
        {PROJECT_COLOURS.map((colour, i) => swatch(colour, NAMES[i]))}
        {extra && swatch(extra, extra)}
        <button
          type="button"
          className="color-more"
          aria-label="직접 고르기"
          aria-expanded={open}
          title="직접 고르기"
          onClick={() => setOpen(!open)}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <ColourPanel
          rows={COLOUR_GRID}
          value={value}
          onChange={pick}
          look={
            // As the day draws it: focused, and still only planned.
            <span className="color-look pc" style={pc(value)} aria-hidden="true">
              <b className="full">{letter}</b>
              <b>{letter}</b>
            </span>
          }
        />
      )}
    </>
  );
}
