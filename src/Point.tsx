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

// What the open workspace is marked in, and a colour being tried over it before it is saved.
let saved: PointColour = 'lime',
  tried: PointColour | null = null;
function paint() {
  const root = document.documentElement,
    colour = tried ?? saved;
  if (colour !== 'lime') root.dataset.point = colour;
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

/** A row of the colours to press, the chosen one ringed. */
export function PointPicker({
  value,
  onChange,
}: {
  value: PointColour;
  onChange: (colour: PointColour) => void;
}) {
  return (
    <div className="point-pick" role="group" aria-label="강조색">
      {POINT_COLOURS.map(([colour, name]) => (
        <button
          key={colour}
          type="button"
          data-colour={colour}
          aria-label={name}
          aria-pressed={value === colour}
          title={name}
          onClick={() => onChange(colour)}
        />
      ))}
    </div>
  );
}
