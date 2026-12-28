import { useState, type CSSProperties } from 'react';
import { Plus } from 'lucide-react';
import { ColourPanel } from './ColourPanel';
import { PROJECT_COLOURS } from './utils';

const pc = (color: string) => ({ '--pc': color }) as CSSProperties;
const NAMES = ['보라', '파랑', '초록', '주황', '분홍', '회색'];

/** The six colours to press, and behind the + any other. */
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
