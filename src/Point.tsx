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

/** Any other marker, from pale to deep. Made as the projects' grid is, but brighter: a marker is
    an area with a word on it, and is told from the projects' colours by its light. */
export const POINT_GRID = [
  '#fed1d2 #fed3c3 #fed6ad #fef19f #dafe99 #b4eec7 #9eefec #b9e6fe #cddffe #e1d7fe #fecee8 #d9dee6',
  '#fdb0b1 #fdb397 #fdb769 #fadf28 #c3f260 #7ce0a2 #3de2dd #81d3fd #abc8fd #cdbbfd #fda9d8 #c3c8cf',
  '#fc7f86 #fc8554 #f79d1e #ddc522 #abd64d #2ec97a #21c3bf #20b9f6 #7eaafc #b595fc #f47ac3 #a6abb3',
  '#e54a5c #df5814 #d18517 #b6a31a #8bb22e #18a35f #189d99 #1795c6 #4582fa #9769ec #d44ea3 #858991',
  '#ab2f3f #a43f0b #955d0d #84750f #638119 #0f7644 #0f726f #0e6c91 #2c5dbd #6f49b1 #9e3378 #5f636a',
].map((row) => row.split(' '));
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
  paint();
}
/** Shows a colour while it is being chosen; `null` goes back to the workspace's own. */
export function tryPoint(colour: PointColour | null) {
  tried = colour;
  paint();
}

/** A row of the colours to press, the chosen one ringed, and behind the + any other. */
export function PointPicker({
  value,
  onChange,
}: {
  value: PointColour;
  onChange: (colour: PointColour) => void;
}) {
  const [open, setOpen] = useState(false),
    // The last colour from outside the seven stays in the row while the dialog is open.
    [own, setOwn] = useState<PointColour | ''>(value.startsWith('#') ? value : '');
  const extra = value.startsWith('#') ? value : own;
  const swatch = (colour: PointColour, name: string) => (
    <button
      key={name}
      type="button"
      data-colour={colour.startsWith('#') ? undefined : colour}
      style={colour.startsWith('#') ? ({ '--swatch': colour } as CSSProperties) : undefined}
      aria-label={name}
      aria-pressed={value === colour}
      title={name}
      onClick={() => onChange(colour)}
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
          rows={POINT_GRID}
          value={CODES[value] ?? value}
          onChange={(colour) => {
            const named = Object.keys(CODES).find((name) => CODES[name] === colour);
            if (!named) setOwn(colour as PointColour);
            onChange((named ?? colour) as PointColour);
          }}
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
