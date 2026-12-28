import { useState, type CSSProperties } from 'react';
import { Plus } from 'lucide-react';
import { ColourPanel } from './ColourPanel';
import type { PointColour } from './types';

/** The colours a workspace can be marked in, the app's own lime first. */
export const POINT_COLOURS: [PointColour, string][] = [
  ['lime', '라임'],
  ['yellow', '노랑'],
  ['orange', '주황'],
  ['pink', '분홍'],
  ['violet', '보라'],
  ['sky', '하늘'],
  ['mint', '민트'],
];

// The seven as codes, for the field that shows the chosen one's.
const CODES: Record<string, string> = {
  lime: '#cbfe42',
  yellow: '#f7ec35',
  orange: '#febb7a',
  pink: '#ffa9d1',
  violet: '#ccb1fe',
  sky: '#82dcfe',
  mint: '#86f8cf',
};

// What the open workspace is marked in, and a colour being tried over it before it is saved.
let saved: PointColour = 'lime',
  tried: PointColour | null = null;
function paint() {
  const root = document.documentElement,
    colour = tried ?? saved;
  const own = colour.startsWith('#');
  if (own) root.style.setProperty('--point-own', colour);
  else root.style.removeProperty('--point-own');
  if (colour !== 'lime') root.dataset.point = own ? 'own' : colour;
  else delete root.dataset.point;
}
/** Marks the whole window in a workspace's colour; point.css holds what each one is. */
export function applyPoint(colour: PointColour | undefined) {
  saved = colour || 'lime';
  // The one that was being tried has been saved: there is nothing left to try.
  if (tried === saved) tried = null;
  paint();
}
/** Shows a colour while it is being chosen; `null` goes back to the workspace's own. */
export function tryPoint(colour: PointColour | null) {
  tried = colour;
  paint();
}

/** A row of the colours to press, the chosen one ringed, and behind the + any other. A colour shows
    on the app at once, also while it is dragged; `onChange` is told once it is let go. */
export function PointPicker({
  value,
  onChange,
}: {
  value: PointColour;
  onChange: (colour: PointColour) => void;
}) {
  const [open, setOpen] = useState(false),
    [shown, setShown] = useState(value),
    [seen, setSeen] = useState(value),
    // The last colour from outside the seven stays in the row while the dialog is open.
    [own, setOwn] = useState<PointColour | ''>(value.startsWith('#') ? value : '');
  if (value !== seen) {
    setSeen(value);
    setShown(value);
  }
  const extra = shown.startsWith('#') ? shown : own;
  const pick = (colour: PointColour, settled: boolean) => {
    if (colour.startsWith('#')) setOwn(colour);
    setShown(colour);
    tryPoint(colour);
    if (settled) onChange(colour);
  };
  const swatch = (colour: PointColour, name: string) => (
    <button
      key={name}
      type="button"
      data-colour={colour.startsWith('#') ? undefined : colour}
      style={colour.startsWith('#') ? ({ '--swatch': colour } as CSSProperties) : undefined}
      aria-label={name}
      aria-pressed={shown === colour}
      title={name}
      onClick={() => pick(colour, true)}
    />
  );
  return (
    <>
      <div className="point-pick" role="group" aria-label="강조색">
        {POINT_COLOURS.map(([colour, name]) => swatch(colour, name))}
        {extra && swatch(extra, extra)}
        <button
          type="button"
          className="color-more"
          aria-label="직접 고르기"
          aria-expanded={open}
          title="직접 고르기"
          onClick={() => setOpen(!open)}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <ColourPanel
          value={CODES[shown] ?? shown}
          onChange={(colour, settled) =>
            // The code of one of the seven is that one.
            pick(
              (Object.keys(CODES).find((name) => CODES[name] === colour) ?? colour) as PointColour,
              settled,
            )
          }
          look={
            // As it marks a word on the page, and the time on the timer's dark bar.
            <span className="point-look num" aria-hidden="true">
              <b>D-9</b>
              <i>
                <u>25:00</u>
              </i>
            </span>
          }
        />
      )}
    </>
  );
}
